import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {
    LuBox, LuBrush, LuChevronDown, LuCrop, LuClipboardPaste, LuCopy, LuCopyPlus, LuCornerLeftUp, LuCrosshair,
    LuDownload, LuFlipHorizontal2, LuFlipVertical2, LuFolder, LuFolderInput, LuFolderPlus,
    LuImages, LuLayers, LuLayoutGrid, LuMove, LuPackage, LuPalette, LuPencil, LuPlay,
    LuScaling, LuScissors, LuSettings2, LuShuffle, LuSplit, LuSquare, LuTrash2, LuUngroup, LuUpload, LuX
} from 'react-icons/lu';
import {LuGrid3X3, LuPenTool} from 'react-icons/lu';
import {engine, targetById} from '@/vm/engine';
import {exportAsset, exportAssets} from '@/files/exportAsset';
import {canPasteInto, copyTo, pasteInto} from '@/files/clipboard';
import {CostumeItem} from '@/vm/useAssets';
import {NumberField} from '@/paint2/ui/bits';
import ContextMenu, {type ContextMenuItem, type ContextMenuState} from '@/ui/ContextMenu';
import NameDialog from '@/ui/NameDialog';
import LibraryPicker from '@/libraries/LibraryPicker';
import LibraryPick from '@/library/PickDialog';
import FileIcon from '@/files/FileIcon';
import {
    addBackdropFromLibrary, addCostumeFromLibrary, addRandomBackdrop, addRandomCostume,
    BACKDROPS, COSTUMES, LibraryItem
} from '@/libraries';
import {uploadCostume} from '@/vm/upload';
import {
    addAssetInto, copyAssetTo, deleteAsset, deleteAssetFolder,
    duplicateAsset,
    listAssetFolders, listAssets, moveAsset,
    onAssetFoldersChanged, renameAsset, reorderAsset
} from '@/files/assets';
import {
    baseName as folderBase, createFolder, isInside, joinPath, moveFolder, parentOf as folderParent,
    removeFolder, renameFolder as renameFolderTo, SEP
} from '@/vm/tree';
import {toast} from '@/ui/toast';
import {getLibrarySnapshot, useUsesOf} from '@/library/useLibrary';
import {forkUsage, useInTarget} from '@/library/library';
import {
    hasAssetType, hasLibraryType, libEntryIdsOf, readAssetDrop, readLibraryDrop, startAssetDrag,
    type AssetDragPayload
} from '@/library/dnd';
import {readSVG} from '@/paint2/io/svgIn';
import {addComponent, addImageComponent} from '@/paint2/ui/components';
import {insertTween, isTweenFolder} from './tweenFrames';
import {setTweenPrefs, useTweenPrefs} from './tweenPrefs';
import {onSidePanelsChanged, setSidePanel, sidePanels} from './panelPrefs';
import TweenSettings from './TweenSettings';
import {canRecord, exportAnimation, exportGif, exportSheet} from './exportAnim';
import {bitmapOf} from '@/bitmap/io/convert';
import {drawingCostumes, isDrawingFile, saveAnimation, saveDoc, type SaveAs} from '@/bitmap/io/drawing';
import {DRAWING_ACCEPT} from '@/bitmap/io/formats';
import {openCostume} from '@/bitmap/io/costume';
import {isBitmapCostume} from '@/bitmap/io/costume';
import {isSolidCostume} from '@/solid/io/costume';
import {MODEL_ACCEPT, importModel, isModelFile} from '@/solid/io/importer';
import {BatchEdit, coloursOf, editCostumes} from './batchCostumes';
import {costumeChange} from './costumeHistory';
import {canSplitCostume, splitGifCostume} from './splitGif';
import BatchNumbers from './BatchNumbers';
import RotationCenterDialog, {type RotationCenterRequest} from './RotationCenterDialog';
import ReplaceColour from '@/paint2/ui/ReplaceColour';
import {copiedShapes, flushEditors, onCopiedShapes} from '@/paint2/ui/editorSync';
import {writeSVG} from '@/paint2/io/svgOut';
import {emptyDoc} from '@/paint2/model/doc';
import {topColours} from '@/paint2/model/replaceColour';
import {t} from '@/i18n';
import {folderLabel} from '@/i18n/folderLabel';
import {FrameTimelineShell, FrameThumbnail} from './FrameTimeline';
import {costumeKey, displayName} from '@/vm/displayName';
import {
    AnimDoc, Clip, Frame, LoopMode, NS as ANIMATION, docFor, objectIdOfCostume, removeClip, renameClip, saveCostumesAsClip, updateClip, writeClips
} from '@/animation/model';
import {reconcile} from '@/animation/importers';
import {LOOPS, LOOP_NAME} from '@/animation/shared';
import {onChange as onObjectChange} from '@/engine/objects';
import {canEdit} from '@/collab/session';
import {ownsPaintKey} from '@/paint2/ui/keyboard';
import {comboFor, comboOf, readable} from '@/ui/keymap';
import OnionSettings from './OnionSettings';
import {addToBackpack, cloudBackpack} from '@/apps/backpack/service';
import {costumeUpload} from '@/apps/backpack/payloads';
import {onUiScale, uiScale} from '@/ui/uiScale';

/**
 * 造型条 —— 画板底下那条，既是动画的帧，也是一个文件浏览器。
 *
 * 帧就是造型（见集成说明：paint2 的 Doc 是单造型的，多帧状态放在 VM 的造型列表
 * 里，这样才能被舞台、积木、保存看见）。这条造型条做两件事：
 *
 * 1. **动画**：横排帧格、播放预览、洋葱皮、补间、导出。这几件都作用于**当前
 *    看得见的那一列** —— 当前文件夹里的那几张，或者「平铺」打开时整个角色的。
 * 2. **文件浏览器**：面包屑 + 文件夹卡片 + 造型格，走 files/assets 那一套 ——
 *    文件夹就是名字里的一个 `//`，跟着作品存进 sb3。**别**在这里另发明一套
 *    分组，声音那边（sound2/ui/SoundList）是同一份数据的另一张脸。
 *
 * 补间生成的文件夹（`跑⟩补`，见 tweenFrames）**不**当文件夹显示：它是「这几张
 * 是一次补间的产物」这个记号，不是收纳的地方。里面的帧仍旧摊在起始帧那一层，
 * 层级由格子上那几道框表达（见 groups）。
 *
 * 播放不弹预览层：把那一帧交给画布就地画出来，复用当前的缩放和平移。编辑器手里
 * 打开的仍旧是用户选中的那张造型 —— 播放是预览，不是编辑。
 */

interface Props {
    targetId: string;
    costumes: CostumeItem[];
    selected: number;
    onSelect: (index: number) => void;
    /**
     * 播放走到哪一帧了；null 是没在播。
     *
     * 和 onSelect 分开：播放期间编辑器不该换造型，只是在画布上盖一张这一帧的图。
     */
    onPreview: (index: number | null) => void;
    /** 帧的先后变了：洋葱皮按它找前后帧。 */
    onOrder: (order: {list: readonly number[]; wrap: boolean}) => void;
    onion: boolean;
    onToggleOnion: () => void;
    /**
     * 画一张空造型。
     *
     * 返回 Promise 的话，新造型会被搬进当前文件夹（见 addInto）—— 不然在
     * 「敌人」里点「画一个造型」，东西会掉到根目录去。
     */
    onCreate: (kind: NewKind) => void | Promise<unknown>;
    onCreateUI?: () => Promise<void>;
}

/** 新建造型时选的类型；选了什么，打开就是什么编辑器。 */
export type NewKind = 'vector' | 'bitmap' | 'pixel' | 'solid';

/** 一格造型在资源库里的身份：造型对象的 id 和它指向的条目。 */
interface CostumeMeta {
    vector: boolean;
    bitmap: boolean;
    solid: boolean;
    id: string | null;
    libraryId: string | null;
}

/**
 * 一张造型在哪一层露面：它所在的文件夹，去掉末尾那几段补间组。
 *
 * 补间组不是用户建的文件夹，是一次补间的产物。把它当成文件夹摆出来，补间帧就会
 * 从当前这一列里消失，那几道分层的框也就无从画起 —— 所以它们始终跟起始帧摊在
 * 同一层。
 */
const viewFolderOf = (folder: string): string => {
    let at = folder;
    while (at && isTweenFolder(at)) {
        at = folderParent(at);
    }
    return at;
};

/** 这条路径上有没有哪一层是补间组；有的话它不是「收纳用」的文件夹。 */
const inTweenGroup = (path: string): boolean => {
    let at = path;
    while (at) {
        if (isTweenFolder(at)) {
            return true;
        }
        at = folderParent(at);
    }
    return false;
};

/**
 * 入场动画的错峰。
 *
 * 前十几格各差一点，再往后一起进 —— 一个文件夹里放三十张的话，末尾那张要等
 * 半秒才出现，那不是动效是卡顿。
 */
const stagger = (at: number): React.CSSProperties =>
    ({animationDelay: `${Math.min(at, 12) * 16}ms`});

/** 名字里不许再带分隔符：多一个 `/` 就凭空多出一层文件夹。 */
const oneLevel = (name: string): string => name.trim().split(SEP).join(' ').trim();

/**
 * 缩略图右上角的共用角标：这张图别的角色也在用，用了几处。
 *
 * 单独一个组件，因为引用数来自 `useUsesOf` 这个 hook，格子是在 map 里画的，
 * 不能在那儿调 hook。只有一处在用时什么都不画 —— 满屏「1」没有信息量。
 */
const LinkBadge: React.FC<{libraryId: string | null}> = ({libraryId}) => {
    const uses = useUsesOf(libraryId ?? '');
    if (!libraryId || uses <= 1) {
        return null;
    }
    return (
        <span className="p2-tl-link" aria-label={t('共用 {uses} 处', {uses})} title={t('共用 {uses} 处', {uses})}>
            {uses}
        </span>
    );
};

const FPS_MIN = 1;
const FPS_MAX = 60;

/* ---- 帧格这一条有多高 --------------------------------------------------- */

/*
 * 造型条的高度是可拖的，缩略图跟着它伸缩（边长在 CSS 里从这个高度算出来，见
 * paint.css 的 --p2-thumb-h）。以前这些尺寸是写死的：格子 72 宽、缩略图 50×38，
 * 于是一条一百五十像素高的面板里，图小得看不出画的是什么，下面还空着一片。
 *
 * 存的是**帧格这一条**的高度，不是整块面板的：上面的控制行会随面板变窄换行，
 * 把总高钉死的话，一换行就从格子身上扣，缩略图无缘无故缩水一圈。
 *
 * 下面这些数和存下来的高度都是 100% 界面时的像素，画的时候乘界面大小（ui/uiScale）：
 * 笔记本上整个界面缩了，这条要是还按原像素画，就占掉画布的一大截。
 *
 * 跟三块侧栏的收展一样是「这个人习惯怎么用」，所以进 localStorage 不进作品
 * （见 paint/panelPrefs 的文件头）。
 */
const TRACK_KEY = 'paint2.framesHeight';
/** 缩略图 56px 时刚好装得下；再矮就只剩一团色块。 */
const TRACK_MIN = 88;
/** 缩略图 120px 封顶：再高只是让一屏看得见的帧变少。 */
const TRACK_MAX = 152;
const TRACK_DEFAULT = 120;
/** 整条造型条再怎么拖也只吃掉编辑区四成高 —— 剩下的是画布。 */
const TRACK_ROOM = 0.4;
/**
 * 帧格之外那一条还占掉多少：标题条 + 控制行 + 面包屑行 + 内边距。
 *
 * 只用来算「还能拖多高」，所以估个数就够（窄面板上控制行会换行，那时实际更高，
 * 上限也就更保守一点，正是想要的方向）。
 */
const TRACK_CHROME = 116;

const clampTrack = (px: number, room = TRACK_MAX): number =>
    Math.round(Math.max(TRACK_MIN, Math.min(px, room)));

const readTrackH = (): number => {
    try {
        const raw = window.localStorage.getItem(TRACK_KEY);
        return raw === null
            ? TRACK_DEFAULT
            : clampTrack(Number.parseFloat(raw) || TRACK_DEFAULT);
    } catch {
        // 隐私模式 / 存储被禁：记不住而已，不该把画板炸掉。
        return TRACK_DEFAULT;
    }
};

const writeTrackH = (px: number): void => {
    try {
        window.localStorage.setItem(TRACK_KEY, String(px));
    } catch {
        // 写不进去就只在这次会话里生效。
    }
};

