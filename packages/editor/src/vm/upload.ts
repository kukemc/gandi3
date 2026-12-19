import {sanitizeSvg} from 'scratch-svg-renderer';
import {engine} from './engine';
import {askChoice} from '@/ui/askChoice';
import {t} from '@/i18n';
import {gifInfo, mimeOfMedia, videoSizeOf, VIDEO_COSTUME_MIME} from './mediaCostume';

/**
 * Turning files the user picked into costumes, sounds and sprites.
 *
 * Every one of these ends the same way: the bytes become an asset in storage,
 * which hands back an id, and the VM is given an object naming that id.  What
 * differs is what has to happen to the bytes first -- an SVG is sanitised
 * because it will be inlined into the page, a bitmap is passed through the
 * renderer's adapter so its resolution and rotation centre are right, and a
 * .sprite3 is a whole zipped sprite the VM unpacks itself.
 *
 * 「读文件」和「交给角色」是两步，分开导出：资源库的「导入本地文件」只要前一步
 * ——素材进库但不给任何角色用（`library.add` 收的就是这里解析出来的 asset）。
 * `uploadCostume / uploadSound` 仍是老签名，等于 parse 再 add。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const normalizeMimeType = (type: string): string => type.toLowerCase().split(';', 1)[0].trim();

/**
 * 一份解析好、还没交给任何角色的素材。
 *
 * 形状就是 `vm.addCostume / addSound` 要的那个对象：`asset` 已经进了 storage，
 * `assetId` 是内容的 md5，`md5` 是带扩展名的文件名。
 */
export interface VmAsset {
    name: string;
    dataFormat: string;
    /** 位图才有。这里出去的位图一律是 2（Scratch 3 的标准），VM 载入时就不会再放大一遍。 */
    bitmapResolution?: number;
    rotationCenterX?: number;
    rotationCenterY?: number;
    /** scratch-storage 的 Asset，VM 是没有类型的 JS，边界上只能这样。 */
    asset: Any;
    /** `${assetId}.${dataFormat}`，VM 里叫 md5 的其实是这个文件名。 */
    md5: string;
    assetId: string;
}

export type VmCostume = VmAsset;
export type VmSound = VmAsset;

const read = (file: File, as: 'buffer' | 'text' | 'dataurl'): Promise<Any> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(t('读取 {name} 失败', {name: file.name})));
        if (as === 'text') {
            reader.readAsText(file);
        } else if (as === 'dataurl') {
            reader.readAsDataURL(file);
        } else {
            reader.readAsArrayBuffer(file);
        }
    });

/** The name a costume or sound takes from its file, without the extension. */
const baseName = (file: File): string => file.name.replace(/\.[^.]+$/, '');

/**
 * 把字节存进 storage，换回 VM 认的描述对象。
 *
 * 最后一个 `true` 是「顺便算 md5」：资源就是靠它认身份的，资源库按 md5 合并
 * 同一份内容也靠它。名字留空，由调用方填。
 */
export const storeAsset = (assetType: Any, dataFormat: string, data: Uint8Array): VmAsset => {
    const storage = engine.storage;
    const asset = storage.createAsset(assetType, dataFormat, data, null, true);
    return {
        name: '',
        dataFormat,
        asset,
        md5: `${asset.assetId}.${dataFormat}`,
        assetId: asset.assetId
    };
};

const COSTUME_FORMATS: Record<string, {format: string; vector: boolean}> = {
    'image/svg+xml': {format: 'svg', vector: true},
    'image/png': {format: 'png', vector: false},
    'image/jpeg': {format: 'jpg', vector: false},
    'image/jpg': {format: 'jpg', vector: false},
    'image/bmp': {format: 'png', vector: false},
    'image/gif': {format: 'png', vector: false}
};

/** 系统没给类型（有的系统拖进来的 bmp、svg 就是空的）时按扩展名认。 */
const IMAGE_EXTENSIONS: Record<string, string> = {
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp'
};

