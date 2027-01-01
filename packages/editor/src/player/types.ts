/*
 * 播放器对外的类型。单独一个文件、不引用别的模块：嵌入包的类型声明从这里生成（见 embed/types.ts），
 * 引用一多，生成出来就是整个编辑器的声明。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export type PlayerEvent =
    /** 加载进度 {loaded, total}：先是素材下载，接着是矢量造型转图片（total 会在这时变大，loaded 不倒退）。 */
    | 'progress'
    /** 作品装好了，带舞台尺寸。 */
    | 'ready'
    /** 'running' | 'stopped' | 'paused'。 */
    | 'state'
    /** 装作品失败，带一句原因。 */
    | 'error';

export interface ReleaseEvents {
    progress: {loaded: number; total: number; mediaBytes?: number};
    ready: {width: number; height: number};
    state: 'running' | 'stopped' | 'paused';
    greenFlag: undefined;
    activity: undefined;
    missingExtension: string;
    logLevel: string;
    error: string;
}

/** 交给控制条、虚拟按键、截图和状态组件的接口。 */
export interface ReleaseControls {
    readonly kind: 'gandi3-release';
    start(): void;
    stop(): void;
    setPaused(paused: boolean): void;
    isPaused(): boolean;
    setMuted(muted: boolean): void;
    key(key: string, down: boolean): void;
    joystick(id: string, direction: number, distance: number): void;
    getMonitoredKeys(): Array<string | number>;
    getVirtualControlConfig(): Record<string, unknown>;
    setVirtualControlConfig(config: Record<string, unknown>): void;
    screenshotAsync(): Promise<string | null>;
    showLog(): void;
    closePanel(panel: 'leaderboard' | 'achievement'): void;
    on<K extends keyof ReleaseEvents>(event: K, listener: (data: ReleaseEvents[K]) => void): () => void;
}

/** 挂载组件持有。页面其余组件只需要 controls。 */
export interface ReleasePlayer {
    readonly controls: ReleaseControls;
    setUsername(username: string): void;
    load(data: ArrayBuffer): Promise<void>;
    destroy(): void;
}

export interface PlayerHandle {
    /** 播放器用的那台 scratch-vm（虚拟按键、读变量、扩展通知）。 */
    vm: Any;
    /** 装一份作品（普通 sb3 的字节）。造型都转成图片后才 resolve；装好不自动开始。 */
    load: (data: ArrayBuffer) => Promise<void>;
    /** 绿旗。尽量在用户手势里调：浏览器只在手势里允许出声。 */
    start: () => void;
    stop: () => void;
    setPaused: (paused: boolean) => void;
    isPaused: () => boolean;
    setMuted: (muted: boolean) => void;
    /** 舞台截图（data URL）。包含扩展在舞台上另加的画布（如 Vapor 3D），按屏幕位置合成。 */
    screenshot: (width: number, height: number, format?: 'png' | 'jpeg') => string | null;
    /**
     * 同上，但等到下一帧动画回调里再拍：没开 preserveDrawingBuffer 的 WebGL 扩展画布只有这时读得到。
     * 宿主做截图评论这类不赶时间的截图用这个。
     */
    screenshotAsync: (width: number, height: number, format?: 'png' | 'jpeg') => Promise<string | null>;
    /** 虚拟按键：和真键盘走同一条路。 */
    key: (key: string, isDown: boolean) => void;
    on: (event: PlayerEvent, listener: (data?: Any) => void) => () => void;
    /**
     * 停下、清空作品、卸掉界面和输入。引擎本身整页只有一份，不会释放；卸掉之后可以再挂到
     * 别的元素上（站内从一个作品跳到另一个作品）。
     */
    destroy: () => void;
}