const Timeline: React.FC<Props> = ({
    targetId, costumes, selected, onSelect, onPreview, onOrder, onion, onToggleOnion, onCreate, onCreateUI
}) => {
    /** 现在停在哪个文件夹里；'' 是根目录。 */
    const [path, setPath] = useState('');
    /**
     * 平铺：不分文件夹，看这个角色的全部造型。
     *
     * 整段动画常常是分文件夹存的（补间组、几个动作各一个文件夹），要一口气播完
     * 或者导出的时候就得把墙拆掉。
     */
    const [flat, setFlat] = useState(false);
    /** 拖拽重排：正在拖的那张的下标。 */
    const [dragFrom, setDragFrom] = useState<number | null>(null);
    /** 正在拖的那个文件夹卡片。 */
    const [dragFolder, setDragFolder] = useState<string | null>(null);
    /**
     * 会落进哪条缝（0..n，n 是「放到最后」）。
     *
     * 记缝不记格：格子只有 n 个而缝有 n+1 条，按格子记的话最后那条缝没法表示，
     * 于是拖到末尾只能落到倒数第二个位置。
     */
    const [dragGap, setDragGap] = useState<number | null>(null);
    /** 正悬在哪个文件夹（卡片或面包屑的一段）上；松手就搬进去。 */
    const [dropInto, setDropInto] = useState<string | null>(null);
    /** 资源库的图片正拖在造型条上：浮标「加到 玩家」亮着。 */
    const [libOver, setLibOver] = useState(false);
    /** 别的角色的一张造型正拖在造型条上：浮标「复制到 玩家」亮着。 */
    const [copyOver, setCopyOver] = useState(false);
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    /**
     * 正在问名字的那个对话框。
     *
     * 一个 state 管三处（新建文件夹、文件夹改名、造型改名）：三处的差别只有标题、
     * 初始值和「拿到名字之后干什么」。不用 window.prompt —— 见 ui/NameDialog 的
     * 文件头，浏览器那个框在这套界面里是个外人，而且没法说清名字为什么被拒。
     */
    const [asking, setAsking] = useState<
        {title: string; initial: string; ok: (name: string) => void} | null
    >(null);
    /** Scratch 素材库那个选择器开着没有。 */
    const [picking, setPicking] = useState(false);
    /** 作品资源库（library/PickDialog）那个弹窗开着没有。 */
    const [libPicking, setLibPicking] = useState(false);
    /**
     * 多选：Ctrl / Shift 点出来的那几张（造型 id）。
     *
     * 空的时候没在多选，右键、Delete 照旧只管一张。跟「当前开着哪张」分开记：挑的
     * 时候画板不跟着换造型 —— 挑二十张就在画板里来回装二十次，谁也不想要。
     */
    const [picked, setPicked] = useState<string[]>([]);
    /** Shift 连选从哪一张量起。 */
    const pickAnchor = useRef<string | null>(null);
    /** 替换颜色的浮层：给哪几张、范围、这几张里用到的颜色（还在读时 null）。 */
    const [recolour, setRecolour] = useState<{
        at: {x: number; y: number}; ids: string[]; scope: string; colours: string[] | null;
    } | null>(null);
    /** 缩放 / 平移要填数的浮层。 */
    const [numbers, setNumbers] = useState<{
        kind: 'scale' | 'move'; at: {x: number; y: number}; ids: string[];
    } | null>(null);
    const [centerRequest, setCenterRequest] = useState<RotationCenterRequest | null>(null);
    /** 画布上最近复制的图形，「粘贴到每一张」用。 */
    const copied = useSyncExternalStore(onCopiedShapes, copiedShapes);
    const file = useRef<HTMLInputElement>(null);
    const isStage = !!targetById(targetId)?.isStage;
    const noun = isStage ? t('背景') : t('造型');
    const targetName = isStage
        ? t('舞台')
        : String(targetById(targetId)?.getName?.() ?? '');

    /*
     * 每一格的库身份：`CostumeItem` 自带 id 和 `libraryId`（`useCostumes` 每次 targetsUpdate
     * 重读），这里只按序号索引；引用数是 `useUsesOf` 的事，从快照来。
     */
    const meta = React.useMemo(() => {
        const out = new Map<number, CostumeMeta>();
        const solids = new Set((targetById(targetId)?.getCostumes() ?? []).filter(isSolidCostume).map((one: {id: string}) => one.id));
        for (const c of costumes) {
            out.set(c.index, {id: c.id, libraryId: c.libraryId, vector: c.asset?.dataFormat === 'svg',
                bitmap: !solids.has(c.id) && isBitmapCostume({dataFormat: c.asset?.dataFormat}), solid: solids.has(c.id)});
        }
        return out;
    }, [costumes, targetId]);
    /** 当前这张被几处共用；> 1 时面包屑那行右边给一条「改为独立副本」。 */
    const currentUses = useUsesOf(meta.get(selected)?.libraryId ?? '');

    /** 右键菜单里那条「改为独立副本」，只在这张图别处也在用时能点。 */
    const forkOf = (index: number | null): (() => void) | null => {
        if (index === null) {
            return null;
        }
        const m = meta.get(index);
        if (!m?.id || !m.libraryId || getLibrarySnapshot().usesOf(m.libraryId) <= 1) {
            return null;
        }
        const itemId = m.id;
        return () => forkUsage(targetId, 'costume', itemId);
    };

    /*
     * 收起没有；默认收起，用户点过就记住。见 paint/panelPrefs。
     *
     * 原来是「窄了自动收、点过临时作数、一变宽就忘掉」。改成跟左边图层抽屉、右边
     * 属性栏同一套：打开画板先给一整块画布，这条占掉小半块画布的东西要用再点开，
     * 而且下次还记得。
     */
    const panels = useSyncExternalStore(onSidePanelsChanged, sidePanels);
    const collapsed = !panels.frames;
    /** 帧格这一条多高；拖上边缘那道把手改它，见 grip。 */
    const [trackH, setTrackH] = useState(readTrackH);
    /** 这块编辑区此刻允许它长到多高（四成封顶）。 */
    const [roomH, setRoomH] = useState(TRACK_MAX);
    const shell = useRef<HTMLDivElement>(null);
    /** 正在拖的那个高度；不拖时是 null。拖动中途万一重渲染，画的也是手上这个值。 */
    const dragH = useRef<number | null>(null);
    const trackNow = clampTrack(trackH, roomH);
    /** 界面大小：trackNow 是 100% 时的像素，画出来要乘它。 */
    const ui = useSyncExternalStore(onUiScale, uiScale);

    /*
     * 编辑区变矮时造型条跟着让位。
     *
     * 量的是父元素（.paint-stage）而不是视口：这块面板停在 dock 里，窗口很高的
     * 时候它也可能只有三百像素高 —— 按视口算就会把画布整个盖掉。
     */
    useEffect(() => {
        const host = shell.current?.parentElement;
        if (!host) {
            return undefined;
        }
        // 量到的是屏上像素，换回 100% 时的像素再比
        const ro = new ResizeObserver(() => setRoomH(Math.round(Math.max(
            TRACK_MIN,
            Math.min(TRACK_MAX, (host.clientHeight * TRACK_ROOM / uiScale()) - TRACK_CHROME)
        ))));
        ro.observe(host);
        return () => ro.disconnect();
    }, []);
    const [playing, setPlaying] = useState(false);
    const [fps, setFps] = useState(8);
    const [loop, setLoop] = useState(true);
    /** 选中的动画片段；null 是看得见的这一列。 */
    const [clipName, setClipName] = useState<string | null>(null);
    const [skinning, setSkinning] = useState<{x: number; y: number} | null>(null);
    /** 播放走到 sequence 的第几格（不是造型在角色里的下标）。 */
    const [playPos, setPlayPos] = useState(0);
    /** 补间的全部参数，见 tweenPrefs；面板在 TweenSettings 里。 */
    const prefs = useTweenPrefs();
    /** 补间设置面板开在哪儿，页面坐标。 */
    const [tweenPanel, setTweenPanel] = useState<{x: number; y: number} | null>(null);
    const [tweening, setTweening] = useState(false);
    // 播放前选中的是哪一帧,停下来回到它。
    const resumeAt = useRef(0);

    /* ---- 文件夹 ---------------------------------------------------------- */

    /*
     * 这个角色的全部造型文件夹，含还空着的那些。
     *
     * 文件夹清单（含空的）是角色自己的一份（见 vm/tree），造型的 folder 字段另算，
     * 所以两个来源都要听：挪造型会变出/变没文件夹，而新建一个空文件夹一张造型都没动。
     */
    const [folderGen, setFolderGen] = useState(0);
    useEffect(() => onAssetFoldersChanged(() => setFolderGen(g => g + 1)), []);
    const folders = React.useMemo(
        () => listAssetFolders(targetId, 'costume'),
        // costumes 每次 targetsUpdate 换新对象，名字变了这里就跟着重算。
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [targetId, costumes, folderGen]
    );

    /** 这一层里的子文件夹。补间组不算，它的帧就摊在这一层。 */
    const childFolders = React.useMemo(
        () => folders.filter(f => folderParent(f) === path && !isTweenFolder(f)).sort(),
        [folders, path]
    );

    /** 每个文件夹里有几张造型，含子文件夹里的。 */
    const folderCounts = React.useMemo(() => {
        const counts = new Map<string, number>();
        for (const f of folders) {
            counts.set(f, 0);
        }
        for (const c of costumes) {
            let at = c.folder;
            while (at) {
                counts.set(at, (counts.get(at) ?? 0) + 1);
                at = folderParent(at);
            }
        }
        return counts;
    }, [folders, costumes]);

    /** 面包屑的每一段：`全部 › 敌人 › 小兵`。 */
    const crumbs = React.useMemo(() => {
        const out: {label: string; at: string}[] = [{label: t('全部'), at: ''}];
        let sofar = '';
        for (const part of path ? path.split(SEP) : []) {
            sofar = sofar ? `${sofar}${SEP}${part}` : part;
            out.push({label: folderLabel(part), at: sofar});
        }
        return out;
    }, [path]);

    /*
     * 列表里真正显示的那几张。
     *
     * 帧格的下标要用造型在**角色里**的位置（item.index），不能用它在这个筛过
     * 的列表里的位置 —— 删除、重排、切造型用的都是前者。
     */
    const shownList = React.useMemo(() => {
        if (flat) {
            return costumes;
        }
        return costumes.filter(c => viewFolderOf(c.folder) === path);
    }, [costumes, flat, path]);

    /* ---- 动画片段 -------------------------------------------------------- */

    const [clipRev, setClipRev] = useState(0);
    useEffect(() => {
        setClipName(null);
        return onObjectChange({spriteId: targetId, ns: ANIMATION}, () => setClipRev(n => n + 1));
    }, [targetId]);
    /** 这一列里有帧的片段。frames 是造型在角色里的下标，key 是帧所在的那一组外观。 */
    const clips = React.useMemo(() => {
        const target = targetById(targetId);
        const list = target?.getCostumes?.() ?? [];
        const here = list[selected];
        const doc = !here || target.isStage ? null : docFor(target, objectIdOfCostume(target, costumeKey(here)));
        const at = new Map<string, number>(list.map((c: CostumeItem, i: number) => [costumeKey(c), i]));
        const visible = new Set(shownList.map(c => c.index));
        return (doc?.clips ?? []).flatMap(clip => {
            const key = Object.keys(clip.frames).find(k => clip.frames[k].some(f => visible.has(at.get(f.costume) ?? -1)));
            const frames = key === undefined ? [] : clip.frames[key].flatMap(f => (at.has(f.costume) ? [{index: at.get(f.costume) as number, d: f.d}] : []));
            // 一帧的片段（站、跳）没有可播的，不占地方。
            return frames.length > 1 ? [{clip, key: key as string, objectId: (doc as AnimDoc).objectId, frames}] : [];
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetId, costumes, shownList, selected, clipRev]);
    const active = clips.find(c => c.clip.name === clipName) ?? null;
    const canClip = canEdit('edit.sprites');
    const saveClip = (patch: Partial<Clip>, label?: string): void => {
        const target = targetById(targetId);
        if (active && target && canClip) {
            updateClip(target, active.objectId, active.clip, patch, label);
        }
    };
    const saveFrames = (change: (frames: Frame[]) => Frame[]): void => {
        if (active) {
            saveClip({frames: {...active.clip.frames, [active.key]: change(active.clip.frames[active.key])}});
        }
    };
    const speed = active ? active.clip.fps : fps;
    const mode: LoopMode = active ? active.clip.loop : loop ? 'loop' : 'once';
    const looping = mode === 'loop' || mode === 'pingpong';
    /** 播放时依次盖哪几张、各停几拍。来回播放把回程也排进去，两头只停一次。 */
    const sequence = React.useMemo(() => {
        const list = active ? active.frames : shownList.map(c => ({index: c.index, d: 1}));
        return active?.clip.loop === 'pingpong' ? [...list, ...list.slice(1, -1).reverse()] : list;
    }, [active, shownList]);
    // 作品跑着时 costumes 每帧换新对象，内容没变就别重新计时。
    const sequenceKey = JSON.stringify(sequence);
    const orderKey = JSON.stringify({list: active ? active.frames.map(f => f.index) : shownList.map(c => c.index), wrap: Boolean(active) && mode === 'loop'});
    useEffect(() => onOrder(JSON.parse(orderKey)), [orderKey]);

    // 换文件夹 / 切平铺时让格子重挂一次，入场动画自然重放。
    const viewKey = flat ? '*' : (path || '/');

    /** 当前这一帧此刻该在哪一层露面。 */
    const homeOf = (): string =>
        viewFolderOf(costumes[selected]?.folder ?? '');

    /*
     * 「当前这一帧所在的那一层」上次交代到哪儿了。
     *
     * 记的是**层**不是下标：视图要跟的是「当前这张跑到别的文件夹去了」，而不是
     * 「换了一张造型」—— 在同一层里翻帧不该动路径，而把当前这张拖进文件夹应该
     * 跟过去。手点面包屑 / 文件夹卡片时（见 enter）也往这里写一笔，那就等于说
     * 「这一层我知道了」，effect 便不会立刻把人拽回去。
     */
    const followed = useRef<string | null>(null);

    /* 换了角色就回到根目录，上一个角色的路径对它没有意义。 */
    useEffect(() => {
        followed.current = null;
        setPath('');
    }, [targetId]);

    /*
     * 换了一列就不再多选：挑中的那几张可能已经不在眼前，还带着的话右键一张、改的
     * 却是一批看不见的。
     */
    useEffect(() => {
        setPicked([]);
        pickAnchor.current = null;
    }, [targetId, path, flat]);

    /*
     * 当前这一帧永远看得见。
     *
     * 换了一张造型（资源管理器里点开的、播放跳过去的、删完退回去的）、或者当前
     * 这张被搬去了别的文件夹，就切到它所在的那一层。
     */
    useEffect(() => {
        // 平铺时看的是整个角色，路径不该跟着播放一帧一帧地跳；关掉平铺的那一刻
        // 再补一次，人就落在当前这张所在的那一层。
        if (flat) {
            return;
        }
        const at = homeOf();
        if (followed.current === at) {
            return;
        }
        followed.current = at;
        setPath(at);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected, costumes, flat]);

    /* 站着的文件夹被删掉或改了名，退到上一层，别停在一个不存在的地方。 */
    useEffect(() => {
        if (path && !folders.includes(path)) {
            setPath(folderParent(path));
        }
    }, [folders, path]);

    /* ---- 播放 ------------------------------------------------------------ */

    /*
     * 原地播放:就在画布上逐帧画出真正的造型(跟运行时「下一个造型」一模一样),复
     * 用画布当前的缩放和平移,不再弹一个独立的预览层 —— 那个层会白底、还会把图放很
     * 大。playPos 一变就把那一帧交给画布去盖，画面在原来的位置原来的缩放下刷新。
     *
     * 走的是**看得见的那一列**：分在几个文件夹里的造型本来就是几段动画，一口气
     * 全播完只会看见一团乱跳。要连着播就打开「平铺」。
     */
    useEffect(() => {
        if (!playing || sequence.length < 2) {
            return undefined;
        }
        const beat = 1000 / Math.min(FPS_MAX, Math.max(FPS_MIN, speed));
        const timer = window.setTimeout(() => {
            if (playPos + 1 < sequence.length) {
                setPlayPos(playPos + 1);
            } else if (looping) {
                setPlayPos(0);
            } else {
                setPlaying(false);
            }
        }, beat * (sequence[playPos]?.d ?? 1));
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playing, playPos, speed, looping, sequenceKey]);

    /*
     * 播放时把这一帧交给画布预览 —— 就地画在当前的缩放和平移下。
     *
     * 交出去的是 onPreview 不是 onSelect。以前这里换的是选中，编辑器于是每帧重装
     * 一份文档：一个角色里位图和矢量混着放的话，画板在像素模式和矢量模式之间一秒
     * 切八次，左边工具竖栏和顶上那条横条装了又拆，整个界面来回闪；顺带每帧惊动一
     * 次防抖保存、撤销栈和舞台预览。
     */
    useEffect(() => {
        if (!playing) {
            // 停了就撤掉预览，画布回到用户正在编辑的那张。
            onPreview(null);
            return;
        }
        const at = sequence[playPos]?.index;
        if (at !== undefined) {
            onPreview(at);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playing, playPos]);

    /* 整条造型条拆掉时（换角色、关面板）也要撤掉预览，不然画布上盖着一张图不走。 */
    const previewRef = useRef(onPreview);
    previewRef.current = onPreview;
    useEffect(() => () => previewRef.current(null), []);

    const play = (): void => {
        if (sequence.length < 2) {
            return;
        }
        resumeAt.current = selected;
        // 只播一遍的从头看。
        setPlayPos(looping ? Math.max(0, sequence.findIndex(c => c.index === selected)) : 0);
        setPlaying(true);
    };
    /*
     * 停下来回到起播那一帧。
     *
     * 播放期间选中就没动过，这一下通常是空操作；留着是因为播放当中还能删帧、拖动
     * 重排，那些会把选中挪走。
     *
     * 没在播就什么都不做 —— 别处（点格子、进文件夹、收起面板）都会顺手调一下它，
     * 不挡住的话会把选中拽回一个早就过期的 resumeAt。
     */
    const stop = (): void => {
        if (!playing) {
            return;
        }
        setPlaying(false);
        onSelect(resumeAt.current);
    };

    /**
     * 收起播放，但停在当前这一帧。
     *
     * 换文件夹、切平铺时用：`stop` 会把选中拽回起播那一张，而那一张多半在别的
     * 文件夹里 —— 于是上面那个「跟着当前帧走」的 effect 立刻把人又送回去，刚点
     * 的那个文件夹根本进不去。
     */
    const halt = (): void => setPlaying(false);

    // 播放时选中不动，画布上跑的是 playPos 那一帧 —— 造型条的高亮跟着它走。
    const shown = playing ? (sequence[playPos]?.index ?? selected) : selected;
    /** 当前这一帧在这一列里的第几个；不在这一列里时 -1。 */
    const shownPos = shownList.findIndex(c => c.index === shown);

    /* ---- 造型 ------------------------------------------------------------ */

    /**
     * 加造型一律落进当前站着的这个文件夹。
     *
     * VM 的 addCostume 只往最外层加，而文件夹就是名字里的前缀，所以只能加完再搬
     * —— 那一段在 files/assets 的 addAssetInto 里，这里只负责把出错的话说出来。
     */
    const addInto = (add: () => Promise<unknown>, after?: () => void): void => {
        const before = targetById(targetId)?.getCostumes?.().length ?? 0;
        costumeChange(targetId, t('新建造型'), collect => addAssetInto(targetId, 'costume', path, add, collect), selected)
            .then(() => {
                /*
                 * 加进来的选中它：上传、从库里选、随机一个，加完就该在画板上看到它，
                 * 而不是停在上一张（Scratch 和 2.0 都这样）。`targetsUpdate` 要到 VM
                 * 下一步才发，先催一下列表，选中才不会被夹回去。
                 */
                const now = targetById(targetId)?.getCostumes?.().length ?? 0;
                if (now > before) {
                    engine.vm.emitTargetsUpdate?.();
                    onSelect(now - 1);
                }
                // 归好文件夹之后再记片段：片段按带文件夹的全名认造型。
                after?.();
            })
            .catch((e: Error) => toast.error(e.message));
    };

    /**
     * 拿画板里最近复制的图形新建一张（反馈 #280）。旋转中心用复制那一刻那张造型的，
     * 所以图形在新造型里的位置和原来一样，接着补别的帧不用再对齐。
     */
    const createFromClipboard = (): Promise<unknown> => {
        const clip = copiedShapes();
        if (!clip || clip.nodes.length === 0) {
            return Promise.resolve();
        }
        const written = writeSVG({...emptyDoc(), children: clip.nodes, rotationCentre: clip.centre});
        const asset = engine.storage.createAsset(
            engine.storage.AssetType.ImageVector, 'svg', new TextEncoder().encode(written.svg), null, true
        );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const costume: any = {
            name: isStage ? t('背景') : t('造型'),
            dataFormat: 'svg',
            rotationCenterX: written.rotationCentre.x,
            rotationCenterY: written.rotationCentre.y,
            asset,
            assetId: asset.assetId,
            md5: `${asset.assetId}.svg`
        };
        return engine.vm.addCostume(costume.md5, costume, targetId);
    };

    // 复制当前帧：插在它后面，指向同一份资源，选中它；选着片段时也接进片段里。
    const duplicateFrame = (): void => {
        flushEditors();
        const src = targetById(targetId)?.getCostumes()[selected];
        if (!src) {
            return;
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const copy: any = {
            name: t('{name} 副本', {name: displayName(src.name)}),
            dataFormat: src.dataFormat,
            rotationCenterX: src.rotationCenterX,
            rotationCenterY: src.rotationCenterY,
            asset: src.asset,
            assetId: src.assetId,
            md5: src.md5,
            // 副本跟原件在同一个文件夹；不写的话 VM 会放进默认的「造型」文件夹
            folder: src.folder ?? ''
        };
        const wasKey = costumeKey(src);
        costumeChange(targetId, t('复制'), () => engine.vm.addCostume(copy.md5, copy, targetId).then(() => {
            const list = targetById(targetId)?.getCostumes() ?? [];
            engine.vm.reorderCostume(targetId, list.indexOf(copy), selected + 1);
        }), selected)
            .then(() => {
                // targetsUpdate 要到 VM 下一步才发；先让列表更新，选中才不会被夹回上一张。
                engine.vm.emitTargetsUpdate?.();
                onSelect(selected + 1);
                saveFrames(frames => frames.flatMap(frame =>
                    (frame.costume === wasKey ? [frame, {costume: costumeKey(copy), d: frame.d}] : [frame])));
            });
    };

    /*
     * 补间:在当前帧和这一列里的下一帧之间插 prefs.count 张过渡帧。
     *
     * insertTween 认的是「角色里挨着的两张」（它按下标取 fromIndex 和 fromIndex+1），
     * 所以这一列里的下一张必须正好也是角色里的下一张。同一个文件夹里的造型通常是
     * 连着的，不连着时按钮就灰掉，而不是悄悄补到别的两张之间去。
     */
    const nextInView = shownPos >= 0 ? shownList[shownPos + 1] : undefined;
    const canTween = !!nextInView && nextInView.index === selected + 1 && !tweening;
    const tween = (): void => {
        if (!canTween) {
            return;
        }
        setTweening(true);
        // 起始帧去掉文件夹的那一段：补间组的文件夹以它命名（见 tweenFolder），
        // 「起始帧名 + 序号」模式下每一帧也以它开头。跟命名模式无关，始终要给。
        const baseName = costumes[selected]?.name ?? '';
        insertTween(targetId, selected, Math.max(1, prefs.count), {...prefs, baseName})
            .then(made => {
                if (made > 0) {
                    onSelect(selected + 1);
                }
            })
            .finally(() => setTweening(false));
    };

    /*
     * 每一格属于哪个补间组，以及它在组里的哪个位置。
     *
     * 补间帧存在自己的文件夹里（`跑⟩补//1`，见 tweenFrames），所以「谁和谁是一次
     * 补间的产物」就是「谁和谁同一个文件夹」。嵌套的补间是文件夹套文件夹，深度直接
     * 拿路径里的补间段数当层数。
     *
     * 只把**连续**的同组帧算作一组：补间帧本来就是连着插进去的，中间被别的帧断开
     * 的话（用户手动挪过），那就是两段，各画各的框才不会框住不属于它的帧。
     */
    const groups = React.useMemo(() => {
        /*
         * 一格所在的补间文件夹，从最外层到最内层。
         *
         * `甲⟩补//1⟩补` 是两层：外层 `甲⟩补`、内层 `甲⟩补//1⟩补`。中间那些不是补间的
         * 文件夹（用户自己建的）不算层，但要留在路径里 —— 层的身份是完整路径，光看
         * 最后一段会把两个不同分支里的同名补间当成一组。
         */
        const chainOf = (folder: string): string[] => {
            const out: string[] = [];
            let sofar = '';
            for (const part of folder.split(SEP)) {
                if (!part) {
                    continue;
                }
                sofar = joinPath(sofar, part);
                if (isTweenFolder(sofar)) {
                    out.push(sofar);
                }
            }
            return out;
        };
        const marks = new Map<number, {
            path: string; level: number; first: boolean; last: boolean;
        }[]>();
        const chains = shownList.map(c => chainOf(c.folder));
        shownList.forEach((c, i) => {
            const chain = chains[i];
            if (chain.length === 0) {
                return;
            }
            marks.set(c.index, chain.map((at, level) => ({
                path: at,
                level,
                // 同一层上，前/后一格在不在同一个文件夹里 —— 决定这一层要不要封边。
                first: chains[i - 1]?.[level] !== at,
                last: chains[i + 1]?.[level] !== at
            })));
        });
        return marks;
    }, [shownList]);

    /** 删掉一整组补间：那就是删掉它们所在的那个文件夹。 */
    const removeGroup = (folder: string): void => {
        const inside = costumes.filter(c => c.folder === folder || isInside(c.folder, folder));
        costumeChange(targetId, t('删除'), () => deleteAssetFolder(targetId, 'costume', folder), selected);
        // 选中的那张可能刚被删掉；退到组前面那一张。
        const firstGone = Math.min(...inside.map(c => c.index));
        if (selected >= firstGone) {
            onSelect(Math.max(0, firstGone - 1));
        }
        toast.success(t('已删除 {length} 张补间造型', {length: inside.length}));
    };

    /** 拖拽重排：把 from 那张挪到 to 那张的位置。 */
    const reorder = (from: number, to: number): void => {
        if (from === to) {
            return;
        }
        costumeChange(targetId, t('移动'), () => reorderAsset(targetId, 'costume', from, to), selected);
        // 选中的跟着它走，而不是停在原来那个位置上变成别人。
        if (selected === from) {
            onSelect(to);
        } else if (from < selected && to >= selected) {
            onSelect(selected - 1);
        } else if (from > selected && to <= selected) {
            onSelect(selected + 1);
        }
    };

    /**
     * 把一条缝换算成 reorderAsset 要的目标下标。
     *
     * 落点是「缝」不是「格」：格子只有 n 个，而缝有 n+1 条 —— 最后那条（整条帧的
     * 末尾）没有对应的格子，所以按格子记落点时，最后一帧永远放不进去，只能落到
     * 倒数第二个位置。
     *
     * 缝 gap 表示「插到 shownList[gap] 前面」。往后拖的时候源那一张会先被抽走、
     * 后面的整体前移一格，所以目标要减一。
     */
    const dropAt = (from: number, gap: number): number => {
        const fromPos = shownList.findIndex(c => c.index === from);
        if (gap >= shownList.length) {
            return costumes.length - 1;
        }
        const at = shownList[gap].index;
        return gap > fromPos ? Math.max(0, at - 1) : at;
    };

    /**
     * 刚加到末尾的那一张，挪到落点那道缝上并选中。
     *
     * VM 的 `useIn` 和 `shareCostumeToTarget` 都只会接在最后，位置是编辑器补的。
     */
    const placeLast = (insertBefore: number | null): void => {
        const list = targetById(targetId)?.getCostumes?.() ?? [];
        const at = list.length - 1;
        if (at < 0) {
            return;
        }
        const to = insertBefore === null ? at : insertBefore;
        if (to < at) {
            reorderAsset(targetId, 'costume', at, to);
        }
        onSelect(to);
    };

    /**
     * 资源库的图片落在造型条上：给这个角色各加一个引用。
     *
     * VM 的 `useIn` 只会接在末尾，所以落点要自己补：先搬进目标文件夹（改名，序号
     * 不动），再挪到那道缝的位置。`useInTarget` 回报的下标就是新来的那一张 ——
     * 拖进去的和已有的可能同名，按名字找会找错。
     *
     * 一次可以落多条（多选）：**逐条 await**，后一条排在前一条后面，库里的选中顺序
     * 就是落地的顺序；并发发出去的话下标会互相打架。
     */
    const dropLibrary = (entryIds: string[], gap: number, folder = path): void => {
        const insertBefore = gap < shownList.length ? shownList[gap].index : null;
        void (async () => {
            let to = insertBefore;
            for (const id of entryIds) {
                // 出错由 library.ts 自己 toast，这里只是跳过这一条。
                const made = await useInTarget(id, targetId);
                if (!made) {
                    continue;
                }
                if (folder) {
                    moveAsset(targetId, 'costume', made.index, folder);
                }
                if (to !== null && to < made.index) {
                    reorderAsset(targetId, 'costume', made.index, to);
                    onSelect(to);
                    to += 1;
                } else {
                    onSelect(made.index);
                }
            }
        })();
    };

    /**
     * 别的角色的一张造型落在造型条上：复制一份过来，落在那道缝上。
     *
     * 复制走 `copyAssetTo`（和拖到角色列表上是同一件事），它同样只会接在末尾，
     * 位置照旧自己补。同一个角色的载荷 —— 同一个角色的造型条开了两个面板 —— 仍旧
     * 是搬家，不是复制，否则「换个面板看同一个角色」会变成一条造出重复造型的路。
     */
    const dropAsset = (payload: AssetDragPayload, gap: number, folder = path): void => {
        if (payload.kind !== 'costume') {
            return;
        }
        const insertBefore = gap < shownList.length ? shownList[gap].index : null;
        if (payload.fromTargetId === targetId) {
            moveAsset(targetId, 'costume', payload.index, folder);
            if (insertBefore !== null) {
                // 搬家是改名，下标没动；缝在它后面时源那张会先被抽走，目标要减一。
                reorder(payload.index,
                    insertBefore > payload.index ? insertBefore - 1 : insertBefore);
            }
            return;
        }
        copyAssetTo(payload.fromTargetId, 'costume', payload.index, targetId, folder)
            .then(() => placeLast(insertBefore))
            .catch((err: Error) => toast.error(err.message));
    };

    /**
     * 造型条和格子的 onDragOver 共用的判断：接不接这次拖动，接的话是移动还是复制。
     *
     * 自己的格子在重排（`dragFrom` 非 null）时移动；资源库的图片来了就复制（加引用）；
     * 别的角色的造型来了也是复制。别的都不接 —— 浏览器就会画出禁止标记，不用我们
     * 说，一条声音拖过造型条时这里得一声不响。
     */
    const acceptDrag = (e: React.DragEvent): 'move' | 'copy' | null => {
        if (dragFrom !== null) {
            return 'move';
        }
        if (hasLibraryType(e, 'image')) {
            e.dataTransfer.dropEffect = 'copy';
            if (!libOver) {
                setLibOver(true);
            }
            return 'copy';
        }
        if (hasAssetType(e, 'costume')) {
            e.dataTransfer.dropEffect = 'copy';
            if (!copyOver) {
                setCopyOver(true);
            }
            return 'copy';
        }
        return null;
    };

    const endDrag = (): void => {
        setDragFrom(null);
        setDragFolder(null);
        setDragGap(null);
        setDropInto(null);
        setLibOver(false);
        setCopyOver(false);
    };

    /**
     * 一个能把东西接进去的地方：文件夹卡片，或者面包屑的一段。
     *
     * 四种载荷：造型格（搬进这个文件夹）、文件夹卡片（整个搬进去）、资源库的图片
     * （加一个引用，落进这个文件夹）、别的角色的造型（复制一份进来）。
     */
    const dropTarget = (into: string) => ({
        onDragOver: (e: React.DragEvent) => {
            if (hasLibraryType(e)) {
                if (!hasLibraryType(e, 'image')) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                setDropInto(into);
                setDragGap(null);
                return;
            }
            // 别的角色拖来的一张造型：复制进这个文件夹。自己起的拖动带着同一个
            // 类型（格子的 dragStart 也写了这份载荷），所以只在不是自己时才认。
            if (dragFrom === null && dragFolder === null && hasAssetType(e, 'costume')) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                setDropInto(into);
                setDragGap(null);
                return;
            }
            if (dragFrom === null && dragFolder === null) {
                return;
            }
            // 文件夹不能拖进自己或自己的子孙里，那边 moveFolder 也会挡。
            if (dragFolder !== null &&
                (into === dragFolder || isInside(into, dragFolder))) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setDropInto(into);
            setDragGap(null);
        },
        onDragLeave: (e: React.DragEvent) => {
            // 真的离开这一块才灭，掠过里面的图标不算。
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDropInto(null);
            }
        },
        onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            const lib = readLibraryDrop(e);
            if (lib) {
                dropLibrary(libEntryIdsOf(lib, 'image'), shownList.length, into);
            } else if (dragFrom !== null) {
                moveAsset(targetId, 'costume', dragFrom, into);
            } else if (dragFolder !== null) {
                moveFolder(targetId, dragFolder, into);
            } else {
                const asset = readAssetDrop(e);
                if (asset) {
                    dropAsset(asset, shownList.length, into);
                }
            }
            endDrag();
        }
    });

    /*
     * 把一整张造型存进组件库。
     *
     * 矢量造型先读成文档再存节点，位图直接存 dataURI —— 不能把 SVG 文本存起来了事，
     * 组件盖进画布时要的是可编辑的节点，不是一张图片。
     */
    const saveAsComponent = (index: number): void => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const costume = (targetById(targetId) as any)
            ?.getCostumes?.()[index];
        if (!costume) {
            return;
        }
        const base = displayName(costume.name) || noun;
        const done = (name: string | null): void => {
            if (name) {
                toast.success(t('已存为组件「{name}」', {name}));
            } else {
                toast.error('这张存不成组件');
            }
        };
        if (costume.dataFormat === 'svg') {
            readSVG(costume.asset?.decodeText?.() ?? '')
                .then(doc => done(addComponent(base, doc.children)))
                .catch((e: Error) => toast.error(e.message));
            return;
        }
        addImageComponent(base, costume.asset?.encodeDataURI?.() ?? '')
            .then(done)
            .catch((e: Error) => toast.error(e.message));
    };

    const removeAt = (index: number): void => {
        costumeChange(targetId, t('删除'), () => deleteAsset(targetId, 'costume', index), selected);
        // 删掉的在前面（或就是自己），后面的都往前挪了一格。
        if (index < selected || (index === selected && selected === costumes.length - 1)) {
            onSelect(Math.max(0, selected - 1));
        }
    };

    const renameCostume = (index: number): void => {
        const item = costumes.find(c => c.index === index);
        if (!item) {
            return;
        }
        const was = item.name;
        setAsking({
            title: t('{noun}名字', {noun}),
            initial: was,
            ok: name => {
                const next = oneLevel(name);
                if (next && next !== was) {
                    costumeChange(targetId, t('改名'), () => renameAsset(targetId, 'costume', index, next), selected);
                }
            }
        });
    };

    /* ---- 多选和批量 --------------------------------------------------------- */

    /** 挑中的那几张，按在角色里的顺序；删掉了的自然不在里面。 */
    const pickedItems = React.useMemo(
        () => (picked.length ? costumes.filter(c => c.id !== null && picked.includes(c.id)) : []),
        [costumes, picked]
    );
    const currentId = meta.get(selected)?.id ?? null;

    /** Ctrl 点：加进来或拿出去。还没在多选时，当前开着的那张算已经挑上。 */
    const togglePick = (c: CostumeItem): void => {
        if (!c.id) {
            return;
        }
        const base = picked.length ? picked : (currentId ? [currentId] : []);
        setPicked(base.includes(c.id) ? base.filter(id => id !== c.id) : [...base, c.id]);
        pickAnchor.current = c.id;
    };

    /** Shift 点：从上一次点的那张连到这张，按这一列里的顺序。 */
    const rangePick = (c: CostumeItem): void => {
        const ids = shownList.map(x => x.id);
        const from = ids.indexOf(pickAnchor.current ?? currentId);
        const to = ids.indexOf(c.id);
        if (from < 0 || to < 0) {
            togglePick(c);
            return;
        }
        setPicked(ids.slice(Math.min(from, to), Math.max(from, to) + 1)
            .filter((id): id is string => id !== null));
    };

    const runEdit = (ids: string[], edit: BatchEdit): void => {
        void editCostumes(targetId, ids, edit);
    };

    /** 批量改之前那几条要填数的，浮层开在菜单刚才的位置上。 */
    const askNumbers = (kind: 'scale' | 'move', ids: string[]): void =>
        setNumbers({kind, at: {...lastMenuAt.current}, ids});

    /** 打开替换颜色；这几张里用到的颜色读出来再补进去。 */
    const openRecolour = (ids: string[]): void => {
        setRecolour({at: {...lastMenuAt.current}, ids, scope: 'some', colours: null});
        coloursOf(targetId, ids)
            .then(palettes => setRecolour(now => (now && now.ids === ids
                ? {...now, colours: topColours(palettes, 16)}
                : now)))
            .catch(() => setRecolour(now => (now && now.ids === ids ? {...now, colours: []} : now)));
    };

    const openCenter = (ids: string[]): void => {
        if (!ids.length) return;
        const referenceId = currentId && ids.includes(currentId) ? currentId : ids[0];
        setCenterRequest({
            targetId,
            referenceId,
            selectedIds: ids,
            scope: ids.length > 1 ? 'selected' : 'current'
        });
    };

    /** 二级菜单：翻转、缩放、平移、旋转中心。一张和一批用的是同一份。 */
    const transformItems = (ids: string[]): ContextMenuItem[] => [
        {
            label: t('水平翻转'),
            icon: <LuFlipHorizontal2 size={14} />,
            onClick: () => runEdit(ids, {kind: 'flip', axis: 'x'})
        },
        {
            label: t('垂直翻转'),
            icon: <LuFlipVertical2 size={14} />,
            onClick: () => runEdit(ids, {kind: 'flip', axis: 'y'})
        },
        {
            label: t('缩放…'),
            icon: <LuScaling size={14} />,
            onClick: () => askNumbers('scale', ids)
        },
        {
            label: t('平移…'),
            icon: <LuMove size={14} />,
            onClick: () => askNumbers('move', ids)
        },
        {
            label: t('设置旋转中心…'),
            icon: <LuCrosshair size={14} />,
            border: true,
            disabled: !canEdit('edit.costumes'),
            onClick: () => openCenter(ids)
        },
        {
            label: t('旋转中心居中'),
            icon: <LuCrosshair size={14} />,
            border: true,
            onClick: () => runEdit(ids, {kind: 'centre'})
        }
    ];

    /** 二级菜单：把挑中的那几张一起搬进某个文件夹。 */
    const moveManyItems = (items: CostumeItem[]): ContextMenuItem[] => {
        const moveAll = (folder: string): void => {
            // 改名不动顺序，下标在整个循环里一直有效。
            costumeChange(targetId, t('移动'), () => {
                for (const item of items) moveAsset(targetId, 'costume', item.index, folder);
            }, selected);
        };
        const here = new Set(items.map(item => item.folder));
        const only = here.size === 1 ? [...here][0] : null;
        const out: ContextMenuItem[] = [{
            label: t('根目录'),
            icon: <LuFolder size={14} />,
            disabled: only === '',
            onClick: () => moveAll('')
        }];
        for (const f of folders) {
            if (inTweenGroup(f)) {
                continue;
            }
            out.push({
                label: `${'　'.repeat(f.split(SEP).length - 1)}${folderBase(f)}`,
                icon: <LuFolder size={14} />,
                disabled: only === f,
                onClick: () => moveAll(f)
            });
        }
        out.push({
            label: t('新建文件夹并移入'),
            icon: <LuFolderPlus size={14} />,
            border: true,
            onClick: () => newFolder(path, made => {
                moveAll(made);
                enter(made);
            })
        });
        return out;
    };

    /**
     * 挑中的那几张各复制一份，副本按原来的顺序接在最后一张后面，然后挑中副本 ——
     * 接下来多半就是给这套副本换颜色，做一套新皮肤。
     */
    const duplicateMany = (items: CostumeItem[]): Promise<void> =>
        costumeChange(targetId, t('复制'), () => duplicateItems(items), selected);
    const duplicateItems = async (items: CostumeItem[]): Promise<void> => {
        const target = targetById(targetId) as unknown as {
            getCostumes: () => {id: string}[];
            getCostumeIndexById: (id: string) => number;
        } | undefined;
        const ids = items.map(item => item.id).filter((id): id is string => id !== null);
        if (!target || !ids.length) {
            return;
        }
        // VM 的复制认的是正在编辑的角色（见 files/assets 的 duplicateAsset）。
        engine.setEditingTarget(targetId);
        const made: string[] = [];
        try {
            for (const id of ids) {
                const at = target.getCostumeIndexById(id);
                if (at < 0) {
                    continue;
                }
                // eslint-disable-next-line no-await-in-loop
                await engine.vm.duplicateCostume(at);
                made.push(String(target.getCostumes()[at + 1].id));
            }
            // 副本各自紧挨着原件；挨个挪到上一张副本（第一张挪到最后一张原件）后面。
            let after = ids[ids.length - 1];
            for (const id of made) {
                const from = target.getCostumeIndexById(id);
                const anchor = target.getCostumeIndexById(after);
                const to = from < anchor ? anchor : anchor + 1;
                if (from !== to) {
                    engine.vm.reorderCostume(targetId, from, to);
                }
                after = id;
            }
        } catch (err) {
            toast.error((err as Error).message);
        }
        engine.vm.emitTargetsUpdate?.();
        if (made.length) {
            setPicked(made);
            pickAnchor.current = made[0];
            const first = target.getCostumeIndexById(made[0]);
            if (first >= 0) {
                onSelect(first);
            }
            toast.success(t('已复制 {n} 张', {n: made.length}));
        }
    };

    /** 删掉挑中的那几张（进回收站）。全删光也行，角色可以一张造型都没有。 */
    const removeMany = (items: CostumeItem[]): void => {
        costumeChange(targetId, t('删除'), () => removeItems(items), selected);
    };
    const removeItems = (items: CostumeItem[]): void => {
        const gone = items.map(item => item.index).sort((a, b) => b - a);
        for (const index of gone) {
            try {
                deleteAsset(targetId, 'costume', index);
            } catch (err) {
                toast.error((err as Error).message);
                return;
            }
        }
        // 当前那张要么被删了（退到被删那段前面一张），要么前面少了几张（跟着往前挪）。
        const firstGone = Math.min(...gone);
        if (gone.includes(selected)) {
            onSelect(Math.max(0, firstGone - 1));
        } else {
            onSelect(selected - gone.filter(index => index < selected).length);
        }
        setPicked([]);
        toast.success(t('已删除 {n} 张', {n: gone.length}));
    };

    /** 右键挑中的那一批。 */
    const manyMenu = (items: CostumeItem[]): ContextMenuItem[] => {
        const ids = items.map(item => item.id).filter((id): id is string => id !== null);
        const n = ids.length;
        return [
            ...[true, false].map(zipped => ({
                label: zipped ? t('导出压缩包') : t('逐条导出'),
                icon: <LuDownload size={14} />,
                onClick: () => { void exportAssets(items.map(({index}) => ({targetId, kind: 'costume', index})), zipped); }
            })),
            {
                label: t('创建副本'),
                icon: <LuCopy size={14} />,
                hint: t('{p} 张', {p: n}),
                onClick: () => {
                    void duplicateMany(items);
                }
            },
            {
                label: t('移动到文件夹…'),
                icon: <LuFolderInput size={14} />,
                onClick: () => swapMenu(moveManyItems(items))
            },
            {
                label: t('变换…'),
                icon: <LuMove size={14} />,
                onClick: () => swapMenu(transformItems(ids))
            },
            {
                label: t('替换颜色…'),
                icon: <LuPalette size={14} />,
                onClick: () => openRecolour(ids)
            },
            {
                label: t('裁掉空白'),
                icon: <LuCrop size={14} />,
                disabled: !ids.length || !canEdit('edit.costumes'),
                onClick: () => runEdit(ids, {kind: 'trim'})
            },
            ...(items.some(item => isBitmapCostume(targetById(targetId)?.getCostumes?.()[item.index])) ? [{
                label: t('去除背景'),
                icon: <LuScissors size={14} />,
                onClick: () => runEdit(ids, {kind: 'cutout'})
            }] : []),
            {
                // 画一顶帽子、复制，挑中一套帧，一次戴到每一帧同一个位置上。
                label: t('粘贴到每一项'),
                icon: <LuClipboardPaste size={14} />,
                hint: copied ? undefined : t('请先在画布上复制'),
                disabled: !copied,
                onClick: () => {
                    if (copied) {
                        runEdit(ids, {kind: 'paste', nodes: copied.nodes, centre: copied.centre});
                    }
                }
            },
            {
                // 挑中的几帧按造型顺序存成一个动画片段，帧率用造型条预览的那个（装配的「动画」页里接着改）
                label: t('存为动画片段'),
                icon: <LuPlay size={14} />,
                disabled: isStage || items.length === 0,
                onClick: () => {
                    const target = targetById(targetId);
                    if (!target) {
                        return;
                    }
                    const fulls = [...items].sort((a, b) => a.index - b.index)
                        .map(item => target.sprite.costumes[item.index])
                        .filter(Boolean)
                        .map(costume => costumeKey(costume));
                    if (fulls.length === 0) {
                        return;
                    }
                    const name = saveCostumesAsClip(target, fulls, speed);
                    setClipName(name);
                    toast.success(t('已存为动画片段「{name}」', {name}));
                }
            },
            {
                label: t('删除 {n} 张', {n}),
                icon: <LuTrash2 size={14} />,
                hint: 'Delete',
                border: true,
                dangerous: true,
                onClick: () => removeMany(items)
            }
        ];
    };

    /**
     * 右键一格：它在挑中的那批里就是对整批，不在就放下多选、只对它 —— 跟文件管理器
     * 一样。
     */
    const cellMenu = (e: React.MouseEvent, c: CostumeItem): void => {
        if (pickedItems.length > 1 && c.id && picked.includes(c.id)) {
            openMenu(e, manyMenu(pickedItems));
            return;
        }
        if (picked.length) {
            setPicked([]);
        }
        openMenu(e, costumeMenu(c.index));
    };

    // 导出:把当前这一列录成一段 WebM。
    const [exporting, setExporting] = useState(false);
    const canExport = shownList.length >= 2 && canRecord() && !exporting;
    const doExport = (run: () => Promise<unknown>): void => {
        setExporting(true);
        run().catch((e: Error) => toast.error(e.message)).finally(() => setExporting(false));
    };
    const exportItems = (): ContextMenuItem[] => [
        {label: t('GIF 动图'), onClick: () => doExport(() => exportGif(targetId, speed, sequence, looping))},
        {label: t('精灵图（PNG）'), hint: t('每帧一样大'), onClick: () => doExport(() => exportSheet(targetId, (active ? active.frames : shownList).map(c => c.index)))},
        {label: 'Aseprite', hint: t('保留图层'), onClick: () => doExport(() => {
            flushEditors();
            const all = targetById(targetId)?.getCostumes?.() ?? [];
            const step = 1000 / Math.max(1, speed);
            const name = active ? active.clip.name : targetById(targetId)?.getName?.() ?? t('动画');
            return saveAnimation(sequence.map(({index}) => all[index]).filter(Boolean), sequence.map(({d}) => Math.round(d * step)), name, []);
        })},
        {label: t('WebM 视频'), disabled: !canExport, onClick: () => doExport(() => exportAnimation(targetId, speed, sequence))}
    ];

    /* ---- 文件夹操作 ------------------------------------------------------- */

    /** 进一个文件夹。平铺开着时点文件夹 = 先把平铺关掉。 */
    const enter = (folder: string): void => {
        halt();
        // 手点的路径说了算：记一笔「当前这一帧在哪一层我已经知道了」，上面那个
        // effect 才不会在下一次渲染里把人拽回当前帧那一层去。
        followed.current = homeOf();
        setFlat(false);
        setPath(folder);
    };

    /**
     * 在 parent 里新建一个文件夹。
     *
     * `then` 拿到的是**真正建出来的**那条路径 —— 重名时 createFolder 会加个
     * 数字，「新建文件夹并移入」要往里搬东西，就得知道最后叫什么。
     */
    const newFolder = (parent: string, then?: (made: string) => void): void => {
        setAsking({
            title: t('新建文件夹'),
            initial: t('新文件夹'),
            ok: name => {
                const base = oneLevel(name);
                if (!base) {
                    return;
                }
                const made = costumeChange(targetId, t('新建文件夹'), () => createFolder(targetId, joinPath(parent, base)), selected);
                if (made) {
                    then?.(made);
                }
            }
        });
    };

    const renameFolder = (folder: string): void => {
        const was = folderBase(folder);
        setAsking({
            title: t('文件夹名字'),
            initial: was,
            ok: name => {
                const base = oneLevel(name);
                if (!base || base === was) {
                    return;
                }
                const next = joinPath(folderParent(folder), base);
                costumeChange(targetId, t('改名'), () => renameFolderTo(targetId, folder, next), selected);
                // 站在里面（或里面的里面）时跟着改过的路径走，别掉回根目录。
                setPath(now => (now === folder || isInside(now, folder)
                    ? next + now.slice(folder.length)
                    : now));
            }
        });
    };

    /**
     * 删掉一个文件夹，把里面的东西倒到上一层。
     *
     * files/assets 的 `deleteAssetFolder` 是**连里面的造型一起删**的。对造型来说那太
     * 狠了：一个装着二十张的文件夹，点一下就全没了。所以这里分成两条 —— 这一条只拆掉
     * 「文件夹」这一层，造型和子文件夹升到上一层（vm/tree 的 removeFolder 本来就是
     * 这个语义，而且是一步撤销）；真要连内容一起删的那条另给，并且要确认。
     */
    const dissolveFolder = (folder: string): void => {
        const up = folderParent(folder);
        costumeChange(targetId, t('删除文件夹'), () => removeFolder(targetId, folder), selected);
        setPath(now =>
            (now === folder || isInside(now, folder) ? up : now));
    };

    /** 连里面的造型一起删。 */
    const purgeFolder = (folder: string): void => {
        const n = folderCounts.get(folder) ?? 0;
        // eslint-disable-next-line no-alert
        if (n && !window.confirm(t('删掉文件夹「{p}」和里面的 {n} 张{noun}？', {p: folderBase(folder), n, noun}))) {
            return;
        }
        costumeChange(targetId, t('删除'), () => deleteAssetFolder(targetId, 'costume', folder), selected);
        setPath(now =>
            (now === folder || isInside(now, folder) ? folderParent(folder) : now));
    };

    /* ---- 菜单 ------------------------------------------------------------- */

    /*
     * 菜单上一次开在哪。
     *
     * ContextMenu 选中一项时先 onClose 再 onClick，所以二级菜单（移到文件夹…）
     * 打开的那一刻，state 里的一级菜单已经是 null 了 —— 位置记在这里，二级菜单
     * 才不会掉到左上角。跟资源面板同一个写法，见 library/LibraryPanel。
     */
    const lastMenuAt = useRef({x: 16, y: 16});
    const openMenuAt = (x: number, y: number, items: ContextMenuItem[]): void => {
        lastMenuAt.current = {x, y};
        setMenu({x, y, items, scope: 'costume.timeline', subject: {targetId}});
    };
    const openMenu = (e: React.MouseEvent, items: ContextMenuItem[]): void => {
        e.preventDefault();
        e.stopPropagation();
        openMenuAt(e.clientX, e.clientY, items);
    };
    const openMenuUnder = (el: HTMLElement, items: ContextMenuItem[]): void => {
        const box = el.getBoundingClientRect();
        // 往下开；贴着屏幕底边时 ContextMenu 自己会把它顶回视口里。
        openMenuAt(box.left, box.bottom + 2, items);
    };
    /**
     * 原地换成二级菜单：位置不动，项换掉。
     *
     * 位置从**画出来的那张卡**上取，不用当初请求的那个点：造型条贴着屏幕底边，
     * 一级菜单几乎每次都会被 ContextMenu 顶回视口里，而二级菜单短一截、顶不着，
     * 照请求点画就会比一级菜单低一百多像素 —— 看上去是「跳了一下」而不是「换了
     * 一层」。这一步跑在菜单项的 onClick 里，那时旧卡还没卸下去，读得到。
     *
     * 读行内 style 而不是 getBoundingClientRect：卡片有 2px 上边距，量外框每换
     * 一层就往下挪 2px。行内 style 里正是 ContextMenu 顶回视口后的那个值。
     */
    const swapMenu = (items: ContextMenuItem[]): void => {
        const card = document.querySelector('.context-menu') as HTMLElement | null;
        const x = Number.parseFloat(card?.style.left ?? '');
        const y = Number.parseFloat(card?.style.top ?? '');
        setMenu(Number.isFinite(x) && Number.isFinite(y)
            ? {x, y, items}
            : {...lastMenuAt.current, items});
    };

    /** 加一张的那几条路。加号按钮和右键空白处用的是同一份。 */
    const addItems = (): ContextMenuItem[] => [
        {
            label: t('Scratch 素材库'),
            icon: <LuImages size={14} />,
            onClick: () => setPicking(true)
        },
        {
            label: t('从资源库'),
            icon: <LuPackage size={14} />,
            onClick: () => setLibPicking(true)
        },
        {
            label: t('上传{noun}', {noun}),
            icon: <LuUpload size={14} />,
            onClick: () => file.current?.click()
        },
        {
            label: t('随机{noun}', {noun}),
            icon: <LuShuffle size={14} />,
            onClick: () => addInto(() =>
                (isStage ? addRandomBackdrop : addRandomCostume)(targetId))
        },
        {
            label: t('新建矢量{noun}', {noun}),
            icon: <LuPenTool size={14} />,
            hint: t('图形和路径'),
            onClick: () => addInto(() => Promise.resolve(onCreate('vector')))
        },
        {
            label: t('新建位图{noun}', {noun}),
            icon: <LuBrush size={14} />,
            hint: t('笔刷和图层'),
            onClick: () => addInto(() => Promise.resolve(onCreate('bitmap')))
        },
        {
            label: t('新建像素画'),
            icon: <LuGrid3X3 size={14} />,
            hint: '48 × 48',
            onClick: () => addInto(() => Promise.resolve(onCreate('pixel')))
        },
        ...(isStage ? [] : [{
            label: t('新建立体造型'),
            icon: <LuBox size={14} />,
            hint: t('拉形体、贴图'),
            onClick: () => addInto(() => Promise.resolve(onCreate('solid')))
        }]),
        ...(onCreateUI ? [{
            label: t('新建界面造型'),
            icon: <LuLayoutGrid size={14} />,
            onClick: () => addInto(onCreateUI)
        }] : []),
        {
            label: t('从剪贴板新建{noun}', {noun}),
            icon: <LuClipboardPaste size={14} />,
            // 画板里复制过图形才有东西可建；灰着不藏，菜单每次一样
            disabled: !copied || copied.nodes.length === 0,
            onClick: () => addInto(createFromClipboard)
        }
    ];

    /** 「删除补间组「X」」，由内到外 —— 套在几层里时，最想删的通常是最里面那次。 */
    const groupItems = (paths: string[]): ContextMenuItem[] =>
        [...paths].reverse().map(folder => ({
            label: t('删除补间组「{p}」', {p: folderBase(folder)}),
            icon: <LuSplit size={14} />,
            hint: t('{p} 张', {p: folderCounts.get(folder) ?? 0}),
            border: true,
            dangerous: true,
            onClick: () => removeGroup(folder)
        }));

    /** 二级菜单：本角色的所有文件夹，加一条「新建文件夹并移入」。 */
    const moveItems = (index: number): ContextMenuItem[] => {
        const at = costumes.find(c => c.index === index)?.folder ?? '';
        const items: ContextMenuItem[] = [{
            label: t('根目录'),
            icon: <LuFolder size={14} />,
            disabled: at === '',
            onClick: () => costumeChange(targetId, t('移动'), () => moveAsset(targetId, 'costume', index, ''), selected)
        }];
        for (const f of folders) {
            // 补间组是一次补间的产物，不是收纳的地方，别让人往里搬。
            if (inTweenGroup(f)) {
                continue;
            }
            items.push({
                label: `${'　'.repeat(f.split(SEP).length - 1)}${folderBase(f)}`,
                icon: <LuFolder size={14} />,
                disabled: at === f,
                onClick: () => costumeChange(targetId, t('移动'), () => moveAsset(targetId, 'costume', index, f), selected)
            });
        }
        items.push({
            label: t('新建文件夹并移入'),
            icon: <LuFolderPlus size={14} />,
            border: true,
            onClick: () => newFolder(path, made => {
                moveAsset(targetId, 'costume', index, made);
                enter(made);
            })
        });
        return items;
    };

    /** 右键一张造型。 */
    const costumeMenu = (index: number): ContextMenuItem[] => {
        const item = costumes.find(c => c.index === index);
        const fork = forkOf(index);
        const uses = getLibrarySnapshot().usesOf(meta.get(index)?.libraryId ?? '');
        return [
            {
                label: t('重命名…'),
                icon: <LuPencil size={14} />,
                // 名字摆在这儿，就不用再给菜单加一行标题说「你点的是哪张」。
                hint: item?.name ?? '',
                onClick: () => renameCostume(index)
            },
            {
                // 原地多出一张叫「创建副本」（「复制」留给进剪贴板的那一项），
                // 和声音列表、资源库、角色栏的同一件事一个叫法。
                label: t('创建副本'),
                icon: <LuCopy size={14} />,
                onClick: () => {
                    costumeChange(targetId, t('复制'), () => duplicateAsset(targetId, 'costume', index), selected)
                        .catch((e: Error) => toast.error(e.message));
                }
            },
            // 动图：拆成一帧一张造型，原来那张让位（Ctrl+Z 撤回）
            ...(item?.id && canSplitCostume(targetById(targetId)?.getCostumes?.()[index]) ? [{
                label: t('拆分'),
                icon: <LuUngroup size={14} />,
                hint: t('每帧一张造型'),
                onClick: () => {
                    splitGifCostume(targetId, String(item.id), selected)
                        .then(n => toast.success(t('已拆分为 {n} 张造型', {n})))
                        .catch((e: Error) => toast.error(e.message));
                }
            }] : []),
            ...(item && meta.get(index)?.vector ? [{
                label: t('转为位图造型'),
                icon: <LuBrush size={14} />,
                hint: t('另存一张'),
                onClick: () => addInto(() => bitmapOf(targetById(targetId)?.getCostumes?.()[index])
                    .then(made => engine.vm.addCostume(made.md5, made, targetId)))
            }] : []),
            {
                label: t('移动到文件夹…'),
                icon: <LuFolderInput size={14} />,
                onClick: () => swapMenu(moveItems(index))
            },
            ...(item?.id ? [
                {
                    label: t('变换…'),
                    icon: <LuMove size={14} />,
                    onClick: () => swapMenu(transformItems([item.id as string]))
                },
                {
                    label: t('替换颜色…'),
                    icon: <LuPalette size={14} />,
                    onClick: () => openRecolour([item.id as string])
                },
                {
                    label: t('裁掉空白'),
                    icon: <LuCrop size={14} />,
                    disabled: !canEdit('edit.costumes'),
                    onClick: () => runEdit([item.id as string], {kind: 'trim'})
                },
                ...(isBitmapCostume(targetById(targetId)?.getCostumes?.()[index]) ? [{
                    label: t('去除背景'),
                    icon: <LuScissors size={14} />,
                    onClick: () => runEdit([item.id as string], {kind: 'cutout'})
                }] : [])
            ] : []),
            {
                label: t('存为组件'),
                icon: <LuPackage size={14} />,
                onClick: () => saveAsComponent(index)
            },
            {
                // 原文件原格式：SVG 出来是 .svg，位图是 .png，不转码。
                label: t('导出'),
                icon: <LuDownload size={14} />,
                onClick: () => {
                    exportAsset(targetId, 'costume', index);
                }
            },
            // 位图造型带图层存成别的软件的文件，接着在那边改。
            ...(isBitmapCostume(targetById(targetId)?.getCostumes?.()[index]) ? [{
                label: t('导出为…'), hint: t('保留图层'),
                onClick: () => swapMenu(([['psd', 'PSD（Photoshop）'], ['ora', 'ORA（Krita、GIMP）'], ['aseprite', 'Aseprite']] as [SaveAs, string][])
                    .map(([as, label]) => ({label, onClick: () => {
                        flushEditors();
                        const costume = targetById(targetId)?.getCostumes?.()[index];
                        openCostume(costume).then(doc => saveDoc(doc, costume.name, as)).catch((e: Error) => toast.error(e.message));
                    }})))
            }] : []),
            ...(cloudBackpack() ? [{
                label: t('添加到云背包'),
                onClick: () => addToBackpack(async () => [await costumeUpload(targetId, index)])
            }] : []),
            {
                label: t('改为独立副本'),
                icon: <LuCopyPlus size={14} />,
                hint: fork ? t('共用 {uses} 处', {uses}) : t('没有共用'),
                disabled: !fork,
                onClick: () => fork?.()
            },
            ...groupItems((groups.get(index) ?? []).map(lv => lv.path)),
            {
                label: t('删除'),
                icon: <LuTrash2 size={14} />,
                hint: 'Delete',
                border: true,
                dangerous: true,
                onClick: () => {
                    try {
                        removeAt(index);
                    } catch (err) {
                        toast.error((err as Error).message);
                    }
                }
            }
        ];
    };

    /** 右键一个文件夹卡片，或者面包屑上的一段。 */
    const folderMenu = (folder: string): ContextMenuItem[] => {
        const n = folderCounts.get(folder) ?? 0;
        return [
            {
                label: t('打开'),
                icon: <LuFolder size={14} />,
                hint: t('{n} 张', {n}),
                onClick: () => enter(folder)
            },
            {
                label: t('重命名…'),
                icon: <LuPencil size={14} />,
                onClick: () => renameFolder(folder)
            },
            {
                label: t('新建子文件夹'),
                icon: <LuFolderPlus size={14} />,
                onClick: () => newFolder(folder)
            },
            {
                label: t('移出到上一层'),
                icon: <LuCornerLeftUp size={14} />,
                // 已经在最外面的文件夹没有「上一层」可去。
                disabled: !folderParent(folder),
                onClick: () =>
                    moveFolder(targetId, folder, folderParent(folderParent(folder)))
            },
            {
                label: t('删除文件夹'),
                icon: <LuTrash2 size={14} />,
                hint: n ? t('里面的移到上一层') : undefined,
                border: true,
                onClick: () => dissolveFolder(folder)
            },
            {
                label: t('连里面的 {n} 张一起删', {n}),
                icon: <LuTrash2 size={14} />,
                disabled: !n,
                dangerous: true,
                onClick: () => purgeFolder(folder)
            }
        ];
    };

    /** 右键空白处：站在这一层能做什么。 */
    const blankMenu = (paths: string[] = []): ContextMenuItem[] => [
        ...addItems(),
        {
            label: t('裁掉此角色全部造型的空白'),
            icon: <LuCrop size={14} />,
            disabled: !canEdit('edit.costumes') || !targetById(targetId)?.getCostumes?.().length,
            onClick: () => {
                const all: {id?: string | number | null}[] = targetById(targetId)?.getCostumes?.() ?? [];
                runEdit(all.filter(c => c.id !== undefined && c.id !== null).map(c => String(c.id)), {kind: 'trim'});
            }
        },
        {
            label: t('新建文件夹'),
            icon: <LuFolderPlus size={14} />,
            border: true,
            onClick: () => newFolder(path)
        },
        {
            label: t('返回上一层'),
            icon: <LuCornerLeftUp size={14} />,
            disabled: !path,
            onClick: () => enter(folderParent(path))
        },
        /*
         * 站在某个文件夹里时，「这个文件夹本身」的操作也放进来。
         *
         * 进去之后想给它改名却要先退出去、在一排格子里找到那一格再右键，是这套
         * 界面里最没道理的一段路。
         */
        ...(path ? [
            {
                label: t('重命名「{p}」', {p: folderBase(path)}),
                icon: <LuPencil size={14} />,
                border: true,
                onClick: () => renameFolder(path)
            },
            {
                label: t('删除「{p}」', {p: folderBase(path)}),
                icon: <LuTrash2 size={14} />,
                hint: t('里面的移到上一层'),
                onClick: () => dissolveFolder(path)
            }
        ] : []),
        ...groupItems(paths)
    ];

    /** 片段标签上的右键。按名字认出来的片段没有存档，删不掉，造型在它就在。 */
    const clipMenu = (e: React.MouseEvent, item: (typeof clips)[number]): void => {
        const target = targetById(targetId);
        if (!target) {
            return;
        }
        openMenu(e, [
            {
                label: t('重命名'),
                icon: <LuPencil size={14} />,
                disabled: !canClip,
                onClick: () => setAsking({title: t('重命名'), initial: item.clip.name, ok: name => {
                    const taken = docFor(target, item.objectId)?.clips.map(c => c.name) ?? [];
                    setClipName(renameClip(target, item.objectId, item.clip, name, taken));
                }})
            },
            {
                label: t('删除片段'),
                icon: <LuTrash2 size={14} />,
                hint: item.clip.auto ? t('按造型名自动识别') : t('造型保留'),
                disabled: !canClip || item.clip.auto,
                dangerous: true,
                onClick: () => removeClip(target, item.objectId, item.clip)
            }
        ]);
    };

    /* ---- 键盘、滚轮 -------------------------------------------------------- */

    /** 上一帧、下一帧：选着片段时在片段里走，循环的首尾相接。 */
    const step = (by: 1 | -1): void => {
        const list = (active ? active.frames : shownList).map(c => c.index);
        if (!list.length) {
            return;
        }
        halt();
        const at = list.indexOf(shown);
        const next = at < 0 ? 0 : active && looping ? (at + by + list.length) % list.length : Math.min(list.length - 1, Math.max(0, at + by));
        onSelect(list[next]);
    };
    const frameKeys = useRef<Record<string, () => void>>({});
    frameKeys.current = {prev: () => step(-1), next: () => step(1), play: () => (playing ? stop() : play()), onion: onToggleOnion, duplicate: duplicateFrame};
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            const combo = comboOf(e);
            const id = combo && Object.keys(frameKeys.current).find(key => comboFor(`paint.frame.${key}`) === combo);
            if (id && ownsPaintKey(shell.current?.closest<HTMLElement>('.paint-panel') ?? null, e, false)) {
                e.preventDefault();
                e.stopPropagation();
                frameKeys.current[id]();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, []);
    const hint = (text: string, id: string): string => `${text}  ${readable(comboFor(`paint.frame.${id}`))}`;

    const toggle = (): void => {
        if (!collapsed) {
            stop();
        }
        setSidePanel('frames', collapsed);
    };

    /*
     * Delete 删掉当前这一帧。
     *
     * 挂在造型条上而不是 window 上：画布那边 Delete 是删选中的图形，两个都听就会
     * 在画画时顺手把整张造型删了。造型条自己能聚焦（tabIndex），焦点在它身上才算数。
     */
    const onTrackKey = (e: React.KeyboardEvent): void => {
        const cmd = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        // Esc 先放下多选，再按一次才是回上一层。
        if (e.key === 'Escape' && picked.length) {
            e.preventDefault();
            setPicked([]);
            return;
        }
        if (e.key === 'Escape' && path) {
            e.preventDefault();
            enter(folderParent(path));
            return;
        }
        if (cmd && key === 'a') {
            e.preventDefault();
            setPicked(shownList.map(c => c.id).filter((id): id is string => id !== null));
            return;
        }
        /*
         * Ctrl+C / Ctrl+V 复制粘贴造型（#803），用角色栏那份剪贴板（files/clipboard）：
         * 在这里复制的造型也能粘到角色栏里的别的角色，反过来也一样。画板那边在造型条上
         * 让开这两个键，也不把系统剪贴板里的图往画布上落。
         */
        if (cmd && !e.shiftKey && !e.altKey && key === 'c') {
            e.preventDefault();
            const item = pickedItems.length === 1 ? pickedItems[0] : costumes.find(c => c.index === shown);
            if (item) {
                copyTo({what: 'asset', kind: 'costume', targetId, assetName: item.rawName, name: item.name});
                toast.success(t('已复制 {name}', {name: item.name}));
            }
            return;
        }
        if (cmd && !e.shiftKey && !e.altKey && key === 'v') {
            e.preventDefault();
            // 平铺时没有「这一层」，跟当前这张落在同一个文件夹。
            const folder = flat ? (costumes.find(c => c.index === shown)?.folder ?? '') : path;
            const place = {targetId, kind: 'costume' as const, folder};
            if (!canPasteInto(place)) {
                return;
            }
            const before = new Set(listAssets(targetId, 'costume').map(c => c.id));
            costumeChange(targetId, t('粘贴'), () => pasteInto(place), selected)
                .then(() => {
                    engine.vm.emitTargetsUpdate?.();
                    const made = listAssets(targetId, 'costume').find(c => !before.has(c.id));
                    if (made) {
                        onSelect(made.index);
                    }
                })
                .catch((err: Error) => toast.error(err.message));
            return;
        }
        // Ctrl+Z 不在这里：画板先收到（同一块面板），由它决定撤画板的一步还是撤批量
        // 修改（见 CostumeEditor 的 undoAny）。
        if (e.key !== 'Delete' && e.key !== 'Backspace') {
            return;
        }
        e.preventDefault();
        if (pickedItems.length) {
            removeMany(pickedItems);
            return;
        }
        // 在补间组里按 Delete，删的是这一张；要删整组用右键菜单。
        try {
            removeAt(shown);
        } catch (err) {
            toast.error((err as Error).message);
        }
    };

    /*
     * 滚轮直接横向滚。
     *
     * 造型条是一条横的，而滚轮给的是 deltaY —— 不转成横向的话，鼠标停在它上面滚
     * 什么都不会动（它没有纵向可滚的余量），得按住 Shift 才行。这条是专门用来
     * 翻帧的，翻帧不该还要另一只手。
     *
     * 用原生监听而不是 React 的 onWheel：React 把 wheel 注册成 passive 的，
     * 里面调 preventDefault 不生效，控制台还会报一句警告。
     */
    const track = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = track.current;
        if (!el) {
            return undefined;
        }
        const onWheel = (e: WheelEvent): void => {
            // 已经是横向滚动（触控板横扫、或按了 Shift）就让浏览器自己处理。
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                return;
            }
            const max = el.scrollWidth - el.clientWidth;
            if (max <= 0) {
                return;
            }
            const next = Math.max(0, Math.min(max, el.scrollLeft + e.deltaY));
            if (next !== el.scrollLeft) {
                // 只有真的滚得动才拦下来，滚到头时把事件让回给外面的滚动容器。
                e.preventDefault();
                el.scrollLeft = next;
            }
        };
        el.addEventListener('wheel', onWheel, {passive: false});
        return () => el.removeEventListener('wheel', onWheel);
    }, []);

    /**
     * 拖上边缘改高度。
     *
     * 面板贴着底边往上长，所以往上拖 = 变高。拖动中直接改 DOM 上那个变量、不走
     * state：一格一格重画上百个格子的话手感立刻就没了；松手才落一次账。
     */
    const grip = (e: React.PointerEvent<HTMLDivElement>): void => {
        const el = shell.current;
        if (!el) {
            return;
        }
        // 不 preventDefault：那会把随后的 dblclick 一起掐掉，而双击是复位的路。
        // 拖动中不该选中文字，靠 .p2-tl-grip 的 user-select: none 挡。
        const bar = e.currentTarget;
        bar.setPointerCapture(e.pointerId);
        const fromY = e.clientY;
        const fromH = trackNow;
        let at = fromH;
        const move = (ev: PointerEvent): void => {
            at = clampTrack(fromH + (fromY - ev.clientY) / ui, roomH);
            dragH.current = at;
            el.style.setProperty('--p2-tl-track-h', `${at * ui}px`);
        };
        const up = (): void => {
            dragH.current = null;
            bar.removeEventListener('pointermove', move);
            bar.removeEventListener('pointerup', up);
            bar.removeEventListener('pointercancel', up);
            setTrackH(at);
            writeTrackH(at);
        };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
        bar.addEventListener('pointercancel', up);
    };

    /** 双击把手回到默认高度 —— 拖歪了不用一点点试回来。 */
    const resetH = (): void => {
        setTrackH(TRACK_DEFAULT);
        writeTrackH(TRACK_DEFAULT);
    };

    /* ---- 画 --------------------------------------------------------------- */

    /** 一个子文件夹的卡片：跟造型格一样大，文件夹图标 + 名字 + 里面几张。 */
    const folderCard = (folder: string, at: number): React.ReactNode => {
        const n = folderCounts.get(folder) ?? 0;
        return (
            <div
                key={`${viewKey}:f:${folder}`}
                className={`p2-tl-folder${dropInto === folder ? ' is-over' : ''}${
                    dragFolder === folder ? ' is-dragging' : ''}`}
                style={stagger(at)}
                role="button"
                tabIndex={-1}
                title={t('{p}（{n} 张）', {p: folderLabel(folderBase(folder)), n})}
                draggable
                onClick={() => enter(folder)}
                onContextMenu={e => openMenu(e, folderMenu(folder))}
                onDragStart={e => {
                    setDragFolder(folder);
                    e.dataTransfer.effectAllowed = 'move';
                    // 不设的话 Firefox 不认这是一次拖拽。
                    e.dataTransfer.setData('text/plain', folder);
                }}
                onDragEnd={endDrag}
                {...dropTarget(folder)}
            >
                <span className="p2-tl-folder-art">
                    <FileIcon folder="closed" />
                    <em>{n}</em>
                </span>
                <span className="p2-tl-num"><b>{folderLabel(folderBase(folder))}</b></span>
            </div>
        );
    };

    return (
        <>
            <FrameTimelineShell ref={shell} collapsed={collapsed} title={noun} count={costumes.length}
                onToggle={toggle} onAdd={e => openMenuUnder(e.currentTarget, addItems())}
                addTitle={t('添加{noun}', {noun})}
                style={{['--p2-tl-track-h' as string]: `${(dragH.current ?? trackNow) * ui}px`}}
                grip={<div className="p2-tl-grip" role="separator" aria-orientation="horizontal"
                    title={t('拖动调整高度，双击复位')} onPointerDown={grip} onDoubleClick={resetH} />}>
                    <div className="p2-tl-controls">
                        <div className="p2-tl-cluster">
                            {playing ? (
                                <button
                                    type="button"
                                    className="p2-tl-play is-on"
                                    title={t('停止')}
                                    onClick={stop}
                                ><LuSquare size={16} /></button>
                            ) : (
                                <button
                                    type="button"
                                    className="p2-tl-play"
                                    title={hint(active ? t('播放片段') : t('播放此行'), 'play')}
                                    disabled={sequence.length < 2}
                                    onClick={play}
                                ><LuPlay size={16} /></button>
                            )}
                            {/* 整框能左右拖着改值；跟属性栏那些数字框同一个东西。 */}
                            <NumberField
                                title={t('每秒帧数（可拖动调整）')}
                                value={speed}
                                disabled={Boolean(active) && !canClip}
                                min={FPS_MIN}
                                max={FPS_MAX}
                                scale={0.2}
                                suffix="fps"
                                onChange={n => (active ? saveClip({fps: n}) : setFps(n))}
                            />
                            <button
                                type="button"
                                className={`p2-tl-toggle${looping ? ' is-on' : ''}`}
                                title={active ? t('{now}，点一下换下一种', {now: t(LOOP_NAME[mode])}) : t('循环播放')}
                                disabled={Boolean(active) && !canClip}
                                onClick={() => (active ?
                                    saveClip({loop: LOOPS[(LOOPS.findIndex(l => l.value === mode) + 1) % LOOPS.length].value}) :
                                    setLoop(v => !v))}
                            >{LOOPS.find(l => l.value === (active ? mode : 'loop'))?.label}</button>
                            {active ? <NumberField
                                title={t('当前帧停留几拍')}
                                value={active.frames.find(c => c.index === shown)?.d ?? null}
                                disabled={!canClip || playing || !active.frames.some(c => c.index === shown)}
                                min={0.5}
                                max={60}
                                step={0.5}
                                scale={0.1}
                                suffix={t('拍')}
                                onChange={n => {
                                    const here = costumeKey(targetById(targetId)?.getCostumes()[shown]);
                                    saveFrames(frames => frames.map(frame => (frame.costume === here ? {...frame, d: Math.max(0.5, Math.round(n * 2) / 2)} : frame)));
                                }}
                            /> : null}
                            <button
                                type="button"
                                className={`p2-tl-toggle${onion ? ' is-on' : ''}`}
                                title={hint(t('洋葱皮：半透明显示前后帧'), 'onion')}
                                onClick={onToggleOnion}
                            ><LuLayers size={15} /></button>
                            <button
                                type="button"
                                className={`p2-tl-toggle is-more${skinning ? ' is-on' : ''}`}
                                title={t('洋葱皮设置')}
                                onClick={e => {
                                    const box = e.currentTarget.getBoundingClientRect();
                                    setSkinning(skinning ? null : {x: box.right + 8, y: box.top - 6});
                                }}
                            ><LuChevronDown size={13} /></button>
                        </div>

                        <div className="p2-tl-cluster">
                            <button
                                type="button"
                                className="p2-tl-toggle"
                                title={hint(t('复制当前{noun}', {noun}), 'duplicate')}
                                onClick={duplicateFrame}
                            ><LuCopyPlus size={15} /></button>
                            <NumberField
                                title={t('插入的过渡帧数（可拖动调整）')}
                                value={prefs.count}
                                min={1}
                                max={30}
                                scale={0.1}
                                suffix={t('张')}
                                onChange={v => setTweenPrefs({count: v})}
                            />
                            <button
                                type="button"
                                className="p2-tl-text"
                                title={t('在当前帧与右侧一帧之间补间')}
                                disabled={!canTween}
                                onClick={tween}
                            >{tweening ? t('补间…') : t('补间')}</button>
                            {/* 缓动、出现方式、配对门槛那一套都在这里面。 */}
                            <button
                                type="button"
                                className={`p2-tl-toggle${tweenPanel ? ' is-on' : ''}`}
                                title={t('补间设置')}
                                onClick={e => {
                                    const box = (e.currentTarget as HTMLElement)
                                        .getBoundingClientRect();
                                    // 往左上开：这块面板比按钮宽得多，造型条又贴着底。
                                    setTweenPanel(tweenPanel
                                        ? null
                                        : {x: box.right + 8, y: box.top - 6});
                                }}
                            ><LuSettings2 size={15} /></button>
                        </div>

                        <button
                            type="button"
                            className="p2-tl-text p2-tl-export"
                            title={active ? t('把片段导出为动图、精灵图或视频') : t('把这一行导出为动图、精灵图或视频')}
                            disabled={exporting || shownList.length === 0}
                            onClick={e => openMenuUnder(e.currentTarget, exportItems())}
                        ><LuDownload size={14} />{exporting ? t('导出…') : t('导出')}</button>
                        <span className="p2-tl-count">
                            {shownPos < 0 ? '–' : shownPos + 1}<i>/</i>{shownList.length}
                        </span>
                    </div>
                    {/*
                      * 面包屑 + 新建文件夹 + 平铺。
                      *
                      * 每一段都是**落点**：把一张造型拖到上一层的名字上就是搬出去。
                      * 平铺开着的时候这一行会淡下去 —— 那时看的是整个角色，路径只
                      * 说明「新加的东西会落在哪」。
                      */}
                    <div className={`p2-tl-nav${flat ? ' is-flat' : ''}`}>
                        <div className="p2-tl-crumbs">
                            {crumbs.map((c, i) => (
                                <React.Fragment key={c.at || '/'}>
                                    {i ? <span className="p2-tl-crumb-sep">›</span> : null}
                                    <button
                                        type="button"
                                        className={`p2-tl-crumb${
                                            !flat && c.at === path ? ' is-here' : ''}${
                                            dropInto === c.at ? ' is-over' : ''}`}
                                        title={c.label}
                                        onClick={() => enter(c.at)}
                                        onContextMenu={e => openMenu(
                                            e, c.at ? folderMenu(c.at) : blankMenu()
                                        )}
                                        {...dropTarget(c.at)}
                                    >{c.label}</button>
                                </React.Fragment>
                            ))}
                        </div>
                        {clips.length ? (
                            <div className="p2-tl-clips" role="group" aria-label={t('动画片段')}>
                                {clips.map(item => <button
                                    key={item.clip.name}
                                    type="button"
                                    className={`p2-tl-clip${item === active ? ' is-on' : ''}`}
                                    aria-pressed={item === active}
                                    title={t('{name}：{n} 帧，每秒 {fps} 帧', {name: item.clip.name, n: item.frames.length, fps: item.clip.fps})}
                                    onClick={() => {
                                        halt();
                                        setClipName(item === active ? null : item.clip.name);
                                        if (item !== active && !item.frames.some(c => c.index === selected)) {
                                            onSelect(item.frames[0].index);
                                        }
                                    }}
                                    onContextMenu={e => clipMenu(e, item)}
                                >{item.clip.name}</button>)}
                            </div>
                        ) : null}
                        {/*
                          * 挑了两张以上才出现：说一声挑了几张，点它就是这一批的菜单（跟
                          * 右键挑中的格子一样），× 放下多选。平时不占地方。
                          */}
                        {pickedItems.length > 1 ? (
                            <span className="p2-tl-picked">
                                <button
                                    type="button"
                                    className="p2-tl-picked-n"
                                    title={t('对所选项…')}
                                    onClick={e => openMenuUnder(
                                        e.currentTarget as HTMLElement, manyMenu(pickedItems))}
                                >{t('已选 {n} 张', {n: pickedItems.length})}</button>
                                <button
                                    type="button"
                                    className="p2-tl-picked-trim"
                                    title={t('裁掉所选造型四周透明的空白，造型在舞台上的位置不变')}
                                    disabled={!canEdit('edit.costumes')}
                                    onClick={() => runEdit(
                                        pickedItems.map(item => item.id).filter((id): id is string => id !== null),
                                        {kind: 'trim'}
                                    )}
                                ><LuCrop size={12} />{t('裁掉空白')}</button>
                                <button
                                    type="button"
                                    className="p2-tl-picked-x"
                                    title={t('取消多选  Esc')}
                                    aria-label={t('取消多选')}
                                    onClick={() => setPicked([])}
                                ><LuX size={12} /></button>
                            </span>
                        ) : null}
                        {/*
                          * 当前这张被别的角色共用：说一声，顺手给一条分开的路。
                          * 分开之后画板里的改动只落在这个角色上，不用每次保存再问。
                          */}
                        {currentUses > 1 && meta.get(selected)?.id ? (
                            <button
                                type="button"
                                className="p2-tl-fork"
                                title={t('其他角色也在使用此图；改为独立副本后，修改只影响当前角色')}
                                onClick={() => {
                                    const itemId = meta.get(selected)?.id;
                                    if (itemId) {
                                        forkUsage(targetId, 'costume', itemId);
                                    }
                                }}
                            >{t('共用 {currentUses} 处 · 改为独立副本', {currentUses})}</button>
                        ) : null}
                        <button
                            type="button"
                            className="p2-tl-nav-btn"
                            title={t('用数值或预设位置设置当前造型、所选造型或全部造型的旋转中心')}
                            disabled={!currentId || !canEdit('edit.costumes')}
                            onClick={() => {
                                if (!currentId) return;
                                const ids = pickedItems.map(c => c.id).filter((id): id is string => id !== null);
                                if (ids.length > 1) {
                                    setCenterRequest({targetId, referenceId: currentId, selectedIds: ids, scope: 'selected'});
                                } else {
                                    setCenterRequest({targetId, referenceId: currentId});
                                }
                            }}
                        ><LuCrosshair size={13} />{t('旋转中心')}</button>
                        <button
                            type="button"
                            className="p2-tl-nav-btn"
                            onClick={() => newFolder(path)}
                        ><LuFolderPlus size={13} />{t('新建文件夹')}</button>
                        <button
                            type="button"
                            className={`p2-tl-nav-btn${flat ? ' is-on' : ''}`}
                            title={t('不分文件夹，显示此角色的全部造型')}
                            onClick={() => {
                                halt();
                                setFlat(v => !v);
                            }}
                        ><LuLayoutGrid size={13} />{t('平铺')}</button>
                    </div>
                    {/* 文件夹卡片在前，造型格在后。 */}
                    <div className="p2-tl-track-wrap">
                        <div
                            className={`p2-tl-track${
                                dropInto !== null && dropInto === path ? ' is-over' : ''}`}
                            ref={track}
                            tabIndex={0}
                            onKeyDown={onTrackKey}
                            /*
                             * 造型条自己也收拖放，专为「放到最末尾」。
                             *
                             * 最后一格右边那片空白不属于任何格子，落在那儿时格子的
                             * onDragOver 根本不会触发 —— 这正是「拖到最后放不进去、
                             * 只能到倒数第二」的原因。
                             */
                            onDragOver={e => {
                                if ((e.target as HTMLElement)
                                    .closest?.('.p2-tl-cell, .p2-tl-folder')) {
                                    return;
                                }
                                const effect = acceptDrag(e);
                                if (!effect) {
                                    return;
                                }
                                e.preventDefault();
                                e.dataTransfer.dropEffect = effect;
                                setDropInto(null);
                                const cells = [...e.currentTarget
                                    .querySelectorAll('.p2-tl-cell')] as HTMLElement[];
                                const last = cells[cells.length - 1];
                                if (last && e.clientX > last.getBoundingClientRect().right) {
                                    setDragGap(shownList.length);
                                } else if (!last) {
                                    // 一格都没有（空文件夹）：只能放在开头。
                                    setDragGap(0);
                                }
                            }}
                            onDrop={e => {
                                const lib = readLibraryDrop(e);
                                if (lib) {
                                    e.preventDefault();
                                    dropLibrary(
                                        libEntryIdsOf(lib, 'image'), dragGap ?? shownList.length);
                                    endDrag();
                                    return;
                                }
                                const asset = dragFrom === null ? readAssetDrop(e) : null;
                                if (asset) {
                                    e.preventDefault();
                                    dropAsset(asset, dragGap ?? shownList.length);
                                    endDrag();
                                    return;
                                }
                                if (dragFrom === null || dragGap === null) {
                                    return;
                                }
                                e.preventDefault();
                                reorder(dragFrom, dropAt(dragFrom, dragGap));
                                endDrag();
                            }}
                            onDragLeave={e => {
                                // 真的离开整条才清，掠过格子之间的缝不算。
                                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                    setDragGap(null);
                                    setLibOver(false);
                                    setCopyOver(false);
                                }
                            }}
                            onContextMenu={e => {
                                /*
                                 * 右键落在格子或文件夹卡片上时由它们自己处理；走到这里
                                 * 说明点的是它们之间那道缝，或者右边的空白。
                                 *
                                 * 组框是 pointer-events: none 的（它盖在格子上，能点才怪），
                                 * 所以不能靠 elementFromPoint 认它 —— 改成量横坐标：夹在
                                 * 同一组的两格中间，就算落在这一组身上。这正是「对着一组
                                 * 右键」最自然的地方。
                                 */
                                if ((e.target as HTMLElement)
                                    .closest?.('.p2-tl-cell, .p2-tl-folder')) {
                                    return;
                                }
                                const x = e.clientX;
                                let hit: string[] = [];
                                const cells = [...e.currentTarget
                                    .querySelectorAll('.p2-tl-cell')] as HTMLElement[];
                                for (let i = 0; i + 1 < cells.length; i++) {
                                    const a = cells[i].getBoundingClientRect();
                                    const b = cells[i + 1].getBoundingClientRect();
                                    if (x < a.right || x > b.left) {
                                        continue;
                                    }
                                    // 缝两边共同所在的那几层，就是这道缝属于的组。
                                    const ga = groups.get(shownList[i]?.index ?? -1) ?? [];
                                    const gb = groups.get(shownList[i + 1]?.index ?? -1) ?? [];
                                    hit = ga
                                        .filter((lv, k) => gb[k]?.path === lv.path)
                                        .map(lv => lv.path);
                                    break;
                                }
                                openMenu(e, blankMenu(hit));
                            }}
                        >
                            {childFolders.map(folderCard)}
                            {shownList.map((c, pos) => {
                                const g = groups.get(c.index);
                                return (
                                    <button
                                        type="button"
                                        key={`${viewKey}:${c.index}`}
                                        className={`p2-tl-cell${
                                            c.index === shown ? ' is-current' : ''}${
                                            c.id && picked.includes(c.id) ? ' is-picked' : ''}${
                                            dragGap === pos ? ' is-drop-before' : ''}${
                                            dragGap === pos + 1 && pos === shownList.length - 1
                                                ? ' is-drop-after' : ''}${
                                            dragFrom === c.index ? ' is-dragging' : ''}${
                                            g ? ' is-tween' : ''}${
                                            active && !active.frames.some(x => x.index === c.index) ? ' is-out' : ''}`}
                                        style={stagger(childFolders.length + pos)}
                                        title={g
                                            ? `${c.name}\n补间组：${
                                                g.map(x => folderBase(x.path)).join(' › ')
                                            }\n（右键可删除整组）`
                                            : c.name}
                                        draggable
                                        onClick={e => {
                                            // 舞台会在点击后让按钮失焦。把焦点交给稳定的造型条，
                                            // 切换或删除缩略图后，复制、粘贴和删除仍归这一条。
                                            if (e.detail) track.current?.focus({preventScroll: true});
                                            stop();
                                            // Ctrl / Shift 只是挑，不换画板里开着的那张。
                                            if (e.ctrlKey || e.metaKey) {
                                                togglePick(c);
                                                return;
                                            }
                                            if (e.shiftKey) {
                                                rangePick(c);
                                                return;
                                            }
                                            setPicked([]);
                                            pickAnchor.current = c.id;
                                            onSelect(c.index);
                                        }}
                                        onContextMenu={e => cellMenu(e, c)}
                                        onDragStart={e => {
                                            setDragFrom(c.index);
                                            /*
                                             * 落到别的角色是复制，落回自己这条是重排。
                                             * 只写 'move' 的话，落点把 dropEffect 设成
                                             * 'copy' 会被浏览器判成 'none' —— 光标是禁止
                                             * 标记，drop 根本不派发。
                                             */
                                            e.dataTransfer.effectAllowed = 'copyMove';
                                            // 不设的话 Firefox 不认这是一次拖拽。
                                            e.dataTransfer.setData('text/plain', String(c.index));
                                            // 资源面板的左树按这个载荷把这格所属的条目挪进
                                            // 文件夹；角色列表用的是同一个形状。
                                            startAssetDrag(e, {
                                                kind: 'costume',
                                                fromTargetId: targetId,
                                                index: c.index,
                                                name: c.name
                                            });
                                        }}
                                        onDragOver={e => {
                                            const effect = acceptDrag(e);
                                            if (!effect) {
                                                return;
                                            }
                                            e.preventDefault();
                                            e.dataTransfer.dropEffect = effect;
                                            setDropInto(null);
                                            // 指针在这一格左半边就是插它前面，右半边插后面。
                                            const box = e.currentTarget.getBoundingClientRect();
                                            const after = e.clientX > box.left + (box.width / 2);
                                            setDragGap(after ? pos + 1 : pos);
                                        }}
                                        onDrop={e => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            const lib = readLibraryDrop(e);
                                            if (lib) {
                                                dropLibrary(
                                                    libEntryIdsOf(lib, 'image'), dragGap ?? pos);
                                            } else if (dragFrom !== null && dragGap !== null) {
                                                reorder(dragFrom, dropAt(dragFrom, dragGap));
                                            } else if (dragFrom === null) {
                                                const asset = readAssetDrop(e);
                                                if (asset) {
                                                    dropAsset(asset, dragGap ?? pos);
                                                }
                                            }
                                            endDrag();
                                        }}
                                        onDragEnd={endDrag}
                                    >
                                        {/*
                                          * 补间组的框，一层一个。
                                          *
                                          * 嵌套要能看出是「套在里面」，所以外层的框必须连续地
                                          * 跨过内层那几格 —— 每格只画自己最内层那一个的话，
                                          * 外层的框在内层处就断了，看上去是被切开而不是嵌套。
                                          *
                                          * 各层**等高**，上下边正好重叠：越深越矮的话，一条帧
                                          * 里嵌套深浅不同的格子高度参差，整条会随层数长高。层级
                                          * 改由左右缩进 + 蓝白交替底色表达（见 paint.css）。
                                          */}
                                        {g ? g.map(lv => (
                                            <span
                                                key={lv.path}
                                                className={`p2-tl-box is-l${lv.level % 2}${
                                                    lv.first ? ' is-first' : ''}${
                                                    lv.last ? ' is-last' : ''}`}
                                                style={{
                                                    /*
                                                     * 内层在**同一个固定高度内**上下各缩 2px。
                                                     *
                                                     * 完全等高的话，组中间那些格子三层左右也一样
                                                     * 宽，后画的把先画的整个盖住，只看得见最内层
                                                     * 那一色 —— 层数就完全看不出来了。缩这 2px
                                                     * 让外层从上下露出一条边，而整条帧的高度仍由
                                                     * 最外层定死，不随嵌套变高。
                                                     */
                                                    top: -7 + (lv.level * 2),
                                                    bottom: 12 + (lv.level * 2),
                                                    // 只有组的两头往里收，中间格子铺满整格 ——
                                                    // 这样相邻两格的框首尾相接，缝里没有断痕。
                                                    left: lv.first ? lv.level * 4 : undefined,
                                                    right: lv.last ? lv.level * 4 : undefined
                                                }}
                                            />
                                        )) : null}
                                        {/*
                                          * 鼠标放上去才出现的那颗 ⋮。
                                          *
                                          * 右键菜单一直有，但「右键」这件事得先知道才用得上；
                                          * 角色列表和资源面板的每一行都有这颗点，造型这条也该有。
                                          * 是 span 不是 button：整格本身就是一个 button，按钮
                                          * 里再套按钮不合法。
                                          */}
                                        <span
                                            className="p2-tl-dots"
                                            role="button"
                                            aria-label={t('更多')}
                                            title={t('更多')}
                                            onPointerDown={e => e.stopPropagation()}
                                            onClick={e => {
                                                e.stopPropagation();
                                                cellMenu(e, c);
                                            }}
                                        >⋮</span>
                                        <FrameThumbnail asset={c.asset} index={c.index} name={c.name}
                                            badge={<>
                                                <LinkBadge libraryId={meta.get(c.index)?.libraryId ?? null} />
                                                {(active?.frames.find(x => x.index === c.index)?.d ?? 1) === 1 ? null :
                                                    <span className="p2-tl-beats">×{active?.frames.find(x => x.index === c.index)?.d}</span>}
                                                {meta.get(c.index)?.bitmap ? <span className="p2-tl-kind" title={t('位图造型')} aria-label={t('位图造型')}><LuBrush /></span> : null}
                                                {meta.get(c.index)?.solid ? <span className="p2-tl-kind" title={t('立体造型')} aria-label={t('立体造型')}><LuBox /></span> : null}
                                            </>} />
                                    </button>
                                );
                            })}
                            {/* 空文件夹也要能待着，说一句它是空的，别让人以为坏了。 */}
                            {!childFolders.length && !shownList.length ? (
                                <span className="p2-tl-empty">
                                    {t('此文件夹中尚无{noun}。可从右上角添加，或从别处拖入。', {noun})}
                                </span>
                            ) : null}
                        </div>
                        {/* 拖过来的东西松手会发生什么，说清楚。 */}
                        {libOver || copyOver ? (
                            <span className="p2-tl-drop-hint">
                                {copyOver ? t('复制到 {targetName}', {targetName}) : t('添加到 {targetName}', {targetName})}
                            </span>
                        ) : null}
                    </div>
            </FrameTimelineShell>

            <input
                ref={file}
                type="file"
                accept={`image/svg+xml,image/png,image/jpeg,image/bmp,image/gif,video/mp4,video/webm,${DRAWING_ACCEPT}${isStage ? '' : `,${MODEL_ACCEPT}`}`}
                multiple
                hidden
                onChange={e => {
                    const chosen = [...(e.target.files ?? [])];
                    e.target.value = '';
                    const plans: Awaited<ReturnType<typeof drawingCostumes>>[] = [];
                    // 模型先来：和它一起选的贴图、材质归它，剩下的图片才各成一张造型
                    const models = isStage ? [] : chosen.filter(isModelFile);
                    const taken = new Set<File>(models.length ? chosen.filter(f => /\.mtl$/i.test(f.name)) : []);
                    addInto(() => [...models, ...chosen.filter(f => !models.includes(f))].reduce(
                        (chain, f) => chain.then(
                            () => (taken.has(f) ? undefined : isDrawingFile(f) ? drawingCostumes(f).then(async plan => {
                                plans.push(plan);
                                for (const made of plan.costumes) {
                                    // eslint-disable-next-line no-await-in-loop
                                    await engine.vm.addCostume(made.md5, made, targetId);
                                }
                            }) : models.includes(f) ? importModel(f, targetId, chosen.map(one => ({file: one, folder: ''}))).then(used => used.forEach(one => taken.add(one))) : uploadCostume(f, targetId).then(() => undefined))
                        ),
                        Promise.resolve() as Promise<void>
                    ), () => {
                        const target = targetById(targetId);
                        if (!target || isStage) {
                            return;
                        }
                        // 动画文件的标签和每帧时长：写成动画片段。
                        for (const {costumes: made, clips: plan} of plans) {
                            const doc = plan.length ? docFor(target, objectIdOfCostume(target, costumeKey(made[0]))) : null;
                            if (doc) {
                                writeClips(target, doc.objectId, reconcile(doc, plan.map(({name, fps: rate, loop: how, frames}) => ({
                                    name, key: '', fps: rate, loop: how, frames: frames.map(frame => ({costume: costumeKey(made[frame.src]), d: frame.d}))
                                }))), t('导入动画'));
                            }
                        }
                    });
                }}
            />

            {/* 缓动、出现方式、配对门槛、命名，全在这块面板里。 */}
            {tweenPanel ? (
                <TweenSettings
                    at={tweenPanel}
                    prefs={prefs}
                    onClose={() => setTweenPanel(null)}
                />
            ) : null}

            {skinning ? <OnionSettings at={skinning} onClose={() => setSkinning(null)} /> : null}

            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}

            {centerRequest && centerRequest.targetId === targetId ? (
                <RotationCenterDialog request={centerRequest} onClose={() => setCenterRequest(null)} />
            ) : null}

            {numbers ? (
                <BatchNumbers
                    kind={numbers.kind}
                    at={numbers.at}
                    onApply={edit => {
                        const ids = numbers.ids;
                        setNumbers(null);
                        runEdit(ids, edit);
                    }}
                    onClose={() => setNumbers(null)}
                />
            ) : null}

            {recolour ? (
                <ReplaceColour
                    at={recolour.at}
                    colours={recolour.colours}
                    scopes={[
                        {
                            value: 'some',
                            label: recolour.ids.length > 1
                                ? t('选中的 {n} 张', {n: recolour.ids.length})
                                : t('这一张')
                        },
                        {value: 'all', label: t('全部 {n} 张', {n: costumes.length})}
                    ]}
                    scope={recolour.scope}
                    onScope={scope => setRecolour(now => (now ? {...now, scope} : now))}
                    onApply={swap => {
                        const ids = recolour.scope === 'all'
                            ? costumes.map(c => c.id).filter((id): id is string => id !== null)
                            : recolour.ids;
                        setRecolour(null);
                        runEdit(ids, {kind: 'recolour', swap});
                    }}
                    onClose={() => setRecolour(null)}
                />
            ) : null}

            {asking ? (
                <NameDialog
                    title={asking.title}
                    initial={asking.initial}
                    onOk={name => {
                        asking.ok(name);
                        setAsking(null);
                    }}
                    onCancel={() => setAsking(null)}
                />
            ) : null}

            {picking ? (
                <LibraryPicker
                    title={t('选择一个{noun}', {noun})}
                    items={isStage ? BACKDROPS : COSTUMES}
                    showThumbnails
                    onPick={(item: LibraryItem) => {
                        setPicking(false);
                        addInto(() =>
                            (isStage ? addBackdropFromLibrary : addCostumeFromLibrary)(
                                item, targetId
                            ));
                    }}
                    onClose={() => setPicking(false)}
                />
            ) : null}

            {/* 作品自己的资源库；加进来的是**引用**，改一处别处跟着变。 */}
            {libPicking ? (
                <LibraryPick
                    type="image"
                    targetId={targetId}
                    folder={path}
                    onClose={() => setLibPicking(false)}
                    onPicked={r => onSelect(r.index)}
                />
            ) : null}
        </>
    );
};

export default Timeline;
