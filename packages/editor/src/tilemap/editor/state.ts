import {useSyncExternalStore} from 'react';

/**
 * 地图页外壳的状态：手上是哪把工具、往下画的是什么、左边选中的是图层还是「标记」、右卡片在看谁。
 *
 * 和 session.ts 是一对：那边是画布要用的（印章、镜头、撤销栈……），这边是外壳自己的。
 * 都是「这个人此刻怎么在用编辑器」，不进作品；按角色各一份，切走页签再回来还在。
 */

/** 前六把只管「怎么画」格子；画像素改的是瓦片图。 */
export type UiTool = 'brush' | 'rect' | 'bucket' | 'eraser' | 'picker' | 'select' | 'pixel' | 'pan';
/** 画的工具往下画的是什么：就是左卡片的四个页签。 */
export type Content = 'tiles' | 'terrain' | 'pattern' | 'tint';
export type RectMode = 'fill' | 'outline' | 'line';
export type MarkTool = 'pick' | 'place' | 'pan';
export type SetupTool = 'look' | 'collide' | 'tag' | 'property' | 'terrain' | 'span' | 'pan';
export type Collide = 'none' | 'solid' | 'platform';

/** 右卡片在看谁。 */
export type Inspect =
    | {kind: 'layer'; id: string}
    | {kind: 'marker'; id: string}
    | {kind: 'tile'; tilesetId: string; index: number}
    | {kind: 'map'; id: string}
    | {kind: 'terrain'; tilesetId: string; id: string};

export interface Ui {
    tool: UiTool;
    content: Content;
    rectMode: RectMode;
    /** 油漆桶：整层同一种的都填，不看连不连着。 */
    bucketAll: boolean;
    /** 画像素的颜色、笔粗（1–8 像素）、是不是在擦。 */
    pixelColour: string;
    pixelSize: number;
    pixelErase: boolean;
    /** 左边选中的是「标记」那一行（否则是 session.layerId 那一层）。 */
    markers: boolean;
    markTool: MarkTool;
    /** 「摆角色」手上拿着的角色名；没拿就是 null。 */
    markSprite: string | null;
    /** 编辑器里暂时不画标记（不进作品）。 */
    hideMarkers: boolean;
    inspect: Inspect | null;
    /** 整页是瓦片集设置：画布换成放大的瓦片图。 */
    setup: boolean;
    setupTool: SetupTool;
    setupCollide: Collide;
    /** 刷碰撞用的形状名；空串是整格。 */
    setupShape: string;
    /** 刷标签刷的是第几枚（`tagNames` 的下标）。 */
    setupTag: number;
    propertyName: string;
    propertyValue: string;
    propertyMode: 'write' | 'erase';
    setupTerrain: string | null;
    /** 地形工具：点的瓦片记成「也算这种」（等于 Shift 点）。 */
    setupJoin: boolean;
    /**
     * 地形工具在做什么：null 是在瓦片上点连接；'region' 是框一片、按大小认排法；别的是正要套用的那种排法的 id
     * （作者存的带 `user:` 前缀），点一下把它的左上角放在那儿。
     */
    setupTerrainPick: string | null;
    /** 框出来的那一片能套的几种排法（第一种已经套上了），右卡片里给作者换。 */
    setupCandidates: {at: number; w: number; h: number; ids: string[]} | null;
    /** 瓦片集设置里瓦片图放大几倍（1 是进来时的大小）。 */
    setupZoom: number;
    /** 合成大瓦片：框住的整片合成一块（'whole'），还是按宽高一块块切开（'each'）。 */
    setupSpanMode: 'whole' | 'each';
    setupSpanW: number;
    setupSpanH: number;
    /** 规则层上临时把左卡片下半换回瓦片面板，好挑瓦片。 */
    pickTiles: boolean;
}

const fresh = (): Ui => ({
    tool: 'brush',
    content: 'tiles',
    rectMode: 'fill',
    bucketAll: false,
    pixelColour: '#1b1b1e',
    pixelSize: 1,
    pixelErase: false,
    markers: false,
    markTool: 'place',
    markSprite: null,
    hideMarkers: false,
    inspect: null,
    setup: false,
    setupTool: 'look',
    setupCollide: 'solid',
    setupShape: '',
    setupTag: 0,
    propertyName: '',
    propertyValue: '',
    propertyMode: 'write',
    setupTerrain: null,
    setupJoin: false,
    setupTerrainPick: null,
    setupCandidates: null,
    setupZoom: 1,
    setupSpanMode: 'whole',
    setupSpanW: 2,
    setupSpanH: 2,
    pickTiles: false
});

const states = new Map<string, Ui>();
const listeners = new Set<() => void>();
const emit = (): void => {
    for (const listener of listeners) {
        listener();
    }
};
const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const uiOf = (spriteId: string): Ui => {
    let ui = states.get(spriteId);
    if (!ui) {
        ui = fresh();
        states.set(spriteId, ui);
    }
    return ui;
};

/** 改状态。每次换一个新对象，订阅的组件才知道变了。 */
export const setUi = (spriteId: string, patch: Partial<Ui>): void => {
    states.set(spriteId, {...uiOf(spriteId), ...patch});
    emit();
};

export const useUi = (spriteId: string): Ui => useSyncExternalStore(subscribe, () => uiOf(spriteId));

/* ---- 跨角色记住的界面偏好 ---- */

export interface Prefs {
    /** 左卡片钉开着。 */
    sideOpen: boolean;
    /** 底部地图条展开着。 */
    stripOpen: boolean;
}

const PREFS_KEY = 'gandi3.tilemap.ui';
const readPrefs = (): Prefs => {
    const base: Prefs = {sideOpen: true, stripOpen: false};
    try {
        return {...base, ...(JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>)};
    } catch {
        return base;
    }
};
let prefs: Prefs = readPrefs();

export const setPrefs = (patch: Partial<Prefs>): void => {
    prefs = {...prefs, ...patch};
    try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
        // 存不进去就只是记不住
    }
    emit();
};

export const usePrefs = (): Prefs => useSyncExternalStore(subscribe, () => prefs);
