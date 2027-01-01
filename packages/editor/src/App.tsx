import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore}
    from 'react';
import {DockProvider} from '@/dock/DockContext';
import PictureInPictureBridge from '@/stage/PictureInPictureBridge';
import DockRoot from '@/dock/DockRoot';
import LayoutBar from '@/dock/LayoutBar';
import {panelsIn} from '@/dock/model';
// The layouts the editor ships with; paste an exported one in there.
import {DEFAULT_LAYOUT, PRESETS, firstRunPreset} from '@/dock/presets';
import {loadLayouts, saveAll} from '@/dock/layouts';
import {applyToolboxState} from '@/dock/toolboxState';
import {hasStoredLayout} from '@/dock/persist';
import StagePanel from '@/panels/StagePanel';
import SpritesPanel from '@/panels/sprites2';
import WorkspaceHost from '@/panels/WorkspaceHost';
import ToolboxPanel from '@/panels/ToolboxPanel';
import PaintPanel from '@/paint/PaintPanel';
/*
 * 声音面板走 sound2（波形 / 频谱 / 编谱 / 音色四形态）。
 *
 * 旧的 `@/sound/SoundEditor` 暂时留在盘上，等 sound2 在浏览器里跑顺了再删 ——
 * 到目前为止它的全部验收都是无头的，没有人听过声音。
 */
import SoundEditor from '@/sound2/ui/SoundEditor';
import VideoEditor from '@/files/VideoEditor';
// 作品级资源库：全部造型 / 声音 / 文件一张表，见 library/。
import LibraryPanel from '@/library/LibraryPanel';
import ExtensionLibrary from '@/extensions/ExtensionLibrary';
import PluginBar from '@/ui/PluginBar';
import {LuSearch, LuSettings} from 'react-icons/lu';
import BrandLogo, {BrandVersion} from '@/ui/BrandLogo';
import FileEditor from '@/files/FileEditor';
import FileIcon from '@/files/FileIcon';
import FileWindows from '@/files/FileWindows';
import {filePanelId} from '@/files/filePanelId';
import {getFileById, placeLabel, useGandiFiles} from '@/files/gandiFiles';
import {noteFileFocus, useFollowView} from '@/files/followView';
import {useAudioSource, useImageSource} from '@/files/mediaOpen';
import LeaderboardPanel from '@/apps/LeaderboardPanel';
import DataPanel from '@/apps/DataPanel';
import BackpackPanel from '@/apps/BackpackPanel';
import HostPanel from '@/apps/HostPanel';
import ServicesPanel from '@/apps/ServicesPanel';
import TerminalPanel, {preloadTerminal} from '@/apps/TerminalPanel';
import DebugPanel from '@/debug/DebugPanel';
import {installBreakpointMarks} from '@/debug/breakpointMarks';
import LintPanel from '@/lint/LintPanel';
import DataInspectorPanel from '@/datapanel/DataPanel';
import InputPanel from '@/input/InputPanel';
import HistoryPanel from '@/history/HistoryPanel';
import PreviewBar from '@/history/PreviewBar';
import ParticleEditor from '@/particles/ParticleEditor';
import {findAsset, useCurrentParticleAsset, useParticles} from '@/particles/store';
import ThemePanel from '@/themes/ThemePanel';
import ThemeMenu from '@/ui/ThemeMenu';
import FileMenu from '@/ui/FileMenu';
import TrashDialog from '@/trash/TrashDialog';
import {noteSaved, saveRestorePoint, setProjectNameSource, startAutoRestorePoints} from '@/restore/store';
import {TitleResizeHandle, useTitleWidth} from '@/ui/TitleResize';
import {previewing, setPreviewDirtyHooks} from '@/history/preview';
import {ensureProjectKey} from '@/history/local';
import {openHistory} from '@/history/open';
import LoadFailed, {type LoadFailure} from '@/history/LoadFailed';
import CollabButton from '@/collab/ui/CollabButton';
import LocalMcpStatus from '@/agent/LocalMcpStatus';
import {resumeLocalMcp} from '@/agent/localMcp';
import {isSourceReadOnly} from '@/client/sourcePolicy';
import {recoverAgentSession} from '@/agent/sessionContinuity';
import FollowOverlay from '@/collab/ui/FollowOverlay';
import CommentsButton from '@/collab/comments/CommentsButton';
import {CommentsLayer} from '@/collab/comments/Comments';
import CollabIcons from '@/collab/comments/CollabIcons';
import {getCollabState, joinRoom, leaveRoom, onCollabState} from '@/collab/session';
import {adoptSession, signOut} from '@/collab/client/api';
import SettingsDialog from '@/ui/SettingsDialog';
import {DesktopUpdatePrompt} from '@/ui/DesktopUpdateDialog';
import VariableDialog from '@/blocks/VariableDialog';
import Toasts from '@/ui/Toasts';
import {toast} from '@/ui/toast';
import {ask} from '@/ui/ask';
import {showUnappliedSaveNotice} from '@/codemode/saveNotice';
import Loader from '@/ui/Loader';
import './ui/file-menu.css';
import {buildPanels, panelId, PanelRenderers, SINGLETON_KINDS} from '@/panels/registry';
import RigEditor from '@/engine/RigEditor';
import TilemapPanel from '@/tilemap/TilemapPanel';
import {focusedTarget, onPaletteFocusChanged} from '@/blocks/paletteFocus';
import {baseName, getFile, listFiles, onCodeFilesChanged, rootFileId} from '@/files/codeFiles';
import {currentFileOf, onCurrentFileChanged} from '@/files/currentFile';
import QuickOpen from '@/files/QuickOpen';
import FileSearchHost from '@/files/FileSearchHost';
import SearchPalette, {openSearch} from '@/search/SearchPalette';
import ReplacePanel from '@/search/replace/ReplacePanel';
import QuickAdd from '@/quickadd/QuickAdd';
import LayoutShortcuts from '@/dock/LayoutShortcuts';
import {setTearOffAppReady} from '@/dock/tearOff';
import {installKeymap, isMac} from '@/ui/keymap';
import {isModuleName, moduleName} from '@/vm/sprites';
import {useSettings} from '@/settings';
import {engine} from '@/vm/engine';
import {loadBlockly, loadBlocklyBeforeExtensions} from '@/blocks/loadBlockly';
import {clientBridge} from '@/client/mode';
import {extensionServiceURLs} from '@/config/site';
import {isSaveShortcut, saveHostDocument} from '@/client/save';
import {onClientProjectImport} from '@/client/projectImport';
import {createHostLoadStore} from '@/client/hostLoad';
import {onClientTabLeave} from '@/client/tabs';
import {createDirtyTracker} from '@/client/dirty';
import {installBrowserLeaveGuard} from '@/client/browserLeave';
import {flushEditors, hasPendingEdits} from '@/paint2/ui/editorSync';
import {connectHostCloud} from '@/client/cloud';
import {useTargets} from '@/vm/useTargets';
import {useScenes} from '@/scenes/useScenes';
import {confirmSaveLosesScenes} from '@/scenes/scenes';
import ScenesPanel from '@/scenes/ScenesPanel';
import SceneSwitcher from '@/scenes/SceneSwitcher';
import SaveStatus from '@/ui/SaveStatus';
import ProjectStats from '@/ui/ProjectStats';
import {AppBar, BarRight, useWindowPin} from '@/ui/AppBar';
import {onOpenSettings, type SettingsSection} from '@/ui/openSettings';
import './theme.css';
// 输入系统：作品装好后告诉 VM 玩家键位存在本机哪个 key
import '@/input/autosave';
import {t as i18nT, tm} from '@/i18n';
import Tour from '@/tour/Tour';
import {isAutomaticTour, markTourSeen, onOpenTour, shouldShowTour} from '@/tour/open';
import AnnouncementDialog from '@/announcements/AnnouncementDialog';
import {
    type Announcement,
    announcements,
    loadAnnouncements,
    markAnnouncementsSeen,
    onOpenAnnouncements,
    unseenAnnouncements
} from '@/announcements/store';


