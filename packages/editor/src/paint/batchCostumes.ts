import {mediaKindOfCostume} from '@/vm/mediaCostume';
import {engine, targetById} from '@/vm/engine';
import {readSVG} from '@/paint2/io/svgIn';
import {writeSVG} from '@/paint2/io/svgOut';
import {imageDataOf, plainBitmap} from '@/paint2/io/bitmapOut';
import {Doc, RasterNode, SceneNode, docBounds} from '@/paint2/model/doc';
import {IDENTITY, Mat, Vec, compose, scaling, translation, vec} from '@/paint2/model/geom';
import {freshIds} from '@/paint2/model/commands';
import {Palette, Swap, docPalette, normalised, pixelPalette, swapCanvas, swapDoc} from '@/paint2/model/replaceColour';
import {withPixels} from '@/paint2/model/raster';
import {editBitmapCostume} from '@/bitmap/io/batch';
import {isBitmapCostume, isSheet} from '@/bitmap/io/costume';
import {trimVector} from './trimVector';
import {canEdit} from '@/collab/session';
import {editorHistoryPositions, flushEditors} from '@/paint2/ui/editorSync';
import {toast} from '@/ui/toast';
import {t} from '@/i18n';

/**
 * 一次改好几张造型：翻转、缩放、平移、旋转中心、替换颜色、把同一组图形贴进每一张。
 *
 * 角色的造型常常是几十上百张一套（一套跑步十六帧、十几套皮肤），一张一张打开改是
 * 最费工的那部分。这里的每一种改法都是「读成文档 → 改 → 写回」，跟画板存盘走同一
 * 条路（矢量 updateSvgById、位图 updateBitmapById），所以舞台、资源库、画板看到的
 * 都是一次普通的改动。
 *
 * **都以旋转中心为准。** 翻转、缩放绕旋转中心，贴进来的图形按旋转中心对齐 —— 旋转
 * 中心是一套帧真正的共同锚点（舞台按它摆角色、洋葱皮按它对齐），绕着它改，一套动画
 * 改完还是对齐的。
 *
 * **位图改像素。** 矢量造型改节点的变换；位图造型要是也套一个变换，存盘时就不再是
 * 「一张原位的位图」（见 bitmapOut 的 plainBitmap），会悄悄变成内嵌图片的 SVG。所以
 * 位图的翻转、缩放直接重画像素，平移、居中只挪旋转中心，存回去还是 PNG。
 *
 * **共用的图只改这个角色。** 写回不带 propagate：这张图别的角色也在用的话，VM 把这
 * 个角色的这一处分叉出去，别的角色不受影响 —— 一次改几十张，不该一张一张问。
 *
 * **能撤销。** 每次记下改之前和改之后各张的资源，Ctrl+Z 放回去（见 undoBatch）。放回
 * 之前先对一下：之后又在画板里改过的那张不动，免得把后来的改动冲掉。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export type BatchEdit =
    | {kind: 'flip'; axis: 'x' | 'y'}
    | {kind: 'scale'; factor: number}
    /** 按舞台上的距离挪，往右、往下为正（跟属性栏的 X / Y 一个方向）。 */
    | {kind: 'move'; dx: number; dy: number}
    | {kind: 'centre'}
    | {kind: 'recolour'; swap: Swap}
    /** 裁掉四周透明的地方，保留舞台上的位置。 */
    | {kind: 'trim'}
    /** 去除背景；只对位图造型有用。 */
    | {kind: 'cutout'}
    | {kind: 'paste'; nodes: SceneNode[]; centre: Vec};

/** 提示里怎么称呼这次改动。 */
export const editLabel = (edit: BatchEdit): string => {
    switch (edit.kind) {
    case 'flip':
        return edit.axis === 'x' ? t('水平翻转') : t('垂直翻转');
    case 'scale':
        // 语境：改尺寸。裸「缩放」在语言包里是画布的 Zoom。
        return t('缩放', {_: '尺寸'});
    case 'move':
        return t('平移');
    case 'centre':
        return t('旋转中心居中');
    case 'recolour':
        return t('替换颜色');
    case 'trim':
        return t('裁掉空白');
    case 'cutout':
        return t('去除背景');
    case 'paste':
        return t('粘贴');
    default:
        return '';
    }
};

