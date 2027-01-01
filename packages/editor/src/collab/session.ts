/**
 * 一次协作会话：进房间 → 拿到文档 → 把作品换成文档里那一份 → 开始双向同步。
 *
 * 模块级单例：整个编辑器同一时间只在一个房间里。界面通过 {@link useCollab} 订阅它。
 */
import * as Y from 'yjs';
import {engine} from '@/vm/engine';
import {t} from '@/i18n';
import {ENGINE_EXTENSIONS} from '@/extensions/catalogue';
import {notifyCodeFilesChanged, onCodeFilesChanged} from '@/files/codeFiles';
import {draggingBlocks, pointerHeld} from '@/blocks/dragState';
import {forEachWorkspace} from '@/blocks/dragBridge';
import {BLOCKS_MEDIA} from '@/blocks/loadBlockly';
import {toast} from '@/ui/toast';
import {api, assetRequest, currentProfile} from './client/api';
import {CollabProvider, CLOSE_FORBIDDEN_WRITE, CLOSE_FULL, CLOSE_NEW_GENERATION, CLOSE_UNAUTHORIZED, Status} from './client/provider';
import {LOCAL, SyncEngine, type DriftReport} from './sync/engine';
import {offlineEdits, whereLost} from './offline';
import {FORMAT_VERSION} from './model/doc';
import {ProjectSync} from './sync/project';
import {PropsRecord, readMotion} from './model/targets';
import {setHasNext, setShapeOracle, stableJson, type BlockShape} from './model/blocks';
import {installPresence, Presence} from './presence';
import {installCursors} from './cursors';
import {setCollabActive} from './surfaces';
import {attachComments} from './comments/store';
import {stopFollow} from './follow';
import {prefetchRoomAssets} from './prefetch';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface CollabState {
    room: string | null;
    roomName: string;
    status: Status | 'idle' | 'joining';
    perms: string[];
    /** 关闭原因：需要用户处理（重新加载、被移出） */
    fatal: {code: number; reason: string} | null;
    error: string | null;
    /**
     * 正在进入协作的哪一步（进入完成或失败后是 null）。编辑器据此盖一层加载动画：作品要整份换成协作里的
     * 那一份，换到一半的编辑器不能让人动。
     */
    joining: JoinStage | null;
    /** 开启协作时上传素材到第几个（只在 joining === 'upload' 时有）。 */
    uploading: {loaded: number; total: number} | null;
    /** 首次进入房间、把造型和声音装入作品时的进度。 */
    loadingAssets: {loaded: number; total: number} | null;
}

export type JoinStage = 'upload' | 'connect' | 'load' | 'check';

let state: CollabState = {room: null, roomName: '', status: 'idle', perms: [], fatal: null, error: null, joining: null, uploading: null, loadingAssets: null};
const listeners = new Set<() => void>();

const set = (patch: Partial<CollabState>): void => {
    state = {...state, ...patch};
    listeners.forEach(fn => fn());
};

export const getCollabState = (): CollabState => state;

export const onCollabState = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

let provider: CollabProvider | null = null;
let sync: SyncEngine | null = null;
let project: ProjectSync | null = null;
let presence: Presence | null = null;
let undo: Y.UndoManager | null = null;

export const collabSync = (): SyncEngine | null => sync;
export const collabProvider = (): CollabProvider | null => provider;
export const collabPresence = (): Presence | null => presence;
/** 协作期间工作区撤销用的那个栈；审核窗口把「快照那一侧的变化」挂在它的条目上一起撤。 */
export const collabUndoManager = (): Y.UndoManager | null => undo;
export const inCollab = (): boolean => !!sync;

/*
 * 房间里"有谁在线"变了（有人进、有人走、有人断线重连）。
 *
 * 成员列表是向服务端要的一份快照（谁是成员、谁在线），面板打开时要一次；之后有人进出，快照不会
 * 自己变 —— 进出次数一多，列表就和实际对不上（有人进来了列表里找不到）。在线状态本来就走
 * presence（awareness），这里把"在线的人换了一批"变成一个信号，面板收到就重新要一份快照。
 * 只在 uid 集合真的变了时才发（指针每一帧都在更新 presence，不能每帧都去要成员表）。
 */
const rosterListeners = new Set<() => void>();
let rosterSig = '';
let unwatchRoster: (() => void) | null = null;

const watchRoster = (p: Presence): void => {
    unwatchRoster?.();
    rosterSig = '';
    const check = (): void => {
        const sig = [...new Set(p.getPeers().map(x => x.uid))].sort().join('\n');
        if (sig !== rosterSig) {
            rosterSig = sig;
            rosterListeners.forEach(fn => fn());
        }
    };
    unwatchRoster = p.onChange(check);
    check();
};

/** 房间里在线的人换了一批时通知（进、出、断线重连）。返回退订函数。 */
export const onRosterChanged = (fn: () => void): (() => void) => {
    rosterListeners.add(fn);
    return () => rosterListeners.delete(fn);
};
export const canEdit = (perm: string): boolean => !state.room || state.perms.includes(perm);

/**
 * 把 VM 里还没进文档的本地改动立刻收进协作文档（MCP 工具写完作品后调）。场景先收（角色要落在已有的
 * 场景里），再收角色。不在协作中返回 null。
 *
 * written：改动已经进了本地的协作文档（用户正按着鼠标时会推迟，松手后照常写，不会丢）；
 * online：连接此刻在线 —— 在线就会实时发给房间里的人，离线的等重连后自动补发。
 */
export const flushCollab = async (): Promise<{written: boolean; online: boolean} | null> => {
    if (!sync) {
        return null;
    }
    const active = sync;
    const scenes = await (project?.flushLocal() ?? Promise.resolve(true));
    if (active !== sync) return null;
    const targets = await active.flushLocal();
    if (active !== sync) return null;
    return {written: scenes && targets, online: provider?.status === 'synced'};
};

/** 退出或关闭前确认当前连接上已提交的更新，不能用绿色连接状态代替写入回执。 */
export const confirmCollabWrites = async (): Promise<boolean> => {
    const active = provider;
    if (!active || active.fatal) return false;
    const ready = await flushCollab();
    return !!ready?.written && ready.online && active === provider && await active.confirmWrites() && active === provider;
};

export const closeCurrentRoom = async (room: string): Promise<void> => {
    const active = provider;
    if (!active?.welcome || active.room !== room || active.fatal || active.status !== 'synced') {
        throw new Error(t('连接已断开'));
    }
    await api.deleteRoom(room, active.welcome.generation);
    if (provider === active) leaveRoom();
};

const vm = (): Any => engine.vm;

