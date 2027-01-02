/**
 * 调试会话：从 VM 的探针里拉记录，算成面板要的样子。
 *
 * VM 那边只管记（engine/probe.js：帧 / 线程 / 块 / 事件四个环形缓冲，字典索引），
 * 这边负责归因：每条线程、每块积木、每个角色各花了多少，哪些帧是长帧，以及把
 * 索引翻译回名字。面板只读这里的数据，不碰 VM。
 *
 * 拉数据是增量的：记住上次各缓冲的 cursor，每次只取新的一段。
 */
import {engine, targetById} from '@/vm/engine';
import {t as i18nT, tm} from '@/i18n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface FrameRec {
    frame: number;
    t0: number;
    /** _step 总耗时（脚本 + 渲染 + 其它） */
    step: number;
    /** 渲染耗时 */
    draw: number;
    threads: number;
    active: number;
    blocks: number;
    turbo: boolean;
    compiled: boolean;
}

export interface ThreadRec {
    frame: number;
    threadId: string;
    targetId: string;
    topBlockId: string;
    self: number;
    steps: number;
    status: number;
}

export interface BlockRec {
    frame: number;
    blockId: string;
    targetId: string;
    self: number;
    hits: number;
}

export interface EventRec {
    frame: number;
    kind: string;
    name: string;
    sourceId: string;
    started: number;
    cost: number;
}

export interface ThreadInfo {
    targetId: string | null;
    targetName: string;
    isOriginal: boolean;
    topBlockId: string;
    compiled: boolean;
    warp: boolean;
}

/** 一条线程（或合并后的一组克隆体线程）的汇总。 */
export interface ThreadSummary {
    key: string;
    threadIds: string[];
    targetId: string | null;
    targetName: string;
    /** 克隆体合并后的份数 */
    clones: number;
    topBlockId: string;
    compiled: boolean;
    warp: boolean;
    /** 区间内总 self */
    total: number;
    /** 每帧平均 / 峰值 */
    avg: number;
    peak: number;
    /** 每帧平均执行块数 / 峰值 */
    stepsAvg: number;
    stepsPeak: number;
    /** 出现过的帧数 */
    frames: number;
    /** 最后一次的状态 */
    status: number;
    /** 无等待循环：某一帧里跑了很多块 */
    tight: boolean;
}

export interface BlockSummary {
    blockId: string;
    targetId: string;
    opcode: string;
    total: number;
    hits: number;
    /** 每帧平均 */
    avg: number;
    /** 占区间脚本时间的比例 0..1 */
    share: number;
}

export interface Range {
    from: number;
    to: number;
}

const FRAME_STRIDE = 8;

export class DebugSession {
    frames: FrameRec[] = [];
    threads: ThreadRec[] = [];
    blocks: BlockRec[] = [];
    events: EventRec[] = [];
    threadInfo: Record<string, ThreadInfo> = {};
    blockOpcodes: Record<string, string> = {};
    targets: Record<string, {name: string; isStage: boolean; isOriginal: boolean}> = {};
    level = 0;
    overheadMs = 0;
    /** 从文件载入的录制：不再从 VM 拉，文字用文件里存的（作品可能已经不是那个了） */
    loaded: {project: string; createdAt: string} | null = null;
    texts: Record<string, string> = {};
    scripts: Record<string, string> = {};
    /** 缓冲最多留多少帧的记录（面板显示用，内存上限） */
    keepFrames = 3600;
    private cursor = {frames: 0, threads: 0, blocks: 0, events: 0};
    private listeners = new Set<() => void>();
    /*
     * 汇总缓存：同一批记录、同一个区间，线程 / 块 / 事件汇总各算一次就够了。
     * 面板每个页签和诊断规则都会要这些，不缓存的话一次刷新要把二十万条块记录扫四五遍，
     * 录制中的作品会被面板自己拖卡。
     */
    private version = 0;
    private cacheKey = '';
    private cache: Record<string, unknown> = {};

    private memo<T> (name: string, range: Range, fn: () => T): T {
        const key = `${this.version}|${range.from}|${range.to}`;
        if (key !== this.cacheKey) {
            this.cacheKey = key;
            this.cache = {};
        }
        if (name in this.cache) {
            return this.cache[name] as T;
        }
        const v = fn();
        this.cache[name] = v;
        return v;
    }

    /** VM 的探针对象。 */
    get probe (): Any {
        return engine.vm.runtime.probe;
    }

    get debugger (): Any {
        return engine.vm.runtime.debugger;
    }

    onChange (fn: () => void): () => void {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    }

    private notify (): void {
        for (const fn of [...this.listeners]) {
            fn();
        }
    }

    setLevel (level: 0 | 1 | 2): void {
        this.probe.setLevel(level);
        this.level = level;
        this.notify();
    }

