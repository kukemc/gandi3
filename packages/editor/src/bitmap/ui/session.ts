import {Adjust, STRAIGHT, applyAdjust} from '../model/adjust';
import {Brush} from '../model/brush';
import {CutOptions, CutResult, DROP, KEEP, isPlain} from '../model/cutout';
import {parseHex} from '../model/colour';
import {
    BitmapDoc, Blocked, GroupLayer, History, Layer, LayerId, PaintLayer, TextSpec, findLayer, flattenDoc, newLayerId, paintLayer,
    paintable, patchLayer, replaceLayer
} from '../model/doc';
import {extentFor, reframe, shiftLayers, snug, spillOf, trimDoc} from '../model/extent';
import {FillOptions, growMask} from '../model/fill';
import {Filter, mixBy} from '../model/filter';
import {GradientKind} from '../model/gradient';
import {Guide, guideFor} from '../model/guides';
import {Liquify, LiquifyTool} from '../model/liquify';
import {merge, snapshot} from '../model/merge';
import {Dither, PALETTES, swapExact, toPalette} from '../model/palette';
import {enlarged} from '../model/pattern';
import {Pin, Plane, arranged, levelsOf, pinCorners, renderPin, straighten} from '../model/plane';
import type {Gesture} from './gestures';
import {Combine, Point, Selection, combine, feather, grow, invert, selectionOf} from '../model/select';
import {Ink, InkBlend, InkStyle, inkMask, settleInk} from '../model/stroke';
import {Box, Surface, SurfaceEdit, TILE, TILE_PIXELS, TilePatch, clipBox, patchBytes, unionBox} from '../model/surface';
import {
    Mesh, Piece, Quad, Sampling, boxQuad, drop, isConvex, lift, mapQuad, meshOf, meshPoint, resized, warp, warpMesh
} from '../model/transform';
import {PileCache, reachOfAll, spansOf} from '../model/blend';
import {heavy, work as compute} from '../io/heavy';
import {DOWNLOAD, downloadSmart, smartBox, smartObject, smartState, smartSubject} from '../io/smart';
import {brushById, noteBrush, prefs} from '../io/prefs';
import {renderText} from '../io/text';
import {t, tm} from '@/i18n/core';
import {endAsk} from '@/ui/pickSource';

/**
 * 一张位图造型的编辑会话：文档、撤销、手上的工具和参数、画面缓存。
 *
 * 不依赖 React。界面用 useSession 订阅 state；画布另外听 onPaint，画一笔时不用重渲染面板。
 * 工具的手势在 gestures.ts。
 */

export type Tool = 'brush' | 'smudge' | 'eraser' | 'fill' | 'lassoFill' | 'gradient' | 'clone' |
    'select' | 'cutout' | 'move' | 'shape' | 'text' | 'pick' | 'liquify' | 'tone' | 'centre' | 'plane' | 'remove' | 'hand' | 'zoom';

/** 画笔、涂抹、橡皮各记各的笔刷和大小；仿制图章用画笔那份。 */
export type InkTool = 'brush' | 'smudge' | 'eraser' | 'tone';
export const inkToolOf = (tool: Tool): InkTool | null => (tool === 'smudge' || tool === 'eraser' || tool === 'tone' ? tool :
    tool === 'brush' || tool === 'clone' || tool === 'shape' || tool === 'remove' ? 'brush' : null);

export type Look = 'current' | 'reference' | 'all';

/** 局部处理：画到哪，哪里变亮、变暗、变鲜艳、变灰、变糊、变清楚。 */
export type ToneKind = 'dodge' | 'burn' | 'vivid' | 'dull' | 'blur' | 'sharpen';

/** 选中的图案；画笔、油漆桶、圈填、形状都用它代替颜色。id 是内置图案的，自己取的是空串。 */
export interface Fabric {
    id: string;
    piece: Piece;
    scale: number;
}

export interface Hand {
    brush: Brush;
    size: number;
    opacity: number;
}

export interface Symmetry {
    mode: 'none' | 'x' | 'y' | 'xy' | 'radial';
    count: number;
    x: number;
    y: number;
}

export interface State {
    doc: BitmapDoc;
    tool: Tool;
    hands: Record<InkTool, Hand>;
    smoothing: number;
    /** 像素笔：去掉多余的拐角。 */
    clean: boolean;
    /** 像素笔：0 是正常上色，1 / −1 是按色阶提亮 / 加深。 */
    shade: 0 | 1 | -1;
    /** 从选区取下来的彩色笔刷。 */
    stamp: Piece | null;
    fabric: Fabric | null;
    /** 画笔、填充、形状怎么叠到图层上。 */
    blend: InkBlend;
    tone: ToneKind;
    colour: string;
    back: string;
    fill: FillOptions & {look: Look};
    select: {
        kind: 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand' | 'brush' | 'object'; how: Combine; tolerance: number; contiguous: boolean;
        look: Look; feather: number;
    };
    shape: {kind: 'line' | 'rect' | 'ellipse' | 'polygon' | 'curve'; sides: number; fill: boolean; stroke: boolean};
    gradient: {kind: GradientKind; to: 'back' | 'clear'; repeat: 'none' | 'repeat' | 'mirror'; dither: 0 | 2 | 4 | 8};
    pickAll: boolean;
    /** 选中了第几个透视平面。 */
    plane: number;
    /** 仿制图章在透视平面里画时，跟着透视走。 */
    clonePlane: boolean;
    /** 移除时看所有图层，不只看当前这层。 */
    mendAll: boolean;
    symmetry: Symmetry;
    tiled: boolean;
    guide: Guide;
    /** 辅助线那一栏开着：能拖灭点。 */
    guiding: boolean;
    grid: boolean;
    /** 每隔几格画一条粗一点的线，0 是不画；对着图块大小画。 */
    cells: number;
    /** 正在画图层的蒙版，不是图层本身。 */
    onMask: boolean;
    /** 正拖着的参考线；at 是 null 就是拖到标尺上、松手删掉。 */
    pulling: {axis: 'x' | 'y'; index: number | null; at: number | null} | null;
    /** 正吸着的位置，画成一条线。 */
    stuck: {x: number | null; y: number | null} | null;
    /** 除了当前图层还选中了哪几层。 */
    picked: readonly LayerId[];
    view: View;
    modal: Modal | null;
    /** 每次 modal 里的参数变了就加一，界面跟着刷新。 */
    tick: number;
    blocked: {x: number; y: number; text: string; fix?: {label: string; run: () => void}} | null;
    busy: boolean;
}

/** 画布怎么摆：先翻转，再缩放、旋转，最后挪到 (x, y)。 */
export interface View {
    x: number;
    y: number;
    scale: number;
    angle: number;
    flip: boolean;
}

export const viewMatrix = ({x, y, scale, angle, flip}: View): DOMMatrix => {
    const [c, s] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
    return new DOMMatrix([flip ? -c : c, flip ? -s : s, -s, c, x, y]);
};

/** 先预览、最后才落下的操作。撤销和换工具都要先了结它。 */
export interface Modal {
    kind: 'transform' | 'liquify' | 'filter' | 'text' | 'cut' | 'pin' | 'curve';
    apply (): void;
    cancel (): void;
    /** 攒着没画的画出来，到 until 这个时刻为止；没画完返回 true。叠画面之前会来叫。 */
    catchUp? (until: number): boolean;
    /** 里面自己有能撤的一步就撤掉，返回 true；没有就整个取消。 */
    step? (back: boolean): boolean;
}

export interface Target {
    layer: Layer;
    surface: Surface;
    mask: boolean;
}

type Listener = () => void;
const ZERO: Point = {x: 0, y: 0};

let held = false;
/** 按下过几次：同一次按住里的改动算一步。 */
let presses = 0;
if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', () => {
        held = true;
        presses++;
    }, true);
    ['pointerup', 'pointercancel'].forEach(type => window.addEventListener(type, () => {
        held = false;
    }, true));
}
const pointerHeld = (): boolean => held;

/** 历史记录里这一步叫什么：说得出具体动作的在 named 里给，其余看前后差在哪。 */
const TOOL_STEPS: Record<Tool, string> = {
    brush: tm('画笔', '工具'), smudge: tm('涂抹'), eraser: tm('橡皮'), fill: tm('填充'), select: tm('选区'), move: tm('变换'), shape: tm('形状'),
    lassoFill: tm('圈填'), gradient: tm('渐变'), clone: tm('仿制图章'), text: tm('文字'), pick: tm('取色'), liquify: tm('液化'), cutout: tm('抠图'),
    tone: tm('局部处理'), centre: tm('旋转中心'), plane: tm('透视平面'), remove: tm('移除'), hand: tm('抓手'), zoom: tm('缩放')
};
const nameOf = (before: BitmapDoc, after: BitmapDoc, painted: boolean, tool: Tool): string => {
    if (painted) {
        return TOOL_STEPS[tool];
    }
    if (after.layers !== before.layers) {
        const [a, b] = [flatOrder(before.layers).map(l => l.id), flatOrder(after.layers).map(l => l.id)];
        return a.length < b.length ? tm('新建图层') : a.length > b.length ? tm('删除图层') : a.join() === b.join() ? tm('图层设置') : tm('移动图层');
    }
    return after.palette !== before.palette ? tm('调色板') : after.lines !== before.lines ? tm('参考线') : after.planes !== before.planes ? tm('透视平面') :
        after.centre !== before.centre ? tm('旋转中心') : tm('选区');
};

/** 这一步换掉了多少像素块，按字节算。 */
const costOf = (was: BitmapDoc, now: BitmapDoc): number => {
    const old = new Map(was.layers.flatMap(paintLayersIn).map(l => [l.id, l.surface]));
    return now.layers.flatMap(paintLayersIn).reduce((sum, l) => sum + [...l.surface.tiles]
        .filter(([key, tile]) => old.get(l.id)?.tiles.get(key) !== tile).length, 0) * TILE_PIXELS * 4;
};

const sameArt = (a: BitmapDoc, b: BitmapDoc): boolean => a === b || (Object.keys({...a, ...b}) as (keyof BitmapDoc)[])
    .every(key => key === 'selection' || key === 'active' || key === 'origin' || a[key] === b[key]);

const makeCanvas = (width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
};

/** 这一层（或这一组）的画占多大。 */
const extentOf = (layer: Layer): Box | null => paintLayersIn(layer).reduce<Box | null>((sum, l) => unionBox(sum, l.surface.bounds()), null);

export const isPaint = (layer: Layer | null | undefined): layer is PaintLayer => layer?.kind === 'paint';

const paintLayersIn = (layer: Layer): PaintLayer[] => (layer.kind === 'group' ? layer.children.flatMap(paintLayersIn) :
    layer.kind === 'paint' ? [layer] : []);

export class BitmapSession {
    readonly history = new History();
    /** 叠好的画面，画布直接贴它。 */
    canvas: HTMLCanvasElement;
    state: State;
    /** 上一笔停在哪：Shift 点一下从这里连直线。 */
    lastPoint: Point | null = null;
    /** 仿制图章从哪取。 */
    cloneFrom: Point | null = null;
    /** 正在移除的那一笔，算完之前留在画面上。 */
    mending: {points: readonly Point[]; radius: number} | null = null;
    private readonly watchers = new Set<Listener>();
    private readonly painters = new Set<Listener>();
    /** 等着重叠的块 → 块里哪一片。 */
    private readonly stale = new Map<number, Box>();
    /** 作品内容每变一次加一：存盘、缩略图认它，选区和当前图层变了不算。 */
    art = 0;
    /** 正按着画的那一下；画完之前不存盘。 */
    gesture: Gesture | null = null;
    /** 画布在屏幕上占多大，View 量的。 */
    viewport: {width: number; height: number} | null = null;
    /** 尺寸有意义、不能自己变大的：图片文件、GIF 的帧。 */
    fixed = false;
    /** 临时放大着画时，放大之前的文档。落定时收到刚好装下，取消时换回它。 */
    private base: BitmapDoc | null = null;
    /** 放大之后画过的范围。 */
    private drawn: Box | null = null;
    /** canvas 是按哪个原点画的。 */
    private canvasAt: Point = ZERO;
    private sliding: BitmapDoc | null = null;
    /** 正拖着改调色板上的一个颜色，见 recolour。 */
    private tint: {doc: BitmapDoc; at: number; edits: SurfaceEdit[]} | null = null;
    /** 别处的颜色框要从画布上取一个颜色：取到就叫它，取一次就算完。 */
    asking: ((colour: string) => void) | null = null;
    private filled: {step: unknown; x: number; y: number; colour?: string} | null = null;
    /** 舞台框在画布上占多大，没有就是在改单张图片。View 给。 */
    stage: {width: number; height: number} | null = null;
    private naming: string | null = null;
    private spans = '';
    /** 上次识别看的那份像素。 */
    private looked: {art: number; look: Look; active: LayerId; pixels: Uint8ClampedArray} | null = null;
    private pile: {layers: readonly Layer[]; at: number; own: ReadonlySet<Surface>; cache: PileCache} | null = null;
    /** 多人同画时，每一步都留着前后的样子；这是最近那一步之后的。单人时是 null。 */
    private last: BitmapDoc | null = null;

    constructor (doc: BitmapDoc) {
        const hand = (id: string): Hand => {
            const brush = brushById(id) as Brush;
            return {brush, size: brush.size, opacity: 1};
        };
        this.canvas = makeCanvas(doc.width, doc.height);
        this.canvasAt = doc.origin ?? ZERO;
        this.state = {
            doc, tool: 'brush',
            hands: doc.pixel ?
                {brush: hand('pixel.one'), smudge: hand('paint.round'), eraser: hand('pixel.one'), tone: hand('pixel.round')} :
                {brush: hand('line.ink'), smudge: hand('paint.half'), eraser: hand('line.hard'), tone: hand('paint.soft')},
            smoothing: 0.2, clean: true, shade: 0, stamp: null, fabric: null, blend: 'normal', tone: 'dodge',
            colour: doc.palette[doc.pixel ? 0 : -1] ?? '#1b1b1e', back: '#ffffff',
            fill: {tolerance: doc.pixel ? 0 : 24, contiguous: true, gap: 0, grow: doc.pixel ? 0 : 1, smooth: !doc.pixel, look: 'current'},
            select: {kind: 'rect', how: 'new', tolerance: doc.pixel ? 0 : 24, contiguous: true, look: 'current', feather: 0},
            shape: {kind: 'rect', sides: 5, fill: false, stroke: true},
            gradient: {kind: 'linear', to: 'back', repeat: 'none', dither: doc.pixel ? 4 : 0},
            pickAll: true, plane: 0, clonePlane: true, mendAll: false,
            symmetry: {mode: 'none', count: 6, x: doc.width / 2, y: doc.height / 2},
            tiled: false, guide: guideFor(doc.width, doc.height), guiding: false, grid: doc.pixel, cells: 0, onMask: false, picked: [], pulling: null, stuck: null,
            view: {x: 0, y: 0, scale: 1, angle: 0, flip: false},
            modal: null, tick: 0, blocked: null, busy: false
        };
        this.refresh();
    }

    /* 订阅 ---------------------------------------------------------------- */

    onState = (fn: Listener): (() => void) => {
        this.watchers.add(fn);
        return () => {
            this.watchers.delete(fn);
        };
    };

    onPaint = (fn: Listener): (() => void) => {
        this.painters.add(fn);
        return () => {
            this.painters.delete(fn);
        };
    };