/** 一个最小的角色：同步引擎马上会把造型、积木等填进来。 */
const emptySprite = (props: PropsRecord): string => JSON.stringify({
    isStage: false,
    name: props.name || 'Sprite',
    variables: {},
    lists: {},
    broadcasts: {},
    blocks: {},
    comments: {},
    currentCostume: 0,
    costumes: [{
        assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
        name: 'costume1',
        md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
        dataFormat: 'svg',
        rotationCenterX: 0,
        rotationCenterY: 0
    }],
    sounds: [],
    volume: 100,
    visible: props.visible ?? true,
    x: props.x ?? 0,
    y: props.y ?? 0,
    size: props.size ?? 100,
    direction: props.direction ?? 90,
    draggable: !!props.draggable,
    rotationStyle: props.rotationStyle ?? 'all around',
    // 名字是对端发来的纯名字：带上格式版本号，VM 就不会把名字里的斜杠当文件夹拆开
    gandi: {treeVersion: 2}
});

/**
 * 资源的字节：先找作品里正用着它的造型 / 声音（包括休眠场景和资源库里的条目），
 * 再退回 storage 的内置缓存。顺序不能反 —— storage.get 对不认识的 id 会给默认造型。
 */
const assetBytes = (md5ext: string): Uint8Array | null => {
    const [md5] = md5ext.split('.');
    const rt = engine.vm.runtime;
    const targets: Any[] = rt.scenes?.allOriginalTargets?.() ?? rt.targets;
    for (const t of targets) {
        for (const item of [...(t.sprite?.costumes ?? []), ...(t.sprite?.sounds ?? [])]) {
            const src = item.broken || item;
            if ((src.md5 === md5ext || src.assetId === md5) && src.asset?.data) {
                return src.asset.data;
            }
        }
    }
    // Gandi 代码文件
    const file = (rt.gandi?.assets ?? []).find((a: Any) => a.assetId === md5 || a.md5 === md5ext);
    if (file?.asset?.data) {
        return file.asset.data;
    }
    const entry = [...(engine.vm.library?.entries?.values?.() ?? [])].find((e: Any) => e.assetId === md5);
    if (entry?.asset?.data) {
        return entry.asset.data;
    }
    const cached = engine.storage.builtinHelper?.assets?.[md5];
    return cached?.data ?? null;
};
const uploaded = new Set<string>();

/*
 * 一次请求最多等多久。上传期间本地改动压着不发（provider 的 holdUntil），请求挂住不返回的话后面的改动就一直出不去，
 * 所以超时当失败，交给重试。上传按最慢 50 KB/s 估。
 */
const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(v => {
        clearTimeout(timer);
        resolve(v);
    }, e => {
        clearTimeout(timer);
        reject(e);
    });
});

/** 传一次。没传（不用传、已经在了）也算成功；失败时抛出，带着状态码。 */
const uploadOnce = async (md5ext: string): Promise<void> => {
    const room = getCollabState().room;
    if (!room || uploaded.has(md5ext)) {
        return;
    }
    if (await withTimeout(api.hasAsset(room, md5ext), 15_000)) {
        uploaded.add(md5ext);
        return;
    }
    const bytes = assetBytes(md5ext);
    if (!bytes) {
        // 还没装好：别人能从公共镜像拿到
        return;
    }
    // 内置的默认造型按约定的 id 存，字节的 md5 对不上：别人本地也有，不用传
    const storage = engine.storage;
    const probe = storage.createAsset(storage.AssetType.ImageVector, 'svg', bytes, null, true);
    if (`${probe.assetId}` !== md5ext.split('.')[0]) {
        return;
    }
    await withTimeout(api.putAsset(room, md5ext, bytes), 30_000 + bytes.byteLength / 50);
    uploaded.add(md5ext);
};

/** 重试也没用的失败：请求本身不对、太大、类型不收、没有权限。 */
const PERMANENT = new Set([400, 403, 404, 413, 415, 507]);
/** 一份素材最多重试多久。期间引用它的改动压着不发（见 provider 的 holdUntil），不能无限等。 */
const UPLOAD_GIVE_UP_MS = 90_000;

const reportedUploadFailures = new Set<string>();
const reportUploadFailure = (md5ext: string, e: unknown): void => {
    console.warn('[collab] upload failed', md5ext, e);
    if (reportedUploadFailures.has(md5ext)) {
        return;
    }
    reportedUploadFailures.add(md5ext);
    const status = (e as {status?: number})?.status;
    toast.error(status === 507 ?
        t('协作服务的存储空间已满，有素材没能上传，其他协作者会看到空白的造型或声音。') :
        status === 413 ?
            t('有素材太大，没能传到协作服务，其他协作者会看到空白的造型或声音。') :
            t('有素材没能传到协作服务，其他协作者会看到空白的造型或声音。请检查网络后再改一次这个造型或声音。'));
};

/** strict：传不上去就抛出（开启协作时，素材不全不能上传文档）；否则提示一次后放行。 */
const uploadWithRetry = async (md5ext: string, strict = false): Promise<void> => {
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
        try {
            await uploadOnce(md5ext);
            return;
        } catch (e) {
            const status = (e as {status?: number})?.status;
            const wait = Math.min(15_000, 500 * 2 ** attempt);
            if ((status && PERMANENT.has(status)) || Date.now() - started + wait > UPLOAD_GIVE_UP_MS ||
                !getCollabState().room) {
                if (strict) {
                    throw e;
                }
                reportUploadFailure(md5ext, e);
                return;
            }
            await new Promise(r => setTimeout(r, wait));
        }
    }
};

const uploading = new Map<string, Promise<void>>();

/**
 * 本地写进文档的素材：要在写记录的那个事务里调。字节确认在服务器上之前，provider 把这次及之后的本地
 * 改动压着不发 —— 别人收到记录时一定拿得到字节。传不上去时按失败提示，然后放行。
 */
const uploadAsset = (_t: Any, md5ext: string): Promise<void> => {
    if (!md5ext || uploaded.has(md5ext)) {
        return Promise.resolve();
    }
    let p = uploading.get(md5ext);
    if (!p) {
        p = uploadWithRetry(md5ext).finally(() => uploading.delete(md5ext));
        uploading.set(md5ext, p);
    }
    provider?.holdUntil(p);
    return p;
};

/**
 * 记录可能比字节先到（对方写完文档才开始上传）。本地没有、协作服务上也还没有的，
 * 等一小会儿再装：否则 storage 找不到就换成默认造型，这张图就再也不会自己变回来了。
 * 公共镜像上的素材（素材库）协作服务里没有，等满也不碍事，后面照常从镜像取。
 */
