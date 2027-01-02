import {engine, targetById} from './engine';
import {BLANK_COSTUME} from './builtin';
import {toast} from '@/ui/toast';
import {t as i18nT} from '@/i18n';
import {rememberAsset, rememberSprite} from '@/trash/bin';
import {isImageFile, parseCostumeFiles, uploadSprite} from './upload';
import {withCostumeKeys} from './tree';
import {displayName} from './displayName';
import {allowTakeOut} from '@/client/sourcePolicy';
import {flushEditors} from '@/paint2/ui/editorSync';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * Making, copying, renaming and removing sprites.
 *
 * Thin wrappers, but they are the place the editor states what it means by
 * "a new sprite": the VM takes a whole sprite description, not a request.
 */

/**
 * A name no existing sprite has, `角色1`, `角色2`, and so on.
 *
 * 只看活动场景：新角色总是建在活动场景里，VM 的重名检查（`installTargets`）
 * 也只对着 `runtime.targets`。
 */
export const freeSpriteName = (stem: string): string => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const taken = new Set(engine.vm.runtime.targets.map((t: any) => t.getName()));
    for (let n = 1; ; n++) {
        const name = `${stem}${n}`;
        if (!taken.has(name)) {
            return name;
        }
    }
};

const freeName = freeSpriteName;

/**
 * 新角色的第一张造型长什么样：sb3 里 costume 的那几个键。
 *
 * 资源库「拖到舞台 / 角色列表空白处新建角色」把库条目填进来，多一个 `libraryId`
 * 让 VM 一装载就把它认成那个条目的引用，而不是按 md5 再找一遍。
 */
export interface SpriteCostumeSpec {
    name: string;
    dataFormat: string;
    assetId: string;
    md5ext: string;
    rotationCenterX?: number;
    rotationCenterY?: number;
    bitmapResolution?: number;
    libraryId?: string;
}

/**
 * The shape of a sprite with nothing in it but a costume, as an object.
 *
 * `blankSprite` 是它的 JSON 串；要换造型（资源库新建角色）的调用方拿这个改完
 * 再自己 `JSON.stringify`，省得 parse 一遍。
 */
export const spriteTemplate = (
    name: string, costume: SpriteCostumeSpec = BLANK_COSTUME
): Record<string, unknown> => ({
    name,
    isStage: false,
    x: 0,
    y: 0,
    size: 100,
    direction: 90,
    visible: true,
    draggable: false,
    rotationStyle: 'all around',
    currentCostume: 0,
    /*
     * 造型的名字按**新建时**的语言定下来，之后就是作品里的数据了。
     *
     * 那张表在模块顶层（vm/builtin），写 t() 也只会在 import 那一刻求值一次；
     * 在这里翻才跟得上当前语言。翻完就存进作品，换语言不会去改已有作品里的名字 ——
     * 那是用户的数据，不该被编辑器动。
     */
    costumes: [costume === BLANK_COSTUME ? {...costume, name: i18nT(costume.name)} : costume],
    sounds: [],
    blocks: {},
    variables: {},
    lists: {},
    broadcasts: {},
    comments: {},
    volume: 100,
    layerOrder: 1,
    // 新建的角色名字就是纯名字：带上格式版本号，VM 就不会把名字里的斜杠当旧作品的文件夹前缀去拆
    gandi: {treeVersion: 2}
});

/** The shape of a sprite with nothing in it but a costume, ready for `vm.addSprite`. */
export const blankSprite = (name: string, costume?: SpriteCostumeSpec): string =>
    JSON.stringify(spriteTemplate(name, costume));

/**
 * 新建一个只有一张空白造型的角色，和原版「画」出来的新角色一样。
 *
 * 以前模板默认给的是猫，于是「画一个新角色」「空白角色」建出来都是一只猫。
 */
export const addSprite = async (): Promise<string | null> => {
    // 新建的角色自带「造型」「声音」两个空文件夹（defaultFolders），导入的角色文件不带
    await engine.vm.addSprite(blankSprite(freeName(i18nT('角色'))), false, {defaultFolders: true});
    const target = engine.vm.editingTarget;
    ownFirstCostume(target);
    return target && !target.isStage ? (target.id as string) : null;
};

