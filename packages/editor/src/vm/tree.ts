import {engine, targetById} from './engine';
import {costumeKey, displayName} from './displayName';
import {t as i18nT} from '@/i18n';
import {
    baseName as pageBaseName,
    deleteFile as deletePage,
    folderOf as pageFolder,
    getFile as getPage,
    listFiles as listPages,
    onCodeFilesChanged,
    renameFile as renamePage,
    setFileOrder,
    setFilePath
} from '@/files/codeFiles';
import {
    checkName as checkFileName,
    currentFiles,
    freeName as freeFileName,
    getFileById,
    moveFile as moveCodeFile,
    renameFile as renameCodeFile,
    ROOT_PLACE,
    type FilePlace,
    type GandiFile
} from '@/files/gandiFiles';
import {push} from '@/panels/sprites/treeUndo';
import {toast} from '@/ui/toast';
import {PartsSignature} from './partsSignature';
import {
    applyEngineRekey, diffCostumeKeys, invertEngineRekey, rekeyEngineStore, type EngineRekey
} from './engineKeys';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * 角色栏的统一文件夹树：舞台是根，角色和文件是它的子节点，角色里放造型 / 声音 / 积木页 / 文件。
 *
 * 数据层（scratch-vm 的 `util/folder-tree`）里每个条目有自己的 `folder` 字段（路径用 `/` 分隔，
 * 空串是所在容器的根），名字是纯名字：
 *
 * - **舞台级容器**（containerId = 舞台 id）：里面是这个场景的角色（`sprite.folder`）、舞台自己的
 *   造型 / 声音 / 积木页，和 owner 为空串（根目录）或舞台 id 的代码文件；
 * - **角色级容器**（containerId = 角色 id）：它自己的造型 / 声音 / 积木页、owner 是它的代码文件。
 *
 * 每个 target 一份 `folders` 清单（`target.sprite.folders`，含空文件夹和各级祖先）；清单漏写的
 * （别的编辑器改过）由这里按条目补齐，所以 {@link listFolders} 永远是「清单 ∪ 条目实际在用的」。
 *
 * 这里是**唯一**改文件夹的地方：界面里的菜单、拖放、键盘都走这些函数，不要直接改字段，
 * 也不要再往名字里拼前缀。每个改动记一步撤销（panels/sprites/treeUndo），一次操作一步。
 */

export type ItemKind = 'sprite' | 'costume' | 'sound' | 'page' | 'file';

/** 路径分隔符。 */
export const SEP = '/';

/**
 * 默认文件夹的名字（[放造型的, 放声音的]）；和 scratch-vm `util/folder-tree` 的 DEFAULT_FOLDERS 是同一个约定。
 * 它们按需出现：新建的角色 / 舞台只为手上有的那一类建，另一类等第一次加进来时由 VM 建；
 * 用户删掉、改名、挪走之后不再自动建（VM 的 `sprite.autoFolders` 记着哪一类还没建过）。
 */
// 会写进作品的数据，不随界面语言变
export const DEFAULT_FOLDERS: readonly string[] = ['造型', '声音']; // @i18n-ignore

/** 舞台的那两个（背景放「背景」）；和 scratch-vm 的 STAGE_DEFAULT_FOLDERS 是同一个约定，顺序对齐：0 图、1 声音。 */
export const STAGE_DEFAULT_FOLDERS: readonly string[] = ['背景', '声音']; // @i18n-ignore

/** VM 的 `sprite.autoFolders` 里记的种类，下标和默认文件夹名对齐（scratch-vm 的 AUTO_FOLDER_KINDS）。 */
const AUTO_KINDS: readonly string[] = ['costume', 'sound'];

/** 一个容器的默认文件夹名：舞台和角色各一套。给 id 或 target 都行，找不到的按角色算。 */
export const defaultFoldersOf = (target: string | {isStage?: boolean} | null | undefined): readonly string[] => {
    const one = typeof target === 'string' ? targetById(target) : target;
    return one?.isStage ? STAGE_DEFAULT_FOLDERS : DEFAULT_FOLDERS;
};

export interface TreeItem {
    kind: ItemKind;
    /** 角色：它的 target id；造型 / 声音：自己的 id；积木页：页 id；文件：文件 id。 */
    id: string;
    /** 条目所在（或所属）的 target：角色是它自己，造型 / 声音 / 积木页是所属角色或舞台，文件是 owner（根目录的文件是舞台）。 */
    targetId: string;
    /** 容器：舞台级（舞台 id）或角色级（角色 id）；角色这一类的容器是舞台。 */
    containerId: string;
    /**
     * 显示名（角色 / 造型 / 声音：VM 里的运行名 `rawName` 去掉导入的老前缀 `A//` 现算的，见 vm/displayName）。
     * 积木页是路径的最后一段（根页可以是空串）；文件不带后缀（`fileName` 另给）。界面显示、改名输入框初始值都用它；
     * 找东西用 `id`，要运行名用 `rawName`。
     */
    name: string;
    /** 角色 / 造型 / 声音：VM 里的运行名，脚本引用的就是它；其它种类没有。 */
    rawName?: string;
    /** 所在文件夹，空串 = 容器的根。 */
    folder: string;
    /** 原有顺序里的下标：角色 = 角色栏顺序，造型 / 声音 = VM 数组下标，积木页 = order 的名次，文件 = 按名字排的名次。 */
    index: number;
    /** 积木页：是不是角色 / 舞台自己的第一页（不能进文件夹、不能删）。 */
    isRoot?: boolean;
    /** 文件：带后缀的名字。 */
    fileName?: string;
}

export interface TreeFolder {
    /** 完整路径，根是空串。 */
    path: string;
    /** 最后一段，根是空串。 */
    name: string;
    /** 子文件夹，按清单里的先后。 */
    folders: TreeFolder[];
    /** 直接在这一层的条目：先角色，再积木页、造型、声音、文件；各类里保持它们原有的顺序。 */
    items: TreeItem[];
    /**
     * 这一层从上到下该怎么画：子文件夹和条目混在一起，已经按「手动顺序，没有就按默认规则」排好。
     * 主积木页（角色自带的那一页）不在里面，它没有自己的行。
     */
    children: TreeChild[];
    /** 这一层有没有手动排过（有记录）。 */
    manual: boolean;
}

/** 一层里的一个子项。`key` 是它在手动顺序里的写法（见 {@link orderKeyOf}、{@link folderOrderKey}）。 */
export type TreeChild =
    | {type: 'folder'; key: string; folder: TreeFolder}
    | {type: 'item'; key: string; item: TreeItem};

/** 每层的手动顺序：文件夹路径（根是空串）→ 这一层的子项 key。和 scratch-vm 的 `sprite.order` 同形。 */
export type OrderMap = Record<string, string[]>;

/** 文件夹的样式。图标 id 见 panels/sprites/folderIcons，颜色是 #rrggbb。 */
export interface FolderStyle {
    icon?: string;
    colour?: string;
}
export type FolderStyleMap = Record<string, FolderStyle>;

const ORDER_PREFIX: Record<ItemKind, string> = {sprite: 's', page: 'p', costume: 'c', sound: 'n', file: 'x'};

/** 条目在手动顺序里的 key：`种类字母:id`（角色 s、积木页 p、造型 c、声音 n、代码文件 x）。 */
export const orderKeyOf = (item: {kind: ItemKind; id: string}): string => `${ORDER_PREFIX[item.kind]}:${item.id}`;

/** 文件夹在它上一层的手动顺序里的 key：`f:文件夹名`（只在那一层里有意义）。 */
export const folderOrderKey = (path: string): string => `f:${baseName(path)}`;

/* 路径小工具 ----------------------------------------------------------------- */

/** 路径的最后一段：文件夹叫什么。 */
export const baseName = (path: string): string => path.slice(path.lastIndexOf(SEP) + 1);