/* 读和写 -------------------------------------------------------------------- */

const targetOf = (targetId: string): Any => engine.vm.runtime.getTargetById(targetId);

const costumeOf = (targetId: string, costumeId: string): Any =>
    targetOf(targetId)?.getCostumeById?.(costumeId) ?? null;

const loadImage = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t('无法打开此位图')));
    image.src = src;
});

/** 造型读成文档；位图就是「一个原位的位图节点」，跟画板打开它时一样。 */
const loadDoc = async (costume: Any): Promise<Doc> => {
    const centre = vec(costume.rotationCenterX ?? 0, costume.rotationCenterY ?? 0);
    if (costume.dataFormat === 'svg') {
        return readSVG(costume.asset?.decodeText?.() ?? '', centre);
    }
    const dataURI: string = costume.asset?.encodeDataURI?.() ?? '';
    const image = await loadImage(dataURI);
    return {
        rotationCentre: vec(
            costume.rotationCenterX ?? image.naturalWidth / 2,
            costume.rotationCenterY ?? image.naturalHeight / 2
        ),
        bitmapResolution: costume.bitmapResolution ?? 1,
        children: [{
            id: 'bitmap',
            kind: 'raster',
            transform: IDENTITY,
            image,
            width: image.naturalWidth,
            height: image.naturalHeight,
            source: {dataURI}
        }]
    };
};

/**
 * 等位图那次写回真正落地。
 *
 * VM 存位图要等 canvas.toBlob，资源是回调里才换上的；不等的话「改之后」记下的还是
 * 旧资源，撤销时那张会被当成「之后又改过」而跳过。零宽高的位图没有 blob、永远等不到
 * 事件，所以有个上限。
 */
const landed = (targetId: string, costumeId: string): Promise<void> => new Promise(resolve => {
    const runtime = engine.vm.runtime;
    let timer = 0;
    const onChange = (tid: string, change: [string, string, Any?]): void => {
        if (tid !== targetId || !Array.isArray(change) || change[0] !== 'update' || change[1] !== costumeId) {
            return;
        }
        done();
    };
    const done = (): void => {
        window.clearTimeout(timer);
        runtime.off('TARGET_COSTUME_CHANGED', onChange);
        resolve();
    };
    timer = window.setTimeout(done, 3000);
    runtime.on('TARGET_COSTUME_CHANGED', onChange);
});

/** 文档写回造型：还是一张原位位图的存 PNG，别的存 SVG。跟画板的 save 同一个判断。 */
const writeDoc = async (targetId: string, costumeId: string, doc: Doc): Promise<void> => {
    const plain = plainBitmap(doc);
    const pixels = plain ? imageDataOf(plain.canvas) : null;
    if (plain && pixels) {
        const wait = landed(targetId, costumeId);
        engine.vm.updateBitmapById(
            targetId, costumeId, pixels,
            plain.rotationCentre.x, plain.rotationCentre.y, plain.resolution,
            {origin: 'batch'}
        );
        await wait;
        return;
    }
    const written = writeSVG(doc);
    engine.vm.updateSvgById(
        targetId, costumeId, written.svg,
        written.rotationCentre.x, written.rotationCentre.y,
        {origin: 'batch'}
    );
};

/* 位图：直接动像素 ----------------------------------------------------------- */

/** 位图造型的那个节点；矢量造型（哪怕里面混着位图）给 null。 */
const plainRaster = (doc: Doc, bitmap: boolean): RasterNode | null => {
    if (!bitmap || doc.children.length !== 1) {
        return null;
    }
    const node = doc.children[0];
    return node.kind === 'raster' ? node : null;
};

