import {replaceColour, toHex} from '../model/colour';
import {BitmapDoc, Layer, flattenDoc} from '../model/doc';
import {Surface, SurfaceEdit} from '../model/surface';
import {BitmapSession} from '../ui/session';
import {Costume, RESOLUTION, encode, encodeNow, loadImage, openCostume, sheetArea, shoot} from './costume';
import {CutResult, isPlain} from '../model/cutout';
import {heavy} from './heavy';
import {smartState, smartSubject} from './smart';
import type {BatchEdit} from '@/paint/batchCostumes';
import {trimDoc} from '../model/extent';
import {canEdit} from '@/collab/session';
import {engine, targetById} from '@/vm/engine';

/**
 * 造型条上的批量修改，落到位图造型上。
 *
 * 一层一层地改，图层结构留着；规则和矢量那边一样，都以旋转中心为准。
 */

/** 对每个像素层做同一件事；一个像素都没变时是 null。 */
const everySurface = (doc: BitmapDoc, change: (pixels: Uint8ClampedArray) => void): BitmapDoc | null => {
    let any = false;
    const box = {x: 0, y: 0, width: doc.width, height: doc.height};
    const walk = (layers: readonly Layer[]): Layer[] => layers.map(layer => {
        if (layer.kind === 'group') {
            return {...layer, children: walk(layer.children)};
        }
        if (layer.kind !== 'paint') {
            return layer;
        }
        const before = layer.surface.read(box);
        const pixels = before.slice();
        change(pixels);
        if (pixels.every((v, i) => v === before[i])) {
            return layer;
        }
        any = true;
        const surface = new Surface(doc.width, doc.height);
        const edit = new SurfaceEdit(surface);
        edit.write(box, pixels);
        edit.commit();
        return {...layer, surface, text: undefined};
    });
    const layers = walk(doc.layers);
    return any ? {...doc, layers} : null;
};

const apply = (doc: BitmapDoc, edit: BatchEdit): BitmapDoc | null => {
    const {centre, cell} = doc;
    // 一个舞台单位是几格。
    const unit = RESOLUTION / cell;
    switch (edit.kind) {
    case 'flip': {
        const session = new BitmapSession(doc);
        session.flipCanvas(edit.axis === 'x');
        return session.state.doc;
    }
    case 'scale': {
        if (!(edit.factor > 0) || edit.factor === 1) {
            return null;
        }
        if (doc.pixel) {
            // 像素画优先改每格多大：格子数不变，画面一点不损失。
            const next = cell * edit.factor;
            if (Number.isInteger(next)) {
                return {...doc, cell: next};
            }
        }
        const session = new BitmapSession(doc);
        const size = (n: number): number => Math.min(8192, Math.max(1, Math.round(n * edit.factor)));
        session.resizeImage(size(doc.width), size(doc.height));
        return session.state.doc;
    }
    case 'move':
        // 画不动，旋转中心反着挪。
        return edit.dx || edit.dy ? {...doc, centre: {x: centre.x - (edit.dx * unit), y: centre.y - (edit.dy * unit)}} : null;
    case 'centre': {
        const session = new BitmapSession(doc);
        session.settle();
        const {canvas, at} = shoot(doc, session.canvas);
        const next = {x: at.x + (canvas.width / cell / 2), y: at.y + (canvas.height / cell / 2)};
        return Math.abs(next.x - centre.x) < 1e-6 && Math.abs(next.y - centre.y) < 1e-6 ? null : {...doc, centre: next};
    }
    case 'recolour': {
        const {from, to, tolerance} = edit.swap;
        const change = (pixels: Uint8ClampedArray): void =>
            replaceColour(pixels, null, [from.r, from.g, from.b], [to.r, to.g, to.b], tolerance);
        const next = everySurface(doc, change);
        // 锁定的调色板上那个颜色也要跟着换，不然下一笔又被收回原来的颜色。
        return next && {...next, palette: next.palette.map(c => (
            c === toHex(from.r, from.g, from.b) ? toHex(to.r, to.g, to.b) : c
        ))};
    }
    default:
        return null;
    }
};

