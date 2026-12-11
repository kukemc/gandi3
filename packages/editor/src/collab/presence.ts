/**
 * 在线状态：谁在、在看哪个角色、鼠标在工作区哪儿、正在拖什么。
 *
 * 走 awareness（不进文档）。本地每 50ms 最多发一次指针；远端的状态交给界面画。
 * `user` 字段由服务端按真实身份填写，这里写什么都会被覆盖（防冒名）。
 */
import {Awareness} from 'y-protocols/awareness';
import {engine} from '@/vm/engine';
import type {CollabProvider} from './client/provider';
import {currentHolding, currentProcEdit, onLocalHolding, onLocalProcEdit, setLivePeers, setSelfClientId, type Holding,
    type LiveDrag, type ProcEdit} from './surfaces';
import {onWhereChanged, readWhere, type Where} from './where';
import {readScrolls} from './scrolls';
import {bindFollowGraph, currentFollow, followUpdate, myLayout, onFollowChanged} from './follow';
import type {DockLayout} from '@/dock/model';
import {readToolboxState, type ToolboxState} from '@/dock/toolboxState';
import {rememberCollabUsers} from './identity';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface Peer {
    clientId: number;
    uid: string;
    name: string;
    avatar: string;
    colour: string;
    /** 正在编辑的角色 */
    target: string | null;
    /** 指针在哪个画面（collab/surfaces 的 key）、画面自己的文档坐标 */
    pointer: {key: string; x: number; y: number} | null;
    /** 正在拖的东西（各编辑器自己定义 data） */
    drag: LiveDrag | null;
    /** 在哪（跳转 / 跟随用） */
    where: Where | null;
    /** 他正在跟随谁（clientId） */
    following: number | null;
    /** 他正拿着的元素（见 surfaces 的 Holding） */
    holding: Holding | null;
    /** 整窗位置（停靠区比例） */
    screen: {x: number; y: number} | null;
    /** 正在 Ctrl+M 输入框里打的字（实时显示在他的指针旁；没在打是 null） */
    typing: string | null;
    /** 正在编辑哪个自制积木的定义（见 collab/procLock） */
    procEdit: ProcEdit | null;
}

const COLOURS = ['#e5484d', '#3e63dd', '#30a46c', '#f76b15', '#8e4ec6', '#12a594', '#d6409f', '#ffb224', '#0090ff', '#978365'];

const colourOf = (uid: string): string => {
    let h = 0;
    for (let i = 0; i < uid.length; i++) {
        h = (h * 31 + uid.charCodeAt(i)) >>> 0;
    }
    return COLOURS[h % COLOURS.length];
};

export class Presence {
    private awareness: Awareness;
    private listeners = new Set<() => void>();
    private peers: Peer[] = [];
    private pending: Record<string, unknown> = {};
    private timer = 0;
    private disposers: (() => void)[] = [];

    constructor (provider: CollabProvider) {
        this.awareness = provider.awareness;
        this.awareness.setLocalState({target: engine.vm.editingTarget?.id ?? null, pointer: null, drag: null, where: null, following: null,
            holding: currentHolding(), procEdit: currentProcEdit()});
        setSelfClientId(this.awareness.clientID);
        const onChange = (): void => this.recompute();
        this.awareness.on('change', onChange);
        this.disposers.push(() => this.awareness.off('change', onChange));
        const onTargets = (): void => this.set({target: engine.vm.editingTarget?.id ?? null});
        engine.vm.on('targetsUpdate', onTargets);
        this.disposers.push(() => engine.vm.off('targetsUpdate', onTargets));
        // 位置：换角色 / 页 / 造型 / 声音立刻发，视口（滚动、缩放）每 300ms 看一次
        const sendWhere = (): void => this.sendWhere();
        this.disposers.push(onWhereChanged(sendWhere));
        /*
         * 视口（滚动、缩放）没有统一的事件，只能看：有人跟随我时每帧看一次（他要跟着我的视口走，
         * 慢了就是一顿一顿的），没人跟随时半秒看一次（只给"跳到他那里"用）。
         */
        let lastWhereAt = 0;
        let whereFrame = 0;
        const tickWhere = (now: number): void => {
            whereFrame = requestAnimationFrame(tickWhere);
            const followed = this.peers.some(p => p.following === this.awareness.clientID);
            if (now - lastWhereAt >= (followed ? 33 : 500)) {
                lastWhereAt = now;
                sendWhere();
            }
        };
        whereFrame = requestAnimationFrame(tickWhere);
        this.disposers.push(() => cancelAnimationFrame(whereFrame));
        // 我在跟随谁也发出去：被跟随的人据此决定要不要发布局
        this.disposers.push(onFollowChanged(() => this.set({following: currentFollow()?.clientId ?? null})));
        // 我拿着哪些元素：别人据此锁住它们（见 surfaces 的 reportHolding）
        this.disposers.push(onLocalHolding(() => this.set({holding: currentHolding()})));
        // 我在编辑哪个自制积木：别人据此不能同时改它（见 collab/procLock）
        this.disposers.push(onLocalProcEdit(() => this.set({procEdit: currentProcEdit()})));
        sendWhere();
        this.recompute();
        bindFollowGraph(id => this.peers.find(p => p.clientId === id)?.following ?? null, this.awareness.clientID);
    }