const canvasOf = (w: number, h: number): {canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D} | null => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    return ctx ? {canvas, ctx} : null;
};

/** 换上新像素和新的旋转中心，节点留在原位。 */
const withBitmap = (doc: Doc, node: RasterNode, canvas: HTMLCanvasElement, centre: Vec): Doc => ({
    ...doc,
    rotationCentre: centre,
    children: [{...withPixels(node, canvas), transform: IDENTITY}]
});

const flipPixels = (doc: Doc, node: RasterNode, axis: 'x' | 'y'): Doc => {
    const made = canvasOf(node.width, node.height);
    if (!made) {
        return doc;
    }
    const {canvas, ctx} = made;
    ctx.translate(axis === 'x' ? canvas.width : 0, axis === 'y' ? canvas.height : 0);
    ctx.scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1);
    ctx.drawImage(node.image, 0, 0, canvas.width, canvas.height);
    const c = doc.rotationCentre;
    return withBitmap(doc, node, canvas, axis === 'x'
        ? vec(canvas.width - c.x, c.y)
        : vec(c.x, canvas.height - c.y));
};

/**
 * 位图缩放。
 *
 * 整数倍放大用最近邻：像素画放大两倍就该是两倍大的方块，插值会糊成一片。别的比例
 * （缩小、非整数）才平滑，那时候方块本来就保不住。
 */
const scalePixels = (doc: Doc, node: RasterNode, factor: number): Doc => {
    const w = Math.max(1, Math.round(node.width * factor));
    const h = Math.max(1, Math.round(node.height * factor));
    const made = canvasOf(w, h);
    if (!made) {
        return doc;
    }
    const {canvas, ctx} = made;
    const whole = factor >= 1 && Math.abs(factor - Math.round(factor)) < 1e-6;
    ctx.imageSmoothingEnabled = !whole;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(node.image, 0, 0, w, h);
    const c = doc.rotationCentre;
    return withBitmap(doc, node, canvas, vec(c.x * (w / node.width), c.y * (h / node.height)));
};

/** 不透明像素的包围盒，像素坐标；全透明给 null。 */
const opaqueBounds = (node: RasterNode): {x: number; y: number; width: number; height: number} | null => {
    const made = canvasOf(node.width, node.height);
    if (!made) {
        return null;
    }
    made.ctx.drawImage(node.image, 0, 0);
    const {data, width, height} = made.ctx.getImageData(0, 0, made.canvas.width, made.canvas.height);
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(((y * width) + x) * 4) + 3] > 0) {
                x0 = Math.min(x0, x);
                x1 = Math.max(x1, x);
                y0 = Math.min(y0, y);
                y1 = Math.max(y1, y);
            }
        }
    }
    return x1 < 0 ? null : {x: x0, y: y0, width: (x1 - x0) + 1, height: (y1 - y0) + 1};
};

/* 矢量：动顶层节点的变换 ------------------------------------------------------ */

/** 每个顶层节点外面再套一层 m；隐藏的、锁住的一样跟着走 —— 改的是整张造型。 */
const transformAll = (doc: Doc, m: Mat): Doc => ({
    ...doc,
    children: doc.children.map(node => ({...node, transform: compose(m, node.transform)}))
});

/* 一张造型改一遍 -------------------------------------------------------------- */

/**
 * 按 edit 改一份文档；没东西可改（颜色里没有 A、已经居中了）就返回同一份，那张就
 * 不写回 —— 写一次资源就换一次，共用的图还会因此分叉，没改的不该碰。
 */