    /** 清空本地和 VM 的记录。 */
    reset (): void {
        this.probe.reset();
        this.scriptCache.clear();
        this.loaded = null;
        this.texts = {};
        this.scripts = {};
        this.frames = [];
        this.threads = [];
        this.blocks = [];
        this.events = [];
        this.threadInfo = {};
        this.blockOpcodes = {};
        this.cursor = {frames: 0, threads: 0, blocks: 0, events: 0};
        this.version++;
        this.notify();
    }

    /**
     * 拉一次增量。面板开着时每帧（或每几帧）调一次。
     * @returns 有没有新东西
     */
    pull (): boolean {
        if (this.loaded) {
            return false;
        }
        const snap = this.probe.snapshot(this.cursor);
        this.level = snap.level;
        this.overheadMs = snap.overheadMs;
        this.targets = snap.targets;
        Object.assign(this.threadInfo, snap.threadInfo);
        Object.assign(this.blockOpcodes, snap.blockOpcodes);
        const d = snap.dict;
        const st = snap.strides;
        let changed = false;
        {
            const {data, to} = snap.frames;
            for (let i = 0; i < data.length; i += st.frames) {
                const flags = data[i + 7];
                this.frames.push({
                    frame: data[i], t0: data[i + 1], step: data[i + 2], draw: data[i + 3],
                    threads: data[i + 4], active: data[i + 5], blocks: data[i + 6],
                    turbo: (flags & 1) !== 0, compiled: (flags & 4) !== 0
                });
                changed = true;
            }
            this.cursor.frames = to;
        }
        {
            const {data, to} = snap.threads;
            for (let i = 0; i < data.length; i += st.threads) {
                this.threads.push({
                    frame: data[i], threadId: d.threadIds[data[i + 1]], targetId: d.targetIds[data[i + 2]],
                    topBlockId: d.blockIds[data[i + 3]], self: data[i + 4], steps: data[i + 5], status: data[i + 6]
                });
            }
            this.cursor.threads = to;
        }
        {
            const {data, to} = snap.blocks;
            for (let i = 0; i < data.length; i += st.blocks) {
                this.blocks.push({
                    frame: data[i], blockId: d.blockIds[data[i + 1]], targetId: d.targetIds[data[i + 2]],
                    self: data[i + 3], hits: data[i + 4]
                });
            }
            this.cursor.blocks = to;
        }
        {
            const {data, to} = snap.events;
            for (let i = 0; i < data.length; i += st.events) {
                this.events.push({
                    frame: data[i], kind: d.names[data[i + 1]], name: d.names[data[i + 2]],
                    sourceId: d.targetIds[data[i + 3]], started: data[i + 4], cost: data[i + 5]
                });
            }
            this.cursor.events = to;
        }
        // 只留最近 keepFrames 帧
        if (this.frames.length > this.keepFrames) {
            const minFrame = this.frames[this.frames.length - this.keepFrames].frame;
            this.frames = this.frames.filter(f => f.frame >= minFrame);
            this.threads = this.threads.filter(t => t.frame >= minFrame);
            this.blocks = this.blocks.filter(b => b.frame >= minFrame);
            this.events = this.events.filter(e => e.frame >= minFrame);
        }
        if (changed) {
            this.version++;
            this.notify();
        }
        void FRAME_STRIDE;
        return changed;
    }

    /** 把一份 .gtrace 装进来看。 */
    loadTrace (t: {project: string; createdAt: string; level: number; frames: FrameRec[]; threads: ThreadRec[]; blocks: BlockRec[]; events: EventRec[]; threadInfo: Record<string, ThreadInfo>; blockOpcodes: Record<string, string>; targets: DebugSession['targets']; texts?: Record<string, string>; scripts?: Record<string, string>}): void {
        this.probe.setLevel(0);
        this.loaded = {project: t.project, createdAt: t.createdAt};
        this.level = t.level;
        this.frames = t.frames;
        this.threads = t.threads;
        this.blocks = t.blocks;
        this.events = t.events;
        this.threadInfo = t.threadInfo || {};
        this.blockOpcodes = t.blockOpcodes || {};
        this.targets = t.targets || {};
        this.texts = t.texts || {};
        this.scripts = t.scripts || {};
        this.version++;
        this.notify();
    }

    /** 块 → 它静态所在的顶层块（帽子或自制积木定义）；按块 id 缓存 */
    private scriptCache = new Map<string, {topBlockId: string; proccode: string | null} | null>();