    set (patch: Partial<State>): void {
        this.state = {...this.state, ...patch};
        this.watchers.forEach(fn => fn());
        this.repaint();
    }

    repaint (): void {
        this.painters.forEach(fn => fn());
    }

    /* 画面 ---------------------------------------------------------------- */

    /** 这一块变了，下次画的时候重叠；不给就是整张。 */
    refresh (box?: Box | null): void {
        const {doc} = this.state;
        if (this.recanvas()) {
            box = undefined;
        }
        if (box === null) {
            return;
        }
        if (box && this.base) {
            this.drawn = unionBox(this.drawn, clipBox(box, doc.width, doc.height));
        }
        const spans = spansOf(doc.layers);
        if (spans !== this.spans) {
            this.spans = spans;
            box = undefined;
        }
        const reach = box ? reachOfAll(doc.layers) : 0;
        const wide = box ? {
            x: box.x - reach, y: box.y - reach, width: box.width + (reach * 2), height: box.height + (reach * 2)
        } : {x: 0, y: 0, width: doc.width, height: doc.height};
        this.mark(wide);
        this.repaint();
    }

    private mark (box: Box): void {
        const {width, height} = this.state.doc;
        new Surface(width, height).eachTile(box, (key, x0, y0, x1, y1) => {
            this.stale.set(key, unionBox(this.stale.get(key) ?? null, {x: x0, y: y0, width: x1 - x0, height: y1 - y0}) as Box);
        });
    }

    /** 画布换了大小或原点：叠好的画面先搬过去，免得闪一下空白。 */
    private recanvas (): boolean {
        const {width, height, origin = ZERO} = this.state.doc;
        const [dx, dy] = [origin.x - this.canvasAt.x, origin.y - this.canvasAt.y];
        if (this.canvas.width === width && this.canvas.height === height && !dx && !dy) {
            return false;
        }
        const old = this.canvas;
        this.canvas = makeCanvas(width, height);
        this.canvas.getContext('2d')?.drawImage(old, dx, dy);
        this.canvasAt = origin;
        const waiting = [...this.stale.values()];
        this.stale.clear();
        waiting.forEach(box => this.mark({...box, x: box.x + dx, y: box.y + dy}));
        return true;
    }

    /* 画布自动扩大 --------------------------------------------------------- */

    /** 换文档。原点挪过时，视图、对称轴、辅助线这些记着画布坐标的一起挪，屏幕上看不出动过。 */
    private take (doc: BitmapDoc, over: Partial<State> = {}): void {
        const {doc: old, view, symmetry, guide, blocked} = this.state;
        const [a, b] = [old.origin ?? ZERO, doc.origin ?? ZERO];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        let moved: Partial<State> = {};
        if (dx || dy) {
            const shift = <P extends Point>(p: P): P => ({...p, x: p.x + dx, y: p.y + dy});
            const m = viewMatrix(view);
            moved = {
                symmetry: shift(symmetry), guide: {...guide, points: guide.points.map(shift) as unknown as Guide['points']},
                view: {...view, x: view.x - (m.a * dx) - (m.c * dy), y: view.y - (m.b * dx) - (m.d * dy)},
                blocked: blocked && shift(blocked)
            };
            this.lastPoint = this.lastPoint && shift(this.lastPoint);
            this.cloneFrom = this.cloneFrom && shift(this.cloneFrom);
            this.drawn = this.drawn && shift(this.drawn);
        }
        this.set({...moved, doc, ...over});
    }

    /** 画布大小变了、像素没变：只搬画面，不重叠。图层效果会画到边界外面，有效果时才重叠。 */
    private retake (doc: BitmapDoc, over?: Partial<State>): void {
        this.take(doc, over);
        this.recanvas();
        if (reachOfAll(doc.layers)) {
            this.refresh();
        }
        this.repaint();
    }

    get expands (): boolean {
        const {doc, tiled} = this.state;
        return !this.fixed && !tiled && prefs()[doc.pixel ? 'expandPixel' : 'expand'];
    }

    /** 用户眼里的画布，用现在的坐标；临时放大的那一圈不算。 */
    get frame (): Box {
        const {doc} = this.state;
        const {base} = this;
        const [a, b] = [base?.origin ?? ZERO, doc.origin ?? ZERO];
        return base ? {x: b.x - a.x, y: b.y - a.y, width: base.width, height: base.height} :
            {x: 0, y: 0, width: doc.width, height: doc.height};
    }

    /** 正画着时画布看上去多大：跟着画到的地方长。 */
    get shown (): Box {
        return this.base ? snug(this.state.doc, this.frame, this.drawn) : this.frame;
    }

    private planned (need: Box | null): Box | null {
        const {viewport, frame} = this;
        if (!this.expands || !viewport) {
            return null;
        }
        const back = viewMatrix(this.state.view).inverse();
        const seen = [[0, 0], [viewport.width, 0], [0, viewport.height], [viewport.width, viewport.height]].reduce<Box | null>((sum, [x, y]) => {
            const p = back.transformPoint({x, y});
            return unionBox(sum, {x: p.x - frame.x, y: p.y - frame.y, width: 0, height: 0});
        }, null);
        return extentFor(this.base ?? this.state.doc, need && {...need, x: need.x - frame.x, y: need.y - frame.y}, seen);
    }

    /** 再扩也装不下更多了。 */
    isFull (need: Box): boolean {
        const {frame, state: {doc}} = this;
        const to = this.planned(need);
        return !to || (to.x === -frame.x && to.y === -frame.y && to.width === doc.width && to.height === doc.height);
    }

    /** 临时放大到装得下 need 和整个视野。之后要么 commit 收紧，要么 shrink 还原。 */
    makeRoom (need: Box | null = null): void {
        const to = this.planned(need);
        if (!to) {
            return;
        }
        this.shrink();
        const {doc} = this.state;
        if (to.width !== doc.width || to.height !== doc.height) {
            this.base = doc;
            this.drawn = null;
            this.retake(reframe(doc, -to.x, -to.y, to.width, to.height));
        }
    }

    /** 没画成：换回放大之前的文档。 */
    shrink (): void {
        const {base} = this;
        if (base) {
            this.base = null;
            this.retake(base);
        }
    }