const applyEdit = (doc: Doc, bitmap: boolean, edit: BatchEdit): Doc => {
    const raster = plainRaster(doc, bitmap);
    const centre = doc.rotationCentre;
    const res = doc.bitmapResolution ?? 1;
    switch (edit.kind) {
    case 'flip':
        if (raster) {
            return flipPixels(doc, raster, edit.axis);
        }
        return transformAll(doc, scaling(edit.axis === 'x' ? -1 : 1, edit.axis === 'y' ? -1 : 1, centre));
    case 'scale':
        if (!(edit.factor > 0) || edit.factor === 1) {
            return doc;
        }
        if (raster) {
            return scalePixels(doc, raster, edit.factor);
        }
        return transformAll(doc, scaling(edit.factor, edit.factor, centre));
    case 'move':
        if (!edit.dx && !edit.dy) {
            return doc;
        }
        if (raster) {
            // 画不动，旋转中心反着挪：高清位图一个舞台单位是 res 个像素。
            return {...doc, rotationCentre: vec(centre.x - (edit.dx * res), centre.y - (edit.dy * res))};
        }
        return transformAll(doc, translation(edit.dx, edit.dy));
    case 'centre': {
        const box = raster ? opaqueBounds(raster) : docBounds(doc);
        if (!box) {
            return doc;
        }
        const next = vec(box.x + (box.width / 2), box.y + (box.height / 2));
        if (Math.abs(next.x - centre.x) < 1e-6 && Math.abs(next.y - centre.y) < 1e-6) {
            return doc;
        }
        return {...doc, rotationCentre: next};
    }
    case 'recolour': {
        if (raster) {
            const done = swapCanvas(canvasFrom(raster), edit.swap);
            return done ? withBitmap(doc, raster, done, centre) : doc;
        }
        return swapDoc(doc, edit.swap);
    }
    case 'paste': {
        if (bitmap) {
            return doc;
        }
        // 复制时那张的旋转中心对到这张的旋转中心。
        const shift = translation(centre.x - edit.centre.x, centre.y - edit.centre.y);
        const made = edit.nodes.map(node => ({...freshIds(node), transform: compose(shift, node.transform)}));
        return {...doc, children: [...doc.children, ...made]};
    }
    default:
        return doc;
    }
};

const canvasFrom = (node: RasterNode): HTMLCanvasElement => {
    const made = canvasOf(node.width, node.height);
    if (!made) {
        return document.createElement('canvas');
    }
    made.ctx.drawImage(node.image, 0, 0, made.canvas.width, made.canvas.height);
    return made.canvas;
};

/* 撤销 ------------------------------------------------------------------------ */

/** 一张造型某一刻的样子：够把它放回去。 */
interface Snap {
    costumeId: string;
    dataFormat: string;
    asset: Any;
    assetId: string;
    rotationCenterX: number;
    rotationCenterY: number;
    bitmapResolution: number;
}

interface Batch {
    label: string;
    before: Snap[];
    after: Snap[];
    /** 造型列表操作（增删、补间、排序）也走同一个栈，不与内容批量修改争 Ctrl+Z。 */
    restore?: (undo: boolean) => void | Promise<void>;
    positions?: Map<string, number>;
}

const snapOf = (costume: Any): Snap => ({
    costumeId: String(costume.id),
    dataFormat: String(costume.dataFormat),
    asset: costume.asset,
    assetId: String(costume.assetId),
    rotationCenterX: costume.rotationCenterX ?? 0,
    rotationCenterY: costume.rotationCenterY ?? 0,
    bitmapResolution: costume.bitmapResolution ?? 1
});

/** 这张现在还是不是 snap 记下的那个样子。 */
const stillIs = (costume: Any, snap: Snap): boolean =>
    !!costume && costume.assetId === snap.assetId &&
    (costume.rotationCenterX ?? 0) === snap.rotationCenterX &&
    (costume.rotationCenterY ?? 0) === snap.rotationCenterY;

/** 按角色分开记；最多记这么多次，再早的丢掉。 */
const HISTORY_MAX = 20;
const history = new Map<string, {undo: Batch[]; redo: Batch[]}>();
const historyListeners = new Set<() => void>();

const historyOf = (targetId: string): {undo: Batch[]; redo: Batch[]} => {
    let h = history.get(targetId);
    if (!h) {
        h = {undo: [], redo: []};
        history.set(targetId, h);
    }
    return h;
};

