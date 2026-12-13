/**
 * 舞台缩放：倍率怎么定、怎么吸附到整数个屏幕像素，以及这份选择存在哪儿。
 *
 * 舞台面板量完自己有多大之后来这里问「这一次按几倍画」（resolveScale）；滚轮 / 快捷键的
 * 一步（stepScale）也走这里。全部是纯计算：不碰 DOM、不碰引擎，存的那份也只是 localStorage，
 * 所以单元测试能单独跑（__tests__/stageZoom.mjs）。
 *
 * 起名别和同目录的组件只差大小写（比如再来一个 `StageZoom.ts`）：Windows / macOS 的文件系统
 * 分不清大小写，`import './StageZoom'` 会解析到这个文件上，组件就没了。
 *
 * 「整数倍」和「像素对齐」是两件事：
 *
 * - 整数倍说的是倍率本身是 1、2、3 —— 640 × 360 的舞台在 200% 下正好是 1280 × 720。
 * - 像素对齐说的是 1 个舞台像素正好落在整数个**屏幕**像素上（倍率 × 设备像素比是整数），
 *   不然有的行被画两遍、有的行被跳过一遍，像素画粗细不均、截图尺寸也不是整数。高分屏上
 *   150% 也是对齐的（1 个舞台像素 = 3 个屏幕像素），所以两者不能互相代替。
 */

/** 舞台画多大由什么说了算。 */
export type StageZoomMode = 'fit' | 'fitInteger' | 'manual';

export interface StageZoom {
    /**
     * - `fit`：铺满面板 —— 一直以来的做法，面板多大画面就多大。
     * - `fitInteger`：放得下的最大整数倍（100%、200%……）。
     * - `manual`：用 `scale` 说的那个倍率。
     */
    mode: StageZoomMode;
    /** `manual` 模式下的倍率，1 是 100%。别的模式不看它。 */
    scale: number;
    /** 像素对齐：1 个舞台像素正好是整数个屏幕像素，不重复画、也不跳过任何一行 / 一列。 */
    pixelAlign: boolean;
}

export interface StageSize {
    width: number;
    height: number;
}

/** 浮点误差的容差：别让 2.9999999996 被当成「不到 3 倍」。 */
const EPS = 1e-6;

/** 手动填的倍率最多存这么大；真正能画多大由绘制缓冲的上限说了算（见 maxScale）。 */
const STORED_SCALE_MAX = 64;

/** 没开像素对齐时，手动倍率的下限：再小就看不清是画面了。 */
const MIN_SCALE = 0.1;

const clamp = (value: number, low: number, high: number): number =>
    Math.min(Math.max(value, low), high);

/** 是不是整数（容差内）。 */
export const isWhole = (value: number): boolean => Math.abs(value - Math.round(value)) < EPS;

/** 设备像素比：1 个 CSS 像素是几个屏幕像素。拿不到就当 1。 */
export const deviceRatio = (): number =>
    (typeof window !== 'undefined' && window.devicePixelRatio) || 1;

/** 这个倍率下，1 个舞台像素是不是正好整数个屏幕像素。 */
export const isPixelAligned = (scale: number, dpr: number): boolean => isWhole(scale * dpr);

/** 不超过 scale 的最大对齐倍率；再小也得 1 个屏幕像素对 1 个舞台像素。 */
export const alignDown = (scale: number, dpr: number): number =>
    Math.max(1, Math.floor(scale * dpr + EPS)) / dpr;

/** 离 scale 最近的对齐倍率。 */
export const alignNearest = (scale: number, dpr: number): number =>
    Math.max(1, Math.round(scale * dpr)) / dpr;

/**
 * 倍率的上限：绘制缓冲一条边不超过 bufferMax 个屏幕像素（见 vm/engine 的 STAGE_BUFFER_MAX_PX）。
 * 开了像素对齐时上限本身也得是对齐的，不然夹到上限又不对齐了。
 * @param stage 舞台有多少格
 * @param dpr 设备像素比
 * @param pixelAlign 是否开了像素对齐
 * @param bufferMax 缓冲一条边最多多少屏幕像素
 * @returns 能用的最大倍率
 */
export const maxScale = (
    stage: StageSize, dpr: number, pixelAlign: boolean, bufferMax: number
): number => {
    const longest = Math.max(stage.width, stage.height, 1);
    const room = bufferMax / longest;
    return (pixelAlign ? Math.max(1, Math.floor(room + EPS)) : room) / dpr;
};

/** 手动倍率的下限。 */
export const minScale = (dpr: number, pixelAlign: boolean): number =>
    (pixelAlign ? 1 / dpr : MIN_SCALE);

/**
 * 面板量完自己有多大之后，这一次按几倍画。
 * @param zoom 现在的选择（模式、手动倍率、像素对齐）
 * @param fit 铺满面板时的倍率：面板宽高各除以舞台宽高，取小的那个
 * @param dpr 设备像素比
 * @param stage 舞台有多少格
 * @param bufferMax 绘制缓冲一条边最多多少屏幕像素
 * @returns 这次画几倍
 */