/**
 * 让新角色的第一张造型在资源库里自成一条。
 *
 * 空白造型的字节和舞台的空背景、别的空白角色是同一份，资源库按 md5 会把它们认成一条共用
 * 的条目 —— 在画板里一动笔就要问「还有 N 处在用」。刚建出来的这张跟谁都没关系，给它
 * 独立一条（就是右键「改为独立副本」那一步）。
 */
const ownFirstCostume = (target: Any): void => {
    const costume = target?.getCostumes?.()[0];
    if (!target || target.isStage || typeof costume?.id !== 'string') {
        return;
    }
    try {
        engine.vm.library?.forkUse?.(target.id, 'costume', costume.id);
    } catch {
        // 没有资源库（打包模式）或者角色已经没了：共用也不妨碍用，不必打扰。
    }
};

/**
 * 用一张图片新建角色，原版「上传角色」选图片时的做法。
 *
 * 图片按上传造型的同一套规则读成造型（位图 2 倍、旋转中心在图中间、太大的问是否压缩），
 * 角色和造型都取文件名；重名由 VM 装载时按原版规则加序号（`猫` → `猫2`）。
 *
 * 单角色装载按 md5 去 storage 要字节，新读进来的这张 storage 里还没有，先放进内置缓存，
 * 和资源库「用一张图新建角色」（library/createSpriteFrom）是同一个办法。
 */
export const addSpriteFromImage = async (file: File): Promise<void> => {
    // GIF 动图是一张会动的造型（原字节），别的图片是静态造型，见 vm/upload 的 parseCostumeFiles
    const [costume] = await parseCostumeFiles(file);
    const asset: Any = costume.asset;
    engine.storage.builtinHelper._store(asset.assetType, costume.dataFormat, asset.data, costume.assetId);
    const spec: SpriteCostumeSpec = {
        name: costume.name,
        dataFormat: costume.dataFormat,
        assetId: costume.assetId,
        md5ext: costume.md5
    };
    if (typeof costume.bitmapResolution === 'number') {
        spec.bitmapResolution = costume.bitmapResolution;
    }
    if (typeof costume.rotationCenterX === 'number' && typeof costume.rotationCenterY === 'number') {
        spec.rotationCenterX = costume.rotationCenterX;
        spec.rotationCenterY = costume.rotationCenterY;
    }
    await engine.vm.addSprite(blankSprite(costume.name || i18nT('角色'), spec), false, {defaultFolders: true});
};

/** 「上传角色」收的一个文件：图片新建角色，其余当 .sprite3 / .sprite2。 */
export const addSpriteFromFile = (file: File): Promise<void> =>
    (isImageFile(file) ? addSpriteFromImage(file) : uploadSprite(file));

/** How a module sprite is told apart from an ordinary one. */
export const MODULE_PREFIX = '#modules/';

export const isModuleName = (name: string): boolean => name.startsWith(MODULE_PREFIX);

/** A module's name without the prefix that marks it as one. */
export const moduleName = (name: string): string =>
    (isModuleName(name) ? name.slice(MODULE_PREFIX.length) : name);

/**
 * Add a module: a sprite that is only there to hold code.
 *
 * It has no place on the stage -- the VM reports its size, position and
 * visibility as nothing at all -- and it is the only kind of sprite that may
 * define global blocks, which is what modules are for: a named bundle of
 * blocks every sprite can call.
 *
 * The VM decides whether a target is a module from the name it is *created*
 * with, so this cannot be done by renaming afterwards.
 */
export const addModule = async (name: string): Promise<void> => {
    const wanted = name.trim();
    if (!wanted) {
        throw new Error(i18nT('模块名称不能为空'));
    }
    const taken = new Set(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        engine.vm.runtime.targets.map((t: any) => t.getName())
    );
    if (taken.has(MODULE_PREFIX + wanted)) {
        throw new Error(i18nT('已存在名为「{wanted}」的模块', {wanted}));
    }
    await engine.vm.addSprite(blankSprite(MODULE_PREFIX + wanted));
    ownFirstCostume(engine.vm.editingTarget);
};

export const duplicateSprite = (targetId: string): Promise<void> => {
    // 地图角色的瓦片图刚画过、还没存回造型：先存，副本才拿得到最新的图
    if (targetById(targetId)?.sprite?.tilemap) flushEditors();
    return engine.vm.duplicateSprite(targetId);
};