const announceHistory = (): void => {
    for (const fn of historyListeners) {
        fn();
    }
};

export const onBatchHistory = (fn: () => void): (() => void) => {
    historyListeners.add(fn);
    return () => {
        historyListeners.delete(fn);
    };
};

/**
 * 最近的那一下是不是批量修改。
 *
 * 批量修改常常没碰到画板里开着的那张，画板自己的撤销栈就还在；只按「画板先撤、撤
 * 完了再轮到批量」的话，刚换完一批颜色按 Ctrl+Z，撤掉的却是之前在画布上画的一笔。
 * 所以记一下：刚做完（或刚重做）一批，下一次撤销先给它；刚撤完一批，下一次重做先
 * 给它。画板里又动了一笔就作废（coolBatch），回到画板优先。
 */
let hot: {targetId: string; next: 'undo' | 'redo'} | null = null;

export const batchHot = (targetId: string | null): 'undo' | 'redo' | null =>
    (hot && hot.targetId === targetId ? hot.next : null);

/** 画板里又有了新的一步：批量修改不再是最近的那一下。 */
export const coolBatch = (): void => {
    hot = null;
};

export const canUndoBatch = (targetId: string | null): boolean =>
    !!targetId && (history.get(targetId)?.undo.length ?? 0) > 0;

export const canRedoBatch = (targetId: string | null): boolean =>
    !!targetId && (history.get(targetId)?.redo.length ?? 0) > 0;

/** 画板退回到操作发生时的深度就轮到造型条，不能把更早的画笔也先撤光。 */
export const batchAtBoundary = (targetId: string | null, sheet: string, depth: number, undo: boolean): boolean => {
    if (!targetId) return false;
    const stack = undo ? history.get(targetId)?.undo : history.get(targetId)?.redo;
    const step = stack?.[stack.length - 1];
    const boundary = step?.positions?.get(sheet);
    return boundary !== undefined && (undo ? depth <= boundary : depth >= boundary);
};
export const clearCostumeRedo = (targetId: string | null): void => {
    const h = targetId ? history.get(targetId) : null;
    if (h?.redo.length) {
        h.redo.length = 0;
        announceHistory();
    }
};

/** 把一张放回 snap 的样子，并返回放回之后的样子（位图重新编码过，资源 id 会变）。 */
const putBack = async (targetId: string, snap: Snap): Promise<Snap | null> => {
    if (snap.dataFormat === 'svg') {
        engine.vm.updateSvgById(
            targetId, snap.costumeId, snap.asset?.decodeText?.() ?? '',
            snap.rotationCenterX, snap.rotationCenterY, {origin: 'batch'}
        );
    } else {
        // 字节原样放回：重新编码会把 PNG 里的图层丢掉。
        const image = await loadImage(snap.asset?.encodeDataURI?.() ?? '');
        const made = canvasOf(image.naturalWidth, image.naturalHeight);
        if (!made) {
            return null;
        }
        made.ctx.drawImage(image, 0, 0);
        engine.vm.updateBitmapBytesById(
            targetId, snap.costumeId, snap.asset.data, made.canvas,
            snap.rotationCenterX, snap.rotationCenterY, snap.bitmapResolution, {origin: 'batch'}
        );
    }
    const now = costumeOf(targetId, snap.costumeId);
    return now ? snapOf(now) : null;
};

let busy = false;

/** 正在改的那一批还没做完：别的批量操作先等着。 */
let structureBusy = false;
export const batchBusy = (): boolean => busy || structureBusy;
export const holdCostumeStructure = (): (() => void) => {
    if (batchBusy()) throw new Error(t('上一次批量修改尚未完成'));
    structureBusy = true;
    return () => { structureBusy = false; };
};

