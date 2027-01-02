import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
    Doc, Fill, GradientFill, NodeId, PathNode, RasterMedia, RasterNode, SceneNode, Stroke, docBounds, emptyDoc, findNode, isGradient,
    matrixTo, newId, pathNode, pathTo, removeNodes, solid, updateNode
} from '../model/doc';
import {
    ArrayCopy, CopiedStyle, arrayCopy, buildClip, buildCompound, copyStyleOf, duplicate, editFills, editStrokes,
    freshIds, group, hasText, nudge, pasteStyle, releaseClip, releaseCompound, reorder, stampNodes, textOnPathCmd,
    textToPathCmd, ungroup
} from '../model/commands';
import {toast} from '@/ui/toast';
import {Carried, carry} from '@/ui/imageClipboard';
import {toPNG} from '../io/exportFile';
import {shouldAsk} from './bits';
import {strokeBlob} from '../model/blob';
import {brushWith, eraseWith} from '../model/paintStroke';
import {BRUSHES, BrushKind, brushLine, brushSpec, isBrushKind} from './brushes';
import {traceRaster, traceRasterColours} from './trace';
import {TraceOptions} from '../model/trace';
import {
    AnchorSnapTargets, Guide, SnapTargets, SpacingGuide, anchorSnapTargets, gridStep, snapAnchor, snapBox, snapPoint,
    snapTargets
} from '../model/snap';

/**
 * 用户点过「完成编辑」主动退出像素模式的造型（按 sheet 记）。
 * 切到别的造型再切回来时不再强行自动进像素模式，避免用户退出后反复被拉回（反馈 #774）；
 * 双击位图重新进像素模式时会清除该记录。
 */
const exitedPixelSheets = new Set<string>();
import {
    IDENTITY, Mat, Rect, Vec, apply, compose, distance, invert, rect, rectFrom, rectGrow, scaling, translation, vec
} from '../model/geom';
import {hitAnchors, hitBand, hitBandTouching, hitOutline, hitPaint, hitTest} from '../model/hit';
import {
    Anchor, PathData, effectiveCornerRadius, ellipsePath, linePath, pathBounds, polygonPath, rectanglePath, starPath
} from '../model/path';
import {
    closeSubPath, deleteAnchor, insertAnchor, moveAnchor, moveHandle,
    pruneEmpty, setJoin
} from '../model/pathEdit';
import {AnchorKey, PenTarget, PenView, anchorKey} from '../render/overlay';
import {
    Endpoint, PenEnd, PenTip, addAtTip, anchorNear, anchorPoints, backward, bendWeights, dropTip, endpointNear,
    forward, isZero, joinEndpoints, joinPaths, negate, outlineNear, patchAnchor, tipIndex
} from '../model/penEdit';
import {editCursor, penCursor} from './penCursor';
import {
    HandleId, applyToSelection, moveSelection, rotateMatrix, scaleMatrix, selectionBounds, selectionGeometryBounds, scaleSelection
} from '../model/transform';
import {handleAt, handleCursor as cursorForHandle} from '../render/frame';
import {
    GradKey, GradientTarget, dragGradient, gradientCursor, gradientHandleAt, gradientPoint,
    gradientRig
} from '../render/gradientHandles';
import {Viewport, toDocument, viewportOf, visibleDocument} from '../render/viewport';
import {DARK, drawSlice} from '../render/render';
import {Station, sendCrossEditorPaintDrop, stationAtEvent} from './transfer';
import {elementsAtScreenPoint} from '@/dock/tearOffBridge';
import {type DragGhostImage, hideDragGhost, isDragGhostSupported, showDragGhostImage} from '@/dock/dragGhost';
import {setCopiedShapes} from './editorSync';
import {Swap, swapDoc} from '../model/replaceColour';
import {bandTouching, useSnapping} from './canvasPrefs';
import {getSettings} from '@/settings';
import {createStarSpec} from '../model/starShape';
import {constrainIsolationEdit, insertIntoIsolation, isInIsolation, isolatedHitDoc, isolationParentTarget, scopeDirectIds, scopeEditableIds} from '../model/isolation';
import {ToolId} from './Tools';
import {t} from '@/i18n';

/**
 * The editor's state, and what the pointer does to it.
 *
 * One hook rather than a reducer: almost every gesture is "remember where it
 * started, then keep recomputing from the original document as the pointer
 * moves", which is a closure over the drag's start rather than a sequence of
 * actions. Recomputing from the start each frame -- rather than applying a
 * delta to the running result -- is what stops a scale from drifting as
 * floating point error accumulates over a long drag.
 */

export interface Style {
    fills: Fill[];
    strokes: Stroke[];
    /** 下一个文字块用的字体和字号。 */
    font?: string;
    size?: number;
}

/**
 * 「转为轮廓」那句确认的 key（`ui/bits.tsx` 的不再提示表）。
 *
 * 和对话框放在两处，是因为要它的是**动作**（这里），画它的是外壳
 * （`CostumeEditor`）—— 同一个字符串两边都得认得。
 */
export const ASK_TEXT_TO_PATH = 'textToPath';

/** 矢量画笔每种笔型各自的粗细，加上橡皮的，文档单位。 */
export type PaintSizes = Record<BrushKind | 'eraser', number>;

const PAINT_SIZES_KEY = 'paint2.paintSizes';
const BRUSH_KIND_KEY = 'paint2.brushKind';
const BRUSH_SMOOTH_KEY = 'paint2.brushSmooth';
const DEFAULT_BRUSH_SMOOTH = 50;

/**
 * 上次用的粗细；没记过、记坏了就用出厂值。
 *
 * 各笔型各记各的：铅笔的 4 和马克笔的 20 混成一个数，换一次笔型就得重调一次。以前只有
 * 一个 `brush`，那是色块笔型的前身，读到了就归它。
 */
const readPaintSizes = (): PaintSizes => {
    const fallback = {
        ...Object.fromEntries(BRUSHES.map(b => [b.kind, b.size])), eraser: 20
    } as PaintSizes;
    try {
        const saved = JSON.parse(window.localStorage.getItem(PAINT_SIZES_KEY) ?? 'null') as
            (Partial<PaintSizes> & {brush?: number}) | null;
        const ok = (n: unknown): n is number => typeof n === 'number' && n >= 1 && n <= 400;
        const out = {...fallback};
        for (const key of Object.keys(fallback) as (keyof PaintSizes)[]) {
            const value = key === 'blob' ? saved?.blob ?? saved?.brush : saved?.[key];
            if (ok(value)) {
                out[key] = value;
            }
        }
        return out;
    } catch {
        return fallback;
    }
};

/** 上次用的笔型；没记过就是铅笔。 */
const readBrushKind = (): BrushKind => {
    try {
        const saved = window.localStorage.getItem(BRUSH_KIND_KEY);
        return isBrushKind(saved) ? saved : 'pencil';
    } catch {
        return 'pencil';
    }
};

/** 上次用的画笔平滑 / 节点精简强度（0..100）；没记过就是 50。 */
const readBrushSmooth = (): number => {
    try {
        const raw = window.localStorage.getItem(BRUSH_SMOOTH_KEY);
        if (raw === null) {
            return DEFAULT_BRUSH_SMOOTH;
        }
        const n = Number(raw);
        return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : DEFAULT_BRUSH_SMOOTH;
    } catch {
        return DEFAULT_BRUSH_SMOOTH;
    }
};

/** 新画的图形长什么样，跟着上一次画的走。 */
const DEFAULT_STYLE: Style = {
    fills: [solid('#4c97ff')],
    strokes: [],
    font: 'Noto Sans',
    size: 32
};

/** 撤销栈的一格；pen / lone 见 penStep。 */
type Step = {doc: Doc; selection: NodeId[]; pen?: PenTip | null; lone?: string};

/** 钢笔看指针时按着哪些修饰键。 */
interface PenMods {
    ctrl: boolean;
    shift: boolean;
    alt: boolean;
}

/** 钢笔指针对着的东西，见 aimPen。坐标是文档坐标。 */
type PenAim =
    | {kind: 'close' | 'tip'; at: Vec}
    | {kind: 'connect' | 'continue'; at: Vec; end: Endpoint}
    | {kind: 'vertex'; at: Vec; id: NodeId; sub: number; index: number}
    | {kind: 'segment' | 'bend'; at: Vec; id: NodeId; sub: number; index: number; t: number}
    | {kind: 'editAnchor'; at: Vec; id: NodeId; sub: number; index: number; part: 'anchor' | 'in' | 'out'}
    | {kind: 'free'; at: Vec; guides: Guide[]}
    | {kind: 'none'};

/** 钢笔悬停的结论：覆盖层画什么、光标是什么。 */
interface PenHover {
    to: Vec | null;
    target: PenTarget | null;
    hoverEnds: NodeId | null;
    cursor: string | null;
}

const NO_AIM: PenHover = {to: null, target: null, hoverEnds: null, cursor: null};

const penTargetOf = (aim: PenAim): PenTarget | null => {
    switch (aim.kind) {
    case 'free':
    case 'none':
        return null;
    case 'segment':
    case 'bend':
        return {kind: aim.kind, id: aim.id, sub: aim.sub, index: aim.index, at: aim.at};
    default:
        return {kind: aim.kind, at: aim.at};
    }
};

const penCursorOf = (aim: PenAim, drawing: boolean): string => {
    switch (aim.kind) {
    case 'editAnchor':
        return editCursor('anchor');
    case 'bend':
        return editCursor('bend');
    case 'none':
        return editCursor('none');
    case 'close':
        return penCursor('close');
    case 'connect':
        return penCursor('connect');
    case 'vertex':
        return penCursor(drawing ? 'connect' : 'continue');
    case 'continue':
        return penCursor('continue');
    case 'tip':
        return penCursor('tip');
    case 'segment':
        return penCursor('add');
    default:
        return penCursor('none');
    }
};


/** What a drag in progress is doing. */
const MAX_PAINT_GHOST_DIM = 480;