    /** 把变了的块叠出来，最多用 budget 毫秒；没做完返回 true，下一帧接着来。 */
    settle (budget = Infinity): boolean {
        const ctx = this.canvas.getContext('2d');
        const from = performance.now();
        const later = this.state.modal?.catchUp?.(from + (budget / 2)) ?? false;
        const {doc} = this.state;
        const {pile} = this;
        const cache = pile?.layers === doc.layers && findLayer([doc.layers[pile.at]], doc.active) ? pile.cache : null;
        if (!cache) {
            this.pile = null;
        }
        const columns = Math.ceil(doc.width / TILE);
        for (const [key, box] of this.stale) {
            this.stale.delete(key);
            const whole = cache && clipBox({x: (key % columns) * TILE, y: Math.floor(key / columns) * TILE, width: TILE, height: TILE}, doc.width, doc.height);
            const pixels = cache && whole ? cache.flatten(key, whole, box) : flattenDoc(doc, box);
            ctx?.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, box.width, box.height), box.x, box.y);
            if (performance.now() - from > budget && this.stale.size) {
                return true;
            }
        }
        return later;
    }

    /** 接下来一阵只有这一层在变，别的层叠好了存着；null 是不存了。 */
    focus (id: LayerId | null): void {
        const {layers} = this.state.doc;
        const at = id === null ? -1 : layers.findIndex(l => l.id === id || (l.kind === 'group' && findLayer(l.children, id)));
        if (this.pile?.layers !== layers || this.pile.at !== at) {
            this.pile = at < 0 || layers.length < 2 ? null : {
                layers, at, own: new Set(paintLayersIn(layers[at]).map(l => l.surface)), cache: new PileCache(layers, at)
            };
        }
    }

    /* 文档 ---------------------------------------------------------------- */

    /** run 里记的步在历史记录里叫 name。 */
    named (name: string, run: () => void): void {
        const outer = this.naming;
        this.naming = outer ?? name;
        try {
            run();
        } finally {
            this.naming = outer;
        }
    }

    /** 能不能现在就把别人的改动换进来：正画着、正变换时要等一等。 */
    get settledDown (): boolean {
        return !this.gesture && !this.state.modal && !this.base && !this.sliding;
    }

    /** 开始、结束多人同画。撤销的记法不一样，之前的记录作废。 */
    share (on: boolean): void {
        if (on !== Boolean(this.last)) {
            this.finish();
            this.last = on ? snapshot(this.state.doc) : null;
            this.history.clear();
            this.set({});
        }
    }

    /** 换成合并好的那份：别人的改动进来了，或者撤销了我的一步。 */
    adopt (doc: BitmapDoc): void {
        const before = this.state.doc;
        this.pile = null;
        this.art++;
        this.take(doc, {blocked: null});
        this.last = this.last && snapshot(doc);
        const moved = this.recanvas();
        const [was, now] = [before, doc].map(d => new Map(flatOrder(d.layers).map(l => [l.id, l])));
        const light = !moved && [...now.keys()].join() === [...was.keys()].join() && [...now].every(([id, l]) => {
            const old = was.get(id) as Layer;
            return Object.keys({...old, ...l}).every(key => key === 'surface' || key === 'children' ||
                (l as unknown as Record<string, unknown>)[key] === (old as unknown as Record<string, unknown>)[key]);
        });
        if (!light) {
            this.refresh();
            return;
        }
        const columns = Math.ceil(doc.width / TILE);
        for (const [id, l] of now) {
            const old = was.get(id);
            if (isPaint(l) && isPaint(old)) {
                for (const key of new Set([...l.surface.tiles.keys(), ...old.surface.tiles.keys()])) {
                    if (l.surface.tiles.get(key) !== old.surface.tiles.get(key)) {
                        this.refresh({x: (key % columns) * TILE, y: Math.floor(key / columns) * TILE, width: TILE, height: TILE});
                    }
                }
            }
        }
    }

    /** 记进历史。返回 false 是什么都没变。 */
    private record (before: BitmapDoc, after: BitmapDoc, patches: readonly (TilePatch | null)[], extra: number, painted: boolean): void {
        const name = this.naming ?? nameOf(before, after, painted, this.state.tool);
        if (!this.last) {
            this.history.push(before, after, patches, extra, name);
            return;
        }
        const now = {...snapshot(after), selection: after.selection};
        this.history.push({...this.last, selection: before.selection}, now, [], costOf(this.last, now), name);
        this.last = now;
    }

    get active (): Layer | null {
        return findLayer(this.state.doc.layers, this.state.doc.active);
    }

    commit (doc: BitmapDoc, patches: readonly (TilePatch | null)[] = []): void {
        const before = this.state.doc;
        const {base} = this;
        if (base) {
            // 还开着变换或文字时来的别的改动：放大着记下来，不能抽走它们正改着的图层。
            const spill = this.state.modal ? null : spillOf(doc, this.frame);
            const reach = reachOfAll(doc.layers);
            // 描边、投影会画到像素外面，一起留出来。
            const box = this.state.modal ? null : snug(doc, this.frame, spill && {
                x: spill.x - reach, y: spill.y - reach, width: spill.width + (reach * 2), height: spill.height + (reach * 2)
            });
            const after = box ? reframe(doc, -box.x, -box.y, box.width, box.height) : doc;
            this.base = null;
            this.pile = null;
            this.record(base, after, [], patches.reduce((sum, patch) => sum + (patch ? patchBytes(patch) : 0), 0), patches.some(Boolean));
            this.art++;
            this.retake(after, {blocked: null});
            if (!box) {
                this.refresh();
            }
            return;
        }
        if (before === doc && !patches.some(Boolean)) {
            return;
        }
        // 改到了别的图层的像素（变换好几层、整张收颜色）：存着的那份就旧了。
        if (patches.some(patch => patch && !this.pile?.own.has(patch.surface))) {
            this.pile = null;
        }
        this.record(before, doc, patches, 0, patches.some(Boolean));
        if (patches.some(Boolean) || !sameArt(before, doc)) {
            this.art++;
        }
        this.take(doc, {blocked: null});
        if (doc.layers !== before.layers || doc.width !== before.width || doc.height !== before.height) {
            this.refresh();
        }
    }

    /** 拖着滑条连着改：边拖边看，松手记成一步。没按着（打字、方向键）就当场记。 */
    slide (doc: BitmapDoc): void {
        if (!pointerHeld()) {
            this.commit(doc);
            return;
        }
        if (!this.sliding) {
            this.sliding = this.state.doc;
            const end = (): void => {
                window.removeEventListener('pointerup', end, true);
                window.removeEventListener('pointercancel', end, true);
                const after = this.state.doc;
                this.state = {...this.state, doc: this.sliding as BitmapDoc};
                this.sliding = null;
                this.commit(after);
            };
            window.addEventListener('pointerup', end, true);
            window.addEventListener('pointercancel', end, true);
        }
        this.set({doc});
        this.refresh();
    }

    private step (back: boolean): void {
        const {modal} = this.state;
        if (modal) {
            const idle = modal instanceof TransformModal && modal.spent(back);
            if (!idle && modal.step?.(back)) {
                return;
            }
            modal.cancel();
            if (idle) {
                // 框没动过，或者已经撤回原样：接着撤的是变换之前的那一步，撤完框还在手上。
                this.step(back);
                if (this.state.tool === 'move') this.beginTransform();
            }
            return;
        }
        this.shrink();
        this.pile = null;
        const step = this.history.peek(back);
        const doc = back ? this.history.undo() : this.history.redo();
        if (!doc || !step) {
            return;
        }
        if (this.last) {
            // 只退我这一步：把它反着合进现在的画面，别人画的留着。
            const [from, to] = back ? [step.after, step.before] : [step.before, step.after];
            this.adopt({...merge(from, this.state.doc, to), selection: to.selection});
            return;
        }
        this.art++;
        this.take(doc, {blocked: null});
        const {changed} = this.history;
        this.refresh(changed === 'all' ? undefined : changed);
    }

    undo (): void {
        this.step(true);
    }

    redo (): void {
        this.step(false);
    }

    /** 历史记录里直接跳到第 depth 步之后。 */
    jump (depth: number): void {
        this.state.modal?.cancel();
        while (this.history.depth > depth && this.history.canUndo) {
            this.undo();
        }
        while (this.history.depth < depth && this.history.canRedo) {
            this.redo();
        }
    }

    /** 了结正在进行的变换、液化、滤镜。换工具、改图层之前都要先叫它。 */
    finish (): void {
        this.state.modal?.apply();
    }

    /** 了结手上的事，画布可能因此换了原点：把这个点换算过去。 */
    settled (at: Point): Point {
        const a = this.state.doc.origin ?? ZERO;
        this.finish();
        const b = this.state.doc.origin ?? ZERO;
        return {x: at.x + b.x - a.x, y: at.y + b.y - a.y};
    }

    close (): void {
        this.set({modal: null, tick: this.state.tick + 1});
    }

    /* 能不能画 ------------------------------------------------------------ */

    explain (at: Point, text: string, fix?: {label: string; run: () => void}): void {
        this.set({blocked: {...at, text, fix: fix && {label: fix.label, run: () => {
            fix.run();
            this.set({blocked: null});
        }}}});
    }

    /** 现在画在哪一层；画不了就在 at 那里说原因，返回 null。 */
    target (at: Point): Target | null {
        const {doc, onMask} = this.state;
        const active = this.active;
        const free = onMask && active?.mask ? {...doc, layers: doc.layers} : doc;
        const found = paintable(free);
        if (onMask && active?.mask && !('why' in found && (found.why === 'locked' || found.why === 'hidden'))) {
            return {layer: active, surface: active.mask, mask: true};
        }
        if ('layer' in found) {
            return {layer: found.layer, surface: found.layer.surface, mask: false};
        }
        const layer = found.at;
        const name = layer?.name ?? '';
        const why: Record<Blocked, () => void> = {
            locked: () => this.explain(at, t('「{name}」已锁定', {name}),
                {label: t('解锁'), run: () => this.patch((layer as Layer).id, {locked: false})}),
            hidden: () => this.explain(at, t('「{name}」已隐藏', {name}),
                {label: t('显示'), run: () => this.patch((layer as Layer).id, {visible: true})}),
            group: () => this.explain(at, t('当前选中的是图层组'), {label: t('新建图层'), run: () => this.addLayer()}),
            adjust: () => this.explain(at, t('调整图层没有像素'), {label: t('新建图层'), run: () => this.addLayer()}),
            none: () => this.explain(at, t('没有选中图层'), {label: t('新建图层'), run: () => this.addLayer()})
        };
        why[found.why]();
        return null;
    }

    /** 收尾：锁定调色板时把刚画的收到板上，文字图层画过就变成普通图层。 */
    settleEdit (edit: SurfaceEdit, box: Box | null, target: Target): TilePatch | null {
        const {doc} = this.state;
        const area = box && clipBox(box, doc.width, doc.height);
        if (area && doc.indexed && !target.mask) {
            const pixels = edit.surface.read(area);
            toPalette(pixels, area.width, doc.palette, 'none', undefined, doc.pixel);
            edit.write(area, pixels);
            this.refresh(area);
        }
        const patch = edit.commit();
        if (patch) {
            const text = !target.mask && isPaint(target.layer) && target.layer.text;
            this.commit(text ? patchLayer(doc, target.layer.id, {text: undefined}) : doc, [patch]);
        }
        return patch;
    }

    /* 工具 ---------------------------------------------------------------- */

    setTool (tool: Tool): void {
        if (tool === this.state.tool && !this.state.modal) {
            if (tool === 'move') {
                this.beginTransform();
            }
            return;
        }
        if (tool === 'cutout' && this.state.modal instanceof CutModal) {
            return;
        }
        this.finish();
        const before = this.state.tool;
        if (this.asking) {
            this.asking = null;
            endAsk();
        }
        this.set({tool, blocked: null});
        if (tool === 'move') {
            this.beginTransform();
        } else if (tool === 'liquify') {
            this.beginLiquify();
        } else if (tool === 'cutout') {
            this.beginCut(before);
        }
    }

    setHand (patch: Partial<Hand>, tool = inkToolOf(this.state.tool) ?? 'brush'): void {
        const {hands} = this.state;
        this.set({hands: {...hands, [tool]: {...hands[tool], ...patch}}});
    }

    pickBrush (brush: Brush): void {
        noteBrush(brush.id);
        const tool = inkToolOf(this.state.tool) ?? 'brush';
        if (!inkToolOf(this.state.tool)) {
            this.setTool('brush');
        }
        this.set({stamp: null});
        this.setHand({brush, size: brush.size}, tool);
    }

    swapColours (): void {
        this.set({colour: this.state.back, back: this.state.colour});
    }

    /* 选区 ---------------------------------------------------------------- */

    select (selection: Selection | null): void {
        if (selection !== (this.state.doc.selection ?? null)) {
            this.commit({...this.state.doc, selection});
        }
    }

    selectMask (mask: Uint8Array, how = this.state.select.how): void {
        const {doc, select} = this.state;
        const picked = select.feather > 0 && !doc.pixel ?
            feather({mask, box: {x: 0, y: 0, width: doc.width, height: doc.height}}, doc.width, select.feather)?.mask : mask;
        this.select(picked ? combine(doc.selection ?? null, picked, how, doc.width) : null);
    }

    selectAll (): void {
        this.finish();
        const {width, height} = this.state.doc;
        this.select(invert(null, width, height));
    }

    invertSelection (): void {
        this.finish();
        const {doc} = this.state;
        this.select(invert(doc.selection ?? null, doc.width, doc.height));
    }

    growSelection (by: number): void {
        const {doc} = this.state;
        if (doc.selection) {
            this.select(grow(doc.selection, doc.width, by, !doc.pixel));
        }
    }

    featherSelection (radius: number): void {
        const {doc} = this.state;
        if (doc.selection) {
            this.select(feather(doc.selection, doc.width, radius));
        }
    }

    /** 只变换选区的框，不动像素。 */
    transformSelection (): void {
        this.finish();
        const modal = TransformModal.outline(this);
        if (modal) {
            this.set({modal, tick: this.state.tick + 1});
        }
    }

    selectLayer (id: LayerId, how: Combine = 'new'): void {
        this.finish();
        const {doc} = this.state;
        const layer = findLayer(doc.layers, id);
        if (!layer) {
            return;
        }
        const pixels = flattenDoc({...doc, layers: [{...layer, visible: true, clip: false, opacity: 1} as Layer]});
        const mask = new Uint8Array(doc.width * doc.height).map((_, i) => pixels[(i * 4) + 3]);
        this.select(combine(doc.selection ?? null, mask, how, doc.width));
    }

    /* 填充 ---------------------------------------------------------------- */

    lookAt (look: Look): Uint8ClampedArray {
        const {doc} = this.state;
        const all = {x: 0, y: 0, width: doc.width, height: doc.height};
        const active = this.active;
        const reference = look === 'reference' ? findReference(doc.layers) : null;
        const layer = reference ?? (look === 'current' && isPaint(active) ? active : null);
        return layer ? layer.surface.read(all) : flattenDoc(doc);
    }

    async pickArea (at: Point, options: FillOptions, look: Look): Promise<Uint8Array | null> {
        const {width, height} = this.state.doc;
        this.set({busy: true});
        const {tolerance, contiguous, gap, grow: by, smooth} = options;
        const mask = await heavy({
            type: 'area', pixels: this.lookAt(look), width, height, x: at.x, y: at.y,
            options: {tolerance, contiguous, gap, grow: by, smooth}
        });
        this.set({busy: false});
        return mask;
    }

    async fillAt (at: Point, erase = false, colour?: string): Promise<void> {
        at = this.settled(at);
        const target = this.target(at);
        if (!target || this.state.busy) {
            return;
        }
        const {doc, fill} = this.state;
        const mask = await this.pickArea(at, fill, fill.look);
        // 等的工夫里换过文档就不填了，免得填到别的图层上。
        if (mask && this.state.doc === doc) {
            this.fillMask(mask, target, erase, colour);
            this.filled = {step: this.history.last, x: at.x, y: at.y, colour};
        }
    }

    /** 改油漆桶的参数。刚填完、还没做别的，就按新参数重填。 */
    setFill (patch: Partial<State['fill']>): void {
        this.set({fill: {...this.state.fill, ...patch}});
        const {filled} = this;
        if (filled && filled.step === this.history.last && !this.state.busy) {
            this.undo();
            void this.fillAt(filled, false, filled.colour);
        }
    }

    /** 图案当颜色用时，从哪张图里取。画蒙版时只看遮多少，不用图案。 */
    fabricOf (target: Target): InkStyle['source'] {
        const {fabric} = this.state;
        return fabric && !target.mask ? {...enlarged(fabric.piece, fabric.scale), dx: 0, dy: 0, wrap: true} : undefined;
    }

    fillMask (mask: Uint8Array, target: Target, erase = false, colour = this.state.colour): void {
        const {doc} = this.state;
        const edit = new SurfaceEdit(target.surface);
        const ink = new Ink(target.surface);
        inkMask(ink, mask);
        const box = settleInk(edit, ink, {
            mode: erase ? 'erase' : 'paint', colour: parseHex(colour), opacity: this.state.hands.brush.opacity,
            keepAlpha: !target.mask && isPaint(target.layer) && target.layer.keepAlpha, selection: doc.selection?.mask ?? null,
            ...(erase ? {} : {source: this.fabricOf(target), blend: target.mask ? undefined : this.state.blend})
        });
        this.refresh(box);
        this.named(erase ? tm('清除') : tm('填充'), () => this.settleEdit(edit, box, target));
    }

    /** 用前景色填满选区，没有选区就填满整层。 */
    fillSelection (erase = false): void {
        this.finish();
        const {width, height} = this.state.doc;
        const target = this.target({x: width / 2, y: height / 2});
        if (target) {
            this.fillMask(new Uint8Array(width * height).fill(255), target, erase);
        }
    }

    /* 图层 ---------------------------------------------------------------- */

    patch (id: LayerId, patch: Parameters<typeof patchLayer>[2]): void {
        this.commit(patchLayer(this.state.doc, id, patch));
    }

    slideLayer (id: LayerId, patch: Parameters<typeof patchLayer>[2]): void {
        this.slide(patchLayer(this.state.doc, id, patch));
    }

    /* 视图 ---------------------------------------------------------------- */

    /** 以屏幕上的一点为中心缩放。 */
    zoomAt (at: Point, scale: number): void {
        const {view, doc} = this.state;
        const next = Math.min(doc.pixel ? 80 : 32, Math.max(0.02, scale));
        const k = next / view.scale;
        this.set({view: {...view, scale: next, x: at.x - ((at.x - view.x) * k), y: at.y - ((at.y - view.y) * k)}});
    }

    /**
     * 整张画布放进这么大的地方，摆正。
     *
     * fill 为 false 时不放大到 100% 以上：放大看的是拉大的像素，一打开就是糊的。太小的图放到 480，不然没法画。
     */
    fitView (width: number, height: number, fill = true): void {
        const {doc, view} = this.state;
        const {frame} = this;
        let scale = Math.min(Math.max(40, width - 56) / frame.width, Math.max(40, height - 56) / frame.height);
        scale = doc.pixel && scale > 1 ? Math.floor(scale) : Math.min(scale, doc.pixel ? 80 : 8);
        if (!fill && !doc.pixel) {
            // 放大只放整数倍，像素大小才一致。
            scale = Math.min(scale, Math.max(1, Math.floor(480 / Math.max(frame.width, frame.height))));
        }
        this.set({view: {
            scale, angle: 0, flip: view.flip, y: Math.round((height - (frame.height * scale)) / 2) - (frame.y * scale),
            x: Math.round((width + ((view.flip ? 1 : -1) * frame.width * scale)) / 2) + ((view.flip ? 1 : -1) * frame.x * scale)
        }});
    }

    /** 适应窗口；已经是了就回到 100%。 */
    toggleFit (width: number, height: number): void {
        const before = this.state.view;
        this.fitView(width, height);
        const {view} = this.state;
        if (!before.angle && Math.abs(before.scale - view.scale) < 1e-6 && Math.abs(before.x - view.x) < 1 && Math.abs(before.y - view.y) < 1) {
            this.zoomAt({x: width / 2, y: height / 2}, 1);
        }
    }

    /** 缩放到这么大，正中不动。 */
    zoomTo (scale: number): void {
        if (this.viewport) {
            this.zoomAt({x: this.viewport.width / 2, y: this.viewport.height / 2}, scale);
        }
    }

    /** 转到这个角度，正中不动。 */
    turnTo (angle: number): void {
        if (this.viewport) {
            this.turnView(this.viewport.width, this.viewport.height, angle - this.state.view.angle);
        }
    }

    turnView (width: number, height: number, by: number): void {
        const {view} = this.state;
        const [c, s] = [Math.cos(by), Math.sin(by)];
        const [dx, dy] = [view.x - (width / 2), view.y - (height / 2)];
        this.set({view: {...view, angle: view.angle + by, x: (width / 2) + (dx * c) - (dy * s), y: (height / 2) + (dx * s) + (dy * c)}});
    }

    /** 左右镜像着看，不改像素：检查画歪没有。 */
    mirrorView (width: number): void {
        const {view} = this.state;
        this.set({view: {...view, flip: !view.flip, angle: -view.angle, x: width - view.x}});
    }

    /** how：only 只选它，more 加选或取消，range 从当前图层一直选到它。 */
    activate (id: LayerId, onMask = false, how: 'only' | 'more' | 'range' = 'only'): void {
        const {doc: {active: now, layers}, onMask: was, picked} = this.state;
        let [active, others]: [LayerId, readonly LayerId[]] = [id, []];
        if (how === 'more') {
            const rest = picked.filter(p => p !== id && findLayer(layers, p));
            if (id === now) {
                [active, others] = rest.length ? [rest[0], rest.slice(1)] : [now, []];
            } else {
                [active, others] = picked.includes(id) ? [now, rest] : [id, [...rest, now]];
            }
        } else if (how === 'range') {
            const order = flatOrder(layers).map(l => l.id);
            const [a, b] = [order.indexOf(now), order.indexOf(id)].sort((x, y) => x - y);
            [active, others] = [now, order.slice(a, b + 1).filter(p => p !== now)];
        }
        if (active === now && onMask === was && others.join() === picked.join()) {
            return;
        }
        this.finish();
        const {tool} = this.state;
        this.set({doc: {...this.state.doc, active}, onMask, picked: others, blocked: null});
        if (tool === 'move') {
            this.beginTransform();
        }
    }

    /** 选中的图层，从上到下；选中的组里面的不另算。 */
    get chosen (): Layer[] {
        const {doc, picked} = this.state;
        const want = new Set([doc.active, ...picked]);
        const out: Layer[] = [];
        const walk = (layers: readonly Layer[]): void => layers.forEach(layer => {
            if (want.has(layer.id)) {
                out.push(layer);
            } else if (layer.kind === 'group') {
                walk(layer.children);
            }
        });
        walk(doc.layers);
        return out;
    }

    /** 在 id 上做的事作用到哪几层：它在选中的里面就是全部选中的。 */
    reachOf (id: LayerId): Layer[] {
        const {doc, picked} = this.state;
        const layer = findLayer(doc.layers, id);
        return picked.length && (id === doc.active || picked.includes(id)) ? this.chosen : layer ? [layer] : [];
    }

    /** 不透明度、混合、锁定、显隐：选中的一起改。slide 是在拖滑条。 */
    patchAll (id: LayerId, patch: Parameters<typeof patchLayer>[2], slide = false): void {
        const doc = this.reachOf(id).reduce((sum, layer) => patchLayer(sum, layer.id, patch), this.state.doc);
        if (slide) {
            this.slide(doc);
        } else {
            this.commit(doc);
        }
    }

    /** 靠边、居中、等距。选了好几层按它们一起的范围对，一层按画布对；有选区就按选区。 */
    align (how: 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom' | 'across' | 'down'): void {
        this.finish();
        const {doc: {selection}, tool} = this.state;
        const units = this.chosen.flatMap(layer => {
            const box = layer.locked ? null : extentOf(layer);
            return box ? [{id: layer.id, box}] : [];
        });
        const all = units.reduce<Box | null>((sum, unit) => unionBox(sum, unit.box), null);
        if (all) {
            const to = selection?.box ?? (units.length > 1 ? all : this.frame);
            const sideways = how === 'across' || how === 'left' || how === 'centre' || how === 'right';
            const [at, size] = sideways ? ['x', 'width'] as const : ['y', 'height'] as const;
            const by = new Map<LayerId, number>();
            if (how === 'across' || how === 'down') {
                const order = [...units].sort((a, b) => a.box[at] + (a.box[size] / 2) - b.box[at] - (b.box[size] / 2));
                const [first, last] = [order[0].box, order[order.length - 1].box];
                const gap = (last[at] - first[at] - order.slice(0, -1).reduce((sum, unit) => sum + unit.box[size], 0)) / Math.max(1, order.length - 1);
                order.reduce((edge, unit) => {
                    by.set(unit.id, Math.round(edge) - unit.box[at]);
                    return edge + unit.box[size] + gap;
                }, first[at]);
            } else {
                const k = {left: 0, top: 0, centre: 0.5, middle: 0.5, right: 1, bottom: 1}[how];
                units.forEach(({id, box}) => by.set(id, Math.round(to[at] + ((to[size] - box[size]) * k)) - box[at]));
            }
            this.shiftBy(new Map([...by].map(([id, n]) => [id, sideways ? {x: n, y: 0} : {x: 0, y: n}])), units);
        }
        if (tool === 'move') {
            this.beginTransform();
        }
    }

    private shiftBy (by: ReadonlyMap<LayerId, Point>, units: readonly {id: LayerId; box: Box}[]): void {
        if ([...by.values()].every(({x, y}) => !x && !y)) {
            return;
        }
        this.makeRoom(units.reduce<Box | null>((sum, {id, box}) => {
            const {x, y} = by.get(id) as Point;
            return unionBox(sum, {...box, x: box.x + x, y: box.y + y});
        }, null));
        const {doc} = this.state;
        const layers = [...by].reduce<readonly Layer[]>((sum, [id, {x, y}]) =>
            replaceLayer(sum, id, layer => shiftLayers([layer], x, y, doc.width, doc.height)), doc.layers);
        this.named(tm('对齐'), () => this.commit({...doc, layers}));
    }

    /** 拖动时能吸住的位置：参考线，画布和舞台的边、中线，别的图层的边、中线。skip 是正拖着的那些。 */
    snaps (skip: ReadonlySet<Surface> | null = null): {x: number[]; y: number[]} {
        const {doc} = this.state;
        const [x, y] = [[...doc.lines?.x ?? []], [...doc.lines?.y ?? []]];
        const add = (box: Box): void => {
            x.push(box.x, box.x + (box.width / 2), box.x + box.width);
            y.push(box.y, box.y + (box.height / 2), box.y + box.height);
        };
        add(this.frame);
        // 看不见的框不吸，不然会莫名其妙地顿一下。
        if (this.stage && prefs().stageFrame) {
            const {width, height} = this.stage;
            add({x: doc.centre.x - (width / 2), y: doc.centre.y - (height / 2), width, height});
        }
        if (skip) {
            const walk = (layers: readonly Layer[]): void => layers.filter(l => l.visible).forEach(layer => {
                if (layer.kind === 'group') {
                    walk(layer.children);
                }
                const box = isPaint(layer) && !skip.has(layer.surface) ? layer.surface.bounds() : null;
                if (box) {
                    add(box);
                }
            });
            walk(doc.layers);
        }
        return {x, y};
    }

    /** 一个坐标吸到最近的位置上；reach 之内没有就是原样。free 是按着 Alt 不吸。 */
    snap = (axis: 'x' | 'y', value: number, reach: number, free = false): number => {
        if (free || !prefs().snap) {
            return value;
        }
        const {doc, pulling} = this.state;
        const own = pulling && pulling.index !== null ? doc.lines?.[axis][pulling.index] : null;
        return this.snaps()[axis].filter(n => n !== own).reduce((best, n) =>
            (Math.abs(n - value) <= Math.min(reach, best === value ? reach : Math.abs(best - value)) ? n : best), value);
    };

    /** 改参考线。变换开着时先了结，坐标按那时的原点换算。 */
    setLines (change: (lines: {x: readonly number[]; y: readonly number[]}, by: Point) => {x: readonly number[]; y: readonly number[]}): void {
        const by = this.settled(ZERO);
        const {doc, tool} = this.state;
        const lines = change(doc.lines ?? {x: [], y: []}, by);
        this.commit({...doc, lines: lines.x.length || lines.y.length ? lines : undefined});
        if (tool === 'move') {
            this.beginTransform();
        }
    }

    private layerName (base: string): string {
        const names = new Set<string>();
        const walk = (layers: readonly Layer[]): void => layers.forEach(layer => {
            names.add(layer.name);
            if (layer.kind === 'group') walk(layer.children);
        });
        walk(this.state.doc.layers);
        for (let n = 1; ; n++) {
            if (!names.has(`${base} ${n}`)) {
                return `${base} ${n}`;
            }
        }
    }

    /** 放在当前图层上面，并选中它。 */
    insert (layer: Layer): void {
        this.finish();
        const {doc} = this.state;
        const at = findLayer(doc.layers, doc.active);
        const layers = at ? replaceLayer(doc.layers, at.id, old => [layer, old]) : [layer, ...doc.layers];
        this.set({onMask: false, picked: []});
        this.commit({...doc, layers, active: layer.id});
    }

    addLayer (): void {
        this.finish();
        const {width, height} = this.state.doc;
        this.insert(paintLayer(this.layerName(t('图层', {_: '位图'})), new Surface(width, height)));
    }

    addAdjust (adjust: Adjust, name: string): void {
        this.insert({
            id: newLayerId(), kind: 'adjust', name, adjust, visible: true, locked: false, opacity: 1, blend: 'normal', clip: false
        });
    }

    duplicate (id: LayerId): void {
        this.finish();
        const {doc} = this.state;
        const copy = (layer: Layer, top: boolean): Layer => {
            const same = (surface: Surface): Surface => {
                // 块是写时复制的，两层先共用同一批块。
                const next = new Surface(surface.width, surface.height);
                surface.tiles.forEach((tile, key) => next.tiles.set(key, tile));
                return next;
            };
            const base = {id: newLayerId(), name: top ? t('{name} 副本', {name: layer.name}) : layer.name,
                ...(layer.mask ? {mask: same(layer.mask)} : {})};
            return layer.kind === 'group' ? {...layer, ...base, children: layer.children.map(c => copy(c, false))} :
                layer.kind === 'paint' ? {...layer, ...base, surface: same(layer.surface), reference: false} : {...layer, ...base};
        };
        let {layers} = doc;
        const made = this.reachOf(id).map(source => {
            const next = copy(source, true);
            layers = replaceLayer(layers, source.id, old => [next, old]);
            return next.id;
        });
        if (made.length) {
            this.set({picked: made.slice(1)});
            this.named(tm('复制图层'), () => this.commit({...doc, layers, active: made[0]}));
        }
    }

    remove (id: LayerId): void {
        this.finish();
        const {doc} = this.state;
        const order = flatOrder(doc.layers);
        const at = order.findIndex(layer => layer.id === id);
        let layers = this.reachOf(id).reduce((sum, layer) => replaceLayer(sum, layer.id, () => []), doc.layers);
        if (!layers.length) {
            layers = [paintLayer(this.layerName(t('图层', {_: '位图'})), new Surface(doc.width, doc.height))];
        }
        const left = flatOrder(layers);
        this.set({onMask: false, picked: []});
        this.commit({...doc, layers, active: findLayer(layers, doc.active) ? doc.active : left[Math.min(at, left.length - 1)].id});
    }

    /** 拖动排序：放到 to 的上面、下面或者组里面。 */
    move (id: LayerId, to: LayerId, where: 'above' | 'below' | 'inside'): void {
        const inside = (layer: Layer): boolean => layer.id === to || (layer.kind === 'group' && Boolean(findLayer(layer.children, to)));
        if (!this.reachOf(id).length || this.reachOf(id).some(inside)) {
            return;
        }
        this.finish();
        const {doc} = this.state;
        const moving = this.reachOf(id);
        const without = moving.reduce((sum, layer) => replaceLayer(sum, layer.id, () => []), doc.layers);
        this.commit({...doc, layers: replaceLayer(without, to, at => (
            where === 'inside' && at.kind === 'group' ? [{...at, children: [...moving, ...at.children]}] :
                where === 'below' ? [at, ...moving] : [...moving, at]
        ))});
    }

    group (id: LayerId): void {
        this.finish();
        const {doc} = this.state;
        const group = newLayerId();
        const name = this.layerName(t('组', {_: '图层'}));
        const [top, ...rest] = this.reachOf(id);
        if (!top) {
            return;
        }
        // 放在最上面那一层原来的位置。
        const layers = replaceLayer(rest.reduce((sum, layer) => replaceLayer(sum, layer.id, () => []), doc.layers), top.id, layer => [{
            id: group, kind: 'group', name, visible: true, locked: false, opacity: 1, blend: 'normal',
            clip: layer.clip, children: [{...layer, clip: false}, ...rest] as Layer[]
        } as GroupLayer]);
        this.set({picked: []});
        this.named(tm('编组'), () => this.commit({...doc, active: group, layers}));
    }

    ungroup (id: LayerId): void {
        this.finish();
        const {doc} = this.state;
        const layer = findLayer(doc.layers, id);
        if (layer?.kind === 'group' && layer.children.length) {
            this.commit({...doc, active: layer.children[0].id, layers: replaceLayer(doc.layers, id, () => layer.children)});
        }
    }

    /** 几层合成一层；看到的样子不变。 */
    private flattenTo (layers: readonly Layer[], name: string): PaintLayer {
        const {doc} = this.state;
        return paintLayer(name, Surface.from(flattenDoc({...doc, layers}), doc.width, doc.height));
    }

    /** 合并到下一层；选中的是组就把整组合成一层。 */
    mergeDown (id: LayerId): void {
        this.finish();
        const {doc} = this.state;
        const [top, ...rest] = this.reachOf(id);
        if (rest.length) {
            const flat = this.flattenTo([top, ...rest], top.name);
            this.set({picked: [], onMask: false});
            this.named(tm('合并图层'), () => this.commit({...doc, active: flat.id, layers: rest.reduce((sum, layer) =>
                replaceLayer(sum, layer.id, () => []), replaceLayer(doc.layers, top.id, () => [flat]))}));
            return;
        }
        const layer = findLayer(doc.layers, id);
        if (layer?.kind === 'group') {
            const flat = {...this.flattenTo(layer.children, layer.name), id, opacity: layer.opacity, blend: layer.blend, clip: layer.clip,
                mask: layer.mask, maskOff: layer.maskOff, effects: layer.effects};
            this.named(tm('合并图层'), () => this.commit({...doc, layers: replaceLayer(doc.layers, id, () => [flat])}));
            return;
        }
        const siblings = siblingsOf(doc.layers, id);
        const at = siblings.findIndex(l => l.id === id);
        const below = siblings[at + 1];
        if (!layer || !isPaint(below)) {
            return;
        }
        // 下面那层自己的混合和剪贴留着，合并的是「上面叠到它身上」的结果。
        const bottom = {...below, blend: 'normal' as const, opacity: 1, clip: false, visible: true, effects: undefined};
        const flat = this.flattenTo([layer, bottom], below.name);
        const merged = {...below, surface: flat.surface, mask: undefined, text: undefined};
        const layers = replaceLayer(replaceLayer(doc.layers, id, () => []), below.id, () => [merged]);
        this.named(tm('合并图层'), () => this.commit({...doc, layers, active: below.id}));
    }

    /** 看得见的全部合成一层，放在最上面，原来的都留着。 */
    stampVisible (): void {
        this.finish();
        const {doc} = this.state;
        const flat = this.flattenTo(doc.layers, this.layerName(t('盖印')));
        this.commit({...doc, layers: [flat, ...doc.layers], active: flat.id});
    }

    addMask (id: LayerId): void {
        this.finish();
        const {doc} = this.state;
        const mask = new Surface(doc.width, doc.height);
        if (doc.selection) {
            // 有选区时露出选中的部分。
            const hide = new Uint8ClampedArray(doc.width * doc.height * 4);
            doc.selection.mask.forEach((v, i) => {
                hide[(i * 4) + 3] = 255 - v;
            });
            Surface.from(hide, doc.width, doc.height).tiles.forEach((tile, key) => mask.tiles.set(key, tile));
        }
        this.commit(patchLayer({...doc, active: id}, id, {mask, maskOff: false}));
        this.set({onMask: true});
    }

    removeMask (id: LayerId, bake: boolean): void {
        this.finish();
        const {doc} = this.state;
        const layer = findLayer(doc.layers, id);
        this.set({onMask: false});
        if (bake && isPaint(layer) && layer.mask) {
            const flat = this.flattenTo([{...layer, visible: true, opacity: 1, clip: false, blend: 'normal', effects: undefined}], layer.name);
            this.commit(patchLayer(doc, id, {mask: undefined, maskOff: false, surface: flat.surface, text: undefined}));
        } else {
            this.commit(patchLayer(doc, id, {mask: undefined, maskOff: false}));
        }
    }

    /** 清掉选区里的，没有选区清整层。 */
    clear (): void {
        this.fillSelection(true);
    }

    /** Delete：有选区清选中的内容；没有就删掉选中的图层，正在画蒙版时删蒙版。 */
    erase (): void {
        const {doc, onMask} = this.state;
        const {active} = this;
        if (doc.selection) {
            this.clear();
        } else if (active && onMask && active.mask) {
            this.removeMask(active.id, false);
        } else if (active && this.chosen.some(layer => layer.locked)) {
            this.explain({x: doc.width / 2, y: doc.height / 2}, t('「{name}」已锁定', {name: active.name}),
                {label: t('解锁'), run: () => this.patchAll(active.id, {locked: false})});
        } else if (active) {
            this.remove(active.id);
        }
    }

    setReference (id: LayerId): void {
        const {doc} = this.state;
        const walk = (layers: readonly Layer[]): Layer[] => layers.map(layer => (layer.kind === 'group' ?
            {...layer, children: walk(layer.children)} : layer.kind === 'paint' ?
                {...layer, reference: layer.id === id && !layer.reference} : layer));
        this.commit({...doc, layers: walk(doc.layers)});
    }

    /* 剪贴板 -------------------------------------------------------------- */

    copy (): Piece | null {
        return this.copied()?.piece ?? null;
    }

    /** 复制出来的像素，和它原来占的地方。 */
    copied (): {piece: Piece; box: Box} | null {
        const active = this.active;
        if (!active) {
            return null;
        }
        const {doc} = this.state;
        const {chosen} = this;
        const surface = isPaint(active) && chosen.length < 2 ? active.surface : this.flattenTo(chosen, '').surface;
        const spare = new Surface(doc.width, doc.height);
        surface.tiles.forEach((tile, key) => spare.tiles.set(key, tile));
        return lift(new SurfaceEdit(spare), doc.selection ?? null);
    }

    /** 贴成一个新图层，并进入变换，方便马上摆位置。 */
    paste (piece: Piece, at: Point | null = null): void {
        this.finish();
        if (this.state.tool === 'plane' && this.plane) {
            this.pin(piece);
            return;
        }
        this.place(piece, at);
    }

    private place (piece: Piece, at: Point | null = null): void {
        const {width, height} = this.state.doc;
        const box = {
            x: at?.x ?? Math.round((width - piece.width) / 2), y: at?.y ?? Math.round((height - piece.height) / 2),
            width: piece.width, height: piece.height
        };
        const surface = new Surface(width, height);
        const edit = new SurfaceEdit(surface);
        const scale = Math.min(1, width / piece.width, height / piece.height);
        const fit = scale === 1 ? boxQuad(box) : boxQuad({
            x: (width - (piece.width * scale)) / 2, y: (height - (piece.height * scale)) / 2,
            width: piece.width * scale, height: piece.height * scale
        });
        const placed = warp(piece, fit, this.sampling, width, height);
        if (placed) {
            edit.write(placed.box, placed.data);
            edit.commit();
            this.set({doc: {...this.state.doc, selection: null}});
            this.named(tm('粘贴'), () => this.insert(paintLayer(this.layerName(t('粘贴')), surface)));
            this.setTool('move');
        }
    }

    /** 别的文件里的整张画放进来：图层都在，收进一个组里，太大就缩到放得下。 */
    insertDoc (from: BitmapDoc, name: string): void {
        this.finish();
        const {doc} = this.state;
        const k = Math.min(1, doc.width / from.width, doc.height / from.height);
        const [dx, dy] = [Math.round((doc.width - (from.width * k)) / 2), Math.round((doc.height - (from.height * k)) / 2)];
        const quad = boxQuad({x: dx, y: dy, width: from.width * k, height: from.height * k});
        const change = (surface: Surface): Surface => resized(surface, quad, doc.width, doc.height, k === 1 ? 'nearest' : this.sampling);
        const walk = (layers: readonly Layer[]): Layer[] => layers.map(layer => {
            const base = {id: newLayerId(), ...(layer.mask ? {mask: change(layer.mask)} : {})};
            return layer.kind === 'group' ? {...layer, ...base, children: walk(layer.children)} :
                layer.kind === 'paint' ? {...layer, ...base, surface: change(layer.surface), text: undefined, reference: false} : {...layer, ...base};
        });
        const layers = walk(from.layers);
        const [first] = layers;
        this.named(tm('导入'), () => this.insert(layers.length === 1 ? {...first, name} as Layer : {
            id: newLayerId(), kind: 'group', name, visible: true, locked: false, opacity: 1, blend: 'normal', clip: false, children: layers
        }));
    }

    get sampling (): Sampling {
        return this.state.doc.pixel ? 'pixel' : 'sharp';
    }

    /* 先预览再落下的 ------------------------------------------------------ */

    beginTransform (): void {
        const active = this.active;
        const {width, height} = this.state.doc;
        const middle = {x: width / 2, y: height / 2};
        if (!active || (active.kind !== 'group' && this.chosen.length < 2 && !this.target(middle))) {
            return;
        }
        // 先腾出地方，拖到画布外面也看得见。图层对象跟着换了，要重新取。
        this.makeRoom();
        const modal = TransformModal.begin(this, this.chosen);
        if (modal) {
            this.set({modal, tick: this.state.tick + 1});
        } else {
            this.shrink();
        }
    }

    beginLiquify (): void {
        const {width, height} = this.state.doc;
        const target = this.target({x: width / 2, y: height / 2});
        if (target) {
            this.set({modal: new LiquifyModal(this, target), tick: this.state.tick + 1});
        }
    }

    /** 抠图：先自动认一遍主体，再涂几笔修。before 是抠完换回的工具。 */
    beginCut (before: Tool = 'select'): void {
        this.set({onMask: false});
        const {width, height} = this.state.doc;
        const target = this.target({x: width / 2, y: height / 2});
        if (target) {
            const modal = new CutModal(this, target, before === 'move' || before === 'liquify' || before === 'cutout' ? 'select' : before);
            this.set({modal, tick: this.state.tick + 1});
            void modal.run();
        }
    }

    /** 智能识别现在能不能用；还没下载就在 at 那里说一声，给个下载的按钮。 */
    smartReady (at: Point): boolean {
        const {status, progress} = smartState();
        if (status === 'loading') {
            this.explain(at, t('正在下载识别模型 {n}%', {n: Math.floor(progress * 100)}));
        } else if (status !== 'ready') {
            this.explain(at, t('第一次使用要下载识别模型，约 {n} MB', {n: Math.round(DOWNLOAD / 1e6)}), {label: t('下载'), run: () => void downloadSmart()});
        }
        return status === 'ready';
    }

    /** 选主体；给了 at 是点中的那个物体，给了 box 是框里的那个。结果按选区的加减方式并进去。 */
    async selectSmart (what: {box?: Box; at?: Point} = {}): Promise<void> {
        this.finish();
        const {doc, busy, select} = this.state;
        const {width, height} = doc;
        if (busy || !this.smartReady(what.at ?? {x: width / 2, y: height / 2})) {
            return;
        }
        this.set({busy: true});
        // 画面没变就用同一份像素：物体识别不用重新编码。
        if (this.looked?.art !== this.art || this.looked.look !== select.look || this.looked.active !== doc.active) {
            this.looked = {art: this.art, look: select.look, active: doc.active, pixels: this.lookAt(select.look)};
        }
        const {pixels} = this.looked;
        try {
            const mask = await (what.at ? smartObject({pixels, width, height}, [{...what.at, keep: true}]) :
                what.box ? smartBox({pixels, width, height}, what.box) : smartSubject({pixels, width, height}));
            if (this.state.doc === doc) {
                // 透明的地方没有东西可选。
                const found = mask.map((v, i) => (doc.pixel ? (v >= 128 && pixels[(i * 4) + 3] ? 255 : 0) : Math.round(v * pixels[(i * 4) + 3] / 255)));
                if (found.some(v => v >= 128)) {
                    this.selectMask(found);
                } else {
                    this.explain(what.at ?? {x: width / 2, y: height / 2}, t('没有认出主体'));
                }
            }
        } catch (error) {
            this.explain(what.at ?? {x: width / 2, y: height / 2}, t('识别失败：{why}', {why: (error as Error).message}));
        } finally {
            this.set({busy: false});
        }
    }

    /** 选区的边对着画面重新找准，毛发一类的半透明边也算上。 */
    async refineSelection (): Promise<void> {
        this.finish();
        const {doc} = this.state;
        if (!doc.selection || this.state.busy) {
            return;
        }
        const {width, height, selection} = doc;
        this.set({busy: true});
        const {mask} = await heavy({type: 'cut', input: {
            pixels: this.lookAt('current'), width, height, area: selection.mask, marks: null,
            options: {power: 50, edge: Math.max(4, Math.round(Math.max(width, height) / 160)), holes: false, pixel: doc.pixel, given: true}
        }});
        this.set({busy: false});
        if (this.state.doc === doc) {
            this.select(selectionOf(mask, width));
        }
    }

    beginFilter (work: Filter | Adjust): void {
        this.finish();
        const {width, height} = this.state.doc;
        const target = this.target({x: width / 2, y: height / 2});
        if (target && !target.surface.bounds()) {
            this.explain({x: width / 2, y: height / 2}, t('当前图层是空的'));
        } else if (target) {
            const modal = new FilterModal(this, target, work);
            this.set({modal, tick: this.state.tick + 1});
            void modal.update(work);
        }
    }

    beginText (at: Point): void {
        at = this.settled(at);
        const {height} = this.frame;
        this.makeRoom();
        at = {x: at.x + this.frame.x, y: at.y + this.frame.y};
        const {doc, colour} = this.state;
        const hit = this.active;
        const old = isPaint(hit) && hit.text && !hit.locked ? hit : null;
        const spec: TextSpec = old?.text ?? {
            text: '', font: 'sans-serif', size: doc.pixel ? 12 : Math.max(16, Math.round(height / 12)), colour,
            align: 'left', bold: false, italic: false, lineHeight: 1.3, letterSpacing: 0, x: Math.round(at.x), y: Math.round(at.y),
            crisp: doc.pixel
        };
        this.set({modal: new TextModal(this, spec, old), tick: this.state.tick + 1});
    }

    /* 透视平面 ------------------------------------------------------------ */

    get planes (): Plane[] {
        const {frame} = this;
        return (this.state.doc.planes ?? []).map(quad => new Plane(quad, frame));
    }

    /** 选中的那个；没有平面时是 null。 */
    get plane (): Plane | null {
        const {doc, plane} = this.state;
        const quad = doc.planes?.[Math.min(plane, doc.planes.length - 1)];
        return quad ? new Plane(quad, this.frame) : null;
    }

    addPlane (points: readonly Point[]): void {
        const quad = arranged(points);
        const {doc} = this.state;
        if (!quad) {
            this.explain(points[points.length - 1], t('四个角要围成一块四边形，再点一次'));
            return;
        }
        this.commit({...doc, planes: [...doc.planes ?? [], quad]});
        this.set({plane: doc.planes?.length ?? 0});
    }

    removePlane (): void {
        const {doc, plane} = this.state;
        const at = Math.min(plane, (doc.planes?.length ?? 0) - 1);
        if (at >= 0) {
            const planes = doc.planes?.filter((_, i) => i !== at);
            this.commit({...doc, planes: planes?.length ? planes : undefined});
            this.set({plane: Math.max(0, at - 1)});
        }
    }

    /** 把一张图贴到选中的平面上，先预览。hide 是贴的就是这一层，原来的藏起来。 */
    pin (piece: Piece, hide: LayerId | null = null): void {
        this.finish();
        if (this.plane) {
            this.set({onMask: false, tool: 'plane', blocked: null});
            this.set({modal: new PinModal(this, piece, hide), tick: this.state.tick + 1});
        }
    }

    /** 把当前图层（有选区时是选中的部分）贴到平面上。 */
    pinLayer (): void {
        const piece = this.copy();
        const {doc} = this.state;
        if (piece) {
            this.pin(piece, doc.selection || this.chosen.length > 1 ? null : doc.active);
        } else {
            this.explain({x: doc.width / 2, y: doc.height / 2}, t('当前图层是空的'));
        }
    }

    /** 平面那一块拉正成一张平的图，放进新图层。 */
    straightenPlane (): void {
        this.finish();
        const {plane, state: {doc}} = this;
        if (plane) {
            this.place(straighten(flattenDoc(doc), doc.width, doc.height, plane));
        }
    }

    /* 移除 ---------------------------------------------------------------- */

    /** mask 里非 0 的地方按周围的样子补上。 */
    async heal (mask: Uint8Array, at: Point): Promise<void> {
        const {doc, busy, mendAll} = this.state;
        const target = this.target(at);
        const {width, height, selection} = doc;
        const all = {x: 0, y: 0, width, height};
        if (!target || busy || !mask.some(Boolean)) {
            this.mending = null;
            return;
        }
        this.set({busy: true});
        const pixels = mendAll ? flattenDoc(doc) : target.surface.read(all);
        const made = await heavy({type: 'heal', pixels, mask, width, height}).catch(() => null);
        this.mending = null;
        this.set({busy: false});
        if (this.state.doc !== doc || this.state.modal) {
            return;
        }
        if (!made) {
            this.explain(at, t('周围没有可以参考的画面'));
            return;
        }
        const edit = new SurfaceEdit(target.surface);
        const {box, data} = made;
        const out = target.surface.read(box);
        for (let i = 0; i < box.width * box.height; i++) {
            const o = ((box.y + Math.floor(i / box.width)) * width) + box.x + (i % box.width);
            if (mask[o] && (!selection || selection.mask[o] >= 128)) {
                out.set(data.subarray(i * 4, (i * 4) + 4), i * 4);
            }
        }
        edit.write(box, out);
        this.refresh(box);
        this.named(tm('移除'), () => this.settleEdit(edit, box, target));
    }

    /** 移除选中的东西；边上多补一圈，不留轮廓。 */
    healSelection (): void {
        this.finish();
        const {doc: {selection, width, height, pixel}} = this.state;
        if (selection) {
            const {box} = selection;
            const wide = growMask(selection.mask.map(v => (v > 20 ? 1 : 0)), width, height, pixel ? 0 : Math.max(2, Math.round(Math.max(width, height) / 400)), false);
            // 补到选区外面那一圈也要写进去，所以先放开选区。
            this.set({doc: {...this.state.doc, selection: null}});
            void this.heal(wide, {x: box.x + (box.width / 2), y: box.y + (box.height / 2)});
        }
    }

    /* 整张画布 ------------------------------------------------------------ */

    /** 每一层（连同蒙版）都换尺寸。quad 是旧画布落在新画布的哪里。 */
    private remake (quad: Quad, width: number, height: number, sampling: Sampling, over: Partial<BitmapDoc> = {}): void {
        this.finish();
        const {doc} = this.state;
        const change = (surface: Surface): Surface => resized(surface, quad, width, height, sampling);
        const walk = (layers: readonly Layer[]): Layer[] => layers.map(layer => {
            const mask = layer.mask ? {mask: change(layer.mask)} : {};
            return layer.kind === 'group' ? {...layer, ...mask, children: walk(layer.children)} :
                layer.kind === 'paint' ? {...layer, ...mask, surface: change(layer.surface), text: undefined} : {...layer, ...mask};
        });
        const place = (p: Point): Point => ({
            x: quad[0].x + (p.x / doc.width * (quad[1].x - quad[0].x)), y: quad[0].y + (p.y / doc.height * (quad[3].y - quad[0].y))
        });
        const {symmetry} = this.state;
        this.set({symmetry: {...symmetry, ...place(symmetry)}});
        const {lines, planes} = doc;
        this.named(tm('图像大小'), () => this.commit({
            ...doc, width, height, layers: walk(doc.layers), centre: place(doc.centre), selection: null, era: newLayerId(),
            ...(lines ? {lines: {x: lines.x.map(x => place({x, y: 0}).x), y: lines.y.map(y => place({x: 0, y}).y)}} : {}),
            ...(planes ? {planes: planes.map(q => mapQuad(q, place))} : {}), ...over
        }));
    }

    /** 改画布：dx、dy 是原图在新画布里的位置，像素不变。 */
    resizeCanvas (width: number, height: number, dx: number, dy: number): void {
        this.finish();
        this.named(tm('画布大小'), () => this.commit({...reframe(this.state.doc, dx, dy, width, height), selection: null}));
    }

    resizeImage (width: number, height: number, sampling = this.sampling): void {
        this.remake(boxQuad({x: 0, y: 0, width, height}), width, height, sampling);
    }

    /** 旋转中心放到画面正中。 */
    centreOnArt (): void {
        this.finish();
        this.settle();
        const {doc} = this.state;
        const box = Surface.from(flattenDoc(doc), doc.width, doc.height).bounds();
        if (box) {
            this.commit({...doc, centre: {x: box.x + (box.width / 2), y: box.y + (box.height / 2)}});
        }
    }

    /** 画布对齐舞台：旋转中心落在正中。画在舞台外面的留着，画布大一点，不裁。 */
    matchStage (width: number, height: number): void {
        this.finish();
        this.settle();
        const {doc} = this.state;
        const {centre} = doc;
        const art = Surface.from(flattenDoc(doc), doc.width, doc.height).bounds();
        const box = unionBox({x: Math.round(centre.x - (width / 2)), y: Math.round(centre.y - (height / 2)), width, height}, art) as Box;
        this.resizeCanvas(box.width, box.height, -box.x, -box.y);
    }

    /** 像素加密几倍，画面和它在造型里的大小都不变。 */
    sharpen (times: number): void {
        this.finish();
        const {doc} = this.state;
        const [width, height] = [Math.round(doc.width * times), Math.round(doc.height * times)];
        this.remake(boxQuad({x: 0, y: 0, width, height}), width, height, 'smooth', {detail: (doc.detail ?? 1) * times});
    }

    cropToSelection (): void {
        const box = this.state.doc.selection?.box;
        if (box) {
            this.resizeCanvas(box.width, box.height, -box.x, -box.y);
        }
    }

    /** 裁掉四周的空白。 */
    trim (): boolean {
        this.finish();
        this.settle();
        const {doc} = this.state;
        const next = trimDoc(doc);
        if (next === doc) {
            return false;
        }
        this.named(tm('裁掉空白'), () => this.commit(next));
        return true;
    }

    flipCanvas (across: boolean): void {
        this.turnCanvas(across ? 'across' : 'down');
    }

    /** 整张翻转、转 90°；centre 跟着走。 */
    turnCanvas (how: 'across' | 'down' | 'left' | 'right'): void {
        this.finish();
        const {doc} = this.state;
        const full = {x: 0, y: 0, width: doc.width, height: doc.height};
        const side = how === 'left' || how === 'right';
        const [width, height] = side ? [doc.height, doc.width] : [doc.width, doc.height];
        const [a, b, c, d] = boxQuad({x: 0, y: 0, width, height});
        const quad: Quad = {across: [b, a, d, c], down: [d, c, b, a], right: [b, c, d, a], left: [d, a, b, c]}[how] as unknown as Quad;
        const flip = (surface: Surface): Surface => {
            const next = new Surface(width, height);
            const edit = new SurfaceEdit(next);
            const out = warp({width: doc.width, height: doc.height, data: surface.read(full)}, quad, 'nearest', width, height);
            if (out) edit.write(out.box, out.data);
            edit.commit();
            return next;
        };
        const walk = (layers: readonly Layer[]): Layer[] => layers.map(layer => {
            const mask = layer.mask ? {mask: flip(layer.mask)} : {};
            return layer.kind === 'group' ? {...layer, ...mask, children: walk(layer.children)} :
                layer.kind === 'paint' ? {...layer, ...mask, surface: flip(layer.surface), text: undefined} : {...layer, ...mask};
        });
        const place = ({x, y}: Point): Point => ({
            across: {x: width - x, y}, down: {x, y: height - y}, right: {x: width - y, y: x}, left: {x: y, y: height - x}
        }[how]);
        const {symmetry} = this.state;
        this.set({symmetry: {...symmetry, ...place(symmetry)}});
        const {lines, planes} = doc;
        const [down, across] = [lines?.x.map(x => place({x, y: 0})) ?? [], lines?.y.map(y => place({x: 0, y})) ?? []];
        this.named(tm('翻转和旋转'), () => this.commit({
            ...doc, width, height, layers: walk(doc.layers), selection: null, centre: place(doc.centre), era: newLayerId(),
            ...(lines ? {lines: side ? {x: across.map(p => p.x), y: down.map(p => p.y)} : {x: down.map(p => p.x), y: across.map(p => p.y)}} : {}),
            ...(planes ? {planes: planes.map(q => arranged(q.map(place)) ?? q)} : {})
        }));
    }

    /** 普通位图转成像素画：缩到这么多格，再收到调色板上。 */
    toPixelArt (width: number, height: number, palette: readonly string[], dither: Dither): void {
        const {doc} = this.state;
        const cell = Math.max(1, Math.round(doc.width * doc.cell / width));
        this.remake(boxQuad({x: 0, y: 0, width, height}), width, height, 'smooth', {pixel: true, cell});
        // 两步并成一步撤销：先把缩小那步退掉，再从退之前的样子记一步。
        const small = this.state.doc;
        const before = this.history.undo() as BitmapDoc;
        this.last = this.last && snapshot(before);
        const all = {x: 0, y: 0, width, height};
        paintLayersIn({kind: 'group', children: small.layers} as unknown as Layer).forEach(({surface}) => {
            const pixels = surface.read(all);
            toPalette(pixels, width, palette, dither);
            const edit = new SurfaceEdit(surface);
            edit.write(all, pixels);
            edit.commit();
        });
        this.state = {...this.state, doc: before};
        this.named(tm('转像素画'), () => this.commit({...small, palette: [...palette]}));
    }

    /* 调色板 -------------------------------------------------------------- */

    /** 对每个像素层做一次整层改动，合成一步。 */
    private everyLayer (change: (pixels: Uint8ClampedArray) => boolean | void): TilePatch[] {
        const {doc} = this.state;
        const all = {x: 0, y: 0, width: doc.width, height: doc.height};
        return doc.layers.flatMap(paintLayersIn).flatMap(({surface}) => {
            const pixels = surface.read(all);
            if (change(pixels) === false) {
                return [];
            }
            const edit = new SurfaceEdit(surface);
            edit.write(all, pixels);
            const patch = edit.commit();
            return patch ? [patch] : [];
        });
    }

    setPalette (palette: readonly string[]): void {
        this.commit({...this.state.doc, palette});
    }

    /** 改板上第 i 个颜色；锁定调色板时整张图跟着变。 */
    recolour (i: number, to: string): void {
        this.finish();
        if (pointerHeld()) {
            this.recolouring(i, to);
            return;
        }
        this.set({colour: to});
        const {doc} = this.state;
        const [r, g, b] = parseHex(doc.palette[i]);
        const patches = doc.indexed ?
            this.everyLayer(pixels => swapExact(pixels, new Map([[(r << 16) | (g << 8) | b, parseHex(to)]]))) : [];
        this.commit({...doc, palette: doc.palette.map((c, n) => (n === i ? to : c))}, patches);
        this.refresh();
    }

    /** 按着拾色器拖：颜色和画面跟着变，松手记成一步。 */
    private recolouring (at: number, to: string): void {
        if (!this.tint) {
            const {doc} = this.state;
            this.tint = {doc, at, edits: doc.indexed ? doc.layers.flatMap(paintLayersIn).map(l => new SurfaceEdit(l.surface)) : []};
            const end = (): void => {
                window.removeEventListener('pointerup', end, true);
                window.removeEventListener('pointercancel', end, true);
                const {tint} = this;
                this.tint = null;
                if (tint) {
                    const {palette} = this.state.doc;
                    this.state = {...this.state, doc: tint.doc};
                    this.named(tm('调色板'), () => this.commit({...tint.doc, palette}, tint.edits.map(edit => edit.commit())));
                }
            };
            window.addEventListener('pointerup', end, true);
            window.addEventListener('pointercancel', end, true);
        }
        const {doc, edits} = this.tint;
        const [r, g, b] = parseHex(doc.palette[this.tint.at]);
        const swap = new Map([[(r << 16) | (g << 8) | b, parseHex(to)]]);
        const all = {x: 0, y: 0, width: doc.width, height: doc.height};
        edits.forEach(edit => {
            edit.cancel();
            const pixels = edit.surface.read(all);
            if (swapExact(pixels, swap)) edit.write(all, pixels);
        });
        const {tint} = this;
        this.set({colour: to, doc: {...doc, palette: doc.palette.map((c, n) => (n === tint.at ? to : c))}});
        if (edits.length) {
            this.refresh();
        }
    }

    /** 像素画和普通位图互换：像素不动，换的是画法 —— 像素笔、网格、不模糊的变换、整数倍缩放。 */
    setPixel (on: boolean): void {
        this.finish();
        const {doc, hands, fill, select, gradient} = this.state;
        if (doc.pixel === on) {
            return;
        }
        const hand = (id: string): Hand => {
            const brush = brushById(id) as Brush;
            return {brush, size: brush.size, opacity: 1};
        };
        this.named(on ? tm('像素画模式') : tm('普通模式'), () => this.commit({
            ...doc, pixel: on, palette: on && !doc.palette.length ? PALETTES[0].colours : doc.palette
        }));
        this.set({
            hands: on ? {...hands, brush: hand('pixel.one'), eraser: hand('pixel.one')} : {...hands, brush: hand('line.ink'), eraser: hand('line.hard')},
            fill: {...fill, tolerance: on ? 0 : 24, grow: on ? 0 : 1, smooth: !on}, select: {...select, tolerance: on ? 0 : 24, feather: 0},
            gradient: {...gradient, dither: on ? 4 : 0}, grid: on
        });
    }

    /** 把整张图收到调色板上。lock 为真时以后画的也只会是板上的颜色。 */
    reduce (palette: readonly string[], dither: Dither, lock: boolean): void {
        this.finish();
        const {doc} = this.state;
        const patches = this.everyLayer(pixels => toPalette(pixels, doc.width, palette, dither, undefined, doc.pixel));
        this.commit({...doc, palette: [...palette], indexed: lock}, patches);
        this.refresh();
    }
}