/**
 * 攒够一段活再让出主线程一次。
 *
 * 每写回一张，VM 都发一次 targetsUpdate，造型条跟着把整排缩略图重画一遍 —— 一百多张
 * 的角色重画一次要四五十毫秒，比改一张造型本身（十来毫秒）还贵。每张都让一次，一百
 * 二十张要七秒；一次都不让，界面卡死、进度也不动。所以按时间攒：干够 100ms 让一次，
 * 重画次数少一个数量级，界面一直能动。
 */
const slices = (): ((before?: () => void) => Promise<boolean>) => {
    let since = performance.now();
    return async before => {
        if (performance.now() - since < 100) {
            return false;
        }
        before?.();
        await new Promise(resolve => window.setTimeout(resolve, 0));
        since = performance.now();
        return true;
    };
};

/**
 * 从一头换到另一头（撤销是 after → before，重做反过来）。之后又改过的、删掉了的
 * 跳过，说一声跳了几张。
 */
const swapState = async (targetId: string, batch: Batch, undo: boolean): Promise<void> => {
    const from = undo ? batch.after : batch.before;
    const to = undo ? batch.before : batch.after;
    const breathe = slices();
    let skipped = 0;
    for (let i = 0; i < to.length; i++) {
        // eslint-disable-next-line no-await-in-loop
        await breathe();
        const now = costumeOf(targetId, to[i].costumeId);
        if (!stillIs(now, from[i])) {
            skipped++;
            continue;
        }
        // eslint-disable-next-line no-await-in-loop
        const landedAs = await putBack(targetId, to[i]);
        if (landedAs) {
            // 下一次反方向对照用的是「现在真的是什么样」。
            to[i] = landedAs;
        }
    }
    const label = batch.label;
    if (skipped) {
        toast.info(undo
            ? t('已撤销{label}；{skipped} 张在之后被修改过，未处理', {label, skipped})
            : t('已重做{label}；{skipped} 张在之后被修改过，未处理', {label, skipped}));
    } else {
        toast.success(undo ? t('已撤销{label}', {label}) : t('已重做{label}', {label}));
    }
};

const step = async (targetId: string | null, undo: boolean): Promise<boolean> => {
    if (!targetId || batchBusy()) {
        return false;
    }
    const h = history.get(targetId);
    const batch = undo ? h?.undo.pop() : h?.redo.pop();
    if (!h || !batch) {
        return false;
    }
    busy = true;
    try {
        flushEditors();
        if (batch.restore) {
            await batch.restore(undo);
        } else {
            await swapState(targetId, batch, undo);
        }
        (undo ? h.redo : h.undo).push(batch);
        hot = {targetId, next: undo ? 'redo' : 'undo'};
    } catch (err) {
        // 放回原处，别让这一批从历史里凭空消失；已经换回去的那几张下次对照时会被跳过。
        (undo ? h.undo : h.redo).push(batch);
        toast.error((err as Error).message);
    } finally {
        busy = false;
        announceHistory();
    }
    return true;
};

/**
 * 历史别无限长。
 *
 * 每一批都攥着改之前那些造型的资源，一批几百张位图的话就是几十兆；所以除了次数，
 * 张数也封顶，超了先丢最早的那批。角色没了（换了作品、删了角色）的历史顺手清掉。
 */
const HISTORY_COSTUMES = 1500;
const trimHistory = (h: {undo: Batch[]}): void => {
    let total = h.undo.reduce((sum, b) => sum + b.before.length, 0);
    while (h.undo.length > 1 && (h.undo.length > HISTORY_MAX || total > HISTORY_COSTUMES)) {
        total -= h.undo.shift()?.before.length ?? 0;
    }
    for (const id of [...history.keys()]) {
        if (!targetOf(id)) {
            history.delete(id);
        }
    }
};

/** 撤销这个角色上最近一次批量修改；没有可撤的返回 false。 */
export const undoBatch = (targetId: string | null): Promise<boolean> => step(targetId, true);

export const redoBatch = (targetId: string | null): Promise<boolean> => step(targetId, false);