    /**
     * 一块积木静态属于哪段脚本：沿 parent 走到顶。顶是 procedures_definition 的话给出
     * proccode —— 自制积木里的块在线程记录里只会算到调用它的那个帽子头上，这里能把
     * 「定义 xxx 占了多少」单独算出来。
     */
    scriptOf (blockId: string, targetId?: string | null): {topBlockId: string; proccode: string | null} | null {
        if (this.scriptCache.has(blockId)) {
            return this.scriptCache.get(blockId) as {topBlockId: string; proccode: string | null} | null;
        }
        const hit = this.findBlock(blockId, targetId);
        let out: {topBlockId: string; proccode: string | null} | null = null;
        if (hit) {
            let cur = hit.block;
            let guard = 0;
            while (cur && cur.parent && guard++ < 10000) {
                const p = hit.container.getBlock(cur.parent);
                if (!p) {
                    break;
                }
                cur = p;
            }
            let proccode: string | null = null;
            if (cur && cur.opcode === 'procedures_definition') {
                const protoId = cur.inputs && cur.inputs.custom_block && cur.inputs.custom_block.block;
                const proto = protoId ? hit.container.getBlock(protoId) : null;
                proccode = proto && proto.mutation && proto.mutation.proccode ? proto.mutation.proccode : i18nT('自制积木');
            }
            out = cur ? {topBlockId: cur.id, proccode} : null;
        }
        if (this.scriptCache.size > 5000) {
            this.scriptCache.clear();
        }
        this.scriptCache.set(blockId, out);
        return out;
    }

    /**
     * 找一块积木：先在记录里说的那个角色找，找不到（克隆体已经删了）再翻所有角色。
     * 克隆体和原型共用一套积木，翻到原型就行。
     */
    private findBlock (blockId: string, targetId?: string | null): {block: Any; container: Any; target: Any} | null {
        const rt = engine.vm.runtime as Any;
        /*
         * 翻遍所有角色，不只是 runtime.targets：
         *
         * 记录里的 targetId 常常是个克隆体，等你点开面板它早没了；休眠场景的角色
         * 更是从头到尾都不在 runtime.targets 里。这两种情况下按 id 查一律落空，
         * 积木的名字就只能退回 id —— 用户看到的就是一串乱码。
         * allOriginalTargets 给的是所有场景的原型，克隆体的积木本来就是原型那份。
         */
        const first = targetId ? targetById(targetId) : null;
        const every: Any[] = (rt.scenes && rt.scenes.allOriginalTargets && rt.scenes.allOriginalTargets()) || rt.targets;
        const order = first ? [first, ...every] : every;
        for (const t of order) {
            const b = t && t.blocks && t.blocks.getBlock(blockId);
            if (b) {
                return {block: b, container: t.blocks, target: t};
            }
        }
        return null;
    }

    /**
     * 这块积木摆在哪个角色的工作区里。
     *
     * 跳转要的是这个，不是记录里的 targetId：记录里那个多半是克隆体，克隆体没有自己的
     * 工作区（积木是原型的那份），而且点的时候它可能已经消失了，按它的 id 切角色只会
     * 什么都不发生。
     * @param blockId 积木 id
     * @param targetId 记录里的角色 id，先按它找
     * @returns 角色 id；连积木都找不到时给回原来那个
     */
    blockOwnerId (blockId: string, targetId?: string | null): string | null {
        const hit = this.findBlock(blockId, targetId);
        if (!hit || !hit.target) {
            return targetId || null;
        }
        const t = hit.target;
        if (t.isOriginal) {
            return t.id;
        }
        const orig = t.sprite && t.sprite.clones && t.sprite.clones.find((c: Any) => c.isOriginal);
        return orig ? orig.id : t.id;
    }

    /* ---- 翻译 ------------------------------------------------------------ */

    targetName (id: string | null | undefined): string {
        if (!id) {
            return '';
        }
        const t = this.targets[id];
        if (t) {
            return t.name;
        }
        const info = Object.values(this.threadInfo).find(x => x.targetId === id);
        return info ? info.targetName : i18nT('（已删除）');
    }

    isStage (id: string | null | undefined): boolean {
        return !!id && !!this.targets[id] && this.targets[id].isStage;
    }

    /** 块的 opcode（完整档记过才有；没有就去 VM 里查）。 */
    opcodeOf (blockId: string, targetId?: string | null): string {
        const known = this.blockOpcodes[blockId];
        if (known) {
            return known;
        }
        const hit = this.findBlock(blockId, targetId);
        return hit ? hit.block.opcode : '';
    }

    /**
     * 块上的文字（帽子积木用来当脚本名）。
     *
     * 查到就顺手记进 texts：录制时角色还在，翻得到；等作品停了、克隆体没了、角色被删了
     * 再看这份录制，就靠这份存货。实在什么都没有也只退到积木类型，不能把 id 甩给用户看。
     */
    blockText (blockId: string, targetId?: string | null): string {
        const hit = this.findBlock(blockId, targetId);
        if (hit) {
            const text = describeBlock(hit.block, hit.container);
            this.texts[blockId] = text;
            return text;
        }
        return this.texts[blockId] || opcodeText(this.opcodeOf(blockId, targetId)) || blockId;
    }