let joined = false;
const whenAssetReady = async (md5ext: string): Promise<void> => {
    // 进房间那一下文档里的素材早就传好了（播种时先传再写），不用等
    if (!joined || !md5ext || uploaded.has(md5ext) || assetBytes(md5ext)) {
        return;
    }
    for (let i = 0; i < 12; i++) {
        if (await api.hasAsset(getCollabState().room ?? '', md5ext).catch(() => false)) {
            uploaded.add(md5ext);
            return;
        }
        await new Promise(r => setTimeout(r, Math.min(1500, 150 * (i + 1))));
    }
};

let storeInstalled = false;
/** 协作服务的资源库排在最前：别人新上传的素材从这里拿。 */
const installAssetStore = (): void => {
    if (storeInstalled) {
        return;
    }
    storeInstalled = true;
    const storage = engine.storage;
    const t = storage.AssetType;
    // Gandi 代码文件（JS / Python / JSON / GLSL / 扩展）也走协作服务，别人新建的文件从这里拿
    const types = [t.ImageVector, t.ImageBitmap, t.Sound,
        ...(engine.vm.runtime.gandi?.supportedAssetTypes ?? [])].filter(Boolean);
    storage.addWebStore(types, (asset: Any) =>
        assetRequest(getCollabState().room ?? '', `${asset.assetId}.${asset.dataFormat}`));
    // addWebStore 是追加的：挪到最前面
    const helper = storage.webHelper;
    if (helper?.stores?.length > 1) {
        helper.stores.unshift(helper.stores.pop());
    }
};

/*
 * 自检修正的上报：每次修正都发到协作服务（开发者在那里看），本页最多发几次，免得一个反复出现的问题
 * 刷屏。开发时另外弹一句，测的人当场就知道踩到了。
 */
const MAX_DRIFT_REPORTS = 10;
let driftReports = 0;
const reportDrift = (report: DriftReport): void => {
    const room = getCollabState().room;
    if (import.meta.env.DEV) {
        ((window as Any).__collabDrift ??= []).push(report);
        toast.warn(t('协作自检发现「{target}」的积木和文档不一致，已按文档修正。详情见控制台。', {target: report.target}));
    }
    if (!room || driftReports >= MAX_DRIFT_REPORTS) {
        return;
    }
    driftReports++;
    void api.diagnostic(room, report.kind, report).catch(e => console.warn('[collab] diagnostic not sent', e));
};

const checkpoint = async (label: string): Promise<void> => {
    const session = provider;
    const {saveRestorePoint} = await import('@/restore/store');
    await saveRestorePoint('risky', label, () => {
        if (!session || session !== provider) throw new Error('session changed');
    });
};

const hooks = {
    busy: (): boolean => draggingBlocks() || pointerHeld(),
    onDrift: reportDrift,
    beforeRepair: async (): Promise<void> => {
        await checkpoint(t('协作自动修正前'));
        toast.info(t('已将修正前的作品保存到本机版本历史。'));
    },
    onRepairFailure: (error: unknown): void => {
        console.error('[collab] recovery checkpoint failed', error);
        leaveRoom();
        toast.error(t('无法保存修正前的作品，已退出协作并保留当前内容。请先另存本地副本。'), {life: 0});
    },
    canEditSpriteProps: (): boolean => getCollabState().perms.includes('edit.sprites'),
    canEditSceneMembership: (): boolean => getCollabState().perms.includes('edit.scenes'),
    log: (...a: unknown[]): void => console.warn(...a),
    uploadAsset,
    canEditBlocks: (): boolean => getCollabState().perms.includes('edit.blocks'),
    onLoadProgress: (loaded: number, total: number): void => {
        if (getCollabState().joining === 'load') {
            set({loadingAssets: {loaded, total}});
        }
    },
    loadCostume: (_t: Any, rec: Any, id: string) => whenAssetReady(rec.md5ext)
        .then(() => vm().loadCostumeRecord(rec, id))
        .catch((e: unknown) => {
            console.warn('[collab] costume', rec.md5ext, e);
            return null;
        }),
    loadSound: (t: Any, rec: Any, id: string) => whenAssetReady(rec.md5ext)
        .then(() => vm().loadSoundRecord(t, rec, id))
        .catch((e: unknown) => {
            console.warn('[collab] sound', rec.md5ext, e);
            return null;
        }),
    createTarget: async (id: string, props: PropsRecord): Promise<Any> => {
        const before = new Set(vm().runtime.targets.map((t: Any) => t.id));
        await vm().addSprite(emptySprite(props), true);
        const t = vm().runtime.targets.find((x: Any) => x.isOriginal && !before.has(x.id));
        if (!t) {
            return null;
        }
        t.id = id;
        return t;
    },
    deleteTarget: (t: Any): void => {
        try {
            vm().deleteSprite(t.id, true);
        } catch (e) {
            console.warn('[collab] delete sprite', e);
        }
    },
    afterRemote: (): void => {
        undoBoundary();
    },
    afterCodeFiles: (): void => {
        notifyCodeFilesChanged();
    },
    onCodeFilesChanged: (fn: () => void) => onCodeFilesChanged(fn),
    afterSolid: (targetId: string, costumeId: string): void => {
        vm().emit('SOLID_REPLACED', targetId, costumeId);
        vm().runtime.requestRedraw();
    },
    afterExtensionStorage: (targetId: string): void => {
        void import('@/engine/objects').then(m => {
            applyingExt = true;
            try {
                m.notifyExternal(targetId);
            } finally {
                applyingExt = false;
            }
        });
    },
    localExtensionURL: (id: string): string | null =>
        ENGINE_EXTENSIONS.find(e => e.id === id)?.extensionURL ?? null,
    /** 别人装的社区扩展会在我的浏览器里跑任意代码：先问（评审 2.8）。 */
    confirmExtensions: async (list: {id: string; url: string}[]): Promise<boolean> =>
        window.confirm(t('协作者添加了以下扩展，这些扩展将在你的浏览器中运行。是否加载？\n\n{list}', {
            list: list.map(e => `${e.id}  ${e.url}`).join('\n')
        })),
    /**
     * 别人的改动落下来后，有几串积木因为和别人同时修改接不上、被挪到了旁边：说一声，给个「定位」。
     * 不说的话，积木悄悄换了地方，要等很久才会有人发现（见 docs/collaboration/block-legality-design.md §5.3）。
     */
    onDetached: (targetId: string, ids: string[]): void => {
        toast.info(t('{n} 组积木因与他人同时修改而无法衔接，已移至一旁', {n: ids.length}), {
            life: 8000,
            action: {label: t('定位'), run: () => locateBlock(targetId, ids[0])}
        });
    }
};