/** 去背景：看叠好的样子认主体，每一层都按它去。认不出主体就不动。 */
const withoutGround = async (doc: BitmapDoc): Promise<BitmapDoc | null> => {
    const {width, height, pixel} = doc;
    const flat = flattenDoc(doc);
    const byColour = (): Promise<CutResult> => heavy({type: 'cut', input: {
        pixels: flat, width, height, area: null, marks: null,
        options: {power: 50, edge: pixel ? 0 : Math.max(2, Math.round(Math.max(width, height) / 300)), holes: false, pixel}
    }});
    const smart = async (): Promise<CutResult> => {
        const found = await smartSubject({pixels: flat, width, height});
        return {mask: found, found: found.some(v => v >= 128), pixels: await heavy({type: 'unmix', pixels: flat, mask: found, width, height})};
    };
    // 下载过识别模型的，照片交给它；纯色背景按颜色更准。
    const {mask, pixels: clean, found} = await (smartState().status === 'ready' && !pixel && !isPlain({pixels: flat, width, height}) ? smart().catch(byColour) : byColour());
    if (!found) {
        return null;
    }
    const [only] = doc.layers;
    const single = doc.layers.length === 1 && only.kind === 'paint' && !only.mask && !only.effects?.length && only.blend === 'normal' && only.opacity === 1;
    return everySurface(doc, pixels => mask.forEach((v, i) => {
        const p = i * 4;
        if (v === 0) {
            pixels.fill(0, p, p + 4);
        } else if (v < 255) {
            // 只有一层时顺带去掉边上渗进来的背景色；好几层分不清是谁的颜色。
            if (single) pixels.set(clean.subarray(p, p + 3), p);
            pixels[p + 3] = Math.round(pixels[p + 3] * v / 255);
        }
    }));
};

/** 存着的那张位图有多大；不知道就是 null。 */
const storedSize = async (costume: Costume): Promise<[number, number] | null> => {
    const data: Uint8Array | undefined = costume.asset?.data;
    if (data && data.length >= 24 && data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71) {
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        return [view.getUint32(16), view.getUint32(20)];
    }
    const uri = costume.asset?.encodeDataURI?.();
    if (!uri) {
        return null;
    }
    const image = await loadImage(uri);
    return [image.naturalWidth, image.naturalHeight];
};

/** 裁掉位图造型四周的空白，保留图层；压缩图层源，真正减少存储空间。 */
const trimBitmapCostume = async (targetId: string, costume: Costume): Promise<boolean> => {
    const id = String(costume.id);
    const target = engine.vm.runtime.getTargetById(targetId);
    const original = target?.getCostumeById?.(id);
    const assetId = costume.assetId;
    const x = costume.rotationCenterX;
    const y = costume.rotationCenterY;
    const doc = await openCostume(costume);
    const next = trimDoc(doc);
    const box = Surface.from(flattenDoc(next), next.width, next.height).bounds();
    if (!box) {
        return false;
    }
    if (next === doc) {
        // 编辑用的画布已经贴边，但存着的图可能还带着透明边。
        const size = await storedSize(costume);
        if (!size || (size[0] <= box.width * doc.cell && size[1] <= box.height * doc.cell)) {
            return false;
        }
    }
    const session = new BitmapSession({...next, selection: null});
    session.settle();
    const shot = shoot(session.state.doc, session.canvas);
    const bytes = await encode(session.state.doc, shot);
    const now = engine.vm.runtime.getTargetById(targetId)?.getCostumeById?.(id);
    if (!original || !now || now.assetId !== assetId || now.rotationCenterX !== x || now.rotationCenterY !== y ||
        !canEdit('edit.costumes')) {
        return false;
    }
    engine.vm.updateBitmapBytesById(
        targetId, id, bytes, shot.canvas, shot.centre.x, shot.centre.y, RESOLUTION,
        {origin: 'batch'}
    );
    return true;
};

/** 改了返回 true；没东西可改（颜色里没有、已经居中了）就不写回。 */
export const editBitmapCostume = async (targetId: string, costume: Costume, edit: BatchEdit): Promise<boolean> => {
    if (edit.kind === 'trim') {
        return trimBitmapCostume(targetId, costume);
    }
    const doc = await openCostume(costume);
    const next = edit.kind === 'cutout' ? await withoutGround(doc) : apply(doc, edit);
    if (!next) {
        return false;
    }
    const session = new BitmapSession({...next, selection: null});
    session.settle();
    const area = sheetArea(targetById(targetId), costume, doc);
    // 只换颜色时图还是那一块；翻转、缩放过就整张都算。
    const shot = shoot(session.state.doc, session.canvas, area && (edit.kind === 'recolour' || edit.kind === 'move' || edit.kind === 'cutout' ? area :
        {x: 0, y: 0, width: next.width, height: next.height}));
    engine.vm.updateBitmapBytesById(
        targetId, String(costume.id), encodeNow(session.state.doc, shot), shot.canvas, shot.centre.x, shot.centre.y, RESOLUTION,
        {origin: 'batch'}
    );
    return true;
};
