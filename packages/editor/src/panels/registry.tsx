import React from 'react';
import type {PanelDef} from '@/dock/DockContext';
import type {PanelId} from '@/dock/model';
import {getPanel, parsePluginPanelId} from '@/plugins/registry';
import PluginPanel from '@/plugins/PluginPanel';
import DormantPanel from '@/scenes/DormantPanel';
import {getEditor} from '@/engine/registry';
import {editorTitle, parseEnginePanelId} from '@/engine/editorIds';
import EngineEditorHost from '@/engine/EditorHost';
import {t, tm} from '@/i18n';
import {fileIdOfPanel} from '@/files/filePanelId';

/** 插件面板的标题；插件已经不在了就返回 null。 */
const pluginPanelTitle = (id: string): string | null =>
    getPanel(id)?.title ?? null;

/**
 * A panel id is either a kind on its own, for the ones there is only ever one
 * of, or a kind and a target: `blocks@abc123`.
 *
 * The dock never learns what a target is.  It stores ids, and asks here what
 * to draw, which is what lets three sprites' workspaces be open at once
 * without the layout system knowing anything about sprites.
 */
export type PanelKind =
    | 'stage'
    | 'toolbox'
    | 'sprites'
    /* 作品分成的几幕，一排卡片；见 scenes/。 */
    | 'scenes'
    | 'blocks'
    | 'costumes'
    | 'sounds'
    | 'musicPlus'
    /** Standalone video editor: this release is read-only, same window will gain editing later. */
    | 'video'
    | 'rig'
    /* 瓦片地图：角色的一页，画这个角色的地图，见 tilemap/。 */
    | 'tilemap'
    /* 粒子编辑器：编辑作品里的一个粒子资源，见 particles/。 */
    | 'particles'
    /* 作品级资源库：全部造型 / 声音 / 文件一张表，见 library/。 */
    | 'library'
    /* 钉住的文件窗口 `file#<文件 id>`，见 files/followView。 */
    | 'file'
    /* 从 Gandi 2.0 搬过来的那几个应用，见 ui/NavRail。 */
    | 'achievements'
    | 'leaderboard'
    | 'data'
    | 'backpack'
    | 'terminal'
    /* 主题工作室：配色、圆角、字体、背景图，见 themes/。 */
    | 'theme'
    | 'debugger'
    /* 作品静态检查：未定义变量、缺扩展、没人接的广播……见 lint/。 */
    | 'lint'
    /* 运行时数据：变量、列表、云变量、传感值，能查能改，见 datapanel/。 */
    | 'datapanel'
    /* 输入：动作、按键组、绑定，见 input/。 */
    | 'input'
    /* 版本历史：本机、云端、发布过的版本，见 history/。 */
    | 'history'
;

/** Kinds there is exactly one of, however many targets exist. */
export const SINGLETON_KINDS: PanelKind[] = [
    /*
     * 「场景」还在这张表里 —— 它是个认得的面板，能渲染、能记位置。
     *
     * 变的是**它默认不在任何地方**：不在默认布局里（`dock/presets.ts`），也不
     * 在插件条里（`ui/PluginBar.tsx`）。唯一的入口是顶栏胶囊里的「管理场景…」，
     * 点了以悬浮窗的形式弹出来（`dock.float`）。
     *
     * 这样管理场景是低频动作，占不起一个和工作区平级的常驻格子；而悬浮窗又比
     * 模态框合适 —— 能拖能改大小、不挡住底下的编辑区、关掉之后位置还记着。
     */
    'stage', 'toolbox', 'sprites', 'scenes',
    /*
     * 「资源」只有一个：它是整个作品的素材表，不按角色分。默认进编辑器那一组
     * （积木 / 造型 / 声音）的末尾标签 —— 角色组只有 285px 宽，三栏摆不下。
     * 不 keepMounted：千个瓦片常驻比重挂更贵，状态都在 library/session.ts 里。
     */
    'library', 'video',
    /*
     * 粒子编辑器只有一个：它编辑「当前资源」（particles/store.ts），换资源不换页签。
     * 标题带上资源名，见 App.tsx。
     */
    'particles',
    'achievements', 'leaderboard', 'data', 'backpack', 'terminal',
    'theme', 'debugger', 'lint', 'history',
    /*
     * 「数据」只有一个：它看的是整个作品（编辑场景）的变量，不按角色分。默认和工作区、资源
     * 一组当页签 —— 两栏（变量表 / 详情）要五六百像素，角色那一组放不下。
     */
    'datapanel',
    /* 「输入」只有一个：动作和按键组是整个作品的。和数据面板一样，默认和工作区那一组当页签。 */
    'input'
];