/** 切到这个角色，把这块积木滚到视野里并选中。 */
const locateBlock = (targetId: string, blockId: string): void => {
    if (vm().editingTarget?.id !== targetId) {
        vm().setEditingTarget(targetId);
    }
    // 换角色后工作区要重建一次：等它画好再找
    window.setTimeout(() => {
        forEachWorkspace((ws: Any, id) => {
            if (id !== targetId) {
                return;
            }
            const block = ws.getBlockById?.(blockId);
            if (block) {
                ws.centerOnBlock?.(blockId);
                block.select?.();
            }
        });
    }, 300);
};

const PART_PERM: Record<string, string> = {
    assets: 'edit.code',
    // 代码文件在哪个角色、哪个文件夹下：和文件本身同一项权限（服务端 perms.rs 也是这样判的）。
    places: 'edit.code',
    configs: 'edit.engine',
    extStorage: 'edit.engine',
    library: 'edit.library',
    scenes: 'edit.scenes'
};

const projectHooks = {
    busy: (): boolean => draggingBlocks() || pointerHeld(),
    uploadAsset: (md5ext: string) => uploadAsset(null, md5ext),
    whenAssetReady: (md5ext: string) => whenAssetReady(md5ext),
    readOnly: (part: string): boolean => !getCollabState().perms.includes(PART_PERM[part]),
    log: (...a: unknown[]): void => console.warn(...a)
};
/**
 * 编辑器里显式改角色属性的入口都走 `vm.postSpriteInfo`（舞台上拖、属性栏、角色列表的
 * 显隐），运行时的移动不走它（评审 2.1）。包一层：进协作期间凡经过它的都当显式编辑。
 * 同步引擎把远程属性落进 VM 时直接调角色自己的 postSpriteInfo，不经过这里。
 */
let unwrapPost: (() => void) | null = null;
const wrapExplicitEdits = (): void => {
    if (unwrapPost) {
        return;
    }
    const v = vm();
    const post = v.postSpriteInfo;
    v.postSpriteInfo = function (data: Any, targetId?: string) {
        const r = post.call(this, data, targetId);
        noteExplicitEdit(targetId ?? v.editingTarget?.id);
        return r;
    };
    // 点选造型是编辑器里的操作；运行时的换造型走积木，不走 vm.setEditingTarget 这一路
    const rt = v.runtime;
    const onCostumePick = (index: number): void => {
        void index;
        noteExplicitEdit(v.editingTarget?.id);
    };
    rt.on('TARGET_CURRENT_COSTUME_CHANGED', onCostumePick);
    rt.on('PROJECT_RUN_STOP', noticeRunState);
    unwrapPost = () => {
        v.postSpriteInfo = post;
        rt.off('TARGET_CURRENT_COSTUME_CHANGED', onCostumePick);
        rt.off('PROJECT_RUN_STOP', noticeRunState);
        unwrapPost = null;
    };
};

/*
 * 断线期间自己的改动，重连合并时有的会被别人同一处的改动盖掉（同一个键只留一边）。断线时开始记，重连
 * 同步完比对，被盖掉的说一声在哪（见 offline.ts）。第一次连上之前不算断线。
 */
let offlineWatch: ReturnType<typeof offlineEdits> | null = null;
const watchOfflineEdits = (p: CollabProvider): void => {
    offlineWatch?.destroy();
    const watch = offlineEdits(p.doc, [LOCAL]);
    offlineWatch = watch;
    let synced = false;
    p.onStatus(s => {
        if (offlineWatch !== watch) {
            return;
        }
        if (s === 'synced') {
            if (watch.recording) {
                const lost = watch.check();
                if (lost.length) {
                    const where = whereLost(p.doc, lost, {project: t('作品设置'), scenes: t('场景'), library: t('资源库'), files: t('代码文件')});
                    const shown = where.slice(0, 3).join(t('、')) + (where.length > 3 ? t('等') : '');
                    console.warn('[collab] offline edits overwritten on reconnect', lost);
                    toast.warn(t('重新连上后，你离线时改的 {n} 处也被别人改过，保留了对方的版本：{where}。请检查一下这些地方。',
                        {n: lost.length, where: shown}), {life: 0});
                }
            }
            synced = true;
        } else if (synced && !watch.recording && s !== 'closed') {
            watch.start();
        }
    });
};

/*
 * 协作文档存的是编辑出来的样子，运行时角色动来动去不写进去（见 docs/collaboration/architecture/document.md
 * 「编辑态和运行态」）。单人编辑时「跑一下再保存」能设定初始位置，协作里不行，而且看不出来：作品停下时
 * 角色和文档里的初始状态不一样，就说一次怎么改初始状态。每次进协作说一次。
 */
const RUN_STATE_KEYS = ['x', 'y', 'size', 'direction', 'visible', 'currentCostume'] as const;
let runStateNoticed = false;
const noticeRunState = (): void => {
    if (runStateNoticed || !provider) {
        return;
    }
    const docTargets = provider.doc.getMap<Y.Map<Any>>('targets');
    const moved = (vm().runtime.targets as Any[]).some(target => {
        if (!target.isOriginal || target.isStage) return false;
        const props = docTargets.get(target.id)?.get('props') as Any;
        if (!props) return false;
        const now = readMotion(target) as Any;
        return RUN_STATE_KEYS.some(k => props[k] !== undefined && stableJson(props[k]) !== stableJson(now[k]));
    });
    if (!moved) {
        return;
    }
    runStateNoticed = true;
    toast.info(t('协作作品里，运行时角色的位置、大小、方向、造型等变化不会保存为初始状态。要改初始状态，请在舞台上拖动角色，或在属性栏里修改。'), {life: 10000});
};

/**
 * 协作期间工作区的撤销 / 重做交给文档的 UndoManager：它只撤自己的改动（REQ-BLK-6）。
 * Blockly 自己的撤销栈回放的是本地事件，别人改过之后再回放，结果和文档对不上。
 */
let unwrapUndo: (() => void) | null = null;
const wrapWorkspaceUndo = (): void => {
    const B = (window as unknown as {Blockly?: Any}).Blockly;
    const proto = B?.WorkspaceSvg?.prototype;
    if (!proto || unwrapUndo) {
        return;
    }
    const orig = proto.undo;
    proto.undo = function (redo: boolean) {
        // 审核窗口里的申请快照不进协作文档，它自己的改动走 Blockly 自己的栈。
        if (!undo || this.isFlyout || this.__gandiReviewSnapshot) {
            return orig.call(this, redo);
        }
        if (redo) {
            collabRedo();
        } else {
            collabUndo();
        }
    };
    unwrapUndo = () => {
        proto.undo = orig;
        unwrapUndo = null;
    };
};