/**
 * A counter, bumped whenever any sprite's files change.
 *
 * The record itself lives on the VM's targets, which React cannot watch, so
 * what it subscribes to is the fact that something changed.
 */
let filesTick = 0;
onCodeFilesChanged(() => {
    filesTick += 1;
});

let filesTick2 = 0;
onCurrentFileChanged(() => {
    filesTick2 += 1;
});

/**
 * 开机装空作品的那一次。换语言重挂 App 时等的还是它，不能再装一次（见 App 里那个
 * effect）；开发时 StrictMode 把挂载副作用跑两遍，也靠它只装一次。
 */
let boot: Promise<void> | null = null;
/*
 * 开发时热更新会把这个模块重新执行一遍，模块里的 boot 变回 null，App 重挂时就又装一次空作品，
 * 正在做的作品（包括 CLI 刚写进去的）整个被冲掉。boot 记在 import.meta.hot.data 里，热更新前后是同一个。
 */
if (import.meta.hot) {
    boot = (import.meta.hot.data.boot as Promise<void> | undefined) ?? null;
    import.meta.hot.dispose(data => { data.boot = boot; });
}
/** 跟 boot 一样整页只有一份：换语言重挂不能把「有没有存过」清零。 */
const safeHomeUrl = (raw: string | undefined): string | null => {
    if (!raw) return null;
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    try {
        const parsed = new URL(raw);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    } catch {
        return null;
    }
};

const dirty = createDirtyTracker();

/** 正在预览旧版本：不保存（编辑器里装的不是当前作品），说一声 */
const blockedByPreview = (): boolean => {
    if (!previewing()) return false;
    toast.warn(i18nT('正在预览旧版本，无法保存。请先「回到当前」或「还原到此版本」'));
    return true;
};
/** 开机装的空作品就是基线；只记一次，重挂时不再清。 */
let bootBaseline = !!boot;
/** 刷新前 CLI 在改的作品只试着装回来一次（换语言会重挂 App，热更新会重跑本模块） */
let recoveryTried = !!boot;
/**
 * 宿主要交作品过来时，加载界面从第一帧就在（见 client/hostLoad）。跟 boot 一样整页只有一份：
 * 换语言重挂 App 不能把「作品还在下载」重置成空闲，也不能把已经显示的失败原因丢掉。
 */
const hostLoad = createHostLoadStore(i18nT);

/**
 * 这一页里作品叫什么。
 *
 * 跟着页面活，不从 localStorage 读回来：刷新时 boot 装的是空作品，内容不从本地恢复，
 * 名字却留着上一份的，就成了一份空作品顶着别人的名字。换语言重挂 App 时作品还是那一
 * 份，所以放在模块里，重挂接着用。
 */
let pageTitle: string | null = null;

// 编辑器才有积木库：扩展脚本等它到齐再跑，见 loadBlocklyBeforeExtensions。放在模块里，任何作品、
// 预装扩展、宿主导入之前就装好，换语言重挂 App 也不会套第二层。
loadBlocklyBeforeExtensions(engine.vm);

