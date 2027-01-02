import {paletteFrom} from '../model/colour';
import {BitmapDoc, PaintLayer, flattenDoc, paintLayer} from '../model/doc';
import {PALETTES} from '../model/palette';
import {Point} from '../model/select';
import {Box, Surface} from '../model/surface';
import {embedSource, isFlat, packNow, packSource, readSource} from './source';
import {engine} from '@/vm/engine';
import {t} from '@/i18n/core';

/** 造型 ↔ 位图文档。造型一律是分辨率 2 的 PNG（一个舞台单位两个像素），图层源在 PNG 里，见 source.ts。 */

/** 造型记录是 VM 的活对象，没有类型。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Costume = any;

export const RESOLUTION = 2;

export const blankDoc = (pixel: boolean, width = pixel ? 48 : 720, height = width): BitmapDoc => {
    const layer = paintLayer(t('{name} 1', {name: t('图层', {_: '位图'})}), new Surface(width, height));
    return {
        width, height, pixel, layers: [layer], active: layer.id,
        // 一格 4 个舞台单位：48 格的像素画在舞台上是 192 大小，看得清。
        cell: pixel ? 4 * RESOLUTION : 1,
        palette: pixel ? PALETTES[0].colours : [], centre: {x: width / 2, y: height / 2}
    };
};

const contextOf = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) {
        throw new Error(t('浏览器没有给出画布，可能是内存不够'));
    }
    return ctx;
};

export const canvasOf = (width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
};

export const pixelsOf = (image: CanvasImageSource, width: number, height: number): Uint8ClampedArray => {
    const ctx = contextOf(canvasOf(width, height));
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
};

export const loadImage = (url: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t('无法打开此位图')));
    image.src = url;
});

/** 这张造型归位图编辑器管：不是矢量，也不是会动的。 */
export const isBitmapCostume = (costume: Costume): boolean =>
    ['png', 'jpg', 'jpeg', 'bmp'].includes(String(costume?.dataFormat ?? '').toLowerCase()) && !costume?.gandiUI && !costume?.solid;

/** 每 f × f 个像素都一个颜色时的 f；不是放大过的图就是 1。 */
const blocksOf = (data: Uint8ClampedArray, width: number, height: number): number => {
    const from = new Uint32Array(data.buffer, data.byteOffset, width * height);
    return [16, 12, 10, 8, 6, 5, 4, 3, 2].find(f => {
        if (width % f || height % f) {
            return false;
        }
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (from[(y * width) + x] !== from[((y - (y % f)) * width) + x - (x % f)]) {
                    return false;
                }
            }
        }
        return true;
    }) ?? 1;
};

/** 颜色少、格子又大又齐的，是别处放大过的像素画：按格子打开才好接着画。 */
const looksPixel = (data: Uint8ClampedArray, width: number, height: number): boolean => {
    const colours = new Set(new Uint32Array(data.buffer, data.byteOffset, width * height));
    return Math.min(width, height) >= 8 && Math.max(width, height) <= 256 && colours.size > 2 && colours.size <= 64;
};

interface Read {
    doc: BitmapDoc;
    /** 图层源里带着整张画布；没有就是只有一张图，画布等于图。 */
    known: boolean;
}

const readImage = async (bytes: Uint8Array | null, url: string): Promise<Read> => {
    const source = bytes ? await readSource(bytes) : null;
    if (source && !source.flat) {
        return {doc: source.doc, known: true};
    }
    const image = await loadImage(url);
    const width = Math.max(1, image.naturalWidth);
    const height = Math.max(1, image.naturalHeight);
    if (source?.flat) {
        const {doc, flat} = source;
        const [w, h] = [Math.max(1, Math.round(width / doc.cell)), Math.max(1, Math.round(height / doc.cell))];
        const surface = new Surface(doc.width, doc.height);
        const placed = Surface.from(pixelsOf(image, w, h), w, h);
        const box = placed.bounds();
        if (box) {
            const at = {...box, x: box.x + flat.x, y: box.y + flat.y};
            Surface.from(place(placed.read(box), at, doc.width, doc.height), doc.width, doc.height)
                .tiles.forEach((tile, key) => surface.tiles.set(key, tile));
        }
        return {known: true, doc: {...doc, layers: [{...doc.layers[0], surface} as PaintLayer]}};
    }
    const full = pixelsOf(image, width, height);
    const cell = blocksOf(full, width, height);
    const [w, h] = [width / cell, height / cell];
    const data = cell > 1 ? pixelsOf(image, w, h) : full;
    const pixel = cell > 2 && looksPixel(data, w, h);
    const k = pixel || cell === 2 ? cell : 1;
    const [dw, dh] = [width / k, height / k];
    const layer = paintLayer(t('{name} 1', {name: t('图层', {_: '位图'})}), Surface.from(k === 1 ? full : data, dw, dh));
    return {known: false, doc: {
        width: dw, height: dh, pixel, layers: [layer], active: layer.id, cell: k,
        palette: pixel ? paletteFrom(data, 64) : [], centre: {x: dw / 2, y: dh / 2}
    }};
};