/** Kinds that exist once per target, and can be opened several at a time. */
export const PER_TARGET_KINDS: PanelKind[] = ['blocks', 'costumes', 'sounds', 'rig', 'tilemap'];

/** 一个文件开一个：`file#<文件 id>`，文件 id 全作品唯一，所以不带 `@角色`。 */
export const PER_FILE_KINDS: PanelKind[] = ['file', 'musicPlus'];

export interface PanelRef {
    kind: PanelKind;
    targetId: string | null;
    /** Which of the sprite's code files, for a workspace pinned to one. */
    fileId: string | null;
}

/**
 * `blocks`, `blocks@sprite`, or `blocks#file@sprite`.
 *
 * The file id comes first because a target id is **whatever the VM generated**
 * -- ids like `jqoPV#R=e@8Qb4yHADi2` are ordinary -- so nothing after the
 * first `@` can be read as structure.  Everything before it is this editor's
 * own: a kind, or a kind and a file id, neither of which ever contains `@` or
 * `#`.
 */
export const panelId = (
    kind: PanelKind, targetId?: string | null, fileId?: string | null
): PanelId => {
    if (!targetId) {
        return kind;
    }
    return fileId ? `${kind}#${fileId}@${targetId}` : `${kind}@${targetId}`;
};

export const parsePanelId = (id: PanelId): PanelRef | null => {
    /*
     * 文件窗口先认：文件 id 也是 VM 生成的，里面照样会有 `@`、`#`，不能走下面按第一个 `@`
     * 拆的那套 —— 拆了就把文件 id 从中间切断，面板成了「不存在」。
     */
    const pinnedFile = fileIdOfPanel(id);
    if (pinnedFile) {
        return {kind: 'file', targetId: null, fileId: pinnedFile};
    }
    /*
     * The first `@` splits it, and only the first.
     *
     * Looking for the `#` first is what this used to do, and a sprite whose id
     * happens to contain one -- perfectly ordinary; the VM picks from a wide
     * alphabet -- cut the id in the middle of the sprite's name.  The panel
     * then had a kind of `costumes@jqoPV`, which is no kind at all, and
     * double-clicking that sprite's costume opened a window saying the panel
     * did not exist.
     */
    const at = id.indexOf('@');
    const head = at === -1 ? id : id.slice(0, at);
    const hash = head.indexOf('#');
    const kind = (hash === -1 ? head : head.slice(0, hash)) as PanelKind;
    if (!SINGLETON_KINDS.includes(kind) && !PER_TARGET_KINDS.includes(kind) && !PER_FILE_KINDS.includes(kind)) {
        return null;
    }
    return {
        kind,
        targetId: at === -1 ? null : id.slice(at + 1),
        fileId: hash === -1 ? null : head.slice(hash + 1)
    };
};

/**
 * 这几块再窄就不能用了，单位是 100% 界面的像素。分隔线拖不过缩放后的下限（见 DockView）。
 *
 * 积木栏的下限就是它折叠后的宽度（分类条 68 + 边 12）：比面板宽的积木悬停时整块露出来
 * （panels.css 里展开态的那几条），所以不用为了放下最宽的积木把它钉在 300 —— 那样一来
 * 折叠缩不下去，二来某一格被 min-width 卡住时浏览器会把差额分给别的格子，拖这里的
 * 分隔线，角色栏跟着动。
 *
 * 只写真的会被挤坏的那几块。没写的照旧没有下限，别把布局钉死。
 */
