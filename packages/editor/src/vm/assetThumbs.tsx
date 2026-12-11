import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {engine} from './engine';

/**
 * 造型 / 背景 / 角色图标的缩略图：按显示尺寸缩成小位图，用 objectURL 交出去。
 *
 * 以前各处直接拿 `asset.encodeDataURI()` 当 `<img>` 的地址：14 px 的角色栏图标、88 px 的造型条格子，
 * 浏览器都得把整个原文件解码一遍 —— 内嵌了 3862×2172 卫星图的矢量背景，解出来三十多 MB，只为画一个
 * 小方块。台风模拟器装上就有 37 MB 的 base64 串、165 MB 的图片资源钉在页面里（#349）。scratch-storage
 * 还按 assetId 把每个 base64 串永久记住（见 dataUriCache）。
 *
 * 这里每个素材在每一档尺寸上只解码一次，画成最长边 64 / 192 px 的 PNG，原图随即放掉。按可见区域生成
 * （{@link AssetThumb} 挂 IntersectionObserver），排队一帧只做一张，几千个造型的角色展开也只做看得见的
 * 那几十张。小图按 LRU 留着，被挤掉的 revoke。
 *
 * 换了图（画板保存、换造型）新图出来之前**还显示旧的那张**，所以不闪；第一次出现的格子先空着，
 * 底色就是各处格子自己的占位。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 64：角色栏、列表里十几像素的图标（留够高分屏）。192：造型条、帧条这种几十像素的格子。 */
export type ThumbSize = 64 | 192;

/** 留多少张小图。192 档一张几十 KB，三千张也就一百来 MB 以内，而且通常远到不了。 */
const MAX_READY = 3000;

const CONTENT_TYPES: Record<string, string> = {
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp'
};

/** 同一份字节、同一档尺寸认同一张：画板保存会换新的 asset（新的 md5），key 自然变。 */
export const thumbKey = (asset: Any, size: ThumbSize): string | null => {
    if (!asset || !asset.data) {
        return null;
    }
    /*
     * 角色表每帧（作品在跑时 targetsUpdate 每帧来）给每个角色要一次 key，每次现拼一条字符串不值：
     * 按 asset 对象记住，字节 / id / 格式任何一个换了（setData 会整个换掉 data）就重拼。
     */
    const was = keyCache.get(asset);
    if (was && was.data === asset.data && was.assetId === asset.assetId && was.dataFormat === asset.dataFormat) {
        const hit = size === 64 ? was.k64 : was.k192;
        if (hit) {
            return hit;
        }
    }
    const key = `${size}:${asset.assetId ?? ''}.${asset.dataFormat ?? ''}:${asset.data.byteLength ?? asset.data.length ?? 0}`;
    const entry = (was && was.data === asset.data && was.assetId === asset.assetId && was.dataFormat === asset.dataFormat) ?
        was :
        {data: asset.data, assetId: asset.assetId, dataFormat: asset.dataFormat, k64: null, k192: null};
    if (size === 64) {
        entry.k64 = key;
    } else {
        entry.k192 = key;
    }
    keyCache.set(asset, entry);
    return key;
};
interface KeyEntry {
    data: unknown;
    assetId: unknown;
    dataFormat: unknown;
    k64: string | null;
    k192: string | null;
}
const keyCache = new WeakMap<object, KeyEntry>();

/** key → objectURL；Map 的插入序就是 LRU 序。 */
const ready = new Map<string, string>();
/** 做不出来的（坏图、不认识的格式）：别反复重试。 */
const failed = new Set<string>();

interface Job {
    key: string;
    asset: Any;
    size: ThumbSize;
    /** 有几处想要（看得见的格子、角色表）；归零就撤掉。 */
    wants: number;
}
const jobs = new Map<string, Job>();
/** 待做的 key，后进先出：最新滚进视野的最先做。 */
const queue: string[] = [];
let pumping = false;