/**
 * Move a sprite to another place in the list.
 *
 * The VM counts the stage among its targets and the list does not, so the
 * indices are worked out from the targets themselves rather than from where
 * the rows happen to be.
 *
 * 下标数的是**角色面板里那一份**（编辑场景那一批）。不能数 `runtime.targets`：那是
 * 「在场上的」，编辑场景休眠时它一个都不在里面，后台跑着别的场景时里面还混着别人的角色。
 */
export const reorderSprite = (targetId: string, beforeTargetId: string | null): void => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const runtime = engine.vm.runtime as any;
    const originals: {id: string}[] = runtime.scenes?.editingPanelTargets?.() ??
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        runtime.targets.filter((t: any) => t.isOriginal);
    const from = originals.findIndex((t: {id: string}) => t.id === targetId);
    if (from < 0) {
        return;
    }
    let to = beforeTargetId ?
        originals.findIndex((t: {id: string}) => t.id === beforeTargetId) :
        originals.length - 1;
    if (to < 0) {
        return;
    }
    // Taking it out first shifts everything after it up by one.
    if (from < to) {
        to -= 1;
    }
    if (from === to) {
        return;
    }
    engine.vm.reorderTarget(from, to);
    engine.vm.emitTargetsUpdate?.();
};

/**
 * 删一个角色，删之前先收进回收站。
 *
 * 收是异步的（要 `exportSprite` 打一个 .sprite3 的包，里面有脚本、造型、声音、
 * 变量），所以删排在它后面一拍。这一拍里角色还在列表上，看不出来。
 *
 * 收不下来也照删（`finally`）：用户按的是删除，回收站坏了不该把删除也卡住。
 */
export const deleteSprite = (targetId: string, guard?: () => void): void => {
    guard?.();
    void rememberSprite(targetId).catch(() => undefined).then(() => {
        guard?.();
        engine.vm.deleteSprite(targetId);
    }).catch(error => console.warn('[sprites] Delete cancelled or failed', error));
};

/**
 * 输入框里放的是显示名，原样确认不是改名：导入的老名字（`A//1`、`敌人/史莱姆`）一个字节都不改。
 * 撤销还原成运行名时和显示名不同，照常改。
 */
const sameAsShown = (current: unknown, next: string, isSprite = false): boolean =>
    typeof current === 'string' && current !== next && displayName(current, isSprite) === next;

export const renameSprite = (targetId: string, name: string): void => {
    if (sameAsShown(targetById(targetId)?.getName?.(), name, true)) {
        return;
    }
    engine.vm.renameSprite(targetId, name);
};

/**
 * 一个角色「在哪些场景里出现」。
 *
 * `'*'` 是每个场景都在，一串场景 id 是只在这几个场景里，`null` 是单场景角色 ——
 * 只待在它此刻所在的那个场景里，也就是今天的默认行为。
 */
export type SceneScope = '*' | string[] | null;

/** 把 VM 给的东西收成上面那三种之一：Set 也认，别的一律当单场景。 */
export const asSceneScope = (raw: unknown): SceneScope => {
    if (raw === '*') {
        return '*';
    }
    if (Array.isArray(raw)) {
        return raw.map(String);
    }
    if (raw instanceof Set) {
        return [...raw].map(String);
    }
    return null;
};

/**
 * 这个角色的场景名单。
 *
 * 引擎还没有这套接口时一律当单场景 —— 界面退回今天的样子，而不是崩掉。
 */
export const getSpriteScenes = (targetId: string): SceneScope => {
    try {
        return asSceneScope(engine.vm.getSpriteScenes?.(targetId));
    } catch {
        return null;
    }
};

/**
 * 改这个角色出现的场景，成了返回 true。
 *
 * VM 用返回 false 说「没改成」（舞台、名单里全是不存在的场景），抛错才带话；
 * 两种都在这里变成一句 toast，调用方只看 boolean。
 */
export const setSpriteScenes = (targetId: string, spec: SceneScope): boolean => {
    if (typeof engine.vm.setSpriteScenes !== 'function') {
        toast.error('这个版本的引擎还不支持跨场景角色');
        return false;
    }
    try {
        if (engine.vm.setSpriteScenes(targetId, spec) === false) {
            toast.error('改不了这个角色出现的场景');
            return false;
        }
        return true;
    } catch (err) {
        toast.error((err as Error)?.message || i18nT('无法修改此角色所在的场景'));
        return false;
    }
};