/** 上一级路径，顶层文件夹的上一级是空串。 */
export const parentOf = (path: string): string => {
    const cut = path.lastIndexOf(SEP);
    return cut === -1 ? '' : path.slice(0, cut);
};

export const joinPath = (folder: string, name: string): string => (folder ? `${folder}${SEP}${name}` : name);

/** 路径是不是在文件夹里面（不含它自己）。 */
export const isInside = (path: string, folder: string): boolean =>
    folder === '' ? path !== '' : path.startsWith(`${folder}${SEP}`);

/** 规范化：每段 trim、去空段。 */
export const normalizePath = (path: string): string =>
    path.split(SEP).map(part => part.trim()).filter(Boolean).join(SEP);

/** 路径和它所有的祖先，由外到里。 */
const withAncestors = (path: string): string[] => {
    const out: string[] = [];
    let at = '';
    for (const part of normalizePath(path).split(SEP).filter(Boolean)) {
        at = joinPath(at, part);
        out.push(at);
    }
    return out;
};

/* 变更通知 ------------------------------------------------------------------- */

const listeners = new Set<() => void>();
let version = 0;
let wired = false;
let pending = false;

/** 变更攒到下一个微任务再发：一次操作改好几处，订阅者只该重画一次。 */
export const notifyTreeChanged = (): void => {
    if (pending) {
        return;
    }
    pending = true;
    queueMicrotask(() => {
        pending = false;
        version += 1;
        for (const fn of listeners) {
            fn();
        }
    });
};

/*
 * targetsUpdate 只在「树会变样」的时候才算数。
 *
 * 作品跑起来时只要有角色在动它就每帧来一次，而那九成九只是坐标变了。每次都通知的话，角色栏、造型条、
 * 声音列表跟着每帧重画（实测小镇演示从 60 帧掉到 30 帧）。树只跟名单、名字、文件夹、顺序有关，
 * 把这些拼成一串，和上一次一样就不出声。
 */
// 逐项比，不拼长串：角色、造型多的作品里，每帧 join 一条几十 KB 的字符串是编辑器最大的一笔（见 partsSignature）
const targetsSignature = new PartsSignature();
const onTargetsUpdate = (data: Any): void => {
    const sig = targetsSignature;
    try {
        sig.begin();
        sig.add(data?.editingTarget ?? '');
        for (const one of (data?.targetList ?? []) as Any[]) {
            // 文件夹清单、顺序、样式可能被原地改，按内容比（它们都很短）
            sig.add(one.id);
            sig.add(one.name);
            sig.add(one.folder ?? '');
            sig.add(JSON.stringify(one.folders ?? null));
            sig.add(JSON.stringify(one.autoFolders ?? null));
            sig.add(JSON.stringify(one.order ?? null));
            sig.add(JSON.stringify(one.folderStyles ?? null));
            const costumes = (one.costumes ?? []) as Any[];
            sig.add(costumes.length);
            for (let i = 0; i < costumes.length; i++) {
                sig.add(costumes[i].name);
                sig.add(costumes[i].folder ?? '');
            }
            const sounds = (one.sounds ?? []) as Any[];
            sig.add(sounds.length);
            for (let i = 0; i < sounds.length; i++) {
                sig.add(sounds[i].name);
                sig.add(sounds[i].folder ?? '');
            }
        }
    } catch {
        // 拼不出来就当它变了：多画一次总比漏画强
        sig.invalidate();
        notifyTreeChanged();
        return;
    }
    if (sig.commit()) {
        notifyTreeChanged();
    }
};

const wire = (): void => {
    if (wired) {
        return;
    }
    wired = true;
    const rt = engine.vm.runtime as Any;
    // 造型 / 声音 / 角色的文件夹字段、角色增删改名、换作品、换场景：都可能让树变样
    for (const name of ['TARGET_COSTUME_CHANGED', 'SOUNDS_CHANGED', 'TARGET_SIMPLE_PROPERTY_CHANGED',
        'GANDI_ASSET_UPDATE', 'GANDI_ASSET_UPDATE_FROM_SERVER', 'SCENES_UPDATE']) {
        rt?.on?.(name, notifyTreeChanged);
    }
    engine.vm.on?.('targetsUpdate', onTargetsUpdate);
    engine.vm.on?.('PROJECT_LOADED', notifyTreeChanged);
    onCodeFilesChanged(notifyTreeChanged);
};

/**
 * 订阅「树变了」：文件夹增删改名、条目换了文件夹、角色 / 造型 / 声音 / 页 / 文件增删改名，
 * 以及协作里别人改的。
 */