/** 造型条的一次结构操作入栈；只在操作完整落地后调用，撤销/重做本身不再入栈。 */
export const recordCostumeStep = (
    targetId: string, label: string, restore: (undo: boolean) => void | Promise<void>,
    positions = editorHistoryPositions()
): void => {
    const h = historyOf(targetId);
    h.undo.push({label, before: [], after: [], restore, positions});
    h.redo.length = 0;
    trimHistory(h);
    hot = {targetId, next: 'undo'};
    announceHistory();
};

/* 入口 ------------------------------------------------------------------------ */

/**
 * 按 edit 改这几张造型（造型 id）。
 *
 * 一张一张来，攒够一段就让出一次主线程（见 slices）：几百张的时候界面不至于卡死，
 * 进度也跟得上。
 * 超过几张才显示进度，一两张一闪而过的「正在…」只是噪音。
 *
 * @returns 改了几张、跳过几张（位图不能贴图形、颜色里没有 A…）。
 */
export const editCostumes = async (
    targetId: string, costumeIds: string[], edit: BatchEdit
): Promise<{changed: number; skipped: number}> => {
    if (batchBusy()) {
        toast.info(t('上一次批量修改尚未完成'));
        return {changed: 0, skipped: 0};
    }
    if (edit.kind === 'trim' && !canEdit('edit.costumes')) {
        toast.error(t('没有编辑造型的权限'));
        return {changed: 0, skipped: costumeIds.length};
    }
    busy = true;
    const label = editLabel(edit);
    const batch: Batch = {label, before: [], after: [], positions: editorHistoryPositions()};
    const showProgress = costumeIds.length > 6;
    const progress = showProgress ? toast.loading(t('{label} {i} / {n}', {label, i: 0, n: costumeIds.length})) : 0;
    let changed = 0;
    let skipped = 0;
    /** 贴图形时跳过的位图：它们不是「不用改」，是贴不进去。 */
    let bitmaps = 0;
    let failed: string | null = null;
    const breathe = slices();
    try {
        flushEditors();
        for (let i = 0; i < costumeIds.length; i++) {
            const costume = costumeOf(targetId, costumeIds[i]);
            if (!costume) {
                skipped++;
                continue;
            }
            if (edit.kind === 'paste' && costume.dataFormat !== 'svg') {
                bitmaps++;
                continue;
            }
            // 动图 / 视频不是一张图：按位图改一遍再存，就只剩第一帧了。批量修改不碰它们。
            // 立体造型的图是照着形体画出来的，改了也留不住。
            if (mediaKindOfCostume(costume) || costume.solid) {
                skipped++;
                continue;
            }
            try {
                if (edit.kind === 'trim') {
                    // 瓦片集的格子从左上角数；界面造型的尺寸也有意义，自动裁剪都不碰。
                    const target = targetById(targetId) ?? targetOf(targetId);
                    if (costume.gandiUI || costume.broken || costume.assetUnInit ||
                        isSheet(target, costume) || isSheet(targetOf(targetId), costume) ||
                        (costume.dataFormat !== 'svg' && !isBitmapCostume(costume))) {
                        skipped++;
                        continue;
                    }
                    if (costume.dataFormat === 'svg') {
                        const before = snapOf(costume);
                        const text: string = costume.asset?.decodeText?.() ?? '';
                        // eslint-disable-next-line no-await-in-loop
                        const trimmed = await trimVector(text, costume.rotationCenterX, costume.rotationCenterY);
                        const now = costumeOf(targetId, before.costumeId);
                        if (trimmed && stillIs(now, before) && canEdit('edit.costumes')) {
                            engine.vm.updateSvgById(
                                targetId, before.costumeId, trimmed.svg, trimmed.x, trimmed.y, {origin: 'batch'}
                            );
                            const after = costumeOf(targetId, before.costumeId);
                            if (after) {
                                batch.before.push(before);
                                batch.after.push(snapOf(after));
                                changed++;
                            } else {
                                skipped++;
                            }
                        } else {
                            skipped++;
                        }
                        // eslint-disable-next-line no-await-in-loop
                        await breathe(showProgress
                            ? () => toast.loading(t('{label} {i} / {n}', {label, i: i + 1, n: costumeIds.length}), {id: progress})
                            : undefined);
                        continue;
                    }
                }
                if (edit.kind !== 'paste' && isBitmapCostume(costume)) {
                    // 位图造型一层一层地改，图层都留着。
                    const before = snapOf(costume);
                    // eslint-disable-next-line no-await-in-loop
                    if (await editBitmapCostume(targetId, costume, edit)) {
                        batch.before.push(before);
                        batch.after.push(snapOf(costumeOf(targetId, before.costumeId)));
                        changed++;
                    } else {
                        skipped++;
                    }
                    continue;
                }
                const bitmap = costume.dataFormat !== 'svg';
                // eslint-disable-next-line no-await-in-loop
                const doc = await loadDoc(costume);
                const next = applyEdit(doc, bitmap, edit);
                if (next === doc) {
                    skipped++;
                } else {
                    const before = snapOf(costume);
                    // eslint-disable-next-line no-await-in-loop
                    await writeDoc(targetId, before.costumeId, next);
                    const after = costumeOf(targetId, before.costumeId);
                    if (after) {
                        batch.before.push(before);
                        batch.after.push(snapOf(after));
                        changed++;
                    }
                }
            } catch (err) {
                failed = (err as Error).message;
                skipped++;
            }
            // 进度只在让出主线程的那一下之前改：改了也要等那一下才画得出来。
            // eslint-disable-next-line no-await-in-loop
            await breathe(showProgress
                ? () => toast.loading(t('{label} {i} / {n}', {label, i: i + 1, n: costumeIds.length}), {id: progress})
                : undefined);
        }
    } finally {
        busy = false;
        if (changed) {
            const h = historyOf(targetId);
            h.undo.push(batch);
            h.redo.length = 0;
            trimHistory(h);
            hot = {targetId, next: 'undo'};
            announceHistory();
        }
    }
    let said: string;
    if (failed) {
        said = t('{label}：已修改 {changed} 张，{skipped} 张未修改（{failed}）', {label, changed, skipped, failed});
    } else if (bitmaps) {
        said = t('{label}：已修改 {changed} 张，{bitmaps} 张位图无法贴图形', {label, changed, bitmaps});
    } else if (!changed) {
        said = edit.kind === 'recolour' ? t('所选造型中没有此颜色') : edit.kind === 'cutout' ? t('没有认出背景，可以打开造型用「抠图」工具涂几笔') : t('{label}：无需修改', {label});
    } else if (skipped) {
        said = edit.kind === 'recolour'
            ? t('{label}：已修改 {changed} 张，{skipped} 张不含此颜色', {label, changed, skipped})
            : t('{label}：已修改 {changed} 张，{skipped} 张无需修改', {label, changed, skipped});
    } else {
        said = t('{label}：已修改 {changed} 张', {label, changed});
    }
    const kind = failed || bitmaps ? 'warn' : changed ? 'success' : 'info';
    toast[kind](said, showProgress ? {id: progress} : undefined);
    return {changed, skipped: skipped + bitmaps};
};

/**
 * 这几张造型用到的颜色，分量大的在前 —— 替换颜色的面板拿它当「从哪个颜色换」的
 * 候选，比拿吸管去画布上找快。
 */
export const coloursOf = async (targetId: string, costumeIds: string[]): Promise<Palette[]> => {
    const out: Palette[] = [];
    for (const id of costumeIds) {
        const costume = costumeOf(targetId, id);
        if (!costume) {
            continue;
        }
        try {
            // eslint-disable-next-line no-await-in-loop
            const doc = await loadDoc(costume);
            const raster = plainRaster(doc, costume.dataFormat !== 'svg');
            out.push(raster ? normalised(pixelPalette(canvasFrom(raster))) : docPalette(doc));
        } catch {
            // 读不出来的那张不提供颜色，不耽误别的。
        }
    }
    return out;
};
