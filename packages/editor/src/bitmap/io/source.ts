import {BLENDS, Blend} from '../model/blend';
import {Adjust, applyAdjust} from '../model/adjust';
import {BitmapDoc, Layer, TextSpec, findLayer, flattenDoc} from '../model/doc';
import {Effect, applyEffects, reachOf} from '../model/effects';
import {Point} from '../model/select';
import {Quad, isConvex} from '../model/transform';
import {Surface, TILE_PIXELS} from '../model/surface';

/**
 * 图层源：把整份文档塞进造型那张 PNG 自己的附加数据块里。
 *
 * 造型仍是一张普通 PNG，舞台、Scratch、资源库、协作、版本历史都不用知道有图层这回事。
 * 块名 gdLR 按 PNG 规范的大小写约定：可忽略、私有、「改了像素就不该照抄」——
 * 守规矩的软件另存时会把它丢掉。不守规矩的照抄了旧块，靠像素数据的校验和认出来，以图为准。
 *
 * 作品会互相传，所以读的时候每一项都当不可信的输入检查；有一处不对就当没有图层源。
 */

const CHUNK = 'gdLR';
const VERSION = 1;
const MAX_SIDE = 8192;
const MAX_LAYERS = 512;
const MAX_DEPTH = 16;
/** 解压后的上限，防止一张小图撑爆内存。 */
const MAX_UNPACKED = 1024 * 1024 * 1024;

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return c >>> 0;
});

const crcOf = (bytes: Uint8Array, from = 0): number => {
    let c = ~from >>> 0;
    for (let i = 0; i < bytes.length; i++) {
        c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    }
    return ~c >>> 0;
};

interface Chunk {
    type: string;
    /** 整块在文件里的起止，含长度和校验。 */
    start: number;
    end: number;
    body: Uint8Array;
}

/** 不是 PNG、或者块长对不上时是 null。 */
const chunksOf = (png: Uint8Array): Chunk[] | null => {
    if (SIGNATURE.some((byte, i) => png[i] !== byte)) {
        return null;
    }
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const out: Chunk[] = [];
    for (let at = 8; at + 12 <= png.length;) {
        const length = view.getUint32(at);
        const end = at + 12 + length;
        if (end > png.length) {
            return null;
        }
        const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
        out.push({type, start: at, end, body: png.subarray(at + 8, at + 8 + length)});
        if (type === 'IEND') {
            return out;
        }
        at = end;
    }
    return null;
};

/** 图像数据的校验和：图层源是不是和这张图同一次存的。 */
const imageCrc = (chunks: Chunk[]): number =>
    chunks.reduce((crc, chunk) => (chunk.type === 'IDAT' ? crcOf(chunk.body, crc) : crc), 0);

const pump = async (
    bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number
): Promise<Uint8Array> => {
    const reader = new Blob([bytes as BlobPart]).stream()
        .pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const {done, value} = await reader.read();
        if (done) {
            break;
        }
        size += value.length;
        if (size > limit) {
            void reader.cancel();
            throw new Error('layer source too large');
        }
        parts.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
};

/** 图层在文件里的样子：像素按 tiles 的顺序排在后面。 */
interface Saved {
    [key: string]: unknown;
    tiles?: number[];
    maskTiles?: number[];
    children?: Saved[];
}

/** 只有一层、什么都没设过：像素就是 PNG 里那些，图层源里只记画布多大，不再存一份像素。 */
export const isFlat = (doc: BitmapDoc): boolean => {
    const [layer] = doc.layers;
    return !(doc.layers.length !== 1 || layer.kind !== 'paint' ||
        Boolean(layer.mask || layer.effects?.length || layer.text || layer.tag) ||
        !layer.visible || layer.locked || layer.opacity !== 1 || layer.blend !== 'normal' || layer.keepAlpha);
};

/** 连着一样的像素收成一对数。画稿里大片是空的、纯色的，收完再压快得多，来不及压时也不至于太大。 */
const squeeze = (tiles: readonly Uint8ClampedArray[]): Uint8Array => {
    const out = new Uint32Array(tiles.length * (TILE_PIXELS + 2));
    let o = 0;
    for (const tile of tiles) {
        const from = new Uint32Array(tile.buffer, tile.byteOffset, TILE_PIXELS);
        for (let i = 0; i < TILE_PIXELS;) {
            let run = 1;
            while (i + run < TILE_PIXELS && from[i + run] === from[i]) {
                run++;
            }
            if (run >= 3) {
                out[o++] = (run | REPEAT) >>> 0;
                out[o++] = from[i];
                i += run;
                continue;
            }
            const head = o++;
            const start = i;
            while (i < TILE_PIXELS && !(i + 2 < TILE_PIXELS && from[i] === from[i + 1] && from[i] === from[i + 2])) {
                out[o++] = from[i++];
            }
            out[head] = i - start;
        }
    }
    return new Uint8Array(out.buffer, 0, o * 4);
};
const REPEAT = 0x80000000;