export const openCostume = async (costume: Costume): Promise<BitmapDoc> => {
    const {doc, known} = await readImage(costume.asset?.data ?? null, costume.asset?.encodeDataURI?.() ?? '');
    if (known) {
        return doc;
    }
    const {rotationCenterX: x, rotationCenterY: y} = costume;
    return {
        ...doc, centre: {x: x === undefined ? doc.centre.x : x / doc.cell, y: y === undefined ? doc.centre.y : y / doc.cell},
        // 分辨率 1 的老位图：存的时候每个像素放大成两个，舞台上大小不变。
        cell: doc.cell * (costume.bitmapResolution === 1 ? RESOLUTION : 1)
    };
};

/** 打开嵌在别处的一张图。centre 不是旋转中心，是图的左上角在画布的哪里。 */
export const openImage = async (bytes: Uint8Array | null, url: string): Promise<BitmapDoc> => {
    const {doc, known} = await readImage(bytes, url);
    let centre = {x: 0, y: 0};
    if (known) {
        // 从位图造型导出来的图裁过边，画布比图大：找回图在哪。
        const image = await loadImage(url);
        const box = image.naturalWidth === doc.width * doc.cell && image.naturalHeight === doc.height * doc.cell ? null :
            Surface.from(flattenDoc(doc), doc.width, doc.height).bounds();
        centre = box ? {x: box.x, y: box.y} : centre;
    }
    return {...doc, centre};
};

const place = (data: Uint8ClampedArray, box: Box, width: number, height: number): Uint8ClampedArray => {
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y++) {
        const x0 = Math.max(0, box.x);
        const x1 = Math.min(width, box.x + box.width);
        if (x1 > x0) {
            const from = (((y - box.y) * box.width) + x0 - box.x) * 4;
            out.set(data.subarray(from, from + ((x1 - x0) * 4)), ((y * width) + x0) * 4);
        }
    }
    return out;
};

/** 存出去的那张图：裁到有内容的范围、放大到舞台用的大小。 */
export interface Shot {
    canvas: HTMLCanvasElement;
    centre: Point;
    /** 图的左上角在画布的哪里。 */
    at: Point;
}

/** 这张造型是不是某套瓦片集的图。 */
export const isSheet = (target: Costume, costume: Costume): boolean => Boolean(target?.sprite?.tilemap?.tilesets?.some(
    (set: {costumeId?: string | null; costumeName?: string | null}) => (set.costumeId ? set.costumeId === costume?.id : set.costumeName === costume?.name)));

/**
 * 瓦片集的图占画布的哪一块；不是瓦片集的图就是 null。
 *
 * 切格从图的左上角数，存的时候裁掉透明边，地图上的瓦片会全部错位，所以要按原来那一块存。
 * 用不随画布变化的坐标。doc 和造型记录要是同一份内容。
 */
export const sheetArea = (target: Costume, costume: Costume, doc: BitmapDoc): Box | null => {
    if (!isSheet(target, costume) || !Array.isArray(costume.size)) {
        return null;
    }
    const {cell, centre, origin = {x: 0, y: 0}} = doc;
    return {
        x: Math.round(centre.x - (costume.rotationCenterX / cell)) - origin.x, y: Math.round(centre.y - (costume.rotationCenterY / cell)) - origin.y,
        width: Math.max(1, Math.round(costume.size[0] / cell)), height: Math.max(1, Math.round(costume.size[1] / cell))
    };
};