export const resolveScale = (
    zoom: StageZoom, fit: number, dpr: number, stage: StageSize, bufferMax: number
): number => {
    const top = maxScale(stage, dpr, zoom.pixelAlign, bufferMax);
    if (zoom.mode === 'manual') {
        const wanted = clamp(zoom.scale, minScale(dpr, zoom.pixelAlign), top);
        return zoom.pixelAlign ? Math.min(alignNearest(wanted, dpr), top) : wanted;
    }
    if (zoom.mode === 'fitInteger') {
        // 放不下 100% 也按 100% 画：整数倍里没有比它更小的，多出来的部分让面板滚。
        const whole = Math.min(Math.max(1, Math.floor(fit + EPS)), top);
        if (!zoom.pixelAlign) {
            return whole;
        }
        /*
         * 开了像素对齐：整数倍里挑一个对得齐的 —— 1.5 倍屏上 200% 是 3 个屏幕像素，300% 是
         * 4.5 个，不行。一个都对不齐（1.25 倍屏）就照像素对齐的规矩退到放得下的那一档。
         */
        for (let k = Math.floor(whole + EPS); k >= 1; k--) {
            if (isWhole(k * dpr)) {
                return k;
            }
        }
        return Math.min(alignDown(whole, dpr), top);
    }
    // 铺满面板：本来是多少就是多少；开了像素对齐就退到放得下的那一档。
    return zoom.pixelAlign ? Math.min(alignDown(fit, dpr), top) : fit;
};

/**
 * 滚轮 / 快捷键的一步：优先停在整数倍。
 *
 * 现在不在整数倍上（铺满面板量出来的 112.5% 之类）就先走到最近的那一档整数倍，之后每次
 * 一整倍；到底之后不再变小。开了像素对齐时一步是 1 个屏幕像素 —— 设备像素比是 1 时正好
 * 就是整数倍；1.5 倍屏上 200% 是 3 个屏幕像素、300% 是 4.5 个，对不齐，只能按屏幕像素走。
 * @param current 现在的倍率
 * @param direction 1 放大，-1 缩小
 * @param dpr 设备像素比
 * @param stage 舞台有多少格
 * @param pixelAlign 是否开了像素对齐
 * @param bufferMax 绘制缓冲一条边最多多少屏幕像素
 * @returns 走完这一步之后的倍率
 */
export const stepScale = (
    current: number, direction: 1 | -1, dpr: number, stage: StageSize, pixelAlign: boolean,
    bufferMax: number
): number => {
    const unit = pixelAlign ? dpr : 1;
    const steps = current * unit;
    const next = (direction > 0 ? Math.floor(steps + EPS) + 1 : Math.ceil(steps - EPS) - 1) / unit;
    // 已经在下限以下（手动填的 50%）就别借着「缩小」把它放大；同理别把超过上限的缩回来。
    const low = Math.min(pixelAlign ? 1 / dpr : 1, current);
    const high = Math.max(maxScale(stage, dpr, pixelAlign, bufferMax), current);
    return clamp(next, low, high);
};

/** 给人看的百分比：125、66.7（最多一位小数）。 */
export const percentOf = (scale: number): number => Math.round(scale * 1000) / 10;

/* --- 存下来的那份选择 --------------------------------------------------- */

const KEY = 'gandi3.stageZoom';

const DEFAULTS: StageZoom = {mode: 'fit', scale: 1, pixelAlign: false};

/** 存过的、手改坏的值：只留认得出来的。 */
const normalize = (value: unknown): StageZoom => {
    const raw = (value && typeof value === 'object' ? value : {}) as Partial<StageZoom>;
    return {
        mode: raw.mode === 'fitInteger' || raw.mode === 'manual' ? raw.mode : 'fit',
        scale: typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale > 0 ?
            Math.min(raw.scale, STORED_SCALE_MAX) : 1,
        pixelAlign: raw.pixelAlign === true
    };
};

const read = (): StageZoom => {
    try {
        const raw = window.localStorage.getItem(KEY);
        return normalize(raw ? JSON.parse(raw) : null);
    } catch {
        // 读不到（隐私模式、存坏了）就是还没选过。
        return {...DEFAULTS};
    }
};

let zoom: StageZoom = read();

/** 舞台面板上一次量出来的实际倍率：控制条上的读数、滚轮 / 快捷键的步进都从它出发。 */
let shown = 1;

const listeners = new Set<() => void>();

const announce = (): void => {
    for (const fn of [...listeners]) {
        fn();
    }
};

export const getStageZoom = (): StageZoom => zoom;

/** 改选择（只给要改的字段）。没变就不惊动人。 */
export const setStageZoom = (patch: Partial<StageZoom>): void => {
    const next = normalize({...zoom, ...patch});
    if (next.mode === zoom.mode && next.scale === zoom.scale && next.pixelAlign === zoom.pixelAlign) {
        return;
    }
    zoom = next;
    try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
        // 记不住而已，这一次还是能用。
    }
    announce();
};

/** 选择变了、或者实际倍率变了，都会叫一声。 */
export const onStageZoomChanged = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

export const getStageScale = (): number => shown;

/** 舞台面板每量一次尺寸就把实际倍率报过来；没变就不惊动人。 */
export const reportStageScale = (scale: number): void => {
    if (!(scale > 0) || Math.abs(scale - shown) <= EPS * Math.max(1, scale)) {
        return;
    }
    shown = scale;
    announce();
};