export const onTreeChanged = (fn: () => void): (() => void) => {
    wire();
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

/** 给 useSyncExternalStore 用的版本号：每次树变了加一。 */
export const treeVersion = (): number => version;

/* 读 ------------------------------------------------------------------------- */

/** 现在编辑场景的舞台。 */
const editingStage = (): Any => {
    const rt = engine.vm.runtime as Any;
    return rt?.getEditingStage?.() ?? rt?.getTargetForStage?.() ?? null;
};

/** 这个舞台容器里的角色（同一场景的原始角色，不含模块）。 */
const spritesOfStage = (stage: Any): Any[] => {
    const rt = engine.vm.runtime as Any;
    const peers: Any[] = rt?.scenes?.peerTargets?.(stage) ?? rt?.targets ?? [];
    return peers.filter(t => t.isOriginal !== false && !t.isStage && !t.isModule);
};

/** 一个 target 现在的文件夹清单（只是存着的那份，不含条目隐含的）。 */
const storedFolders = (target: Any): string[] => (target?.sprite?.folders ?? []) as string[];

const itemsOf = (containerId: string): TreeItem[] => {
    const target = targetById(containerId);
    if (!target) {
        return [];
    }
    const out: TreeItem[] = [];
    if (target.isStage) {
        spritesOfStage(target).forEach((sprite, index) => {
            out.push({
                kind: 'sprite', id: sprite.id, targetId: sprite.id, containerId, name: displayName(sprite.getName(), true),
                rawName: sprite.getName(),
                folder: sprite.folder ?? '', index
            });
        });
    }
    listPages(target.id).forEach((file, index) => {
        out.push({
            kind: 'page', id: file.id, targetId: target.id, containerId, name: pageBaseName(file.path),
            folder: index === 0 ? '' : pageFolder(file.path), index, isRoot: index === 0
        });
    });
    ((target.sprite?.costumes ?? []) as Any[]).forEach((costume, index) => {
        out.push({
            kind: 'costume', id: costume.id, targetId: target.id, containerId, name: displayName(costume.name), rawName: costume.name,
            folder: costume.folder ?? '', index
        });
    });
    ((target.sprite?.sounds ?? []) as Any[]).forEach((sound, index) => {
        out.push({
            kind: 'sound', id: sound.id, targetId: target.id, containerId, name: displayName(sound.name), rawName: sound.name,
            folder: sound.folder ?? '', index
        });
    });
    // 根目录（owner 空）的文件算舞台这个根的；只算编辑场景的那个舞台，别的场景的舞台不重复显示
    const primary = editingStage();
    const files = currentFiles()
        .filter(f => f.owner === target.id || (!f.owner && target.isStage && primary?.id === target.id))
        .sort((a, b) => a.fileName.localeCompare(b.fileName));
    files.forEach((file, index) => {
        out.push({
            kind: 'file', id: file.id, targetId: file.owner || target.id, containerId, name: file.name,
            fileName: file.fileName, folder: file.folder, index
        });
    });
    return out;
};

/**
 * 容器自己的那一页（主积木页）的 id：它在树里永远不单独占一行。
 *
 * 它和角色是一体的：点角色 / 舞台就是打开它，不显示、不改名、不移动。旧数据里给它起过名字的
 * 照样不画，名字留在数据里不动。
 */
export const hiddenRootPageOf = (containerId: string): string | null =>
    listPages(containerId)[0]?.id ?? null;

/* 舞台这一层：角色和舞台自己的背景 / 声音不放在同一个文件夹里 ---------------------- */

/**
 * 舞台级的文件夹同时装两种东西：这个场景的角色，和舞台自己的背景 / 声音。混在一个文件夹里，把图拖进
 * 「放角色的文件夹」就成了舞台的背景。所以新放进去的东西要守一条：**同一条路径上不混放** ——
 * 背景 / 声音要去的文件夹，它自己、它的上级、它里面各层都不能有角色；角色要去的文件夹反过来也一样。
 * 舞台的根不受限，积木页和代码文件不受限，角色自己的文件夹（容器是角色）不受限。
 * 旧作品里已经混放的照常显示，不强制迁移，只是不再往里加。
 *
 * @param deep 假：只看 `folder` 自己和它的上级（整个文件夹搬进去时用，文件夹里面是它自己带来的）
 * @returns 不能放的原因（给人看的一句话）；能放是 null
 */
const holdClash = (containerId: string, folder: string, kind: ItemKind, deep: boolean): string | null => {
    const path = normalizePath(folder);
    if (!path || (kind !== 'sprite' && kind !== 'costume' && kind !== 'sound')) {
        return null;
    }
    const target = targetById(containerId);
    if (!target?.isStage) {
        return null;
    }
    const wantsSprites = kind === 'sprite';
    // 挡路的是另一类：角色要进来就看背景 / 声音，背景 / 声音要进来就看角色
    const others: string[] = wantsSprites ?
        [...((target.sprite?.costumes ?? []) as Any[]), ...((target.sprite?.sounds ?? []) as Any[])]
            .map(one => String(one.folder ?? '')) :
        spritesOfStage(target).map(sprite => String(sprite.folder ?? ''));
    const blocked = others.some(at => at !== '' &&
        (at === path || isInside(path, at) || (deep && isInside(at, path))));
    if (!blocked) {
        return null;
    }
    return wantsSprites ? i18nT('此文件夹用于存放舞台的背景或声音') : i18nT('此为角色文件夹');
};

/** 这个文件夹为什么不能放这一类东西；能放是 null。规则见 {@link holdClash}。 */
export const holdProblem = (containerId: string, folder: string, kind: ItemKind): string | null =>
    holdClash(containerId, folder, kind, true);

/** 容器的这个文件夹能不能放这一类东西（拖放、菜单、moveItem 共用这一条）。 */
export const canHold = (containerId: string, folder: string, kind: ItemKind): boolean =>
    holdProblem(containerId, folder, kind) === null;

/* 引擎存档里的键跟着文件夹走 ------------------------------------------------------ */

/** 引擎层把存档挂在 extensionStorage 的这个键下（engine/objects.ts 的 STORE_KEY）；不从那里引，它反过来引这个文件。 */
const ENGINE_STORE_KEY = 'gandi3.engine';

/** 这个角色 / 舞台的引擎存档；没有就是 null（不为了改键去建一份）。克隆体的数据在本体上。 */
const engineStoreOf = (targetId: string): unknown => {
    const target = targetById(targetId);
    const original = target && target.isOriginal === false ? (target.sprite?.clones?.[0] ?? target) : target;
    return original?.extensionStorage?.[ENGINE_STORE_KEY] ?? null;
};

/** 造型 id → 它在引擎存档里的全名（文件夹//名字）。 */
const costumeKeysOf = (targetId: string): Map<string, string> =>
    new Map(((targetById(targetId)?.sprite?.costumes ?? []) as Any[])
        .map(costume => [String(costume.id), costumeKey(costume)] as [string, string]));

/**
 * 存档被这里直接改了键：让引擎层把这个角色的版本推到最新、扔掉缓存（VM 的碰撞索引也靠这个版本号失效）。
 * 走全局钩子而不是 import engine/objects：那个文件引这个文件。引擎层没装（没有钩子）时没有缓存可扔。
 */
const engineKeysChanged = (targetId: string): void => {
    (globalThis as Any).__gandi3EngineNotify?.(targetId);
};

const replayEngineRekey = (targetId: string, rekey: EngineRekey | null): void => {
    if (rekey && applyEngineRekey(engineStoreOf(targetId), rekey)) {
        engineKeysChanged(targetId);
    }
};

/** 文件夹路径的变化（树的写法，`/`）翻成引擎存档的写法（`//`）。 */
const engineFolderMap = (map: (path: string) => string) =>
    (mark: string): string => enginePath(map(folderFromEngine(mark)));

/**
 * 做一件会让造型换全名的事（改名、挪文件夹），做完把引擎存档里跟着全名走的键一起改掉。
 * 给不进撤销栈的改动用（造型改名）；文件夹操作走 {@link recorded}，那里连撤销一起管。
 */
export const withCostumeKeys = <T>(targetId: string, run: () => T): T => {
    const before = costumeKeysOf(targetId);
    const result = run();
    if (rekeyEngineStore(engineStoreOf(targetId), {costumes: diffCostumeKeys(before, costumeKeysOf(targetId))})) {
        engineKeysChanged(targetId);
    }
    return result;
};

/** 容器里的所有条目（扁平）。 */
export const listItems = (containerId: string): TreeItem[] => itemsOf(containerId);

/**
 * 一个条目现在放在哪个文件夹里。找不到条目是 ''。
 * @param kind 种类
 * @param targetId 条目所在的 target（角色就是它自己）
 * @param itemId 条目 id
 */
export const folderOf = (kind: ItemKind, targetId: string, itemId: string): string => {
    if (kind === 'sprite') {
        return targetById(itemId)?.folder ?? '';
    }
    const container = kind === 'file' ? (getFileById(itemId)?.owner || editingStage()?.id || targetId) : targetId;
    return itemsOf(container).find(item => item.kind === kind && item.id === itemId)?.folder ?? '';
};

/** 容器里所有存在的文件夹（含空的和各级祖先）：存着的清单在前，条目在用而清单没写的补在后面。 */
export const listFolders = (containerId: string): string[] => {
    const target = targetById(containerId);
    if (!target) {
        return [];
    }
    const all = new Set<string>();
    for (const folder of storedFolders(target)) {
        for (const path of withAncestors(folder)) {
            all.add(path);
        }
    }
    const implied = new Set<string>();
    for (const item of itemsOf(containerId)) {
        for (const path of withAncestors(item.folder)) {
            if (!all.has(path)) {
                implied.add(path);
            }
        }
    }
    return [...all, ...[...implied].sort()];
};

const KIND_ORDER: Record<ItemKind, number> = {sprite: 0, page: 1, costume: 2, sound: 3, file: 4};

/** 一个 target 存着的手动顺序。 */
const storedOrder = (target: Any): OrderMap => (target?.sprite?.order ?? {}) as OrderMap;

/** 默认规则里一类东西排第几：普通文件夹 → 角色 → 积木页 → 造型 → 声音 → 代码文件 → 默认文件夹。 */
const rankOf = (child: TreeChild, defaults: readonly string[]): number => {
    if (child.type === 'folder') {
        return defaults.includes(child.folder.path) ? 6 : 0;
    }
    return KIND_ORDER[child.item.kind] + 1;
};

/**
 * 排一层：有手动顺序就照它，记录里没有的（新来的）按默认规则插到同类的末尾；没有记录就是默认规则。
 * 默认文件夹（容器根里名字恰好是「造型」「声音」/「背景」「声音」的）在默认规则里排最后。
 */
const arrange = (node: TreeFolder, list: string[] | undefined, defaults: readonly string[], rootPage: string): TreeChild[] => {
    const byDefault: TreeChild[] = [
        ...node.folders.map(folder => ({type: 'folder' as const, key: folderOrderKey(folder.path), folder})),
        ...node.items.filter(item => !(item.kind === 'page' && item.id === rootPage))
            .map(item => ({type: 'item' as const, key: orderKeyOf(item), item}))
    ];
    const ranks = new Map(byDefault.map(child => [child, rankOf(child, node.path === '' ? defaults : [])]));
    // sort 是稳定的：同一类里保持清单 / 数组里的先后
    byDefault.sort((a, b) => (ranks.get(a) as number) - (ranks.get(b) as number));
    if (!list) {
        return byDefault;
    }
    const known = new Map(byDefault.map(child => [child.key, child]));
    const out: TreeChild[] = [];
    const placed = new Set<string>();
    for (const key of list) {
        const child = known.get(key);
        if (child && !placed.has(key)) {
            placed.add(key);
            out.push(child);
        }
    }
    for (const child of byDefault) {
        if (placed.has(child.key)) {
            continue;
        }
        const rank = ranks.get(child) as number;
        // 同类的最后一个后面；这一层还没有同类，就排在默认规则里比它靠前的那些后面
        let at = -1;
        for (let i = out.length - 1; i >= 0 && at === -1; i--) {
            if ((ranks.get(out[i]) as number) === rank) {
                at = i;
            }
        }
        for (let i = out.length - 1; i >= 0 && at === -1; i--) {
            if ((ranks.get(out[i]) as number) < rank) {
                at = i;
            }
        }
        out.splice(at + 1, 0, child);
    }
    return out;
};

/** 合并后的文件夹树：根是容器自己（path 为空串）。 */
export const listTree = (containerId: string): TreeFolder => {
    const nodes = new Map<string, TreeFolder>();
    const make = (path: string): TreeFolder => {
        let node = nodes.get(path);
        if (!node) {
            node = {path, name: baseName(path), folders: [], items: [], children: [], manual: false};
            nodes.set(path, node);
            if (path) {
                make(parentOf(path)).folders.push(node);
            }
        }
        return node;
    };
    const root = make('');
    // 清单里的先后就是显示的先后；祖先一定排在子孙前面（listFolders 保证）
    for (const path of listFolders(containerId)) {
        make(path);
    }
    for (const item of itemsOf(containerId)) {
        make(item.folder).items.push(item);
    }
    for (const node of nodes.values()) {
        node.items.sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.index - b.index));
    }
    const target = targetById(containerId);
    const order = storedOrder(target);
    const defaults = defaultFoldersOf(target);
    const rootPage = hiddenRootPageOf(containerId) ?? '';
    for (const node of nodes.values()) {
        const list = order[node.path];
        node.manual = Array.isArray(list);
        node.children = arrange(node, node.manual ? list : undefined, defaults, rootPage);
    }
    return root;
};