const expand = (words: Uint32Array): (() => Uint8ClampedArray) => {
    let at = 0;
    return () => {
        const tile = new Uint32Array(TILE_PIXELS);
        for (let i = 0; i < TILE_PIXELS;) {
            need(at + 1 < words.length);
            const head = words[at++];
            const run = head & 0x7fffffff;
            need(run > 0 && i + run <= TILE_PIXELS);
            if (head >= REPEAT) {
                tile.fill(words[at++], i, i + run);
            } else {
                need(at + run <= words.length);
                tile.set(words.subarray(at, at + run), i);
                at += run;
            }
            i += run;
        }
        return new Uint8ClampedArray(tile.buffer);
    };
};

/**
 * 整份文档打包，不压缩、当场返回：关窗口、存作品那一刻等不了异步。第一个字节说后面压没压。
 *
 * flat 给了就只存画布和设置，像素看 PNG；它是 PNG 左上角在画布上的位置。
 */
export const packNow = (doc: BitmapDoc, flat: Point | null = null): Uint8Array => {
    const tiles: Uint8ClampedArray[] = [];
    const keep = (surface: Surface): number[] => {
        tiles.push(...surface.tiles.values());
        return [...surface.tiles.keys()];
    };
    const save = (layer: Layer): Saved => {
        const {mask, ...rest} = layer as Layer & {children?: undefined};
        const saved: Saved = {...rest, ...(mask ? {maskTiles: keep(mask)} : {})};
        if (layer.kind === 'group') {
            saved.children = layer.children.map(save);
        } else if (layer.kind === 'paint') {
            delete saved.surface;
            saved.tiles = flat ? [] : keep(layer.surface);
        }
        return saved;
    };
    const {width, height, pixel, indexed, cell, active, palette, centre, origin, lines, planes, era, seen} = doc;
    const head = new TextEncoder().encode(JSON.stringify(
        {width, height, pixel, indexed, cell, active, palette, centre, origin, lines, planes, era, seen, flat, layers: doc.layers.map(save)}
    ));
    const body = squeeze(tiles);
    const raw = new Uint8Array(5 + head.length + body.length);
    new DataView(raw.buffer).setUint32(1, head.length);
    raw.set(head, 5);
    raw.set(body, 5 + head.length);
    return raw;
};

/** 同 packNow，再压一遍。调用的那一刻就把像素抄下来，之后接着画不影响这一份。 */
export const packSource = async (doc: BitmapDoc, flat: Point | null = null): Promise<Uint8Array> => {
    const raw = packNow(doc, flat);
    const small = await pump(raw.subarray(1), new CompressionStream('deflate'), Infinity);
    const out = new Uint8Array(1 + small.length);
    out[0] = 1;
    out.set(small, 1);
    return out;
};

/** 把打包好的图层源放进 PNG；原来有的换掉。source 给 null 就是去掉（发布时瘦身用）。 */
export const embedSource = (png: Uint8Array, source: Uint8Array | null): Uint8Array => {
    const chunks = chunksOf(png);
    if (!chunks) {
        return png;
    }
    const parts: Uint8Array[] = [png.subarray(0, 8)];
    for (const chunk of chunks) {
        if (chunk.type === CHUNK) {
            continue;
        }
        if (chunk.type === 'IEND' && source) {
            const block = new Uint8Array(17 + source.length);
            const view = new DataView(block.buffer);
            view.setUint32(0, 5 + source.length);
            block.set([...CHUNK].map(c => c.charCodeAt(0)), 4);
            block[8] = VERSION;
            view.setUint32(9, imageCrc(chunks));
            block.set(source, 13);
            view.setUint32(13 + source.length, crcOf(block.subarray(4, 13 + source.length)));
            parts.push(block);
        }
        parts.push(png.subarray(chunk.start, chunk.end));
    }
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
};

const KNOWN = new Set<string>(BLENDS.flat().map(blend => blend.id));

const need = (ok: boolean): void => {
    if (!ok) {
        throw new Error('bad layer source');
    }
};
const count = (value: unknown, low: number, high: number): number => {
    need(Number.isInteger(value) && (value as number) >= low && (value as number) <= high);
    return value as number;
};
const text = (value: unknown): string => {
    need(typeof value === 'string' && value.length <= 200);
    return value as string;
};
const finite = (value: unknown): number => {
    need(Number.isFinite(value));
    return value as number;
};

