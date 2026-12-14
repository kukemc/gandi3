/**
 * 进房预取：在把文档落进 VM 之前，把文档里用到的素材一次性并发取回来，放进 storage 的内置缓存。
 *
 * 为什么要有这一步：落地时同步引擎一个角色一个角色、一个造型一个造型地 `await` 装素材，每个素材都向协作服务
 * 要一次（带 Authorization 的跨域请求 → 预检 → 服务端查对象存储 → 307 跳对象存储），全串行。几十个素材、
 * 每个往返 1–3 秒，进一个房间就要一两分钟。
 *
 * 这里先向协作服务**要一次**整批的对象存储直连地址（POST assets-sign），再有限并发地直接从对象存储取字节。
 * 取到的字节按 md5 放进 storage 的内置缓存；之后同步引擎照常 loadCostumeRecord / loadSoundRecord，
 * storage 先查内置缓存，命中就不再走网络。落地本身（顺序、ID、合并）一点没动。
 *
 * 全部是尽力而为：接口不存在（老服务）、签不出来（没配对象存储）、某个文件 404（老房间素材在服务端磁盘上）、
 * 超时 —— 都只是这一个素材没预取到，落地时照旧走老路去取。SVG 也预取：服务端把它签成附件下载
 * （不会在对象存储的域名下被当网页渲染），这里只 fetch 字节。
 */
import * as Y from 'yjs';
import {engine} from '@/vm/engine';
import {api} from './client/api';
import {table} from './model/doc';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 同时下载几个。对象存储是 HTTP/1.1 时浏览器每个源最多 6 个连接，再多也只是排队。 */
const CONCURRENCY = 6;
/** 单个文件最多等多久（大音频在慢网上也该下完；超了就交给老路）。 */
const PER_FILE_TIMEOUT_MS = 60_000;
/** 签名接口最多等多久：比它慢还不如直接走老路。 */
const SIGN_TIMEOUT_MS = 10_000;

export interface PrefetchStats {
    total: number;
    fetched: number;
    cached: number;
    skipped: number;
    failed: number;
    ms: number;
}

const MD5EXT = /^[0-9a-f]{32}\.[a-z0-9]{1,8}$/;

/**
 * 文档里用到的素材，md5ext → 它的名字（只有 Gandi 代码文件用得上：名字叫 extension 的 .js 是扩展文件）。
 * 造型 / 声音来自所有角色（含休眠场景的），代码文件来自 gandi.assets。去重。
 */
export const documentAssetsNamed = (doc: Y.Doc): Map<string, string> => {
    const out = new Map<string, string>();
    doc.getMap<Y.Map<Any>>('targets').forEach(y => {
        for (const kind of ['costumes', 'sounds'] as const) {
            table(y, kind).forEach((rec: Any) => {
                const md5ext = rec?.md5ext;
                if (typeof md5ext === 'string' && MD5EXT.test(md5ext) && !out.has(md5ext)) {
                    out.set(md5ext, '');
                }
            });
        }
    });
    const files = (doc.getMap<Any>('gandi').get('assets') as Y.Map<Any> | undefined);
    files?.forEach?.((rec: Any) => {
        const md5ext = rec?.md5ext;
        if (typeof md5ext === 'string' && MD5EXT.test(md5ext) && !out.has(md5ext)) {
            out.set(md5ext, typeof rec?.name === 'string' ? rec.name : '');
        }
    });
    return out;
};

export const documentAssets = (doc: Y.Doc): string[] => [...documentAssetsNamed(doc).keys()];

/**
 * 和 VM 装素材时认的类型一致（load-costume / load-sound / gandi-load-asset）：
 * 内置缓存按 id 取，类型只是附在记录上；但类型错了 storage 会按错的类型解析，所以照抄 VM 的规则。
 */
