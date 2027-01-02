import {t} from '@/i18n';
import type {Terrain, TileInfo, TilemapStore, Tileset} from './api';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface ExportedTileset {
    id: string;
    name: string;
    tileWidth: number;
    tileHeight: number;
    margin: number;
    spacing: number;
    smooth: boolean;
    tiles: Record<string, TileInfo>;
    terrains: Partial<Terrain>[];
    tags: Array<{id: string; name: string}>;
    /** 图片本身，data URL。 */
    image: string;
    /** 图片上一个舞台单位有几个像素。 */
    resolution: number;
}

export interface TilesetFile {
    format: 'gandi3-tilesets';
    version: 1;
    tilesets: ExportedTileset[];
}

const MIMES: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    svg: 'image/svg+xml',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp'
};

export const FORMAT_OF_MIME: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/svg+xml': 'svg',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/webp': 'webp'
};

export const tilesetFilename = (name: string, extension: string): string => {
    // 文件名里不能有路径和控制字符
    const clean = Array.from(name)
        .map(ch => (ch.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(ch) ? '_' : ch))
        .join('')
        .trim()
        .replace(/^[.]+|[.]+$/g, '')
        .slice(0, 100)
        .trim();
    return (clean || t('瓦片集')) + '.' + extension;
};

export const costumeOfTileset = (target: Any, tileset: Tileset): Any | null => {
    const costumes: Any[] = target?.sprite?.costumes ?? [];
    return costumes.find(c => c.id && c.id === tileset.costumeId) ??
        costumes.find(c => c.name === tileset.costumeName) ?? null;
};

export const bytesToBase64 = (bytes: Uint8Array): string => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) {
        const chunk = bytes.subarray(i, i + 32768);
        for (let j = 0; j < chunk.length; j += 1024) {
            binary += String.fromCharCode(...chunk.subarray(j, j + 1024));
        }
    }
    return btoa(binary);
};

export const decodeImageData = (data: string): {mime: string; format: string; bytes: Uint8Array} => {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(data);
    if (!match || !Object.prototype.hasOwnProperty.call(FORMAT_OF_MIME, match[1])) {
        throw new Error(t('无效的瓦片集文件'));
    }
    let binary: string;
    try {
        binary = atob(match[2]);
    } catch {
        throw new Error(t('无效的瓦片集文件'));
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return {mime: match[1], format: FORMAT_OF_MIME[match[1]], bytes};
};

interface TileImage {
    bytes: Uint8Array;
    mime: string;
    resolution: number;
}

const loadImage = (blob: Blob): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
    };
    image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(t('无法读取瓦片集图片')));
    };
    image.src = url;
});

const blobBytes = (blob: Blob): Promise<Uint8Array> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error(t('无法读取瓦片集图片')));
    reader.readAsArrayBuffer(blob);
});

const rasterize = async (source: CanvasImageSource, width: number, height: number): Promise<Uint8Array> => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('无法读取瓦片集图片'));
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(t('无法读取瓦片集图片'));
    return blobBytes(blob);
};

const imageOf = async (target: Any, tileset: Tileset): Promise<TileImage> => {
    const costume = costumeOfTileset(target, tileset);
    const data = costume?.asset?.data;
    const format = String(costume?.dataFormat || costume?.asset?.dataFormat || 'png').toLowerCase();
    const resolution = format === 'svg' ? 2 : (costume?.bitmapResolution || 1);
    if (data && data.length) {
        const bytes = data instanceof Uint8Array ? new Uint8Array(data) :
            data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) :
            typeof data === 'string' ? new TextEncoder().encode(data) :
            ArrayBuffer.isView(data) ? new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) :
            null;
        if (bytes && MIMES[format]) {
            return {bytes, mime: MIMES[format], resolution};
        }
    }
    // 已经解出来的图（例如视频造型的画面）
    const image = tileset.image;
    if (costume && image && image.width > 0 && image.height > 0) {
        return {
            bytes: await rasterize(image, image.width, image.height),
            mime: 'image/png',
            resolution: tileset.resolution || resolution
        };
    }
    throw new Error(t('找不到瓦片集「{name}」的图片', {name: tileset.name}));
};

const pngOf = async (image: TileImage): Promise<Uint8Array> => {
    if (image.mime === 'image/png') return image.bytes;
    const decoded = await loadImage(new Blob([image.bytes as BlobPart], {type: image.mime}));
    const scale = image.mime === 'image/svg+xml' ? image.resolution : 1;
    return rasterize(decoded, decoded.naturalWidth * scale, decoded.naturalHeight * scale);
};

export const exportTilesetPng = async (target: Any, tileset: Tileset): Promise<{name: string; blob: Blob}> => {
    const name = tilesetFilename(tileset.name, 'png');
    const bytes = await pngOf(await imageOf(target, tileset));
    return {name, blob: new Blob([bytes as BlobPart], {type: 'image/png'})};
};