/** 容器里的一层（`folder` 空串 = 容器的根）；没有这个文件夹是 null。 */
const layerOf = (containerId: string, folder: string): TreeFolder | null => {
    let node: TreeFolder | undefined = listTree(containerId);
    for (const path of withAncestors(folder)) {
        node = node?.folders.find(sub => sub.path === path);
    }
    return node ?? null;
};

/** 一层现在从上到下的子项 key（就是画出来的顺序）。 */
export const layerKeys = (containerId: string, folder: string): string[] =>
    (layerOf(containerId, folder)?.children ?? []).map(child => child.key);

/** 这一层有没有手动排过。 */
export const hasManualOrder = (containerId: string, folder: string): boolean =>
    Array.isArray(storedOrder(targetById(containerId))[normalizePath(folder)]);

/* 写：底层，不记撤销、不通知 -------------------------------------------------- */

const pathOfPage = (folder: string, name: string): string => joinPath(folder, name);

/** 积木页重名时的路径：同一层有同名页或同名文件夹就加数字。 */
export const freePagePath = (targetId: string, wanted: string, exceptId: string): string => {
    const taken = new Set<string>();
    for (const file of listPages(targetId)) {
        if (file.id !== exceptId) {
            taken.add(file.path);
        }
    }
    for (const folder of listFolders(targetId)) {
        taken.add(folder);
    }
    if (!taken.has(wanted)) {
        return wanted;
    }
    for (let n = 2; ; n++) {
        const candidate = `${wanted} ${n}`;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
};

/**
 * 舞台这个根的位置翻成 VM 里文件的 owner / folder：根目录用空 owner（旧版扩展按文件名读它），
 * 舞台下的文件夹用舞台 id。
 */
const placeOnStage = (stageId: string, folder: string): FilePlace =>
    (folder ? {owner: stageId, folder} : ROOT_PLACE);

/** 容器里的一个文件夹翻成代码文件的位置（舞台根 = 根目录；角色界面层的落点、新建都靠它）。 */
export const placeIn = (containerId: string, folder: string): FilePlace => {
    const target = targetById(containerId);
    return target?.isStage ? placeOnStage(containerId, folder) : {owner: containerId, folder};
};

const setFolders = (containerId: string, folders: string[]): void => {
    engine.vm.setTargetFolders(containerId, folders);
};

const cloneOrder = (order: OrderMap): OrderMap => JSON.parse(JSON.stringify(order ?? {})) as OrderMap;

/** 整份写回一个容器的手动顺序（VM 会规范化、通知协作）。 */
const setOrder = (containerId: string, order: OrderMap): void => {
    (engine.vm as Any).setTargetOrder?.(containerId, order);
};

const storedStyles = (target: Any): FolderStyleMap => (target?.sprite?.folderStyles ?? {}) as FolderStyleMap;

const cloneStyles = (styles: FolderStyleMap): FolderStyleMap => JSON.parse(JSON.stringify(styles ?? {})) as FolderStyleMap;

const setStyles = (containerId: string, styles: FolderStyleMap): void => {
    (engine.vm as Any).setTargetFolderStyles?.(containerId, styles);
};

/** 这个文件夹的样式；没设过是 undefined。 */
export const folderStyleOf = (containerId: string, path: string): FolderStyle | undefined =>
    storedStyles(targetById(containerId))[normalizePath(path)];

/** 把条目放到文件夹里（只改字段）。文件 / 积木页重名时自动加后缀。 */
const placeItem = (item: TreeItem, folder: string): void => {
    switch (item.kind) {
    case 'sprite':
        engine.vm.setSpriteFolder(item.id, folder);
        break;
    case 'costume':
        engine.vm.setCostumeFolder(item.targetId, item.id, folder);
        break;
    case 'sound':
        engine.vm.setSoundFolder(item.targetId, item.id, folder);
        break;
    case 'page': {
        if (item.isRoot) {
            break;
        }
        const file = getPage(item.targetId, item.id);
        if (file) {
            setFilePath(item.targetId, item.id,
                freePagePath(item.targetId, pathOfPage(folder, pageBaseName(file.path)), item.id));
        }
        break;
    }
    case 'file': {
        const file = getFileById(item.id);
        if (!file) {
            break;
        }
        const place = placeIn(item.containerId, folder);
        if (file.owner === place.owner && file.folder === place.folder) {
            break;
        }
        if (file.kind === 'Extension' && place.owner) {
            throw new Error(i18nT('扩展文件只能放在根目录'));
        }
        const name = freeFileName(file.name, file.dataFormat, currentFiles().filter(f => f.id !== file.id), place);
        if (name !== file.name) {
            renameCodeFile(file, name);
        }
        moveCodeFile(file.id, place);
        break;
    }
    default:
        break;
    }
};

/* 状态快照：一步撤销 ---------------------------------------------------------- */

interface Row {
    kind: ItemKind;
    id: string;
    targetId: string;
    containerId: string;
    folder: string;
    /** 积木页的完整路径 / 文件的名字，移动重名时会改，撤销要改回来。 */
    path?: string;
    name?: string;
    owner?: string;
}

interface State {
    folders: string[];
    /** 每层的手动顺序：文件夹改名 / 移动 / 删除会改它，撤销要一起回去。 */
    order: OrderMap;
    styles: FolderStyleMap;
    rows: Row[];
}

const capture = (containerId: string): State => {
    const target = targetById(containerId);
    return {
        folders: [...storedFolders(target)],
        order: cloneOrder(storedOrder(target)),
        styles: cloneStyles(storedStyles(target)),
        rows: itemsOf(containerId).map(item => {
            const row: Row = {
                kind: item.kind, id: item.id, targetId: item.targetId, containerId, folder: item.folder
            };
            if (item.kind === 'page') {
                row.path = getPage(item.targetId, item.id)?.path;
            } else if (item.kind === 'file') {
                const file = getFileById(item.id);
                row.name = file?.name;
                row.owner = file?.owner;
            }
            return row;
        })
    };
};

/** 把容器恢复成快照里的样子；快照之后新建 / 删掉的条目不管。 */
const restore = (containerId: string, state: State): void => {
    setFolders(containerId, state.folders);
    setOrder(containerId, state.order);
    setStyles(containerId, state.styles);
    const now = new Map(itemsOf(containerId).map(item => [`${item.kind}\u0000${item.id}`, item]));
    for (const row of state.rows) {
        const item = now.get(`${row.kind}\u0000${row.id}`);
        if (!item) {
            continue;
        }
        if (row.kind === 'page') {
            if (row.path !== undefined && getPage(row.targetId, row.id)?.path !== row.path) {
                setFilePath(row.targetId, row.id, row.path);
            }
        } else if (row.kind === 'file') {
            const file = getFileById(row.id);
            if (file && (file.owner !== (row.owner ?? '') || file.folder !== row.folder)) {
                moveCodeFile(row.id, {owner: row.owner ?? '', folder: row.folder});
            }
            const again = getFileById(row.id);
            if (again && row.name !== undefined && again.name !== row.name) {
                renameCodeFile(again, row.name);
            }
        } else if (item.folder !== row.folder) {
            placeItem(item, row.folder);
        }
    }
    notifyTreeChanged();
};

/**
 * 做一件事，前后各拍一次快照，记成一步撤销。
 *
 * 引擎存档里按「文件夹//造型名」当键的数据跟着一起改：造型的全名前后一比就知道哪些键要搬，
 * 文件夹自己的键（物体标记）要靠 `folderMap` 说明旧路径变成了什么。实际搬了哪些键记在这一步里，
 * 撤销时原样搬回去，和文件夹操作是同一步。
 * @param folderMap 这次操作对文件夹路径做了什么（旧路径 → 新路径，没变原样回）；只动条目不动文件夹的不用给
 */
const recorded = <T>(
    label: string, containerId: string, run: () => T, folderMap?: (path: string) => string
): T => {
    const before = capture(containerId);
    const keysBefore = costumeKeysOf(containerId);
    const result = run();
    const after = capture(containerId);
    const rekey = rekeyEngineStore(engineStoreOf(containerId), {
        costumes: diffCostumeKeys(keysBefore, costumeKeysOf(containerId)),
        folder: folderMap ? engineFolderMap(folderMap) : undefined
    });
    if (rekey) {
        engineKeysChanged(containerId);
    }
    push({
        label,
        undo: () => {
            restore(containerId, before);
            replayEngineRekey(containerId, rekey ? invertEngineRekey(rekey) : null);
        },
        redo: () => {
            restore(containerId, after);
            replayEngineRekey(containerId, rekey);
        }
    });
    notifyTreeChanged();
    return result;
};

/**
 * 用户动了（删掉、改名、挪走）根上的一个默认文件夹：这一类从此不再自动建。
 * 正常情况下文件夹存在时记号早就没了（VM 建它的时候拿掉的），这里兜住绕过 VM 写清单的那些路径。
 */
const settleDefaultFolder = (containerId: string, path: string): void => {
    const target = targetById(containerId);
    const which = defaultFoldersOf(target).indexOf(path);
    const pending: string[] = target?.sprite?.autoFolders ?? [];
    const kind = AUTO_KINDS[which];
    if (kind && pending.includes(kind)) {
        engine.vm.setTargetAutoFolders?.(containerId, pending.filter(one => one !== kind));
    }
};

/* 写：文件夹 ----------------------------------------------------------------- */

/** 同一个容器里没被占用的文件夹路径：重名加 ` 2`、` 3`。 */
const freeFolderPath = (containerId: string, wanted: string): string => {
    const taken = new Set(listFolders(containerId));
    if (!taken.has(wanted)) {
        return wanted;
    }
    for (let n = 2; ; n++) {
        const candidate = `${wanted} ${n}`;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
};

/**
 * 新建一个文件夹（空的），父级不存在会一并补出来。同名就加数字。
 * @returns 实际建出来的路径
 */
export const createFolder = (containerId: string, path: string, style?: FolderStyle): string => {
    const wanted = normalizePath(path);
    if (!wanted || !targetById(containerId)) {
        return '';
    }
    return recorded(i18nT('新建文件夹「{name}」', {name: baseName(wanted)}), containerId, () => {
        const free = freeFolderPath(containerId, wanted);
        setFolders(containerId, [...listFolders(containerId), free]);
        if (style && Object.keys(style).length) {
            setStyles(containerId, {...cloneStyles(storedStyles(targetById(containerId))), [free]: style});
        }
        return free;
    });
};

/** 改一个文件夹的图标和颜色，一步撤销。什么都没选就是回到默认。 */
export const setFolderStyle = (containerId: string, path: string, style: FolderStyle): void => {
    const at = normalizePath(path);
    if (!at || !targetById(containerId)) {
        return;
    }
    const styles = cloneStyles(storedStyles(targetById(containerId)));
    if (JSON.stringify(styles[at] ?? {}) === JSON.stringify(style)) {
        return;
    }
    recorded(i18nT('改文件夹样式 {name}', {name: baseName(at)}), containerId, () => {
        if (Object.keys(style).length) {
            styles[at] = style;
        } else {
            delete styles[at];
        }
        setStyles(containerId, styles);
    });
};

/*
 * 单个条目（造型、声音、代码文件）的标记颜色，和文件夹样式存在同一张表里（`folderStyles`），
 * 所以随作品保存、跟着角色复制、协作里和文件夹样式一起同步，VM 和协作层都不用改。
 * 键是 `@@colour:种类:编码后的 id`：id 里可能有 `/`，不编码会被当成路径；不会和文件夹路径撞，
 * 文件夹改名、搬动、删除按前缀找的也碰不到它。条目删了之后留下的键无害，也不会显示。
 */
export type ItemColourKind = 'costume' | 'sound' | 'file';

const colourKey = (kind: ItemColourKind, id: string): string => `@@colour:${kind}:${encodeURIComponent(id)}`;

/** 条目的标记颜色（#rrggbb）；没标过是 undefined。`targetId` 是条目所属的角色 / 舞台（文件用 containerOfFile）。 */
export const itemColourOf = (targetId: string, kind: ItemColourKind, id: string): string | undefined =>
    storedStyles(targetById(targetId))[colourKey(kind, id)]?.colour;

/** 给一个条目标颜色，不给 colour 就是去掉。一步撤销。 */
export const setItemColour = (targetId: string, kind: ItemColourKind, id: string, colour?: string): void => {
    if (!targetById(targetId) || itemColourOf(targetId, kind, id) === colour) {
        return;
    }
    const styles = cloneStyles(storedStyles(targetById(targetId)));
    recorded(i18nT('标记颜色'), targetId, () => {
        if (colour) {
            styles[colourKey(kind, id)] = {colour};
        } else {
            delete styles[colourKey(kind, id)];
        }
        setStyles(targetId, styles);
    });
};

/** 把 `from` 文件夹和里面各级子文件夹的样式抄到 `to`（复制、跨容器搬文件夹用）。目标已有的不盖。 */
export const copyFolderStyles = (
    fromContainer: string, from: string, toContainer: string, to: string
): void => {
    const styles = cloneStyles(storedStyles(targetById(toContainer)));
    const source = storedStyles(targetById(fromContainer));
    for (const path of Object.keys(source)) {
        if (path === from || isInside(path, from)) {
            const at = path === from ? to : joinPath(to, path.slice(from.length + 1));
            styles[at] = styles[at] ?? {...source[path]};
        }
    }
    setStyles(toContainer, styles);
};

/** 把路径里的 `from` 前缀换成 `to`（自己或子孙），不在里面的原样。 */
const rewrite = (path: string, from: string, to: string): string => {
    if (path === from) {
        return to;
    }
    return isInside(path, from) ? joinPath(to, path.slice(from.length + 1)) : path;
};

/** 把 `from` 文件夹（连里面的一切）整个换到 `to`，`to` 已经存在就并进去。 */
const relocate = (containerId: string, from: string, to: string): void => {
    const items = itemsOf(containerId);
    const folders = listFolders(containerId);
    // 先把条目挪好，再写清单：挪文件时重名检查要看到的是挪完之后的清单
    for (const item of items) {
        if (item.isRoot) {
            continue;
        }
        if (item.folder === from || isInside(item.folder, from)) {
            placeItem(item, rewrite(item.folder, from, to));
        }
    }
    const next: string[] = [];
    const seen = new Set<string>();
    for (const folder of folders) {
        const moved = rewrite(folder, from, to);
        for (const path of withAncestors(moved)) {
            if (!seen.has(path)) {
                seen.add(path);
                next.push(path);
            }
        }
    }
    setFolders(containerId, next);
    // 手动顺序跟着走：这个文件夹里各层的记录换到新路径下；它在上一层的那一项，同一层里改名就原地换名字，
    // 换了上一层就从旧的那层拿掉（新的那层由调用方放，不放就是默认位置）
    const order = cloneOrder(storedOrder(targetById(containerId)));
    for (const path of Object.keys(order)) {
        if (path === from || isInside(path, from)) {
            const at = rewrite(path, from, to);
            order[at] = [...(order[at] ?? []), ...order[path].filter(key => !(order[at] ?? []).includes(key))];
            delete order[path];
        }
    }
    const was = order[parentOf(from)];
    if (was) {
        order[parentOf(from)] = parentOf(from) === parentOf(to) ?
            was.map(key => (key === folderOrderKey(from) ? folderOrderKey(to) : key)) :
            was.filter(key => key !== folderOrderKey(from));
    }
    setOrder(containerId, order);
    // 样式跟着路径走；并进已有文件夹时留目标自己的
    const styles = cloneStyles(storedStyles(targetById(containerId)));
    for (const path of Object.keys(styles)) {
        if (path === from || isInside(path, from)) {
            const at = rewrite(path, from, to);
            styles[at] = styles[at] ?? styles[path];
            delete styles[path];
        }
    }
    setStyles(containerId, styles);
};

/**
 * 改名 / 移动一个文件夹：里面所有条目（角色、造型、声音、积木页、文件）的文件夹前缀一起改，
 * 一步完成、一步撤销。`to` 是完整的新路径（改名就是同一个父级换一个最后一段，移动就是换父级）；
 * 新路径已经存在就并进去；不能放进它自己里面。
 * @returns 新路径；没有实际变化是 `from`
 */
export const renameFolder = (containerId: string, from: string, to: string): string => {
    const source = normalizePath(from);
    const target = normalizePath(to);
    if (!source || !target || source === target || isInside(target, source) || !targetById(containerId)) {
        return source;
    }
    return recorded(i18nT('改名 {name}', {name: baseName(source)}), containerId, () => {
        settleDefaultFolder(containerId, source);
        relocate(containerId, source, target);
        return target;
    }, at => rewrite(at, source, target));
};

/** 把文件夹放进另一个文件夹（`into` 空串 = 容器的根），名字不变。 */
export const moveFolder = (containerId: string, path: string, into: string): string => {
    const source = normalizePath(path);
    const dest = joinPath(normalizePath(into), baseName(source));
    if (!source || source === dest || isInside(dest, source) || !targetById(containerId)) {
        return source;
    }
    // 整个文件夹搬进去：它里面带着的角色 / 背景 / 声音，目的地（和目的地的上级）得收得下
    const carried = new Set(itemsOf(containerId)
        .filter(item => item.folder === source || isInside(item.folder, source))
        .map(item => item.kind));
    for (const kind of carried) {
        const why = holdClash(containerId, normalizePath(into), kind, false);
        if (why) {
            // 说一声、原地不动：这个函数的调用方（造型条、声音列表、拖放）都把「返回原路径」当成没动
            toast.warn(why);
            return source;
        }
    }
    return recorded(i18nT('移动 {name}', {name: baseName(source)}), containerId, () => {
        settleDefaultFolder(containerId, source);
        relocate(containerId, source, dest);
        return dest;
    }, at => rewrite(at, source, dest));
};

/**
 * 删掉一个文件夹：**里面的东西移到上一级**（子文件夹也上来一级），什么资源都不删，一步撤销。
 */
export const removeFolder = (containerId: string, path: string): void => {
    const gone = normalizePath(path);
    if (!gone || !targetById(containerId)) {
        return;
    }
    const up = parentOf(gone);
    recorded(i18nT('删除文件夹「{name}」', {name: baseName(gone)}), containerId, () => {
        settleDefaultFolder(containerId, gone);
        // 上一层手动排过：里面的东西顶替这个文件夹原来的位置，各子文件夹的记录跟着上来一级
        const order = cloneOrder(storedOrder(targetById(containerId)));
        const inside = layerKeys(containerId, gone);
        if (order[up]) {
            const at = order[up].indexOf(folderOrderKey(gone));
            const rest = order[up].filter(key => key !== folderOrderKey(gone) && !inside.includes(key));
            rest.splice(at < 0 ? rest.length : Math.min(at, rest.length), 0, ...inside);
            order[up] = rest;
        }
        delete order[gone];
        for (const path of Object.keys(order)) {
            if (isInside(path, gone)) {
                const to = joinPath(up, path.slice(gone.length + 1));
                order[to] = order[to] ?? order[path];
                delete order[path];
            }
        }
        // 子孙里的东西 `gone/x/y` 变成 `up/x/y`；直接在里面的变成 `up`。文件夹自己从清单里拿掉
        for (const item of itemsOf(containerId)) {
            if (item.isRoot) {
                continue;
            }
            if (item.folder === gone || isInside(item.folder, gone)) {
                placeItem(item, item.folder === gone ? up : joinPath(up, item.folder.slice(gone.length + 1)));
            }
        }
        const next: string[] = [];
        const seen = new Set<string>();
        for (const folder of listFolders(containerId)) {
            if (folder === gone) {
                continue;
            }
            const moved = isInside(folder, gone) ? joinPath(up, folder.slice(gone.length + 1)) : folder;
            for (const one of withAncestors(moved)) {
                if (!seen.has(one)) {
                    seen.add(one);
                    next.push(one);
                }
            }
        }
        setFolders(containerId, next);
        setOrder(containerId, order);
        // 文件夹自己的样式没了，子文件夹跟着上来一级
        const styles = cloneStyles(storedStyles(targetById(containerId)));
        delete styles[gone];
        for (const path of Object.keys(styles)) {
            if (isInside(path, gone)) {
                const to = joinPath(up, path.slice(gone.length + 1));
                styles[to] = styles[to] ?? styles[path];
                delete styles[path];
            }
        }
        setStyles(containerId, styles);
    }, at => {
        // 和上面挪条目的是同一条规则：文件夹自己并进上一级，里面各层跟着上来一级
        if (at === gone) {
            return up;
        }
        return isInside(at, gone) ? joinPath(up, at.slice(gone.length + 1)) : at;
    });
};

/* 写：条目 ------------------------------------------------------------------- */

/**
 * 把一个条目放进文件夹。容器内（缺省）只改 `folder` 字段，名字不动；积木页 / 文件放进有同名的文件夹
 * 时自动加数字后缀。要跨容器的：
 * - 文件：改 owner（舞台这个根的位置里，根目录用空 owner、舞台下的文件夹用舞台 id）；
 * - 造型 / 声音：复制给目标角色再删掉原来的（只剩一个造型时不删，抛出原因）；
 * - 积木页 / 角色：不支持，抛错。
 * @param toContainer 目标容器；缺省是原容器
 * @returns 移动后这个条目的 id（跨容器复制出来的造型 / 声音是新 id）
 */
export const moveItem = (
    kind: ItemKind, containerId: string, itemId: string, toFolder: string, toContainer: string = containerId
): string => {
    const folder = normalizePath(toFolder);
    const item = itemsOf(containerId).find(one => one.kind === kind && one.id === itemId);
    if (!item) {
        return itemId;
    }
    if (item.isRoot && (folder !== '' || toContainer !== containerId)) {
        // 主积木页和角色是一体的，树里没有它的行，正常走不到这里
        throw new Error(i18nT('此项无法直接移至其他角色'));
    }
    if (toContainer === containerId) {
        if (item.folder === folder) {
            return itemId;
        }
        // 舞台这一层：背景 / 声音不进放角色的文件夹，角色不进放着背景 / 声音的文件夹
        const why = holdProblem(containerId, folder, kind);
        if (why) {
            throw new Error(why);
        }
        return recorded(i18nT('移动 {name}', {name: item.name || item.fileName || ''}), containerId, () => {
            if (folder) {
                setFolders(containerId, [...listFolders(containerId), folder]);
            }
            placeItem(item, folder);
            return itemId;
        });
    }
    if (kind === 'file') {
        const file = getFileById(itemId);
        if (!file) {
            return itemId;
        }
        if (file.kind === 'Extension' && (folder || targetById(toContainer)?.isStage === false)) {
            throw new Error(i18nT('扩展文件只能放在根目录'));
        }
        const place = placeIn(toContainer, folder);
        const name = freeFileName(file.name, file.dataFormat, currentFiles().filter(f => f.id !== file.id), place);
        if (name !== file.name) {
            renameCodeFile(file, name);
        }
        moveCodeFile(file.id, place);
        if (folder) {
            setFolders(toContainer, [...listFolders(toContainer), folder]);
        }
        notifyTreeChanged();
        return itemId;
    }
    throw new Error(i18nT('此项无法直接移至其他角色'));
};

/**
 * 给条目改名（纯名字，不含文件夹）。重名的处理沿用各类自己的规矩：角色和造型 / 声音由 VM 加数字，
 * 积木页和文件在同一层重名就抛错。
 * @returns 实际的新名字
 */
export const renameItem = (kind: ItemKind, containerId: string, itemId: string, name: string): string => {
    const value = name.trim();
    const item = itemsOf(containerId).find(one => one.kind === kind && one.id === itemId);
    if (!item || !value) {
        return item?.name ?? '';
    }
    // 输入框里放的是显示名：原样点确定不算改名，否则老作品的 `A//1` 会被悄悄改成 `1`
    if (item.rawName !== undefined && value === item.name) {
        return item.name;
    }
    switch (kind) {
    case 'sprite': {
        engine.vm.renameSprite(itemId, value);
        return displayName(targetById(itemId)?.getName() ?? value, true);
    }
    case 'costume': {
        const target = targetById(item.targetId);
        const index = target?.getCostumeIndexById?.(itemId) ?? -1;
        if (index >= 0) {
            // 引擎存档里逐造型的数据按全名当键，名字改了键跟着改
            withCostumeKeys(item.targetId, () => target.renameCostume(index, value));
            engine.vm.emitTargetsUpdate?.();
        }
        return displayName(target?.sprite.costumes[index]?.name ?? value);
    }
    case 'sound': {
        const target = targetById(item.targetId);
        const index = ((target?.sprite?.sounds ?? []) as Any[]).findIndex(s => s.id === itemId);
        if (index >= 0) {
            target.renameSound(index, value);
            engine.vm.emitTargetsUpdate?.();
        }
        return displayName(target?.sprite.sounds[index]?.name ?? value);
    }
    case 'page': {
        if (value.includes(SEP)) {
            throw new Error(i18nT('名称中不能包含 {p}', {p: SEP}));
        }
        renamePage(item.targetId, itemId, value);
        return pageBaseName(getPage(item.targetId, itemId)?.path ?? value);
    }
    case 'file': {
        const file = getFileById(itemId);
        if (!file) {
            return value;
        }
        const bad = checkFileName(value, file.dataFormat, currentFiles(), {owner: file.owner, folder: file.folder}, file.id);
        if (bad) {
            throw new Error(bad);
        }
        renameCodeFile(file, value);
        return value;
    }
    default:
        return value;
    }
};

/** 删积木页（供上层按需要用；删除前的确认由界面做）。 */
export const deletePageItem = (targetId: string, pageId: string): void => {
    deletePage(targetId, pageId);
};

/** 一个文件当前所在的容器（舞台这个根下的文件算舞台的）。 */
export const containerOfFile = (file: GandiFile): string => file.owner || editingStage()?.id || '';

/**
 * 给新建的东西补上它所在的文件夹（建在某个文件夹里时调用）：把路径登记进容器清单。
 * 不记撤销（新建本身的撤销由调用方管）。
 */
export const ensureFolder = (containerId: string, folder: string): void => {
    const path = normalizePath(folder);
    if (!path || !targetById(containerId)) {
        return;
    }
    const have = new Set(storedFolders(targetById(containerId)));
    if (!withAncestors(path).every(one => have.has(one))) {
        setFolders(containerId, [...listFolders(containerId), path]);
    }
};

/** 角色里没有任何文件夹时是不是该用默认值（给「新建角色」之外的入口查询用）。 */
export const hasFolders = (containerId: string): boolean => listFolders(containerId).length > 0;

/* 手动顺序 ------------------------------------------------------------------- */

/*
 * 每一层可以手动排：文件夹、角色、积木页、造型、声音、代码文件在同一层里自由混排，顺序记在容器的
 * `order`（scratch-vm 的 `sprite.order`）里，一层一张 key 表。没有记录的层按默认规则排；第一次在
 * 某一层手动排时，先把那一层此刻画出来的顺序固化成表再改。
 *
 * 造型 / 声音的数组、积木页的 order、角色在角色栏里的先后各有自己的含义（造型编号、「下一个造型」……），
 * 所以排完要 {@link normalizeSequences}：同一个容器里同类条目的数组顺序 = 它们在树里从上到下的顺序。
 */

/**
 * 把几个子项放进一层的手动顺序里。
 *
 * 给了 `beside` 就插在那一项的前 / 后（这一层还没排过就先固化现在的顺序）；不给时，这一层排过才把它们
 * 补到同类的末尾，没排过就什么都不记（默认规则自己会排）。条目的 key 同时从这个容器别的层里拿掉；
 * 文件夹的 key 只在它那一层有意义，换层时由 {@link moveFolder} 拿掉旧的。不记撤销（调用方用
 * {@link captureLayout} 包起来）。
 */
export const placeInLayer = (
    containerId: string, folder: string, keys: string[], beside?: {key: string; side: 'before' | 'after'}
): void => {
    const target = targetById(containerId);
    const path = normalizePath(folder);
    if (!target || keys.length === 0) {
        return;
    }
    const order = cloneOrder(storedOrder(target));
    const moving = new Set(keys);
    for (const at of Object.keys(order)) {
        if (at !== path) {
            order[at] = order[at].filter(key => key.startsWith('f:') || !moving.has(key));
        }
    }
    if (beside || order[path]) {
        // 现在画出来的顺序（新来的已经按默认规则有了位置），再把这几项挪到指定的地方
        const shown = layerKeys(containerId, path);
        const rest = shown.filter(key => !moving.has(key));
        const mine = keys.filter(key => shown.includes(key));
        const anchor = beside ? rest.indexOf(beside.key) : -1;
        if (beside && anchor !== -1) {
            rest.splice(beside.side === 'before' ? anchor : anchor + 1, 0, ...mine);
            order[path] = rest;
        } else {
            order[path] = shown;
        }
    }
    setOrder(containerId, order);
    notifyTreeChanged();
};

/** 「按默认顺序排列」：清掉这一层的手动顺序，回到默认规则。一步撤销。 */
export const resetLayerOrder = (containerId: string, folder: string): void => {
    const path = normalizePath(folder);
    if (!hasManualOrder(containerId, path)) {
        return;
    }
    recorded(i18nT('按默认顺序排列'), containerId, () => {
        const order = cloneOrder(storedOrder(targetById(containerId)));
        delete order[path];
        setOrder(containerId, order);
    });
};

/** 把 `current` 排成 `wanted` 的样子，一次挪一个：`move(从第几个, 到第几个)`。两边不一样的成员不管。 */
const permute = (current: string[], wanted: string[], move: (from: number, to: number) => void): void => {
    const have = new Set(current);
    const want = wanted.filter(id => have.has(id));
    const listed = new Set(want);
    // 没点到名的留在原来的格子里
    const goal = current.slice();
    let next = 0;
    for (let i = 0; i < goal.length; i++) {
        if (listed.has(goal[i])) {
            goal[i] = want[next++];
        }
    }
    const now = current.slice();
    for (let i = 0; i < goal.length; i++) {
        if (now[i] !== goal[i]) {
            const from = now.indexOf(goal[i]);
            move(from, i);
            now.splice(i, 0, now.splice(from, 1)[0]);
        }
    }
};

/** 角色栏里这一批角色（含舞台）的 id，按面板顺序。 */
const panelIds = (): string[] => {
    const rt = engine.vm.runtime as Any;
    const list: Any[] = rt?.scenes?.editingPanelTargets?.() ?? (rt?.targets ?? []).filter((t: Any) => t.isOriginal);
    return list.map(t => String(t.id));
};

/** 把一类条目的数组排成这张 id 表的顺序（表里没有的留在原位）。 */
const applySequence = (containerId: string, kind: ItemKind, ids: string[]): void => {
    const target = targetById(containerId);
    if (!target) {
        return;
    }
    if (kind === 'costume') {
        // 当前造型跟着造型本身走：VM 的 reorderCostume 每挪一步都按名字把 currentCostume 找回来
        permute(((target.sprite?.costumes ?? []) as Any[]).map(c => String(c.id)), ids,
            (from, to) => engine.vm.reorderCostume(containerId, from, to));
    } else if (kind === 'sound') {
        permute(((target.sprite?.sounds ?? []) as Any[]).map(s => String(s.id)), ids,
            (from, to) => engine.vm.reorderSound(containerId, from, to));
    } else if (kind === 'page') {
        setFileOrder(containerId, ids);
    } else if (kind === 'sprite' && target.isStage) {
        // 只排角色栏里的先后（targets 里的次序），绘制层级是另一回事，不动
        permute(panelIds(), ids, (from, to) => engine.vm.reorderTarget(from, to));
    }
};

/** 容器里某一类条目按树里从上到下（深度优先）的顺序。 */
const shownSequence = (containerId: string, kind: ItemKind): string[] => {
    const out: string[] = [];
    const walk = (node: TreeFolder): void => {
        for (const child of node.children) {
            if (child.type === 'folder') {
                walk(child.folder);
            } else if (child.item.kind === kind) {
                out.push(child.item.id);
            }
        }
    };
    walk(listTree(containerId));
    return out;
};

/**
 * 让数组顺序跟上显示顺序：这个容器里 `kinds` 这几类条目的数组（造型 / 声音数组、积木页的 order、
 * 角色栏里的先后）排成它们在树里从上到下的顺序。造型编号因此跟着显示走。不记撤销。
 */
export const normalizeSequences = (containerId: string, kinds: Iterable<ItemKind>): void => {
    for (const kind of new Set(kinds)) {
        if (kind !== 'file') {
            applySequence(containerId, kind, shownSequence(containerId, kind));
        }
    }
    engine.vm.emitTargetsUpdate?.();
    notifyTreeChanged();
};

/** 一个容器的「摆法」：文件夹清单、每层的手动顺序、各类条目的数组顺序。拖放排序 / 跨角色移动的撤销用。 */
export interface Layout {
    containerId: string;
    folders: string[];
    order: OrderMap;
    styles: FolderStyleMap;
    seq: Partial<Record<ItemKind, string[]>>;
}

export const captureLayout = (containerId: string): Layout => {
    const target = targetById(containerId);
    return {
        containerId,
        folders: [...storedFolders(target)],
        order: cloneOrder(storedOrder(target)),
        styles: cloneStyles(storedStyles(target)),
        seq: {
            costume: ((target?.sprite?.costumes ?? []) as Any[]).map(c => String(c.id)),
            sound: ((target?.sprite?.sounds ?? []) as Any[]).map(s => String(s.id)),
            page: listPages(containerId).map(file => file.id),
            ...(target?.isStage ? {sprite: panelIds()} : {})
        }
    };
};

/** 把容器摆回 {@link captureLayout} 拍下来的样子；之后没了的条目不管。 */
export const restoreLayout = (layout: Layout): void => {
    if (!targetById(layout.containerId)) {
        return;
    }
    setFolders(layout.containerId, layout.folders);
    setOrder(layout.containerId, layout.order);
    setStyles(layout.containerId, layout.styles);
    for (const kind of Object.keys(layout.seq) as ItemKind[]) {
        applySequence(layout.containerId, kind, layout.seq[kind] ?? []);
    }
    engine.vm.emitTargetsUpdate?.();
    notifyTreeChanged();
};

/** 拍下来的摆法里把一个 id 换成另一个（跨角色移回来的造型 / 声音 / 页是新 id）。 */
export const renameInLayout = (layout: Layout, kind: ItemKind, from: string, to: string): void => {
    const [a, b] = [orderKeyOf({kind, id: from}), orderKeyOf({kind, id: to})];
    for (const path of Object.keys(layout.order)) {
        layout.order[path] = layout.order[path].map(key => (key === a ? b : key));
    }
    if (layout.seq[kind]) {
        layout.seq[kind] = (layout.seq[kind] as string[]).map(id => (id === from ? to : id));
    }
};

/**
 * 源容器里搬空了的文件夹（连它下面各级）从清单里拿掉；里面还有东西就留着。跨容器搬文件夹用，
 * 不记撤销（调用方用 {@link captureLayout} 包起来）。
 */
export const dropFolderIfEmpty = (containerId: string, folder: string): boolean => {
    const path = normalizePath(folder);
    if (!path || itemsOf(containerId).some(item => item.folder === path || isInside(item.folder, path))) {
        return false;
    }
    setFolders(containerId, listFolders(containerId).filter(one => one !== path && !isInside(one, path)));
    const order = cloneOrder(storedOrder(targetById(containerId)));
    for (const at of Object.keys(order)) {
        if (at === path || isInside(at, path)) {
            delete order[at];
        }
    }
    if (order[parentOf(path)]) {
        order[parentOf(path)] = order[parentOf(path)].filter(key => key !== folderOrderKey(path));
    }
    setOrder(containerId, order);
    const styles = cloneStyles(storedStyles(targetById(containerId)));
    for (const at of Object.keys(styles)) {
        if (at === path || isInside(at, path)) {
            delete styles[at];
        }
    }
    setStyles(containerId, styles);
    notifyTreeChanged();
    return true;
};

/* 引擎层（碰撞体 / 光 / 粒子）的写法 ---------------------------------------------- */

/**
 * 引擎存档里的物体标记和逐造型数据的键，文件夹各级用 `//` 连：作品里已经存着这种写法，
 * 所以这里按现在的 `/` 路径现算出同一个串，存档格式不用改。
 */
export const enginePath = (folder: string): string => folder.split(SEP).join('//');

/** 引擎存档里的物体标记（`a//b`）换回文件夹路径（`a/b`）。 */
export const folderFromEngine = (mark: string): string => mark.split('//').join(SEP);

/** 造型在引擎存档里的「全名」：没有文件夹就是名字，否则 `文件夹各级//名字`。 */
export {costumeKey};