    /**
     * 一段脚本的名字：帽子积木 › 帽子下面第一块。
     * 光写「当 绿旗 被点击」分不开同一个角色的几段脚本。
     */
    scriptText (topBlockId: string, targetId?: string | null): string {
        const hit = this.findBlock(topBlockId, targetId);
        if (hit) {
            const blocks = hit.container;
            // 帽子 › 下一块 › （循环的话）循环体第一块：三段一般就能把同角色的几段脚本分开
            const parts = [describeBlock(hit.block, blocks)];
            let cur = hit.block.next ? blocks.getBlock(hit.block.next) : null;
            if (cur) {
                parts.push(describeBlock(cur, blocks));
                const sub = cur.inputs && (cur.inputs.SUBSTACK || cur.inputs.SUBSTACK2);
                cur = sub && sub.block ? blocks.getBlock(sub.block) : null;
                if (cur) {
                    parts.push(describeBlock(cur, blocks));
                }
            }
            const text = parts.join(' › ');
            this.scripts[topBlockId] = text;
            return text;
        }
        return this.scripts[topBlockId] || this.texts[topBlockId] ||
            opcodeText(this.opcodeOf(topBlockId, targetId)) || topBlockId;
    }

    /** 广播名：VM 里存的是大写，找回作者写的那个。 */
    broadcastName (upper: string): string {
        const stage = engine.vm.runtime.getTargetForStage();
        if (stage) {
            for (const id in stage.variables) {
                if (Object.prototype.hasOwnProperty.call(stage.variables, id)) {
                    const v = stage.variables[id];
                    if (v.type === 'broadcast_msg' && String(v.name).toUpperCase() === upper) {
                        return v.name;
                    }
                }
            }
        }
        return upper;
    }

    /* ---- 汇总 ------------------------------------------------------------ */

    /** 最近 n 帧的范围。 */
    lastFrames (n: number): Range {
        if (this.frames.length === 0) {
            return {from: 0, to: 0};
        }
        const to = this.frames[this.frames.length - 1].frame + 1;
        return {from: Math.max(this.frames[0].frame, to - n), to};
    }

    framesIn (range: Range): FrameRec[] {
        return this.memo('frames', range, () => this.frames.filter(f => f.frame >= range.from && f.frame < range.to));
    }

    /**
     * 线程汇总：同一个角色（含它的克隆体）+ 同一段脚本合成一行。
     * @param range 帧范围
     * @param mergeClones 克隆体是否合并
     */
    threadSummaries (range: Range, mergeClones = true): ThreadSummary[] {
        return this.memo(`threads:${mergeClones}`, range, () => this.threadSummariesRaw(range, mergeClones));
    }

    private threadSummariesRaw (range: Range, mergeClones: boolean): ThreadSummary[] {
        const groups = new Map<string, ThreadSummary & {perFrame: Map<number, {self: number; steps: number}>}>();
        for (const t of this.threads) {
            if (t.frame < range.from || t.frame >= range.to) {
                continue;
            }
            const info = this.threadInfo[t.threadId];
            const origName = info ? info.targetName : this.targetName(t.targetId);
            // 克隆体的 targetId 各不相同，按「角色名 + 顶层块」合并
            const key = mergeClones ? `${origName}|${t.topBlockId}` : t.threadId;
            let g = groups.get(key);
            if (!g) {
                g = {
                    key, threadIds: [], targetId: t.targetId, targetName: origName, clones: 0,
                    topBlockId: t.topBlockId, compiled: !!(info && info.compiled), warp: !!(info && info.warp),
                    total: 0, avg: 0, peak: 0, stepsAvg: 0, stepsPeak: 0, frames: 0, status: t.status, tight: false,
                    perFrame: new Map()
                };
                groups.set(key, g);
            }
            if (!g.threadIds.includes(t.threadId)) {
                g.threadIds.push(t.threadId);
            }
            g.total += t.self;
            g.status = t.status;
            const pf = g.perFrame.get(t.frame) || {self: 0, steps: 0};
            pf.self += t.self;
            pf.steps += t.steps;
            g.perFrame.set(t.frame, pf);
        }
        const out: ThreadSummary[] = [];
        for (const g of groups.values()) {
            const frames = [...g.perFrame.values()];
            g.frames = frames.length;
            g.avg = frames.length ? g.total / frames.length : 0;
            g.peak = frames.reduce((m, f) => Math.max(m, f.self), 0);
            const steps = frames.map(f => f.steps);
            g.stepsAvg = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0;
            g.stepsPeak = steps.reduce((m, s) => Math.max(m, s), 0);
            const ids = new Set(g.threadIds.map(id => (this.threadInfo[id] ? this.threadInfo[id].targetId : null)));
            g.clones = ids.size;
            // 一帧里同一段脚本跑了几百块还停不下来：没有等待
            g.tight = g.stepsPeak / Math.max(1, g.clones) > 200;
            const {perFrame, ...rest} = g;
            void perFrame;
            out.push(rest);
        }
        out.sort((a, b) => b.total - a.total);
        return out;
    }

    /** 块汇总（完整档）。 */
    blockSummaries (range: Range): BlockSummary[] {
        return this.memo('blocks', range, () => this.blockSummariesRaw(range));
    }