let unwrapCursors: (() => void) | null = null;
let unwatchObjects: (() => void) | null = null;
/** 正在把别人的扩展存储落进本地：这期间引擎层的通知是回声，不再往回写。 */
let applyingExt = false;

/**
 * 没有 edit.blocks 的人工作区只读：积木库的 `Blockly.locked` 挡住拖动、改字段、删除
 * （gandi-blocks 里 36 处检查它）。权限一变立刻生效（REQ-PERM-8）。
 */
const applyReadOnly = (perms: string[]): void => {
    const B = (window as unknown as {Blockly?: Any}).Blockly;
    if (B) {
        B.locked = !!state.room && !perms.includes('edit.blocks');
        if (B.locked && B.getMainWorkspace?.()) B.hideChaff?.();
    }
    document.documentElement.toggleAttribute('data-collab-readonly', !!state.room && !perms.some(p => p.startsWith('edit.')));
};

/** 远程改动落地后切一刀撤销：别人的改动不和自己上一步合在一起。 */
const undoBoundary = (): void => {
    undo?.stopCapturing();
};

// Superseded joins must not tear down a newer connection when their promises settle.
let sessionEpoch = 0;
const teardown = (): void => {
    sessionEpoch++;
    joined = false;
    runStateNoticed = false;
    offlineWatch?.destroy();
    offlineWatch = null;
    uploaded.clear();
    stopFollow();
    unwrapPost?.();
    unwrapUndo?.();
    unwrapCursors?.();
    unwrapCursors = null;
    unwatchObjects?.();
    unwatchObjects = null;
    setCollabActive(false);
    attachComments(null, null);
    unwatchRoster?.();
    unwatchRoster = null;
    presence?.destroy();
    presence = null;
    sync?.stop();
    sync = null;
    project?.stop();
    project = null;
    applyReadOnly([]);
    undo?.destroy();
    undo = null;
    provider?.destroy();
    provider = null;
};

/**
 * 进入房间。房间还没有文档时（刚建、所有者第一次进），把**当前作品**播种进去。
 */
export const joinRoom = async (roomId: string, expectedGeneration?: number): Promise<void> => {
    teardown();
    const epoch = sessionEpoch;
    const checkSession = (): void => {
        if (epoch !== sessionEpoch) throw new Error(t('连接已断开'));
    };
    set({room: roomId, status: 'joining', fatal: null, error: null, joining: 'connect', uploading: null, loadingAssets: null});
    /*
     * 进入协作会把编辑器里的作品整份换成协作里的那一份。换之前先存一份当前作品：中途出错（文档里有这边读不了的
     * 东西、网络断了）就原样放回去，不能让人对着一个清空了一半的作品。
     */
    let before: string | null = null;
    let replacing = false;
    try {
        // 桌面端可能在积木区挂载前进房，初始化失败也要退出 joining 状态。
        applyReadOnly([]);
        try {
            before = vm().toJSON();
        } catch {
            before = null;
        }
        const info = await api.room(roomId);
        checkSession();
        let generation = info.room.generation;
        if (expectedGeneration !== undefined && generation !== expectedGeneration) {
            throw new Error(t('作品已被整体替换（导入或回退），请重新进入'));
        }
        set({roomName: info.room.name, perms: info.perms});
        applyReadOnly(info.perms);
        installAssetStore();
        if (!info.room.initialized) {
            if (info.room.owner !== currentProfile()?.uid) {
                throw new Error('waiting-for-owner');
            }
            set({joining: 'upload'});
            generation = await seedRoom(roomId, generation);
            checkSession();
            set({joining: 'connect', uploading: null});
        }
        installHasNext();
        installShapes();
        const doc = new Y.Doc();
        provider = new CollabProvider(roomId, doc, generation);
        provider.onStatus(s => set({status: s}));
        watchOfflineEdits(provider);
        provider.onPerms(perms => {
            set({perms});
            if (sync) {
                sync.readOnly = !perms.some(p => p.startsWith('edit.'));
            }
            applyReadOnly(perms);
        });
        provider.onFatal(fatal => {
            set({fatal, status: 'closed'});
            if (fatal.code === CLOSE_NEW_GENERATION && !state.joining) {
                void checkpoint(t('协作作品被替换前')).then(() => {
                    toast.info(t('作品已被替换，旧内容已保存到本机版本历史。'));
                }, () => {
                    toast.warn(t('旧内容未能自动保存，请先另存本地副本再重新进入协作。'), {life: 0});
                });
            }
            // 服务端拒绝本次写入后，本地也立刻停止编辑，等用户重新进入同步作品。
            applyReadOnly([]);
        });
        // 服务端说房间信息变了（有人换组、改权限组、发 / 撤邀请、改名）：面板要重新要一份
        provider.onRoster(() => rosterListeners.forEach(fn => fn()));
        const connection = provider;
        const checkConnection = (): void => {
            checkSession();
            if (connection.fatal) {
                switch (connection.fatal.code) {
                case CLOSE_FULL: throw new Error(t('房间人数已满'));
                case CLOSE_NEW_GENERATION: throw new Error(t('作品已被整体替换（导入或回退），请重新进入'));
                case CLOSE_UNAUTHORIZED: throw new Error(t('你已被移出这个协作，或登录已失效'));
                default: throw new Error(t('连接已断开'));
                }
            }
        };
        try {
            await connection.whenSynced();
        } finally {
            checkConnection();
        }
        // 更新的编辑器写过这个文档：按这里的格式读会把积木读错，先别进
        const format = Number(doc.getMap('meta').get('formatVersion') ?? 1);
        if (format > FORMAT_VERSION) {
            throw new Error(t('协作作品需要更新版本的编辑器，请更新后再进入。'));
        }
        let warned = false;
        const warnRecovery = (error: unknown): void => {
            if (warned || epoch !== sessionEpoch) return;
            warned = true;
            console.warn('[collab] local recovery unavailable', error);
            toast.warn(t('本机协作记录无法保存或恢复，请先另存本地副本。'), {life: 0});
        };
        await connection.enableRecovery(() => window.confirm(t('本机还有上次未确认的协作修改。要合并到当前作品并同步给其他成员吗？取消后记录会保留在本机。')),
            warnRecovery).catch(warnRecovery);
        checkConnection();
        set({joining: 'load'});
        /*
         * 先把文档里的素材整批并发取回来（一次要签名地址，再直接从对象存储并发下），放进 storage 的内置缓存。
         * 落地时一个一个装素材就都命中缓存，不再每个都向协作服务串行要一次。拿不到的照旧走老路，见 prefetch.ts。
         */
        const prefetch = await prefetchRoomAssets(roomId, doc, {
            onProgress: (loaded, total) => { if (epoch === sessionEpoch) set({loadingAssets: {loaded, total}}); }
        });
        console.info(`[collab] prefetched ${prefetch.fetched}/${prefetch.total} assets in ${prefetch.ms} ms ` +
            `(cached ${prefetch.cached}, left to fallback ${prefetch.skipped + prefetch.failed})`);
        // 作品换成文档里那一份：先清空成一个只有舞台的作品，再由同步引擎整份落进去
        checkConnection();
        replacing = true;
        await loadFromDocument(doc);
        checkConnection();
        // 场景先落地（角色要放进已有的场景里），再同步角色
        project = new ProjectSync(vm(), doc, projectHooks);
        await project.start();
        checkConnection();
        sync = new SyncEngine(vm(), doc, hooks);
        sync.readOnly = !provider.perms.some(p => p.startsWith('edit.'));
        await sync.start();
        checkConnection();
        const engineRef = sync;
        project.onSceneCreated = () => engineRef.resyncTargets();
        project.onSceneVarsApplied = () => {
            engineRef.syncUnloadedSceneVars();
            engineRef.resyncTargets();
        };
        project.onSceneWillCreate = id => engineRef.beginRemoteScene(id);
        project.onSceneCreateFailed = id => engineRef.cancelRemoteScene(id);
        project.onLocalScenesChanged = removedSceneIds => engineRef.sceneStructureChanged(removedSceneIds);
        joined = true;
        undo = new Y.UndoManager([...doc.share.values()] as Y.AbstractType<Any>[], {
            trackedOrigins: new Set([LOCAL]),
            captureTimeout: 600
        });
        presence = installPresence(provider);
        watchRoster(presence);
        unwrapCursors = installCursors(presence, {
            inDoc: (targetId, blockId) => {
                const y = doc.getMap<Y.Map<Any>>('targets').get(targetId);
                const blocks = y?.get('blocks') as Y.Map<Any> | undefined;
                return !!blocks?.has?.(blockId);
            }
        });
        // 装配编辑器拖挂点 / 碰撞体：每一步都写进角色存储，别人实时看见（不等松手）
        const objSync = sync;
        void import('@/engine/objects').then(m => {
            if (sync !== objSync) {
                return;
            }
            unwatchObjects = m.onChange({kinds: ['change']}, c => {
                if (c.kind === 'change' && !applyingExt) {
                    objSync.noteExtensionStorage(c.addr.spriteId);
                }
            });
        });
        wrapExplicitEdits();
        wrapWorkspaceUndo();
        applyReadOnly(provider.perms);
        // 旧房间维持原来的字段布局，在线的旧客户端无法识别格式 3。
        if (format < 2 && provider.canEdit('edit.project')) {
            doc.transact(() => doc.getMap('meta').set('formatVersion', 2), LOCAL);
        }
        // 落完了再核对一遍：文档里的每个角色这边都有了（缺了就是有东西没落下去，不能当成进来了）
        set({joining: 'check'});
        const missing = missingTargets(doc);
        if (missing.length) {
            console.warn('[collab] targets in the document that did not load: ' + missing.join(', '));
            throw new Error(`load-incomplete:${missing.length}`);
        }
        set({status: provider.status, perms: provider.perms, joining: null});
        // 评论：接上文档里的讨论串（进房间就有，和作品同步是两条路，互不等待）
        attachComments(roomId, doc);
        // 最后才宣布：编辑器据此打开各自的协作会话，要读得到 collabSync()
        setCollabActive(true);
    } catch (e) {
        if (epoch !== sessionEpoch) throw e;
        console.error('[collab] join failed', e);
        teardown();
        const rollback = sessionEpoch;
        // 放回进入之前的作品（进入过程已经把它清掉、换了一半）
        if (replacing && before) {
            try {
                await vm().loadProject(before);
            } catch (err) {
                console.error('[collab] could not restore the project after a failed join', err);
            }
        }
        if (sessionEpoch !== rollback) throw e;
        set({room: null, roomName: '', perms: [], fatal: null, status: 'idle', error: (e as Error).message, joining: null, uploading: null, loadingAssets: null});
        applyReadOnly([]);
        throw e;
    }
};