/** flat 是叠好的整张画面（BitmapSession.canvas）。area 给了就按这一块存，不裁透明边，见 sheetArea。 */
export const shoot = (doc: BitmapDoc, flat: HTMLCanvasElement, area: Box | null = null): Shot => {
    const {width, height, cell, centre} = doc;
    // 舞台按图的四边算碰到边缘，留一圈透明会差出去；空画布留一格。
    const {x: ox, y: oy} = doc.origin ?? {x: 0, y: 0};
    const box = area ? {...area, x: area.x + ox, y: area.y + oy} : Surface.from(contextOf(flat).getImageData(0, 0, width, height).data, width, height).bounds() ??
        {x: Math.floor(width / 2), y: Math.floor(height / 2), width: 1, height: 1};
    const canvas = canvasOf(box.width * cell, box.height * cell);
    const ctx = contextOf(canvas);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(flat, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
    return {canvas, at: {x: box.x, y: box.y}, centre: {x: (centre.x - box.x) * cell, y: (centre.y - box.y) * cell}};
};

export const encode = async (doc: BitmapDoc, shot: Shot): Promise<Uint8Array> => {
    // 两样都在这一刻开始取像素，之后接着画不影响。
    const source = packSource(doc, isFlat(doc) ? shot.at : null);
    const blob = await new Promise<Blob | null>(done => {
        shot.canvas.toBlob(done, 'image/png');
    });
    if (!blob) {
        throw new Error(t('图片编码失败，可能是画布太大'));
    }
    return embedSource(new Uint8Array(await blob.arrayBuffer()), await source);
};

/** 整张画布放大到存盘的大小，不裁边。嵌在矢量造型里的图、图片文件用：它们的尺寸有意义。 */
export const whole = (doc: BitmapDoc, flat: HTMLCanvasElement): HTMLCanvasElement => {
    const canvas = canvasOf(doc.width * doc.cell, doc.height * doc.cell);
    const ctx = contextOf(canvas);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(flat, 0, 0, canvas.width, canvas.height);
    return canvas;
};

export const bytesOfURI = (url: string): Uint8Array | null => {
    try {
        return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0));
    } catch {
        return null;
    }
};

const uriOf = (png: Uint8Array): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([png as BlobPart], {type: 'image/png'}));
});

const START = {x: 0, y: 0};
export const encodeWhole = async (doc: BitmapDoc, canvas: HTMLCanvasElement): Promise<string> =>
    uriOf(await encode(doc, {canvas, centre: START, at: START}));

export const encodeWholeNow = (doc: BitmapDoc, canvas: HTMLCanvasElement): string => {
    const png = encodeNow(doc, {canvas, centre: START, at: START});
    let text = '';
    for (let i = 0; i < png.length; i += 8192) {
        text += String.fromCharCode(...png.subarray(i, i + 8192));
    }
    return `data:image/png;base64,${btoa(text)}`;
};

/** 当场编码完：关窗口、存作品前用。比 encode 慢、文件大一些，之后会再存一份压缩好的。 */
export const encodeNow = (doc: BitmapDoc, shot: Shot): Uint8Array => {
    const png = bytesOfURI(shot.canvas.toDataURL('image/png')) as Uint8Array;
    return embedSource(png, packNow(doc, isFlat(doc) ? shot.at : null));
};

/** 做成一条还没进角色的造型记录，交给 vm.addCostume。 */
export const costumeFrom = (doc: BitmapDoc, flat: HTMLCanvasElement, name: string): Costume => {
    const shot = shoot(doc, flat);
    const {storage} = engine;
    const asset = storage.createAsset(storage.AssetType.ImageBitmap, 'png', encodeNow(doc, shot), null, true);
    return {
        name, dataFormat: 'png', asset, assetId: asset.assetId, md5: `${asset.assetId}.png`, bitmapResolution: RESOLUTION,
        rotationCenterX: shot.centre.x, rotationCenterY: shot.centre.y
    };
};