const MIN_WIDTH: Partial<Record<string, number>> = {
    toolbox: 80,
    sprites: 180
};

/**
 * 在前台时要的地方（见 PanelDef 的 `room`）。
 *
 * 作品服务三页（成就、排行榜、数据库）里是宿主站点自己画的页面，按常规网页的宽度排版：放进
 * 经典布局 285px 的角色栏，标题和按钮挤成一字一行（#449）。切到它们时这一格匀到 480 × 360，
 * 切走就还回去；整窗本身不够时由面板里的滚动条兜底。
 */
const ROOM: Partial<Record<string, {width?: number; height?: number}>> = {
    achievements: {width: 480, height: 360},
    leaderboard: {width: 480, height: 360},
    data: {width: 480, height: 360}
};

export const KIND_TITLES: Record<PanelKind, string> = {
    stage: tm('舞台'),
    toolbox: tm('积木栏'),
    sprites: tm('角色'),
    scenes: tm('场景'),
    blocks: tm('工作区'),
    costumes: tm('造型'),
    sounds: tm('声音'),
    musicPlus: tm('音乐编辑器Plus'),
    video: tm('视频预览'),
    rig: tm('装配'),
    tilemap: tm('地图'),
    particles: tm('粒子'),
    library: tm('资源'),
    file: tm('文件'),
    achievements: tm('作品服务'),
    leaderboard: tm('排行榜'),
    data: tm('数据管理'),
    backpack: tm('云背包'),
    terminal: tm('Gandi 终端'),
    debugger: tm('调试'),
    lint: tm('问题'),
    datapanel: tm('数据'),
    input: tm('输入'),
    history: tm('版本历史'),
    theme: tm('主题工作室')
};

/** What each kind renders, given the target -- and the file, for workspaces. */
export type PanelRenderers = {
    /** `following`：这是不是跟随窗口（面板 id 没带角色的那个工作区）。 */
    [K in PanelKind]: (targetId: string | null, fileId: string | null, following: boolean) => React.ReactNode;
};

/**
 * Turn the ids a layout mentions into panel definitions.
 *
 * Called with whatever ids the layout currently holds, plus the targets that
 * exist, so a panel for a deleted sprite simply stops being offered and the
 * dock's own pruning takes it out of the layout.
 *
 * A per-target id with no target -- plain `blocks` rather than `blocks@abc` --
 * is the following panel: it shows whichever sprite is selected, which is how
 * Scratch behaves and what the default layout opens with.  Pinning a panel to
 * one sprite is what the `@target` form is for, and both can be open together.
 */