    private blockSummariesRaw (range: Range): BlockSummary[] {
        const acc = new Map<string, BlockSummary>();
        let scriptTotal = 0;
        const frames = new Set<number>();
        for (const b of this.blocks) {
            if (b.frame < range.from || b.frame >= range.to) {
                continue;
            }
            frames.add(b.frame);
            scriptTotal += b.self;
            let s = acc.get(b.blockId);
            if (!s) {
                s = {blockId: b.blockId, targetId: b.targetId, opcode: this.opcodeOf(b.blockId, b.targetId), total: 0, hits: 0, avg: 0, share: 0};
                acc.set(b.blockId, s);
            }
            s.total += b.self;
            s.hits += b.hits;
        }
        const n = Math.max(1, frames.size);
        const out = [...acc.values()];
        for (const s of out) {
            s.avg = s.total / n;
            s.share = scriptTotal > 0 ? s.total / scriptTotal : 0;
        }
        out.sort((a, b) => b.total - a.total);
        return out;
    }

    /** 每块每帧平均 self（给工作区上热度着色）。 */
    heatMap (range: Range): Map<string, number> {
        const m = new Map<string, number>();
        for (const s of this.blockSummaries(range)) {
            m.set(s.blockId, s.avg);
        }
        return m;
    }

    /** 事件汇总：按「种类:名字」合并。 */
    eventSummaries (range: Range): {kind: string; name: string; count: number; started: number; sources: Map<string, number>}[] {
        return this.memo('events', range, () => this.eventSummariesRaw(range));
    }

    private eventSummariesRaw (range: Range): {kind: string; name: string; count: number; started: number; sources: Map<string, number>}[] {
        const acc = new Map<string, {kind: string; name: string; count: number; started: number; sources: Map<string, number>}>();
        for (const e of this.events) {
            if (e.frame < range.from || e.frame >= range.to) {
                continue;
            }
            const key = `${e.kind}:${e.name}`;
            let s = acc.get(key);
            if (!s) {
                s = {kind: e.kind, name: e.name, count: 0, started: 0, sources: new Map()};
                acc.set(key, s);
            }
            s.count++;
            s.started += e.started;
            s.sources.set(e.sourceId, (s.sources.get(e.sourceId) || 0) + 1);
        }
        return [...acc.values()].sort((a, b) => b.started - a.started);
    }
}

/**
 * 一块积木的文字：opcode 翻成中文，带上关键字段（广播名、过程名、按键）。
 */