const App: React.FC = () => {
    /*
     * 首次打开，或者存档是改格式之前的：面板树会落到默认布局，可积木栏模式记在
     * settings 里，两边可能对不上 —— 设置里是「内置」、树里却有独立积木栏那一栏。
     * 预设是一个整体（面板树 + 积木栏状态），这里把另一半也套上。
     *
     * 必须在任何组件挂载之前**同步**做：放到挂载后的 effect 里，插件栏会先按旧
     * 模式把积木栏面板关掉、再按新模式打开，面板就跑到最右边去了。放在第一个
     * useState 的初始化里 —— 只跑一次，而且这时候还没有谁订阅 settings。
     */
    // 第一次打开时按窗口选一套（窄横屏 / 竖屏另有预设），见 presets 的 firstRunPreset。
    const [firstLayout] = useState(() => {
        const first = firstRunPreset();
        if (!hasStoredLayout()) {
            applyToolboxState(first.toolbox);
            if (first !== PRESETS[0]) {
                saveAll(loadLayouts().layouts, first.id);
            }
        }
        return first.layout;
    });
    /** 回收站那扇窗开着没有。放在这里是因为入口在顶栏的「文件」菜单里。 */
    const [trashOpen, setTrashOpen] = useState(false);
    // 第一次进来时的新手引导；设置里能再看一遍。
    const [tourOpen, setTourOpen] = useState(shouldShowTour);
    const [automaticTour, setAutomaticTour] = useState(isAutomaticTour);
    useEffect(() => onOpenTour(() => { setAutomaticTour(false); setTourOpen(true); }), []);
    const [layoutIds, setLayoutIds] = useState<string[]>(() => panelsIn(DEFAULT_LAYOUT));
    const {targets, editingTargetId} = useTargets();
    /*
     * 面板只认得「有哪些角色、各叫什么」。
     *
     * `targets` 里还带着造型缩略图、显隐这些东西，而它们在作品跑起来的时候一秒
     * 要变几十次（子弹一闪一闪的就是在改显隐）。下面那堆 memo 要是直接挂在
     * `targets` 上，每变一次就要重建四百个面板定义、把挂着的面板全重画一遍 ——
     * 而重建出来的东西和上一份一模一样，因为标题里只有名字。
     *
     * 所以这里把「面板真正关心的那部分」压成一个字符串当依赖：名字和名单不动，
     * 面板就一个都不用重算。角色列表自己该怎么刷还怎么刷，那是它的事。
     *
     * id 前面带长度，是因为名字里什么都可能有：不带长度的话 `ab` + `c` 和
     * `a` + `bc` 会压成同一个 key，改名就刷不出来了。
     */
    const targetsKey = useMemo(
        () => targets.map(t => `${t.id.length}:${t.id}${t.name}`).join(),
        [targets]
    );
    /*
     * 上面那个 key 说「变没变」，这个 ref 说「现在是什么」。
     *
     * 回调里不能直接闭包 `targets`，否则它每帧都是新数组、依赖数组又白写了。
     */
    const targetsRef = useRef(targets);
    targetsRef.current = targets;
    // 各场景的角色名单：休眠场景的角色不在 targets 里，可它们的面板还在布局里。
    const {scenes} = useScenes();
    // 粒子编辑器页签的标题带上正在编辑的资源名：「粒子 · 篝火」
    const particleName = findAsset(useParticles(), useCurrentParticleAsset())?.name ?? null;
    const {locale, desktopSeparateTitleBar} = useSettings();
    const separateTitleBar = desktopSeparateTitleBar && Boolean(clientBridge()?.windowControls);
    const windowPin = useWindowPin(separateTitleBar);
    // Which sprite the shared palette is serving, so its tab can say so.
    const paletteFocusId = useSyncExternalStore(onPaletteFocusChanged, focusedTarget);
    // The panels a sprite offers depend on its files, so a file made, renamed
    // or removed has to reach the panel list.
    const filesVersion = useSyncExternalStore(onCodeFilesChanged, () => filesTick);
    // And which file each sprite is open at, which the following tab names.
    const currentFileVersion = useSyncExternalStore(onCurrentFileChanged, () => filesTick2);
    // 钉住的文件窗口按文件定义（文件增删改名都要重算标题）；跟随窗口看着哪个文件决定它的标题。
    const gandiFiles = useGandiFiles();
    const followView = useFollowView();
    const [libraryOpen, setLibraryOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    /** 从别处（比如舞台上那枚帧率角标）打开设置，并落到指定那一节。 */
    const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>(undefined);
    useEffect(() => onOpenSettings(section => {
        setSettingsSection(section);
        setSettingsOpen(true);
    }), []);
    // What the loader is showing, or null when nothing is being opened.
    const [loading, setLoading] = useState<{
        title: string;
        progress: {loaded: number; total: number} | null;
    } | null>(null);
    // 作品打不开：盖一页出路（history/LoadFailed）
    const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);
    // 宿主要交作品过来：第一帧就盖加载界面，直到作品装好或宿主说失败。
    const hostPhase = useSyncExternalStore(hostLoad.subscribe, hostLoad.get);
    useEffect(() => hostLoad.attach(), []);
    useEffect(() => {
        setTearOffAppReady(!loading && hostPhase.phase === 'idle');
    }, [loading, hostPhase.phase]);
    // 断点标记常驻，不依赖调试面板开着。
    useEffect(() => installBreakpointMarks(), []);
    const [title, setTitle] = useState(() => clientBridge()?.initialTitle || pageTitle || i18nT('未命名作品'));
    const [titleWidth, setTitleWidth] = useTitleWidth();
    const openFile = useRef<HTMLInputElement>(null);
    /*
     * 进入协作：作品整份换成协作里的那一份，换好、核对过之后才把编辑器交出来。这之前盖着加载动画，
     * 换到一半的编辑器不能让人动（动了就是改一份马上要被换掉的作品）。
     */
    const joining = useSyncExternalStore(onCollabState, () => getCollabState().joining);
    const uploading = useSyncExternalStore(onCollabState, () => getCollabState().uploading);
    const loadingAssets = useSyncExternalStore(onCollabState, () => getCollabState().loadingAssets);
    /*
     * 公告：取到之后，等新手引导关了、作品也载入完了才弹，不和它们抢同一块屏幕。
     * 一次打开只自动弹一回。自动弹时左边照样列出全部，选中最新一条没看过的。
     */
    const [notice, setNotice] = useState<{items: Announcement[]; initial?: string} | null>(null);
    const [noticeReady, setNoticeReady] = useState(false);
    const noticeAsked = useRef(false);
    useEffect(() => {
        void loadAnnouncements().then(() => setNoticeReady(true));
        return onOpenAnnouncements(() => {
            const all = announcements();
            if (all.length) setNotice({items: all});
        });
    }, []);
    useEffect(() => {
        if (!noticeReady || noticeAsked.current || tourOpen || loading || joining || hostPhase.phase !== 'idle') {
            return;
        }
        noticeAsked.current = true;
        const fresh = unseenAnnouncements();
        if (fresh.length) setNotice({items: announcements(), initial: fresh[0].id});
    }, [noticeReady, tourOpen, loading, joining, hostPhase]);
    const JOIN_TITLE: Record<string, string> = {upload: tm('正在开启协作'), connect: tm('正在连接协作'), load: tm('正在加载协作里的作品'), check: tm('正在检查作品')};

    useEffect(() => {
        pageTitle = title;
        // 只写不读：导出素材包（library/exportAssets）拿它起文件名。
        window.localStorage.setItem('gandi.projectTitle', title);
        // 宿主拿它当作品名（存档、发布、页面标题）。打开作品时也算一次改名。
        try {
            void Promise.resolve(clientBridge()?.onTitleChanged?.(title)).catch(() => undefined);
        } catch { /* 宿主的回调出错不影响改名 */ }
    }, [title]);

    // 标签页标题跟着作品名；嵌入宿主时页面标题是宿主的，不去动它。
    useEffect(() => {
        if (clientBridge()) return;
        document.title = `${title} - Gandi 3.0`;
        return () => { document.title = 'Gandi 3.0'; };
    }, [title]);

    // 还原点：记下作品名（列表里给人看），开定时（有改动才存）
    const titleRef = useRef(title);
    titleRef.current = title;
    useEffect(() => {
        setProjectNameSource(() => titleRef.current);
        startAutoRestorePoints();
        setPreviewDirtyHooks({isDirty: () => dirty.isDirty(), reset: () => dirty.reset()});
    }, []);

    // 上次配过本机 MCP 就悄悄连回去（MCP 还没开就在后台等着），见 agent/localMcp
    useEffect(() => resumeLocalMcp(), []);

    // 全局快捷键的总监听，键位表和命令在 ui/keymap。
    useEffect(() => installKeymap(), []);

    // 空闲时把终端那几百 KB 先下下来缓存住，慢网络下真打开时就不用等。
    // 等积木库到齐之后再下：挂载后第一个空闲时刻就在积木库下载期间，抢的是积木栏出来之前的那段带宽（#617）。
    useEffect(() => {
        const w = window as unknown as {requestIdleCallback?: (cb: () => void) => void};
        const run = (): void => preloadTerminal();
        const idle = (): void => {
            if (w.requestIdleCallback) {
                w.requestIdleCallback(run);
            } else {
                window.setTimeout(run, 4000);
            }
        };
        loadBlockly().then(idle, idle);
    }, []);

    // The extensions speak the editor's language, or English if that language
    // is one nobody has translated them into; see engine.setLocale.
    useEffect(() => {
        engine.setLocale(locale).catch(() => undefined);
    }, [locale]);

    // Opening a big project is slow -- a thousand costumes take a while to
    // read -- and silence reads as a failure.  The VM counts the assets as
    // they arrive; this is what the loader counts to.
    useEffect(() => engine.onAssetProgress((loaded, total) => {
        if (total > 0) {
            setLoading(current => (current
                ? {...current, progress: {loaded, total}}
                : current));
        }
    }), []);

    /*
     * Extensions a project asked for and did not get.
     *
     * The project opens regardless -- see virtual-machine's installTargets --
     * but the blocks belonging to a missing extension will not run, and saying
     * nothing would leave the user with a project that is quietly incomplete.
     * Once per load, naming a few: a project whose extension host is
     * unreachable loses all forty at once.
     */
    useEffect(() => {
        const onFailed = (failed: {id: string}[]): void => {
            if (!failed?.length) {
                return;
            }
            const names = failed.map(e => e.id);
            const shown = names.slice(0, 3).join('、');
            toast.warn(
                `有 ${names.length} 个扩展没能加载：${shown}${
                    names.length > 3 ? i18nT(' 等') : ''}。用到它们的积木不会运行。${
                    // 没配置官方扩展服务时 VM 不会去拉，也就不会有下面那条「为什么」：在这里说
                    extensionServiceURLs().length === 0 ? i18nT('这个部署没有配置官方扩展服务。') : ''}`
            );
        };
        /*
         * Gandi 扩展服务（官方扩展的目录）拉不到。作品照开，用到官方扩展的积木会在上面
         * 那条里被报成缺失；这条说的是为什么缺 —— 探一下返回的是什么，是网页就直说
         * 「被拦截」，用户才知道该去关加速模式、停扩展，而不是清缓存。
         */
        const onServicesFailed = (): void => {
            void import('@/extensions/services').then(({describeServiceFailure}) =>
                describeServiceFailure().then(reason =>
                    toast.warn(`Gandi 扩展服务${reason}，作品里的官方扩展会缺失。`)));
        };
        engine.vm.runtime.on('EXTENSIONS_FAILED_TO_LOAD', onFailed);
        engine.vm.runtime.on('GANDI_EXTENSION_SERVICES_FAILED', onServicesFailed);
        return () => {
            engine.vm.runtime.off('EXTENSIONS_FAILED_TO_LOAD', onFailed);
            engine.vm.runtime.off('GANDI_EXTENSION_SERVICES_FAILED', onServicesFailed);
        };
    }, []);

    const load = async (file: File, fromHost = false): Promise<void> => {
        // 打开别的作品会把这一份整个换掉：有没存的改动就先存成一个版本（存不上也照样打开）
        if (dirty.isDirty() && !previewing() && engine.vm.runtime.getTargetForStage()) {
            await saveRestorePoint('risky', i18nT('打开「{name}」之前', {name: file.name.replace(/\.sb3$/i, '')}))
                .catch(error => console.warn('[history] 打开前的版本没存上', error));
        }
        setLoading({title: i18nT('正在打开作品'), progress: null});
        return engine.openFile(file)
            .then(() => {
                // 装载本身会发 PROJECT_CHANGED，装完的这一份才是未改动的基线。
                dirty.reset();
                setTitle(file.name.replace(/\.sb3$/i, ''));
                if (!fromHost) hostLoad.done();
            })
            .catch((err: Error) => {
                const message = String(err?.message ?? err);
                // 打不开就给一页出路（下载原文件、从版本历史打开），不是一行红字。修得好的坏数据 VM 已经修了，
                // 走到这里的是真修不了的。原来的作品还在（校验阶段就失败，VM 没清）才能「返回编辑器」。
                const hosted = hostLoad.get().phase !== 'idle';
                let intact = false;
                try {
                    intact = !hosted && !!engine.vm.runtime.getTargetForStage();
                } catch {
                    intact = false;
                }
                setLoadFailure({file, name: file.name.replace(/\.sb3$/i, ''), message, dismissable: intact});
                // 宿主交来的作品装不进来：编辑器保持盖住，不露出一个空编辑器。
                hostLoad.fail(i18nT('作品载入失败：{message}', {message}));
                // 状态提示不能吞掉失败：宿主靠这个 Promise 确认文档是否真正装载。
                throw err;
            })
            // Whether it worked or not, the editor comes back.
            .finally(() => setLoading(null));
    };

    useEffect(() => {
        const bump = (): void => dirty.bump();
        engine.vm.runtime.on('PROJECT_CHANGED', bump);
        return () => { engine.vm.runtime.off('PROJECT_CHANGED', bump); };
    }, []);
    useEffect(() => {
        // 客户端由 installLeaveGuard 处理，避免宿主确认后又弹一次浏览器提示。
        if (clientBridge()?.installLeaveGuard) return;
        return installBrowserLeaveGuard(dirty, flushEditors, window, hasPendingEdits);
    }, []);
    // 宿主提供云变量时才接：作品里有云变量、宿主同意，VM 才有云端。
    useEffect(() => connectHostCloud(engine.vm), []);
    // 宿主要拍快照时（比如把本地作品转成在线作品）：与保存同一条路，拍完把这一刻记成已保存不由这里做。
    useEffect(() => clientBridge()?.provideSnapshot?.(async () => {
        await boot;
        if (!engine.vm.runtime.getTargetForStage()) throw new Error(i18nT('引擎尚未就绪'));
        const blob = await engine.snapshotProject();
        let cover: string | null = null;
        try { cover = engine.captureCover(); } catch { cover = null; }
        return {title: titleRef.current, bytes: await blob.arrayBuffer(), cover};
    }), []);
    // 宿主连上之后：扩展先前读到的是「没有宿主」时的用户和作品，要重新读一次；之后账号、作品变了也一样。
    useEffect(() => {
        engine.refreshHostContext();
        return clientBridge()?.onExtensionContextChanged?.(() => engine.refreshHostContext());
    }, []);
    const runHostSaveRef = useRef<() => Promise<void>>(() => Promise.resolve());
    useEffect(() => onClientTabLeave({
        isDirty: () => {
            const pending = hasPendingEdits();
            flushEditors();
            return pending || dirty.isDirty() || hasPendingEdits();
        },
        save: () => runHostSaveRef.current()
    }), []);

    const loadRef = useRef(load);
    loadRef.current = load;
    useEffect(() => clientBridge()?.collaboration?.onAccountChanged?.(() => {
        if (getCollabState().room) leaveRoom();
        signOut();
    }), []);
    useEffect(() => {
        let active = true;
        const open = async (file?: File): Promise<void> => {
            // 马上就要被导入的作品盖掉，不必先预装扩展
            boot ??= engine.loadEmpty({preinstall: false});
            return boot.then(async () => {
                if (!active) throw new Error(i18nT('编辑器已关闭'));
                if (file) await loadRef.current(file, true);
                const bound = await clientBridge()?.collaboration?.resolveRoom?.(false);
                if (!active) throw new Error(i18nT('编辑器已关闭'));
                if (bound) {
                    adoptSession(bound.session);
                    await joinRoom(bound.roomId, bound.expectedGeneration);
                } else if (!file) throw new Error(i18nT('连接已断开'));
                hostLoad.done();
            });
        };
        const unsubscribe = onClientProjectImport(open);
        const offRoom = clientBridge()?.collaboration?.onRoomReceived?.(() => open());
        return () => { active = false; unsubscribe(); offRoom?.(); };
    }, []);

    /*
     * 页面打开时装一个空作品 —— 整个页面只装这一次。
     *
     * 换语言会让整棵树按新 key 重挂（见 i18n/react 的 I18nBoundary），App 的挂载副作用
     * 会再跑一遍。这里要是再装一次空作品，正在做的作品就被整个冲掉了 —— 用户报过「切
     * 语言会清空作品」，就是这一下。
     */
    useEffect(() => {
        let cancelled = false;
        boot ??= engine.loadEmpty();
        boot
            .then(() => {
                if (!bootBaseline) { bootBaseline = true; dirty.reset(); }
                // 这个标签页刷新前 CLI 在改的作品：装回来（只在页面第一次装空作品之后）
                if (!recoveryTried) {
                    recoveryTried = true;
                    void recoverAgentSession({titleSource: () => titleRef.current}).then(found => {
                        if (found?.title && !cancelled) setTitle(found.title);
                    });
                }
            })
            .catch((err: Error) => { if (!cancelled) toast.error(i18nT('引擎启动失败：{message}', {message: err.message})); });
        return () => {
            cancelled = true;
        };
    }, []);

    const saving = useRef(false);
    const saveToComputer = useCallback((): void => {
        // 下载保留现有的场景兼容性确认；宿主保存不走下载流程。
        if (blockedByPreview()) return;
        if (!confirmSaveLosesScenes()) return;
        let version = dirty.mark();
        // 大作品打包要好几秒，下载框出来之前什么动静都没有，看着像点了没反应。
        // 先让提示画出来再开始：打包里有一段是同步的，紧接着开始的话提示要等打包完才出现。
        const pending = toast.loading(i18nT('正在保存到电脑…'));
        void new Promise<void>(resolve => requestAnimationFrame(() => window.setTimeout(resolve, 0)))
            .then(() => {
                ensureProjectKey();
                return engine.saveToFile(titleRef.current, () => { version = dirty.mark(); });
            })
            .then(() => {
                toast.dismiss(pending);
                // 只清除这份快照包含的修改，异步打包期间的新修改仍未保存。
                // 宿主里的下载只是备份，不能冒充已经写回宿主文档。
                if (!clientBridge()?.saveDocument) dirty.saved(version);
                showUnappliedSaveNotice();
                noteSaved();
            })
            .catch((err: Error) => { toast.error(i18nT('保存失败：{message}', {message: err.message}), {id: pending}); });
    }, []);
    const loadingRef = useRef(loading);
    loadingRef.current = loading;
    const joiningRef = useRef(joining);
    joiningRef.current = joining;
    const hostSave = useRef<Promise<void> | null>(null);
    // 宿主可以不要协作（比如嵌进社区的第一版），那样顶栏就不露协作的入口。
    const collabOffered = clientBridge()?.offerCollaboration !== false;
    const hostCanPublish = Boolean(clientBridge()?.openPublishDialog);
    // 菜单、快捷键和宿主的离开询问共用这一份：正在存时再要求保存就等同一次的结果。
    const runHostSave = useCallback((auto = false): Promise<void> => {
        if (hostSave.current) return hostSave.current;
        if (loadingRef.current || joiningRef.current) return Promise.reject(new Error(i18nT('作品尚未就绪')));
        // 预览旧版本时编辑器里的不是当前作品，存进去就把当前作品盖掉了
        if (previewing()) {
            if (!auto) blockedByPreview();
            return Promise.reject(Object.assign(new Error(i18nT('正在预览旧版本')), {handled: true}));
        }
        saving.current = true;
        dirty.beginSave();
        let version = 0;
        const run = saveHostDocument({title: titleRef.current, snapshot: async () => {
            await boot;
            if (!engine.vm.runtime.getTargetForStage()) throw new Error(i18nT('引擎尚未就绪'));
            ensureProjectKey();
            return engine.snapshotProject(() => { version = dirty.mark(); });
        }, cover: () => engine.captureCover(), auto})
            .then(() => {
                dirty.saved(version);
                showUnappliedSaveNotice();
                noteSaved();
            })
            .catch((err: unknown) => {
                // 自动保存失败不打扰：顶栏的图标还是「未保存」，下一轮再试。宿主说过了的也不再说。
                if (!auto && !(err as {handled?: boolean} | null)?.handled) {
                    toast.error(i18nT('保存失败：{message}',
                        {message: err instanceof Error ? err.message : String(err)}));
                }
                throw err;
            })
            .finally(() => { saving.current = false; hostSave.current = null; dirty.endSave(); });
        hostSave.current = run;
        return run;
    }, []);
    runHostSaveRef.current = runHostSave;
    const saveKey = isMac() ? '⌘S' : 'Ctrl+S';
    const publish = (): void => {
        void import('@/client/publish').then(({openHostPublishOrExport}) =>
            openHostPublishOrExport({title: titleRef.current, snapshot: () => engine.snapshotProject(),
                cover: () => engine.captureCover()}))
            .catch((error: Error) => toast.error(error.message));
    };
    const openPackager = (): void => {
        const exportHost = clientBridge()?.exportProject;
        if (!exportHost) return;
        void import('@/ui/openExportDialog').then(({openExportDialog}) =>
            openExportDialog(exportHost, {
                title: titleRef.current,
                snapshot: () => engine.snapshotProject(),
                cover: () => engine.captureCover()
            }))
            .catch((error: Error) => toast.error(error.message));
    };
    // 宿主要定时自动保存时：有改动、没在存、作品就绪才存；失败了等下一轮。
    useEffect(() => {
        const host = clientBridge();
        const seconds = Number(host?.autoSaveInterval) || 0;
        if (!host?.saveDocument || seconds <= 0) return undefined;
        const timer = window.setInterval(() => {
            if (!dirty.isDirty() || saving.current || loadingRef.current || joiningRef.current || previewing()) return;
            runHostSave(true).catch(() => undefined);
        }, Math.max(5, seconds) * 1000);
        return () => window.clearInterval(timer);
    }, [runHostSave]);
    const saveToHost = useCallback((): void => {
        // 启动或替换文档期间不能交付半份作品，连续点击也不并发提交。
        if (saving.current || loading || joining) return;
        runHostSave().catch(() => undefined);
    }, [loading, joining, runHostSave]);
    useEffect(() => {
        const onSave = (event: KeyboardEvent): void => {
            if (!isSaveShortcut(event)) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat || loading || joining) return;
            if (clientBridge()?.saveDocument) saveToHost();
            else saveToComputer();
        };
        window.addEventListener('keydown', onSave, true);
        return () => window.removeEventListener('keydown', onSave, true);
    }, [saveToHost, saveToComputer, loading, joining]);

    // Panel titles say a module by its own name; the `#modules/` in front of it
    // is how the VM tells modules apart, not something to read.
    const targetName = useCallback(
        (id: string) => {
            // 先看舞台上的，再看各场景里休眠的：切场景之后角色的面板留在布局
            // 里，标题上还得有它的名字，否则那一格就成了「面板不存在」。
            const target = targetsRef.current.find(t => t.id === id) ??
                scenes.flatMap(s => s.targets).find(t => t.id === id);
            if (!target) {
                return null;
            }
            // The stage is called "Stage" inside the VM whatever language the
            // editor is in; on a tab it should read as the stage does
            // everywhere else in the editor.
            return target.isStage ? i18nT('舞台') : moduleName(target.name);
        },
        [targetsKey, scenes]
    );

    /**
     * 这个角色在哪个**不在编辑的**场景里；在角色列表里的、或者根本没有的，都是 null。
     *
     * 判据是「编辑场景」而不是「前台场景」：编辑场景本身可以是休眠的（积木把舞台切走了），
     * 那时它的角色照样在编辑，面板不该被换成占位；反过来，前台场景里的角色如果不是正在
     * 编辑的那一份，占位上要说得出它在哪个场景。
     */
    const dormantSceneOf = useCallback(
        (id: string) => {
            if (targetsRef.current.some(t => t.id === id)) {
                return null;
            }
            const scene = scenes.find(s => !s.isEditing && s.targets.some(t => t.id === id));
            return scene ? {id: scene.id, name: scene.name} : null;
        },
        [targetsKey, scenes]
    );

    const renderers = useMemo<PanelRenderers>(() => ({
        stage: () => <StagePanel />,
        sprites: () => <SpritesPanel />,
        scenes: () => <ScenesPanel />,
        toolbox: () => <ToolboxPanel />,
        blocks: (id, fileId, following) => <WorkspaceHost targetId={id} fileId={fileId} following={following} />,
        costumes: (id, _fileId, following) => <PaintPanel targetId={id} followMedia={following} />,
        // 装配：给物体挂碰撞体、光源、发射器。独立一页，和造型编辑器分开。
        rig: id => (id ? <RigEditor targetId={id} /> : <div className="rig rig-empty">{i18nT('选一个角色')}</div>),
        sounds: (id, _fileId, following) => <SoundEditor targetId={id} followMedia={following} />,
        video: () => <VideoEditor />,
        // 瓦片地图：选中的角色有地图就画它，没有就是新建入口。
        tilemap: id => <TilemapPanel targetId={id} />,
        library: () => <LibraryPanel />,
        particles: () => <ParticleEditor />,
        // 从 Gandi 2.0 搬过来的那几个，见 ui/NavRail。
        file: (_id, fileId) => (fileId
            ? <FileEditor fileId={fileId} onFocusEditor={() => noteFileFocus(fileId, 'pinned')} />
            : null),
        // 成就、排行榜、数据库合在一个窗口里（apps/ServicesPanel）；后两个单独的面板留着给老布局
        achievements: () => <ServicesPanel />,
        leaderboard: () => <HostPanel kind="leaderboard"><LeaderboardPanel /></HostPanel>,
        data: () => <HostPanel kind="data"><DataPanel /></HostPanel>,
        backpack: () => <BackpackPanel />,
        terminal: () => <TerminalPanel />,
        debugger: () => <DebugPanel />,
        lint: () => <LintPanel />,
        datapanel: () => <DataInspectorPanel />,
        input: () => <InputPanel />,
        history: () => <HistoryPanel />,
        theme: () => <ThemePanel />
    }), []);

    /**
     * Panels are built from the ids the layout mentions, plus one of each
     * per-target kind for every target that exists -- otherwise a panel could
     * never be opened for the first time, because nothing would define it.
     */
    // 造型/声音窗口此刻装的是哪份文件：页签得跟着写「造型 · 文件名」，见 registry。
    const imageSource = useImageSource();
    const audioSource = useAudioSource();
    const panels = useMemo(() => {
        const ids = new Set(layoutIds);
        // 每种只有一个的面板都要定义出来，否则布局里没有它的时候，Ctrl+P 也
        // 找不到它 —— 一个从没被打开过的面板会永远打不开。
        for (const kind of SINGLETON_KINDS) {
            ids.add(panelId(kind));
        }
        // 每个文件一个窗口，布局存档里的 `file#…` 才过得了 loadLayout 的 known 过滤。
        for (const f of gandiFiles) {
            ids.add(filePanelId(f.id));
        }
        for (const t of targetsRef.current) {
            ids.add(panelId('blocks', t.id));
            // One panel per file, so any of them can be opened; a sprite has a
            // handful, and defining them is what makes them openable at all.
            for (const codeFile of listFiles(t.id)) {
                ids.add(panelId('blocks', t.id, codeFile.id));
            }
            // A module has no costumes or sounds -- it is never drawn -- so it
            // is not offered panels that would have nothing in them.
            if (!isModuleName(t.name)) {
                ids.add(panelId('costumes', t.id));
                ids.add(panelId('sounds', t.id));
            }
        }
        return buildPanels(
            [...ids], targetName, renderers, editingTargetId,
            (targetId, fileId) => {
                const codeFile = getFile(targetId, fileId);
                return codeFile ? baseName(codeFile.path) : null;
            },
            targetId => {
                const fileId = currentFileOf(targetId);
                if (!fileId || fileId === rootFileId(targetId)) {
                    return null;
                }
                const codeFile = getFile(targetId, fileId);
                return codeFile ? baseName(codeFile.path) : null;
            },
            targetName(paletteFocusId ?? editingTargetId ?? ''),
            dormantSceneOf,
            (fileId, detailed) => {
                const f = getFileById(fileId);
                return f ? {
                    title: detailed ? `${f.fileName} · ${placeLabel(f)}` : f.fileName,
                    icon: <FileIcon ext={f.dataFormat} fileName={f.fileName} kind={f.kind} />
                } : null;
            },
            followView.kind === 'file' ? (getFileById(followView.fileId)?.fileName ?? null) : null,
            {
                costumes: imageSource ? (getFileById(imageSource.id)?.fileName ?? null) : null,
                sounds: audioSource ? (getFileById(audioSource.id)?.fileName ?? null) : null
            }
        ).map(def => (def.id === 'stage'
            // 舞台缩成小窗时按舞台自己的宽高比定高：16:9 的作品小窗也是 16:9。
            ? {...def, aspect: () => engine.stageWidth / Math.max(1, engine.stageHeight)}
            : def.id === 'particles' && particleName
                ? {...def, title: i18nT('粒子 · {name}', {name: particleName})}
                : def));
    }, [layoutIds, targetsKey, targetName, dormantSceneOf, renderers, editingTargetId,
        paletteFocusId, filesVersion, currentFileVersion, particleName, gandiFiles, followView,
        imageSource, audioSource]);

    const projectTitle = (
        <div
            className={`app-title${!separateTitleBar && clientBridge()?.saveDocument ? ' has-save' : ''}`}
            style={{'--title-w': `${titleWidth}px`} as React.CSSProperties}
        >
            {/* 这个作品有多大：鼠标停在作品名上展开。见 ui/ProjectStats.tsx。 */}
            <ProjectStats>
                <input
                    className="app-title-input"
                    value={title}
                    aria-label={i18nT('作品名字')}
                    onChange={e => {
                        setTitle(e.target.value);
                        dirty.bump();
                    }}
                />
            </ProjectStats>
            {!separateTitleBar && clientBridge()?.saveDocument ? <SaveStatus tracker={dirty} onSave={saveToHost} /> : null}
            <TitleResizeHandle width={titleWidth} onChange={setTitleWidth} />
        </div>
    );

    return (
        <DockProvider
            panels={panels}
            defaultLayout={firstLayout}
            onLayoutChange={setLayoutIds}
        >
            {/* 舞台进出画中画时，网页这边那块舞台怎么办；见 stage/PictureInPictureBridge。 */}
            <PictureInPictureBridge />
            {/* Ctrl+P, from anywhere in the editor. */}
            <QuickOpen />
            {/* 在文件中搜索（Ctrl+Shift+F）：对话框按需加载。 */}
            <FileSearchHost />
            {/* 文件窗口的杂活：开 / 关 / 切标签、协作位置；见 files/FileWindows。 */}
            <FileWindows />
            {/* Ctrl+F：全局搜索，主要是找积木；见 search/。 */}
            <SearchPalette />
            {/* Ctrl+H：查找替换（值替换）；见 search/replace/。 */}
            <ReplacePanel />
            {/* 工作区按中键：快捷添加积木，一句话拆成一串；见 quickadd/。 */}
            <QuickAdd />
            {/* Ctrl+← / Ctrl+→ 切布局；键位在设置里能改，见 ui/keymap。 */}
            <LayoutShortcuts />
            {/* Where everything the editor has to say appears; see ui/toast. */}
            <Toasts />
            {/* 桌面版：后台发现新版本时弹更新窗口（只有桌面宿主给了 desktopUpdate 才会出现） */}
            <DesktopUpdatePrompt />
            {tourOpen ? <Tour automatic={automaticTour} onCancel={() => setTourOpen(false)} onClose={() => { markTourSeen(); setTourOpen(false); }} /> : null}
            {notice ? (
                <AnnouncementDialog
                    items={notice.items}
                    initial={notice.initial}
                    onClose={() => {
                        markAnnouncementsSeen(notice.items.map(item => item.id));
                        setNotice(null);
                    }}
                />
            ) : null}
            <div className="app-shell">
                {separateTitleBar ? (
                    <header className="desktop-titlebar">
                        {projectTitle}
                        {clientBridge()?.saveDocument ? <SaveStatus tracker={dirty} onSave={saveToHost} showLabel /> : null}
                        {windowPin}
                    </header>
                ) : null}
                <AppBar separateTitleBar={separateTitleBar}>
                    {/* 左区：品牌 · 文件菜单 · 作品名 */}
                    <div className="app-bar-left">
                        <button
                            type="button"
                            className="app-brand"
                            title={i18nT('返回首页')}
                            aria-label={i18nT('返回首页')}
                            onClick={() => {
                                void (async () => {
                                    // 首页在哪由宿主说（goHome / homeUrl）；独立部署回到站点根
                                    const host = clientBridge();
                                    const goHome = host?.goHome;
                                    const targetUrl = safeHomeUrl(host?.homeUrl) ?? '/';
                                    // 宿主带独立首页窗口（桌面项目管理器）时直接唤起首页窗口，不销毁当前编辑页
                                    if (goHome && host?.windowControls) {
                                        goHome();
                                        return;
                                    }
                                    const ok = await ask({
                                        title: i18nT('返回首页？'),
                                        body: i18nT('未保存的更改可能会丢失。'),
                                        okLabel: i18nT('返回首页')
                                    });
                                    if (!ok) return;
                                    if (goHome) {
                                        goHome();
                                        return;
                                    }
                                    flushEditors();
                                    dirty.reset();
                                    window.location.assign(targetUrl);
                                })();
                            }}
                        >
                            <BrandLogo />
                            <BrandVersion />
                        </button>
                    <FileMenu
                        label={i18nT('文件')}
                        items={[
                            {
                                label: i18nT('新作品'),
                                onClick: () => {
                                    void (async () => {
                                        const ok = await ask({
                                            title: i18nT('新建作品'),
                                            body: i18nT('新建作品将放弃当前作品，是否继续？'),
                                            okLabel: i18nT('新建作品')
                                        });
                                        if (!ok) return;
                                        const host = clientBridge();
                                        if (host?.newProject) {
                                            host.newProject();
                                            return;
                                        }
                                        setLoading({
                                            title: i18nT('正在新建作品'),
                                            progress: null
                                        });
                                        engine.newProject()
                                            .then(() => {
                                                dirty.reset();
                                                setTitle(i18nT('未命名作品'));
                                                clientBridge()?.onDocumentReset?.();
                                            })
                                            .catch((err: Error) => { toast.error(i18nT('新建失败：{message}', {message: err.message})); })
                                            .finally(() => setLoading(null));
                                    })();
                                }
                            },
                            {
                                label: i18nT('从电脑中打开'),
                                onClick: () => {
                                    const openDoc = clientBridge()?.openDocument;
                                    if (openDoc) {
                                        void openDoc().catch((err: Error) => {
                                            toast.error(i18nT('打开失败：{message}', {message: err.message}));
                                        });
                                        return;
                                    }
                                    openFile.current?.click();
                                }
                            },
                            // 嵌在宿主里时 Ctrl+S 存到宿主，「保存到电脑」只是另存一份；网页版 Ctrl+S 就是下载。
                            ...(clientBridge()?.saveDocument ? [{
                                label: i18nT('保存'),
                                shortcut: saveKey,
                                group: true,
                                onClick: saveToHost
                            }] : []),
                            // 只开放查看源码的作品不能存到电脑（client/sourcePolicy）
                            ...(isSourceReadOnly() ? [] : [{
                                label: i18nT('保存到电脑'),
                                shortcut: clientBridge()?.saveDocument ? undefined : saveKey,
                                group: !clientBridge()?.saveDocument,
                                onClick: saveToComputer
                            }]),
                            ...(!isSourceReadOnly() && clientBridge()?.exportProject ? [{
                                label: i18nT('打包作品'),
                                onClick: openPackager
                            }] : []),
                            {
                                label: i18nT('版本历史'),
                                group: true,
                                onClick: openHistory
                            },
                            {
                                label: i18nT('回收站'),
                                onClick: () => setTrashOpen(true)
                            },
                            ...(import.meta.env.DEV ? [{
                                label: i18nT('导出积木 Schema (开发)'),
                                group: true,
                                onClick: () => {
                                    void import('@/dsl/download').then(({downloadBlockSchema}) => downloadBlockSchema())
                                        .then(count => { toast.success(i18nT('已导出 {count} 种积木的 Schema', {count})); })
                                        .catch((error: Error) => { toast.error(i18nT('Schema 导出失败：{message}',
                                            {message: error.message})); });
                                }
                            }] : [])
                        ]}
                    />
                    <input
                        ref={openFile}
                        type="file"
                        accept=".sb3"
                        hidden
                        onChange={e => {
                            const file = e.target.files?.[0];
                            // Reset, so choosing the same file again still fires.
                            e.target.value = '';
                            if (file) {
                                // 本地打开已在 load 中显示错误；仅此入口消费拒绝。
                                void load(file).catch(() => undefined);
                            }
                        }}
                    />
                        {separateTitleBar ? null : projectTitle}
                        {/* 现在在作品的哪一幕；点开能直接切。 */}
                        <SceneSwitcher />
                        {/* 作品相关的排成一条，发布收尾；整条顶栏只有它铺强调色。 */}
                        {hostCanPublish ? (
                            <button className="app-publish" type="button" onClick={publish}>
                                {/* 纸飞机，和 Gandi 2 的发布按钮同一个图形 */}
                                <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                                    <path d="M7.99 10.01 15.09 2.91M8.08 10.23l1.77 4.57c.16.4.24.6.35.66a.36.36 0 0 0 .31 0c.11-.06.19-.26.35-.66l4.45-11.42c.14-.36.21-.54.17-.66a.36.36 0 0 0-.21-.21c-.11-.04-.3.03-.66.17L3.2 7.14c-.4.16-.6.24-.66.35a.36.36 0 0 0 0 .31c.06.11.26.19.66.35l4.57 1.78c.08.03.12.05.16.07a.36.36 0 0 1 .08.08c.02.03.04.07.07.16Z"
                                        stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                                <span>{i18nT('发布')}</span>
                            </button>
                        ) : null}
                    </div>

                    {/* 中区：窗口开关。整条编辑器的窗口都从这里开合。 */}
                    {/* 开关，不是只管开：亮着就是「扩展库在屏幕上」，再点一下收起来
                        —— 跟它旁边那一排面板开关是同一个意思。 */}
                    <PluginBar
                        extensionsOpen={libraryOpen}
                        onExtensions={() => setLibraryOpen(open => !open)}
                    />

                    {/* 右区：全局动作 · 布局 · 状态 */}
                    <BarRight>
                        {separateTitleBar ? null : windowPin}
                        {/* CLI 的状态排在协作前面：它说的是「现在谁在改这个作品」，和协作那组挨着 */}
                        <LocalMcpStatus />
                                                {collabOffered ? (
                            <>
                                <CollabIcons />
                                <CollabButton />
                                <CommentsButton />
                            </>
                        ) : null}
                        <LayoutBar />
                        <ThemeMenu />
                        <button
                            type="button"
                            className="app-icon-btn"
                            title={i18nT('搜索（Ctrl+F）')}
                            aria-label={i18nT('搜索')}
                            onClick={openSearch}
                        >
                            <LuSearch />
                        </button>
                        <button
                            type="button"
                            className="app-icon-btn"
                            title={i18nT('设置')}
                            aria-label={i18nT('设置')}
                            onClick={() => {
                                setSettingsSection(undefined);
                                setSettingsOpen(true);
                            }}
                        ><LuSettings /></button>
                    </BarRight>
                </AppBar>
                <div className="app-body">
                    {/* dock-root 是 absolute inset:0 的，得有自己的定位祖先，
                        否则它会盖住旁边的导航栏。 */}
                    <div className="app-stack">
                        {/* 预览旧版本时停在布局顶上的一条，见 history/PreviewBar */}
                        <PreviewBar />
                        <div className="app-dock">
                            <DockRoot />
                        </div>
                    </div>
                    {libraryOpen ? (
                        <ExtensionLibrary onClose={() => setLibraryOpen(false)} />
                    ) : null}
                    {settingsOpen ? (
                        <SettingsDialog initialSection={settingsSection} onClose={() => setSettingsOpen(false)} />
                    ) : null}
                    {/* Naming a variable, wherever the asking came from. */}
                    <VariableDialog />
                    {trashOpen ? <TrashDialog onClose={() => setTrashOpen(false)} /> : null}
                    {/* 协作跟随中：对方的整窗指针 + 外沿跑马灯 */}
                    <FollowOverlay />
                    {/* 协作评论：画面上的图钉、讨论串浮卡、提醒 */}
                    <CommentsLayer />
                    {loadFailure || hostPhase.phase === 'failed' ? (
                        // 宿主那边就失败了（作品没下载下来）时没有文件，照样给版本历史，按作品名找
                        <LoadFailed
                            failure={loadFailure ?? {file: null, name: title,
                                message: hostPhase.phase === 'failed' ? hostPhase.message : ''}}
                            onClose={() => setLoadFailure(null)}
                            onOpened={opened => {
                                setLoadFailure(null);
                                dirty.reset();
                                if (opened) setTitle(opened);
                                hostLoad.done();
                            }}
                        />
                    ) : loading ? (
                        <Loader title={loading.title} progress={loading.progress} />
                    ) : hostPhase.phase === 'waiting' ? (
                        // 作品还没到（宿主在下载、解码）：只留标题，没有进度条。
                        <Loader title={hostPhase.title} quiet />
                    ) : joining ? (
                        <Loader
                            title={i18nT(JOIN_TITLE[joining])}
                            progress={joining === 'upload' ? uploading : joining === 'load' ? loadingAssets : null}
                            message={joining === 'upload' && uploading
                                ? i18nT('正在上传素材 {loaded}/{total}…', uploading)
                                : undefined}
                        />
                    ) : null}
                </div>
            </div>
        </DockProvider>
    );
};

export default App;
