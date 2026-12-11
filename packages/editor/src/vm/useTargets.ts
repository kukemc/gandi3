import {useCallback, useSyncExternalStore} from 'react';
import {engine} from './engine';
import {asSceneScope, getSpriteScenes, SceneScope} from './sprites';
import {onThumbReady, thumbKey, thumbUrlNow} from './assetThumbs';

/**
 * 角色列表要的那些字段 —— **不含每帧都在变的坐标**。
 *
 * 位置、大小、方向另走 {@link useTargetMotion}。原因见下面 `useTargets` 的注释：
 * 作品一跑起来，`targetsUpdate` 每秒来二十多次，而其中绝大多数只是某个角色动了
 * 一步。把坐标放在这份快照里，等于每秒让整个编辑器重画二十多次。
 */
export interface TargetSummary {
    id: string;
    /** 纯名字：文件夹是单独的 `folder` 字段，不再带前缀。 */
    name: string;
    /** 角色在舞台级命名空间里的文件夹（路径用 / 分隔），空串是根；舞台恒为空串。 */
    folder: string;
    isStage: boolean;
    costumeUrl: string | null;
    costumeCount: number;
    soundCount: number;
    visible: boolean;
    /**
     * 这个角色在哪些场景里出现：`'*'` 全部、一串场景 id、`null` 单场景。
     *
     * 角色列表要它来分出「跨场景」那一组和行上的角标。VM 把它放进 targetsUpdate
     * 的载荷最好（一次就够），没放就逐个问一次 —— 一次更新几十个角色，都是内存里
     * 的查表。
     */
    sceneSet: SceneScope;
}

/** 每帧都在变的那几个数，只有「选中角色」那一栏在看。 */
export interface TargetMotion {
    x: number;
    y: number;
    size: number;
    direction: number;
    /**
     * 旋转方式（all around / left-right / don't rotate）。
     *
     * 它不像坐标那样每帧在变，但它和坐标坐同一班车（targetsUpdate 的载荷），
     * 而且只有角色信息栏一家在看。放进角色表就得让整个编辑器陪着重画一次，
     * 所以搭在这儿。
     */
    rotationStyle: string;
}

export interface TargetsSnapshot {
    targets: TargetSummary[];
    editingTargetId: string | null;
}

const EMPTY: TargetsSnapshot = {targets: [], editingTargetId: null};
const STILL: TargetMotion = {x: 0, y: 0, size: 100, direction: 90, rotationStyle: 'all around'};

/**
 * 这个角色画不画进角色列表。
 *
 * 判据是**编辑场景**，不是前台：积木在运行时把舞台切到别的场景，用户仍然在原来那个
 * 场景里编辑，角色列表就不该跟着换走。VM 那边 `emitTargetsUpdate` 已经按编辑场景出名
 * 单了，这里是第二道闸 —— 留着的那份名单是上一次 targetsUpdate 的，中间可能又切过。
 *
 * 编辑场景可以是休眠的，它的角色不在 `runtime.targets` 里，所以要用
 * `getTargetInAnyScene` 找，不能用 `getTargetById`。
 *
 * @param id target id
 * @returns 在不在编辑场景里；没有场景管理器时一律算在（单场景作品行为不变）
 */
const inEditingScene = (id: string): boolean => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const runtime = engine.vm.runtime as any;
    const scenes = runtime?.scenes;
    if (!scenes || typeof scenes.isEditing !== 'function') {
        return true;
    }
    const target = scenes.getTargetInAnyScene?.(id) ?? runtime.getTargetById?.(id);
    return !!target && scenes.isEditing(target);
};

/**
 * 外观变了但名单没变时，最快多久刷一次列表。
 *
 * 显隐和造型是脚本每帧都在改的东西（射击作品里子弹一闪一闪的就是在改显隐），
 * 而列表上那点变化一秒闪三十次没人看得见 —— 一百二十九行全部重画倒是实打实
 * 的一笔钱。名单本身变了（加删角色、改名、换场景）照旧立刻刷，不走这条限速。
 *
 * 限的是**连着来的那些**：第一次立刻发，之后 200ms 内最多再发一次。只做「攒够
 * 200ms 再发」的话，用户自己点一下那只眼睛也要等这 200ms —— 一次孤立的点击本来
 * 就不该被限速，而它恰恰是唯一有人盯着看的那一次。
 */