const OPCODE_TEXT: Record<string, string> = {
    event_whenflagclicked: tm('当 绿旗 被点击'),
    event_whenkeypressed: tm('当按下 {KEY_OPTION} 键'),
    event_whenthisspriteclicked: tm('当角色被点击'),
    event_whenstageclicked: tm('当舞台被点击'),
    event_whenbroadcastreceived: tm('当接收到 {BROADCAST_OPTION}'),
    event_whenbackdropswitchesto: tm('当背景换成 {BACKDROP}'),
    event_whengreaterthan: tm('当 {WHENGREATERTHANMENU} > …'),
    control_start_as_clone: tm('当作为克隆体启动时'),
    procedures_definition: tm('定义 {proccode}'),
    procedures_call: '{proccode}',
    procedures_call_with_return: '{proccode}',
    control_forever: tm('重复执行'),
    control_repeat: tm('重复执行 {TIMES} 次'),
    control_repeat_until: tm('重复执行直到'),
    control_while: tm('当 … 重复执行'),
    control_if: tm('如果 … 那么'),
    control_if_else: tm('如果 … 那么 … 否则'),
    control_wait: tm('等待 {DURATION} 秒'), control_waitframes: tm('等待 {FRAMES} 帧'), control_setclonelayer: tm('设置接下来克隆体克隆在我 {FRONT_BACK}'), motion_moveindirection: tm('向 {DIRECTION} 方向移动 {STEPS} 步'), motion_changexyby: tm('将 x 坐标增加 {DX} y 坐标增加 {DY}'),
    control_wait_until: tm('等待直到'),
    control_create_clone_of: tm('克隆 {CLONE_OPTION}'),
    control_delete_this_clone: tm('删除此克隆体'),
    control_stop: tm('停止 …'),
    event_broadcast: tm('广播 {BROADCAST_INPUT}'),
    event_broadcastandwait: tm('广播 {BROADCAST_INPUT} 并等待'),
    motion_movesteps: tm('移动 {STEPS} 步'),
    motion_gotoxy: tm('移到 x: y:'),
    motion_glidesecstoxy: tm('在 … 秒内滑行到'),
    motion_turnright: tm('右转'),
    motion_turnleft: tm('左转'),
    motion_pointindirection: tm('面向 … 方向'),
    motion_changexby: tm('将 x 坐标增加'),
    motion_changeyby: tm('将 y 坐标增加'),
    motion_setx: tm('将 x 坐标设为'),
    motion_sety: tm('将 y 坐标设为'),
    looks_say: tm('说 {MESSAGE}'),
    looks_sayforsecs: tm('说 {MESSAGE} … 秒'),
    looks_think: tm('思考 {MESSAGE}'),
    looks_switchcostumeto: tm('换成 {COSTUME} 造型'),
    looks_nextcostume: tm('下一个造型'), looks_previouscostume: tm('上一个造型'), looks_previousbackdrop: tm('上一个背景'),
    looks_show: tm('显示'),
    looks_hide: tm('隐藏'),
    looks_changeeffectby: tm('将 … 特效增加'),
    looks_seteffectto: tm('将 … 特效设为'),
    sound_play: tm('播放声音'),
    sound_playuntildone: tm('播放声音直到播放完毕'),
    sensing_touchingobject: tm('碰到 {TOUCHINGOBJECTMENU}？'),
    sensing_touchingcolor: tm('碰到颜色？'),
    sensing_coloristouchingcolor: tm('颜色碰到颜色？'),
    sensing_distanceto: tm('到 {DISTANCETOMENU} 的距离'),
    sensing_keypressed: tm('按下 {KEY_OPTION} 键？'),
    sensing_mousedown: tm('按下鼠标？'), sensing_istopmost: tm('我在最上层？'), sensing_onstage: tm('我在舞台里？'), sensing_mouseclickedme: tm('鼠标点击我？'),
    sensing_of: tm('… 的 …'),
    sensing_resettimer: tm('计时器归零'),
    sensing_timer: tm('计时器'),
    sensing_deltatime: tm('帧间隔（秒）'),
    sensing_persecond: tm('每秒 …'),
    sensing_framerate: tm('实际帧率'),
    interpolation_projectframerate: tm('项目帧率'),
    data_setvariableto: tm('将 {VARIABLE} 设为'),
    data_changevariableby: tm('将 {VARIABLE} 增加'),
    data_addtolist: tm('将 … 加入 {LIST}'),
    data_deleteoflist: tm('删除 {LIST} 的第 … 项'),
    data_insertatlist: tm('在 {LIST} 的第 … 项插入'),
    data_replaceitemoflist: tm('将 {LIST} 的第 … 项替换为'),
    data_itemoflist: tm('{LIST} 的第 … 项'),
    data_itemnumoflist: tm('{LIST} 中第一个 … 的编号'),
    data_lengthoflist: tm('{LIST} 的项目数'),
    data_listcontainsitem: tm('{LIST} 包含 …？'),
    data_variable: '{VARIABLE}',
    operator_add: '+', operator_subtract: '−', operator_multiply: '×', operator_divide: '÷',
    operator_join: tm('连接 {STRING1} 和 {STRING2}'), operator_equals: '=', operator_lt: '<', operator_gt: '>',
    operator_and: tm('与'), operator_or: tm('或'), operator_not: tm('不成立'), operator_random: tm('在 … 和 … 之间取随机数'),
    operator_mod: tm('除以 … 的余数'), operator_round: tm('四舍五入'), operator_mathop: tm('… 的数学运算'),
    operator_length: tm('… 的字符数'), operator_letter_of: tm('… 的第 … 个字符'), operator_contains: tm('… 包含 …？'),
    pen_penDown: tm('落笔'), pen_penUp: tm('抬笔'), pen_stamp: tm('图章'), pen_clear: tm('全部擦除'),
    pen_stampSprite: tm('图章 {SPRITE}'), pen_isPenDown: tm('画笔落下？'),
    pen_setPenColorToColor: tm('将笔的颜色设为'), pen_changePenSizeBy: tm('将笔的粗细增加'), pen_setPenSizeTo: tm('将笔的粗细设为'),
    pen_changePenColorParamBy: tm('将笔的 … 增加'), pen_setPenColorParamTo: tm('将笔的 … 设为'),
    looks_gotofrontback: tm('移到{FRONT_BACK}'), looks_goforwardbackwardlayers: tm('{FORWARD_BACKWARD}移 {NUM} 层'),
    looks_setsizeto: tm('将大小设为 {SIZE}'), looks_changesizeby: tm('将大小增加 {CHANGE}'), looks_size: tm('大小'),
    looks_switchbackdropto: tm('换成 {BACKDROP} 背景'), looks_switchbackdroptoandwait: tm('换成 {BACKDROP} 背景并等待'), looks_nextbackdrop: tm('下一个背景'),
    looks_cleargraphiceffects: tm('清除图形特效'), looks_costumenumbername: tm('造型 {NUMBER_NAME}'), looks_backdropnumbername: tm('背景 {NUMBER_NAME}'),
    looks_thinkforsecs: tm('思考 {MESSAGE} … 秒'),
    motion_goto: tm('移到 {TO}'), motion_glideto: tm('在 … 秒内滑行到 {TO}'), motion_pointtowards: tm('面向 {TOWARDS}'),
    motion_ifonedgebounce: tm('碰到边缘就反弹'), motion_setrotationstyle: tm('将旋转方式设为 {STYLE}'),
    motion_xposition: tm('x 坐标'), motion_yposition: tm('y 坐标'), motion_direction: tm('方向'),
    sound_stopallsounds: tm('停止所有声音'), sound_changevolumeby: tm('将音量增加'), sound_setvolumeto: tm('将音量设为'), sound_volume: tm('音量'),
    sound_changeeffectby: tm('将声音 … 特效增加'), sound_seteffectto: tm('将声音 … 特效设为'), sound_cleareffects: tm('清除音效'),
    control_all_at_once: tm('同时执行'), control_for_each: tm('对 {VARIABLE} 从 1 数到 … 重复执行'),
    control_break: tm('跳出循环'), control_continue: tm('跳过本次循环'), control_warp: tm('瞬时执行'),
    control_isclone: tm('是克隆体？'),
    motion_rotationstyle: tm('旋转方式'), motion_isrotationstyle: tm('旋转方式为 {STYLE}？'),
    motion_setrotationcenteroffset: tm('将旋转中心偏移设为 x: … y: …'), motion_rotationcenteroffset: tm('旋转中心偏移 {AXIS}'),
    looks_visible: tm('显示？'), looks_layer: tm('图层'), looks_gotolayer: tm('移到第 … 层'),
    looks_effectvalue: tm('{EFFECT} 特效值'), looks_setstretch: tm('将拉伸设为 x: … y: …'),
    looks_changestretch: tm('将拉伸增加 x: … y: …'), looks_stretch: tm('拉伸 {AXIS}'),
    looks_changestretchx: tm('将x拉伸增加 …'), looks_setstretchx: tm('将x拉伸设为 …'),
    looks_changestretchy: tm('将y拉伸增加 …'), looks_setstretchy: tm('将y拉伸设为 …'),
    looks_costumeinfo: tm('造型 {COSTUME} 的 {PROPERTY}'), looks_costumecount: tm('{TYPE} 数量'),
    looks_setbubblestyle: tm('将对话框样式设为 {STYLE}'), looks_setbubblecolor: tm('将对话框 {PART} 颜色设为 …'),
    looks_videoplay: tm('从头播放视频'), looks_videopause: tm('暂停视频'), looks_videoresume: tm('继续播放视频'),
    looks_videoseek: tm('将视频跳到第 … 秒'), looks_videospeed: tm('将视频速度设为 … %'),
    looks_videoloop: tm('将视频循环设为 {STATE}'), looks_videotime: tm('视频当前时间'),
    looks_videoduration: tm('视频总时长'), looks_videoplaying: tm('视频正在播放？'),
    looks_whenvideoended: tm('当视频播放结束'),
    looks_playvideo: tm('播放 … 视频'), looks_playvideountildone: tm('播放 … 视频直到结束'),
    looks_loopvideo: tm('循环播放 … 视频'), looks_videocontrol: tm('{ACTION} … 视频'),
    looks_seekvideo: tm('将 … 视频跳到第 … 秒'), looks_setvideo: tm('将 … 视频的 {PROPERTY} 设为 … %'),
    looks_videoinfo: tm('… 视频的 {PROPERTY}'), looks_videoisplaying: tm('… 视频正在播放？'),
    looks_whenvideoends: tm('当 {VIDEO} 视频播放结束'),
    sound_control: tm('让 {SOUND_MENU} {ACTION}'), sound_playfrom: tm('播放声音 {SOUND_MENU} 从第 … 秒开始'),
    sound_effectvalue: tm('{EFFECT} 音效值'), sound_duration: tm('声音 {SOUND_MENU} 的时长'),
    sound_isplaying: tm('正在播放 {SOUND_MENU}？'), sensing_mousebutton: tm('按下鼠标 {BUTTON}？'),
    operator_power: '… ^ …', operator_strictequals: '… ≡ …', operator_roundto: tm('将 … 四舍五入到 … 位小数'),
    operator_ternary: tm('如果 … 那么 … 否则 …'),
    operator_sign: tm('… 的符号'), operator_clamp: tm('将 … 限制在 … 到 … 之间'),
    operator_maprange: tm('将 … 从 … ~ … 映射到 … ~ …'), operator_log: tm('以 … 为底 … 的对数'),
    operator_nthroot: tm('… 的 … 次方根'), operator_pi: 'π', operator_e: 'e',
    motion_directionbetween: tm('从 x: … y: … 到 x: … y: … 的方向'),
    motion_distancebetween: tm('从 x: … y: … 到 x: … y: … 的距离'),
    data_itemcountinlist: tm('… 在 {LIST} 中的数量'), event_whentrue: tm('当 … 时'),
    sensing_stagewidth: tm('舞台宽度'), sensing_stageheight: tm('舞台高度'),
    sensing_askandwait: tm('询问 … 并等待'), sensing_answer: tm('回答'), sensing_mousex: tm('鼠标的 x 坐标'), sensing_mousey: tm('鼠标的 y 坐标'),
    sensing_loudness: tm('响度'), sensing_dayssince2000: tm('2000 年至今的天数'), sensing_username: tm('用户名'), sensing_current: tm('当前 {CURRENTMENU}'),
    sensing_setdragmode: tm('将拖动模式设为 {DRAG_MODE}'), sensing_touchingobjectmenu: tm('碰到 …？'),
    event_whentouchingobject: tm('当碰到 {TOUCHINGOBJECTMENU}'), event_whenflagclicked_: tm('当绿旗被点击'),
    data_showvariable: tm('显示变量 {VARIABLE}'), data_hidevariable: tm('隐藏变量 {VARIABLE}'), data_showlist: tm('显示列表 {LIST}'), data_hidelist: tm('隐藏列表 {LIST}'),
    data_deletealloflist: tm('删除 {LIST} 的全部项目'), data_listcontents: '{LIST}',
    argument_reporter_string_number: '{VALUE}', argument_reporter_boolean: '{VALUE}', argument_reporter_branch: '{VALUE}'
};

