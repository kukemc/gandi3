/**
 * 装作品之前先把素材要起来。
 *
 * 社区里的作品文件只有一份 project.json，造型、声音全从素材站取。VM 要先把整份 JSON 解开、校验
 * （ajv 过一遍几 MB 的 JSON）、反序列化，才开始要第一个素材 —— 大作品这一段一秒多，网络全程闲着。
 * 这里抢在 VM 前面把 project.json 读出来、列出它引用的素材，交给 fetchTool 先取；VM 轮到它们时
 * 接上已经在路上的请求。
 *
 * 只是提前，不改结果：作品文件里自己带着的素材不取（VM 从文件里读），读不懂的文件（zip64、加密、
 * 浏览器没有 DecompressionStream）就不预取，一切照旧。
 *
 * 作品文件是只装着一份 project.json 的 zip 时（社区的作品文件就是），把读出来的文字直接交给 VM，
 * 不让它再解一遍：VM 用 JSZip 一小块一小块地解，每一块都排在几百个素材请求的回调后面，实测校验从
 * 1.2 s 拖到 8 s。对 VM 这两种输入是同一回事（只有 project.json 的 zip 它本来就扔掉 zip、只用 JSON），
 * 文字那一路还多一步「造型数组是空的先补占位造型」，zip 那一路缺了它整份作品校验不过。
 */

import {gandiAssetUrl} from './assetHosts';
import {prefetchAssets} from './fetchTool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 素材文件名：md5 加后缀。VM 取的时候后缀一律小写（load-costume / load-sound / gandi-load-asset）。 */
const ASSET_NAME = /^([0-9a-f]{32})\.([a-z0-9]+)$/i;

interface ZipEntry {
    name: string;
    method: number;
    flags: number;
    compressedSize: number;
    localOffset: number;
}

/** 只读中央目录：文件名和位置。读不懂（不是 zip、zip64）返回 null。 */
const zipEntries = (bytes: Uint8Array): ZipEntry[] | null => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // 目录结尾记录在最后 22 字节到 64 KB（带注释）之间
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            end = i;
            break;
        }
    }
    if (end < 0) return null;
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff) return null;
    const decoder = new TextDecoder();
    const entries: ZipEntry[] = [];
    for (let i = 0; i < count; i++) {
        if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) return null;
        const nameLength = view.getUint16(at + 28, true);
        entries.push({
            flags: view.getUint16(at + 8, true),
            method: view.getUint16(at + 10, true),
            compressedSize: view.getUint32(at + 20, true),
            localOffset: view.getUint32(at + 42, true),
            name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
        });
        at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return entries;
};

const readEntry = async (bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array | null> => {
    // 加密的不读
    if (entry.flags & 1) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const local = entry.localOffset;
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) return null;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) return data;
    if (entry.method !== 8 || typeof DecompressionStream === 'undefined') return null;
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
};

interface ProjectFile {
    text: string;
    /** 作品文件里自己带着的文件名（小写，不带目录） */
    carried: Set<string>;
    /** zip 里只有这一份 project.json */
    onlyJson: boolean;
}

const readProject = async (data: ArrayBuffer | string): Promise<ProjectFile | null> => {
    if (typeof data === 'string') return {text: data, carried: new Set(), onlyJson: false};
    const bytes = new Uint8Array(data);
    // 不是 zip（PK）就当是 JSON 文字
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return {text: new TextDecoder().decode(bytes), carried: new Set(), onlyJson: false};
    }
    const entries = zipEntries(bytes);
    if (!entries) return null;
    const json = entries.find(entry => entry.name === 'project.json' || entry.name.endsWith('/project.json'));
    if (!json) return null;
    const raw = await readEntry(bytes, json);
    if (!raw) return null;
    const carried = new Set(entries.map(entry => entry.name.slice(entry.name.lastIndexOf('/') + 1).toLowerCase()));
    // 目录项（以 / 结尾）不算文件
    const files = entries.filter(entry => !entry.name.endsWith('/'));
    const onlyJson = files.length === 1 && files[0].name === 'project.json';
    return {text: new TextDecoder().decode(raw), carried, onlyJson};
};

/**
 * 作品引用的素材名：造型、声音、Gandi 的文件，所有场景、资源库里的都算。凡是带 md5ext 的对象都是素材描述，
 * 积木（blocks）里没有，跳过省时间。
 */
const referencedAssets = (project: Any): Set<string> => {
    const names = new Set<string>();
    const stack: Any[] = [project];
    while (stack.length) {
        const node = stack.pop();
        if (Array.isArray(node)) {
            for (const item of node) if (item && typeof item === 'object') stack.push(item);
            continue;
        }
        if (typeof node.md5ext === 'string') {
            const match = ASSET_NAME.exec(node.md5ext);
            if (match) names.add(`${match[1]}.${match[2].toLowerCase()}`);
        }
        for (const key in node) {
            if (key === 'blocks' || key === 'comments') continue;
            const value = node[key];
            if (value && typeof value === 'object') stack.push(value);
        }
    }
    return names;
};

/** 作品文件里的 project.json 文字（JSON 文本原样返回）；读不出来是 null。打不开的作品靠它找回自己的版本历史。 */
export const readProjectText = async (data: ArrayBuffer | string): Promise<string | null> => {
    try {
        return (await readProject(data))?.text ?? null;
    } catch {
        return null;
    }
};

interface Prefetch {
    /** 交给 vm.loadProject 的：能直接给 JSON 文字就给文字，否则原样 */
    input: ArrayBuffer | string;
    /** 装完（或失败）时调，丢掉没人来拿的 */
    release: () => void;
}

/** 开始预取这份作品要从素材站取的素材。出任何问题都只是不预取，作品原样交给 VM。 */
export const prefetchProjectAssets = async (data: ArrayBuffer | string, storage: Any): Promise<Prefetch> => {
    const untouched = {input: data, release: () => undefined};
    try {
        const project = await readProject(data);
        if (!project) return untouched;
        const urls: string[] = [];
        for (const name of referencedAssets(JSON.parse(project.text))) {
            if (project.carried.has(name)) continue;
            // 内置的（空白背景、小猫）storage 自己有，不走网络
            if (storage.get?.(name.slice(0, 32))) continue;
            urls.push(gandiAssetUrl(name));
        }
        return {input: project.onlyJson ? project.text : data, release: prefetchAssets(urls)};
    } catch {
        return untouched;
    }
};