export const buildPanels = (
    ids: PanelId[],
    targetName: (id: string) => string | null,
    renderers: PanelRenderers,
    followTargetId: string | null = null,
    /** What a sprite's code file is called, for the tab. */
    fileName: (targetId: string, fileId: string) => string | null = () => null,
    /**
     * What the workspace that follows the selection is currently showing:
     * null when it is showing the sprite's own scripts, which need no saying.
     */
    followingFileName: (targetId: string) => string | null = () => null,
    /**
     * The sprite the shared palette is currently serving.  One palette between
     * many workspaces only works if it says whose blocks it is showing.
     */
    paletteTargetName: string | null = null,
    /**
     * 这个角色在哪个休眠场景里，不在的话 null。
     *
     * 切场景时角色的面板留在布局里不关，可角色已经不在舞台上了 —— 面板里画的
     * 换成一句「它在场景 X 里」和一个回去的按钮，标题带上场景名。
     */
    dormantSceneOf: (targetId: string) => {id: string; name: string} | null = () => null,
    /**
     * 钉住的文件窗口：文件不存在（删了）就是 null，面板跟着消失；`detailed` 是同名文件
     * 同时开着时要带上位置区分。
     */
    fileTitle: (fileId: string, detailed: boolean) => {title: string; icon: React.ReactNode} | null = () => null,
    /** 跟随窗口此刻看着的文件名（预览）；在看积木就是 null。 */
    followingFileView: string | null = null,
    /**
     * 造型 / 声音窗口此刻编辑的是哪份文件（文件源），没有就是 null。
     *
     * 窗口是同一个，页签得说出里面装的是谁：角色素材写「造型（角色名）」，文件写
     * 「造型 · 文件名」，不然标签栏上两个造型分不清哪个是未保存的那张图。
     */
    mediaFileView: {costumes: string | null; sounds: string | null} = {costumes: null, sounds: null}
): PanelDef[] => {
    const defs: PanelDef[] = [];
    const seen = new Set<PanelId>();

    for (const id of ids) {
        if (seen.has(id)) {
            continue;
        }
        /*
         * 插件注册的面板走另一条路。
         *
         * 它们的 id 是 `plugin:<插件>/<面板>`，parsePanelId 认不出来会直接跳过 ——
         * 那样插件面板永远画不出来。这里先接住：标题从插件注册表里取，内容交给
         * PluginPanel。插件卸载之后 id 还留在布局里也不要紧，PluginPanel 自己会
         * 说「这个插件不在了」。
         */
        const asPlugin = parsePluginPanelId(id);
        if (asPlugin) {
            seen.add(id);
            defs.push({
                id,
                title: pluginPanelTitle(id) ?? t('插件面板'),
                render: () => <PluginPanel panelId={id} />
            });
            continue;
        }
        // 扩展注册的编辑器：engine:<编辑器>@<对象>。扩展卸了，面板跟着不出
        const asEngine = parseEnginePanelId(id);
        if (asEngine) {
            const def = getEditor(asEngine.editorId);
            if (!def) {
                continue;
            }
            const perSprite = def.scope === 'sprite';
            const following = asEngine.subjectId === null && perSprite;
            const shownId = following ? followTargetId : asEngine.subjectId;
            const name = shownId && perSprite ? targetName(shownId) : null;
            if (asEngine.subjectId && perSprite && name === null) {
                continue;
            }
            seen.add(id);
            const base = editorTitle(def, {subjectId: shownId, name});
            defs.push({
                id,
                title: following ? (name ? `${base}（${name}）` : base) : (name ? `${name} · ${base}` : base),
                render: () => <EngineEditorHost editorId={asEngine.editorId} subjectId={shownId} />,
                permanent: false
            });
            continue;
        }
        const ref = parsePanelId(id);
        if (!ref) {
            continue;
        }
        // 钉住的文件窗口：文件没了就不出，和角色被删同一套（布局下次载入时剪掉）。
        if (ref.kind === 'file') {
            const info = ref.fileId ? fileTitle(ref.fileId, false) : null;
            if (!ref.fileId || !info) {
                continue;
            }
            seen.add(id);
            const fileId = ref.fileId;
            defs.push({
                id,
                title: info.title,
                icon: info.icon,
                // 编辑器的状态（model、撤销栈、滚动）在会话池里，重挂很便宜，不必常驻。
                render: () => renderers.file(null, fileId, false),
                keepMounted: false,
                permanent: false
            });
            continue;
        }
        // A per-target panel whose target is gone is not offered at all; the
        // layout drops it on the next load for the same reason it drops a
        // panel an extension stopped contributing.
        const name = ref.targetId ? targetName(ref.targetId) : null;
        if (ref.targetId && name === null) {
            continue;
        }
        // A workspace pinned to one of a sprite's files says which file it is;
        // the sprite's name is on it too, because several sprites' files are
        // open at once and `combat` alone would not say whose.
        const file = ref.fileId && ref.targetId ?
            fileName(ref.targetId, ref.fileId) : null;
        // 休眠场景里的角色：面板还在，内容换成占位。不 keepMounted，工作区才会
        // 被卸下去停进池子里，切回来再取。
        const dormant = ref.targetId ? dormantSceneOf(ref.targetId) : null;
        if (dormant) {
            seen.add(id);
            const shownName = name ?? '';
            defs.push({
                id,
                // 文件名也得留着：一个角色钉着两个文件的工作区，休眠时标题不能一模一样
                title: file
                    ? t('{name} · {file}（{scene}）', {name: shownName, file, scene: dormant.name})
                    : t('{name} · {kind}（{scene}）', {
                        name: shownName, kind: t(KIND_TITLES[ref.kind]), scene: dormant.name
                    }),
                render: () => <DormantPanel scene={dormant} targetName={shownName} fileName={file} />,
                keepMounted: false,
                permanent: false
            });
            continue;
        }
        const following = ref.targetId === null && PER_TARGET_KINDS.includes(ref.kind);
        const shownTargetId = following ? followTargetId : ref.targetId;
        const shownName = shownTargetId ? targetName(shownTargetId) : null;
        seen.add(id);
        // 跟随窗口正在预览一个文件：标题就是文件名，斜体，下一次单击会换掉它。
        const previewing = ref.kind === 'blocks' && following ? followingFileView : null;
        // 造型 / 声音窗口开着文件源：里面装的是文件，不是角色素材，见 mediaFileView。
        const mediaFile = following ? (ref.kind === 'costumes' ? mediaFileView.costumes
            : ref.kind === 'sounds' ? mediaFileView.sounds : null) : null;
        defs.push({
            id,
            italic: previewing !== null,
            // A pinned panel says whose it is; a following one says it follows,
            // so two workspace tabs side by side are told apart at a glance.
            title: previewing !== null
                ? t('{kind} · {file}', {kind: t(KIND_TITLES.blocks), file: previewing})
                : mediaFile !== null
                ? t('{kind} · {file}', {kind: t(KIND_TITLES[ref.kind]), file: mediaFile})
                : file
                ? `${name} · ${file}`
                : ref.targetId
                ? t('{name} · {kind}', {name, kind: t(KIND_TITLES[ref.kind])})
                : (following && shownName
                    ? t('{kind}（{name}）', {
                        kind: t(KIND_TITLES[ref.kind]),
                        name: `${shownName}${
                            (ref.kind === 'blocks' && shownTargetId &&
                                followingFileName(shownTargetId)) ?
                                ` · ${followingFileName(shownTargetId)}` : ''}`
                    })
                    : (ref.kind === 'toolbox' && paletteTargetName
                        ? t('{kind}（{name}）', {kind: t(KIND_TITLES.toolbox), name: paletteTargetName})
                        : t(KIND_TITLES[ref.kind]))),
            render: () => renderers[ref.kind](shownTargetId, ref.fileId, following),
            minWidth: MIN_WIDTH[ref.kind],
            room: ROOM[ref.kind],
            keepMounted: ref.kind === 'stage' || ref.kind === 'blocks' || ref.kind === 'toolbox',
            /*
             * 全部标签都可关闭，鼠标放上去都有关闭按钮。
             *
             * 舞台 / 角色 / 积木栏 / 代码选择区这些关掉了也能从顶上的插件条再打开
             * （那排开关就是干这个的），所以不用把它们钉死成不可关闭。
             */
            permanent: false
        });
    }
    /*
     * 同名文件同时开着：标题里带上位置（角色 / 文件夹），不然两个 `data.json` 分不清。
     * 先按名字数一遍，重名的再按带位置的标题重算。
     */
    const fileDefs = defs.filter(d => d.id.startsWith('file#'));
    const byTitle = new Map<string, number>();
    fileDefs.forEach(d => byTitle.set(d.title, (byTitle.get(d.title) ?? 0) + 1));
    for (const d of fileDefs) {
        if ((byTitle.get(d.title) ?? 0) > 1) {
            const detailed = fileTitle(d.id.slice('file#'.length), true);
            if (detailed) {
                d.title = detailed.title;
            }
        }
    }
    return defs;
};