/** 菜单字段里的英文值 → 中文。 */
const VALUE_TEXT: Record<string, string> = {
    front: tm('最前面'), back: tm('最后面'), forward: tm('前'), backward: tm('后'), _random_: tm('随机位置'), _mouse_: tm('鼠标指针'), _edge_: tm('舞台边缘'),
    'all around': tm('任意旋转'), 'left-right': tm('左右翻转'), "don't rotate": tm('不旋转'), number: tm('编号'), name: tm('名称'),
    draggable: tm('可拖动'), 'not draggable': tm('不可拖动'),
    _current_: tm('当前造型'), _all_: tm('所有声音'), stop: tm('停止'), pause: tm('暂停'), resume: tm('继续'),
    left: tm('左键'), right: tm('右键'), middle: tm('中键'), any: tm('任意键'),
    width: tm('宽度'), height: tm('高度'), centerx: tm('旋转中心 x'), centery: tm('旋转中心 y'),
    costume: tm('造型'), backdrop: tm('背景'), YEAR: tm('年'), MONTH: tm('月'), DATE: tm('日'), DAYOFWEEK: tm('星期'), HOUR: tm('时'), MINUTE: tm('分'), SECOND: tm('秒')
};

/** 只有 opcode 没有块：占位全换成「…」。 */
export const opcodeText = (opcode: string): string => {
    if (!opcode) {
        return '';
    }
    const text = OPCODE_TEXT[opcode] && i18nT(OPCODE_TEXT[opcode]);
    // 之前这里的 /{w+}/ 少了转义，一个占位都换不掉，「{VARIABLE}」会原样漏给用户
    const filled = text ? text.replace(/\{\w+\}/g, '…').trim() : '';
    // 整条模板就是一个占位（data_variable 这种）：换完只剩「…」，等于什么都没说
    if (filled && filled !== '…') {
        return filled;
    }
    const us = opcode.indexOf('_');
    return us > 0 ? `${opcode.slice(0, us)} · ${opcode.slice(us + 1)}` : opcode;
};