const findReference = (layers: readonly Layer[]): PaintLayer | null => {
    for (const layer of layers) {
        const hit = layer.kind === 'group' ? findReference(layer.children) : isPaint(layer) && layer.reference ? layer : null;
        if (hit) {
            return hit;
        }
    }
    return null;
};

const siblingsOf = (layers: readonly Layer[], id: LayerId): readonly Layer[] => {
    if (layers.some(layer => layer.id === id)) {
        return layers;
    }
    for (const layer of layers) {
        const inside = layer.kind === 'group' ? siblingsOf(layer.children, id) : [];
        if (inside.length) {
            return inside;
        }
    }
    return [];
};

export const flatOrder = (layers: readonly Layer[]): Layer[] =>
    layers.flatMap(layer => (layer.kind === 'group' ? [layer, ...flatOrder(layer.children)] : [layer]));

/* 变换 -------------------------------------------------------------------- */

interface Part {
    surface: Surface;
    piece: Piece;
    /** 提起之后的样子，应用时和落下的那一步一起进撤销。 */
    lifted: TilePatch;
    placed: SurfaceEdit;
}

export type Handle = 'move' | 'rotate' | 0 | 1 | 2 | 3 | 'top' | 'right' | 'bottom' | 'left' | {node: number};

/** 变换里的一步：框和网格摆成什么样。 */
interface Pose {
    quad: Quad;
    mesh: Mesh | null;
}