const APPEARANCE_MS = 200;
const RUNNING_APPEARANCE_MS = 1000;

/**
 * 角色列表上的图标：64 px 的小图（vm/assetThumbs），不再把整张原图 base64 了塞进 `<img>`（#349）。
 * 没做好的这一次先沿用这个角色上一张图标，做好了 onThumbReady 再刷一遍，换造型时不闪。
 */
const ICON_SIZE = 64;

/** 场景集合是值语义，逐个比。 */
const sameScenes = (x: SceneScope, y: SceneScope): boolean => {
    if (x === y) {
        return true;
    }
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) {
        return false;
    }
    return x.every((id, i) => id === y[i]);
};

/** 名单本身：谁在、叫什么、在哪些场景里。变了就得立刻刷。 */
const sameIdentity = (a: TargetSummary, b: TargetSummary): boolean =>
    a.id === b.id && a.name === b.name && a.folder === b.folder && a.isStage === b.isStage &&
    sameScenes(a.sceneSet, b.sceneSet);

/** 长相：缩略图、素材数、显隐。变了可以慢一点刷。 */
const sameLook = (a: TargetSummary, b: TargetSummary): boolean =>
    a.costumeUrl === b.costumeUrl && a.costumeCount === b.costumeCount &&
    a.soundCount === b.soundCount && a.visible === b.visible;

/**
 * 整个编辑器共用的一份角色表。
 *
 * 以前每个 `useTargets()` 各挂一份监听、各建一份数组：App、角色面板、书包三处，
 * 于是同一件事被算三遍。现在监听只挂一次，快照只算一次，谁要谁订阅。
 */
class TargetStore {
    /** 上一次 targetsUpdate 的原样名单，过滤之前的那份。 */
    private raw: TargetSummary[] = [];
    private editing: string | null = null;
    private motion = new Map<string, TargetMotion>();
    /** 上一帧的 raw 按 id 查：沿用没变的摘要对象、没做好的图标先用上一张。 */
    private byId = new Map<string, TargetSummary>();
    /** onUpdate 里和上面两张换着用的空表。 */
    private motionSpare = new Map<string, TargetMotion>();
    private byIdSpare = new Map<string, TargetSummary>();

    /** 对外那份，只在真的变了的时候换新对象 —— React 靠引用相等来省一次重画。 */
    private snapshot: TargetsSnapshot = EMPTY;

    /** 上一次发布的时刻；外观那一档按它限速，见 scheduleLook。 */
    private lookAt = 0;

    private structural = new Set<() => void>();
    private motionSubs = new Set<() => void>();
    private attached = false;
    /** 坐标的通知攒到下一帧再发：VM 一秒发二十多次，界面一秒画六十帧就够了。 */
    private motionFrame = 0;
    /** 只有长相变了的那次刷新，排队等着；见 APPEARANCE_MS。 */
    private lookTimer = 0;
    /** 上一次 targetsUpdate 的载荷，图标做好之后照它重算一遍。 */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private lastData: any = null;
    /** 还在等的图标（thumbKey）。 */
    private waitingIcons = new Set<string>();

    subscribeStructural(fn: () => void): () => void {
        this.attach();
        this.structural.add(fn);
        return () => {
            this.structural.delete(fn);
        };
    }

    subscribeMotion(fn: () => void): () => void {
        this.attach();
        this.motionSubs.add(fn);
        return () => {
            this.motionSubs.delete(fn);
        };
    }

    getSnapshot(): TargetsSnapshot {
        return this.snapshot;
    }

    getMotion(id: string | null): TargetMotion {
        return (id && this.motion.get(id)) || STILL;
    }