/**
 * 进入协作后核对：入口场景（打开作品就看到的那个）里该有的角色，这边都装上了。
 *
 * 只核对入口场景：别的场景可能是休眠 / 没加载的，引擎按自己的节奏装它们（切过去时才装），进来那一刻不在
 * 是正常的。文档里还可能留着已经删掉的场景的舞台，同步引擎本来就不装。这两种都算进来的话，一次正常的进入
 * 会被当成失败。
 */
const missingTargets = (doc: Y.Doc): string[] => {
    const out: string[] = [];
    const scenes = doc.getMap('scenes');
    const entry = scenes.get('_entry') as string | undefined;
    doc.getMap<Y.Map<Any>>('targets').forEach((y, id) => {
        const props = y.get('props') as {name?: string; scene?: string} | undefined;
        if (!props) {
            return;
        }
        // 有场景的作品只看入口场景；没有场景信息的老文档照旧全看
        if (entry && props.scene && props.scene !== entry) {
            return;
        }
        if (!vm().runtime.scenes?.getTargetInAnyScene?.(id) && !vm().runtime.getTargetById(id)) {
            out.push(props.name ?? id);
        }
    });
    return out;
};
/** 把当前作品整份写成一个新文档，上传为房间的初始内容。 */
/**
 * 派生积木表时要知道"这块底下能不能接积木"（见 model/blocks 的 setHasNext）：按积木库的定义判断，
 * 扩展的帽尾积木也算得准。积木库还没加载的类型退回默认表。
 */
const installHasNext = (): void => {
    const cache = new Map<string, boolean>();
    const fallback = (op: string, m: Any): boolean => (op === 'control_forever' || op === 'control_delete_this_clone' ||
        op === 'procedures_return' ? false : op === 'control_stop' ? String(m?.hasnext) === 'true' : true);
    setHasNext((op, mutation) => {
        if (op === 'control_stop') {
            return String(mutation?.hasnext) === 'true';
        }
        const hit = cache.get(op);
        if (hit !== undefined) {
            return hit;
        }
        const B = (window as unknown as {Blockly?: Any}).Blockly;
        const def = B?.Blocks?.[op];
        if (!def) {
            return fallback(op, mutation);
        }
        let ok = fallback(op, mutation);
        try {
            // 在一个不画的工作区里建一块看它有没有 next 口
            const ws = new B.Workspace();
            const blk = ws.newBlock(op);
            ok = !!blk.nextConnection;
            ws.dispose();
        } catch {
            // 建不出来（要 mutation 才能建的那种）就用默认表
        }
        cache.set(op, ok);
        return ok;
    });
};