const middleOf = (a: Point, b: Point): Point => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});

export class TransformModal implements Modal {
    readonly kind = 'transform';
    quad: Quad;
    /** 只变换选区时，选区现在的样子；连像素一起变换时是 null。 */
    selection: Selection | null;
    /** 网格变形时的控制点；null 是只有四个角。 */
    mesh: Mesh | null = null;
    private readonly session: BitmapSession;
    private readonly parts: Part[];
    private readonly box: Box;
    private readonly doc: BitmapDoc;
    private shown: Box | null = null;
    private moved = false;
    private done: Pose[] = [];
    private undone: Pose[] = [];
    /** 最近一步是哪次按下时记的；没按着是 -1。 */
    private grip = -1;
    /** 手势正拖着框：fresh 是这一趟还没动过，noted 是已经记了一步。 */
    private drag: 'fresh' | 'noted' | null = null;

    static begin (session: BitmapSession, layers: readonly Layer[]): TransformModal | null {
        const {doc, onMask} = session.state;
        const [first] = layers;
        const surfaces = onMask && layers.length === 1 && first.mask ? [first.mask] :
            layers.filter(l => !l.locked).flatMap(paintLayersIn).filter(l => !l.locked).map(l => l.surface);
        // 几层一起变换时都按同一个框提起，摆法才一样。
        const box = doc.selection?.box ?? surfaces.reduce<Box | null>((sum, s) => unionBox(sum, s.bounds()), null);
        if (!box) {
            return null;
        }
        const area = doc.selection ?? {
            mask: new Uint8Array(doc.width * doc.height).fill(255), box
        };
        const parts = surfaces.flatMap(surface => {
            const edit = new SurfaceEdit(surface);
            const up = lift(edit, area);
            const lifted = up && edit.commit();
            return up && lifted ? [{surface, piece: up.piece, lifted, placed: new SurfaceEdit(surface)}] : [];
        });
        if (!parts.length) {
            return null;
        }
        const modal = new TransformModal(session, parts, box);
        session.focus(layers.length === 1 ? first.id : null);
        modal.draw(false);
        return modal;
    }