    /*
     * 监听只挂一次，而且再也不摘。
     *
     * 摘的话要数引用计数，而这三个事件的回调本来就极轻（真正的活在
     * `rebuild` 里，没人订阅时它照样得算，因为下一个订阅者要的是最新的那份）。
     * 编辑器活多久这份表就活多久，和 `engine` 一样是单例。
     */
    private attach(): void {
        if (this.attached) {
            return;
        }
        this.attached = true;
        const vm = engine.vm;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        vm.on('targetsUpdate', (data: any) => this.onUpdate(data));
        // 换编辑场景 / 进出场不一定发 targetsUpdate，可「谁在编辑」变了，过滤要重来一遍。
        vm.on('SCENES_UPDATE', () => this.rebuild());
        vm.on('SCENE_SWITCHED', () => this.rebuild());
        onThumbReady(key => {
            if (this.waitingIcons.has(key) && this.lastData) {
                this.onUpdate(this.lastData);
            }
        });
        // 名单可能早就有了 —— 作品加载完的时候这些面板还没上屏。
        vm.emitTargetsUpdate?.();
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private onUpdate(data: any): void {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const list = (data?.targetList ?? []) as any[];
        this.lastData = data;
        this.editing = data?.editingTarget ?? null;
        /*
         * 这条每帧都跑（作品在动就来）：上一帧的两张表换着用，不每帧 new Map；
         * 字段全没变的角色沿用上一帧那个摘要对象（rebuild 照样每次跑，比的结果不变）。
         */
        const wasMoving = this.motion;
        const wasById = this.byId;
        this.motion = this.motionSpare;
        this.byId = this.byIdSpare;
        this.motion.clear();
        this.byId.clear();
        this.waitingIcons.clear();
        const raw: TargetSummary[] = new Array(list.length);
        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            /*
             * 没动的角色沿用上一帧那个对象。
             *
             * useSyncExternalStore 用 Object.is 比快照，换个新对象就等于「变了」——
             * 一百二十九个角色里通常只有几个在动，没必要让底下那一栏跟着每个都重画。
             */
            const was = wasMoving.get(t.id);
            const x = t.x ?? 0;
            const y = t.y ?? 0;
            const size = t.size ?? 100;
            const direction = t.direction ?? 90;
            const rotationStyle = t.rotationStyle ?? 'all around';
            this.motion.set(t.id, (was &&
                was.x === x && was.y === y &&
                was.size === size && was.direction === direction &&
                was.rotationStyle === rotationStyle) ? was : {x, y, size, direction, rotationStyle});
            const prev = wasById.get(t.id);
            const next: TargetSummary = {
                id: t.id,
                name: t.name,
                folder: typeof t.folder === 'string' ? t.folder : '',
                isStage: !!t.isStage,
                costumeUrl: t.costume?.asset ? this.iconOf(t.costume.asset, prev) : (t.costume?.url ?? null),
                costumeCount: t.costumeCount ?? 0,
                soundCount: t.soundCount ?? 0,
                visible: t.visible !== false,
                sceneSet: t.sceneSet === undefined ?
                    getSpriteScenes(t.id) :
                    asSceneScope(t.sceneSet)
            };
            const one = (prev && sameIdentity(prev, next) && sameLook(prev, next)) ? prev : next;
            raw[i] = one;
            this.byId.set(t.id, one);
        }
        this.raw = raw;
        this.motionSpare = wasMoving;
        this.byIdSpare = wasById;
        this.rebuild();
        this.pingMotion();
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private iconOf(asset: any, prev: TargetSummary | undefined): string | null {
        const url = thumbUrlNow(asset, ICON_SIZE);
        if (url) {
            return url;
        }
        const key = thumbKey(asset, ICON_SIZE);
        if (key) {
            this.waitingIcons.add(key);
        }
        return prev?.costumeUrl ?? null;
    }

    /**
     * 重算对外那份快照；和上一份一模一样就原样留着。
     *
     * 这一步是整件事的关键。作品跑起来的时候 `targetsUpdate` 一秒来二十多次，
     * 但九成九只是某个角色挪了一步 —— 列表里该画的东西一个字都没变。原来这里
     * 每次都 `setState` 一个全新的数组，于是 `App` 的 `panels` memo 失效、四百
     * 个面板定义全部重建、挂着的每个面板跟着重画。实测九千积木一百二十九个角色
     * 的作品，光这一条就占掉主线程 **六成** 的脚本时间（CPU profile 里
     * `buildPanels` + React 协调排在最前面），机器慢一点就直接卡死。
     *
     */
    private rebuild(): void {
        const next = this.raw.filter(t => inEditingScene(t.id));
        const prev = this.snapshot;
        const sameList = prev.editingTargetId === this.editing &&
            prev.targets.length === next.length &&
            next.every((t, i) => sameIdentity(t, prev.targets[i]));
        if (sameList) {
            // 名单没动，只是有人换了造型或者一闪一闪的：排队慢慢刷。
            if (!next.every((t, i) => sameLook(t, prev.targets[i]))) {
                this.scheduleLook();
            }
            return;
        }
        this.publish(next);
    }

    private publish(next: TargetSummary[]): void {
        if (this.lookTimer) {
            clearTimeout(this.lookTimer);
            this.lookTimer = 0;
        }
        this.lookAt = Date.now();
        this.snapshot = {editingTargetId: this.editing, targets: next};
        for (const fn of this.structural) {
            fn();
        }
    }

    /**
     * 外观变了：**先发，再限速**。
     *
     * 距上一次发布已经够久（多半就是用户刚点了那只眼睛，或者切了造型），当场发，
     * 一点延迟都没有；紧接着再来的（脚本每帧改显隐那种）才排进队里，200ms 之内
     * 最多再发一次。
     */
    private scheduleLook(): void {
        if (this.lookTimer) {
            return;
        }
        // 作品在跑：主角走路每几帧换一次造型，缩略图跟着刷就是整个角色栏每秒重画五次，游戏一卡一卡的
        const running = (engine.vm?.runtime as {threads?: unknown[]} | undefined)?.threads?.length;
        const wait = (running ? RUNNING_APPEARANCE_MS : APPEARANCE_MS) - (Date.now() - this.lookAt);
        if (wait <= 0) {
            this.publish(this.raw.filter(t => inEditingScene(t.id)));
            return;
        }
        this.lookTimer = window.setTimeout(() => {
            this.lookTimer = 0;
            // 用排队这段时间里最新的那份，不是当初排队时的那份。
            this.publish(this.raw.filter(t => inEditingScene(t.id)));
        }, wait);
    }

    /** 坐标变了，攒到下一帧再通知 —— 通知的只有「选中角色」那一栏。 */
    private pingMotion(): void {
        if (this.motionFrame || this.motionSubs.size === 0) {
            return;
        }
        this.motionFrame = requestAnimationFrame(() => {
            this.motionFrame = 0;
            for (const fn of this.motionSubs) {
                fn();
            }
        });
    }
}

const store = new TargetStore();

/**
 * The VM's target list, kept in React state.
 *
 * targetsUpdate carries everything the sprite pane needs already, including
 * the costume the thumbnail should show, so nothing here reaches into the
 * runtime to fetch more.
 *
 * 返回的对象**只在列表真的变了的时候才换新的**：角色改名、换造型、显隐、加删
 * 角色。角色在舞台上动来动去不算变 —— 那些数在 {@link useTargetMotion} 里。
 */
export const useTargets = (): TargetsSnapshot => useSyncExternalStore(
    useCallback((fn: () => void) => store.subscribeStructural(fn), []),
    () => store.getSnapshot(),
    () => EMPTY
);

/**
 * 一个角色此刻的位置 / 大小 / 方向，跟着 VM 走。
 *
 * 只有角色面板底下那一栏在用。单拎出来是为了让它自己重画就够了，不必拖着整个
 * 编辑器一起：这几个数一秒要变二十多次。
 *
 * @param id 要看哪个角色；null 表示没选中，返回一份不动的占位
 * @returns 该角色的 x / y / 大小 / 方向 / 旋转方式
 */
export const useTargetMotion = (id: string | null): TargetMotion => useSyncExternalStore(
    useCallback((fn: () => void) => store.subscribeMotion(fn), []),
    useCallback(() => store.getMotion(id), [id]),
    () => STILL
);