/** 一套或多套瓦片集，连同切法、碰撞、标签、动画、地形写进一个文件。 */
export const serializeTilesets = async (target: Any, store: TilemapStore, tilesets: Tileset[]): Promise<TilesetFile> => {
    if (tilesets.length === 0) throw new Error(t('此地图尚无瓦片集'));
    // 等图片转换之前先把元数据定下来
    const snapshots = tilesets.map(tileset => {
        const used = new Set<string>();
        for (const tile of Object.values(tileset.tiles)) {
            if (Array.isArray(tile.tags)) tile.tags.forEach(id => used.add(id));
        }
        const runtime = tileset as Any;
        const json = typeof runtime.toJSON === 'function' ? runtime.toJSON() : tileset;
        return {
            metadata: JSON.parse(JSON.stringify({
                id: tileset.id,
                name: tileset.name,
                tileWidth: tileset.tileWidth,
                tileHeight: tileset.tileHeight,
                margin: tileset.margin || 0,
                spacing: tileset.spacing || 0,
                smooth: Boolean(tileset.smooth),
                tiles: json.tiles ?? {},
                terrains: (json.terrains ?? []).map((terrain: Terrain) => ({
                    id: terrain.id, name: terrain.name, mode: terrain.mode, at: terrain.at, outside: terrain.outside,
                    ...(terrain.joins ? {joins: terrain.joins} : {}),
                    ...(terrain.joinWith ? {joinWith: terrain.joinWith} : {}),
                    ...(terrain.tiles ? {tiles: terrain.tiles} : {})
                })),
                tags: (store.tags ?? []).filter(tag => used.has(tag.id)).map(tag => ({id: tag.id, name: tag.name}))
            })),
            image: imageOf(target, tileset)
        };
    });
    const out: ExportedTileset[] = [];
    for (const snapshot of snapshots) {
        let image = await snapshot.image;
        if (image.mime !== 'image/png' && image.mime !== 'image/jpeg' && image.mime !== 'image/svg+xml') {
            image = {...image, bytes: await pngOf(image), mime: 'image/png'};
        }
        out.push({
            ...snapshot.metadata,
            image: 'data:' + image.mime + ';base64,' + bytesToBase64(image.bytes),
            resolution: image.resolution
        });
    }
    return {format: 'gandi3-tilesets', version: 1, tilesets: out};
};

const isObject = (value: unknown): value is Record<string, Any> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const numberIn = (value: unknown, min: number, max: number): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** 读出并检查完整瓦片集文件；在改动作品之前做完。 */
export const parseTilesetFile = (text: string): TilesetFile => {
    const invalid = (): never => {
        throw new Error(t('无效的瓦片集文件'));
    };
    let parsed: Any;
    try {
        parsed = JSON.parse(text, (key, value) => {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') return invalid();
            return value;
        });
    } catch {
        return invalid();
    }
    if (!isObject(parsed) || parsed.format !== 'gandi3-tilesets' || parsed.version !== 1 ||
        !Array.isArray(parsed.tilesets) || parsed.tilesets.length === 0 || parsed.tilesets.length > 64) {
        return invalid();
    }
    const ids = new Set<string>();
    const tilesets: ExportedTileset[] = parsed.tilesets.map((item: Any) => {
        if (!isObject(item) || typeof item.id !== 'string' || !item.id || ids.has(item.id) ||
            typeof item.name !== 'string' || !numberIn(item.tileWidth, 1, 65535) ||
            !numberIn(item.tileHeight, 1, 65535) || !numberIn(item.margin ?? 0, 0, 65535) ||
            !numberIn(item.spacing ?? 0, 0, 65535) || !numberIn(item.resolution, 0.01, 16) ||
            typeof item.image !== 'string' || !isObject(item.tiles ?? {}) ||
            !Array.isArray(item.terrains ?? []) || !Array.isArray(item.tags ?? [])) {
            return invalid();
        }
        ids.add(item.id);
        decodeImageData(item.image);
        const tiles = item.tiles ?? {};
        for (const [key, tile] of Object.entries<Any>(tiles)) {
            if (!/^[1-9]\d*$/.test(key) || Number(key) > 65535 || !isObject(tile) ||
                (tile.tags !== undefined && (!Array.isArray(tile.tags) || tile.tags.some((tag: unknown) => typeof tag !== 'string')))) {
                return invalid();
            }
        }
        const terrains = item.terrains ?? [];
        for (const terrain of terrains) {
            if (!isObject(terrain) || typeof terrain.id !== 'string' || !terrain.id ||
                (terrain.joinWith !== undefined && !Array.isArray(terrain.joinWith))) {
                return invalid();
            }
        }
        const tags = item.tags ?? [];
        for (const tag of tags) {
            if (!isObject(tag) || typeof tag.id !== 'string' || typeof tag.name !== 'string') return invalid();
        }
        return {
            id: item.id,
            name: item.name || t('瓦片集'),
            tileWidth: item.tileWidth,
            tileHeight: item.tileHeight,
            margin: item.margin ?? 0,
            spacing: item.spacing ?? 0,
            smooth: Boolean(item.smooth),
            tiles,
            terrains,
            tags,
            image: item.image,
            resolution: item.resolution
        };
    });
    return {format: 'gandi3-tilesets', version: 1, tilesets};
};

/** 给导入的瓦片集和地形换新 id，文件内它们之间的地形连接跟着换。 */
export const renewTilesetIds = (file: TilesetFile, uid: () => string): TilesetFile => {
    const copy: TilesetFile = JSON.parse(JSON.stringify(file));
    const ids = new Map<string, string>();
    for (const tileset of copy.tilesets) {
        ids.set(tileset.id, uid());
        for (const terrain of tileset.terrains) {
            if (terrain.id) ids.set(terrain.id, uid());
        }
    }
    for (const tileset of copy.tilesets) {
        tileset.id = ids.get(tileset.id) ?? uid();
        for (const terrain of tileset.terrains) {
            terrain.id = (terrain.id && ids.get(terrain.id)) || uid();
            if (terrain.joinWith) {
                terrain.joinWith = terrain.joinWith.map(id => ids.get(id) || id);
            }
        }
    }
    return copy;
};

export const verifyTilesetImages = async (file: TilesetFile): Promise<void> => {
    for (const tileset of file.tilesets) {
        const image = decodeImageData(tileset.image);
        await loadImage(new Blob([image.bytes as BlobPart], {type: image.mime}));
    }
};