/** 拿一个像素真跑一遍：缺字段、类型不对会抛错或算出 NaN，这份图层源就不要了。 */
const adjustOf = (value: unknown): Adjust => {
    const adjust = value as Adjust;
    need(typeof adjust === 'object' && adjust !== null && JSON.stringify(adjust).length < 20000 &&
        ['tone', 'levels', 'curves', 'balance', 'map', 'posterize', 'threshold', 'invert', 'replace'].includes(adjust.type));
    if (adjust.type === 'map') {
        need(adjust.stops.length > 0 && adjust.stops.every(s => Number.isFinite(s.at) && s.colour.every(Number.isFinite)));
    }
    if (adjust.type === 'replace') {
        need([...adjust.from, ...adjust.to, adjust.tolerance].every(Number.isFinite));
    }
    applyAdjust(new Uint8ClampedArray([90, 160, 30, 255]), null, adjust);
    return adjust;
};
const effectsOf = (value: unknown): Effect[] => {
    const effects = value as Effect[];
    need(Array.isArray(effects) && effects.length <= 8);
    effects.forEach(e => need(['outline', 'shadow', 'glow', 'inner', 'overlay', 'gradient', 'bevel'].includes(e.type) &&
        Array.isArray(e.colour) && e.colour.length === 3 && e.colour.every(Number.isFinite) && Number.isFinite(e.opacity)));
    for (const e of effects) {
        if (e.type === 'gradient' || e.type === 'bevel') {
            const other = e.type === 'gradient' ? e.to : e.shade;
            need(Number.isFinite(e.angle) && Array.isArray(other) && other.length === 3 && other.every(Number.isFinite));
        }
    }
    need(Number.isFinite(reachOf(effects)) && reachOf(effects) <= 1024);
    applyEffects(new Uint8ClampedArray([9, 9, 9, 255]), 1, 1, effects);
    return effects;
};
const textOf = (value: unknown): TextSpec => {
    const spec = value as TextSpec;
    need(typeof spec.text === 'string' && spec.text.length <= 10000 && ['left', 'center', 'right'].includes(spec.align));
    return {
        text: spec.text, font: text(spec.font), size: finite(spec.size), colour: text(spec.colour), align: spec.align,
        bold: spec.bold === true, italic: spec.italic === true, lineHeight: finite(spec.lineHeight),
        letterSpacing: finite(spec.letterSpacing), x: finite(spec.x), y: finite(spec.y), crisp: spec.crisp === true,
        ...(spec.curve ? {curve: Math.min(100, Math.max(-100, finite(spec.curve)))} : {})
    };
};

const planesOf = (value: unknown): Quad[] => {
    need(Array.isArray(value) && value.length <= 50);
    return (value as unknown[]).map(quad => {
        need(Array.isArray(quad) && quad.length === 4);
        const points = (quad as Point[]).map(p => ({x: finite(p?.x), y: finite(p?.y)})) as unknown as Quad;
        need(isConvex(points));
        return points;
    });
};

/** 没有图层源、和图对不上、或者内容不对，都返回 null：当普通单层位图打开。 */
export interface Source {
    doc: BitmapDoc;
    /** 不是 null 就是说像素要从 PNG 里取，放到画布的这个位置。 */
    flat: Point | null;
}

/** PNG 图像本身的像素尺寸，不解压图像。 */
export const pngSize = (png: Uint8Array): [number, number] | null => {
    if (png.length < 24 || SIGNATURE.some((byte, i) => png[i] !== byte)) return null;
    if (String.fromCharCode(...png.subarray(12, 16)) !== 'IHDR') return null;
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    return [view.getUint32(16), view.getUint32(20)];
};

/**
 * 只改 PNG 里图层源记着的旋转中心；图像像素、图层和裁剪范围都保持原样。
 * 没有图层源时返回 null。坐标是这张 PNG 自身的像素。
 */
export const pngWithCentre = async (png: Uint8Array, x: number, y: number): Promise<Uint8Array | null> => {
    const source = await readSource(png);
    if (!source) return null;
    const size = pngSize(png);
    if (!size) throw new Error('bad PNG');
    const [width, height] = size;
    const {doc, flat} = source;
    const at = flat ?? (width === doc.width * doc.cell && height === doc.height * doc.cell ? {x: 0, y: 0} :
        Surface.from(flattenDoc(doc), doc.width, doc.height).bounds() ?? {x: 0, y: 0});
    const next = {...doc, centre: {x: at.x + (x / doc.cell), y: at.y + (y / doc.cell)}};
    return embedSource(png, await packSource(next, flat));
};

/** 有没有图层源；只看有没有，不解开。 */
export const hasSource = (png: Uint8Array): boolean => Boolean(chunksOf(png)?.some(c => c.type === CHUNK));