if (import.meta.env.DEV && typeof window !== 'undefined') {
    // 探针看排队和成品用
    (window as Any).__assetThumbs = {ready, jobs, queue, failed, state: () => ({pumping})};
}

const keyListeners = new Map<string, Set<() => void>>();
const anyListeners = new Set<(key: string) => void>();

const touch = (key: string): string | undefined => {
    const url = ready.get(key);
    if (url !== undefined) {
        ready.delete(key);
        ready.set(key, url);
    }
    return url;
};

const store = (key: string, url: string): void => {
    ready.set(key, url);
    while (ready.size > MAX_READY) {
        const [oldKey, oldUrl] = ready.entries().next().value as [string, string];
        ready.delete(oldKey);
        URL.revokeObjectURL(oldUrl);
    }
    for (const fn of keyListeners.get(key) ?? []) {
        fn();
    }
    for (const fn of anyListeners) {
        fn(key);
    }
};

/** 换作品：旧作品的小图一张都不留。 */
const releaseAll = (): void => {
    for (const url of ready.values()) {
        URL.revokeObjectURL(url);
    }
    ready.clear();
    failed.clear();
};
let wired = false;
const wire = (): void => {
    if (wired) {
        return;
    }
    wired = true;
    try {
        engine.vm.runtime?.on?.('PROJECT_LOADED', releaseAll);
    } catch {
        wired = false;
    }
};

const loadImage = (url: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = url;
});

/** 把一张图画成最长边 size 的 PNG。矢量放大不失真，所以小的矢量图也画满；位图只缩不放。 */
const drawSmall = async (source: CanvasImageSource, w: number, h: number, size: number, vector: boolean): Promise<Blob | null> => {
    if (!w || !h) {
        w = h = size;
    }
    const k = vector ? size / Math.max(w, h) : Math.min(1, size / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k));
    const ch = Math.max(1, Math.round(h * k));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return null;
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, cw, ch);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
};

const render = async (asset: Any, size: ThumbSize): Promise<Blob | null> => {
    const format = String(asset.dataFormat ?? '').toLowerCase();
    const type = CONTENT_TYPES[format];
    if (!type) {
        // 视频造型：VM 把 encodeDataURI 换成了一张海报帧（load-costume），拿它缩
        const poster = typeof asset.encodeDataURI === 'function' ? asset.encodeDataURI() : '';
        if (!poster) {
            return null;
        }
        const img = await loadImage(poster);
        return drawSmall(img, img.naturalWidth, img.naturalHeight, size, false);
    }
    const blob = new Blob([asset.data], {type});
    if (format !== 'svg' && typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        try {
            return await drawSmall(bitmap, bitmap.width, bitmap.height, size, false);
        } finally {
            bitmap.close();
        }
    }
    const url = URL.createObjectURL(blob);
    try {
        const img = await loadImage(url);
        return await drawSmall(img, img.naturalWidth, img.naturalHeight, size, format === 'svg');
    } finally {
        URL.revokeObjectURL(url);
    }
};

/** 一帧做一张：解一张大图可能要几十毫秒，连着做会把编辑器卡住。 */
const pump = (): void => {
    if (pumping) {
        return;
    }
    let job: Job | undefined;
    while (queue.length && !job) {
        const key = queue.pop() as string;
        const candidate = jobs.get(key);
        if (candidate && !ready.has(key) && !failed.has(key)) {
            job = candidate;
        }
    }
    if (!job) {
        return;
    }
    pumping = true;
    const {key, asset, size} = job;
    render(asset, size)
        .then(blob => {
            if (blob) {
                store(key, URL.createObjectURL(blob));
            } else {
                failed.add(key);
            }
        })
        .catch(() => {
            failed.add(key);
        })
        .finally(() => {
            jobs.delete(key);
            requestAnimationFrame(() => {
                pumping = false;
                pump();
            });
        });
};