/** 图片的类型：浏览器给的认得就用它，不认得再看扩展名；都不是图片就原样返回。 */
const imageTypeOf = (file: File): string => {
    if (COSTUME_FORMATS[file.type]) {
        return file.type;
    }
    const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
    return IMAGE_EXTENSIONS[ext] ?? file.type;
};

/** 能当造型的图片：svg / png / jpg / gif / bmp，和原版 Scratch 认的一样。 */
export const isImageFile = (file: File): boolean => Boolean(COSTUME_FORMATS[imageTypeOf(file)]);

/** 只知道类型（拖动途中拿不到文件名）时：是不是能当造型的图片。 */
export const isImageType = (type: string): boolean => Boolean(COSTUME_FORMATS[type]);

export const isGifFile = (file: File): boolean =>
    /\.gif$/i.test(file.name) || normalizeMimeType(file.type) === 'image/gif';

/** 视频的格式：mp4 / webm 能当造型；别的视频（mov、avi……）浏览器不一定放得了，照普通文件存。空串 = 不是。 */
const videoFormatOf = (file: File): string => {
    const type = normalizeMimeType(file.type);
    const byType = Object.keys(VIDEO_COSTUME_MIME).find(format => VIDEO_COSTUME_MIME[format] === type);
    if (byType) {
        return byType;
    }
    const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
    return VIDEO_COSTUME_MIME[ext] ? ext : '';
};

/** 能当造型的视频：mp4 / webm。 */
export const isVideoCostumeFile = (file: File): boolean => videoFormatOf(file) !== '';

/** 只知道类型时：是不是能当造型的视频。 */
export const isVideoCostumeType = (type: string): boolean =>
    Object.values(VIDEO_COSTUME_MIME).includes(normalizeMimeType(type));

/** 用 <img> 解码一张图，拿到像素尺寸和可画的元素。 */
const decodeImage = (file: File): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error(t('{name} 不是可打开的图片', {name: file.name})));
        };
        image.src = url;
    });

/**
 * 把图画到一张指定大小的画布上。
 *
 * `smooth` 为假是最近邻：小图放大两倍用它，每个像素变成 2×2 一块，一点不糊。
 * 缩小用平滑，而且每次最多缩一半（分几步走），一步缩到底会丢掉整行像素、出锯齿。
 */
const resample = (
    source: CanvasImageSource, sw: number, sh: number, width: number, height: number, smooth: boolean
): HTMLCanvasElement => {
    let current: CanvasImageSource = source;
    let cw = sw;
    let ch = sh;
    for (;;) {
        const tw = smooth ? Math.max(width, Math.floor(cw / 2)) : width;
        const th = smooth ? Math.max(height, Math.floor(ch / 2)) : height;
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error(t('浏览器无法提供画布'));
        }
        ctx.imageSmoothingEnabled = smooth;
        if (smooth) {
            ctx.imageSmoothingQuality = 'high';
        }
        ctx.drawImage(current, 0, 0, cw, ch, 0, 0, tw, th);
        current = canvas;
        cw = tw;
        ch = th;
        if (tw === width && th === height) {
            return canvas;
        }
    }
};

const encode = (canvas: HTMLCanvasElement, format: 'png' | 'jpg'): Promise<Uint8Array> =>
    new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (!blob) {
                reject(new Error(t('图片编码失败')));
                return;
            }
            blob.arrayBuffer().then(buf => resolve(new Uint8Array(buf)), reject);
        }, format === 'jpg' ? 'image/jpeg' : 'image/png', 0.92);
    });