const assetTypeFor = (ext: string, name = ''): Any => {
    const T = engine.storage.AssetType;
    if (ext === 'svg') return T.ImageVector;
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return T.ImageBitmap;
    if (['wav', 'mp3', 'ogg', 'm4a', 'aac', 'flac', 'webm'].includes(ext)) return T.Sound;
    // Gandi 代码文件（gandi-load-asset.js）
    if (T.Python && ext === T.Python.runtimeFormat) return T.Python;
    if (T.Json && ext === T.Json.runtimeFormat) return T.Json;
    if (T.JavaScript && ext === T.JavaScript.runtimeFormat) {
        return T.Extension && name.toLowerCase() === T.Extension.name.toLowerCase() ? T.Extension : T.JavaScript;
    }
    if (T.GLSL && ext === T.GLSL.runtimeFormat) return T.GLSL;
    return name ? (T.File || T.Json || null) : null;
};

const alreadyCached = (md5: string): boolean => !!engine.storage.builtinHelper?.assets?.[md5]?.data;

const fetchWithTimeout = async (url: string, signal: AbortSignal): Promise<Uint8Array | null> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PER_FILE_TIMEOUT_MS);
    const onAbort = (): void => ctl.abort();
    signal.addEventListener('abort', onAbort);
    try {
        // 直连对象存储：签名在 URL 里，不带凭据，不触发预检
        const res = await fetch(url, {signal: ctl.signal, credentials: 'omit', cache: 'force-cache'});
        if (!res.ok) return null;
        return new Uint8Array(await res.arrayBuffer());
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
    }
};

/**
 * 预取文档里的素材。onProgress(done, total) 用来驱动进房进度条；signal 中止时尽快返回。
 * 永远不抛：失败的素材留给落地时的老路。
 */
export const prefetchRoomAssets = async (
    room: string,
    doc: Y.Doc,
    opts: {signal?: AbortSignal; onProgress?: (done: number, total: number) => void} = {}
): Promise<PrefetchStats> => {
    const started = performance.now();
    const signal = opts.signal ?? new AbortController().signal;
    const named = documentAssetsNamed(doc);
    const all = [...named.keys()];
    const stats: PrefetchStats = {total: all.length, fetched: 0, cached: 0, skipped: 0, failed: 0, ms: 0};
    const want = all.filter(name => {
        const [md5, ext] = name.split('.');
        if (alreadyCached(md5)) {
            stats.cached++;
            return false;
        }
        // 不认识的类型：交给老路
        if (!assetTypeFor(ext, named.get(name))) {
            stats.skipped++;
            return false;
        }
        return true;
    });
    let done = stats.cached + stats.skipped;
    opts.onProgress?.(done, stats.total);
    if (!want.length) {
        stats.ms = Math.round(performance.now() - started);
        return stats;
    }

    let urls: Record<string, string> = {};
    try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), SIGN_TIMEOUT_MS);
        const onAbort = (): void => ctl.abort();
        signal.addEventListener('abort', onAbort);
        try {
            urls = await api.signAssets(room, want, ctl.signal);
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
        }
    } catch (e) {
        // 老的协作服务没有这个接口，或者网络问题：整体退回老路
        console.info('[collab] asset prefetch unavailable, loading assets one by one', e);
        urls = {};
    }

    const queue = want.filter(name => typeof urls[name] === 'string');
    stats.skipped += want.length - queue.length;
    done += want.length - queue.length;
    opts.onProgress?.(done, stats.total);

    const worker = async (): Promise<void> => {
        while (queue.length && !signal.aborted) {
            const name = queue.shift()!;
            const [md5, ext] = name.split('.');
            const bytes = await fetchWithTimeout(urls[name], signal);
            if (bytes && bytes.byteLength) {
                try {
                    engine.storage.builtinHelper._store(assetTypeFor(ext, named.get(name)), ext, bytes, md5);
                    stats.fetched++;
                } catch {
                    stats.failed++;
                }
            } else {
                stats.failed++;
            }
            done++;
            opts.onProgress?.(done, stats.total);
        }
    };
    await Promise.all(Array.from({length: Math.min(CONCURRENCY, queue.length)}, worker));
    stats.ms = Math.round(performance.now() - started);
    return stats;
};