/** 有一处想要这张；返回撤回的函数。 */
const want = (key: string, asset: Any, size: ThumbSize): (() => void) => {
    wire();
    let job = jobs.get(key);
    if (job) {
        job.wants++;
    } else {
        job = {key, asset, size, wants: 1};
        jobs.set(key, job);
    }
    queue.push(key);
    pump();
    return () => {
        const j = jobs.get(key);
        if (j && --j.wants <= 0) {
            jobs.delete(key);
        }
    };
};

/**
 * 现成的小图，或者 null（同时排进队，不看可见性）。给角色表这种「一个角色一张」的数据层用；
 * 格子成百上千的用 {@link AssetThumb}。做好了会通知 {@link onThumbReady}。
 */
export const thumbUrlNow = (asset: Any, size: ThumbSize): string | null => {
    const key = thumbKey(asset, size);
    if (!key) {
        return null;
    }
    const url = touch(key);
    if (url !== undefined) {
        return url;
    }
    if (!failed.has(key) && !jobs.has(key)) {
        // 数据层没有「看不见了」这回事，排上就让它做完
        want(key, asset, size);
    }
    return null;
};

/** 有一张小图做好了（参数是它的 key）。 */
export const onThumbReady = (fn: (key: string) => void): (() => void) => {
    anyListeners.add(fn);
    return () => {
        anyListeners.delete(fn);
    };
};

/* ---- 可见性：所有格子共用一个 IntersectionObserver ---- */

const visibleHandlers = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | null = null;
const watchVisible = (el: Element, fn: (visible: boolean) => void): (() => void) => {
    if (typeof IntersectionObserver !== 'function') {
        fn(true);
        return () => fn(false);
    }
    if (!observer) {
        observer = new IntersectionObserver(entries => {
            for (const e of entries) {
                visibleHandlers.get(e.target)?.(e.isIntersecting);
            }
        }, {rootMargin: '200px'});
    }
    visibleHandlers.set(el, fn);
    observer.observe(el);
    return () => {
        observer?.unobserve(el);
        visibleHandlers.delete(el);
        fn(false);
    };
};

const subscribeKey = (key: string | null, fn: () => void): (() => void) => {
    if (!key) {
        return () => undefined;
    }
    let set = keyListeners.get(key);
    if (!set) {
        set = new Set();
        keyListeners.set(key, set);
    }
    set.add(fn);
    return () => {
        set?.delete(fn);
        if (set?.size === 0) {
            keyListeners.delete(key);
        }
    };
};

/**
 * 一个素材的缩略图 `<img>`。看得见了才排队做；没做好之前先空着（显示上一张，如果换过图）。
 * 不认识的东西（没有 asset）就什么都不画，和原来 `url ? <img> : null` 一样。
 */
export const AssetThumb: React.FC<{asset: Any; size: ThumbSize; className?: string}> = ({asset, size, className}) => {
    const key = thumbKey(asset, size);
    const url = useSyncExternalStore(
        React.useCallback((fn: () => void) => subscribeKey(key, fn), [key]),
        () => (key ? ready.get(key) ?? null : null)
    );
    const [el, setEl] = useState<HTMLImageElement | null>(null);
    // 新图做好之前接着显示旧的那张：画板每保存一笔就换一次 asset，不能每次都闪一下空白
    const last = useRef<string | null>(null);
    if (url) {
        last.current = url;
    }
    useEffect(() => {
        if (!key || !el || url || failed.has(key)) {
            return undefined;
        }
        let undo: (() => void) | null = null;
        const stop = watchVisible(el, visible => {
            if (visible && !undo) {
                undo = want(key, asset, size);
            } else if (!visible && undo) {
                undo();
                undo = null;
            }
        });
        return () => {
            stop();
            undo?.();
        };
    }, [key, el, url, asset, size]);
    useEffect(() => {
        if (key && url) {
            touch(key);
        }
    }, [key, url]);
    if (!asset) {
        return null;
    }
    const shown = url ?? last.current;
    return <img ref={setEl} className={className} src={shown ?? undefined} alt="" draggable={false} />;
};