    /** 只变换选区。 */
    static outline (session: BitmapSession): TransformModal | null {
        const {selection} = session.state.doc;
        return selection ? new TransformModal(session, [], selection.box) : null;
    }

    private constructor (session: BitmapSession, parts: Part[], box: Box) {
        this.session = session;
        this.parts = parts;
        this.box = box;
        this.quad = boxQuad(box);
        this.doc = session.state.doc;
        this.selection = parts.length ? null : this.doc.selection ?? null;
    }

    /** 正拖着的那些图层。 */
    get held (): ReadonlySet<Surface> {
        return new Set(this.parts.map(part => part.surface));
    }

    /** 现在占多大。 */
    get bounds (): Box {
        const {mesh, quad} = this;
        const points = mesh ? Array.from({length: 289}, (_, i) => meshPoint(mesh, (i % 17) / 16, Math.floor(i / 17) / 16)) : quad;
        const [xs, ys] = [points.map(p => p.x), points.map(p => p.y)];
        const [x, y] = [Math.min(...xs), Math.min(...ys)];
        return {x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y};
    }

    /** 贴到现在的摆法上。 */
    private bend (piece: Piece, sampling: Sampling): {box: Box; data: Uint8ClampedArray} | null {
        const {width, height} = this.doc;
        return this.mesh ? warpMesh(piece, this.mesh, sampling, width, height) : warp(piece, this.quad, sampling, width, height);
    }

    /** 自己这里没有能撤（重做）的一步了。 */
    spent (back: boolean): boolean {
        return !this.done.length && (back || !this.undone.length);
    }

    /** 要动了：记下动之前的样子。拖一趟是一步，拖数字框也是。 */
    private note (): void {
        const grip = pointerHeld() ? presses : -1;
        if (this.drag ? this.drag === 'fresh' : grip < 0 || grip !== this.grip) {
            this.done.push({quad: this.quad, mesh: this.mesh});
            this.undone = [];
        }
        this.grip = grip;
        this.drag &&= 'noted';
    }

    /** 开始拖、拖完了。 */
    grab (on: boolean): void {
        this.drag = on ? 'fresh' : null;
        this.grip = -1;
    }

    /** 拖到一半取消：回到拖之前。 */
    forget (): void {
        const last = this.drag === 'noted' ? this.done.pop() : null;
        this.grab(false);
        if (last) {
            this.pose(last);
            this.moved = this.done.length > 0;
        }
    }

    private pose ({quad, mesh}: Pose): void {
        this.quad = quad;
        this.mesh = mesh;
        this.draw(false);
        this.session.set({tick: this.session.state.tick + 1});
    }

    step (back: boolean): boolean {
        const [from, to] = back ? [this.done, this.undone] : [this.undone, this.done];
        const last = from.pop();
        if (!last) {
            return !back;
        }
        to.push({quad: this.quad, mesh: this.mesh});
        this.pose(last);
        this.moved = this.done.length > 0;
        return true;
    }

    /** 每边几格；0 是关掉网格，回到四个角。 */
    setMesh (side: number): void {
        this.note();
        const {mesh, quad} = this;
        const next = side && mesh ? {side, points: Array.from({length: (side + 1) ** 2}, (_, i) =>
            meshPoint(mesh, (i % (side + 1)) / side, Math.floor(i / (side + 1)) / side))} : side ? meshOf(quad, side) : null;
        this.mesh = next;
        this.draw(false);
        this.session.set({tick: this.session.state.tick + 1});
    }