export const readSource = async (png: Uint8Array): Promise<Source | null> => {
    const chunks = chunksOf(png);
    const chunk = chunks?.find(c => c.type === CHUNK);
    if (!chunks || !chunk || chunk.body.length < 10 || chunk.body[0] !== VERSION) {
        return null;
    }
    const stamp = new DataView(chunk.body.buffer, chunk.body.byteOffset).getUint32(1);
    if (stamp !== imageCrc(chunks)) {
        return null;
    }
    try {
        const packed = chunk.body.subarray(6);
        const raw = chunk.body[5] ? await pump(packed, new DecompressionStream('deflate'), MAX_UNPACKED) : packed.slice();
        need(raw.length >= 4);
        const headLength = new DataView(raw.buffer).getUint32(0);
        need(headLength <= raw.length - 4);
        const head = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + headLength)));
        const width = count(head.width, 1, MAX_SIDE);
        const height = count(head.height, 1, MAX_SIDE);
        const rest = raw.slice(4 + headLength);
        need(rest.length % 4 === 0);
        const next = expand(new Uint32Array(rest.buffer));
        const ids = new Set<string>();
        // 存的时候先蒙版后像素，读也按这个顺序。
        const pixelsOf = (keys: unknown): Surface => {
            const surface = new Surface(width, height);
            need(Array.isArray(keys));
            for (const key of keys as unknown[]) {
                const tile = count(key, 0, (surface.columns * surface.rows) - 1);
                need(!surface.tiles.has(tile));
                surface.tiles.set(tile, next());
            }
            return surface;
        };
        const load = (saved: Saved, depth: number): Layer => {
            const id = text(saved.id);
            need(depth <= MAX_DEPTH && ids.size < MAX_LAYERS && !ids.has(id) && KNOWN.has(saved.blend as string));
            ids.add(id);
            const base = {
                id, name: text(saved.name), visible: saved.visible === true, locked: saved.locked === true,
                opacity: Math.min(1, Math.max(0, finite(saved.opacity))), blend: saved.blend as Blend,
                clip: saved.clip === true,
                ...(saved.maskTiles ? {mask: pixelsOf(saved.maskTiles)} : {}),
                ...(saved.maskOff === true ? {maskOff: true} : {}),
                ...(saved.effects ? {effects: effectsOf(saved.effects)} : {}),
                ...(saved.tag ? {tag: count(saved.tag, 1, 16)} : {})
            };
            if (saved.kind === 'adjust') {
                return {...base, kind: 'adjust', adjust: adjustOf(saved.adjust)};
            }
            if (saved.kind === 'group') {
                need(Array.isArray(saved.children));
                return {...base, kind: 'group', children: (saved.children as Saved[]).map(c => load(c, depth + 1))};
            }
            need(saved.kind === 'paint');
            return {
                ...base, kind: 'paint', surface: pixelsOf(saved.tiles),
                keepAlpha: saved.keepAlpha === true, reference: saved.reference === true,
                ...(saved.text ? {text: textOf(saved.text)} : {})
            };
        };
        need(Array.isArray(head.layers) && head.layers.length > 0 && Array.isArray(head.palette));
        const layers: Layer[] = head.layers.map((saved: Saved) => load(saved, 0));
        const active = text(head.active);
        const flat = head.flat ? {x: finite(head.flat.x), y: finite(head.flat.y)} : null;
        need(!flat || (layers.length === 1 && layers[0].kind === 'paint'));
        return {flat, doc: {
            width, height, layers,
            pixel: head.pixel === true,
            ...(head.indexed === true ? {indexed: true} : {}),
            cell: count(head.cell, 1, 256),
            active: findLayer(layers, active) ? active : layers[0].id,
            palette: head.palette.slice(0, 256).filter((c: unknown) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)),
            centre: {x: finite(head.centre?.x), y: finite(head.centre?.y)},
            ...(head.origin ? {origin: {x: count(head.origin.x, -1e6, 1e6), y: count(head.origin.y, -1e6, 1e6)}} : {}),
            ...(head.lines ? {lines: {x: head.lines.x.slice(0, 100).map(finite), y: head.lines.y.slice(0, 100).map(finite)}} : {}),
            ...(head.planes ? {planes: planesOf(head.planes)} : {}),
            ...(head.era ? {era: text(head.era)} : {}),
            ...(head.seen ? {seen: head.seen.slice(0, 32).map(text)} : {})
        }};
    } catch {
        return null;
    }
};

/** 带图层的 PNG 自己记着旋转中心：换成这张图里的坐标。没有图层源时是 null。 */
export const centreOfPng = async (bytes: Uint8Array, width: number, height: number): Promise<[number, number] | null> => {
    const source = await readSource(bytes);
    if (!source) {
        return null;
    }
    const {doc, flat} = source;
    const at = flat ?? (width === doc.width * doc.cell && height === doc.height * doc.cell ? {x: 0, y: 0} :
        Surface.from(flattenDoc(doc), doc.width, doc.height).bounds() ?? {x: 0, y: 0});
    return [(doc.centre.x - at.x) * doc.cell, (doc.centre.y - at.y) * doc.cell];
};