/** 跨场景角色一览。列表里那些不在当前场景、因此 targetsUpdate 报不出来的角色只有这里有。 */
export interface SharedSprite {
    id: string;
    name: string;
    sceneSet: SceneScope;
    /** 此刻在不在当前场景（不在的话它不在 runtime.targets 里，缩略图要从休眠 target 上取）。 */
    inCurrentScene: boolean;
}

/**
 * 所有有场景名单的角色，含此刻不在场上的那些。
 *
 * 角色列表顶上那一组必须用它：名单不含当前场景的角色不在 `runtime.targets` 里，
 * targetsUpdate 一个字都不会提它们，而用户正是要在那里把它们改回来。
 */
export const getSharedSprites = (): SharedSprite[] => {
    try {
        const raw = engine.vm.getSharedSprites?.() ?? [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (raw as any[]).map(one => ({
            id: String(one.id),
            name: String(one.name ?? ''),
            sceneSet: asSceneScope(one.sceneSet),
            inCurrentScene: one.inCurrentScene !== false
        }));
    } catch {
        return [];
    }
};

/**
 * 休眠角色（不在当前场景的跨场景角色）的当前造型图。
 *
 * 它不在 `runtime.targets` 里，只能从场景记录里捞 —— 这是 GUI 里找休眠角色的老办法。
 */
export const dormantCostumeUrl = (targetId: string): string | null => {
    try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const target = (engine.vm.runtime as any)?.scenes?.getTargetInAnyScene?.(targetId);
        const costume = target?.getCostumes?.()[target.currentCostume ?? 0];
        return costume?.asset?.encodeDataURI?.() ?? costume?.url ?? null;
    } catch {
        return null;
    }
};

/*
 * 造型和声音删之前也收进回收站。
 *
 * 这里不用等：`rememberAsset` 是异步函数，但它读字节那几行在第一个 await 之前，
 * 也就是同步跑完的 —— 调用它就已经把这一项抓在手里了，后面写进 IndexedDB 慢慢来
 * 不影响。所以这两个函数仍然是同步的，调用方一行都不用改。
 */
export const deleteCostume = (targetId: string, index: number): void => {
    void rememberAsset(targetId, 'costume', index);
    withTarget(targetId, () => engine.vm.deleteCostume(index));
};

export const deleteSound = (targetId: string, index: number): void => {
    void rememberAsset(targetId, 'sound', index);
    withTarget(targetId, () => engine.vm.deleteSound(index));
};

export const renameCostume = (targetId: string, index: number, name: string): void => {
    if (sameAsShown(targetById(targetId)?.getCostumes?.()[index]?.name, name)) {
        return;
    }
    // 引擎存档里逐造型的数据按全名当键，名字改了键跟着改（vm/tree）
    withCostumeKeys(targetId, () => withTarget(targetId, () => engine.vm.renameCostume(index, name)));
};

export const renameSound = (targetId: string, index: number, name: string): void => {
    if (sameAsShown(targetById(targetId)?.getSounds?.()[index]?.name, name)) {
        return;
    }
    withTarget(targetId, () => engine.vm.renameSound(index, name));
};

/**
 * The VM's costume and sound calls work on whichever sprite is being edited,
 * with no way to name another one.  With several sprites' panels open at once
 * that is the wrong sprite as often as not, so the editing target is moved for
 * the length of the call and put back.
 */
const withTarget = (targetId: string, fn: () => void): void => {
    const previous = engine.vm.editingTarget?.id;
    if (previous === targetId) {
        fn();
        return;
    }
    engine.vm.setEditingTarget(targetId);
    try {
        fn();
    } finally {
        if (previous) {
            engine.vm.setEditingTarget(previous);
        }
    }
};

/**
 * Save a sprite as a .sprite3 file.
 *
 * The VM packs it; naming it and handing it to the browser is the editor's
 * part, the same as saving a project.
 */
export const exportSprite = async (targetId: string): Promise<void> => {
    if (!allowTakeOut()) {
        return;
    }
    const target = engine.vm.runtime.getTargetById(targetId);
    const blob: Blob = await engine.vm.exportSprite(targetId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${moduleName(target?.getName?.() ?? i18nT('角色'))}.sprite3`;
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
        link.remove();
        URL.revokeObjectURL(url);
    }, 10000);
};