    pull (index: number, to: Point, rough = false): void {
        if (this.mesh) {
            this.note();
            this.mesh = {...this.mesh, points: this.mesh.points.map((p, i) => (i === index ? to : p))};
            this.moved = true;
            this.draw(rough);
            this.session.set({tick: this.session.state.tick + 1});
        }
    }

    get centre (): Point {
        return middleOf(middleOf(this.quad[0], this.quad[2]), middleOf(this.quad[1], this.quad[3]));
    }

    get size (): {width: number; height: number; angle: number} {
        const [a, b, , d] = this.quad;
        return {
            width: Math.hypot(b.x - a.x, b.y - a.y), height: Math.hypot(d.x - a.x, d.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x)
        };
    }

    /** 边的中点，顺序是上、右、下、左。 */
    get edges (): [Point, Point, Point, Point] {
        const [a, b, c, d] = this.quad;
        return [middleOf(a, b), middleOf(b, c), middleOf(c, d), middleOf(d, a)];
    }

    draw (rough: boolean): void {
        const {session} = this;
        const large = this.box.width * this.box.height > 700 * 700;
        let now: Box | null = null;
        for (const part of this.parts) {
            part.placed.cancel();
            const out = this.bend(part.piece, rough && large ? 'nearest' : session.sampling);
            if (out) {
                drop(part.placed, out);
                now = unionBox(now, out.box);
            }
        }
        if (this.selection) {
            this.selection = this.outlineNow() ?? this.selection;
            return;
        }
        session.refresh(unionBox(unionBox(this.shown, now), this.shown ? null : this.box));
        this.shown = now;
    }

    set (quad: Quad, rough = false, mesh = this.mesh): void {
        if (!isConvex(quad)) {
            return;
        }
        this.note();
        this.quad = quad;
        this.mesh = mesh;
        this.moved = true;
        this.draw(rough);
        this.session.set({tick: this.session.state.tick + 1});
    }

    /** 绕中心做一次变形：给按钮和数值框用。 */
    turn (change: (dx: number, dy: number) => Point): void {
        const {x, y} = this.centre;
        this.map(p => {
            const q = change(p.x - x, p.y - y);
            return {x: x + q.x, y: y + q.y};
        });
    }

    /** 每个点都这么挪，网格的控制点也跟着。 */
    map (change: (p: Point) => Point, rough = false, from: {quad: Quad; mesh: Mesh | null} = this): void {
        this.set(mapQuad(from.quad, change), rough, from.mesh && {...from.mesh, points: from.mesh.points.map(change)});
    }

    /** 沿自己的横竖方向缩放到这么大。 */
    resize (width: number, height: number): void {
        const now = this.size;
        const [c, s] = [Math.cos(now.angle), Math.sin(now.angle)];
        const [kx, ky] = [width / Math.max(1e-6, now.width), height / Math.max(1e-6, now.height)];
        this.turn((dx, dy) => {
            const [u, v] = [((dx * c) + (dy * s)) * kx, ((dy * c) - (dx * s)) * ky];
            return {x: (u * c) - (v * s), y: (u * s) + (v * c)};
        });
    }

    rotate (by: number): void {
        const [c, s] = [Math.cos(by), Math.sin(by)];
        this.turn((dx, dy) => ({x: (dx * c) - (dy * s), y: (dx * s) + (dy * c)}));
    }

    nudge (dx: number, dy: number): void {
        this.map(p => ({x: p.x + dx, y: p.y + dy}));
    }

    /** 选区跟着框变成什么样。 */
    private outlineNow (): Selection | null {
        const {session, doc} = this;
        if (!doc.selection) {
            return null;
        }
        const {box, mask} = doc.selection;
        const data = new Uint8ClampedArray(box.width * box.height * 4);
        for (let i = 0; i < box.width * box.height; i++) {
            data[(i * 4) + 3] = mask[((box.y + Math.floor(i / box.width)) * doc.width) + box.x + (i % box.width)];
        }
        const out = this.bend({width: box.width, height: box.height, data}, session.sampling);
        const next = new Uint8Array(doc.width * doc.height);
        for (let i = 0; out && i < out.box.width * out.box.height; i++) {
            next[((out.box.y + Math.floor(i / out.box.width)) * doc.width) + out.box.x + (i % out.box.width)] = out.data[(i * 4) + 3];
        }
        return selectionOf(next, doc.width);
    }

    apply (): void {
        if (!this.moved) {
            this.cancel();
            return;
        }
        const {session, doc} = this;
        const {bounds} = this;
        const [x, y] = [Math.floor(bounds.x), Math.floor(bounds.y)];
        const need = {x, y, width: Math.ceil(bounds.x + bounds.width) - x, height: Math.ceil(bounds.y + bounds.height) - y};
        const out = need.x < 0 || need.y < 0 || need.x + need.width > doc.width || need.y + need.height > doc.height;
        if (this.parts.length && out && !session.isFull(need)) {
            // 摆到了腾出来的地方外面：退回去，腾够了再按同样的摆法来一次。
            const {frame} = session;
            this.restore();
            session.makeRoom(need);
            const [dx, dy] = [session.frame.x - frame.x, session.frame.y - frame.y];
            const again = TransformModal.begin(session, session.chosen);
            if (again) {
                again.map(p => ({x: p.x + dx, y: p.y + dy}), false, this);
                again.land();
                return;
            }
        }
        this.land();
    }

    private land (): void {
        const {session, doc} = this;
        const patches = this.parts.flatMap(part => [part.lifted, part.placed.commit()]);
        const selection = this.outlineNow();
        const plain = this.parts.reduce((sum, part) => {
            const layer = flatOrder(sum.layers).find(l => isPaint(l) && l.surface === part.surface);
            return isPaint(layer) && layer.text ? patchLayer(sum, layer.id, {text: undefined}) : sum;
        }, doc);
        session.close();
        session.named(tm('变换'), () => session.commit({...plain, selection}, patches));
    }

    private restore (): void {
        for (const {lifted, placed, surface} of this.parts) {
            placed.cancel();
            lifted.before.forEach((tile, key) => {
                if (tile) surface.tiles.set(key, tile); else surface.tiles.delete(key);
            });
        }
        this.session.close();
        this.session.refresh(unionBox(this.shown, this.box));
    }

    cancel (): void {
        this.restore();
        this.session.shrink();
    }
}

/* 液化 -------------------------------------------------------------------- */

export class LiquifyModal implements Modal {
    readonly kind = 'liquify';
    tool: LiquifyTool = 'push';
    radius: number;
    strength = 0.6;
    private readonly session: BitmapSession;
    private readonly target: Target;
    private readonly edit: SurfaceEdit;
    private readonly field: Liquify;
    private touched: Box | null = null;
    /** 位移变了、像素还没跟上的地方，按块记。一帧里动多少次都只画一遍，先变的先画。 */
    private readonly waiting = new Map<number, Box>();

    constructor (session: BitmapSession, target: Target) {
        const {width, height} = session.state.doc;
        this.session = session;
        this.target = target;
        this.edit = new SurfaceEdit(target.surface);
        this.field = new Liquify({width, height, data: target.surface.read({x: 0, y: 0, width, height})});
        this.radius = Math.max(4, Math.round(Math.min(width, height) / 10));
        session.focus(target.layer.id);
    }

    change (patch: {tool?: LiquifyTool; radius?: number; strength?: number}): void {
        Object.assign(this, patch);
        this.session.set({tick: this.session.state.tick + 1});
    }

    dab (at: Point, dx: number, dy: number): void {
        const box = this.field.dab(this.tool, at.x, at.y, dx, dy, this.radius, this.strength);
        if (box) {
            this.touched = unionBox(this.touched, box);
            this.edit.surface.eachTile(box, (key, x0, y0, x1, y1) => {
                this.waiting.set(key, unionBox(this.waiting.get(key) ?? null, {x: x0, y: y0, width: x1 - x0, height: y1 - y0}) as Box);
            });
        }
    }

    catchUp (until: number): boolean {
        for (const [key, box] of this.waiting) {
            this.waiting.delete(key);
            this.edit.write(box, this.field.render(box));
            this.session.refresh(box);
            if (performance.now() > until) {
                break;
            }
        }
        return this.waiting.size > 0;
    }

    apply (): void {
        this.catchUp(Infinity);
        this.session.focus(null);
        this.session.close();
        this.session.named(tm('液化'), () => this.session.settleEdit(this.edit, this.touched, this.target));
    }

    cancel (): void {
        this.waiting.clear();
        this.edit.cancel();
        this.session.focus(null);
        this.session.close();
        this.session.refresh(this.touched);
    }
}

/* 贴到透视平面上 ---------------------------------------------------------- */

/** 上次选的明暗，下次接着用。 */
let lastLight = 0.6;

export class PinModal implements Modal {
    readonly kind = 'pin';
    pin: Pin;
    plane: Plane;
    /** 跟着底图的明暗变多少，0–1。 */
    light = lastLight;
    private readonly session: BitmapSession;
    private readonly before: BitmapDoc;
    private readonly levels: ReturnType<typeof levelsOf>;
    private readonly shade: Uint8Array | null;
    private readonly edit: SurfaceEdit;
    private shown: Box | null = null;

    constructor (session: BitmapSession, piece: Piece, hide: LayerId | null) {
        const {doc} = session.state;
        const {width, height} = doc;
        this.session = session;
        this.before = doc;
        this.plane = session.plane as Plane;
        this.levels = levelsOf(piece);
        const surface = new Surface(width, height);
        this.edit = new SurfaceEdit(surface);
        const seen = hide === null ? doc : patchLayer(doc, hide, {visible: false});
        this.shade = null;
        if (!doc.pixel) {
            const under = flattenDoc(seen);
            this.shade = new Uint8Array(width * height).map((_, i) =>
                ((under[i * 4] * 0.299) + (under[(i * 4) + 1] * 0.587) + (under[(i * 4) + 2] * 0.114)) * under[(i * 4) + 3] / 255);
        }
        const {ratio} = this.plane;
        const k = Math.min(ratio * 0.6 / piece.width, 0.6 / piece.height);
        this.pin = {x: ratio / 2, y: 0.5, width: piece.width * k, height: piece.height * k, angle: 0, tile: false};
        const layer = paintLayer(t('平面贴图'), surface);
        const layers = findLayer(seen.layers, seen.active) ? replaceLayer(seen.layers, seen.active, old => [layer, old]) : [layer, ...seen.layers];
        session.set({doc: {...seen, layers, active: layer.id}});
        session.refresh();
        session.focus(layer.id);
        this.draw(false);
    }

    /** 图片四个角在画布的哪里；有角跑到镜头后面时是 null。 */
    get corners (): Quad | null {
        const points = pinCorners(this.pin).map(p => this.plane.toImage(p));
        return points.every(Boolean) ? points as unknown as Quad : null;
    }

    draw (rough: boolean): void {
        const {session, edit, plane, pin, light, shade} = this;
        const {width, height, pixel} = this.before;
        edit.cancel();
        const out = renderPin(this.levels, plane, pin, {step: rough && !pixel ? 2 : 1, hard: pixel, shade, light}, width, height);
        if (out) {
            edit.write(out.box, out.data);
        }
        session.refresh(unionBox(this.shown, out?.box ?? null));
        this.shown = out?.box ?? null;
    }

    change (patch: Partial<Pin> & {light?: number}, rough = false, plane = this.plane): void {
        const {light, ...pin} = patch;
        const next = {...this.pin, ...pin};
        this.light = lastLight = light ?? this.light;
        if (next.width > 1e-3 && next.height > 1e-3 && next.width < 1e3 && next.height < 1e3) {
            this.pin = next;
            this.plane = plane;
        }
        this.draw(rough);
        this.session.set({tick: this.session.state.tick + 1});
    }

    apply (): void {
        const {session, edit, shown, before} = this;
        if (!shown) {
            this.cancel();
            return;
        }
        if (before.indexed) {
            const pixels = edit.surface.read(shown);
            toPalette(pixels, shown.width, before.palette, 'none');
            edit.write(shown, pixels);
        }
        edit.commit();
        const {doc} = session.state;
        session.state = {...session.state, doc: before};
        session.focus(null);
        session.close();
        session.named(tm('平面贴图'), () => session.commit(doc));
    }

    cancel (): void {
        const {session} = this;
        session.state = {...session.state, doc: this.before};
        session.focus(null);
        session.close();
        session.refresh();
    }
}

/* 滤镜和调色 -------------------------------------------------------------- */

const ADJUSTS = new Set(['tone', 'levels', 'curves', 'balance', 'map', 'posterize', 'threshold', 'invert', 'replace']);
export const isAdjust = (work: Filter | Adjust): work is Adjust => ADJUSTS.has(work.type);

export class FilterModal implements Modal {
    readonly kind = 'filter';
    work: Filter | Adjust;
    /** 按住「对比」时看原图。 */
    compare = false;
    private readonly session: BitmapSession;
    private readonly target: Target;
    private readonly edit: SurfaceEdit;
    private readonly box: Box;
    private readonly source: Uint8ClampedArray;
    private readonly mask: Uint8Array | null;
    /** 最近算好的一份，和它是按什么参数算的。 */
    private result: {work: Filter | Adjust; pixels: Uint8ClampedArray} | null = null;
    private running: Promise<void> | null = null;
    private over = false;

    constructor (session: BitmapSession, target: Target, work: Filter | Adjust) {
        const {doc} = session.state;
        this.session = session;
        this.target = target;
        this.work = work;
        this.edit = new SurfaceEdit(target.surface);
        this.box = {x: 0, y: 0, width: doc.width, height: doc.height};
        this.source = target.surface.read(this.box);
        this.mask = doc.selection?.mask ?? null;
    }

    /** 后台还在算最新的参数。 */
    get busy (): boolean {
        return this.result?.work !== this.work;
    }

    private tell (): void {
        if (!this.over) this.session.set({tick: this.session.state.tick + 1});
    }

    private take (work: Filter | Adjust, pixels: Uint8ClampedArray): void {
        this.result = {work, pixels};
        this.show();
    }

    private show (): void {
        this.edit.write(this.box, this.compare || !this.result ? this.source : this.result.pixels);
        this.session.refresh(this.box);
    }

    /** 换参数。拖得再快也只有一份在算，算完接着算最新的那份，中间的跳过。 */
    async update (work: Filter | Adjust): Promise<void> {
        this.work = work;
        if (isAdjust(work)) {
            const pixels = this.source.slice();
            applyAdjust(pixels, this.mask, work);
            this.take(work, pixels);
            this.tell();
            return;
        }
        this.tell();
        this.running ??= this.chase().finally(() => {
            this.running = null;
        });
        await this.running;
    }

    private async chase (): Promise<void> {
        const {width, height} = this.box;
        while (!this.over && this.busy && !isAdjust(this.work)) {
            const {work} = this;
            // eslint-disable-next-line no-await-in-loop
            const out = await heavy({type: 'filter', piece: {width, height, data: this.source}, filter: work as Filter});
            if (this.over) {
                return;
            }
            this.take(work, mixBy(this.source, out, this.mask));
            this.tell();
        }
    }

    peek (on: boolean): void {
        this.compare = on;
        this.show();
        this.tell();
    }

    /** 点「应用」：等最新的参数算完再落下。 */
    async land (): Promise<void> {
        await this.running;
        if (!this.over) {
            this.apply();
        }
    }