/** 1.5 MB / 320 KB 这样的写法。 */
const fileSize = (n: number): string =>
    (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * 位图导入。
 *
 * 原版走渲染器的 BitmapAdapter：不管多大都缩到 960×720 以内，而且用最近邻缩、再
 * 整张重编成 png —— 一张两千像素的照片进来就是一片马赛克，这就是「上传就糊」。
 *
 * 现在按尺寸分三档，都存成 bitmapResolution 2（Scratch 3 的标准，VM 载入时不再动它）：
 *
 * - 不超过舞台（480×360）：最近邻放大两倍。像素画每个点变成整齐的 2×2，和原版一样，
 *   但放大是无损的。
 * - 不超过舞台的两倍：**原字节原样入库**，png / jpg 一个像素都不重编。
 * - 更大：问一句。「压缩」是平滑缩到舞台两倍以内（jpg 还是 jpg，别的转 png）；
 *   「原图」就是原字节，舞台上按 1/2 显示，想要多清楚有多清楚，代价是作品变大。
 *
 * bmp 和 gif（取第一帧）浏览器解得开但 Scratch 不认，一律画一遍转成 png。
 */
const importBitmap = async (file: File, format: string, type: string): Promise<VmCostume> => {
    const storage = engine.storage;
    const image = await decodeImage(file);
    const w = image.naturalWidth;
    const h = image.naturalHeight;
    const stageW = engine.stageWidth;
    const stageH = engine.stageHeight;
    const rawOk = type === 'image/png' || type === 'image/jpeg' || type === 'image/jpg';
    const outFormat: 'png' | 'jpg' = format === 'jpg' ? 'jpg' : 'png';

    let bytes: Uint8Array;
    /** 最后存成什么；只有原字节入库时才可能是 jpg。 */
    let stored: 'png' | 'jpg' = 'png';
    let outW = w;
    let outH = h;
    /** 原字节原样入库；bmp / gif 没这条路，画一遍转 png。 */
    const raw = async (): Promise<Uint8Array> => {
        if (rawOk) {
            stored = outFormat;
            return new Uint8Array(await read(file, 'buffer'));
        }
        return encode(resample(image, w, h, w, h, false), 'png');
    };
    if (w <= stageW && h <= stageH) {
        outW = w * 2;
        outH = h * 2;
        bytes = await encode(resample(image, w, h, outW, outH, false), 'png');
    } else if (w <= stageW * 2 && h <= stageH * 2) {
        bytes = await raw();
    } else {
        const fit = Math.min((stageW * 2) / w, (stageH * 2) / h);
        const cw = Math.max(1, Math.round(w * fit));
        const ch = Math.max(1, Math.round(h * fit));
        // 先压一份，问的时候就能把压完多大写出来；选了压缩直接用这一份。
        const packed = await encode(resample(image, w, h, cw, ch, true), outFormat);
        const choice = await askChoice(
            t('图片较大，是否压缩？'),
            `${w}×${h}，${fileSize(file.size)} → ${cw}×${ch}，${fileSize(packed.length)}`,
            [
                {key: 'compress', label: t('压缩', {_: '按钮'}), primary: true},
                {key: 'raw', label: t('使用原图')}
            ],
            'compress'
        );
        if (choice === 'raw') {
            bytes = await raw();
        } else {
            outW = cw;
            outH = ch;
            stored = outFormat;
            bytes = packed;
        }
    }
    const asset = storeAsset(storage.AssetType.ImageBitmap, stored, bytes);
    asset.bitmapResolution = 2;
    asset.rotationCenterX = outW / 2;
    asset.rotationCenterY = outH / 2;
    return asset;
};

/**
 * SVG 内容的中点，用户坐标。
 *
 * 只认根元素上的 viewBox；没有 viewBox 时用户坐标就是从 (0,0) 起的，交给 VM 按皮肤
 * 尺寸算也不会错，这里返回 null。
 */
const svgCentre = (text: string): [number, number] | null => {
    const m = /<svg[^>]*\sviewBox\s*=\s*["']\s*([^"']+?)\s*["']/i.exec(text);
    const nums = m ? m[1].split(/[\s,]+/).map(Number) : [];
    if (nums.length !== 4 || !nums.every(Number.isFinite) || nums[2] <= 0 || nums[3] <= 0) {
        return null;
    }
    return [nums[0] + (nums[2] / 2), nums[1] + (nums[3] / 2)];
};

/**
 * 把一个图片文件读成造型，不交给任何角色。
 *
 * SVG 要先消毒（它最终会被内联进页面，里面的脚本会跑）；位图走渲染器的适配器，
 * bmp 和 gif 的第一帧都会变成 png —— 这也是 bmp 不会被原样存起来的原因。
 */
export const parseCostumeFile = async (file: File): Promise<VmCostume> => {
    const type = imageTypeOf(file);
    const kind = COSTUME_FORMATS[type];
    if (!kind) {
        throw new Error(t('不支持的图片格式：{p}', {p: file.type || file.name}));
    }
    const storage = engine.storage;
    let vmCostume: VmCostume;

    if (kind.vector) {
        const text = await read(file, 'text');
        // Sanitised because the costume ends up inlined into the page, where a
        // script inside it would run.
        const cleaned = sanitizeSvg.sanitizeByteStream(
            new TextEncoder().encode(text as string)
        );
        vmCostume = storeAsset(storage.AssetType.ImageVector, 'svg', cleaned);
        /*
         * 旋转中心自己算，放在 viewBox 的中点。
         *
         * 不给的话 VM 会拿渲染器算的「皮肤中点」(w/2, h/2) 当旋转中心，而造型的旋转
         * 中心是 SVG **用户坐标**：viewBox 不从 (0,0) 起的图（Inkscape、Figma 裁出来
         * 的常见），(w/2, h/2) 落在图的左上角，上传完角色整个偏到舞台右下去。
         */
        const centre = svgCentre(text as string);
        if (centre) {
            vmCostume.rotationCenterX = centre[0];
            vmCostume.rotationCenterY = centre[1];
        }
    } else {
        vmCostume = await importBitmap(file, kind.format, type);
    }

    vmCostume.name = baseName(file);
    return vmCostume;
};

/**
 * 把一张 GIF 动图或一段视频读成**一张**会动的造型，不交给任何角色。
 *
 * 原字节原样入库，一个像素都不重编：帧、延时、声音轨都在文件里，舞台上由渲染器直接播放。
 * 画面不超过舞台时一个像素就是一个舞台单位；更大的按两个像素一个单位（和高清位图一样），
 * 所以 960×720 的视频正好铺满舞台。
 *
 * 只有一帧的 GIF 不会动，返回 null，调用方照静态图片处理。
 */
export const parseMediaCostume = async (file: File): Promise<VmCostume | null> => {
    const video = videoFormatOf(file);
    if (!video && !isGifFile(file)) {
        return null;
    }
    const format = video || 'gif';
    const bytes = new Uint8Array(await read(file, 'buffer'));
    let size: {width: number; height: number};
    if (video) {
        try {
            size = await videoSizeOf(bytes, mimeOfMedia(format));
        } catch {
            throw new Error(t('浏览器无法播放此视频：{name}', {name: file.name}));
        }
    } else {
        const info = gifInfo(bytes);
        if (!info || !info.animated || !info.width || !info.height) {
            return null;
        }
        size = info;
    }
    const asset = storeAsset(engine.storage.AssetType.ImageBitmap, format, bytes);
    asset.bitmapResolution = size.width <= engine.stageWidth && size.height <= engine.stageHeight ? 1 : 2;
    asset.rotationCenterX = size.width / 2;
    asset.rotationCenterY = size.height / 2;
    asset.name = baseName(file);
    return asset;
};

/**
 * 把一张动图拆成一帧一张造型（`名字 1`、`名字 2`……），不交给任何角色。
 *
 * 用浏览器自带的 ImageDecoder 解：它给的每一帧已经按动图的叠加规则合成好了，直接画下来就是那一帧
 * 看到的样子。没有它的浏览器、只有一帧的图、解不开的图，退回 {@link parseCostumeFile}（第一帧，一张）。
 *
 * 尺寸规则和单张位图一样（小图放大两倍、大图问是否压缩），但整张动图只问一次：一帧问一次没法答。
 */
export const parseGifFrames = async (file: File): Promise<VmCostume[]> => {
    const Decoder = (globalThis as Any).ImageDecoder;
    if (typeof Decoder !== 'function') {
        return [await parseCostumeFile(file)];
    }
    let decoder: Any = null;
    let count = 0;
    try {
        decoder = new Decoder({data: await read(file, 'buffer'), type: 'image/gif'});
        // 帧数要等整份数据读完才准
        await decoder.completed;
        await decoder.tracks.ready;
        count = decoder.tracks.selectedTrack?.frameCount ?? 0;
    } catch {
        count = 0;
    }
    if (count <= 1) {
        decoder?.close?.();
        return [await parseCostumeFile(file)];
    }
    const storage = engine.storage;
    const base = baseName(file);
    const stageW = engine.stageWidth;
    const stageH = engine.stageHeight;
    const out: VmCostume[] = [];
    /** 每一帧画成多大、用不用平滑；看过第一帧才定，之后各帧照办。 */
    let plan: {w: number; h: number; smooth: boolean} | null = null;
    try {
        for (let index = 0; index < count; index++) {
            const frame: Any = (await decoder.decode({frameIndex: index})).image;
            try {
                const w: number = frame.displayWidth;
                const h: number = frame.displayHeight;
                if (!plan) {
                    if (w <= stageW && h <= stageH) {
                        plan = {w: w * 2, h: h * 2, smooth: false};
                    } else if (w <= stageW * 2 && h <= stageH * 2) {
                        plan = {w, h, smooth: false};
                    } else {
                        const fit = Math.min((stageW * 2) / w, (stageH * 2) / h);
                        const cw = Math.max(1, Math.round(w * fit));
                        const ch = Math.max(1, Math.round(h * fit));
                        const choice = await askChoice(
                            t('图片较大，是否压缩？'),
                            `${w}×${h}，${t('{n} 帧', {n: count})} → ${cw}×${ch}`,
                            [
                                {key: 'compress', label: t('压缩', {_: '按钮'}), primary: true},
                                {key: 'raw', label: t('使用原图')}
                            ],
                            'compress'
                        );
                        plan = choice === 'raw' ? {w, h, smooth: false} : {w: cw, h: ch, smooth: true};
                    }
                }
                const bytes = await encode(resample(frame, w, h, plan.w, plan.h, plan.smooth), 'png');
                const asset = storeAsset(storage.AssetType.ImageBitmap, 'png', bytes);
                asset.bitmapResolution = 2;
                asset.rotationCenterX = plan.w / 2;
                asset.rotationCenterY = plan.h / 2;
                asset.name = `${base} ${index + 1}`;
                out.push(asset);
            } finally {
                frame.close?.();
            }
        }
    } finally {
        decoder.close?.();
    }
    return out;
};

/**
 * 一个文件变成的造型：GIF 动图、视频是一张会动的造型，别的图片一张静态的。
 * 要把动图拆成一帧一张，是造型上的「拆开」，不在上传时做。
 */
export const parseCostumeFiles = async (file: File): Promise<VmCostume[]> =>
    [await parseMediaCostume(file) ?? await parseCostumeFile(file)];

/** 把一个图片 / 动图 / 视频文件加成造型（舞台上就是背景）。返回它得到的名字。 */
export const uploadCostume = async (file: File, targetId: string): Promise<string> => {
    const [vmCostume] = await parseCostumeFiles(file);
    await engine.vm.addCostume(vmCostume.md5, vmCostume, targetId);
    return vmCostume.name;
};

const SOUND_FORMATS: Record<string, string> = {
    'audio/mp3': 'mp3',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/wave': 'wav',
    'audio/x-wav': 'wav',
    'audio/x-pn-wav': 'wav'
};

/**
 * 作品里只存 mp3 / wav（原版 Scratch、TurboWarp 也只认这两种）。别的常见音频格式在上传时由浏览器解码、
 * 转成 wav 再存（#817）：ogg、aac / m4a、flac、opus、webm 音频。
 */
const CONVERT_EXTENSIONS = new Set(['ogg', 'oga', 'opus', 'aac', 'm4a', 'flac', 'weba', 'webm']);
const CONVERT_TYPES = new Set([
    'audio/ogg', 'audio/opus', 'audio/aac', 'audio/x-aac', 'audio/mp4', 'audio/x-m4a', 'audio/m4a',
    'audio/flac', 'audio/x-flac', 'audio/webm'
]);

/** 上传时用的 accept：能直接存的加上要先转成 wav 的。 */
export const SOUND_ACCEPT = [
    ...Object.keys(SOUND_FORMATS), ...CONVERT_TYPES, '.mp3', '.wav', ...[...CONVERT_EXTENSIONS].map(ext => `.${ext}`)
].join(',');

/**
 * 声音的格式：浏览器给的类型认得就用它，不认得（有的系统拖进来是空的）再看扩展名。
 * 'convert' 是要先解码转成 wav 的；不是音频就是空串。
 */
const soundFormatOf = (file: File): string => {
    const type = normalizeMimeType(file.type);
    if (SOUND_FORMATS[type]) {
        return SOUND_FORMATS[type];
    }
    const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
    if (ext === 'mp3' || ext === 'wav') {
        return ext;
    }
    // webm 也可能是视频（视频造型）：类型是 video/webm 的不算
    if (CONVERT_TYPES.has(type) || (CONVERT_EXTENSIONS.has(ext) && !type.startsWith('video/'))) {
        return 'convert';
    }
    return '';
};

/** 能当声音的音频：mp3 / wav 原样存，ogg、aac、flac 这些转成 wav 存。 */
export const isSoundFile = (file: File): boolean => soundFormatOf(file) !== '';

/** 只知道类型时：是不是能当声音的音频。 */
export const isSoundType = (type: string): boolean => {
    const normalized = normalizeMimeType(type);
    return Boolean(SOUND_FORMATS[normalized]) || CONVERT_TYPES.has(normalized);
};

/** 浏览器解码一段音频，转成 16 位 PCM 的 wav。 */
const toWav = async (bytes: ArrayBuffer, file: File): Promise<Uint8Array> => {
    const Ctx: typeof OfflineAudioContext = (window as Any).OfflineAudioContext || (window as Any).webkitOfflineAudioContext;
    let decoded: AudioBuffer;
    try {
        // 解码不需要真的播放，一个最小的离线上下文就够
        decoded = await new Ctx(1, 1, 44100).decodeAudioData(bytes.slice(0));
    } catch {
        throw new Error(t('无法解码 {name}，浏览器不支持这种音频格式', {name: file.name}));
    }
    const {encodeWav} = await import('@/sound2/io/wav');
    return encodeWav(decoded);
};

/** 把一个音频文件读成声音，不交给任何角色。 */
export const parseSoundFile = async (file: File): Promise<VmSound> => {
    const format = soundFormatOf(file);
    if (!format) {
        throw new Error(t('不支持的音频格式：{p}', {p: file.type || file.name}));
    }
    const buffer: ArrayBuffer = await read(file, 'buffer');
    const bytes = format === 'convert' ? await toWav(buffer, file) : new Uint8Array(buffer);
    const vmSound = storeAsset(
        engine.storage.AssetType.Sound, format === 'convert' ? 'wav' : format, bytes
    );
    vmSound.name = baseName(file);
    return vmSound;
};

/** Add a sound file to a target.  Returns the name it was given. */
export const uploadSound = async (file: File, targetId: string): Promise<string> => {
    const vmSound = await parseSoundFile(file);
    await engine.vm.addSound(vmSound, targetId);
    return vmSound.name;
};

/** Add a .sprite3 file as a new sprite. */
export const uploadSprite = async (file: File): Promise<void> => {
    const buffer = await read(file, 'buffer');
    try {
        await engine.vm.addSprite(buffer);
    } catch (err) {
        // VM 拒绝时给的是一串 'Sprite Upload Error: …'，不是 Error，直接 toast 会是空的。
        console.warn(err);
        throw new Error(t('{name} 不是可打开的角色文件', {name: file.name}));
    }
};
