import {useSyncExternalStore} from 'react';

/**
 * 地图页画布这一半的编辑状态：手上拿着哪把工具、哪块瓦片，看的是哪一层、镜头在哪，以及撤销栈。
 * 外壳自己的那一半（六把工具、页签、右卡片在看谁）在 editor/state.ts。
 *
 * 都是「这个人此刻怎么在用编辑器」，不是作品的一部分，所以不进 VM、不存作品；切到别的
 * 页签再切回来要还在，所以也不放在组件的 state 里。按角色各存一份。
 */

export type Tool = 'select' | 'brush' | 'eraser' | 'line' | 'rect' | 'bucket' | 'picker' | 'terrain' | 'object' | 'tint' | 'pixel' | 'pan';

/** 手上的印章：几格宽几格高，每格是图块集里的瓦片号（0 是这一格不画）。 */
export interface Stamp {
    width: number;
    height: number;
    tiles: number[];
    /** 这枚印章取自哪套图块集。 */
    tilesetId: string;
}

export interface CellEdit {
    c: number;
    r: number;
    before: number;
    after: number;
}

/** 画在格子上的一笔。 */
export interface CellsEntry {
    kind?: 'cells';
    mapId: string;
    layerId: string;
    cells: CellEdit[];
}

/** 别的改动（加删图层、地图、物件）：自己带着怎么退回去、怎么再做一遍。 */
export interface OpEntry {
    kind: 'op';
    undo: () => void;
    redo: () => void;
    /**
     * 连着改同一样东西（横拖一个数值框、连敲同一行）只算一步：同一个 tag、隔得很近的两条并成一条。
     * 不给就是每次各记一条。
     */
    tag?: string;
    at?: number;
}

export type UndoEntry = CellsEntry | OpEntry;

export interface Selection {
    c0: number;
    r0: number;
    c1: number;
    r1: number;
}

export interface Session {
    /** 画布认的那一把工具。外壳的六把工具 + 页签 + 选中的行折出来的（editor/Editor.tsx 的 toolFor）。 */
    tool: Tool;
    layerId: string | null;
    tilesetId: string | null;
    stamp: Stamp | null;
    /** 翻转位：1 水平、2 垂直、4 转置。 */
    flip: number;
    /** 印章里有好几块时，每格随机挑一块。 */
    random: boolean;
    showGrid: boolean;
    showCollision: boolean;
    /** 染色工具手上的颜色：调色板里的号，0 是去掉染色。 */
    tintIndex: number;
    /** 地图页里地形工具拿着的那种地形。 */
    terrainId: string | null;
    /** 摆标记时放下去的是哪一种，和选中的那一个。 */
    objectType: string;
    objectId: string | null;
    /** 瓦片集设置里选中的那块。 */
    tileIndex: number;
    selection: Selection | null;
    /** 镜头：舞台坐标里的中心，和一个舞台单位几个屏幕像素。zoom 为 0 表示还没定过（进来时自动对好）。 */
    camX: number;
    camY: number;
    zoom: number;
    undo: UndoEntry[];
    redo: UndoEntry[];
}

const fresh = (): Session => ({
    tool: 'brush',
    layerId: null,
    tilesetId: null,
    stamp: null,
    flip: 0,
    random: false,
    showGrid: true,
    showCollision: false,
    tintIndex: 0,
    terrainId: null,
    objectType: '',
    objectId: null,
    tileIndex: 0,
    selection: null,
    camX: 0,
    camY: 0,
    zoom: 0,
    undo: [],
    redo: []
});

const sessions = new Map<string, Session>();
const listeners = new Set<() => void>();
const UNDO_LIMIT = 200;

export const sessionOf = (spriteId: string): Session => {
    let session = sessions.get(spriteId);
    if (!session) {
        session = fresh();
        sessions.set(spriteId, session);
    }
    return session;
};

/** 改状态。每次都换一个新对象，订阅的组件才知道变了。 */
export const update = (spriteId: string, patch: Partial<Session>): void => {
    sessions.set(spriteId, {...sessionOf(spriteId), ...patch});
    for (const listener of listeners) {
        listener();
    }
};

const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const useSession = (spriteId: string): Session =>
    useSyncExternalStore(subscribe, () => sessionOf(spriteId));

/** 画完一笔记一条撤销；新的一笔之后，重做的那几条就不作数了。 */
export const pushUndo = (spriteId: string, entry: UndoEntry): void => {
    if (entry.kind !== 'op' && entry.cells.length === 0) {
        return;
    }
    const session = sessionOf(spriteId);
    update(spriteId, {undo: [...session.undo.slice(-(UNDO_LIMIT - 1)), entry], redo: []});
};

/** 角色删了：它的编辑状态不留。 */
export const forget = (spriteId: string): void => {
    sessions.delete(spriteId);
};