    /** 换工具、改图层会直接来叫它，不能等：没算完的当场算出来，落下的一定是界面上写的参数。 */
    apply (): void {
        const {work, box: {width, height}} = this;
        this.over = true;
        this.compare = false;
        if (this.busy && !isAdjust(work)) {
            const out = compute({type: 'filter', piece: {width, height, data: this.source}, filter: work}) as Uint8ClampedArray;
            this.result = {work, pixels: mixBy(this.source, out, this.mask)};
        }
        this.show();
        this.session.close();
        this.session.named(tm('调色和滤镜'), () => this.session.settleEdit(this.edit, this.box, this.target));
    }

    cancel (): void {
        this.over = true;
        this.edit.cancel();
        this.session.close();
        this.session.refresh(this.box);
    }
}

/* 抠图 -------------------------------------------------------------------- */

export type CutTo = 'erase' | 'mask' | 'layer' | 'select';

interface CutStroke {
    keep: boolean;
    radius: number;
    points: Point[];
}

/** 贴着画面颜色细化过的遮罩要多大才算认出了东西。 */
const enough = (mask: Uint8Array): boolean => {
    let sum = 0;
    for (let i = 0; i < mask.length; i++) sum += mask[i];
    return sum > mask.length * 0.5;
};

/** 上次抠图选的「结果」，下次接着用。 */
let lastCutTo: CutTo = 'erase';

export class CutModal implements Modal {
    readonly kind = 'cut';
    options: CutOptions;
    keep = true;
    radius: number;
    /** 去掉的地方淡淡地留着，好看清哪里抠多了。 */
    compare = false;
    to: CutTo = lastCutTo;
    busy = false;
    /** 用识别模型，不按颜色分。 */
    smart = false;
    error: string | null = null;
    /** 还没算进结果的几笔，画在画面上。 */
    fresh: readonly CutStroke[] = [];
    private readonly session: BitmapSession;
    private readonly target: Target;
    private readonly before: Tool;
    private readonly edit: SurfaceEdit;
    private readonly box: Box;
    private readonly source: Uint8ClampedArray;
    private strokes: readonly CutStroke[] = [];
    private undone: readonly CutStroke[] = [];
    private result: CutResult | null = null;
    private again = false;
    private over = false;
    /** 模型认出来的，撤一笔、再涂一笔时不用重认。 */
    private subject: Uint8Array | null = null;
    private readonly objects = new Map<CutStroke, Uint8Array>();

    constructor (session: BitmapSession, target: Target, before: Tool) {
        const {width, height, pixel} = session.state.doc;
        this.session = session;
        this.target = target;
        this.before = before;
        this.edit = new SurfaceEdit(target.surface);
        this.box = {x: 0, y: 0, width, height};
        this.source = target.surface.read(this.box);
        this.radius = pixel ? 1 : Math.max(4, Math.round(Math.min(width, height) / 40));
        this.options = {power: 50, edge: pixel ? 0 : Math.max(2, Math.round(Math.max(width, height) / 300)), holes: false, pixel};
        this.smart = smartState().status === 'ready' && !pixel && !isPlain({pixels: this.source, width, height});
    }

    get marked (): boolean {
        return this.strokes.length > 0;
    }

    /** 算完了，却没认出主体。 */
    get lost (): boolean {
        return !this.busy && !this.error && this.result !== null && !this.result.found;
    }

    private tell (): void {
        if (!this.over) this.session.set({tick: this.session.state.tick + 1});
    }

    /** 换一种认法。模型还没下载时先下载，下完自动换过去。 */
    async setSmart (smart: boolean): Promise<void> {
        if (smart && smartState().status !== 'ready') {
            await downloadSmart();
        }
        if (!this.over && smart !== this.smart && (!smart || smartState().status === 'ready')) {
            this.smart = smart;
            void this.run();
        }
    }

    change (patch: {options?: Partial<CutOptions>; keep?: boolean; radius?: number; compare?: boolean; to?: CutTo}): void {
        const {options, ...rest} = patch;
        Object.assign(this, rest);
        lastCutTo = this.to;
        this.tell();
        if (options) {
            this.options = {...this.options, ...options};
            void this.run();
        } else if (patch.compare !== undefined) {
            this.show();
        }
    }

    stroke (points: Point[], keep: boolean): void {
        this.strokes = [...this.strokes, {keep, radius: this.radius, points}];
        this.undone = [];
        // 补「保留」是因为抠多了：把去掉的地方淡淡地显出来，才知道往哪涂。
        this.compare ||= keep;
        void this.run();
    }

    step (back: boolean): boolean {
        const [from, to] = back ? [this.strokes, this.undone] : [this.undone, this.strokes];
        const last = from[from.length - 1];
        if (!last) {
            return !back;
        }
        [this.strokes, this.undone] = back ? [from.slice(0, -1), [...to, last]] : [[...to, last], from.slice(0, -1)];
        void this.run();
        return true;
    }

    clearMarks (): void {
        this.strokes = this.undone = [];
        void this.run();
    }

    private marks (): Uint8Array | null {
        if (!this.strokes.length) {
            return null;
        }
        const {width, height} = this.box;
        const out = new Uint8Array(width * height);
        for (const {keep, radius, points} of this.strokes) {
            points.forEach((p, i) => {
                const from = points[Math.max(0, i - 1)];
                const steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / Math.max(1, radius / 2)));
                for (let n = 1; n <= steps; n++) {
                    const [cx, cy] = [from.x + ((p.x - from.x) * n / steps), from.y + ((p.y - from.y) * n / steps)];
                    for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(height, cy + radius); y++) {
                        for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(width, cx + radius); x++) {
                            if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius) out[(y * width) + x] = keep ? KEEP : DROP;
                        }
                    }
                }
            });
        }
        return out;
    }

    /** 重算一遍。正算着时先记下，算完按最新的再来，不排队。 */
    async run (): Promise<void> {
        const {width, height} = this.box;
        this.fresh = this.strokes;
        this.again = true;
        if (this.busy) {
            this.tell();
            return;
        }
        this.busy = true;
        this.tell();
        while (this.again && !this.over) {
            this.again = false;
            this.error = null;
            let result: CutResult | null = null;
            try {
                // eslint-disable-next-line no-await-in-loop
                result = await (this.smart ? this.think() : heavy({type: 'cut', input: {
                    pixels: this.source, width, height, area: this.session.state.doc.selection?.mask ?? null, marks: this.marks(), options: this.options
                }}));
            } catch (error) {
                this.error = (error as Error).message;
            }
            if (!this.over && result) {
                this.result = result;
                this.show();
            }
        }
        this.busy = false;
        this.fresh = [];
        this.tell();
    }

    /** 模型认主体，涂过的几笔各认出一个物体，加进来或者去掉。 */
    private async think (): Promise<CutResult> {
        const {source: pixels, options} = this;
        const {width, height} = this.box;
        const area = this.session.state.doc.selection ?? null;
        const {strokes} = this;
        this.subject ??= await smartSubject({pixels, width, height}, area?.box);
        const mask = this.subject.slice();
        for (const [n, stroke] of strokes.entries()) {
            let found = this.objects.get(stroke);
            if (!found) {
                const spots = (s: CutStroke, most: number, keep: boolean): {x: number; y: number; keep: boolean}[] => {
                    const inside = s.points.filter(p => p.x >= 0 && p.y >= 0 && p.x < width && p.y < height);
                    const count = Math.min(most, inside.length);
                    return Array.from({length: count}, (_, i) => ({...inside[Math.floor((i + 0.5) * inside.length / count)], keep}));
                };
                // 前面涂的另一种，告诉模型那里不是。
                const others = strokes.slice(0, n).filter(s => s.keep !== stroke.keep).slice(-3).flatMap(s => spots(s, 2, false));
                const points = spots(stroke, 6, true);
                // eslint-disable-next-line no-await-in-loop
                found = points.length ? await smartObject({pixels, width, height}, [...points, ...others], !stroke.keep) : new Uint8Array(mask.length);
                this.objects.set(stroke, found);
            }
            for (let i = 0; i < mask.length; i++) {
                mask[i] = stroke.keep ? Math.max(mask[i], found[i]) : Math.min(mask[i], 255 - found[i]);
            }
        }
        const marks = this.marks();
        for (let i = 0; i < mask.length; i++) {
            if (marks?.[i]) mask[i] = marks[i] === KEEP ? 255 : 0;
            if (area) mask[i] = Math.min(mask[i], area.mask[i]);
            if (options.pixel) mask[i] = mask[i] >= 128 ? 255 : 0;
        }
        return {mask, found: enough(mask), pixels: options.pixel ? pixels : await heavy({type: 'unmix', pixels, mask, width, height})};
    }

    /** 抠好的像素；ghost 是去掉的地方留多淡的影子。 */
    private pixels ({mask, pixels}: CutResult, ghost: number): Uint8ClampedArray {
        const {source} = this;
        const out = new Uint8ClampedArray(source.length);
        for (let i = 0; i < mask.length; i++) {
            const p = i * 4;
            const left = mask[i] / 255;
            const alpha = Math.round(source[p + 3] * (left + (ghost * (1 - left))));
            if (alpha) {
                const from = ghost ? source : pixels;
                out[p] = from[p];
                out[p + 1] = from[p + 1];
                out[p + 2] = from[p + 2];
                out[p + 3] = alpha;
            }
        }
        return out;
    }

    private show (): void {
        if (this.result) {
            this.edit.write(this.box, this.pixels(this.result, this.compare ? 0.3 : 0));
            this.session.refresh(this.box);
        }
    }

    private end (): void {
        this.over = true;
        this.session.close();
        this.session.set({tool: this.before});
    }

    apply (): void {
        const {session, result, target, box} = this;
        if (!result?.found) {
            this.cancel();
            return;
        }
        const data = this.pixels(result, 0);
        if (this.to === 'erase') {
            this.edit.write(box, data);
            this.end();
            session.named(tm('抠图'), () => session.settleEdit(this.edit, box, target));
            return;
        }
        this.edit.cancel();
        this.end();
        session.refresh(box);
        const {doc} = session.state;
        const {id} = target.layer;
        session.named(tm('抠图'), () => {
            if (this.to === 'select') {
                session.select(selectionOf(result.mask.map((v, i) => Math.round(v * this.source[(i * 4) + 3] / 255)), box.width));
            } else if (this.to === 'layer') {
                const made = paintLayer(target.layer.name, Surface.from(data, box.width, box.height));
                session.commit({...doc, active: made.id, layers: replaceLayer(doc.layers, id, old => [made, {...old, visible: false}])});
            } else {
                // 蒙版记的是遮住多少；原来就有蒙版的，两张都算。
                const hide = target.layer.mask?.read(box) ?? new Uint8ClampedArray(box.width * box.height * 4);
                result.mask.forEach((v, i) => {
                    hide[(i * 4) + 3] = Math.max(hide[(i * 4) + 3], 255 - v);
                });
                session.commit(patchLayer(doc, id, {mask: Surface.from(hide, box.width, box.height), maskOff: false}));
            }
        });
    }

    cancel (): void {
        this.edit.cancel();
        this.end();
        this.session.refresh(this.box);
    }
}

/* 文字 -------------------------------------------------------------------- */

export class TextModal implements Modal {
    readonly kind = 'text';
    spec: TextSpec;
    private readonly session: BitmapSession;
    private readonly before: BitmapDoc;
    private readonly id: LayerId;

    constructor (session: BitmapSession, spec: TextSpec, old: PaintLayer | null) {
        this.session = session;
        this.spec = spec;
        this.before = session.state.doc;
        this.id = old?.id ?? newLayerId();
        if (!old) {
            const {doc} = session.state;
            const layer = {...paintLayer(t('文字'), new Surface(doc.width, doc.height), {text: spec}), id: this.id};
            const layers = findLayer(doc.layers, doc.active) ?
                replaceLayer(doc.layers, doc.active, at => [layer, at]) : [layer, ...doc.layers];
            session.set({doc: {...doc, layers, active: layer.id}, onMask: false});
        }
    }

    change (patch: Partial<TextSpec>): void {
        this.spec = {...this.spec, ...patch};
        const {doc, tick} = this.session.state;
        const name = this.spec.text.split('\n')[0].trim().slice(0, 16) || t('文字');
        this.session.set({tick: tick + 1, doc: patchLayer(doc, this.id, {
            text: this.spec, name, surface: renderText(this.spec, doc.width, doc.height)
        })});
        this.session.refresh();
    }

    apply (): void {
        const {session} = this;
        if (!this.spec.text.trim()) {
            this.cancel();
            return;
        }
        const {doc} = session.state;
        session.state = {...session.state, doc: this.before};
        session.close();
        session.named(tm('文字'), () => session.commit(doc));
    }

    cancel (): void {
        this.session.state = {...this.session.state, doc: this.before};
        this.session.close();
        this.session.refresh();
        this.session.shrink();
    }
}

/** size 是画布多大：描边、模糊按它定初值，大图上一打开就看得出效果。 */
export const defaultWork = (type: Filter['type'] | Adjust['type'], colour: string, back = '#ff5a5a', size = 400, pixel = false): Filter | Adjust => {
    const unit = pixel ? 1 : Math.max(1, Math.round(size / 180));
    const works: Record<Filter['type'] | Adjust['type'], Filter | Adjust> = {
        tone: {type: 'tone', hue: 0, saturation: 0, lightness: 0, contrast: 0},
        levels: {type: 'levels', black: 0, gamma: 1, white: 255, low: 0, high: 255},
        curves: {type: 'curves', rgb: STRAIGHT, r: STRAIGHT, g: STRAIGHT, b: STRAIGHT},
        balance: {type: 'balance', shadows: [0, 0, 0], middle: [0, 0, 0], lights: [0, 0, 0]},
        map: {type: 'map', stops: [{at: 0, colour: [20, 16, 50]}, {at: 0.5, colour: [200, 70, 90]}, {at: 1, colour: [255, 235, 190]}]},
        posterize: {type: 'posterize', levels: 5},
        threshold: {type: 'threshold', at: 128},
        invert: {type: 'invert'},
        replace: {type: 'replace', from: parseHex(colour), to: parseHex(back), tolerance: 40},
        blur: {type: 'blur', radius: pixel ? 1 : Math.max(6, unit * 2)},
        motion: {type: 'motion', angle: 0, distance: 16},
        sharpen: {type: 'sharpen', amount: 0.6, radius: 2},
        mosaic: {type: 'mosaic', size: 8},
        noise: {type: 'noise', amount: 0.1, mono: true, seed: 1},
        bloom: {type: 'bloom', amount: 0.8, radius: 20},
        chroma: {type: 'chroma', distance: 3, angle: 0},
        outline: {type: 'outline', colour: parseHex(colour), size: unit, side: 'outside', smooth: !pixel},
        offset: {type: 'offset', dx: 0, dy: 0},
        lines: {type: 'lines'},
        median: {type: 'median', radius: 1},
        halftone: {type: 'halftone', size: 8, angle: Math.PI / 4, colour: parseHex(colour)},
        wave: {type: 'wave', amount: 4, length: 40, angle: 0},
        twirl: {type: 'twirl', angle: 1.5, radius: 1},
        vignette: {type: 'vignette', amount: 0.6, size: 0.6},
        normal: {type: 'normal', strength: 2}
    };
    return works[type];
};