    /**
     * 合并后节流发送：空闲时的第一次立刻发（不等），之后 33ms 内的改动合成一次。
     * 只等不发的话，每次移动都至少晚 33ms 才出门，对方看到的指针、视口总是慢半拍。
     */
    private lastSent = 0;
    set (patch: Record<string, unknown>): void {
        Object.assign(this.pending, patch);
        if (this.timer) {
            return;
        }
        const wait = 33 - (performance.now() - this.lastSent);
        if (wait <= 0) {
            this.flushPending();
            return;
        }
        this.timer = window.setTimeout(() => {
            this.timer = 0;
            this.flushPending();
        }, wait);
    }

    private flushPending (): void {
        this.lastSent = performance.now();
        const cur = this.awareness.getLocalState() ?? {};
        const next = {...cur, ...this.pending};
        // 只有离开整个编辑器、两套位置都丢失时才保留最后位置。
        // pointer=null 且 screen 有值意味着已移出工作区，必须清掉画面锚点，
        // 否则跟随层会一直优先使用旧工作区坐标，造成光标被“吸住”。
        if (typeof next.typing === 'string' && next.pointer == null && next.screen == null) {
            next.pointer = cur.pointer;
            next.screen = cur.screen;
        }
        this.pending = {};
        if (JSON.stringify(next) !== JSON.stringify(cur)) {
            this.awareness.setLocalState(next);
        }
    }

    private lastWhere = '';
    private lastLayout = '';
    private lastToolbox = '';
    private lastScrolls = '';

    private sendWhere (): void {
        const where = readWhere();
        const sig = JSON.stringify(where);
        const patch: Record<string, unknown> = {};
        if (sig !== this.lastWhere) {
            this.lastWhere = sig;
            patch.where = where;
        }
        // 有人跟随我才发布局和所有滚动条（布局 JSON 不小、滚动区要扫一遍 DOM，平时没人要）
        const followed = this.peers.some(p => p.following === this.awareness.clientID);
        const scrolls = followed ? readScrolls() : null;
        const ssig = scrolls ? JSON.stringify(scrolls) : '';
        if (ssig !== this.lastScrolls) {
            this.lastScrolls = ssig;
            patch.scrolls = scrolls;
        }
        const layout: DockLayout | null = followed ? myLayout() : null;
        const lsig = layout ? JSON.stringify(layout) : '';
        if (lsig !== this.lastLayout) {
            this.lastLayout = lsig;
            patch.layout = layout;
        }
        const toolbox: ToolboxState | null = followed ? readToolboxState() : null;
        const tsig = toolbox ? JSON.stringify(toolbox) : '';
        if (tsig !== this.lastToolbox) {
            this.lastToolbox = tsig;
            patch.toolbox = toolbox;
        }
        if (Object.keys(patch).length) {
            this.set(patch);
        }
    }

    private recompute (): void {
        const out: Peer[] = [];
        this.awareness.getStates().forEach((s: Any, clientId: number) => {
            if (clientId === this.awareness.clientID || !s?.user?.uid) {
                return;
            }
            out.push({
                clientId,
                uid: s.user.uid,
                name: s.user.name,
                avatar: s.user.avatar ?? '',
                colour: colourOf(s.user.uid),
                target: s.target ?? null,
                pointer: s.pointer && typeof s.pointer.key === 'string' ? s.pointer : null,
                drag: s.drag && typeof s.drag.key === 'string' ? s.drag : null,
                where: s.where ?? null,
                following: typeof s.following === 'number' ? s.following : null,
                holding: s.holding && typeof s.holding.key === 'string' && Array.isArray(s.holding.ids) ? s.holding : null,
                screen: s.screen && typeof s.screen.x === 'number' ? s.screen : null,
                typing: typeof s.typing === 'string' ? s.typing.slice(0, 280) : null,
                procEdit: s.procEdit && typeof s.procEdit.key === 'string' && typeof s.procEdit.at === 'number' ? s.procEdit : null
            });
        });
        out.sort((a, b) => a.name.localeCompare(b.name));
        rememberCollabUsers(out);
        this.peers = out;
        setLivePeers(out.map(p => ({clientId: p.clientId, name: p.name, colour: p.colour, pointer: p.pointer, drag: p.drag,
            screen: p.screen, following: p.following, holding: p.holding, typing: p.typing, procEdit: p.procEdit})));
        // 我在跟随的那个人：把他的位置和布局推给跟随控制
        const f = currentFollow();
        if (f) {
            const s = this.awareness.getStates().get(f.clientId) as Any;
            followUpdate(s ? {where: s.where ?? null, layout: s.layout ?? null, toolbox: s.toolbox ?? null,
                pointer: s.pointer ?? null, screen: s.screen ?? null, scrolls: s.scrolls ?? null} : null);
        }
        this.listeners.forEach(fn => fn());
    }

    /** 我在这个房间里的 clientId */
    get clientId (): number {
        return this.awareness.clientID;
    }

    getPeers (): Peer[] {
        return this.peers;
    }

    onChange (fn: () => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    destroy (): void {
        window.clearTimeout(this.timer);
        setLivePeers([]);
        this.disposers.forEach(fn => fn());
        this.listeners.clear();
    }
}

export const installPresence = (provider: CollabProvider): Presence => new Presence(provider);

export {colourOf};