const rasterizePaintSelection = (
    doc: Doc,
    ids: NodeId[],
    view: Viewport,
    grabDocPos: Vec,
    ownerWin: Window
): DragGhostImage | null => {
    const nodes = ids
        .map(id => findNode(doc, id))
        .filter((n): n is SceneNode => !!n);
    if (nodes.length === 0) return null;
    const box = selectionBounds(doc, ids);
    if (!box || box.width <= 0 || box.height <= 0) return null;

    const zoom = Math.max(0.1, Math.abs(view.matrix.a) || 1);
    const dpr = Math.max(1, Math.min(2, ownerWin.devicePixelRatio || 1));
    const padCss = 10;
    const cssW = Math.max(1, box.width * zoom + padCss * 2);
    const cssH = Math.max(1, box.height * zoom + padCss * 2);

    let physW = Math.max(1, Math.round(cssW * dpr));
    let physH = Math.max(1, Math.round(cssH * dpr));
    let downscale = 1;
    if (physW > MAX_PAINT_GHOST_DIM || physH > MAX_PAINT_GHOST_DIM) {
        downscale = Math.min(MAX_PAINT_GHOST_DIM / physW, MAX_PAINT_GHOST_DIM / physH);
        physW = Math.max(1, Math.round(physW * downscale));
        physH = Math.max(1, Math.round(physH * downscale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = physW;
    canvas.height = physH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const s = zoom * downscale;
    const padScaled = padCss * downscale;
    const miniView = viewportOf({
        a: s, b: 0, c: 0, d: s,
        e: padScaled - box.x * s,
        f: padScaled - box.y * s
    });
    const miniDoc: Doc = {...doc, children: nodes};

    ctx.globalAlpha = 0.92;
    drawSlice(ctx, {
        doc: miniDoc,
        view: miniView,
        width: physW,
        height: physH,
        ratio: dpr,
        theme: DARK,
        showGrid: false,
        showOrigin: false
    }, 0, nodes.length, {base: false, top: false});

    let imageData: ImageData;
    try {
        imageData = ctx.getImageData(0, 0, physW, physH);
    } catch {
        return null;
    }

    const grabCssX = Math.max(0, Math.min(cssW * downscale, (grabDocPos.x - box.x) * s + padScaled));
    const grabCssY = Math.max(0, Math.min(cssH * downscale, (grabDocPos.y - box.y) * s + padScaled));
    return {
        rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength),
        width: physW,
        height: physH,
        grabX: grabCssX * dpr,
        grabY: grabCssY * dpr
    };
};

type Drag =
    | {kind: 'none'}
    | {kind: 'move'; from: Vec; base: Doc; moved: boolean;
        /* 拖的是哪几个。记在这里而不是现查 selection：东西被拖到别的画板上时这边的
           选中会清空，再拖回来就不知道该动谁了。 */
        ids: NodeId[];
        /* Shift 按在一个已选中的图形上：抬手时没拖动才把它从选中里去掉。按下就去掉的
           话，Shift + 拖（锁轴）永远拖不动已经选中的东西 —— 它在按下那一刻就不在选中里了。 */
        untoggle?: NodeId;
        /** Alt-drag duplicates only once the pointer crosses the drag threshold. */
        copy?: boolean;
        original?: {doc: Doc; selection: NodeId[]};
        /* 已经拖到别的画板上去了：现在归谁、在那边叫什么名字。见 transfer.ts。 */
        away?: {station: Station; ids: NodeId[]};
        /* 拖出窗口到桌面空白区域时缓存的透明幽灵图像（null 表示光栅化失败无需重试）。 */
        ghost?: DragGhostImage | null}
    | {kind: 'scale'; handle: Exclude<HandleId, 'rotate'>; box: Rect; base: Doc}
    | {kind: 'rotate'; from: Vec; box: Rect; base: Doc}
    /* 框选。judge 是这一次的判定：碰到就算，还是必须完全包住。按下那一刻定死，
       拉到一半改设置不该换规矩。 */
    | {kind: 'band'; from: Vec; additive: boolean; before: NodeId[]; touching: boolean;
        /* 节点工具里在选中的路径上拉框：框住的是顶点，不是图形。before 是 Shift 追加时已选的那些。 */
        anchors?: {ids: NodeId[]; before: Set<AnchorKey>};
        /* 拉开过（超过几个屏幕像素）。节点工具里在空白处只点了一下、没拉，抬手时取消选中（#594）。 */
        moved?: boolean}
    | {kind: 'draw'; from: Vec; id: NodeId; base: Doc}
    | {kind: 'anchor'; id: NodeId; sub: number; index: number; base: Doc; moved: boolean;
        /* 撤销要退到哪儿。点轮廓加点时，base 已经含了那个新点，得另外记。 */
        undoBase?: Doc;
        /* 钢笔按着 Ctrl 点的：没拖动就在尖角 / 平滑之间切。 */
        toggle?: boolean;
        /* 这一趟拖动的吸附候选，第一次要用时收一遍（视口变了才重收）。 */
        snap?: {view: Viewport; targets: AnchorSnapTargets}}
    | {kind: 'handle'; id: NodeId; sub: number; index: number;
        side: 'in' | 'out'; base: Doc}
    /* 钢笔刚落下的那个点，接着拖就是拉出它的手柄（出去那根，来路那根是它的镜像）。 */
    | {kind: 'penDrag'; id: NodeId; sub: number; index: number; base: Doc; end: PenEnd;
        /* 按过 Alt：两根手柄不再对称，来路那根停在这里。 */
        back?: Vec;
        /* 按着空格：挪的是点本身。from 是按下空格时指针在哪，origin 是那时点在哪。 */
        space?: {from: Vec; origin: Vec};
        /* 上一次指针在哪（这个点的坐标系）：按下空格那一刻从这里算起，不从下一次移动算。 */
        last?: Vec;
        /* 这个点现在的样子（空格挪过之后就不在 base 里那个位置了）。 */
        now?: Anchor;
        /* 落在已有的点上：抬手就收笔。 */
        endAfter?: boolean}
    /* 在手上那一头按下：拖是只调它出去那根手柄；没拖就是点了一下（click 说点了做什么）。 */
    | {kind: 'penTip'; id: NodeId; sub: number; index: number; end: PenEnd; base: Doc; moved: boolean;
        click: 'trim' | 'none'; penBefore: PenTip | null}
    /* 闭合 / 接上别的线之后接着拖：拉出接缝那个点的手柄，facing 是朝来路那根。 */
    | {kind: 'penJoint'; id: NodeId; sub: number; index: number; facing: 'in' | 'out'; base: Doc}
    /* 钢笔按住 Ctrl 拖一段线：把它弯过去。 */
    | {kind: 'bend'; id: NodeId; sub: number; index: number; t: number; from: Vec; base: Doc; moved: boolean}
    /* 矢量的画笔 / 橡皮：先攒点，抬手才成形、落到文档上。 */
    | {kind: 'paint'; erase: boolean}
    /* 取色：按着拖，松手时才取。 */
    | {kind: 'pick'}
    /* 拉一块新的空白位图区域。 */
    | {kind: 'bitmapArea'; from: Vec}
    /* 拖画布上的渐变控制器。startFill 是按下那一刻的那层填充：每一次移动都从它
       算起，而不是在上一帧的结果上再改一次 —— 叠着改的话拖回原处不会回到原样。 */
    | {kind: 'grad'; target: GradientTarget; key: GradKey; base: Doc; box: Rect;
        matrix: Mat; startFill: GradientFill; start: Vec; moved: boolean};

/** How far the pointer must move before a click becomes a drag, in pixels. */
const THRESHOLD = 3;

/** 吸附的吸引范围，屏幕像素。 */
const SNAP_PIXELS = 6;

/**
 * 拖动选中的图形时，图形中心对造型中心的磁吸半径，屏幕像素（见 snap.ts 的 centre）。
 * 比 SNAP_PIXELS 大一档：进了这个圈手再抖几个像素也还吸着；不想吸时照旧按住 Alt。
 */
const CENTRE_SNAP_PIXELS = 16;

/**
 * 按着它拖就不吸附。
 *
 * Alt 是这个编辑器里「这一下用另一套」的那个键（框选时它切到跟设置相反的那条判定
 * 上去），所以吸附也跟它。Ctrl 一并认下—— 原来就是它，改成只认 Alt 会把已经用熟的
 * 人的手废掉，而两个都认没有任何代价（拖动时这两个键都没别的意思）。
 */
const snapHeldOff = (e: React.PointerEvent): boolean =>
    e.altKey || e.ctrlKey || e.metaKey;

/**
 * 缩放控制点上只认 Ctrl。
 *
 * Alt 在这里已经是「以中心为锚点缩放」（见 scaleMatrix 的 fromCentre），一个键不能
 * 同时干两件事 —— 否则想从中心缩放的人会发现吸附莫名其妙地没了。
 */
const scaleSnapHeldOff = (e: React.PointerEvent): boolean =>
    e.ctrlKey || e.metaKey;

/** 粘贴出来的东西错开多少，文档单位。 */
const PASTE_OFFSET = 10;

/**
 * 把一个位移卡到最近的 45 度方向上，长度保留在那个方向的投影上。
 *
 * 投影而不是保长：拖到偏离 44 度的地方时，投影出来的点就在指针脚下，而保长会
 * 让点甩到指针够不着的地方去。
 */
const snapToAngle = (by: Vec): Vec => {
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(by.y, by.x) / step) * step;
    const along = (by.x * Math.cos(angle)) + (by.y * Math.sin(angle));
    return vec(Math.cos(angle) * along, Math.sin(angle) * along);
};

/**
 * 拉出来的形状长什么样。
 *
 * 按下和拖动两处都要算一遍同一个形状，所以放在一处 —— 分开写过一次，结果是按
 * 下时建的是矩形、拖起来变成了椭圆。
 */
const shapeOf = (
    tool: ToolId, box: Rect, from: Vec, to: Vec, sides: number
): PathData => {
    switch (tool) {
    case 'line':
        return linePath(from, to);
    case 'rect':
        return rectanglePath(box.x, box.y, box.width, box.height);
    case 'polygon':
        return polygonPath(
            box.x + (box.width / 2), box.y + (box.height / 2),
            box.width / 2, box.height / 2, sides
        );
    case 'star':
        return starPath(
            box.x + (box.width / 2), box.y + (box.height / 2),
            box.width / 2, box.height / 2, sides
        );
    default:
        return ellipsePath(
            box.x + (box.width / 2), box.y + (box.height / 2),
            box.width / 2, box.height / 2
        );
    }
};

/**
 * 协作：别人此刻正拿着的图形（选中着、或者正在改字）。
 *
 * 两个人同时改同一个图形，协作文档里是按"整个节点"合并的：A 在改字、B 在挪它，谁后写谁赢，另一个人
 * 的改动整块丢掉，甚至一边改字一边被整体换掉，输入框里打的字跳回去。所以一个图形被一个人拿着时，
 * 别人不能再选中它（点不中、框不进、全选也跳过），等他放下（取消选中）才行。
 *
 * 由造型编辑器按协作状态设进来（见 CostumeEditor 里的 setPaintLocks）；不在协作里时是空的，什么都不拦。
 */
let lockedByOthers: ReadonlySet<NodeId> = new Set();
const lockListeners = new Set<() => void>();

export const setPaintLocks = (ids: Iterable<NodeId>): void => {
    const next = new Set(ids);
    if (next.size === lockedByOthers.size && [...next].every(id => lockedByOthers.has(id))) {
        return;
    }
    lockedByOthers = next;
    lockListeners.forEach(fn => fn());
};

export const paintLocks = (): ReadonlySet<NodeId> => lockedByOthers;

export const onPaintLocks = (fn: () => void): (() => void) => {
    lockListeners.add(fn);
    return () => lockListeners.delete(fn);
};

/**
 * 这个图形此刻在不在别人手里（它本身、它所在的组、或它是个组而组里有别人拿着的）。
 *
 * 不经过选中就改文档的地方用它挡：图层面板的拖动、右键「重命名 / 隐藏 / 锁定」都是直接改
 * 某一层，setSelection 那道闸拦不到。
 */
export const heldByOthers = (doc: Doc, id: NodeId): boolean =>
    lockedByOthers.size > 0 && touchesLocked(doc, id);

/**
 * 选中一批图形时，把别人正拿着的剔掉。
 *
 * 编辑器里所有"选中"最后都落到 setSelection 这一个口子上（点选、框选、全选、撤销恢复选区、图层面板点），
 * 在这里挡一次就全挡住了，不用去改每一条路。组也算：别人拿着组里任何一个图形时，整个组都选不中，
 * 反过来别人拿着一个组，组里的图形也选不中 —— 挪组会连带挪它们。
 */
const withoutLocked = (doc: Doc, ids: NodeId[]): NodeId[] => {
    if (!lockedByOthers.size || !ids.length) {
        return ids;
    }
    return ids.filter(id => !touchesLocked(doc, id));
};

const touchesLocked = (doc: Doc, id: NodeId): boolean => {
    if (lockedByOthers.has(id)) {
        return true;
    }
    // 这个图形在别人拿着的组里
    for (const locked of lockedByOthers) {
        const node = findNode(doc, locked);
        if (node && node.kind === 'group' && containsNode(node, id)) {
            return true;
        }
    }
    // 这个图形是个组，组里有别人拿着的
    const self = findNode(doc, id);
    if (self && self.kind === 'group') {
        for (const locked of lockedByOthers) {
            if (containsNode(self, locked)) {
                return true;
            }
        }
    }
    return false;
};

const containsNode = (group: SceneNode, id: NodeId): boolean => {
    const stack: SceneNode[] = [...((group as {children?: SceneNode[]}).children ?? [])];
    while (stack.length) {
        const n = stack.pop()!;
        if (n.id === id) {
            return true;
        }
        const kids = (n as {children?: SceneNode[]}).children;
        if (kids) {
            stack.push(...kids);
        }
    }
    return false;
};

/**
 * 「复制样式」记下的那一份。挂在模块上：换一张造型、另开一块画板也贴得上 —— 人复制样式就是为了
 * 贴到别处去。只在这次打开编辑器期间有效，不进作品。
 */
const styleClipboard: {current: CopiedStyle | null} = {current: null};

interface CopiedNodes {
    nodes: SceneNode[];
    centre: Vec;
    sheet: string;
    fresh: boolean;
    /** 复制时写进系统剪贴板的那张图。 */
    carried: Carried | null;
}
const NOTHING_COPIED: CopiedNodes = {nodes: [], centre: {x: 0, y: 0}, sheet: '', fresh: false, carried: null};

/** 挂在模块上：中途切到位图造型再回来，画板是新的，复制的图形还要在。 */
const nodeClipboard: {current: CopiedNodes} = {current: NOTHING_COPIED};

/** 复制的图形画成一张图，给系统剪贴板。 */
const pictureOf = async (doc: Doc, nodes: SceneNode[]): Promise<Blob> => {
    const shown = {...doc, children: nodes};
    const box = docBounds(shown);
    const scale = Math.min(2, 4096 / Math.max(1, box?.width ?? 1, box?.height ?? 1));
    const png = await toPNG(shown, [], {format: 'png', scale, padding: 2});
    if (!png) {
        throw new Error('PNG');
    }
    return png;
};

// 造型列表操作会切帧甚至卸载画板；按造型身份和资源版本保留历史，远端换图不沿用旧栈。
const costumeDrawingHistory = new Map<string, {
    assetId: string; undo: Step[]; redo: Step[];
}>();

export const useEditor = (initial?: Doc) => {
    const [doc, setDocRaw] = useState<Doc>(() => initial ?? emptyDoc());
    const [isolation, setIsolation] = useState<NodeId[]>([]);
    const isolationRef = useRef<NodeId | null>(null);
    isolationRef.current = isolation[isolation.length - 1] ?? null;
    const setDocState = useCallback((value: Doc | ((before: Doc) => Doc)) => {
        setDocRaw(before => {
            let after = typeof value === 'function' ? value(before) : value;
            const scope = isolationRef.current;
            if (!scope) return after;
            const additions = after.children.filter(node => !findNode(before, node.id) ||
                (node.id !== scope && isInIsolation(before, node.id, scope)));
            if (additions.length) {
                after = {...after, children: after.children.filter(node => !additions.includes(node))};
                after = removeNodes(after, additions.map(node => node.id));
                after = insertIntoIsolation(after, additions, scope);
            }
            const scoped = constrainIsolationEdit(before, after, scope);
            // Isolation constrains the node tree. Costume interaction settings
            // live on the document, including ones edited inside a group.
            return before.costumeUI === after.costumeUI ? scoped : {...scoped, costumeUI: after.costumeUI};
        });
    }, []);
    const [selection, setSelectionState] = useState<NodeId[]>([]);
    const docNow = useRef(doc);
    const pendingScopeSelection = useRef<NodeId[] | null>(null);
    docNow.current = doc;
    useEffect(() => {
        const pending = pendingScopeSelection.current;
        if (!pending) return;
        pendingScopeSelection.current = null;
        const allowed = new Set(scopeEditableIds(doc, isolationRef.current));
        setSelectionState(withoutLocked(doc, pending.filter(id => allowed.has(id))));
    }, [doc]);
    const setSelection = useCallback((next: NodeId[] | ((was: NodeId[]) => NodeId[])) => {
        setSelectionState(was => {
            const wanted = withoutLocked(docNow.current, typeof next === 'function' ? next(was) : next);
            if (!isolationRef.current) return wanted;
            const allowed = new Set(scopeEditableIds(docNow.current, isolationRef.current));
            pendingScopeSelection.current = wanted.some(id => !findNode(docNow.current, id)) ? wanted : null;
            return wanted.filter(id => allowed.has(id));
        });
    }, []);
    const [tool, setTool] = useState<ToolId>('select');
    const [view, setView] = useState<Viewport>(() => viewportOf());
    const [hover, setHover] = useState<NodeId | null>(null);
    /** 弹层里还没定下来的样子：画布照它画，文档不动（见 Fly 的 useTry）。 */
    const [trial, setTrial] = useState<Doc | null>(null);
    /*
     * 指针正停在哪个控制点上（没有就是 null）。
     *
     * 只为光标形状而存在：选框的边、角、角外侧能做什么全靠光标说，见 render/frame。
     */
    const [onHandle, setOnHandle] = useState<HandleId | null>(null);
    /*
     * 渐变控制器盯着第几层填充（null = 自己挑第一层渐变）。
     *
     * 只记层号不记节点 id：选中换了就该重挑，记着 id 反而要多一套「还在不在」的
     * 判断。填充面板点哪一行就把这里设成哪一行。
     */
    const [gradientLayer, setGradientLayerOnly] = useState<number | null>(null);
    /** 盯着的那一层是填充还是描边：描边面板点开的渐变是 'stroke'。 */
    const [gradientOn, setGradientOn] = useState<'fill' | 'stroke'>('fill');
    const setGradientLayer = useCallback((layer: number | null, on: 'fill' | 'stroke' = 'fill') => {
        setGradientLayerOnly(layer);
        setGradientOn(on);
    }, []);
    /** 指针停在渐变控制器的哪颗把手上（只为光标）。 */
    const [onGradHandle, setOnGradHandle] = useState<GradKey | null>(null);
    const [band, setBand] = useState<Rect | null>(null);
    const [style, setStyle] = useState<Style>(DEFAULT_STYLE);
    /*
     * 选中一个图形，当前颜色就换成它的颜色，接下来画的图形、线条沿用它（#595，Gandi 2 也是这样）；
     * 之后自己改了当前颜色就用改的。颜色取第一层纯色填充，没有填充的（线条）取第一道纯色描边。
     * 只看选中变了没有：拖动、改属性不会反复改写当前颜色。
     */
    useEffect(() => {
        const first = selection.length ? findNode(docNow.current, selection[0]) : null;
        // Opening a UI window auto-selects its background. Keep the pen colour
        // so the first shape drawn on top is visible.
        if (first && first.id === docNow.current.frame?.layerId) return;
        if (!first || (first.kind !== 'path' && first.kind !== 'text')) {
            return;
        }
        const visible = (f: Fill): boolean => f.kind === 'solid' && f.on !== false;
        const paint = first.fills.find(visible) ?? first.strokes.map(s => s.fill).find(visible);
        if (!paint || paint.kind !== 'solid') {
            return;
        }
        const colour = paint.colour;
        setStyle(was => {
            const now = was.fills[0];
            return now && now.kind === 'solid' && now.colour === colour && was.fills.length === 1
                ? was
                : {...was, fills: [solid(colour)]};
        });
    }, [selection]);
    const [dragging, setDragging] = useState(false);
    /** 节点工具挑中的锚点。 */
    const [anchors, setAnchors] = useState<Set<AnchorKey>>(() => new Set());
    /** 钢笔正在画的那一头；没在画是 null。 */
    const [pen, setPen] = useState<PenTip | null>(null);
    /** 钢笔指针下面是什么：预览段画到哪、目标高亮、光标带什么记号。 */
    const [penAim, setPenAim] = useState<PenHover>(NO_AIM);
    /** 画的过程中按着空格：挪正在放的这个点（见 penDrag）。 */
    const spaceHeld = useRef(false);
    /** 钢笔最近一次看见指针在哪、按着哪些修饰键 —— 光按 Ctrl 不动鼠标，光标也要变。 */
    const lastPen = useRef<{at: Vec; mods: PenMods} | null>(null);
    /** 所有看得见的锚点（文档坐标），钢笔落点往上吸。按文档对象缓存。 */
    const anchorCache = useRef<{doc: Doc; points: Vec[]} | null>(null);
    /** 开始改字前那份文档和选中：收笔时用它记一步，打字过程中不记。 */
    const editBase = useRef<{doc: Doc; selection: NodeId[]} | null>(null);
    /**
     * 正在改的那个文字块，和 editing 同步，但当场就能读到。
     *
     * 结束改字可能在同一轮里被叫两次（输入框失焦一次，外面的按下又一次），第二次
     * 拿到的还是上一次渲染的 editing；靠这个记号让第二次什么也不做。
     */
    const editingRef = useRef<NodeId | null>(null);
    /** 开始改字时撤销栈有多长：新建的空文字块被丢掉时，把这期间属性栏记下的步骤一起撤掉。 */
    const editUndoDepth = useRef(0);
    /** 开始改字时撤销栈顶上那一步：栈满了会从底下挤掉旧步骤，光看长度对不准，靠它找回起点。 */
    const editUndoTop = useRef<unknown>(null);
    const markEditUndo = (): void => {
        editUndoDepth.current = undoStack.current.length;
        editUndoTop.current = undoStack.current[undoStack.current.length - 1] ?? null;
    };
    /** 把改字期间属性栏记下的撤销步骤撤掉，回到开始改字时的栈。 */
    const rewindEditUndo = (): void => {
        const stack = undoStack.current;
        const top = editUndoTop.current;
        if (top === null) {
            // 开始时栈是空的：这期间记下的都是改字期间的步骤。
            if (editUndoDepth.current === 0) {
                stack.length = 0;
            }
            return;
        }
        const at = stack.lastIndexOf(top as (typeof stack)[number]);
        stack.length = at >= 0 ? at + 1 : 0;
    };
    /** 点到了别人正拿着的图形（协作）：CostumeEditor 把提示装到这里。 */
    const lockedHit = useRef<((id: NodeId) => void) | null>(null);
    /*
     * 画布上方一闪而过的一句话。
     *
     * 有些操作改的东西不在眼前 —— 「简化」减的是路径的锚点,开着描边画法时屏幕上
     * 显示的是由那条路径算出来的轮廓,锚点少了轮廓却几乎不动,看着就像按钮坏了。
     * 说一声「已简化」,人就知道命令收到了。
     */
    /*
     * 带个序号。连按两次得到同一句话时,光存字符串的话状态没变,React 不会重画,
     * 那句话就只是静静地继续挂着,看不出第二次也收到了。
     */
    const [flash, setFlashState] = useState<{text: string; n: number} | null>(null);
    const flashTimer = useRef<number | null>(null);
    const flashSeq = useRef(0);
    const say = useCallback((message: string) => {
        if (flashTimer.current !== null) {
            window.clearTimeout(flashTimer.current);
        }
        flashSeq.current += 1;
        setFlashState({text: message, n: flashSeq.current});
        flashTimer.current = window.setTimeout(() => {
            setFlashState(null);
            flashTimer.current = null;
        }, 1400);
    }, []);
    // 组件没了就别再改状态。
    useEffect(() => () => {
        if (flashTimer.current !== null) {
            window.clearTimeout(flashTimer.current);
        }
    }, []);

    /*
     * Undo holds whole documents.
     *
     * Which sounds extravagant and is not: the document is immutable and every
     * edit shares everything it did not touch, so a step costs the few nodes
     * that changed and a pointer to the rest. It also means undo cannot get
     * out of step with the document, which is the failure mode of every
     * command-based scheme.
     */
    const undoStack = useRef<Step[]>([]);
    const redoStack = useRef<Step[]>([]);
    const drag = useRef<Drag>({kind: 'none'});
    /** 上一次按下，用来自己数连击。 */
    const lastDown = useRef<{at: Vec; time: number; clicks: number} | null>(null);
    /** 双击了一个动图 / 视频节点：交给外面决定（GIF 进帧编辑）。见 setMediaOpener。 */
    const mediaOpener = useRef<((node: RasterNode) => void) | null>(null);
    /** 铅笔这一笔攒下的点，文档坐标。 */
    const stroke = useRef<Vec[]>([]);
    /**
     * 编辑器自己的剪贴板。
     *
     * 连同复制那一刻的旋转中心和「是哪张造型」一起记：贴进别的造型要按旋转中心对齐、
     * 原位落下，只有贴回同一张（原件还在那儿）才错开。`fresh` 表示原件位置还空着
     * （剪切走了），第一次贴回去也原位。
     */
    const ownClipboard = useRef(NOTHING_COPIED);
    // 场景布局里的图形带着界面的设置，不和造型混着贴。
    const clipboard = initial ? ownClipboard : nodeClipboard;
    /** 现在开着的是哪张造型（宿主在 reset 时告诉我们），用来判断粘贴是不是贴回原处。 */
    const sheetRef = useRef('');
    /** 复制过样式没有：模块上那份是真的，这里只是让菜单跟着重画。 */
    const [styleCopied, setStyleCopied] = useState(() => styleClipboard.current !== null);
    /** 正在改字的那个文字块。 */
    const [editing, setEditing] = useState<NodeId | null>(null);
    /** 矢量画笔 / 橡皮正在画的那一笔，只画在覆盖层上。 */
    const [paintStroke, setPaintStroke] = useState<{points: Vec[]; erase: boolean} | null>(null);
    /** 矢量画笔每种笔型和橡皮的笔宽（文档单位），各记各的。 */
    const [paintSizes, setPaintSizes] = useState<PaintSizes>(readPaintSizes);
    useEffect(() => {
        try {
            window.localStorage.setItem(PAINT_SIZES_KEY, JSON.stringify(paintSizes));
        } catch {
            // 记不住只是下次回到默认粗细。
        }
    }, [paintSizes]);
    /** 画笔手上是哪种笔型，见 brushes.ts。 */
    const [brushKind, setBrushKind] = useState<BrushKind>(readBrushKind);
    useEffect(() => {
        try {
            window.localStorage.setItem(BRUSH_KIND_KEY, brushKind);
        } catch {
            // 记不住只是下次回到铅笔。
        }
    }, [brushKind]);
    /** 矢量画笔平滑与节点精简强度（0..100，默认 50）。 */
    const [brushSmooth, setBrushSmoothState] = useState<number>(readBrushSmooth);
    useEffect(() => {
        try {
            window.localStorage.setItem(BRUSH_SMOOTH_KEY, String(brushSmooth));
        } catch {
            // 记不住只是下次回到默认平滑度。
        }
    }, [brushSmooth]);
    /**
     * 油漆桶要倒的渐变；null = 倒工具条上那块当前颜色。
     *
     * 油漆桶自己记一份，不写进当前颜色：当前颜色是画笔、钢笔、新图形、文字共用的，
     * 它变成渐变的话那几样画出来的全是渐变。
     */
    const [bucketPaint, setBucketPaint] = useState<GradientFill | null>(null);
    /** 拖动时显示的对齐参考线。 */
    const [guides, setGuides] = useState<Guide[]>([]);
    /** 拖动时显示的等距分布标注。 */
    const [spacing, setSpacing] = useState<SpacingGuide[]>([]);
    /** 多边形和星形有几条边／几个角。 */
    const [sides, setSides] = useState(5);
    /**
     * 正在改像素的那张图片，界面在 bitmap/ui/ImageEditor。
     *
     * `before` 是进来时的样子：里面有自己的逐笔撤销，外面整段编辑只算一步，退出时拿它记。
     */
    const [bitmap, setBitmap] = useState<{id: NodeId; before: Doc} | null>(null);
    /** 用键盘调笔尖大小时在指针旁边闪一下的读数；n 用来让同一个数字也重放动画。 */
    const [sizeFlash, setSizeFlash] = useState<{text: string; n: number} | null>(null);
    /*
     * 取色要问画布拿像素，而画布归 CostumeEditor 管，所以这里只留一个位置由它
     * 填上 —— 这个钩子不应该知道 canvas 元素长什么样。
     */
    const pickColour = useRef<((screen: Vec) => string | null) | null>(null);
    /** 这块画板的根元素，跨画板拖动要用它分辨“这里”和“那里”。由 CostumeEditor 填。 */
    const host = useRef<HTMLElement | null>(null);
    /** 接东西之前的文档，抬手时当作撤销点；见 take / keepTaken。 */
    const takeBase = useRef<Doc | null>(null);
    /*
     * 捕捉开关。
     *
     * 读的是画布偏好（localStorage），跟“显不显示舞台边界”同一套 —— 它不是作品的
     * 属性，是这个人怎么用画布。进 latest 是因为手势回调只装一次，闭包里的值会过期。
     */
    const {on: snapOn} = useSnapping();

    /*
     * 现在该给哪一层填充画渐变控制器。
     *
     * 只有「选择工具 + 只选中一个图形 + 那一层确实是开着的渐变」时才有 —— 多选
     * 时一条轴代表不了几个形状各自的包围盒，像素模式里画布上的手势全归像素管。
     */
    const gradientTarget = useMemo<GradientTarget | null>(() => {
        // 油漆桶也算：刚倒进去的渐变要能接着在画布上拉方向，不用先换回选择工具。
        if ((tool !== 'select' && tool !== 'fill') || bitmap || selection.length !== 1) {
            return null;
        }
        const node = findNode(doc, selection[0]);
        if (!node || (node.kind !== 'path' && node.kind !== 'text')) {
            return null;
        }
        /*
         * 必须是用户在填充面板里点开的那一层。
         *
         * 原来在没点开时会回落到「这个形状的第一层渐变」，于是只要图形带渐变、一选中
         * 就把控制杆和虚线框画出来，压在变换手柄上（用户报过：没选中渐变那一块的时候
         * 不该默认显示）。控制杆是在调渐变时才要的东西，不是选中状态的一部分。
         */
        if (gradientLayer === null) {
            return null;
        }
        if (gradientOn === 'stroke') {
            const stroke = node.strokes[gradientLayer];
            // 关掉的、粗细为 0 的描边画不出来，控制杆也不该留着。
            if (!stroke || stroke.on === false || !isGradient(stroke.fill) || stroke.fill.on === false) {
                return null;
            }
            return {id: selection[0], layer: gradientLayer, on: 'stroke'};
        }
        if (!isGradient(node.fills[gradientLayer]) ||
            node.fills[gradientLayer].on === false) {
            return null;
        }
        return {id: selection[0], layer: gradientLayer};
    }, [doc, selection, gradientLayer, gradientOn, tool, bitmap]);

    /*
     * 换个图形就收起控制杆：上一个形状第几层是渐变，和新选中的这个没有关系。
     */
    const focusedOn = useRef(selection[0]);
    useEffect(() => {
        if (focusedOn.current !== selection[0]) {
            focusedOn.current = selection[0];
            setGradientLayer(null);
        }
    }, [selection]);

    const latest = useRef({
        doc, selection, view, tool, style, anchors, pen, bitmap, sides,
        snapOn, gradientTarget, paintSizes, brushKind, brushSmooth, bucketPaint
    });
    latest.current = {
        doc, selection, view, tool, style, anchors, pen, bitmap, sides,
        snapOn, gradientTarget, paintSizes, brushKind, brushSmooth, bucketPaint
    };

    /** 把一个文档点换成某个节点自己的坐标。 */
    const intoNode = (now: Doc, id: NodeId, p: Vec): Vec => {
        const inverse = invert(matrixTo(now, id));
        return inverse ? apply(inverse, p) : p;
    };

    /** 改一条路径，别的原样带过去。 */
    const withPath = (
        now: Doc, id: NodeId, edit: (path: PathData) => PathData
    ): Doc => updateNode(now, id, node => {
        if (node.kind !== 'path') return node;
        const source = Array.isArray(node.cornerRadius) ? {...node.path,
            subPaths: node.path.subPaths.map((sub, s) => ({...sub,
                anchors: sub.anchors.map((anchor, i) => ({...anchor,
                    cornerRadius: effectiveCornerRadius(node.path, node.cornerRadius, s, i)}))}))
        } : node.path;
        return {...node, ...(Array.isArray(node.cornerRadius) ? {cornerRadius: undefined} : {}), path: edit(source)};
    });

    /*
     * 按住拖着改的那一段，合成一步撤销。
     *
     * 属性栏的数字框按住左右拖、拾色器里拖色块和色相条，每动一像素都 setDoc 一次 ——
     * 以前每一下都是一步撤销，拖一次宽度要按几十下 Ctrl+Z 才退回去（用户报过「一个像素
     * 一个像素撤回」）。所以在画布以外按下鼠标时记一个手势号，这一段里第一次改动记一步，
     * 之后的改动只换文档、不再压栈，松手就结束。撤一下就回到按下之前。
     *
     * 画布上的手势不算：它们自己就是拖的时候只预览、抬手才记一步。点按钮的改动在松手
     * 之后才触发（click 在 pointerup 后面），也不在这一段里。
     */
    const held = useRef({active: false, serial: 0});
    /** 上一步撤销是哪个手势记的；同一个手势里的后续改动并进这一步。 */
    const stepOfGesture = useRef(-1);
    useEffect(() => {
        const down = (e: PointerEvent): void => {
            if ((e.target as Element | null)?.closest?.('.p2-canvas')) {
                return;
            }
            held.current = {active: true, serial: held.current.serial + 1};
        };
        const up = (): void => {
            held.current = {...held.current, active: false};
        };
        window.addEventListener('pointerdown', down, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        return () => {
            window.removeEventListener('pointerdown', down, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
        };
    }, []);

    /** Change the document and make it an undo step. */
    const commit = useCallback((next: Doc, keep?: NodeId[]) => {
        const {doc: before, selection: sel} = latest.current;
        if (next === before) {
            return;
        }
        const gesture = held.current;
        if (gesture.active && stepOfGesture.current === gesture.serial && undoStack.current.length > 0) {
            // 同一次拖动里的又一下：撤销点留在按下之前，只换文档。
            redoStack.current.length = 0;
            setDocState(next);
            if (keep) {
                setSelection(keep);
            }
            return;
        }
        undoStack.current.push({doc: before, selection: sel});
        if (undoStack.current.length > 200) {
            undoStack.current.shift();
        }
        stepOfGesture.current = gesture.active ? gesture.serial : -1;
        redoStack.current.length = 0;
        setDocState(next);
        if (keep) {
            setSelection(keep);
        }
    }, []);

    /**
     * 给一层改名，记一步撤销。
     *
     * 不走 commit：那条路要过隔离的边界（constrainIsolationEdit 只收当前层级里的改动），进了某一层之后
     * 图层列表里层级外的节点（父级、兄弟、组外的）名字就写不进去。名字不是几何，改它碰不到正在编辑的东西，
     * 所以哪一层都能改，隔离也照旧留着。
     */
    const renameNode = useCallback((id: NodeId, name: string) => {
        const {doc: before, selection: sel} = latest.current;
        const next = updateNode(before, id, node => ({...node, name} as SceneNode));
        if (next === before) {
            return;
        }
        undoStack.current.push({doc: before, selection: sel});
        if (undoStack.current.length > 200) {
            undoStack.current.shift();
        }
        stepOfGesture.current = -1;
        redoStack.current.length = 0;
        setDocRaw(next);
    }, []);

    /** Change the document without making a step -- used during a drag. */
    const preview = useCallback((next: Doc) => setDocState(next), []);

    /*
     * 文档换好之后要直接进像素模式的那张位图。
     *
     * 导入一张图、或者打开一个位图造型，用户接下来要做的几乎一定是在它上面画，
     * 所以不等双击。但 commit / reset 只是排了一次 setState，那一刻 latest 里还是
     * 旧文档，enterBitmap 找不到节点 —— 记下 id，等文档真的换过来再进。
     */
    const pendingPixel = useRef<NodeId | null>(null);
    /** 每排一次加一，让 effect 在文档对象没换（缓存命中）时也跑。 */
    const [pixelQueue, setPixelQueue] = useState(0);
    useEffect(() => {
        const id = pendingPixel.current;
        if (!id) {
            return;
        }
        const node = findNode(doc, id);
        if (!node || node.kind !== 'raster') {
            return;
        }
        pendingPixel.current = null;
        setSelection([id]);
        setBitmap({id, before: doc});
    }, [doc, pixelQueue]);

    /*
     * 恢复选中时，把已经不在的挑出去。
     *
     * 撤销存的是当时的选中，而那一步之后的文档里那些东西可能已经没了 —— 撤销
     * 掉「新建一块位图」，选中里还留着那块位图的 id。留着一个指向空处的 id，
     * 面板和覆盖层都要面对一个查不到的节点。
     */
    const stillThere = (now: Doc, ids: NodeId[]): NodeId[] =>
        ids.filter(id => findNode(now, id) !== null);

    /**
     * 钢笔落一个点、接一段、闭合，各算一步撤销。
     *
     * 和 Figma 一样逐点撤：画到一半按 Ctrl+Z 退掉的是上一个点，钢笔还在手上接着画。所以
     * 每一步除了文档，还记着那一步之前钢笔正画在哪一头（`pen`），撤回去时一起还原。`lone`
     * 标的是「这一步新起了一条子路径」：只放了一个点就收笔时，连这一步一起退掉。
     */
    const penStep = useCallback((before: Doc, next: Doc, penBefore: PenTip | null, lone?: string) => {
        undoStack.current.push({doc: before, selection: latest.current.selection, pen: penBefore, lone});
        if (undoStack.current.length > 200) {
            undoStack.current.shift();
        }
        redoStack.current.length = 0;
        setDocState(next);
    }, []);

    /** 这一头还画得下去：那条路径、那条子路径都在，而且没闭合。 */
    const penValid = (now: Doc, tip: PenTip | null): tip is PenTip => {
        if (!tip) {
            return false;
        }
        const node = findNode(now, tip.id);
        const sub = node && node.kind === 'path' ? node.path.subPaths[tip.sub] : null;
        return Boolean(sub && !sub.closed && sub.anchors.length > 0);
    };

    /**
     * 收笔：这一条到此为止，已经画的留下，钢笔还在手上。
     *
     * 只有一个点的不是形状，拿掉 —— 点了一下就按 Esc 的话，不该在文档里留个看不见的东西。
     * 起笔那一步正好在栈顶时连那一步一起退掉，撤销栈里不留一格什么都没变的。
     */
    const endPen = useCallback(() => {
        const tip = latest.current.pen;
        setPen(null);
        setPenAim(was => ({...was, to: null, target: null}));
        if (!tip) {
            return;
        }
        const now = latest.current.doc;
        const node = findNode(now, tip.id);
        const sub = node && node.kind === 'path' ? node.path.subPaths[tip.sub] : null;
        if (!sub || sub.anchors.length !== 1) {
            return;
        }
        const top = undoStack.current[undoStack.current.length - 1];
        if (top && top.lone === `${tip.id}:${tip.sub}`) {
            undoStack.current.pop();
            setDocState(top.doc);
            setSelection(stillThere(top.doc, top.selection));
            return;
        }
        const next = withPath(now, tip.id, path => dropTip(path, tip.sub, tip.end));
        const left = findNode(next, tip.id);
        if (left && left.kind === 'path' && left.path.subPaths.length === 0) {
            commit(removeNodes(next, [tip.id]), []);
        } else {
            commit(next);
        }
    }, [commit]);

    /** 撤销 / 重做换了文档之后，钢笔回到那一步之前画着的那一头（还画得下去的话）。 */
    const restorePen = (step: Step): void => {
        const tip = latest.current.tool === 'pen' ? step.pen ?? null : null;
        setPen(penValid(step.doc, tip) ? tip : null);
        setPenAim(NO_AIM);
    };

    const undo = useCallback(() => {
        const step = undoStack.current.pop();
        if (!step) {
            return;
        }
        redoStack.current.push({
            doc: latest.current.doc, selection: latest.current.selection, pen: latest.current.pen, lone: step.lone
        });
        // History restores a complete snapshot, not a new edit inside the current
        // scope. Otherwise undoing an earlier root edit while isolated loses it.
        const remaining = isolation.filter(id => !!findNode(step.doc, id));
        isolationRef.current = remaining[remaining.length - 1] ?? null;
        setIsolation(remaining);
        pendingScopeSelection.current = null;
        setDocRaw(step.doc);
        setSelection(stillThere(step.doc, step.selection));
        setBitmap(null);
        editingRef.current = null;
        setEditing(null);
        editBase.current = null;
        // 挑中的锚点指的是换掉之前那份文档里的点，留着会指到不存在的序号。
        setAnchors(new Set());
        restorePen(step);
    }, [isolation]);

    const redo = useCallback(() => {
        const step = redoStack.current.pop();
        if (!step) {
            return;
        }
        undoStack.current.push({
            doc: latest.current.doc, selection: latest.current.selection, pen: latest.current.pen, lone: step.lone
        });
        // History restores a complete snapshot, not a new edit inside the current
        // scope. Otherwise undoing an earlier root edit while isolated loses it.
        const remaining = isolation.filter(id => !!findNode(step.doc, id));
        isolationRef.current = remaining[remaining.length - 1] ?? null;
        setIsolation(remaining);
        pendingScopeSelection.current = null;
        setDocRaw(step.doc);
        setSelection(stillThere(step.doc, step.selection));
        setBitmap(null);
        editingRef.current = null;
        setEditing(null);
        editBase.current = null;
        // 挑中的锚点指的是换掉之前那份文档里的点，留着会指到不存在的序号。
        setAnchors(new Set());
        restorePen(step);
    }, [isolation]);

    /** Screen coordinates of an event, relative to the canvas. */
    const localPoint = (e: React.PointerEvent): Vec => {
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
        // 画布多大，算吸附候选的视野要用；这儿本来就要量一次矩形，顺手记下。
        canvasSize.current = {width: box.width, height: box.height};
        return vec(e.clientX - box.left, e.clientY - box.top);
    };

    /** 画布的 CSS 尺寸，由 localPoint 顺手记下。 */
    const canvasSize = useRef({width: 0, height: 0});

    /**
     * 一次手势里的吸附候选，算一次存下来。
     *
     * 候选是按「底稿 + 正在拖的那几个 + 当前视口」确定的，而这三样在一趟拖动里都不动
     * （拖动中途滑轮缩放会换掉 view，那就重算一次，本来也应该重算）。不缓存的话，
     * 每个 pointermove 都要把全文档的包围盒重算一遍 —— 几千条路径时拖动当场卡死。
     */
    const snapCache = useRef<{
        doc: Doc; key: string; view: Viewport; targets: SnapTargets
    } | null>(null);

    const snapTargetsFor = (base: Doc, ids: NodeId[]): SnapTargets => {
        const {view: now} = latest.current;
        const key = ids.join(',');
        const had = snapCache.current;
        if (had && had.doc === base && had.key === key && had.view === now) {
            return had.targets;
        }
        const targets = snapTargets(base, ids, snapVisible());
        snapCache.current = {doc: base, key, view: now, targets};
        return targets;
    };

    /**
     * 拖节点这一趟的吸附候选：对象吸附的盒子，加上别的锚点。
     *
     * 存在手势自己身上，整趟拖动只收一次 —— 节点多的造型每个 pointermove 都把全部
     * 锚点走一遍的话，拖起来是卡的。
     */
    const anchorSnapFor = (
        active: Extract<Drag, {kind: 'anchor'}>, moving: Set<AnchorKey>
    ): AnchorSnapTargets => {
        const {view: now} = latest.current;
        if (active.snap && active.snap.view === now) {
            return active.snap.targets;
        }
        /*
         * 正在改的那几条路径不当盒子用：它们的包围盒跟着手在变，按下时那一份是旧的。
         * snapTargets 只认顶层图形，所以排除的是它们各自所在的那个顶层祖先。
         */
        const tops = new Set<NodeId>();
        for (const key of moving) {
            const id = key.split(':')[0];
            tops.add(pathTo(active.base.children, id)?.[0]?.id ?? id);
        }
        const targets = anchorSnapTargets(
            active.base,
            snapTargetsFor(active.base, [...tops]),
            (id, sub, index) => moving.has(anchorKey(id, sub, index)),
            snapVisible()
        );
        active.snap = {view: now, targets};
        return targets;
    };

    /**
     * 吸附只看视野里的，外加一屏的宽余。
     *
     * 看不见的图形吸上去也画不出参考线，只会让人觉得“它自己跳了一下”；而宽余
     * 是给正往边上拖的手留的，否则刚滑进来的那个要等下一次重算才能吸。
     */
    const snapVisible = (): Rect | null => {
        const {view: now} = latest.current;
        const {width, height} = canvasSize.current;
        const zoom = Math.max(Math.abs(now.matrix.a), 1e-6);
        return width > 0 && height > 0
            ? rectGrow(
                visibleDocument(now, rect(0, 0, width, height)),
                Math.max(width, height) / zoom
            )
            : null;
    };

    /** 屏幕上的 SNAP_PIXELS 在文档里是多少。阀值跟缩放走，手感才不会随缩放变。 */
    const snapSlack = (): number =>
        SNAP_PIXELS / Math.max(Math.abs(latest.current.view.matrix.a), 1e-6);

    /** 当前缩放下的网格格距，和画出来的那张网格是同一个数。 */
    const snapGrid = (): number =>
        gridStep(Math.max(Math.abs(latest.current.view.matrix.a), 1e-6));

    /**
     * 网格参考线两头各伸出 40 个屏幕像素。
     *
     * 不伸出来的话，这条线正好压在图形自己的轮廓上，一点也看不见 —— 也就等于没有
     * 反馈，人只会觉得「它莫名其妙停住了」。按屏幕像素换算，所以在哪个缩放下伸出来
     * 的那一截都一样长。
     */
    const snapReach = (): number =>
        40 / Math.max(Math.abs(latest.current.view.matrix.a), 1e-6);

    /** 所有看得见的路径上的锚点，文档坐标。 */
    const allAnchors = (now: Doc): Vec[] => {
        const had = anchorCache.current;
        if (had && had.doc === now) {
            return had.points;
        }
        const points: Vec[] = [];
        const visit = (nodes: SceneNode[], m: Mat): void => {
            for (const node of nodes) {
                if (node.hidden) {
                    continue;
                }
                const into = compose(m, node.transform);
                if (node.kind === 'group') {
                    visit(node.children, into);
                } else if (node.kind === 'path') {
                    for (const sub of node.path.subPaths) {
                        for (const a of sub.anchors) {
                            points.push(apply(into, a.at));
                        }
                    }
                }
            }
        };
        visit(now.children, IDENTITY);
        anchorCache.current = {doc: now, points};
        return points;
    };

    /** 钢笔的锚点常显在哪几条路径上：正在画的，加上选中的。 */
    const penPaths = (now: Doc, sel: NodeId[], tip: PenTip | null): NodeId[] => {
        const ids = sel.filter(id => findNode(now, id)?.kind === 'path');
        return tip && !ids.includes(tip.id) ? [tip.id, ...ids] : ids;
    };

    /** 画手柄的那几个点：手上那一头和它旁边那个，加上按住 Ctrl 挑中的。 */
    const penFocus = (now: Doc, tip: PenTip | null, picked: Set<AnchorKey>): AnchorKey[] => {
        const keys = [...picked];
        if (tip) {
            const node = findNode(now, tip.id);
            const sub = node && node.kind === 'path' ? node.path.subPaths[tip.sub] : null;
            if (sub && sub.anchors.length) {
                const at = tipIndex(sub, tip.end);
                keys.push(anchorKey(tip.id, tip.sub, at));
                const beside = tip.end === 'end' ? at - 1 : at + 1;
                if (beside >= 0 && beside < sub.anchors.length) {
                    keys.push(anchorKey(tip.id, tip.sub, beside));
                }
            }
        }
        return keys;
    };

    /**
     * 钢笔此刻对着什么、按下去会怎样。悬停和按下走同一个函数 —— 触屏没有悬停，按下时现算。
     *
     * 顺序就是优先级：按着 Ctrl 是调点（手柄 > 锚点 > 线段）；画着的时候，手上那一头 >
     * 这条线的另一头（闭合）> 别的线的端点（接上）> 已有的点；没在画时，任何开放线的端点
     * （接着画）> 选中路径上的点（从这里分出去）> 选中路径的线段（加点）。都不是就是落一个
     * 新点：Shift 卡 45°，否则吸到别的锚点、对齐线和网格。
     */
    const aimPen = (now: Doc, at: Vec, mods: PenMods): PenAim => {
        const zoom = Math.max(Math.abs(latest.current.view.matrix.a), 1e-6);
        const reach = 7 / zoom;
        const tip = penValid(now, latest.current.pen) ? latest.current.pen : null;
        const ids = penPaths(now, latest.current.selection, tip);
        const skip = (node: SceneNode): boolean => heldByOthers(now, node.id);

        if (mods.ctrl) {
            let best: {aim: PenAim; d: number} | null = null;
            for (const key of penFocus(now, tip, latest.current.anchors)) {
                const [id, sub, index] = key.split(':');
                const node = findNode(now, id);
                const a = node && node.kind === 'path' ? node.path.subPaths[Number(sub)]?.anchors[Number(index)] : null;
                if (!a) {
                    continue;
                }
                const m = matrixTo(now, id);
                for (const part of ['in', 'out'] as const) {
                    if (isZero(a[part])) {
                        continue;
                    }
                    const p = apply(m, vec(a.at.x + a[part].x, a.at.y + a[part].y));
                    const d = distance(p, at);
                    if (d <= reach && (!best || d < best.d)) {
                        best = {aim: {kind: 'editAnchor', at: p, id, sub: Number(sub), index: Number(index), part}, d};
                    }
                }
            }
            if (best) {
                return best.aim;
            }
            const point = anchorNear(now, ids, at, reach);
            if (point) {
                return {kind: 'editAnchor', ...point, part: 'anchor'};
            }
            const line = outlineNear(now, ids, at, 5 / zoom);
            if (line) {
                return {kind: 'bend', ...line};
            }
            return {kind: 'none'};
        }

        let from: Vec | null = null;
        if (tip) {
            const node = findNode(now, tip.id) as PathNode;
            const sub = node.path.subPaths[tip.sub];
            const m = matrixTo(now, tip.id);
            from = apply(m, sub.anchors[tipIndex(sub, tip.end)].at);
            if (distance(from, at) <= reach) {
                return {kind: 'tip', at: from};
            }
            if (sub.anchors.length > 1) {
                const other = apply(m, sub.anchors[tipIndex(sub, tip.end === 'end' ? 'start' : 'end')].at);
                if (distance(other, at) <= reach) {
                    return {kind: 'close', at: other};
                }
            }
            const end = endpointNear(now, at, reach, ids, skip, e => e.id === tip.id && e.sub === tip.sub);
            if (end) {
                return {kind: 'connect', at: end.at, end};
            }
            const point = anchorNear(now, ids, at, reach);
            if (point) {
                return {kind: 'vertex', ...point};
            }
        } else {
            const end = endpointNear(now, at, reach, ids, skip);
            if (end) {
                return {kind: 'continue', at: end.at, end};
            }
            const point = anchorNear(now, ids, at, reach);
            if (point) {
                return {kind: 'vertex', ...point};
            }
            const line = outlineNear(now, ids, at, 5 / zoom);
            if (line) {
                return {kind: 'segment', ...line};
            }
        }

        if (from && mods.shift) {
            const d = snapToAngle(vec(at.x - from.x, at.y - from.y));
            const onRay = vec(from.x + d.x, from.y + d.y);
            if (!latest.current.snapOn || mods.alt) {
                return {kind: 'free', at: onRay, guides: []};
            }
            /*
             * 锁方向时对齐照样生效，只是只在这条射线上找落点。
             *
             * 先照平时那样吸一遍，看吸到了哪条轴（x 或 y 的参考线），再沿射线挪到那条线上；
             * 射线跟那条线平行就不动。两条轴都吸到时取挪得少的那一条，保证角度始终是锁住的。
             */
            const base = snapTargetsFor(now, tip ? [tip.id] : []);
            const own = anchorPoints(now, ids).slice(0, 400).map(p => ({x: p.x, y: p.y, width: 0, height: 0}));
            const hit = snapPoint(
                {...base, boxes: [...base.boxes, ...own]}, onRay, snapSlack(),
                {grid: snapGrid(), reach: snapReach()}
            );
            let best: {at: Vec; guide: Guide; move: number} | null = null;
            for (const guide of hit.guides) {
                let t: number | null = null;
                if (guide.x !== undefined && Math.abs(d.x) > 1e-9) {
                    t = (guide.x - from.x) / d.x;
                } else if (guide.y !== undefined && Math.abs(d.y) > 1e-9) {
                    t = (guide.y - from.y) / d.y;
                }
                if (t === null || t < 0) {
                    continue;
                }
                const next = vec(from.x + (d.x * t), from.y + (d.y * t));
                const move = distance(next, onRay);
                if (!best || move < best.move) {
                    best = {at: next, guide, move};
                }
            }
            return best
                ? {kind: 'free', at: best.at, guides: [best.guide]}
                : {kind: 'free', at: onRay, guides: []};
        }
        if (!latest.current.snapOn || mods.alt) {
            return {kind: 'free', at, guides: []};
        }
        // 先吸别的锚点（整个点对上），没有再吸对齐线和网格。
        const slack = snapSlack();
        let near: Vec | null = null;
        let nearest = slack;
        for (const p of allAnchors(now)) {
            const d = distance(p, at);
            if (d <= nearest) {
                near = p;
                nearest = d;
            }
        }
        if (near) {
            return {kind: 'free', at: near, guides: []};
        }
        const base = snapTargetsFor(now, tip ? [tip.id] : []);
        // 手上这几条自己的点也当对齐目标：横平竖直地接着画，是钢笔最常见的一步。
        const own = anchorPoints(now, ids).slice(0, 400).map(p => ({x: p.x, y: p.y, width: 0, height: 0}));
        const snap = snapPoint(
            {...base, boxes: [...base.boxes, ...own]}, at, slack, {grid: snapGrid(), reach: snapReach()}
        );
        return {kind: 'free', at: snap.at, guides: snap.guides};
    };

    /** 悬停时把 aimPen 的结论交给覆盖层和光标。 */
    const refreshPen = (at: Vec, mods: PenMods): void => {
        lastPen.current = {at, mods};
        const now = latest.current.doc;
        const aim = aimPen(now, at, mods);
        const zoom = Math.max(Math.abs(latest.current.view.matrix.a), 1e-6);
        const hit = mods.ctrl ? null : hitTest(isolatedHitDoc(now, isolationRef.current), at, zoom);
        /*
         * 指针下面、或者离得不远的那条开放线：把它的两头亮出来。
         *
         * 只在正好压着端点时才亮的话，人得先知道端点在哪才能找到它 —— 用户报过「鼠标放上去
         * 没有那个点」。靠近到 30 像素就先亮出来，再往上凑就是续画的目标。
         */
        let ends = hit && findNode(now, hit.id)?.kind === 'path' ? hit.id : null;
        if (!ends && !mods.ctrl) {
            ends = endpointNear(now, at, 30 / zoom, [], node => heldByOthers(now, node.id))?.id ?? null;
        }
        setHover(hit && hit.id === ends ? ends : null);
        setOnHandle(null);
        setOnGradHandle(null);
        // 悬停时只给对齐别的点 / 图形的参考线；吸到网格的那条弱线满屏都是，按下拖动时才有意义。
        setGuides(aim.kind === 'free' ? aim.guides.filter(g => !g.weak) : []);
        setPenAim({
            to: aim.kind === 'none' ? null : aim.at,
            target: penTargetOf(aim),
            hoverEnds: ends,
            cursor: penCursorOf(aim, latest.current.pen !== null)
        });
    };

    /*
     * 光按修饰键、不挪鼠标：光标和预览也要跟着变（按下 Ctrl 立刻看到箭头，按下 Shift 预览
     * 段立刻卡到 45°）。空格只在正拖着一个新点时归钢笔（挪这个点），别的时候是画布的平移。
     */
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (e.code === 'Space') {
                if (e.type === 'keyup') {
                    spaceHeld.current = false;
                } else if (drag.current.kind === 'penDrag') {
                    e.preventDefault();
                    spaceHeld.current = true;
                }
                return;
            }
            if (e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Alt' && e.key !== 'Shift') {
                return;
            }
            const last = lastPen.current;
            if (latest.current.tool !== 'pen' || latest.current.bitmap || drag.current.kind !== 'none' || !last) {
                return;
            }
            refreshPen(last.at, {ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey});
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKey, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('keyup', onKey, true);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /*
     * 文档、选中、手上那一头变了之后（落了点、闭合了、撤销了），指针没动，悬停的结论也得
     * 重算 —— 不然刚闭合完，光标还挂着「闭合」的圈。
     */
    useEffect(() => {
        const last = lastPen.current;
        if (tool !== 'pen' || bitmap || !last || drag.current.kind !== 'none') {
            return;
        }
        refreshPen(last.at, last.mods);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc, selection, pen, tool, bitmap]);


    /**
     * 画的过程中按 Backspace / Delete：删掉刚放下的那个点，接着从前一个点画。只剩一个点时
     * 删掉它就是收笔。
     */
    const penBackspace = useCallback(() => {
        const tip = latest.current.pen;
        const now = latest.current.doc;
        if (!penValid(now, tip)) {
            setPen(null);
            return;
        }
        const node = findNode(now, tip.id) as PathNode;
        if (node.path.subPaths[tip.sub].anchors.length <= 1) {
            endPen();
            return;
        }
        penStep(now, withPath(now, tip.id, path => dropTip(path, tip.sub, tip.end)), tip);
        setAnchors(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [endPen, penStep]);

    /** 给覆盖层的钢笔那一层；钢笔不在手上时没有。 */
    const penView = useMemo<PenView | null>(() => {
        if (tool !== 'pen' || bitmap) {
            return null;
        }
        return {
            tip: pen,
            to: penAim.to,
            target: penAim.target,
            shown: penPaths(doc, selection, pen),
            focus: penFocus(doc, pen, anchors),
            hoverEnds: penAim.hoverEnds
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tool, bitmap, pen, penAim, doc, selection, anchors]);

    const onPointerDown = useCallback((e: React.PointerEvent) => {
        /*
         * 右键不走这条路。
         *
         * 它只负责弹菜单（Canvas 的 onContextMenu → selectAtScreen）。让它进来的话，
         * 右键点空白会清掉选中并起一个框选，右键点图形会起一次拖动 —— 菜单弹出来
         * 时东西已经被挪了一下。
         */
        if (e.button === 2) {
            return;
        }

        const screen = localPoint(e);
        const at = toDocument(latest.current.view, screen);
        const {doc: now, selection: sel, tool: current} = latest.current;
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);

        /*
         * 这是第几下连击。
         *
         * pointerdown 上的 e.detail 恒为 0 —— 连击计数只有 mousedown 那一套鼠
         * 标事件才有。画布用的是 pointer 事件（笔和触摸也要能画），所以连击得
         * 自己数：500 毫秒内、挪动不超过 4 像素，算同一串。
         */
        const previous = lastDown.current;
        const quick = previous &&
            e.timeStamp - previous.time < 500 &&
            Math.abs(screen.x - previous.at.x) < 4 &&
            Math.abs(screen.y - previous.at.y) < 4;
        const clicks = quick ? previous.clicks + 1 : 1;
        lastDown.current = {at: screen, time: e.timeStamp, clicks};

        const zoom = latest.current.view.matrix.a;

        /*
         * 钢笔，照 Figma 的来。
         *
         * 点一下落一个尖角点，按住拖是平滑点（拖多远手柄多长，拖的时候按 Alt 只动出去那根、
         * 按空格挪这个点、按 Shift 卡 45°）。落在这条线的另一头是闭合，落在别的线的端点上是
         * 接成一条；没在画的时候点任何开放线的端点就从那儿接着画。每落一个点是一步撤销。
         * 按着 Ctrl 是临时调点：拖点、拖手柄、拖线段把它弯过去，点一下点在尖角 / 平滑之间切。
         */
        if (current === 'pen') {
            const mods: PenMods = {ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey};
            lastPen.current = {at, mods};
            setGuides([]);
            const aim = aimPen(now, at, mods);
            const tip = penValid(now, latest.current.pen) ? latest.current.pen : null;
            if (!tip && latest.current.pen) {
                setPen(null);
            }

            if (mods.ctrl) {
                if (aim.kind === 'editAnchor') {
                    const key = anchorKey(aim.id, aim.sub, aim.index);
                    if (aim.part === 'anchor') {
                        setAnchors(was => (was.has(key) ? was : new Set([key])));
                        drag.current = {
                            kind: 'anchor', id: aim.id, sub: aim.sub, index: aim.index,
                            base: now, moved: false, toggle: true
                        };
                    } else {
                        drag.current = {
                            kind: 'handle', id: aim.id, sub: aim.sub, index: aim.index, side: aim.part, base: now
                        };
                    }
                    setDragging(true);
                    return;
                }
                if (aim.kind === 'bend') {
                    drag.current = {
                        kind: 'bend', id: aim.id, sub: aim.sub, index: aim.index,
                        t: aim.t, from: intoNode(now, aim.id, at), base: now, moved: false
                    };
                    setDragging(true);
                    return;
                }
                // Ctrl 点空白：这一条到此为止（Illustrator 的收笔手势）。
                endPen();
                return;
            }

            if (tip) {
                const node = findNode(now, tip.id) as PathNode;
                const sub = node.path.subPaths[tip.sub];
                const index = tipIndex(sub, tip.end);
                if (aim.kind === 'tip') {
                    drag.current = {
                        kind: 'penTip', id: tip.id, sub: tip.sub, index, end: tip.end,
                        base: now, moved: false, click: 'trim', penBefore: tip
                    };
                    setDragging(true);
                    return;
                }
                if (aim.kind === 'close') {
                    const other = tipIndex(sub, tip.end === 'end' ? 'start' : 'end');
                    const next = withPath(now, tip.id, path => closeSubPath(path, tip.sub));
                    penStep(now, next, tip);
                    setPen(null);
                    setAnchors(new Set([anchorKey(tip.id, tip.sub, other)]));
                    drag.current = {
                        kind: 'penJoint', id: tip.id, sub: tip.sub, index: other,
                        facing: backward(tip.end), base: next
                    };
                    setDragging(true);
                    return;
                }
                if (aim.kind === 'connect') {
                    const joined = joinEndpoints(now, tip, aim.end);
                    if (joined) {
                        penStep(now, joined.doc, tip);
                        setPen(null);
                        setSelection([tip.id]);
                        setAnchors(new Set([anchorKey(tip.id, joined.sub, joined.index)]));
                        drag.current = {
                            kind: 'penJoint', id: tip.id, sub: joined.sub, index: joined.index,
                            facing: joined.facing, base: joined.doc
                        };
                        setDragging(true);
                        return;
                    }
                }
                // 落一个新点；落在已有的点上就落在它那儿，抬手收笔。
                const point = aim.kind === 'free' || aim.kind === 'vertex' ? aim.at : at;
                let made = -1;
                const next = withPath(now, tip.id, path => {
                    const done = addAtTip(path, tip.sub, tip.end, {
                        at: intoNode(now, tip.id, point), in: vec(0, 0), out: vec(0, 0), join: 'sharp'
                    });
                    made = done.index;
                    return done.path;
                });
                penStep(now, next, tip);
                setAnchors(new Set());
                drag.current = {
                    kind: 'penDrag', id: tip.id, sub: tip.sub, index: made, base: next, end: tip.end,
                    endAfter: aim.kind === 'vertex'
                };
                setDragging(true);
                return;
            }

            // 没在画：从一个开放的端点接着画。按下接着拖，调的是这个端点的出手柄。
            if (aim.kind === 'continue') {
                const next: PenTip = {id: aim.end.id, sub: aim.end.sub, end: aim.end.end};
                const node = findNode(now, next.id) as PathNode;
                setPen(next);
                setSelection([next.id]);
                setAnchors(new Set());
                drag.current = {
                    kind: 'penTip', id: next.id, sub: next.sub,
                    index: tipIndex(node.path.subPaths[next.sub], next.end), end: next.end,
                    base: now, moved: false, click: 'none', penBefore: null
                };
                setDragging(true);
                return;
            }
            // 选中路径的线段上：就地加一个点，形状不变；按住拖就是拖这个新点。
            if (aim.kind === 'segment') {
                let made = -1;
                const next = withPath(now, aim.id, path => {
                    const done = insertAnchor(path, aim.sub, aim.index, aim.t);
                    made = done.index;
                    return done.path;
                });
                if (made >= 0) {
                    setDocState(next);
                    setAnchors(new Set([anchorKey(aim.id, aim.sub, made)]));
                    drag.current = {
                        kind: 'anchor', id: aim.id, sub: aim.sub, index: made,
                        base: next, undoBase: now, moved: true
                    };
                    setDragging(true);
                }
                return;
            }
            /*
             * 选中路径上的一个中间点：从这里分出一条新的。
             *
             * Figma 的矢量网络在这里长出一个分支；这边的路径是一条条子路径，没有分支，于是
             * 在同一个图形里起一条从这个点出发的新子路径 —— 看上去、改起来都和分支一样，
             * 还是同一个图层。
             */
            if (aim.kind === 'vertex') {
                const node = findNode(now, aim.id) as PathNode;
                const from = node.path.subPaths[aim.sub].anchors[aim.index].at;
                const made = node.path.subPaths.length;
                const next = withPath(now, aim.id, path => ({
                    subPaths: [...path.subPaths, {
                        anchors: [{at: from, in: vec(0, 0), out: vec(0, 0), join: 'sharp'}], closed: false
                    }]
                }));
                penStep(now, next, null, `${aim.id}:${made}`);
                setPen({id: aim.id, sub: made, end: 'end'});
                setSelection([aim.id]);
                setAnchors(new Set());
                drag.current = {kind: 'penDrag', id: aim.id, sub: made, index: 0, base: next, end: 'end'};
                setDragging(true);
                return;
            }
            /*
             * 起一条新路径。
             *
             * 只有描边、没有填充，跟 Figma 一样：钢笔画出来的多半是线，先填上当前颜色的话，
             * 一条弧线会被填成一块扇形。闭合之后想要填色，拿油漆桶点一下里面。
             *
             * 描边用当前颜色（跟画笔的铅笔一样），不照 Figma 用黑色：这块画布默认是深色底，
             * 黑线画上去几乎看不见。上一次画的图形带着描边的话，沿用那一套。
             */
            const node = pathNode(
                {subPaths: [{anchors: [
                    {at: aim.kind === 'free' ? aim.at : at, in: vec(0, 0), out: vec(0, 0), join: 'sharp'}
                ], closed: false}]},
                [],
                latest.current.style.strokes.some(s => s.width > 0)
                    ? latest.current.style.strokes
                    : [{fill: latest.current.style.fills[0] ?? solid('#000000'), width: 2, join: 'round' as const, cap: 'round' as const}]
            );
            const next = {...now, children: [...now.children, node]};
            penStep(now, next, null, `${node.id}:0`);
            setSelection([node.id]);
            setAnchors(new Set());
            setPen({id: node.id, sub: 0, end: 'end'});
            drag.current = {kind: 'penDrag', id: node.id, sub: 0, index: 0, base: next, end: 'end'};
            setDragging(true);
            return;
        }

        /*
         * 节点工具。
         *
         * 先看有没有抓到点或手柄，再看有没有点在轮廓上（那是加点），最后才是
         * 选中另一条路径 —— 顺序反了的话，想拖一个点会变成重新选中整条路径。
         */
        if (current === 'node') {
            const grabbed = hitAnchors(now, sel, at, zoom);
            if (grabbed) {
                const key = anchorKey(grabbed.id, grabbed.sub, grabbed.index);
                if (grabbed.part === 'anchor') {
                    /*
                     * 双击一个点就是删掉它。
                     *
                     * 原版 Scratch 的变形工具就是这样，而且这是唯一不用先选中
                     * 再按 Delete 的删点方式 —— 手上正拿着这个点的时候，双击比
                     * 移开手去按键快得多。
                     */
                    if (clicks >= 2) {
                        const thinned = withPath(now, grabbed.id, path =>
                            pruneEmpty(deleteAnchor(path, grabbed.sub, grabbed.index)));
                        const left = findNode(thinned, grabbed.id);
                        // 删空了就整个拿掉，和 Delete 键一样。
                        if (left && left.kind === 'path' && left.path.subPaths.length === 0) {
                            commit(removeNodes(thinned, [grabbed.id]), []);
                        } else {
                            commit(thinned);
                        }
                        setAnchors(new Set());
                        return;
                    }
                    setAnchors(was => {
                        if (e.shiftKey) {
                            const next = new Set(was);
                            if (next.has(key)) {
                                next.delete(key);
                            } else {
                                next.add(key);
                            }
                            return next;
                        }
                        return was.has(key) ? was : new Set([key]);
                    });
                    drag.current = {
                        kind: 'anchor', id: grabbed.id, sub: grabbed.sub,
                        index: grabbed.index, base: now, moved: false
                    };
                } else {
                    setAnchors(was => (was.has(key) ? was : new Set([key])));
                    drag.current = {
                        kind: 'handle', id: grabbed.id, sub: grabbed.sub,
                        index: grabbed.index, side: grabbed.part, base: now
                    };
                }
                setDragging(true);
                return;
            }

            /*
             * 点在轮廓上就地加一个点，并且立刻开始拖它。
             *
             * 单击就加，不用双击 —— 原版 Scratch 的变形工具是这样的，而且这是
             * 「改形状」这件事最直接的说法：想让这段曲线往哪儿弯，就按住那段曲
             * 线往哪儿拖。要框选的话往空白处按，那儿没有轮廓。
             */
            const online = hitOutline(now, sel, at, zoom);
            if (online) {
                let madeIndex = -1;
                const next = withPath(now, online.id, path => {
                    const done = insertAnchor(path, online.sub, online.index, online.t);
                    madeIndex = done.index;
                    return done.path;
                });
                if (madeIndex >= 0) {
                    setDocState(next);
                    setAnchors(new Set([anchorKey(online.id, online.sub, madeIndex)]));
                    drag.current = {
                        kind: 'anchor', id: online.id, sub: online.sub,
                        index: madeIndex,
                        /*
                         * 起点是「加完点之后」的文档，不是加之前的。
                         *
                         * 拖动的每一帧都是从 base 重算的，写成加之前那份的话，
                         * 第一次移动就把刚加的点抹掉了 —— 看起来像根本没加上。
                         */
                        base: next,
                        // 撤销要连那个新加的点一起退掉，所以另记一份加之前的。
                        undoBase: now,
                        // 加了一个点本身就是一次改动，抬手时要记进撤销。
                        moved: true
                    };
                    setDragging(true);
                    return;
                }
            }

            /*
             * 按在图形里面（不是点、不是手柄、也不在轮廓上）= 搬整个图形。
             *
             * 每个矢量编辑器都是这样：节点工具管的是「这条路径」，在它里面按下去
             * 想挪的就是它。以前这里只选中、不给手势，于是拿着节点工具想把图形挪
             * 开必须先切回选择工具。
             *
             * 走的是选择工具那一套 `move`：吸附、按住 Shift 锁轴、一次拖动一条撤销
             * 都跟着来，不另写一份。顺序上它排在锚点和轮廓之后 —— 拖点还是拖点，
             * 拖轮廓还是加点；渐变控制杆只在选择工具下才画（见 gradientTarget），
             * 节点工具里没有它可抢。
             */
            const hit = hitTest(isolatedHitDoc(now, isolationRef.current), at, zoom);
            if (hit) {
                // 节点工具编辑的是具体那条路径，所以选到最里面那个，跟原来一致。
                if (!sel.includes(hit.id)) {
                    setSelection([hit.id]);
                    setAnchors(new Set());
                }
                drag.current = {
                    kind: 'move', from: at, base: now, moved: false, ids: [hit.id]
                };
                setDragging(true);
                return;
            }
            /*
             * 手上有选中的路径时，空白处拉的框框的是它们的顶点；没有选中任何路径才退回
             * 去框图形 —— 否则节点工具下看得见顶点却只能一个个点。Shift 是追加。
             */
            const editable = sel.filter(id => findNode(now, id)?.kind === 'path');
            const kept = e.shiftKey ? new Set(latest.current.anchors) : new Set<AnchorKey>();
            if (!e.shiftKey) {
                setAnchors(new Set());
            }
            drag.current = {
                kind: 'band', from: at, additive: e.shiftKey, before: sel,
                touching: bandTouching(),
                anchors: editable.length ? {ids: editable, before: kept} : undefined
            };
            return;
        }

        /*
         * 矢量的画笔和橡皮。
         *
         * 按下去先什么都不建，轨迹攒在 ref 里、只画在覆盖层上，抬手时才落到文档里：线类
         * 笔型抽稀成一条路径，色块和橡皮算这一笔扫过的形状（blob.ts、paintStroke.ts）。边拖
         * 边改文档的话，每一个指针事件都要重算一遍，一笔画长了就开始掉帧，而中途那些形状
         * 根本没人看。拿着画笔按住 Alt 点一下是取色，跟位图模式的画笔一样。
         */
        if (current === 'brush' || current === 'eraser') {
            if (current === 'brush' && e.altKey) {
                const picked = pickColour.current?.(screen);
                if (picked) {
                    setStyle(was => ({...was, fills: [solid(picked)]}));
                }
                return;
            }
            const erase = current === 'eraser';
            stroke.current = [at];
            drag.current = {kind: 'paint', erase};
            setPaintStroke({points: [at], erase});
            setDragging(true);
            return;
        }

        /*
         * 油漆桶。
         *
         * 点到哪一层就改哪一层：点在里面改填充，点在描边上改那一圈描边，没填充
         * 的闭合图形点在里面就给它添一层（见 model/hit 的 hitPaint）。倒的是工具
         * 条上那块当前颜色。倒完工具还在手上 —— 一张图往往要连着倒好几块。
         *
         * 按住 Alt 点一下是取色，跟位图模式的油漆桶一样，不用来回换工具。
         *
         * 选项条里选了渐变时倒的是油漆桶自己记的那条渐变（bucketPaint），当前颜色不动。
         * 倒完把那一层的渐变把手点开，方向接着在画布上拉 —— 所以把手排在最前面：按在
         * 把手上是拖它，不是再倒一次。Alt 点到的那一层是线性 / 径向渐变时，吸的是整条渐变。
         */
        if (current === 'fill') {
            const aimed = latest.current.gradientTarget;
            const rig = aimed ? gradientRig(now, latest.current.view, aimed) : null;
            const key = rig ? gradientHandleAt(rig, screen) : null;
            if (aimed && rig && key) {
                drag.current = {
                    kind: 'grad', target: aimed, key, base: now, box: rig.box, matrix: rig.matrix,
                    startFill: rig.fill,
                    start: gradientPoint(rig, screen, latest.current.view) ?? vec(0, 0),
                    moved: false
                };
                setDragging(true);
                return;
            }
            if (e.altKey) {
                const under = hitPaint(isolatedHitDoc(now, isolationRef.current), at, zoom);
                const node = under ? findNode(now, under.id) : null;
                const layer = !under || !node || (node.kind !== 'path' && node.kind !== 'text') ? undefined
                    : under.layer === 'stroke'
                        ? (node.kind === 'path' ? node.strokes[under.index]?.fill : undefined)
                        : node.fills[under.index];
                // 角度 / 菱形渐变描边接不住（见 Design 的 STROKE_KINDS），选项条里也没有，照旧只取那一点的颜色。
                if (layer && (layer.kind === 'linear' || layer.kind === 'radial')) {
                    setBucketPaint({...layer, on: undefined});
                    return;
                }
                const picked = pickColour.current?.(screen);
                if (picked) {
                    setStyle(was => ({...was, fills: [solid(picked)]}));
                    // 吸到的是纯色，接下来倒的就该是它。
                    setBucketPaint(null);
                }
                return;
            }
            const paint: Fill | undefined = latest.current.bucketPaint ?? latest.current.style.fills[0];
            const target = paint ? hitPaint(isolatedHitDoc(now, isolationRef.current), at, zoom) : null;
            if (!paint || !target) {
                return;
            }
            const same = (was: Fill | undefined): boolean => JSON.stringify(was) === JSON.stringify(paint);
            if (isGradient(paint)) {
                const node = findNode(now, target.id);
                const fills = node && (node.kind === 'path' || node.kind === 'text') ? node.fills.length : 0;
                /*
                 * 选中它、点开这一层的把手。
                 *
                 * focusedOn 先改掉：「换了选中就收起把手」那个 effect 排在这次渲染之后，
                 * 不然刚点开就被它收回去。
                 */
                focusedOn.current = target.id;
                setSelection([target.id]);
                setGradientLayer(target.index < 0 ? fills : target.index, target.layer);
            }
            commit(updateNode(now, target.id, node => {
                if (target.layer === 'stroke' && node.kind === 'path') {
                    return same(node.strokes[target.index]?.fill) ? node : {
                        ...node,
                        strokes: node.strokes.map((s, i) => (i === target.index ? {...s, fill: paint} : s))
                    };
                }
                if (node.kind !== 'path' && node.kind !== 'text') {
                    return node;
                }
                if (target.index < 0) {
                    return {...node, fills: [...node.fills, paint]};
                }
                return same(node.fills[target.index]) ? node : {
                    ...node,
                    fills: node.fills.map((f, i) => (i === target.index ? paint : f))
                };
            }));
            return;
        }

        /*
         * 取色。
         *
         * 从画好的那张画布上读一个像素，而不是去文档里找最上面那个图形的填充
         * —— 屏幕上看到的颜色是叠加、透明度和混合模式一起算出来的，只有画布知
         * 道最后是什么颜色。
         */
        if (current === 'eyedropper') {
            drag.current = {kind: 'pick'};
            return;
        }

        /*
         * 文字。
         *
         * 点一下落一个空文字块，然后直接进编辑状态 —— 落完还要再双击一次才能
         * 打字，是没有道理的一步。
         */
        if (current === 'text') {
            /*
             * 按下就把默认动作拦掉。
             *
             * 不拦的话，浏览器会在这次 mousedown 之后把焦点给外层那个可聚焦的
             * 容器，刚冒出来的输入框立刻失焦 —— 而失焦意味着「这个空文字块没
             * 人要」，于是它在能打字之前就被清掉了。
             */
            e.preventDefault();
            const hit = hitTest(isolatedHitDoc(now, isolationRef.current), at, latest.current.view.matrix.a);
            const existing = hit ? findNode(now, hit.id) : null;
            if (hit && existing?.kind === 'text') {
                if (heldByOthers(now, hit.id)) {
                    lockedHit.current?.(hit.id);
                    return;
                }
                // 文字工具单击已有文字，直接改它，不再叠一个新的文字块。
                editBase.current = {doc: now, selection: sel};
                markEditUndo();
                setSelection([existing.id]);
                editingRef.current = existing.id;
                setEditing(existing.id);
                lastDown.current = null;
                setTool('select');
                return;
            }
            const node: SceneNode = {
                kind: 'text',
                id: newId(),
                transform: translation(at.x, at.y),
                text: '',
                font: latest.current.style.font ?? 'Noto Sans',
                size: latest.current.style.size ?? 32,
                fills: latest.current.style.fills.length
                    ? latest.current.style.fills
                    : [solid('#000000')],
                strokes: []
            };
            const next = {...now, children: [...now.children, node]};
            editBase.current = {doc: now, selection: sel};
            markEditUndo();
            setDocState(next);
            setSelection([node.id]);
            editingRef.current = node.id;
            setEditing(node.id);
            setTool('select');
            return;
        }

        /*
         * 位图工具：拉一个框，得到一块空白像素。
         *
         * 这是矢量和位图混着用的入口 —— 无限画布上任何地方都能开一块像素区，
         * 它就是一个普通节点，能挪能缩能加阴影，只是里面是像素。松手直接进像
         * 素模式，因为拉出一块透明的空白之后，接下来想做的只可能是往里画。
         */
        if (current === 'bitmap') {
            drag.current = {kind: 'bitmapArea', from: at};
            setDragging(true);
            return;
        }

        /*
         * 图形工具画完不切走，刚画好的图形还是选中的：按在它的缩放 / 旋转把手上
         * 是改它，按在别处才是画下一个。图形里面按下仍是画新的 —— 在一个选中的大
         * 矩形里再画小矩形是常事，不能被当成拖动；要挪走它，按 V 用选择工具。
         */
        const shapeTool = current === 'rect' || current === 'ellipse' || current === 'line' ||
            current === 'polygon' || current === 'star';
        const shapeBox = shapeTool && sel.length ? selectionBounds(now, sel) : null;
        const onShapeHandle = shapeBox ? handleAt(latest.current.view, shapeBox, screen, true) : null;
        if (shapeTool && !onShapeHandle) {
            /*
             * 起点也吸附。
             *
             * 只吸拖着的那个角的话，贴着别的图形左边起笔画出来的矩形左边差着几个
             * 单位 —— 画出来「对齐了」，一放大就露馅。起点和终点吸的是同一套目标。
             */
            let from = at;
            if (!snapHeldOff(e) && latest.current.snapOn) {
                const snap = snapBox(
                    snapTargetsFor(now, []),
                    {x: at.x, y: at.y, width: 0, height: 0},
                    snapSlack(),
                    {grid: snapGrid(), objects: !e.shiftKey, reach: snapReach()}
                );
                from = vec(at.x + snap.dx, at.y + snap.dy);
            }
            /*
             * 直线没有里面，所以它是一条描边而不是一块填充。颜色：选项条里设过描边就用它，
             * 否则用当前颜色（以前写死黑色，选项条和当前颜色都管不到它，#595）。
             */
            const lineColour = latest.current.style.fills[0]?.kind === 'solid'
                ? latest.current.style.fills[0].colour : '#000000';
            const node = pathNode(
                shapeOf(current, {x: from.x, y: from.y, width: 0, height: 0}, from, from, sides),
                current === 'line' ? [] : latest.current.style.fills,
                current === 'line'
                    // 选项条把粗细拉到 0 时描边还留着（#779），直线照样要画得出来。
                    ? (latest.current.style.strokes.some(s => s.width > 0)
                        ? latest.current.style.strokes
                        : [{fill: solid(lineColour), width: 4, cap: 'round' as const}])
                    : latest.current.style.strokes
            );
            const next = {...now, children: [...now.children, node]};
            drag.current = {kind: 'draw', from, id: node.id, base: next};
            setDocState(next);
            setSelection([node.id]);
            setDragging(true);
            return;
        }

        /*
         * 渐变控制器优先于缩放把手。
         *
         * 两套把手可能叠在一起（一条从左上拉到右下的线性渐变，端点正好压在选框的
         * 角上）。渐变控制器只在「单选 + 这一层是渐变」时才画出来，人看见它就是想
         * 拖它；缩放的角还有另外七个够用。默认新建的渐变也是左右向的，正是为了不
         * 去占那两个角。
         */
        const rig = gradientRig(now, latest.current.view, latest.current.gradientTarget);
        if (rig && latest.current.gradientTarget) {
            const key = gradientHandleAt(rig, screen);
            if (key) {
                drag.current = {
                    kind: 'grad',
                    target: latest.current.gradientTarget,
                    key,
                    base: now,
                    box: rig.box,
                    matrix: rig.matrix,
                    startFill: rig.fill,
                    start: gradientPoint(rig, screen, latest.current.view) ?? vec(0, 0),
                    moved: false
                };
                setDragging(true);
                return;
            }
        }

        // A handle, if the selection has one under the pointer.
        const box = sel.length ? selectionBounds(now, sel) : null;
        if (box) {
            const handle = handleAt(latest.current.view, box, screen);
            if (handle === 'rotate') {
                drag.current = {kind: 'rotate', from: at, box, base: now};
                setDragging(true);
                return;
            }
            if (handle) {
                drag.current = {kind: 'scale', handle, box, base: now};
                setDragging(true);
                return;
            }
        }

        const hit = hitTest(isolatedHitDoc(now, isolationRef.current), at, latest.current.view.matrix.a);
        const additive = e.shiftKey;

        /*
         * 点到的是别人正拿着的图形（协作）：不选、不拖、不改字，提示一句是谁拿着。当成点在空白处的话
         * 会开始框选，框完又把它剔掉，反而让人以为框选坏了 —— 所以直接什么都不做。
         */
        if (hit && lockedByOthers.size) {
            const outer = hit.parents.length ? hit.parents[0] : hit.id;
            if (touchesLocked(now, outer) || touchesLocked(now, hit.id)) {
                lockedHit.current?.(hit.id);
                return;
            }
        }

        if (!hit) {
            if (!additive) {
                setSelection([]);
            }
            drag.current = {
                kind: 'band', from: at, additive, before: additive ? sel : [],
                touching: bandTouching()
            };
            return;
        }

        /*
         * 点到组里的东西，选中的是组。
         *
         * hitTest 给的是最里面那个图形，但单击应该选到最外层的组：一个图标是
         * 十几条路径拼的，随手一点就散开成其中一条，之后想整体挪都挪不动。双
         * 击才往里走，这是 Figma、Illustrator 和 Sketch 共同的做法。
         */
        const target = isolationParentTarget(now, hit.id, isolationRef.current);
        if (!target) return;

        if (clicks >= 2 && !e.altKey) {
            const node = findNode(now, target);
            if (node?.kind === 'raster' && node.previewOnly) {
                setSelection([target]);
                lastDown.current = null;
                return;
            }
            /*
             * 双击一条路径：直接进节点工具改形状。
             *
             * 原版靠「变形」工具点边缘出点，这里节点工具藏在选择工具旁边的小三角里，
             * 双击是最顺手的入口；组和别的节点的双击行为不变。
             */
            if (node && node.kind === 'path') {
                setSelection([target]);
                setAnchors(new Set());
                lastDown.current = null;
                setTool('node');
                return;
            }
            /*
             * 文字不进单对象隔离，双击就是改字。
             *
             * 进了的话，改完字、点空白取消选中之后隔离还在（底下一直挂着「正在编辑 › …」），
             * 而单对象隔离里新建的图形一律插不进去（insertIntoIsolation 只收组）—— 拿文字工具
             * 点画布什么都不出来，切走页签再回来（reset 清掉隔离）才好（#608）。
             */
            if (target !== isolationRef.current && node?.kind !== 'text') {
                isolationRef.current = target;
                setIsolation(was => [...was, target]);
                setSelection(node?.kind === 'group' ? [] : [target]);
                setAnchors(new Set());
                lastDown.current = null;
                if (node?.kind === 'group') return;
            }
            // 双击文字直接开始改字，而不是只选中它。
            if (node && node.kind === 'text') {
                editBase.current = {doc: now, selection: sel};
                markEditUndo();
                setSelection([target]);
                editingRef.current = target;
                setEditing(target);
                return;
            }
            // 动图 / 视频不进像素模式：在它上面画一笔就只剩第一帧了。
            if (node && node.kind === 'raster' && node.media) {
                setSelection([target]);
                lastDown.current = null;
                mediaOpener.current?.(node);
                return;
            }
            // 双击位图进像素模式。
            if (node && node.kind === 'raster') {
                setSelection([target]);
                if (sheetRef.current) {
                    exitedPixelSheets.delete(sheetRef.current);
                }
                setBitmap({id: target, before: now});
                return;
            }
            setSelection([target]);
            drag.current = {kind: 'move', from: at, base: now, moved: false, ids: [target]};
            setDragging(true);
            return;
        }

        let nextSelection = sel;
        let untoggle: NodeId | undefined;
        if (additive) {
            if (sel.includes(target)) {
                untoggle = target;
            } else {
                nextSelection = [...sel, target];
            }
        } else if (!sel.includes(target)) {
            nextSelection = [target];
        }
        setSelection(nextSelection);
        drag.current = {
            kind: 'move', from: at, base: now, moved: false, ids: nextSelection, untoggle,
            copy: e.altKey
        };
        setDragging(true);
    }, []);

    const onPointerMove = useCallback((e: React.PointerEvent) => {
        const screen = localPoint(e);
        const at = toDocument(latest.current.view, screen);
        const active = drag.current;

        if (active.kind === 'bitmapArea') {
            setBand(rectFrom(active.from, at));
            return;
        }

        if (active.kind === 'paint') {
            stroke.current.push(at);
            // 只让覆盖层重画，文档一个字节都还没改。
            setPaintStroke({points: stroke.current.slice(), erase: active.erase});
            return;
        }

        if (active.kind === 'none') {
            // 钢笔没在拖的时候：看指针对着什么，画预览段、换光标。
            if (latest.current.tool === 'pen' && !latest.current.bitmap) {
                refreshPen(at, {ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey});
                return;
            }
            // 拿着油漆桶时描出来的是「点下去会倒进哪个」，空心图形的里面也算。
            const hit = (latest.current.tool === 'fill' ? hitPaint : hitTest)(
                latest.current.doc, at, latest.current.view.matrix.a
            );
            setHover(hit ? hit.id : null);
            // 光标要跟着控制点变，所以空闲时也得知道指针停在哪个上面。
            const sel = latest.current.selection;
            const box = sel.length ? selectionBounds(latest.current.doc, sel) : null;
            const idleRig = gradientRig(
                latest.current.doc, latest.current.view, latest.current.gradientTarget
            );
            const onGrad = idleRig ? gradientHandleAt(idleRig, screen) : null;
            setOnGradHandle(onGrad);
            // 渐变把手压在缩放把手上时，光标要说的是渐变 —— 按下去做的就是它。
            const hand = latest.current.tool;
            const drawing = hand === 'rect' || hand === 'ellipse' || hand === 'line' || hand === 'polygon' || hand === 'star';
            setOnHandle(!onGrad && box && (hand === 'select' || drawing) ? handleAt(latest.current.view, box, screen, drawing) : null);
            return;
        }

        if (active.kind === 'grad') {
            const unit = gradientPoint(
                {fill: active.startFill, box: active.box, matrix: active.matrix,
                    handles: [], lines: [], ring: null},
                screen, latest.current.view
            );
            if (!unit) {
                return;
            }
            active.moved = true;
            const next = dragGradient(
                active.startFill, active.box, active.key, unit, active.start, e.shiftKey
            );
            setDocState(active.target.on === 'stroke'
                ? editStrokes(active.base, [active.target.id], strokes =>
                    strokes.map((s, i) => (i === active.target.layer ? {...s, fill: next} : s)))
                : editFills(active.base, [active.target.id], fills =>
                    fills.map((f, i) => (i === active.target.layer ? next : f))));
            return;
        }

        switch (active.kind) {
        case 'move': {
            /*
             * 拖出了这块画板，落到另一块上。
             *
             * 在算位移之前先问 —— 一旦人已经拖过去了，这边就只是个遥控器，不再动
             * 自己的文档（东西已经不在这儿了）。指针被按下时就被这张 canvas 捕获了，
             * 所以 pointermove 一直送到这里，可以一直遥控到松手。
             */
            const hit = stationAtEvent(e);
            const here = hit?.station ?? null;
            const mine = host.current;
            const page = hit ? vec(hit.x, hit.y) : vec(e.clientX, e.clientY);

            if (active.away) {
                if (here === active.away.station) {
                    hideDragGhost();
                    active.away.station.move(active.away.ids, page);
                    return;
                }
                // 离开了那边：把它在那边的化身撤掉，不管是回家还是去了第三块。
                active.away.station.discard(active.away.ids);
                active.away = undefined;
                // 回来了：把自己那份重新显出来、选中拾回来，接着走下面的普通拖动。
                // 重新显出来靠的是下面那句 preview(moveSelection(active.base, …))：它本来就
                // 是从 active.base（拿走之前那份）重算的，不需要另外把节点插回去。
                setSelection(active.ids);
            }

            if (here && mine && here.host !== mine && active.moved) {
                const taken = active.ids
                    .map(id => findNode(latest.current.doc, id))
                    .filter((n): n is SceneNode => !!n);
                if (taken.length > 0) {
                    hideDragGhost();
                    // 从这边拿走，preview 而不是 commit：整趟拖动算一步撤销，抬手才记。
                    preview(removeNodes(latest.current.doc, active.ids));
                    setSelection([]);
                    active.away = {station: here, ids: here.take(taken, page)};
                    return;
                }
            }

            if (active.moved && isDragGhostSupported() && Number.isFinite(e.screenX) && Number.isFinite(e.screenY)) {
                const hitWin = elementsAtScreenPoint(e.screenX, e.screenY);
                const myDoc = mine?.ownerDocument ?? document;
                if (!hitWin || hitWin.doc !== myDoc) {
                    if (active.ghost === undefined) {
                        active.ghost = rasterizePaintSelection(
                            active.base,
                            active.ids,
                            latest.current.view,
                            active.from,
                            myDoc.defaultView ?? window
                        );
                    }
                    if (active.ghost) {
                        showDragGhostImage(active.ghost);
                    }
                } else {
                    hideDragGhost();
                }
            }

            const by = vec(at.x - active.from.x, at.y - active.from.y);
            const far = Math.hypot(by.x, by.y) *
                Math.abs(latest.current.view.matrix.a);
            if (!active.moved && far < THRESHOLD) {
                return;
            }
            if (!active.moved && active.copy) {
                active.original = {doc: active.base, selection: active.ids};
                const cloned = duplicate(active.base, active.ids, vec(0, 0));
                active.base = cloned.doc;
                active.ids = cloned.ids;
                active.untoggle = undefined;
                setSelection(cloned.ids);
            }
            active.moved = true;
            // Shift constrains to one axis, as everywhere else.
            const constrained = e.shiftKey
                ? (Math.abs(by.x) > Math.abs(by.y) ? vec(by.x, 0) : vec(0, by.y))
                : by;

            /*
             * 吸附：别的图形的边/中线、舞台边与舞台中心、网格。
             *
             * 按住 Alt（或 Ctrl）关掉 —— 想放在一个刚好差两个单位的位置时，吸附
             * 是帮倒忙的，得有个当场取消的办法。画布设置里那个开关是「长期不要」，
             * 这个键是「就这一下不要」，两者缺一不可。
             */
            const sel = active.ids;
            let offset = constrained;
            if (snapHeldOff(e) || !latest.current.snapOn) {
                setGuides([]);
                setSpacing([]);
            } else {
                const from = selectionBounds(active.base, sel);
                const snap = from
                    ? snapBox(
                        snapTargetsFor(active.base, sel),
                        {...from, x: from.x + constrained.x, y: from.y + constrained.y},
                        snapSlack(),
                        {
                            grid: snapGrid(),
                            reach: snapReach(),
                            // Shift 卡住一条轴时不整个吸过去，否则另一条轴被拽着走、卡轴就白卡了。
                            centre: e.shiftKey ? undefined : {
                                at: active.base.rotationCentre,
                                radius: CENTRE_SNAP_PIXELS / Math.max(Math.abs(latest.current.view.matrix.a), 1e-6)
                            }
                        }
                    )
                    : null;
                if (snap) {
                    offset = vec(constrained.x + snap.dx, constrained.y + snap.dy);
                    setGuides(snap.guides);
                    setSpacing(snap.spacing);
                }
            }
            preview(moveSelection(active.base, sel, offset));
            break;
        }
        case 'scale': {
            /*
             * 缩放也吸附，吸的是「手里拖着的那个角」。
             *
             * 把指针点当成一个零宽零高的盒子去吸，再拿吸完的点算缩放矩阵 —— 而不是
             * 算完再去改结果。因为缩放的锚点（对角或中心）是不动的，只有拖着的那个角
             * 在走，把它吸到位就等于把新边界吸到位。
             */
            let to = at;
            if (!scaleSnapHeldOff(e) && latest.current.snapOn) {
                const snap = snapBox(
                    snapTargetsFor(active.base, latest.current.selection),
                    {x: at.x, y: at.y, width: 0, height: 0},
                    snapSlack(),
                    {grid: snapGrid(), reach: snapReach()}
                );
                to = vec(at.x + snap.dx, at.y + snap.dy);
                setGuides(snap.guides);
            } else {
                setGuides([]);
            }
            preview(scaleSelection(
                active.base, latest.current.selection,
                scaleMatrix(active.box, active.handle, to, {
                    uniform: e.shiftKey, fromCentre: e.altKey
                }), getSettings().paintScaleStrokes
            ));
            break;
        }
        case 'rotate': {
            preview(applyToSelection(
                active.base, latest.current.selection,
                rotateMatrix(active.box, active.from, at, {snap: e.shiftKey})
            ));
            break;
        }
        case 'band': {
            const box = rectFrom(active.from, at);
            setBand(box);
            const scale = latest.current.view.matrix.a;
            if (!active.moved && Math.max(box.width, box.height) * scale > 3) {
                active.moved = true;
            }
            if (active.anchors) {
                const source = latest.current.doc;
                const next = new Set(active.anchors.before);
                for (const id of active.anchors.ids) {
                    const node = findNode(source, id);
                    if (!node || node.kind !== 'path') {
                        continue;
                    }
                    const world = matrixTo(source, id);
                    node.path.subPaths.forEach((sub, s) => sub.anchors.forEach((anchor, i) => {
                        const p = apply(world, anchor.at);
                        if (p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height) {
                            next.add(anchorKey(id, s, i));
                        }
                    }));
                }
                setAnchors(next);
                break;
            }
            /*
             * 默认「碰到就算」，跟积木工作区那边一致；设置里可以换成「完全包住」。
             * Alt 永远是「这一下用另一套」，所以两种设置下它都是反过来那一条 ——
             * 用户不用记两套含义。
             */
            const touching = active.touching !== e.altKey;
            const source = latest.current.doc;
            const scoped = isolationRef.current ? {...source, children: scopeDirectIds(source, isolationRef.current)
                .map(id => findNode(source, id)).filter((node): node is SceneNode => !!node)
                .map(node => ({...node, transform: matrixTo(source, node.id)}))} : source;
            const inside = touching ? hitBandTouching(scoped, box) : hitBand(scoped, box);
            setSelection(active.additive
                ? [...new Set([...active.before, ...inside])]
                : inside);
            break;
        }
        case 'anchor': {
            active.moved = true;
            /*
             * 挑中的点一起动，不是只动抓着的那一个 —— 选了五个点就该五个一
             * 起走，这是节点编辑最常用的一件事。
             */
            const picked = latest.current.anchors;
            const grabbedKey = anchorKey(active.id, active.sub, active.index);
            /*
             * 吸附：抓着的那个点落到别的锚点、图形的边和中线、舞台、网格上。
             *
             * 一起拖着几个点时也只拿抓着的那个去比 —— 手按在哪个点上，人盯着对齐的就是
             * 哪个；其余的点照同样的位移跟着走。按着 Shift 时方向已经被卡在 45 度上，
             * 再吸一次会把点从那条线上拽下来，所以不吸（钢笔也是这样）。
             */
            let aim = at;
            if (!e.shiftKey && !snapHeldOff(e) && latest.current.snapOn) {
                const together = picked.size > 1 && picked.has(grabbedKey) ? picked : new Set([grabbedKey]);
                const snap = snapAnchor(
                    anchorSnapFor(active, together), at, snapSlack(),
                    {grid: snapGrid(), reach: snapReach()}
                );
                aim = snap.at;
                setGuides(snap.guides);
            } else {
                setGuides([]);
            }
            const local = intoNode(active.base, active.id, aim);
            const original = findNode(active.base, active.id);
            if (!original || original.kind !== 'path') {
                break;
            }
            const was = original.path.subPaths[active.sub]?.anchors[active.index];
            if (!was) {
                break;
            }
            const by = vec(local.x - was.at.x, local.y - was.at.y);
            /*
             * Shift 把方向卡到 45 度的整数倍。
             *
             * 不是只卡横竖两个方向 —— 对角也要卡得住，画对称图形的时候一半的
             * 边是斜的。原版 Scratch 的变形工具也是按 45 度卡的。
             */
            const shift = e.shiftKey ? snapToAngle(by) : by;
            let next = active.base;
            const moveOne = (id: NodeId, sub: number, index: number): void => {
                const node = findNode(active.base, id);
                if (!node || node.kind !== 'path') {
                    return;
                }
                const a = node.path.subPaths[sub]?.anchors[index];
                if (!a) {
                    return;
                }
                next = withPath(next, id, path => moveAnchor(
                    path, sub, index, vec(a.at.x + shift.x, a.at.y + shift.y)
                ));
            };
            if (picked.size > 1 && picked.has(grabbedKey)) {
                for (const key of picked) {
                    const [id, sub, index] = key.split(':');
                    moveOne(id, Number(sub), Number(index));
                }
            } else {
                moveOne(active.id, active.sub, active.index);
            }
            preview(next);
            break;
        }
        case 'handle': {
            const local = intoNode(active.base, active.id, at);
            preview(withPath(active.base, active.id, path =>
                moveHandle(path, active.sub, active.index, active.side, local, e.altKey)));
            break;
        }
        case 'penDrag': {
            const node = findNode(active.base, active.id);
            const a = node && node.kind === 'path' ? node.path.subPaths[active.sub]?.anchors[active.index] : null;
            if (!a) {
                break;
            }
            const local = intoNode(active.base, active.id, at);
            const was = active.now ?? {at: a.at, in: a.in, out: a.out, join: a.join};
            const fwd = forward(active.end);
            const back = backward(active.end);
            let next = was;
            if (spaceHeld.current) {
                // 按着空格：点跟着指针走，手柄原样带着。
                if (!active.space) {
                    active.space = {from: active.last ?? local, origin: was.at};
                }
                next = {...was, at: vec(
                    active.space.origin.x + (local.x - active.space.from.x),
                    active.space.origin.y + (local.y - active.space.from.y)
                )};
            } else {
                active.space = undefined;
                let d = vec(local.x - was.at.x, local.y - was.at.y);
                // 还没拖出去（手抖了一两个像素）就还是一次点击，落尖角点。
                if (!active.now && Math.hypot(d.x, d.y) * Math.abs(latest.current.view.matrix.a) < THRESHOLD) {
                    break;
                }
                if (e.shiftKey) {
                    d = snapToAngle(d);
                }
                // Alt：从这一刻起两根手柄各管各的，来路那根停在按下 Alt 时的样子。
                if (e.altKey && !active.back) {
                    active.back = was[back];
                }
                next = active.back
                    ? {...was, [fwd]: d, [back]: active.back, join: 'sharp'}
                    : {...was, [fwd]: d, [back]: negate(d), join: 'smooth'};
            }
            active.now = next;
            active.last = local;
            preview(withPath(active.base, active.id, path =>
                patchAnchor(path, active.sub, active.index, next)));
            break;
        }
        case 'penTip':
        case 'penJoint': {
            const node = findNode(active.base, active.id);
            const a = node && node.kind === 'path' ? node.path.subPaths[active.sub]?.anchors[active.index] : null;
            if (!a) {
                break;
            }
            const local = intoNode(active.base, active.id, at);
            let d = vec(local.x - a.at.x, local.y - a.at.y);
            if (active.kind === 'penTip' && !active.moved &&
                Math.hypot(d.x, d.y) * Math.abs(latest.current.view.matrix.a) < THRESHOLD) {
                break;
            }
            if (e.shiftKey) {
                d = snapToAngle(d);
            }
            let patch: Partial<Anchor>;
            if (active.kind === 'penTip') {
                // 只调出去那根：来路那段已经画好了，不该跟着变。
                active.moved = true;
                patch = {[forward(active.end)]: d, join: 'sharp'};
            } else {
                // 接缝那个点：朝来路那根跟拖的方向相反，另一根顺着拖的方向（按 Alt 只动朝来路那根）。
                const other = active.facing === 'in' ? 'out' : 'in';
                patch = e.altKey
                    ? {[active.facing]: negate(d), join: 'sharp'}
                    : {[active.facing]: negate(d), [other]: d, join: 'smooth'};
            }
            preview(withPath(active.base, active.id, path =>
                patchAnchor(path, active.sub, active.index, patch)));
            break;
        }
        case 'bend': {
            const node = findNode(active.base, active.id);
            const sub = node && node.kind === 'path' ? node.path.subPaths[active.sub] : null;
            if (!sub || sub.anchors.length < 2) {
                break;
            }
            const local = intoNode(active.base, active.id, at);
            const by = vec(local.x - active.from.x, local.y - active.from.y);
            if (!active.moved && Math.hypot(by.x, by.y) * Math.abs(latest.current.view.matrix.a) < THRESHOLD) {
                break;
            }
            active.moved = true;
            const nextIndex = (active.index + 1) % sub.anchors.length;
            const a = sub.anchors[active.index];
            const b = sub.anchors[nextIndex];
            const {w0, w1} = bendWeights(active.t);
            const c0 = vec(a.at.x + a.out.x + (by.x * w0), a.at.y + a.out.y + (by.y * w0));
            const c1 = vec(b.at.x + b.in.x + (by.x * w1), b.at.y + b.in.y + (by.y * w1));
            preview(withPath(active.base, active.id, path =>
                moveHandle(moveHandle(path, active.sub, active.index, 'out', c0), active.sub, nextIndex, 'in', c1)));
            break;
        }
        case 'draw': {
            const from = active.from;
            const {tool: current} = latest.current;
            // Shift makes a square, a circle, or a line at 45 degrees.
            const constrain = (p: Vec): Vec => {
                if (current === 'line') {
                    const dx = p.x - from.x;
                    const dy = p.y - from.y;
                    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) *
                        (Math.PI / 4);
                    const length = Math.hypot(dx, dy);
                    return vec(from.x + (Math.cos(angle) * length),
                        from.y + (Math.sin(angle) * length));
                }
                const size = Math.max(Math.abs(p.x - from.x), Math.abs(p.y - from.y));
                return vec(from.x + (Math.sign(p.x - from.x) * size),
                    from.y + (Math.sign(p.y - from.y) * size));
            };
            let to = e.shiftKey ? constrain(at) : at;
            /*
             * 新形状的那个角也吸附。
             *
             * 比例约束（正方 / 正圆 / 45°）优先于吸附：吸完再约束一遍。只吸不再约束的话，
             * 吸到线上那一下 x、y 各吸各的，正方形就变回了长方形。
             */
            if (!snapHeldOff(e) && latest.current.snapOn) {
                const snap = snapBox(
                    snapTargetsFor(active.base, [active.id]),
                    {x: to.x, y: to.y, width: 0, height: 0},
                    snapSlack(),
                    {grid: snapGrid(), objects: !e.shiftKey, reach: snapReach()}
                );
                to = vec(to.x + snap.dx, to.y + snap.dy);
                if (e.shiftKey) {
                    const held = constrain(to);
                    // 约束把点又挪开了，参考线就不对了，不画。
                    setGuides(distance(held, to) > 1e-6 ? [] : snap.guides);
                    to = held;
                } else {
                    setGuides(snap.guides);
                }
            } else {
                setGuides([]);
            }
            const box = rectFrom(from, to);
            preview(updateNode(active.base, active.id, node => {
                if (node.kind !== 'path') {
                    return node;
                }
                return {...node, path: shapeOf(current, box, from, to, latest.current.sides),
                    ...(current === 'star' ? {star: createStarSpec(box, latest.current.sides)} : {})};
            }));
            break;
        }
        default:
            break;
        }
    }, [preview]);

    const onPointerUp = useCallback((e: React.PointerEvent) => {
        const active = drag.current;
        drag.current = {kind: 'none'};
        setDragging(false);
        setBand(null);
        setGuides([]);
        setSpacing([]);
        (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);

        switch (active.kind) {
        case 'pick': {
            const picked = pickColour.current?.(localPoint(e));
            const {doc: now, selection: sel} = latest.current;
            if (picked) {
                setStyle(was => ({...was, fills: [solid(picked)]}));
                // 选着东西就顺手涂上去，没选就只是记下来给下一笔用。
                if (sel.length) {
                    commit(editFills(now, sel, fills => (fills.length
                        ? fills.map((f, i) => (i === 0 ? solid(picked) : f))
                        : [solid(picked)])));
                }
            }
            setTool('select');
            break;
        }
        case 'bitmapArea': {
            const to = toDocument(latest.current.view, localPoint(e));
            const box = rectFrom(active.from, to);
            /*
             * 太小的当成点错了。
             *
             * 一块 3×2 像素的位图区没有任何用处，而拿位图工具随手点一下画布是
             * 很容易发生的事 —— 与其留下一个几乎看不见的节点，不如什么都不做。
             */
            if (box.width < 4 || box.height < 4) {
                break;
            }
            /*
             * 像素数按屏幕上拉了多大算，不是按文档单位。
             *
             * 造型的文档单位很小 —— 一只猫也就一百来个单位宽，而画的时候通常
             * 放到 700% 以上。按文档单位建的话，在屏幕上拉出 300 像素的一块，
             * 得到的是 39×26 的一张图，糊得没法用。按屏幕像素建，再用节点的变
             * 换缩回去。
             *
             * 屏幕上那么多还不够：点开后画布会铺满整个编辑区，几百像素的图一打开就得放大着画，
             * 笔迹是糊的。所以长边至少给 1440，在造型里还是拉出来的那么大。
             */
            const long = Math.max(box.width, box.height);
            const dense = latest.current.view.matrix.a * (window.devicePixelRatio || 1);
            const zoom = Math.min(Math.max(dense, 1440 / long), 2048 / long);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(box.width * zoom));
            canvas.height = Math.max(1, Math.round(box.height * zoom));
            const node: SceneNode = {
                kind: 'raster',
                id: newId(),
                transform: compose(
                    translation(box.x, box.y),
                    scaling(box.width / canvas.width, box.height / canvas.height)
                ),
                image: canvas,
                width: canvas.width,
                height: canvas.height
            };
            const next = {
                ...latest.current.doc,
                children: [...latest.current.doc.children, node]
            };
            commit(next, [node.id]);
            setTool('select');
            pendingPixel.current = node.id;
            setPixelQueue(n => n + 1);
            break;
        }
        case 'paint': {
            const points = stroke.current;
            stroke.current = [];
            setPaintStroke(null);
            const {
                view: shown, paintSizes: sizes, doc: now, selection: sel, style: current,
                brushKind: kind, brushSmooth: smooth
            } = latest.current;
            const zoom = Math.max(shown.matrix.a, 1e-6);
            const paint = current.fills[0] ?? solid('#000000');
            const spec = brushSpec(kind);
            /*
             * 线类笔型：抬手成一条描边路径，选中它 —— 属性栏里马上就能改粗细。
             *
             * 抽稀容差按缩放折算：放大到 800% 时手抖一个屏幕像素只有文档里的八分之一，
             * 不该被留成一个节点。
             */
            if (!active.erase && spec.shape === 'line') {
                const node = brushLine(points, spec, sizes[kind], zoom, paint, smooth);
                if (node) {
                    commit({...now, children: [...now.children, node]}, [node.id]);
                }
                break;
            }
            const blob = strokeBlob(
                points,
                active.erase ? sizes.eraser : sizes.blob,
                zoom,
                active.erase ? Math.min(30, smooth) : smooth
            );
            if (!blob.subPaths.length) {
                break;
            }
            // 橡皮有选中就只擦选中的；色块用的是工具条上那块当前颜色。
            const next = active.erase ? eraseWith(now, blob, sel) : brushWith(now, blob, paint).doc;
            // 擦没了的、并进别的色块里的，从选中里拿掉。
            commit(next, sel.filter(id => findNode(next, id)));
            break;
        }
        case 'move':
            hideDragGhost();
            /*
             * 落在别的画板上了：两边各记一步。
             *
             * 这边记的是“东西走了”（base 是拖之前那份），那边记的是“东西来了”。各自按
             * Ctrl Z 各自退 —— 两块画板各有一条撤销栈，做不成一步退回两边；也不应该，
             * 它们是两张不同的造型。
             */
            if (active.away) {
                active.away.station.keep(active.away.ids);
                undoStack.current.push(active.original ?? {doc: active.base, selection: []});
                redoStack.current.length = 0;
                break;
            }
            // A click that never moved is a selection, not an edit.
            if (active.moved) {
                // 若松手位置已完全离开当前编辑器的所有窗口（例如拖到了另一个独立打开的编辑器窗口上），
                // 将所选图形跨编辑器发送给目标画板，并把源画板恢复为拖动前状态。
                if (
                    Number.isFinite(e.screenX) &&
                    Number.isFinite(e.screenY) &&
                    !elementsAtScreenPoint(e.screenX, e.screenY)
                ) {
                    const taken = active.ids
                        .map(id => findNode(active.base, id))
                        .filter((n): n is SceneNode => !!n);
                    if (taken.length > 0 && sendCrossEditorPaintDrop(taken, e.screenX, e.screenY)) {
                        setDocState(active.original?.doc ?? active.base);
                        if (active.original) setSelection(active.original.selection);
                        break;
                    }
                }
                undoStack.current.push(active.original ?? {doc: active.base, selection: latest.current.selection});
                redoStack.current.length = 0;
            } else if (active.untoggle) {
                // Shift 点在已选中的东西上、没拖：这才是「从选中里去掉」。
                const gone = active.untoggle;
                setSelection(latest.current.selection.filter(id => id !== gone));
            }
            break;
        case 'scale':
        case 'rotate':
        case 'handle':
            undoStack.current.push({doc: active.base, selection: latest.current.selection});
            redoStack.current.length = 0;
            break;
        case 'band':
            /*
             * 节点工具里在空白处点一下（没拉框）：取消选中，跟选择工具一样（#594）。
             * 选择工具在按下时就清了；节点工具按下时还不知道是要框顶点还是点空白，抬手才定。
             */
            if (active.anchors && !active.additive && !active.moved) {
                setSelection([]);
            }
            break;
        case 'grad':
            // 一整次拖动算一步撤销；没动过就只是点了一下把手。
            if (active.moved) {
                undoStack.current.push({doc: active.base, selection: latest.current.selection});
                redoStack.current.length = 0;
            }
            break;
        case 'anchor':
            if (active.moved) {
                undoStack.current.push({
                    doc: active.undoBase ?? active.base,
                    selection: latest.current.selection
                });
                redoStack.current.length = 0;
            } else if (active.toggle) {
                const node = findNode(active.base, active.id);
                const a = node && node.kind === 'path' ? node.path.subPaths[active.sub]?.anchors[active.index] : null;
                if (a) {
                    const wanted = a.join && a.join !== 'sharp' ? 'sharp' : 'smooth';
                    commit(withPath(active.base, active.id, path => setJoin(path, active.sub, active.index, wanted)));
                }
            }
            break;
        case 'penDrag':
            // 这个点按下时已经记过一步（见 penStep），拖出来的手柄算在同一步里。
            if (active.endAfter) {
                setPen(null);
            }
            break;
        case 'penJoint':
            break;
        case 'penTip':
            if (active.moved) {
                undoStack.current.push({
                    doc: active.base, selection: latest.current.selection, pen: active.penBefore
                });
                redoStack.current.length = 0;
            } else if (active.click === 'trim') {
                /*
                 * 在刚放下的点上点一下：有出手柄就去掉它，下一段从尖角出发；没有就是收笔 ——
                 * 所以在最后一个点上双击，第二下正好把这一条收掉。
                 */
                const node = findNode(active.base, active.id);
                const a = node && node.kind === 'path' ? node.path.subPaths[active.sub]?.anchors[active.index] : null;
                const fwd = forward(active.end);
                if (a && !isZero(a[fwd])) {
                    penStep(active.base, withPath(active.base, active.id, path =>
                        patchAnchor(path, active.sub, active.index, {[fwd]: vec(0, 0), join: 'sharp'})), active.penBefore);
                } else {
                    endPen();
                }
            }
            break;
        case 'bend':
            if (active.moved) {
                undoStack.current.push({doc: active.base, selection: latest.current.selection});
                redoStack.current.length = 0;
            }
            break;
        case 'draw': {
            /*
             * A shape with no size is a click that missed, not a shape.
             * Leaving it would litter the document with invisible nodes that
             * still take a click and still get saved.
             */
            /*
             * 量的是路径本身的几何，不是带描边的包围盒。
             *
             * 直线默认带 4 宽的描边，selectionBounds 会把它算进去 —— 拿直线工具点一下
             * 没拖，包围盒也有 4×4，于是文档里留下一个看不见的点。
             */
            const made = findNode(latest.current.doc, active.id);
            const box = made && made.kind === 'path' ? pathBounds(made.path) : null;
            if (!box || (box.width < 0.5 && box.height < 0.5)) {
                setDocState(d => removeNodes(d, [active.id]));
                setSelection([]);
            } else {
                if (latest.current.tool === 'rect') setTool('select');
                undoStack.current.push({
                    doc: removeNodes(active.base, [active.id]),
                    selection: []
                });
                redoStack.current.length = 0;
            }
            break;
        }
        default:
            break;
        }
    }, []);

    /**
     * 这一笔不算数了。
     *
     * 第二根手指落到画布上时触发：那是「要看画」，不是「要画画」。已经起头的
     * 笔画得整个撤掉，否则捏合缩放会在图上留下一道线，或者留下一个刚拖出一半
     * 的矩形。
     *
     * 和 onPointerUp 的区别是它**不落撤销栈**：这一步从来没发生过，文档退回按下时的样子。
     */
    const onPointerCancel = useCallback((e?: React.PointerEvent) => {
        const active = drag.current;
        drag.current = {kind: 'none'};
        setDragging(false);
        setBand(null);
        setGuides([]);
        setSpacing([]);
        if (e) (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);

        switch (active.kind) {
        case 'draw':
            // 刚拖出来那个形状整个拿掉。
            setDocState(d => removeNodes(d, [active.id]));
            setSelection([]);
            break;
        case 'move':
            hideDragGhost();
            setDocState(active.original?.doc ?? active.base);
            if (active.original) setSelection(active.original.selection);
            break;
        case 'scale':
        case 'rotate':
        case 'handle':
        case 'anchor':
        case 'grad':
        case 'bend':
        case 'penTip':
            // 退回按下之前那份文档。
            setDocState(active.base);
            break;
        default:
            break;
        }
    }, [isolation]);

    /**
     * 删掉挑中的锚点。
     *
     * 从后往前删：删掉一个点之后，它后面所有点的序号都往前挪了一位，按序号
     * 正着删会把不该删的删掉。
     */
    const deleteAnchors = useCallback(() => {
        const picked = latest.current.anchors;
        if (picked.size === 0) {
            return;
        }
        const byNode = new Map<NodeId, {sub: number; index: number}[]>();
        for (const key of picked) {
            const [id, sub, index] = key.split(':');
            const list = byNode.get(id) ?? [];
            list.push({sub: Number(sub), index: Number(index)});
            byNode.set(id, list);
        }
        let next = latest.current.doc;
        for (const [id, list] of byNode) {
            list.sort((a, b) => (b.sub - a.sub) || (b.index - a.index));
            // 一条子路径只剩两个点时再删一个，整条子路径就没了，后面的子路径序号
            // 往前挪一位 —— 这条上剩下的挑选不能再按原序号去删别人。
            const dropped = new Set<number>();
            for (const {sub, index} of list) {
                if (dropped.has(sub)) {
                    continue;
                }
                next = withPath(next, id, path => {
                    const after = deleteAnchor(path, sub, index);
                    if (after.subPaths.length < path.subPaths.length) {
                        dropped.add(sub);
                    }
                    return after;
                });
            }
            next = withPath(next, id, pruneEmpty);
        }
        // 一条路径被删空了就整个拿掉，别留个看不见的空节点 —— 组里的也一样。
        const empties = [...byNode.keys()].filter(id => {
            const node = findNode(next, id);
            return !!node && node.kind === 'path' && node.path.subPaths.length === 0;
        });
        if (empties.length) {
            next = removeNodes(next, empties);
        }
        commit(next, latest.current.selection.filter(id => !empties.includes(id)));
        setAnchors(new Set());
    }, [commit]);

    /** 挑中的点在角点和平滑点之间切换。 */
    /**
     * 把挑中的点全设成某一种。
     *
     * 面板上的「曲线／折线／不对称」三个按钮走这里；C 键的来回切换走
     * toggleJoin，两个都建立在同一个 setJoin 上。
     */
    const setJoinOfPicked = useCallback((join: 'sharp' | 'smooth' | 'tangent') => {
        const picked = latest.current.anchors;
        if (picked.size === 0) {
            return;
        }
        let next = latest.current.doc;
        for (const key of picked) {
            const [id, subText, indexText] = key.split(':');
            next = withPath(next, id, path =>
                setJoin(path, Number(subText), Number(indexText), join));
        }
        commit(next);
    }, [commit]);

    const setCornerRadiusOfPicked = useCallback((radius: number | null) => {
        if (radius !== null && (!Number.isFinite(radius) || radius < 0)) return;
        let next = latest.current.doc;
        for (const key of latest.current.anchors) {
            const [id, subText, indexText] = key.split(':');
            next = withPath(next, id, path => ({...path, subPaths: path.subPaths.map((sub, s) =>
                s !== Number(subText) ? sub : {...sub, anchors: sub.anchors.map((anchor, i) => {
                    if (i !== Number(indexText)) return anchor;
                    const changed = {...anchor};
                    if (radius === null) delete changed.cornerRadius;
                    else changed.cornerRadius = radius;
                    return changed;
                })})}));
        }
        commit(next);
    }, [commit]);

    /**
     * 节点工具选项条上直接填数：只挑中一个点时才有。
     *
     * 位置和手柄都按文档坐标给（跟标尺、选择工具的 X / Y 一个坐标系），落到路径里要
     * 换回这个图形自己的坐标 —— 图形转过、缩过、在组里时，两边差着整条变换链。手柄走
     * moveHandle，所以「曲线 / 不对称」的联动和拖手柄时一样：改一侧，另一侧照点的类型跟着变。
     */
    const pickedOne = (): {id: NodeId; sub: number; index: number} | null => {
        const picked = latest.current.anchors;
        if (picked.size !== 1) return null;
        const [id, sub, index] = [...picked][0].split(':');
        return {id, sub: Number(sub), index: Number(index)};
    };

    const setPickedAnchorAt = useCallback((at: Vec) => {
        const one = pickedOne();
        if (!one || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
        const now = latest.current.doc;
        const local = intoNode(now, one.id, at);
        commit(withPath(now, one.id, path => moveAnchor(path, one.sub, one.index, local)));
    }, [commit]);

    const setPickedHandle = useCallback((which: 'in' | 'out', offset: Vec) => {
        const one = pickedOne();
        if (!one || !Number.isFinite(offset.x) || !Number.isFinite(offset.y)) return;
        const now = latest.current.doc;
        const node = findNode(now, one.id);
        const anchor = node?.kind === 'path' ? node.path.subPaths[one.sub]?.anchors[one.index] : null;
        if (!anchor) return;
        const at = apply(matrixTo(now, one.id), anchor.at);
        const local = intoNode(now, one.id, vec(at.x + offset.x, at.y + offset.y));
        commit(withPath(now, one.id, path => moveHandle(path, one.sub, one.index, which, local)));
    }, [commit]);

    /** 方向键微调所有已选中的锚点（按文档坐标平移，记撤销历史）。 */
    const nudgeAnchors = useCallback((by: Vec) => {
        const picked = latest.current.anchors;
        if (picked.size === 0 || !Number.isFinite(by.x) || !Number.isFinite(by.y)) {
            return;
        }
        const now = latest.current.doc;
        let next = now;
        let moved = false;
        for (const key of picked) {
            const [id, subText, indexText] = key.split(':');
            const sub = Number(subText);
            const index = Number(indexText);
            const node = findNode(next, id);
            if (!node || node.kind !== 'path') {
                continue;
            }
            const anchor = node.path.subPaths[sub]?.anchors[index];
            if (!anchor) {
                continue;
            }
            const docAt = apply(matrixTo(next, id), anchor.at);
            const local = intoNode(next, id, vec(docAt.x + by.x, docAt.y + by.y));
            next = withPath(next, id, path => moveAnchor(path, sub, index, local));
            moved = true;
        }
        if (moved) {
            commit(next);
        }
    }, [commit]);

    const toggleJoin = useCallback(() => {
        const picked = latest.current.anchors;
        if (picked.size === 0) {
            return;
        }
        let next = latest.current.doc;
        for (const key of picked) {
            const [id, subText, indexText] = key.split(':');
            const sub = Number(subText);
            const index = Number(indexText);
            const node = findNode(next, id);
            if (!node || node.kind !== 'path') {
                continue;
            }
            const anchor = node.path.subPaths[sub]?.anchors[index];
            if (!anchor) {
                continue;
            }
            const wanted = anchor.join && anchor.join !== 'sharp' ? 'sharp' : 'smooth';
            next = withPath(next, id, path => setJoin(path, sub, index, wanted));
        }
        commit(next);
    }, [commit]);

    /**
     * 把选中的整体缩放到某个宽或高。
     *
     * 缩放的锚点是选区的左上角，跟拖右下角手柄一致 —— 输入一个宽度之后东西
     * 从原地长出去，而不是围着中心散开。
     *
     * 按「真正会缩放的那部分」算（selectionGeometryBounds）。W / H 量的是画出来的样子，
     * 含描边；可路径的缩放烘进点里，描边宽度不跟着变。以前拿含描边的宽度算比例、再绕
     * 含描边的左上角缩，形状的左边每缩一次就挪一截：平时一次挪零点几像素看不出来，缩到
     * 最小之后每拖一下都挪一大截，往左拖往左飞、往右拖往右飞，形状压成 0.001 宽也再拉
     * 不回来。现在目标宽度先减掉描边那一圈，按形状本身算比例、绕形状本身的左上角缩，
     * 形状最窄留 1。
     */
    const resizeSelection = useCallback((width: number | null, height: number | null) => {
        const doc = latest.current.doc;
        const sel = latest.current.selection;
        const box = selectionBounds(doc, sel);
        const geo = getSettings().paintScaleStrokes ? box : selectionGeometryBounds(doc, sel);
        if (!box || !geo) {
            return;
        }
        const MIN = 1;
        // 形状本身这一轴是 0（一条竖线的宽、横线的高）：没有可缩的，这一轴不动
        const sx = width === null || geo.width < 1e-6 ?
            1 : Math.max(MIN, width - (box.width - geo.width)) / geo.width;
        const sy = height === null || geo.height < 1e-6 ?
            1 : Math.max(MIN, height - (box.height - geo.height)) / geo.height;
        if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) {
            return;
        }
        commit(scaleSelection(doc, sel, scaling(sx, sy, vec(geo.x, geo.y)), getSettings().paintScaleStrokes));
    }, [commit]);

    /* 文字转轮廓 --------------------------------------------------------- */

    /**
     * 正等着回答「真的要转吗」的那一次转曲。null = 没在问。
     *
     * 三个入口（属性栏的按钮、右键菜单、Ctrl+Shift+O）都调 `textToPathSelection`，
     * 所以拦在这里一次就够了 —— 拦在每个入口上迟早会漏掉一个，而漏掉的那个正是
     * 「手滑点到」的那条路。
     *
     * 拦下来的只是选中的 id：等用户回答期间文档可能还会变（比如撤销），真正要转
     * 的那份文档到动手那一刻再从 `latest` 读。
     */
    const [askTextToPath, setAskTextToPath] = useState<NodeId[] | null>(null);

    /**
     * 真的转。
     *
     * 转曲是**不可逆**的：文字节点被整个删掉换成路径，`text` / `font` / `size` /
     * `align` 一个都不留（`model/commands.ts`）。Ctrl+Z 退得回来，但窗口很短 ——
     * 400 ms 后就写进资产，换一个造型撤销栈还会整个清空。所以转完必须说一句，
     * 光靠"用户自己会发现"是不成立的。
     */
    const runTextToPath = useCallback((ids: NodeId[]) => {
        void textToPathCmd(latest.current.doc, ids).then(done => {
            const n = Object.keys(done.made).length;
            if (n > 0) {
                /*
                 * 选中落到**新路径**上。
                 *
                 * 原来这里回传的是转之前那批 id，而那些节点已经被删了 —— 转完
                 * 选中就没了，属性面板一片空白，看着像是把东西弄丢了。兄弟命令
                 * （编组、复合路径）都是回传新节点的 id。
                 *
                 * 一次可以选中文字和别的图形一起转，所以是逐个映射而不是整批
                 * 换掉：没转的那些（别的图形、字体缺失的文字）还留在选中里。
                 */
                commit(done.doc, latest.current.selection.map(id => done.made[id] ?? id));
            }
            if (done.noGlyph.length > 0) {
                /*
                 * 有字连屏幕上都是方框（哪个字体都没有它）：转出来也只能是方框，这些
                 * 文字块原样留着，说清楚是哪些字、换字体。
                 */
                const first = done.noGlyph[0];
                toast.warn(t('字体「{font}」缺少以下字符：{chars}。请更换字体后再转为轮廓', {
                    font: first.font, chars: first.chars.join(' ')
                }));
                return;
            }
            if (n === 0 && done.missing.length === 0) {
                // 问的这段时间里那几个文字块没了（撤销、删掉）。没做事就别报喜。
                return;
            }
            if (done.missing.length === 0) {
                toast.info('已转为轮廓，这些字不能再编辑了（Ctrl + Z 可撤销）');
                return;
            }
            /*
             * 转不成也要说清楚为什么。
             *
             * `fontBytes` 取不到字节就整个返回 null（字体没注册、还没加载完、
             * 或者是从别处粘进来的 SVG 带着本机没有的字体），调用方原样跳过 ——
             * 用户看到的就是"这个按钮坏了"。
             */
            const which = done.missing.join('、');
            toast.warn(n > 0
                ? t('已转换 {n} 处；无法获取字体「{which}」，使用该字体的文字保持不变', {n, which})
                : t('无法获取字体「{which}」，转换为轮廓失败。请改用已安装的字体后重试', {which}));
        });
    }, [commit]);

    /**
     * 「转为轮廓」按下去。
     *
     * 先问一句再动手，除非用户勾过「不再提示」。设计稿（docs/paint2-roadmap.md）
     * 写的就是"变路径组（不可再改字，提示一次）"，这一句一直没实现，而按钮正好
     * 夹在字体选择器和字号输入框中间，改字体手一滑就点着了。
     */
    const textToPathSelection = useCallback(() => {
        const {doc: now, selection: sel} = latest.current;
        if (!hasText(now, sel)) {
            return;
        }
        if (shouldAsk(ASK_TEXT_TO_PATH)) {
            setAskTextToPath(sel);
            return;
        }
        runTextToPath(sel);
    }, [runTextToPath]);

    const confirmTextToPath = useCallback(() => {
        const ids = askTextToPath;
        setAskTextToPath(null);
        if (ids) {
            runTextToPath(ids);
        }
    }, [askTextToPath, runTextToPath]);

    const cancelTextToPath = useCallback(() => setAskTextToPath(null), []);

    /** 属性栏改过的那一次改字：只结束这一次，不碰随后在画布上开始的另一次。 */
    const panelTextBase = useRef<{doc: Doc; selection: NodeId[]} | null>(null);
    const panelStartedText = useRef<{doc: Doc; selection: NodeId[]} | null>(null);
    const setPanelText = useCallback((id: NodeId, text: string) => {
        const {doc: now, selection: sel} = latest.current;
        const chain = pathTo(now.children, id);
        const node = chain?.[chain.length - 1];
        if (!chain || !node || node.kind !== 'text' || chain.some(n => n.locked || n.hidden)) {
            return;
        }
        if (!isInIsolation(now, id, isolationRef.current)) {
            return;
        }
        if (heldByOthers(now, id)) {
            lockedHit.current?.(id);
            return;
        }
        if ((editingRef.current && editingRef.current !== id) || node.text === text) {
            return;
        }
        if (editingRef.current !== id) {
            editBase.current = {doc: now, selection: sel};
            markEditUndo();
            editingRef.current = id;
            panelStartedText.current = editBase.current;
            setEditing(id);
        }
        panelTextBase.current = editBase.current;
        setDocState(was => updateNode(was, id, n => (n.kind === 'text' ? {...n, text} : n)));
    }, []);

    const endEditing = useCallback((final?: {id: NodeId; text: string}) => {
        const id = editingRef.current;
        editingRef.current = null;
        setEditing(null);
        const base = editBase.current;
        editBase.current = null;
        if (!id) {
            return;
        }
        let now = latest.current.doc;
        if (final && final.id === id) {
            const current = findNode(now, id);
            if (current?.kind === 'text' && current.text !== final.text) {
                const text = final.text;
                const edit = (n: SceneNode): SceneNode => (n.kind === 'text' ? {...n, text} : n);
                now = updateNode(now, id, edit);
                setDocState(was => updateNode(was, id, edit));
            }
        }
        const node = findNode(now, id);
        const empty = !!node && node.kind === 'text' && node.text.trim() === '';
        if (!base) {
            if (empty) {
                commit(removeNodes(now, [id]), []);
            }
            return;
        }
        /*
         * 打字的每一下都直接改文档，这里才记一步：前一步是开始改字之前那份。
         * 新建的空文字块直接退回起点，不留步；一个字都没改就什么也不记。
         */
        const wasNew = findNode(base.doc, id) === null;
        if (wasNew) {
            // 新建之后在属性栏改过字体之类：那些步骤的「之前」里还有这个文字块。丢掉空文字块时
            // 留着的话，撤销一次会把它变回来；留下文字块时，收笔记下的是开始之前那份，撤销一次
            // 文字块没了，再撤销一次又被这些中间步骤带回来。所以都先退回开始改字时的栈。
            rewindEditUndo();
        }
        if (empty && wasNew) {
            setDocState(base.doc);
            setSelection([]);
            return;
        }
        if (!empty && !wasNew && findNode(base.doc, id) === node) {
            return;
        }
        undoStack.current.push({doc: base.doc, selection: base.selection});
        if (undoStack.current.length > 200) {
            undoStack.current.shift();
        }
        redoStack.current.length = 0;
        if (empty) {
            // removeNodes 而不是过滤顶层：导入的 SVG 里的文字常在组里。
            setDocState(removeNodes(now, [id]));
            setSelection([]);
        }
    }, [commit]);

    const finishPanelText = useCallback((id: NodeId, text?: string) => {
        if (!panelTextBase.current || panelTextBase.current !== editBase.current || editingRef.current !== id) {
            return;
        }
        panelTextBase.current = null;
        endEditing(text === undefined ? undefined : {id, text});
    }, [endEditing]);

    return {
        doc,
        setDoc: commit,
        renameNode,
        /**
         * 改文档但不记撤销 —— 给拖动中的实时预览用。
         *
         * 色标在预览条上拖一次会走几十帧，每帧都 commit 的话撤销栈里会塞进几十步，
         * 按 Ctrl+Z 得按到手酸才退得回去。
         */
        previewDoc: preview,
        /** 把一份文档记成撤销点，配 previewDoc 用：抬手时把按下之前那份记进去。 */
        markUndo: useCallback((base: Doc) => {
            undoStack.current.push({doc: base, selection: latest.current.selection});
            if (undoStack.current.length > 200) {
                undoStack.current.shift();
            }
            redoStack.current.length = 0;
        }, []),
        /** 画布上方一闪而过的一句话。 */
        flash,
        say,
        resizeSelection,
        anchors,
        setAnchors,
        pen,
        /** 覆盖层的钢笔那一层。 */
        penView,
        /** 钢笔此刻的光标。 */
        penCursor: penAim.cursor,
        penBackspace,
        deleteAnchors,
        toggleJoin,
        setJoinOfPicked, setCornerRadiusOfPicked,
        setPickedAnchorAt, setPickedHandle, nudgeAnchors,
        endPen,
        // The owning document keeps undo together with bindings and layout. Do not
        // retain old preview canvases in a second drawing history.
        syncSheet: (next: Doc) => {
            undoStack.current.length = 0;
            redoStack.current.length = 0;
            if (isolationRef.current && !findNode(next, isolationRef.current)) {
                setIsolation([]);
                isolationRef.current = null;
            }
            setDocRaw(next);
        },
        replaceDoc: (next: Doc) => {
            isolationRef.current = null;
            pendingScopeSelection.current = null;
            setIsolation([]);
            setDocRaw(next);
        },
        isolation,
        leaveIsolation: () => {
            const remaining = isolation.slice(0, -1);
            isolationRef.current = remaining[remaining.length - 1] ?? null;
            pendingScopeSelection.current = null;
            setIsolation(remaining);
            setSelection([]);
            setAnchors(new Set());
        },
        isolationSelection: scopeDirectIds(doc, isolationRef.current),
        selection,
        setSelection,
        tool,
        /**
         * 换工具。
         *
         * 钢笔画到一半从工具条上点别的工具：半截路径要么收笔要么扔掉，不能让它
         * 带着 `pen` 状态跟到选择工具底下 —— 那之后 Enter / Esc 都收不了它，覆盖层
         * 还一直画着钢笔的预览线。够两个点就收成一条线，不够就扔。
         */
        setTool: useCallback((next: ToolId) => {
            if (next !== 'pen') {
                if (latest.current.pen) {
                    endPen();
                }
                if (latest.current.tool === 'pen') {
                    setPenAim(NO_AIM);
                    setGuides([]);
                    setHover(null);
                }
            }
            // 铅笔并进了画笔，是它的一种笔型：N 键、存下来的「铅笔」都落到这里。
            if (next === 'pencil') {
                setBrushKind('pencil');
                setTool('brush');
                return;
            }
            setTool(next);
        }, [endPen]),
        view,
        setView,
        hover,
        /** 图层列表里指着哪一层，画布上那个图形也亮起来。 */
        setHover,
        trial,
        setTrial,
        band,
        dragging,
        style,
        setStyle,
        /**
         * 工具条上的当前颜色改了：记下来给下一笔用，选着图形的话也涂到选中的图形上（#596）。
         * 有填充的换第一层填充（保留它的不透明度），只有描边的（线条）换第一道描边。
         */
        setCurrentColour: useCallback((colour: string) => {
            setStyle(was => ({...was, fills: [solid(colour)]}));
            const {doc: now, selection: sel, bitmap: pixels} = latest.current;
            if (!sel.length || pixels) {
                return;
            }
            let next = now;
            for (const id of sel) {
                next = updateNode(next, id, node => {
                    if (node.kind !== 'path' && node.kind !== 'text') {
                        return node;
                    }
                    if (node.fills.length) {
                        return {...node, fills: node.fills.map((f, i) => (i === 0 ? solid(colour, f.opacity) : f))};
                    }
                    if (node.strokes.length) {
                        return {...node, strokes: node.strokes.map((s, i) => (i === 0 ? {...s, fill: solid(colour, s.fill.opacity)} : s))};
                    }
                    return {...node, fills: [solid(colour)]};
                });
            }
            if (next !== now) {
                commit(next);
            }
        }, [commit]),
        editing,
        setEditing,
        paintStroke,
        paintSizes,
        brushKind,
        setBrushKind,
        brushSmooth,
        setBrushSmooth: useCallback((value: number) => {
            setBrushSmoothState(Math.max(0, Math.min(100, Math.round(value))));
        }, []),
        bucketPaint,
        setBucketPaint,
        /** 改矢量画笔某种笔型 / 橡皮的笔宽（小工具条上那颗胶囊）。 */
        setPaintSize: useCallback((kind: keyof PaintSizes, size: number) => {
            setPaintSizes(was => ({...was, [kind]: Math.max(1, Math.min(400, Math.round(size)))}));
        }, []),
        /** `[` `]` 调矢量画笔（当前笔型）/ 橡皮的粗细，跟位图的笔尖一样按比例走，指针旁闪一下读数。 */
        adjustPaintSize: useCallback((direction: 1 | -1) => {
            const kind: keyof PaintSizes = latest.current.tool === 'eraser' ? 'eraser' : latest.current.brushKind;
            setPaintSizes(was => {
                const step = Math.max(1, Math.round(was[kind] * 0.15));
                const size = Math.max(1, Math.min(400, was[kind] + (direction * step)));
                setSizeFlash(f => ({text: `${size} px`, n: (f?.n ?? 0) + 1}));
                return {...was, [kind]: size};
            });
        }, []),
        guides,
        spacing,
        sides,
        setSides,
        bitmap,
        sizeFlash,
        /** 进像素模式，双击位图或从面板按钮进来。 */
        enterBitmap: useCallback((id: NodeId) => {
            const node = findNode(latest.current.doc, id);
            if (node && node.kind === 'raster') {
                if (sheetRef.current) {
                    exitedPixelSheets.delete(sheetRef.current);
                }
                setSelection([id]);
                setBitmap({id, before: latest.current.doc});
            }
        }, []),
        /**
         * 出像素模式。
         *
         * 整段编辑记成一步撤销：进来时的文档压进栈，现在的留着。所以撤销一次
         * 是「退回没改这张图之前」，而不是退掉最后一小笔。
         */
        exitBitmap: useCallback((changed = true) => {
            const now = latest.current.bitmap;
            setBitmap(null);
            if (sheetRef.current) {
                exitedPixelSheets.add(sheetRef.current);
            }
            if (!now || !changed) {
                return;
            }
            undoStack.current.push({
                doc: now.before, selection: latest.current.selection
            });
            redoStack.current.length = 0;
        }, []),
        /** CostumeEditor 把「读画布某点的颜色」装到这里，取色工具用。 */
        pickColour,
        /** 同上，CostumeEditor 把自己的根元素放进来；跨画板拖动要用。 */
        host,
        /** 同上：点到别人正拿着的图形时怎么提示（协作）。 */
        lockedHit,
        /** 改一个文字块的内容，编辑框每敲一个字调一次。 */
        setText: useCallback((id: NodeId, text: string) => {
            setDocState(was => updateNode(was, id, node =>
                (node.kind === 'text' ? {...node, text} : node)));
        }, []),
        /**
         * 结束改字。
         *
         * 一个字都没打的文字块要清掉 —— 点一下画布就留下一个看不见、选不中、
         * 但确实存在的东西，是个只会碍事的产物。
         */
        setPanelText,
        finishPanelText,
        textEditingInPanel: panelStartedText.current !== null && panelStartedText.current === editBase.current,
        endEditing,
        /**
         * 复制、剪切、粘贴。
         *
         * 图形自己记一份：系统剪贴板只认文本和图片，而这里要搬的是「一个带多层渐变、
         * 阴影和混合模式的节点」。同时写一张图进系统剪贴板，粘贴时靠它分辨最后复制的
         * 是谁（见 ui/imageClipboard）。
         */
        copy: useCallback((cut: boolean) => {
            const {doc: now, selection: sel} = latest.current;
            /*
             * 存的是「在文档里的样子」：变换换成整条链的乘积。
             *
             * 组里的节点自己的 transform 是相对组的，粘贴到顶层时照抄，东西就落到
             * 组还没挪动之前的位置上 —— 双击进一个挪过的组复制一个，贴出来的在几百
             * 个单位以外。
             */
            const picked = sel
                .map(id => {
                    const node = findNode(now, id);
                    return node ? {...node, transform: matrixTo(now, id)} : null;
                })
                .filter((n): n is SceneNode => !!n);
            if (picked.length === 0) {
                return;
            }
            clipboard.current = {
                nodes: picked,
                centre: now.rotationCentre,
                sheet: sheetRef.current,
                fresh: cut,
                carried: carry(pictureOf(now, picked))
            };
            // 造型条的「粘贴到每一张」也要它，连同这张的旋转中心（贴过去按它对齐）。
            setCopiedShapes(picked, now.rotationCentre);
            if (cut) {
                commit(removeNodes(now, sel), []);
            }
        }, [clipboard, commit]),
        /** 有复制的图形时，是跟着它写进系统剪贴板的那张图。 */
        carried: useCallback((): Carried | null => clipboard.current.carried, [clipboard]),
        /**
         * 替换颜色：整张造型里用到 A 的地方换成 B（见 model/replaceColour）。
         *
         * 记一步撤销。一个都没换到返回 false，撤销栈里不留空步。
         */
        replaceColour: useCallback((swap: Swap): boolean => {
            const {doc: now} = latest.current;
            const next = swapDoc(now, swap);
            if (next === now) {
                return false;
            }
            commit(next);
            return true;
        }, [commit]),
        /**
         * 粘贴。
         *
         * 贴回复制它的那张造型、原件还在原处时，每个都挪开一点，跟 Figma 一样 —— 原地
         * 粘贴之后新的完全盖住旧的，看起来像什么都没发生，然后一拖才发现下面还有一个。
         *
         * 贴进别的造型时原位落下：按两张的旋转中心对齐（跟造型条「粘贴到每一张」同一个
         * 算法），这样一套动画帧之间搬图形不会每帧歪一截。剪切后第一次贴回去也原位。
         */
        pasteCopied: useCallback((): boolean => {
            const copied = clipboard.current;
            if (copied.nodes.length === 0) {
                return false;
            }
            const now = latest.current.doc;
            const centre = now.rotationCentre;
            const shift = copied.sheet === sheetRef.current && !copied.fresh
                ? translation(PASTE_OFFSET, PASTE_OFFSET)
                : translation(centre.x - copied.centre.x, centre.y - copied.centre.y);
            // 整棵子树换新 id：只换顶上那个，贴出来的组里的孩子和原件同 id，之后
            // 按 id 找节点会找到错的那个。
            const made = copied.nodes.map(node => ({
                ...freshIds(node),
                transform: compose(shift, node.transform)
            }));
            commit({
                ...now,
                children: [...now.children, ...made]
            }, made.map(n => n.id));
            // 连着粘几次要一次比一次远，不能全叠在同一个位置；从这一张起算，原件就是刚贴的这些。
            clipboard.current = {...copied, nodes: made, centre, sheet: sheetRef.current, fresh: false};
            return true;
        }, [clipboard, commit]),
        /**
         * 删掉选中的。
         *
         * 走 removeNodes 而不是过滤顶层：双击进组之后选中的是组里的东西，只过滤
         * 顶层的话 Delete 键按下去什么都不发生。
         */
        deleteSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            if (sel.length === 0) {
                return;
            }
            const scope = isolationRef.current;
            if (scope && sel.includes(scope)) {
                // Deleting the isolated object is explicit: leave its scope first,
                // then let the parent boundary protect unrelated objects.
                const chain = pathTo(now.children, scope) ?? [];
                const parent = chain.length > 1 ? chain[chain.length - 2].id : null;
                isolationRef.current = parent;
                pendingScopeSelection.current = null;
                setIsolation(was => was.slice(0, -1));
                setAnchors(new Set());
            }
            commit(removeNodes(now, sel), []);
        }, [commit]),
        duplicateSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = duplicate(now, sel);
            commit(done.doc, done.ids);
        }, [commit]),
        groupSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = group(now, sel);
            if (done.id) {
                commit(done.doc, [done.id]);
            }
        }, [commit]),
        ungroupSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = ungroup(now, sel);
            commit(done.doc, done.ids);
        }, [commit]),
        /**
         * 复制样式：记下选中的第一个图形的外观（填充、描边、不透明度、混合、效果、圆角）。
         *
         * 跟图形剪贴板分开记：复制样式之后照样能 Ctrl+V 粘图形，反过来也一样。只在本次会话里，
         * 换造型、换角色都还在（跟剪贴板一样挂在模块上）。
         */
        copyStyle: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const node = sel.length ? findNode(now, sel[0]) : null;
            if (!node) {
                return;
            }
            styleClipboard.current = copyStyleOf(node);
            setStyleCopied(true);
            say(t('已复制样式'));
        }, [say]),
        /** 有没有复制过样式（右键菜单里「粘贴样式」可不可用）。 */
        styleCopied,
        /** 粘贴样式：贴到选中的每一个图形上，一步撤销。 */
        pasteStyleSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const style = styleClipboard.current;
            if (!style || sel.length === 0) {
                return;
            }
            commit(pasteStyle(now, sel, style), sel);
        }, [commit]),
        /** 阵列复制：排一列或排一圈，自动编组，一步撤销。见 model/commands 的 arrayCopy。 */
        arraySelection: useCallback((spec: ArrayCopy) => {
            const {doc: now, selection: sel} = latest.current;
            const done = arrayCopy(now, sel, spec);
            if (done.doc !== now) {
                commit(done.doc, done.ids);
            }
        }, [commit]),
        /** 连接路径（Ctrl+J）：两条开放路径接成一条，或者一条开放路径首尾连上。 */
        joinSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = joinPaths(now, sel);
            if (!done) {
                say(t('请选择两条开放路径'));
                return;
            }
            commit(done.doc, [done.id]);
        }, [commit, say]),
        clipSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = buildClip(now, sel);
            if (done.id) {
                commit(done.doc, [done.id]);
            }
        }, [commit]),
        unclipSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            commit(releaseClip(now, sel), sel);
        }, [commit]),
        compoundSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = buildCompound(now, sel);
            if (done.id) {
                commit(done.doc, [done.id]);
            }
        }, [commit]),
        uncompoundSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            const done = releaseCompound(now, sel);
            commit(done.doc, done.ids);
        }, [commit]),
        textToPathSelection,
        askTextToPath,
        confirmTextToPath,
        cancelTextToPath,
        textOnPathSelection: useCallback(() => {
            const {doc: now, selection: sel} = latest.current;
            void textOnPathCmd(now, sel).then(next => {
                if (next !== now) {
                    commit(next, sel.filter(id => findNode(next, id) !== null));
                }
            });
        }, [commit]),
        traceSelection: useCallback((opts: TraceOptions & {smooth?: boolean}) => {
            const {doc: now, selection: sel} = latest.current;
            let out = now;
            let any = false;
            for (const id of sel) {
                const node = findNode(out, id);
                if (node && node.kind === 'raster') {
                    const res = traceRaster(node, opts);
                    if (res && res.path.subPaths.length > 0) {
                        out = updateNode(out, id, () => ({
                            ...pathNode(res.path, [solid(res.colour)], []),
                            id: node.id,
                            transform: node.transform,
                            fillRule: 'evenodd',
                            opacity: node.opacity,
                            blend: node.blend,
                            effects: node.effects,
                            name: node.name
                        }));
                        any = true;
                    }
                }
            }
            if (any) {
                commit(out, sel);
            }
        }, [commit]),
        traceColoursSelection: useCallback((count: number, smooth: boolean) => {
            const {doc: now, selection: sel} = latest.current;
            let out = now;
            let any = false;
            for (const id of sel) {
                const node = findNode(out, id);
                if (!node || node.kind !== 'raster') {
                    continue;
                }
                const layers = traceRasterColours(node, count, smooth);
                if (!layers) {
                    continue;
                }
                const children = layers
                    .filter(l => l.path.subPaths.length > 0)
                    .map(l => ({
                        ...pathNode(l.path, [solid(l.colour)], []),
                        transform: IDENTITY,
                        fillRule: 'evenodd' as const
                    }));
                if (children.length === 0) {
                    continue;
                }
                out = updateNode(out, id, () => ({
                    kind: 'group',
                    id: node.id,
                    name: node.name,
                    transform: node.transform,
                    opacity: node.opacity,
                    blend: node.blend,
                    effects: node.effects,
                    children
                }));
                any = true;
            }
            if (any) {
                commit(out, sel);
            }
        }, [commit]),
        reorderSelection: useCallback((
            to: 'front' | 'back' | 'forward' | 'backward'
        ) => {
            const {doc: now, selection: sel} = latest.current;
            commit(reorder(now, sel, to), sel);
        }, [commit]),
        nudgeSelection: useCallback((by: Vec) => {
            const {doc: now, selection: sel} = latest.current;
            let next = now;
            for (const id of sel) {
                next = nudge(next, id, by);
            }
            commit(next, sel);
        }, [commit]),
        /**
         * 屏幕上点到什么就选什么。
         *
         * 右键用：右键不该走 onPointerDown 那条路（那里还管着拖动、框选、画
         * 形状），但选中的规则要和左键一样 —— 点到组里的东西选组。
         */
        selectAtScreen: useCallback((screen: Vec) => {
            const {doc: now, view: v} = latest.current;
            const hit = hitTest(isolatedHitDoc(now, isolationRef.current), toDocument(v, screen), v.matrix.a);
            if (!hit) {
                setSelection([]);
                return;
            }
            const outermost = isolationParentTarget(now, hit.id, isolationRef.current);
            if (!outermost) return;
            // 已经在选中里的（不管是组还是双击进去选中的那一个）就保持；不然在组里
            // 右键一个图形，菜单里的「删除」删的是整个组。
            setSelection(was =>
                (was.includes(outermost) || was.includes(hit.id) ? was : [outermost]));
        }, []),
        /**
         * 此刻该用什么形状的鼠标；null = 按工具自己的默认来。
         *
         * 选框不摆一圈手柄，边、角、角外侧各能做什么由它说。
         */
        handleCursor: onGradHandle
            ? gradientCursor(onGradHandle)
            : onHandle
                ? cursorForHandle(onHandle)
                : null,
        /** 该给哪一层填充画渐变控制器，没有就是 null。 */
        gradientTarget,
        /** 填充面板点中了哪一行渐变。 */
        setGradientLayer,
        /** 屏幕上的一点在文档里是哪儿，粘贴要用。 */
        toDocumentPoint: useCallback((screen: Vec) =>
            toDocument(latest.current.view, screen), []),
        /**
         * 把一组现成的节点盖进来，包围盒中心对准 centre。
         *
         * 组件库拖放和点击都走这里 —— 进来的节点已经是存好的副本，这里只管换 id
         * 和摆位置。
         */
        stamp: useCallback((nodes: SceneNode[], centre: Vec) => {
            const done = stampNodes(latest.current.doc, nodes, centre);
            if (done.ids.length > 0) {
                commit(done.doc, done.ids);
            }
        }, [commit]),
        /*
         * 从别的画板拖过来的东西，在这边的四个动作。见 transfer.ts。
         *
         * 全部走 preview 不走 commit：人还拖着呢，一路上的每一帧都记一步的话，抬手后得按
         * 一百次 Ctrl Z 才退得完。抬手时 keep 才把“来之前那份”压进撤销栈。
         */
        take: useCallback((nodes: SceneNode[], centre: Vec) => {
            const done = stampNodes(latest.current.doc, nodes, centre, {keepIds: true});
            takeBase.current = latest.current.doc;
            preview(done.doc);
            setSelection(done.ids);
            return done.ids;
        }, [preview]),
        moveTaken: useCallback((ids: NodeId[], centre: Vec) => {
            const now = latest.current.doc;
            const box = selectionBounds(now, ids);
            if (!box) {
                return;
            }
            preview(moveSelection(now, ids, vec(
                centre.x - (box.x + (box.width / 2)),
                centre.y - (box.y + (box.height / 2))
            )));
        }, [preview]),
        keepTaken: useCallback((ids: NodeId[]) => {
            const base = takeBase.current;
            takeBase.current = null;
            if (!base) {
                return;
            }
            undoStack.current.push({doc: base, selection: []});
            redoStack.current.length = 0;
            setSelection(ids);
        }, []),
        discardTaken: useCallback((ids: NodeId[]) => {
            takeBase.current = null;
            preview(removeNodes(latest.current.doc, ids));
            setSelection([]);
        }, [preview]),
        /**
         * 放一张图进来，中心对准某个点。返回新节点的 id。
         *
         * 长边超过 `fit` 的先缩到 `fit` —— 剪贴板里的截图动辄三四千像素宽，原样落
         * 下来会撑满整个视野，还得再手动缩一次。缩的是节点的变换，不是像素：
         * 像素一个不少，进像素模式画的还是原图。`edit` 为真则落下之后直接进像素模式。
         *
         * `media` 给了就是一段动图 / 视频：`image` 只是它第一帧的替身（视频的替身是缩小过的，
         * 真实尺寸在 `size` 里），落下来是一个会动的组件，不进像素模式。
         */
        addImage: useCallback((
            image: HTMLImageElement, dataURI: string, centre: Vec,
            opts: {fit?: number; edit?: boolean; media?: RasterMedia; size?: {width: number; height: number}} = {}
        ): NodeId => {
            const fit = opts.fit ?? 512;
            const pixelWidth = opts.size?.width ?? image.naturalWidth;
            const pixelHeight = opts.size?.height ?? image.naturalHeight;
            const natural = Math.max(pixelWidth, pixelHeight, 1);
            const scale = natural > fit ? fit / natural : 1;
            const width = pixelWidth * scale;
            const height = pixelHeight * scale;
            const node: SceneNode = {
                kind: 'raster',
                id: newId(),
                transform: compose(
                    translation(centre.x - (width / 2), centre.y - (height / 2)),
                    scaling(scale)
                ),
                image,
                width: pixelWidth,
                height: pixelHeight,
                // 视频的替身不是它的来源；GIF 的 dataURI 就是它自己
                ...(opts.media?.kind === 'video' ? {} : {source: {dataURI}}),
                ...(opts.media ? {media: opts.media} : {})
            };
            if (opts.edit && !opts.media) {
                pendingPixel.current = node.id;
                setPixelQueue(n => n + 1);
            }
            commit({
                ...latest.current.doc,
                children: [...latest.current.doc.children, node]
            }, [node.id]);
            return node.id;
        }, [commit]),
        /** 下一次文档换好之后，直接在这张位图上进像素模式（打开位图造型用）。 */
        /** 登记「双击动图 / 视频节点」时做什么；给 null 取消。 */
        setMediaOpener: (open: ((node: RasterNode) => void) | null): void => {
            mediaOpener.current = open;
        },
        queuePixelEdit: useCallback((id: NodeId) => {
            if (sheetRef.current && exitedPixelSheets.has(sheetRef.current)) {
                return;
            }
            pendingPixel.current = id;
            setPixelQueue(n => n + 1);
        }, []),
        /** 放一段文字进来，左上角对准某个点。 */
        addText: useCallback((text: string, at: Vec) => {
            const node: SceneNode = {
                kind: 'text',
                id: newId(),
                transform: translation(at.x, at.y),
                text,
                font: latest.current.style.font ?? 'Noto Sans',
                size: latest.current.style.size ?? 32,
                fills: [solid('#000000')],
                strokes: []
            };
            commit({
                ...latest.current.doc,
                children: [...latest.current.doc.children, node]
            }, [node.id]);
        }, [commit]),
        undo,
        redo,
        canUndo: undoStack.current.length > 0,
        canRedo: redoStack.current.length > 0,
        historyDepth: (): number => undoStack.current.length,
        rememberHistory: (sheet: string, assetId: string): void => {
            if (!sheet || !assetId) return;
            costumeDrawingHistory.set(sheet, {assetId, undo: [...undoStack.current], redo: [...redoStack.current]});
            while (costumeDrawingHistory.size > 20) {
                const first = costumeDrawingHistory.keys().next().value;
                if (first) costumeDrawingHistory.delete(first); else break;
            }
        },
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel,
        /**
         * 换造型时清空当前编辑状态；保存过的同一资源版本可恢复它自己的历史。
         * 外部改图造成资源版本不同时不复用旧历史，避免撤销覆盖别人的新内容。
         *
         * `sheet` 是这张造型的身份（宿主给），粘贴靠它分辨贴回原处还是贴进别的造型；
         * 同一张重新装载（协作、外部改动）传同一个值，剪贴板照旧算「同一张」。
         */
        reset: useCallback((next: Doc, sheet = '', assetId = '') => {
            sheetRef.current = sheet;
            isolationRef.current = null;
            pendingScopeSelection.current = null;
            setIsolation([]);
            undoStack.current.length = 0;
            redoStack.current.length = 0;
            const remembered = costumeDrawingHistory.get(sheet);
            if (remembered?.assetId === assetId && assetId) {
                undoStack.current.push(...remembered.undo);
                redoStack.current.push(...remembered.redo);
            }
            pendingPixel.current = null;
            drag.current = {kind: 'none'};
            stroke.current = [];
            setBitmap(null);
            setDragging(false);
            setPaintStroke(null);
            editingRef.current = null;
            setEditing(null);
            editBase.current = null;
            setPen(null);
            setPenAim(NO_AIM);
            setGuides([]);
            setSpacing([]);
            setDocRaw(next);
            setSelection([]);
            setAnchors(new Set());
        }, [])
    };
};

export type Editor = ReturnType<typeof useEditor>;