const UPLOAD_PARALLEL = 4;

/**
 * 派生积木表时判断每一处连接合不合法用的形状表（见 model/blocks 的 setShapeOracle、设计文档 §4.1）。
 *
 * 按 opcode 建一块、套上 mutation，读它的口和连接 —— 用的是画积木的同一份定义：扩展、Gandi 的可展开
 * 积木、社区扩展改过 Blockly.Blocks 的、如果 / 连接字符串的 ➕，都自然算对。
 *
 * 建在一个放在屏幕外、真正会画的工作区里：有的社区扩展积木（moreDataTypes 那种）在套 mutation 时就要画
 * 自己，在不画的工作区里建不出来 —— 建不出来就成了「形状未知」，派生会原样放行，不合法的连接就漏过去了。
 *
 * 缓存按每种积木的定义对象分开：扩展重新定义某种积木、占位积木换成真的，都是换了那一种的定义对象。
 * 定义还没加载、是灰色占位积木、建不出来的，返回 null（形状未知，派生不据此断开任何连接）。
 */
let shapeStage: Any = null;
const shapeWorkspace = (B: Any): Any => {
    if (shapeStage && !shapeStage.isDisposed?.()) {
        return shapeStage;
    }
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;left:-6000px;top:0;width:600px;height:400px;pointer-events:none;';
    div.setAttribute('aria-hidden', 'true');
    document.body.appendChild(div);
    const wasMain = B.mainWorkspace;
    shapeStage = B.inject(div, {toolbox: null, trashcan: false, scrollbars: false, readOnly: true, media: BLOCKS_MEDIA,
        zoom: {controls: false, wheel: false, startScale: 1}});
    // 注入会把它设成主工作区；它不在屏幕上，别抢了键盘和「关掉打开的菜单」
    B.mainWorkspace = wasMain;
    return shapeStage;
};

export const installShapes = (): void => {
    const byDef = new WeakMap<object, Map<string, BlockShape | null>>();
    const checkOf = (c: Any): string[] | null => (c && Array.isArray(c.check_) ? c.check_.map(String) : null);
    setShapeOracle((op, mutation) => {
        const B = (window as unknown as {Blockly?: Any}).Blockly;
        const def = B?.Blocks?.[op];
        if (!def || def.isPlaceholder_) {
            return null;
        }
        let cache = byDef.get(def);
        if (!cache) {
            cache = new Map();
            byDef.set(def, cache);
        }
        const key = mutation ? stableJson(mutation) : '';
        if (cache.has(key)) {
            return cache.get(key)!;
        }
        let shape: BlockShape | null = null;
        let block: Any = null;
        B.Events.disable();
        try {
            block = shapeWorkspace(B).newBlock(op);
            if (mutation && typeof block.domToMutation === 'function') {
                const xml = vm().runtime.targets[0]?.blocks?.mutationToXML?.(mutation);
                if (xml) {
                    block.domToMutation(B.Xml.textToDom(xml));
                }
            }
            const inputs: BlockShape['inputs'] = {};
            for (const input of block.inputList ?? []) {
                if (!input.connection || !input.name) {
                    continue;
                }
                inputs[input.name] = {
                    statement: input.type === B.NEXT_STATEMENT,
                    check: checkOf(input.connection)
                };
            }
            shape = {
                previous: !!block.previousConnection,
                next: !!block.nextConnection,
                output: block.outputConnection ? {check: checkOf(block.outputConnection)} : null,
                inputs
            };
        } catch {
            shape = null;
        } finally {
            try {
                block?.dispose(false);
            } catch {
                // 建到一半的积木收不掉也无所谓：这个工作区不在屏幕上
            }
            B.Events.enable();
        }
        cache.set(key, shape);
        return shape;
    });
};

/**
 * 版本历史在协作里还原：拿一份 .sb3 把整个房间换掉（和协作面板的「导入 / 回退整个作品」同一个权限、同一个服务端接口）。
 *
 * 不能在房间里直接装作品：同步引擎会把「整份换掉」当成一串编辑推给所有人，别人手里那一份还会合并回来。
 * 所以先断开这边的同步，本地装好那个版本，照开房时的做法从它建一份新文档上传；服务端换代、留一份「替换前」
 * 的回退记录、让所有人重新进入，这边自己再进一次。上传失败就照原样回到房间（服务端什么都没变）。
 */
export const replaceRoomWithProject = async (bytes: ArrayBuffer, load: (bytes: ArrayBuffer) => Promise<void>): Promise<void> => {
    const roomId = state.room;
    if (!roomId) throw new Error(t('未在协作房间中'));
    if (!canEdit('project.import')) {
        throw new Error(t('需要「导入 / 回退整个作品」权限才能在协作中还原，请联系作品所有者'));
    }
    const generation = provider?.welcome?.generation;
    if (generation === undefined || provider?.fatal) throw new Error(t('连接已断开'));
    teardown();
    set({status: 'joining', joining: 'upload', fatal: null, error: null});
    try {
        await load(bytes);
        await seedRoom(roomId, generation);
    } catch (error) {
        // 服务端没换成：重新进房间，作品回到房间里那一份
        await joinRoom(roomId).catch(() => undefined);
        throw error;
    }
    await joinRoom(roomId);
};

const seedRoom = async (roomId: string, expected: number): Promise<number> => {
    const doc = new Y.Doc();
    const epoch = sessionEpoch;
    const seeding = new SyncEngine(vm(), doc, {uploadAsset});
    seeding.seed();
    new ProjectSync(vm(), doc).seed();
    // 所有素材先上传：别人一进来就要从服务端拿。同一份字节只传一次（资源库条目和造型常是同一个）
    const names = new Set<string>();
    for (const a of vm().runtime.gandi?.assets ?? []) {
        names.add(a.md5 || `${a.assetId}.${a.dataFormat}`);
    }
    for (const e of vm().runtime.library?.serialize?.()?.entries ?? []) {
        names.add(e.md5ext);
    }
    for (const t of seeding.allTargets()) {
        for (const item of [...(t.sprite?.costumes ?? []), ...(t.sprite?.sounds ?? [])]) {
            names.add(item.md5 || `${item.assetId}.${item.dataFormat}`);
        }
    }
    /*
     * 几路并行：一个一个传时，大作品（上百个素材、几十兆）光等来回就要几分钟，界面一直停在一句话上，
     * 看着像卡死。路数不多开：上传带宽是一样的，开多了只是一起慢，还会一起超时。
     */
    const queue = [...names];
    const total = queue.length;
    let loaded = 0;
    set({uploading: {loaded, total}});
    const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
            await uploadWithRetry(next, true);
            if (sessionEpoch !== epoch) throw new Error(t('连接已断开'));
            loaded++;
            set({uploading: {loaded, total}});
        }
    };
    await Promise.all(Array.from({length: Math.min(UPLOAD_PARALLEL, total)}, worker));
    if (sessionEpoch !== epoch) throw new Error(t('连接已断开'));
    const {generation} = await api.putDocument(roomId, Y.encodeStateAsUpdate(doc), expected);
    if (sessionEpoch === epoch) keepLocalBytes();
    return generation;
};