export const describeBlock = (block: Any, container: Any): string => {
    const opcode: string = block.opcode || '';
    let text = OPCODE_TEXT[opcode] && i18nT(OPCODE_TEXT[opcode]);
    if (!text) {
        // 扩展积木：`扩展名_opcode` → 「扩展名 · opcode」
        const us = opcode.indexOf('_');
        text = us > 0 ? `${opcode.slice(0, us)} · ${opcode.slice(us + 1)}` : opcode;
    }
    return text.replace(/\{(\w+)\}/g, (_, key) => {
        if (key === 'proccode') {
            return block.mutation && block.mutation.proccode ? block.mutation.proccode : '';
        }
        const field = block.fields && block.fields[key];
        if (field && field.value !== undefined) {
            const v = String(field.value);
            return (VALUE_TEXT[v] && i18nT(VALUE_TEXT[v])) || v;
        }
        // 菜单在影子块里
        const input = block.inputs && block.inputs[key];
        if (input && input.block && container) {
            const shadow = container.getBlock(input.block);
            if (shadow && shadow.fields) {
                const f = Object.values(shadow.fields)[0] as Any;
                if (f && f.value !== undefined) {
                    const v = String(f.value);
                    if (v === '_random_' && shadow.opcode === 'motion_pointtowards_menu') {
                        return i18nT('随机方向');
                    }
                    if (v === '_myself_' && shadow.opcode === 'pen_menu_stampSprite') {
                        return i18nT('本角色');
                    }
                    return (VALUE_TEXT[v] && i18nT(VALUE_TEXT[v])) || (v.length > 12 ? `${v.slice(0, 11)}…` : v);
                }
            }
        }
        return '…';
    });
};

export const session = new DebugSession();
// 给探针脚本用，和 window.__engine 一路
(window as Any).__debugSession = session;