/**
 * 开启协作的人手里本来就有每个素材的字节：进房间时作品会整份清掉、再按文档重建，重建时的装载要是去服务端
 * 取，就是把刚传上去的几十兆原样再下一遍，服务端或网络出一点问题素材就变成灰色问号。所以清掉之前先把字节
 * 放进 storage 的内置缓存，重建时本地命中。
 */
const keepLocalBytes = (): void => {
    const storage = engine.storage;
    const rt = vm().runtime;
    const keep = (asset: Any): void => {
        if (asset?.data?.length && asset.assetId && asset.assetType) {
            storage.builtinHelper._store(asset.assetType, asset.dataFormat, asset.data, asset.assetId);
        }
    };
    const targets: Any[] = rt.scenes?.allOriginalTargets?.() ?? rt.targets;
    for (const t of targets) {
        for (const item of [...(t.sprite?.costumes ?? []), ...(t.sprite?.sounds ?? [])]) {
            keep((item.broken || item).asset);
        }
    }
    for (const e of vm().library?.entries?.values?.() ?? []) {
        keep(e.asset);
    }
    for (const a of rt.gandi?.assets ?? []) {
        keep(a.asset);
    }
};

/**
 * 进房间时的作品：文档里的舞台 id 要对上 VM 的舞台，其余角色由同步引擎建。
 *
 * 做法：装一个空作品，把舞台 id 改成文档里那个；角色、造型、积木全部由同步引擎的
 * applyAll 按文档建出来 —— 进房间的人各自从同一份文档起步，而不是各自打开 sb3（评审 2.3）。
 */
const loadFromDocument = async (doc: Y.Doc): Promise<void> => {
    const targets = doc.getMap<Y.Map<Any>>('targets');
    const entry = (doc.getMap('scenes').get('_entry') as string | undefined) ?? null;
    const stages = [...targets].filter(([, target]) =>
        (target.get('props') as PropsRecord | undefined)?.isStage);
    const stageId = stages.find(([, target]) =>
        (target.get('props') as PropsRecord).scene === entry)?.[0] ??
        (stages.length === 1 ? stages[0][0] : null);
    await engine.newProject({preinstall: false});
    /*
     * 场景也要对上：空作品自带一个场景，id 是现造的。把它换成文档里的入口场景 id ——
     * 不然场景同步会把文档里的场景当成"别人新建的"再建一个，又把这个当成"别人删掉的"
     * 连同里面的舞台一起删掉。
     */
    const sm = vm().runtime.scenes;
    if (sm?.scenes?.length === 1 && entry) {
        const scene = sm.scenes[0];
        const old = scene.id;
        scene.id = entry;
        for (const key of ['entryId', 'currentId', 'editingId']) {
            if (sm[key] === old) {
                sm[key] = entry;
            }
        }
        for (const t of sm.allOriginalTargets()) {
            if (t.sceneId === old) {
                t.sceneId = entry;
            }
        }
    }
    const stage = vm().runtime.getTargetForStage();
    if (stage && stageId) {
        stage.id = stageId;
    }
    vm().setEditingTarget(stage.id);
};

export const leaveRoom = (): void => {
    teardown();
    set({room: null, roomName: '', status: 'idle', perms: [], fatal: null, joining: null, uploading: null, loadingAssets: null});
    applyReadOnly([]);
};

export const prepareCollabOffline = async (): Promise<void> => {
    const active = sync;
    await active?.prepareUnloadedAssets();
    if (active !== sync) throw new Error(t('连接已断开'));
    active?.materializeUnloadedScenes();
};

/** 离开房间、退出成员和登出都要保护尚未确认写入的本地修改。 */
export const prepareCollabExit = async (): Promise<void> => {
    const epoch = sessionEpoch;
    await prepareCollabOffline();
    if (epoch !== sessionEpoch) throw new Error(t('连接已断开'));
    if (state.room && !await confirmCollabWrites()) {
        if (epoch !== sessionEpoch) throw new Error(t('连接已断开'));
        await checkpoint(t('离开协作前'));
        toast.warn(t('未能确认云端写入，离开前的作品已保存到本机版本历史。'), {life: 0});
    }
    if (epoch !== sessionEpoch) throw new Error(t('连接已断开'));
};

/** 协作下的撤销：只撤自己的。 */
export const collabUndo = (): boolean => {
    if (!undo || !undo.canUndo()) {
        return false;
    }
    undo.undo();
    return true;
};

export const collabRedo = (): boolean => {
    if (!undo || !undo.canRedo()) {
        return false;
    }
    undo.redo();
    return true;
};

/*
 * 开发期热更新：这个模块和 sync / presence / surfaces 这几个都握着一次协作的状态（连接、
 * 文档、在线状态）。热替换会让它们各自重新执行一遍，旧的连接没人关、新的又连一条，同一个人在
 * 房间里出现两次，界面拿着的是一半旧一半新的对象 —— 看上去就是"莫名其妙断开了"。
 * 所以这些模块一改就整页刷新，不做热替换。
 */
if (import.meta.hot) {
    import.meta.hot.accept(() => location.reload());
    import.meta.hot.dispose(() => teardown());
}

export const fatalMessageKey = (code: number): string => {
    switch (code) {
    case CLOSE_UNAUTHORIZED: return 'removed';
    case CLOSE_FORBIDDEN_WRITE: return 'forbidden';
    case CLOSE_FULL: return 'full';
    case CLOSE_NEW_GENERATION: return 'replaced';
    default: return 'closed';
    }
};

/** 显式编辑（舞台上拖角色、属性栏改值、点选造型）：告诉同步引擎这次要记下位置。 */
export const noteExplicitEdit = (targetId: string | null | undefined, what: 'motion' | 'values' = 'motion'): void => {
    if (sync && targetId) {
        sync.noteEdit(targetId, what);
    }
};
