import React, {
    useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore
} from 'react';
import {LuChevronLeft, LuMaximize, LuMinus, LuPlus, LuRedo2, LuUndo2} from 'react-icons/lu';
import {engine} from '@/vm/engine';
import {useSettings} from '@/settings';
import {
    Doc, Fill, RasterMedia, clearTextCache, emptyDoc, findNode, localBounds, matrixTo, nodeLabel, updateNode
} from '../model/doc';
import {editFills} from '../model/commands';
import {stageRect} from '../model/snap';
import {selectionBounds} from '../model/transform';
import {useCanvasTheme, useRulers, useStageFrame} from './canvasPrefs';
import Rulers from './Rulers';
import Scrollbars from './Scrollbars';
import {penCursor} from './penCursor';
import {useThemeRevision} from '@/theme';
import {docBounds} from '../model/doc';
import {Rect, Vec, apply, scaleOf, vec} from '../model/geom';
import {readSVG} from '../io/svgIn';
import {writeSVG} from '../io/svgOut';
import {prepareTextFonts} from '../io/fontEmbed';
import {imageDataOf, plainBitmap, plainMedia} from '../io/bitmapOut';
import {gifInfo, mediaBytesOf, mediaKindOfCostume, videoPosterOf, VIDEO_COSTUME_MIME} from '@/vm/mediaCostume';
import {draw, paintTheme} from '../render/render';
import {drawOverlay} from '../render/overlay';
import {gradientRig} from '../render/gradientHandles';
import {MAX_ZOOM, MIN_ZOOM, Viewport, fit, toDocument, toScreen, viewportOf, zoomBy, zoomOf} from '../render/viewport';
import Canvas from './Canvas';
import Tools, {CurrentColour, SHAPE_TOOLS} from './Tools';
import BitmapTools, {bitmapCombo, transformKey} from './BitmapTools';
import BitmapRail from './BitmapRail';
import BrushCursor from './BrushCursor';
import PickLoupe, {Peek, peekPixels} from './PickLoupe';
import MeasurementPanel from './MeasurementPanel';
import ContextBar, {ContextSlots} from './ContextBar';
import FreeTransformPanel from './FreeTransformPanel';
import ShapeBuilderPanel from './ShapeBuilderPanel';
import PaintBar, {BucketBar, PenBar, ShapeBar} from './PaintBar';
import Design from './Design';
import TextEditor from './TextEditor';
import ContextMenu, {type Item as MenuItem} from './ContextMenu';
import SharedMenu from '@/ui/ContextMenu';
import {splitGifCostume} from '@/paint/splitGif';
import Drawer from './Drawer';
import Hold from './Hold';
import {installInstantTips} from '@/ui/instantTips';
import Layers from './Layers';
import ComponentsPanel, {COMPONENT_MIME} from './ComponentsPanel';
import {Component, components, hydrate} from './components';
import {asCtrl, comboFor, comboOf, idsForCombo} from '@/ui/keymap';
import {register} from './transfer';
import {ASK_TEXT_TO_PATH, useEditor} from './useEditor';
import {BrushKind, brushSpec} from './brushes';
import {ConfirmDialog} from './bits';
import {onSidePanelsChanged, setSidePanel, sidePanels} from '@/paint/panelPrefs';
import {toast} from '@/ui/toast';
import ChoiceDialog from '@/ui/ChoiceDialog';
import {presetShare} from '@/library/session';
import {getScenesSnapshot} from '@/scenes/useScenes';
import {
    batchAtBoundary, batchHot, canRedoBatch, canUndoBatch, clearCostumeRedo, coolBatch, onBatchHistory, redoBatch, undoBatch
} from '@/paint/batchCostumes';
import {onFlushRequest, onHistoryPosition, onPendingEdits} from './editorSync';
import {focusPaintSurface, isPaintTextInput, ownsPaintKey} from './keyboard';
import ReplaceColour from './ReplaceColour';
import {docPalette, normalised, pixelPalette, topColours} from '../model/replaceColour';
import {canEdit, collabSync, inCollab} from '@/collab/session';
import {MediaSession, openPaint} from '@/collab/sync/media';
import {collabActive, heldByOthers, onCollabActive, onLivePeers, registerSurface, reportHolding, surfaceMoved} from '@/collab/surfaces';
import {setPaintLocks} from './useEditor';
import './paint2.css';
import {onUiScale, uiScale} from '@/ui/uiScale';
import {t as i18nT} from '@/i18n';
import {createFile, currentFiles, freeName} from '@/files/gandiFiles';
import {canEditMedia, mediaFileOf, readMediaBytes, writeMediaBytes} from '@/files/mediaSource';
import {useImageSource, imageSource, registerMediaLeaveGuard, registerMediaDirty, openCostumeMedia,
    useMediaExternalRevision, clearMediaExternalRevision, mediaExternalRevision} from '@/files/mediaOpen';
import {decodeGif, encodeGif, lerpGifFrame, type GifDocument, type GifFrame} from '@/files/gifFrames';
import {remapGifTweenGroups, removeGifGroupMetadata, type GifTweenGroup} from '@/paint/gifTweenGroups';
import {encodeImageDoc, hasExtraLayers, rasterizeImageDoc} from '@/files/imageFiles';
import {askChoice} from '@/ui/askChoice';
import {loadImageDoc} from '@/files/imageDoc';
import {mimeOf} from '@/files/mediaTypes';

/**
 * The new editor, wired to a costume.
 *
 * Opening reads the costume's SVG into a document; saving writes it back and
 * hands it to the VM, which re-renders the sprite on the stage. Between those
 * two the editor knows nothing about Scratch at all, which is deliberate --
 * everything below this file works on documents.
 *
 * Saving is not a button. Scratch has never had one for costumes and it would
 * be a strange thing to add: what is on the canvas *is* the costume. So an
 * edit settles for a moment and is then written through.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** How long after the last edit the costume is written back. */
const SETTLE_MS = 400;

/** 编辑过程中最多隔多久把文档推给舞台看一次；见 preview。 */
const PREVIEW_MS = 100;
/**
 * 两次预览之间至少隔上一次耗时的这么多倍。
 *
 * 一次预览（序列化整张造型、交给渲染器解析）跟着造型的复杂度涨：小造型一两毫秒，上千条路径
 * 的要二三十毫秒，舞台随后还要再栅格化一遍。照 100ms 一次推，复杂造型拖动时主线程有小半被
 * 舞台占去，画布就跟不上手。按耗时拉开间隔，预览最多占主线程八分之一左右；小造型照旧 100ms。
 */
const PREVIEW_COST_RATIO = 8;
/** 上一张预览交给渲染器之后最多等它这么久，见 holdPreview。 */
const PREVIEW_STALL_MS = 2000;

/**
 * 文档现在是哪张造型。
 *
 * 记 `costume.id` 不记序号：资源面板可以在别的面板里删掉前面一张、往中间插一
 * 张，序号一挪，防抖着的那次保存就写到别人头上去了。VM 按 id 找（`updateSvgById`），
 * 找不到会说「造型已被删除」。
 *
 * `share` 是「这张图被好几处共用时，改动怎么落」：`'all'` 全部更新，`'fork'`
 * 只改这个角色，`null` 还没问（只有一处在用时也一直是 null，反正没区别）。
 * 从资源面板「在画板中打开」进来的预置成 `'all'`（`library/session` 的 `presetShare`）。
 */
interface Loaded {
    targetId: string;
    costumeId: string;
    share: 'all' | 'fork' | null;
}

/** 三选一对话框要说的话。 */
interface ShareChoice {
    /** 别处还有几处在用。 */
    others: number;
    entry: string;
    /** 最多列三处，`角色 · 用法名`，别的场景带场景名。 */
    shown: string[];
}

const costumeById = (where: Loaded): Any =>
    (engine.vm.runtime.getTargetById(where.targetId) ??
        engine.vm.runtime.scenes?.getTargetInAnyScene?.(where.targetId))?.getCostumeById?.(where.costumeId) ?? null;

/**
 * 解析好的造型文档，留着下次用。
 *
 * 造型页是块面板，切走就整个卸载、切回来重新挂载（见 dock）。每次重来都要把 SVG
 * 重新解析一遍、位图重新解码一遍，于是「点一下造型页」总有一段空窗 —— 而这一段
 * 里画布是空的，用户看见的就是「先没有、再有」。
 *
 * 可这活是纯函数：同一份资源、同一个旋转中心，解析出来的文档一模一样。所以按资源
 * 指纹存一份，切回来当场就位，连 loading 都不用进。
 *
 * 存的是不可变文档（编辑一律产出新文档，见 model/commands），所以拿到的绝不会是
 * 被人改过的那一份；改完保存后 assetId 变了，指纹跟着变，也不会读到旧的。
 *
 * 上限十二张：一个角色常见的造型数就是这个量级，再多就是在别处翻过一遍，留着
 * 不如让位 —— 位图文档带着解码好的 Image，不是没有重量的东西。
 */
const DOC_CACHE_MAX = 12;
const docCache = new Map<string, Doc>();

/** 资源指纹：这几样一样，解析结果就一样。没有 assetId 的（刚建出来还没落盘）不存。 */
const docKey = (costume: Any): string | null => {
    const assetId = typeof costume.assetId === 'string' ? costume.assetId : null;
    if (!assetId) {
        return null;
    }
    return [
        assetId, costume.dataFormat,
        costume.rotationCenterX ?? 0, costume.rotationCenterY ?? 0,
        costume.bitmapResolution ?? 1
    ].join('|');
};

const cachedDoc = (key: string | null): Doc | null => {
    const hit = key ? docCache.get(key) : undefined;
    if (!hit || !key) {
        return null;
    }
    // 取到就挪到队尾：淘汰的永远是最久没碰过的那张。
    docCache.delete(key);
    docCache.set(key, hit);
    return hit;
};

const keepDoc = (key: string | null, doc: Doc): void => {
    if (!key) {
        return;
    }
    docCache.delete(key);
    docCache.set(key, doc);
    while (docCache.size > DOC_CACHE_MAX) {
        const oldest = docCache.keys().next().value;
        if (oldest === undefined) {
            return;
        }
        docCache.delete(oldest);
    }
};

/**
 * 把这一个用法从共用条目上分出去。
 *
 * 只有一处在用时 VM 什么都不做，所以不用先查引用数；失败只提示，不阻断保存 ——
 * 保存本身默认就是「有别人在用就分叉」，VM 那边兜底。
 */
const forkNow = (where: Loaded): void => {
    try {
        engine.vm.forkCostumeUse?.(where.targetId, where.costumeId);
    } catch (err) {
        toast.error((err as Error).message);
    }
};

/** 一张洋葱皮虚影:相邻造型的图 + 它的旋转中心(造型自己的坐标)。 */
export interface OnionGhost {
    url: string;
    rcx: number;
    rcy: number;
    /** 它的 bitmapResolution：位图一像素在舞台上只有 1/res 格，矢量是 1。 */
    res: number;
    /** 图落在造型坐标里的哪块：矢量是 viewBox（图的左上角是 viewBox 原点，不是 (0,0)）；位图 null，就是 (0,0) 起、一像素一格。 */
    box: {x: number; y: number; width: number; height: number} | null;
    /** 'prev' 画在前一帧,'next' 后一帧 —— 只用来给点提示色。 */
    side: 'prev' | 'next';
}

/**
 * 这一下按键对应哪个工具。
 *
 * 键位归设置里那张表管（`ui/keymap`），这里只做翻译：给定前缀（矢量 / 位图），
 * 查出这一下按的是哪个工具，没有就返回 null。带修饰键的一律不算 —— 工具键都是
 * 光秃秃一个字母，Ctrl+B 是别的意思。
 */
/**
 * 像素模式里各工具的系统光标。
 *
 * 画笔、橡皮、铅笔不用系统光标 —— 指针处画的是笔尖那个圈（BrushCursor），再叠
 * 一个箭头就是两个指针。
 */
const bitmapCursor = (tool: string): string => {
    // 取色也不要：放大镜正中那一格就是指针（PickLoupe）。
    if (tool === 'brush' || tool === 'eraser' || tool === 'pencil' || tool === 'pick') {
        return 'none';
    }
    if (tool === 'move') {
        return 'move';
    }
    return 'crosshair';
};

const VEC_TOOLS = new Set([
    'select', 'node', 'pen', 'pencil', 'brush', 'eraser',
    'rect', 'ellipse', 'line', 'polygon', 'star', 'bitmap',
    'text', 'eyedropper', 'fill'
]);

const paintTool = (e: KeyboardEvent, prefix: 'paint.vec' | 'paint.bmp'): string | null => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
        return null;
    }
    const combo = comboOf(e);
    if (!combo) {
        return null;
    }
    const hit = idsForCombo(combo).find(id => id.startsWith(`${prefix}.`));
    return hit ? hit.slice(prefix.length + 1) : null;
};

/**
 * Frame-structure edits on an open GIF file, as seen by the timeline in PaintPanel.
 *
 * The frames themselves live in PaintPanel's `gifDocument`, but every index-keyed cache
 * that decides "is this frame edited, and with which document" lives here (see
 * fileFrameDocs / filePristineFrames / dirtyFrameIndices). Moving an index without moving
 * those caches would silently attach one frame's drawing to another, so the operations
 * have to run where the caches are and report back the selection the timeline should show.
 *
 * Each op returns the frame index the caller should select, or null when nothing happened.
 */
export interface GifFrameOps {
    dissolveGroup: (id: string) => void;
    removeGroup: (id: string) => Promise<number | null>;
    /** Rasterize the current edited sequence without saving or modifying editor state. */
    snapshot: () => Promise<GifDocument>;
    /** Copy frame `at` in behind itself; selection stays on the original. */
    duplicate: (at: number) => Promise<number | null>;
    /** Move frame `at` one step left (-1) or right (+1); selection follows the frame. */
    move: (at: number, dir: -1 | 1) => Promise<number | null>;
    /** Drop frame `at`; selection clamps onto whatever slides into its place. */
    remove: (at: number) => Promise<number | null>;
    /** Morph frame `at` into frame `at+1` over `count` inserted frames. */
    tween: (at: number, count: number, ease: (t: number) => number) => Promise<number | null>;
}

/**
 * 工具栏那条轨道（工具 + 缩放组）宽度不够放一行时换紧凑的一档：按钮收窄、间距收紧。
 *
 * 不收的话缩放组先折到第二行，压在画布上；笔记本上把图层和属性栏都打开就是这样。
 * 比的是「100% 界面时的像素」：工具栏一行在 100% 时约 800 宽，紧凑后约 640。
 */
const LANE_ROOMY = 810;

const useLaneTight = (lane: React.RefObject<HTMLDivElement | null>): boolean => {
    const [tight, setTight] = useState(false);
    useEffect(() => {
        const el = lane.current;
        if (!el) return undefined;
        const check = (): void => setTight(el.clientWidth / uiScale() < LANE_ROOMY);
        const ro = new ResizeObserver(check);
        ro.observe(el);
        const off = onUiScale(check);
        return () => {
            ro.disconnect();
            off();
        };
    }, [lane]);
    return tight;
};

const CostumeEditor: React.FC<{
    targetId: string | null;
    /** Only the unpinned panel may consume global media files and own their leave guard. */
    followMedia?: boolean;
    index: number;
    compactTools: boolean;
    onSelectionChange: (selected: boolean) => void;
    inspectorPin: React.ReactNode;
    onionUrls?: OnionGhost[] | null;
    /**
     * 造型条在播放：把这一帧整个盖在画布上，别的什么都不动。
     *
     * 播放是预览不是编辑，所以编辑器手里的文档、撤销栈、像素模式一概不换 ——
     * 换了的话，位图和矢量混着放的角色每帧都要进出一次像素模式，整条工具栏
     * 一秒装拆八回。
     */
    previewFrame?: OnionGhost | null;
    fileFrame?: number;
    /**
     * 帧序列被结构性改动过（复制/排序/删除/补间）。
     *
     * 删掉「当前这张」时选中的下标可能一动不动，可它底下的帧已经换了一张 ——
     * 只看 fileFrame 的话装载不会重跑，画布会一直留着被删掉的那张。
     */
    fileFrameTick?: number;
    gifDocument?: GifDocument | null;
    onFileFrames?: (doc: GifDocument | null) => void;
    onGifGroups?: (groups: GifTweenGroup[]) => void;
    saveFileRequest?: number;
    onFileDirty?: (dirty: boolean) => void;
    /** Registered so the GIF timeline can restructure frames without losing per-frame edits. */
    gifOpsRef?: {current: GifFrameOps | null};
}> = ({
    targetId, followMedia = false, index, onionUrls, previewFrame = null, fileFrame = 0, fileFrameTick = 0, gifDocument, onFileFrames,
    saveFileRequest, onFileDirty, gifOpsRef, onGifGroups, compactTools, onSelectionChange, inspectorPin
}) => {
    const editor = useEditor();
    const globalImageSource = useImageSource();
    const fileSource = followMedia ? globalImageSource : null;
    const externalRevision = useMediaExternalRevision('image');
    const sourceRef = useRef(fileSource);
    sourceRef.current = fileSource;
    const fileFrames = useRef<GifDocument | null>(null);
    const fileFrameDocs = useRef(new Map<number, Doc>());
    const filePristine = useRef<Doc | null>(null);
    /** File canvas dimensions belong to the source, not its mutable/reorderable raster layers. */
    const filePixelSize = useRef<{width: number; height: number} | null>(null);
    const filePristineFrames = useRef(new Map<number, Doc>());
    const fileDirty = useRef(false);
    const dirtyFrameIndices = useRef(new Set<number>());
    const fileIdentity = useRef<string | null>(null);
    const fileIndex = useRef(0);
    const fileSaving = useRef(false);
    const fileDirtyAt = useRef(0);
    const lastSaveRequest = useRef(saveFileRequest);
    const gifMetaDirtyRef = useRef(false);
    const previousGifDoc = useRef<GifDocument | null | undefined>(undefined);
    /** 最近一次提交的帧序列；栅格化要跑一会儿，落地时按它拿最新的延时。 */
    const gifDocRef = useRef<GifDocument | null>(null);
    /** 画布里现在那份文档是从哪张帧像素解出来的；用来认出「其实不用重载」。 */
    const fileLoadedImage = useRef<ImageData | null>(null);
    /** 一次只允许一个结构改动在跑，见 restructureGif。 */
    const gifBusy = useRef(false);
    const gifGroups = useRef<GifTweenGroup[]>([]);
    const gifGroupSerial = useRef(0);
    const publishGifGroups = (groups: GifTweenGroup[]): void => { gifGroups.current = groups; onGifGroups?.(groups); };
    useEffect(() => {
        if (previousGifDoc.current && gifDocument && previousGifDoc.current !== gifDocument &&
            fileIdentity.current) {
            gifMetaDirtyRef.current = true;
            fileDirty.current = true;
            fileDirtyAt.current += 1;
            onFileDirty?.(true);
        }
        previousGifDoc.current = gifDocument;
        gifDocRef.current = gifDocument ?? null;
    }, [gifDocument, fileSource?.id]);

    /**
     * 帧序列的结构性改动：复制、排序、删除、补间（GIF 文件的「帧视图」）。
     *
     * 帧像素在 PaintPanel 手里（`gifDocument`），但「哪一帧改过、改成了哪份文档」
     * 这三本按**下标**索引的账在这里（fileFrameDocs / filePristineFrames /
     * dirtyFrameIndices）。只挪数组不挪账，下一帧就会拿到别人的画 —— 所以这些操作
     * 必须在有账的地方做，做完再把应该选中的下标报回去。
     *
     * `gifBusy` 挡住并发：两下点得快的话第二次会拿同一份下标算重排，账就串了。
     * `fileIdentity` 用来防栅格化的那口气里文件被切走 —— 切走了就作废，别把上一个
     * 文件的帧结构写进新文件。
     */
    const restructureGif = async (
        build: (prev: GifDocument) => Promise<{
            frames: GifFrame[]; indexMap: Map<number, number>; selection: number;
            added?: number[]; inheritAt?: number; tweenGroup?: number[];
        } | null>
    ): Promise<number | null> => {
        // 保存正在跑：它手里的帧是开跑时抓的快照，这会儿改结构会把它顶掉（缓存已经按
        // 新结构重排，帧却退回旧的，下一帧就可能拿到别人的画）。存完再点，一样的结果。
        if (gifBusy.current || fileSaving.current) return null;
        gifBusy.current = true;
        try {
            const before = gifDocRef.current ?? fileFrames.current;
            if (!before) return null;
            const startedIdentity = fileIdentity.current;
            const plan = await build(before);
            if (!plan || fileIdentity.current !== startedIdentity) return null;
            const fresh = gifDocRef.current ?? before;
            // 栅格化那口气里只有改延时能动到这里（并发重排已被挡住），长度对不上就作废。
            if (fresh.frames.length !== before.frames.length) return null;
            const remapDocs = (m: Map<number, Doc>): Map<number, Doc> => {
                const next = new Map<number, Doc>();
                for (const [k, v] of m) {
                    const to = plan.indexMap.get(k);
                    if (to !== undefined) next.set(to, v);
                }
                return next;
            };
            fileFrameDocs.current = remapDocs(fileFrameDocs.current);
            filePristineFrames.current = remapDocs(filePristineFrames.current);
            const dirty = new Set<number>();
            for (const k of dirtyFrameIndices.current) {
                const to = plan.indexMap.get(k);
                if (to !== undefined) dirty.add(to);
            }
            dirtyFrameIndices.current = dirty;
            const self = plan.indexMap.get(fileIndex.current);
            if (self !== undefined) fileIndex.current = self;
            /*
             * 等栅格化那口气里改过的延时，补到对应的新下标上。
             *
             * 不能直接按下标拿 fresh 的延时：结构已经变了，新插出来的那几帧在 fresh 里
             * 占的是**别的帧**的位置（实测复制第一帧会把 260ms 抄给复制品）。diff 出来
             * 的才是真改过的，再经 indexMap 落到它现在的位置；没改过的帧用计划里的延时，
             * 新帧自然保留自己算好的那个。
             */
            const editedDelays = new Map<number, number>();
            before.frames.forEach((frame, i) => {
                const now = fresh.frames[i];
                if (!now || now.delayMs === frame.delayMs) return;
                const to = plan.indexMap.get(i);
                if (to !== undefined) editedDelays.set(to, now.delayMs);
            });
            const next: GifDocument = {
                ...fresh,
                frames: plan.frames.map((frame, i) => ({
                    image: frame.image,
                    delayMs: editedDelays.get(i) ?? frame.delayMs
                }))
            };
            fileFrames.current = next;
            const groups = remapGifTweenGroups(gifGroups.current, plan.indexMap, plan.added, plan.inheritAt);
            if (plan.tweenGroup) groups.push({id: String(++gifGroupSerial.current), frames: plan.tweenGroup});
            publishGifGroups(groups);
            // 交给上面那个 effect 标脏：改结构和改延时一样，存了才作数。
            onFileFrames?.(next);
            return plan.selection;
        } finally {
            gifBusy.current = false;
        }
    };

    /** 这一帧现在长什么样：改过的现栅格化编辑器里的文档，没改过的直接用解码出来的整帧。 */
    const gifFrameImage = async (at: number, doc: GifDocument): Promise<ImageData> => {
        const src = doc.frames[at];
        if (!src) throw new Error(i18nT('此帧已不在文件中'));
        const edited = dirtyFrameIndices.current.has(at) ? fileFrameDocs.current.get(at) : null;
        // 未编辑的帧只读，多个帧共享同一份像素是安全的（encodeGif 只读它）。
        return edited ? rasterizeImageDoc(edited, doc.width, doc.height) : src.image;
    };

    useEffect(() => {
        if (!gifOpsRef) return undefined;
        const ops: GifFrameOps = {
            dissolveGroup: id => {
                if (!gifBusy.current && !fileSaving.current) publishGifGroups(removeGifGroupMetadata(gifGroups.current, id));
            },
            removeGroup: id => restructureGif(async prev => {
                const group = gifGroups.current.find(g => g.id === id);
                if (!group || group.frames.length >= prev.frames.length) return null;
                const removed = new Set(group.frames);
                const frames = prev.frames.filter((_, at) => !removed.has(at));
                const indexMap = new Map<number, number>(); let next = 0;
                prev.frames.forEach((_, at) => { if (!removed.has(at)) indexMap.set(at, next++); });
                return {frames, indexMap, selection: Math.max(0, Math.min(group.frames[0] - 1, frames.length - 1))};
            }),
            snapshot: async () => {
                const source = sourceRef.current;
                const sequence = gifDocRef.current ?? fileFrames.current;
                if (!source || !sequence || gifBusy.current || fileSaving.current ||
                    !filePristine.current) throw new Error(i18nT('正在打开…'));
                const identity = fileIdentity.current;
                const dirtyAt = fileDirtyAt.current;
                // Copy the document ledger synchronously; rasterization must not consult a later edit.
                const docs = new Map(fileFrameDocs.current);
                if (editor.doc !== filePristine.current) docs.set(fileIndex.current, editor.doc);
                const dirtyFrames = new Set(dirtyFrameIndices.current);
                if (editor.doc !== filePristine.current) dirtyFrames.add(fileIndex.current);
                const frames = await Promise.all(sequence.frames.map(async (frame, at) => ({
                    delayMs: frame.delayMs,
                    image: dirtyFrames.has(at) && docs.has(at) ?
                        await rasterizeImageDoc(docs.get(at) as Doc, sequence.width, sequence.height) : frame.image
                })));
                if (sourceRef.current !== source || imageSource() !== source ||
                    fileIdentity.current !== identity || fileDirtyAt.current !== dirtyAt || gifBusy.current ||
                    (gifDocRef.current ?? fileFrames.current) !== sequence) {
                    throw new Error(i18nT('此帧已不在文件中'));
                }
                return {...sequence, frames};
            },
            duplicate: at => restructureGif(async prev => {
                if (at < 0 || at >= prev.frames.length) return null;
                const src = prev.frames[at];
                const frames = [...prev.frames];
                frames.splice(at + 1, 0, {image: await gifFrameImage(at, prev), delayMs: src.delayMs});
                const indexMap = new Map<number, number>();
                prev.frames.forEach((_, i) => indexMap.set(i, i <= at ? i : i + 1));
                // 复制出来的是新的一帧，选中的还留在原帧上。
                return {frames, indexMap, selection: at, added: [at + 1], inheritAt: at};
            }),
            move: (at, dir) => restructureGif(async prev => {
                const to = at + dir;
                if (at < 0 || at >= prev.frames.length || to < 0 || to >= prev.frames.length) return null;
                const frames = [...prev.frames];
                frames.splice(to, 0, frames.splice(at, 1)[0]);
                const indexMap = new Map<number, number>();
                prev.frames.forEach((_, i) => indexMap.set(i, i === at ? to : (i === to ? at : i)));
                // 选中跟着这一帧走。
                return {frames, indexMap, selection: to};
            }),
            remove: at => restructureGif(async prev => {
                if (prev.frames.length <= 1 || at < 0 || at >= prev.frames.length) return null;
                const frames = prev.frames.filter((_, i) => i !== at);
                const indexMap = new Map<number, number>();
                prev.frames.forEach((_, i) => { if (i !== at) indexMap.set(i, i < at ? i : i - 1); });
                // 删的是当前这张：选中落到滑上来接位的那一张。
                return {frames, indexMap, selection: Math.min(at, frames.length - 1)};
            }),
            tween: (at, count, ease) => restructureGif(async prev => {
                const n = Math.max(1, Math.round(count));
                if (at < 0 || at + 1 >= prev.frames.length) return null;
                const a = await gifFrameImage(at, prev);
                const b = await gifFrameImage(at + 1, prev);
                // 过渡帧各按两帧延时的平均值显示；每帧的延时都能单独再改。
                const delayMs = Math.max(10, Math.round((prev.frames[at].delayMs + prev.frames[at + 1].delayMs) / 2));
                const inserted: GifFrame[] = [];
                for (let i = 1; i <= n; i++) {
                    inserted.push({image: lerpGifFrame(a, b, ease(i / (n + 1))), delayMs});
                }
                const frames = [...prev.frames];
                frames.splice(at + 1, 0, ...inserted);
                const indexMap = new Map<number, number>();
                prev.frames.forEach((_, i) => indexMap.set(i, i <= at ? i : i + n));
                // Only generated frames belong to this group; source endpoints stay outside.
                const added = inserted.map((_, i) => at + i + 1);
                return {frames, indexMap, selection: at, added, inheritAt: at, tweenGroup: added};
            })
        };
        gifOpsRef.current = ops;
        return () => {
            if (gifOpsRef.current === ops) gifOpsRef.current = null;
        };
    });
    // 覆盖层的颜色要跟画布底色走,不是跟应用主题 —— 深蓝的选择框压在浅底上才看得见。
    const {theme} = useCanvasTheme();
    // 主题里任何一个颜色变了都重画覆盖层，不只是明暗。
    const rev = useThemeRevision();
    const {shown: stageShown} = useStageFrame();
    const {on: rulersOn} = useRulers();
    const host = useRef<HTMLDivElement>(null);
    // 全局只装一次，只管 data-instant-tips 范围里的控件
    useEffect(installInstantTips, []);
    const lane = useRef<HTMLDivElement>(null);
    const laneTight = useLaneTight(lane);
    const [loading, setLoading] = useState(true);
    const [problem, setProblem] = useState<string | null>(null);
    /** 右键菜单开在哪儿，页面坐标；null 是没开。 */
    const [menuAt, setMenuAt] = useState<{x: number; y: number} | null>(null);
    /* 缩放读数：点一下改成输入框，右键出常用倍数。 */
    const [zoomEdit, setZoomEdit] = useState<string | null>(null);
    const [zoomMenu, setZoomMenu] = useState<{x: number; y: number} | null>(null);
    /*
     * 左侧图层抽屉开着没有；默认收起，用户点过就记住。见 paint/panelPrefs。
     *
     * 跟右边属性栏、下面的序列帧同一套：打开画板先给一整块画布，三边只留把手。
     */
    const panels = useSyncExternalStore(onSidePanelsChanged, sidePanels);
    const layersOff = !panels.layers;
    const {hoverExpand, paintNudgeStep} = useSettings();
    // PaintPanel 用同一份开合状态摆放属性栏和造型条。加选、换选不改变开合。
    const hasSelection = editor.selection.length > 0;
    useEffect(() => {
        onSelectionChange(hasSelection);
    }, [hasSelection, onSelectionChange]);
    /*
     * Which costume the document currently *is*.
     *
     * Saving compares against this rather than against the props, so a save
     * that is still settling when the user switches costume writes to the
     * costume it came from -- not to the one now open.
     */
    const loaded = useRef<Loaded | null>(null);
    /*
     * 现在开着哪张造型，作为 effect 的依赖。不能直接读 loaded.current：它在装载回调里改，
     * 改的那一下不触发渲染，读到的永远慢一拍，协作会话就一直开不起来。
     */
    const [collabKey, setCollabKey] = useState('');
    /* 进 / 出协作：编辑器可能早就开着，要跟着开关会话、指针 */
    const [collabOn, setCollabOn] = useState(collabActive());
    const [surfaceRetry, setSurfaceRetry] = useState(0);
    useEffect(() => onCollabActive(() => setCollabOn(collabActive())), []);
    const dirty = useRef(false);
    const timer = useRef(0);
    /**
     * 正在往 VM 写。
     *
     * `updateSvgById` 在调用内就同步发 `TARGET_COSTUME_CHANGED`，也就是在我们自己
     * 的 save 栈里；订阅那边靠这个认出「这一下是我写的」，不然每次保存都会把文档
     * 重装一遍，撤销栈和选区全丢。
     */
    const writing = useRef(false);
    /** 上一次写进去之后这张造型的 assetId；事件报的和它一样就不是别人改的。 */
    const lastWritten = useRef<string | null>(null);
    /** 三选一开着没有。开着的时候 save 直接回头，改动留在文档里等答案。 */
    const choiceOpen = useRef(false);
    const [choice, setChoice] = useState<ShareChoice | null>(null);
    /** 别处改了这张图（资源库替换、传播）而文档是干净的：重读一次。 */
    const [reloadTick, setReloadTick] = useState(0);
    /**
     * 刚装载进来的那份文档。
     *
     * `editor.reset(doc)` 和 `setLoading(false)` 在同一次渲染里落地，于是「文档变了」
     * 那个 effect 在装载完成时也会跑一次 —— 不认出它，每打开一张造型就会在 400ms
     * 后把它原样写回 VM：重新序列化一遍 md5 就变了，共用的条目会被当成改动分叉。
     */
    const pristine = useRef<Doc | null>(null);
    /**
     * 上一次存进造型的是哪份文档，以及那时打开的是哪一份（`pristine`）。
     *
     * 「文档就是刚打开的那份」平时等于「没有改动」。可是画了一笔、存下去了、再撤销回来，
     * 文档又是刚打开的那份，造型里存的却是带着那一笔的 —— 这时不存，画板和舞台就对不上了。
     * 只在 `from` 还是当前这份 `pristine` 时作数：换了造型，上一张的记录自然作废。
     */
    const savedAs = useRef<{from: Doc | null; doc: Doc} | null>(null);

    /*
     * 洋葱皮的相邻帧图,按 url 缓存;加载完 bump 一下让画布重绘。
     * 这些图只读、不进文档,画在 overlay 里当虚影。
     */
    const onionImgs = useRef(new Map<string, HTMLImageElement>());
    const [onionTick, setOnionTick] = useState(0);
    useEffect(() => {
        // 播放预览用的也是同一张图表：同一张造型翻回来时不用再解一遍码。
        for (const ghost of [...(onionUrls ?? []), ...(previewFrame ? [previewFrame] : [])]) {
            if (!onionImgs.current.has(ghost.url)) {
                const img = new Image();
                img.onload = () => setOnionTick(t => t + 1);
                img.src = ghost.url;
                onionImgs.current.set(ghost.url, img);
            }
        }
    }, [onionUrls, previewFrame]);

    const costumeOf = useCallback(() => {
        if (!targetId || fileSource) {
            return null;
        }
        const target = (engine.vm.runtime.getTargetById(targetId) ??
            engine.vm.runtime.scenes?.getTargetInAnyScene?.(targetId)) as Any;
        return target?.getCostumes?.()[index] ?? null;
    }, [targetId, index, fileSource]);

    /* Loading ------------------------------------------------------------ */

    /*
     * 换造型时让旋转中心继续待在屏幕上同一处。
     *
     * 每张造型的 SVG 都把 viewBox 收紧到自己那块画上，而旋转中心是从 viewBox 左上角
     * 量起的 —— 所以一张抬了手、一张踢了腿，两者的中心在各自的文档坐标里就不在
     * 同一个地方。相机不动地切过去，舌台框和角色就一跳一跳。
     *
     * 旋转中心才是各帧真正的共同锚点（洋葱皮就是按它对齐的，舞台上也是它定位的），
     * 所以换帧时把相机平移一下，让新中心落在旧中心刚才那个屏幕位置上。
     */
    /*
     * 这一刻的文档和视口，给异步回调用。
     *
     * 装载是异步的（readSVG、解码位图），回调里闭包住的 `editor.view` 是发起那一次
     * 渲染时的：相机在这中间被 poseCamera 摆好过的话，拿旧视口一算就把摆好的相机
     * 盖回了 100% 原点 —— 从资源面板「在画板中打开」进来的造型因此整个落在画布左上角
     * 外面，画布上一片空。
     */
    const latest = useRef({doc: editor.doc, view: editor.view});
    latest.current = {doc: editor.doc, view: editor.view};
    const keepCentrePut = useCallback((next: Doc) => {
        // 相机还没对过内容就没有「屏幕上同一处」可守，交给 poseCamera 去对。
        if (!fittedOnce.current) {
            return;
        }
        const before = latest.current.doc.rotationCentre;
        const after = next.rotationCentre;
        if (!before || !after) {
            return;
        }
        const dx = after.x - before.x;
        const dy = after.y - before.y;
        if (dx === 0 && dy === 0) {
            return;
        }
        // 文档里往右挪了 dx，屏幕上就要往左拉回 dx * 缩放。
        const m = latest.current.view.matrix;
        editor.setView(viewportOf({
            ...m,
            e: m.e - ((m.a * dx) + (m.c * dy)),
            f: m.f - ((m.b * dx) + (m.d * dy))
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /**
     * 装载后记下「现在是哪张」。
     *
     * 从资源面板「在画板中打开」进来的那张，预置为全部更新（`presetShare` 读即删）。
     */
    const arrive = useCallback((costume: Any) => {
        const costumeId = String(costume.id);
        loaded.current = {
            targetId: targetId as string,
            costumeId,
            share: presetShare.take(costumeId)
        };
        lastWritten.current = typeof costume.assetId === 'string' ? costume.assetId : null;
        dirty.current = false;
        setCollabKey(`${targetId}/${costumeId}`);
    }, [targetId]);

    useEffect(() => {
        let cancelled = false;
        /*
         * 换造型之前先把上一张的改动落地。
         *
         * 防抖那 400ms 里切走的话，那几笔就永远丢了；而三选一还没答的那张，
         * 按「只改这个角色」处理（对别的角色无损）再存。
         */
        // Flush the previous role document before replacing loaded.current with a file.
        leaveRef.current();
        if (fileSource) {
            setProblem(null);
            loaded.current = null;
            setCollabKey('');
            const file = mediaFileOf(fileSource.id);
            const bytes = readMediaBytes(fileSource.id);
            if (!file || !bytes) {
                filePixelSize.current = null;
                filePristine.current = null;
                setProblem(i18nT('图片文件已被删除'));
                setLoading(false);
                return;
            }
            const loadCurrent = (): boolean => !cancelled && sourceRef.current === fileSource &&
                imageSource() === fileSource && readMediaBytes(file.id) === bytes;
            const key = `${fileSource.id}:${fileSource.revision}`;
            if (fileIdentity.current !== key) {
                fileIdentity.current = key;
                publishGifGroups([]);
                filePixelSize.current = null;
                fileFrameDocs.current.clear();
                filePristineFrames.current.clear();
                dirtyFrameIndices.current.clear();
                fileFrames.current = null;
                fileLoadedImage.current = null;
                filePristine.current = null;
                fileDirty.current = false;
                gifMetaDirtyRef.current = false;
                onFileDirty?.(false);
                onFileFrames?.(null);
            }
            const ext = file.dataFormat.toLowerCase();
            /*
             * 重排/复制/删除之后选中的还是同一张（或者同一张只是换了下标）：按帧存的
             * 账已经跟着重排过了，画布里那份就是它 —— 别再 reset，白丢一次撤销栈，
             * 还会闪一下 loading。换了一帧、或者这一帧还没建过文档，照常走下面。
             */
            if (ext === 'gif') {
                const current = fileFrames.current;
                const at = current ? Math.max(0, Math.min(fileFrame, current.frames.length - 1)) : -1;
                const sameIndex = at >= 0 && at === fileIndex.current;
                const cached = sameIndex ? fileFrameDocs.current.get(at) : null;
                // 改过：画布里那份就是按帧存的那份。没改过：像素还是画布里那份解码出来的。
                const sameDoc = !!cached && cached === editor.doc;
                const samePixels = sameIndex && !cached && !!current && !!fileLoadedImage.current &&
                    fileLoadedImage.current === current.frames[at]?.image;
                if (sameDoc || samePixels) {
                    setLoading(false);
                    return undefined;
                }
            }
            setLoading(true);
            const open = async (): Promise<void> => {
                if (ext === 'gif') {
                    const decoded = !fileFrames.current;
                    const frames = fileFrames.current ?? decodeGif(bytes);
                    fileFrames.current = frames;
                    if (!loadCurrent()) return;
                    if (decoded) onFileFrames?.(frames);
                    const at = Math.max(0, Math.min(fileFrame, frames.frames.length - 1));
                    fileIndex.current = at;
                    const cached = fileFrameDocs.current.get(at);
                    if (cached) {
                        filePristine.current = filePristineFrames.current.get(at) ?? cached;
                        pristine.current = cached;
                        editor.reset(cached, `file:${file.id}/${at}`);
                        editor.queuePixelEdit('bitmap');
                        fileLoadedImage.current = frames.frames[at]?.image ?? null;
                        setLoading(false);
                        return;
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = frames.width;
                    canvas.height = frames.height;
                    canvas.getContext('2d')?.putImageData(frames.frames[at].image, 0, 0);
                    const doc = await loadImageDoc(new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) =>
                        canvas.toBlob(blob => blob ? blob.arrayBuffer().then(resolve, reject) : reject(new Error(i18nT('帧无法编码'))), 'image/png'))), 'image/png');
                    if (!loadCurrent()) return;
                    fileFrameDocs.current.set(at, doc);
                    filePristineFrames.current.set(at, doc);
                    filePristine.current = doc;
                    pristine.current = doc;
                    fileLoadedImage.current = frames.frames[at].image;
                    editor.reset(doc, `file:${file.id}/${at}`);
                    editor.queuePixelEdit('bitmap');
                } else {
                    const doc = await loadImageDoc(bytes, mimeOf(ext));
                    if (!loadCurrent()) return;
                    const raster = doc.children[0];
                    filePixelSize.current = ext !== 'svg' && raster?.kind === 'raster'
                        ? {width: Math.round(raster.width), height: Math.round(raster.height)} : null;
                    filePristine.current = doc;
                    pristine.current = doc;
                    fileLoadedImage.current = null;
                    editor.reset(doc, `file:${file.id}`);
                    if (ext !== 'svg') editor.queuePixelEdit('bitmap');
                }
                setLoading(false);
            };
            void open().catch(err => { if (loadCurrent()) { setProblem(String(err)); setLoading(false); } });
            return () => { cancelled = true; };
        }
        fileIdentity.current = null;
        publishGifGroups([]);
        filePixelSize.current = null;
        filePristine.current = null;
        fileDirty.current = false;
        onFileDirty?.(false);
        fileFrames.current = null;
        fileFrameDocs.current.clear();
        filePristineFrames.current.clear();
        onFileFrames?.(null);
        const costume = costumeOf();
        // 粘贴靠它分辨「贴回原处」还是「贴进别的造型」（见 useEditor 的 pasteCopied）。
        const sheetOf = (c: Any): string => `${targetId}/${String(c.id)}`;
        setProblem(null);
        if (!costume) {
            loaded.current = null;
            const empty = emptyDoc();
            pristine.current = empty;
            editor.reset(empty);
            setLoading(false);
            return;
        }
        /*
         * 这张之前解析过：同一次提交里就位。
         *
         * 不进 loading、不等一次 promise —— 切回造型页最常见的就是这条路，走通了
         * 才谈得上「点一下就在」。
         */
        const key = docKey(costume);
        const ready = cachedDoc(key);
        if (ready) {
            keepCentrePut(ready);
            pristine.current = ready;
            // 先 reset 再排队：reset 会清掉上一张留下的像素模式，排在前面就被一起清掉。
            editor.reset(ready, sheetOf(costume), costume.assetId);
            if (costume.dataFormat !== 'svg' && !mediaKindOfCostume(costume)) {
                editor.queuePixelEdit('bitmap');
            }
            arrive(costume);
            setLoading(false);
            return;
        }
        const mediaKind = mediaKindOfCostume(costume);
        const mediaBytes = mediaKind ? mediaBytesOf(costume) : null;
        if (mediaKind && mediaBytes) {
            /*
             * 会动的造型（GIF 动图、视频）：文档里就一个带 media 的位图节点，画布上按时间
             * 画它当前那一帧（见 media/live）。不进像素模式 —— 在它上面画一笔就只剩第一帧了；
             * 改 GIF 的帧是双击它进帧编辑。
             */
            setLoading(true);
            const res = costume.bitmapResolution ?? 1;
            const known = mediaKind === 'gif' ? gifInfo(mediaBytes) : null;
            const image = new Image();
            const place = (): void => {
                if (cancelled) {
                    return;
                }
                // 视频的替身是一张缩小过的海报帧，真实尺寸以造型记的为准（和位图一样，size 是像素）
                const width = known?.width || Math.round(costume.size?.[0] ?? 0) || image.naturalWidth || 1;
                const height = known?.height || Math.round(costume.size?.[1] ?? 0) || image.naturalHeight || 1;
                const next = {
                    rotationCentre: vec(costume.rotationCenterX ?? width / 2, costume.rotationCenterY ?? height / 2),
                    bitmapResolution: res,
                    children: [{
                        id: 'bitmap',
                        kind: 'raster',
                        transform: {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0},
                        image,
                        width,
                        height,
                        media: {kind: mediaKind, format: String(costume.dataFormat).toLowerCase(), bytes: mediaBytes}
                    }]
                } as Doc;
                keepCentrePut(next);
                pristine.current = next;
                keepDoc(key, next);
                editor.reset(next, sheetOf(costume), costume.assetId);
                arrive(costume);
                setLoading(false);
            };
            // 替身画不出来也照样打开：活画面到了就盖上去
            image.onload = place;
            image.onerror = place;
            image.src = costume.asset?.encodeDataURI?.() ?? '';
            return () => {
                cancelled = true;
            };
        }
        if (costume.dataFormat !== 'svg') {
            /*
             * A bitmap costume is a bitmap sitting in an otherwise empty
             * document -- which is exactly the mixed model, so it needs no
             * special case beyond building the node.
             */
            setLoading(true);
            const image = new Image();
            image.onload = () => {
                if (cancelled) {
                    return;
                }
                const next = {
                    rotationCentre: vec(
                        costume.rotationCenterX ?? image.naturalWidth / 2,
                        costume.rotationCenterY ?? image.naturalHeight / 2
                    ),
                    // 高清位图的一个造型单位只有舞台上的半格,舞台框要照着放大。
                    bitmapResolution: costume.bitmapResolution ?? 1,
                    children: [{
                        id: 'bitmap',
                        kind: 'raster',
                        transform: {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0},
                        image,
                        width: image.naturalWidth,
                        height: image.naturalHeight,
                        source: {dataURI: image.src}
                    }]
                } as Doc;
                keepCentrePut(next);
                pristine.current = next;
                keepDoc(key, next);
                // 位图造型打开就在像素模式里：用户要做的就是在它上面画。
                editor.reset(next, sheetOf(costume), costume.assetId);
                editor.queuePixelEdit('bitmap');
                arrive(costume);
                setLoading(false);
            };
            image.onerror = () => {
                if (!cancelled) {
                    setProblem(i18nT('无法打开此位图'));
                    setLoading(false);
                }
            };
            image.src = costume.asset?.encodeDataURI?.() ?? '';
            return () => {
                cancelled = true;
            };
        }

        setLoading(true);
        const text = costume.asset?.decodeText?.() ?? '';
        readSVG(text, vec(costume.rotationCenterX ?? 0, costume.rotationCenterY ?? 0))
            .then(doc => {
                if (cancelled) {
                    return;
                }
                keepCentrePut(doc);
                pristine.current = doc;
                keepDoc(key, doc);
                editor.reset(doc, sheetOf(costume), costume.assetId);
                arrive(costume);
                setLoading(false);
            })
            .catch((err: Error) => {
                if (!cancelled) {
                    setProblem(i18nT('无法读取此造型：{message}', {message: err.message}));
                    setLoading(false);
                }
            });
        return () => {
            cancelled = true;
        };
        // The editor object changes identity every render; only the costume
        // matters here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fileSource ? null : targetId, fileSource ? null : index, fileSource ? null : costumeOf,
        fileSource ? null : reloadTick, fileSource?.id, fileSource?.revision, fileFrame, fileFrameTick]);

    /* Saving ------------------------------------------------------------- */

    const save = useCallback(() => {
        const where = loaded.current;
        // 三选一还没答：改动留在文档里，答完再存。
        if (!where || !dirty.current || choiceOpen.current || !canEdit('edit.costumes')) {
            return;
        }
        dirty.current = false;
        writing.current = true;
        try {
            /*
             * 按 id 写，不换 editingTarget：以前要把编辑目标临时换成这张造型的角色
             * 再换回来，每次都发一遍工作区更新。`propagate` 是三选一的答案 —— 缺省
             * false 时 VM 见到别的用法就分叉，跟老编辑器一个意思。
             *
             * 只有一张原位位图的文档存回 PNG（updateBitmapById），格式和
             * bitmapResolution 都保住；别的一律序列化成 SVG。
             */
            const media = plainMedia(editor.doc);
            const plain = media ? null : plainBitmap(editor.doc);
            const pixels = plain ? imageDataOf(plain.canvas) : null;
            if (media) {
                // 一段原位的动图 / 视频：字节原样写回，还是那张会动的造型（能变的只有旋转中心）
                engine.vm.updateCostumeMediaById(
                    where.targetId, where.costumeId, media.media.bytes, media.media.format,
                    media.rotationCentre.x, media.rotationCentre.y, media.resolution,
                    {propagate: where.share === 'all'}
                );
            } else if (plain && pixels) {
                engine.vm.updateBitmapById(
                    where.targetId, where.costumeId, pixels,
                    plain.rotationCentre.x, plain.rotationCentre.y, plain.resolution,
                    {propagate: where.share === 'all'}
                );
            } else {
                const written = writeSVG(editor.doc);
                engine.vm.updateSvgById(
                    where.targetId, where.costumeId, written.svg,
                    written.rotationCentre.x, written.rotationCentre.y,
                    {propagate: where.share === 'all'}
                );
            }
            lastWritten.current = costumeById(where)?.assetId ?? null;
            savedAs.current = {from: pristine.current, doc: editor.doc};
            if (lastWritten.current) editor.rememberHistory(`${where.targetId}/${where.costumeId}`, lastWritten.current);
        } catch (err) {
            const message = (err as Error).message;
            if (message === '造型已被删除') {
                // 资源面板在别处把它删了：这份文档没有归宿，丢掉。
                loaded.current = null;
                toast.info(message);
            } else {
                setProblem(i18nT('保存失败：{message}', {message}));
            }
        } finally {
            writing.current = false;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor.doc]);

    const saveImageFile = useCallback(async () => {
        if (!fileSource || fileSaving.current || !fileDirty.current) return;
        if (!canEditMedia(fileSource.id)) { toast.warn(i18nT('没有编辑权限')); return; }
        const file = mediaFileOf(fileSource.id);
        if (!file) { toast.error(i18nT('图片文件已被删除')); return; }
        fileSaving.current = true;
        const savingSource = fileSource;
        const stillCurrent = (): boolean => sourceRef.current === savingSource && imageSource() === savingSource &&
            canEditMedia(savingSource.id);
        try {
            // Wait for frame restructuring, but never adopt another file's frame state.
            while (gifBusy.current) {
                await new Promise(resolve => window.setTimeout(resolve, 10));
                if (!stillCurrent()) return;
            }
            if (!stillCurrent()) return;
            const startedExternal = mediaExternalRevision('image');
            const confirmOverwrite = (): boolean => mediaExternalRevision('image') === 0 ||
                window.confirm(i18nT('文件已在别处更新。确定用本地修改覆盖远端版本吗？'));
            const startedDirtyAt = fileDirtyAt.current;
            const saveDoc = editor.doc;
            const startedFrame = fileIndex.current;
            const unchanged = (): boolean => stillCurrent() && fileDirtyAt.current === startedDirtyAt &&
                fileIndex.current === startedFrame;
            const ext = file.dataFormat.toLowerCase();
            if (ext === 'gif' && fileFrames.current) {
                // gifDocRef 比闭包里的 prop 新：上面刚可能等过一次结构改动。
                const frames = gifDocRef.current ?? gifDocument ?? fileFrames.current;
                if (editor.doc !== filePristine.current) fileFrameDocs.current.set(fileIndex.current, editor.doc);
                const layered = [...dirtyFrameIndices.current].some(at =>
                    fileFrameDocs.current.has(at) && hasExtraLayers(fileFrameDocs.current.get(at) as Doc));
                if (layered) {
                    const choice = await askChoice(i18nT('保存 GIF'), i18nT('GIF 无法保留矢量和图层；保存 GIF 时将栅格化全部帧。'), [
                        {key: 'gif', label: i18nT('保存 GIF'), detail: i18nT('覆盖原文件；矢量和图层将栅格化。'), primary: true},
                        {key: 'cancel', label: i18nT('取消')}
                    ], 'cancel');
                    if (choice !== 'gif' || !unchanged()) return;
                }
                const composited = await Promise.all(frames.frames.map(async (frame, at) => ({
                    delayMs: frame.delayMs,
                    image: dirtyFrameIndices.current.has(at) ?
                        await rasterizeImageDoc(fileFrameDocs.current.get(at) as Doc, frames.width, frames.height) : frame.image
                })));
                /*
                 * 等栅格化的这口气里可能有人改了延时（长度对不上就是换了文件/动过结构，
                 * 那就按快照走）。图片取刚栅格化出来的，延时取最新的。
                 */
                if (!unchanged()) return;
                const freshest = gifDocRef.current;
                const finalFrames = freshest && freshest.frames.length === composited.length ?
                    composited.map((frame, i) => ({image: frame.image, delayMs: freshest.frames[i]?.delayMs ?? frame.delayMs})) :
                    composited;
                /*
                 * 把刚编码的像素交回时间轴。
                 *
                 * 不交的话帧序列里留着**文件刚打开时**那批图：过一会儿改另一帧再存，
                 * 上一次的编辑因为已经不脏了会走 `frame.image` —— 写回去的是没改过的
                 * 旧图，第一次的编辑就这么没了。previousGifDoc 先指到 saved，免得存完
                 * 这一下状态变更又被标成未保存。
                 */
                const saved: GifDocument = {...frames, frames: finalFrames};
                if (!confirmOverwrite()) return;
                writeMediaBytes(file.id, encodeGif(saved));
                publishGifGroups([]);
                previousGifDoc.current = saved;
                fileFrames.current = saved;
                onFileFrames?.(saved);
            } else {
                const size = filePixelSize.current;
                if (ext !== 'svg' && (!size || size.width < 1 || size.height < 1)) return;
                // SVG ignores these dimensions; bitmap files always retain their decoded canvas size.
                const width = size?.width ?? 480;
                const height = size?.height ?? 360;
                if (ext !== 'svg' && hasExtraLayers(editor.doc)) {
                    const choice = await askChoice(i18nT('保存图片中的图层'), i18nT('这个格式无法保留矢量及图层。'), [
                        {key: 'original', label: i18nT('以原格式保存'), detail: i18nT('覆盖原图；矢量和图层会栅格化。'), primary: true},
                        {key: 'svg', label: i18nT('另存为 SVG'), detail: i18nT('新建文件，保留原图与矢量结构。')},
                        {key: 'cancel', label: i18nT('取消')}
                    ], 'cancel');
                    if (choice === 'cancel' || !unchanged()) return;
                    if (choice === 'svg') {
                        const name = freeName(file.name, 'svg', currentFiles(), file);
                        createFile(name, 'File', new TextEncoder().encode(writeSVG(editor.doc).svg), file, 'svg');
                        filePristine.current = editor.doc;
                        fileDirty.current = false;
                        onFileDirty?.(false);
                        toast.success(i18nT('已另存为 SVG，原图片保留'));
                        return;
                    }
                }
                const bytes = await encodeImageDoc(saveDoc, ext, width, height);
                if (!unchanged() || !confirmOverwrite()) return;
                writeMediaBytes(file.id, bytes);
            }
            if (unchanged()) {
                filePristine.current = saveDoc;
                fileDirty.current = false;
                dirtyFrameIndices.current.clear();
                for (const [at, doc] of fileFrameDocs.current) filePristineFrames.current.set(at, doc);
                gifMetaDirtyRef.current = false;
                onFileDirty?.(false);
            }
            if (mediaExternalRevision('image') === startedExternal) clearMediaExternalRevision('image');
            toast.success(i18nT('文件已保存'));
        } catch (error) {
            toast.error(i18nT('保存图片失败：{message}', {message: error instanceof Error ? error.message : String(error)}));
        } finally {
            fileSaving.current = false;
        }
    }, [fileSource, editor.doc, onFileDirty, gifDocument]);
    const saveImageFileRef = useRef(saveImageFile);
    saveImageFileRef.current = saveImageFile;
    useEffect(() => {
        if (saveFileRequest !== lastSaveRequest.current) {
            lastSaveRequest.current = saveFileRequest;
            void saveImageFileRef.current();
        }
    }, [saveFileRequest]);
    useEffect(() => {
        if (!followMedia) return undefined;
        return registerMediaDirty('image', () => fileDirty.current || fileSaving.current || gifBusy.current);
    }, [followMedia]);
    useEffect(() => {
        if (!followMedia) return undefined;
        return registerMediaLeaveGuard('image', why => {
        // A close keeps the global source alive, so identity checks alone cannot cancel its save.
        if (fileSaving.current) return false;
        if (!fileDirty.current) return true;
        return window.confirm(why === 'close'
            ? i18nT('图片文件有未保存的修改。确定放弃并关闭吗？')
            : i18nT('图片文件有未保存的修改。确定放弃并切换吗？'));
        });
    }, [followMedia]);

    /*
     * 双击画布上的动图：就地进帧编辑。
     *
     * 只有「整张造型就是这一段动图」时才行 —— 帧编辑改完是把一个 GIF 文件存回去，而这时
     * 造型就是那个文件。动图和别的东西画在一起、或者被缩过转过的，存回去的是一份 SVG，
     * 没有哪个文件可改；钉在某个角色上的造型窗口也不行（正在改的文件只有跟随的那一块认）。
     * 视频没有可改的帧，双击不做事。
     */
    const editFrames = (): void => {
        const where = loaded.current;
        if (!where || !plainMedia(editor.doc)) {
            toast.info(i18nT('此动图与其他内容绘制在一起，无法逐帧编辑'));
            return;
        }
        if (!followMedia) {
            toast.info(i18nT('请在跟随当前角色的造型窗口中编辑帧'));
            return;
        }
        // 旋转中心之类还没落地的改动先存掉：进了帧编辑，这份文档就让位了
        saveRef.current();
        openCostumeMedia(where.targetId, where.costumeId);
    };
    useEffect(() => {
        editor.setMediaOpener(node => {
            if (node.media?.kind === 'gif') {
                editFrames();
            }
        });
        return () => editor.setMediaOpener(null);
    });
    /** 画布上右键点着那段动图时多出来的两项：进帧编辑、拆成一帧一张造型。 */
    const mediaMenu = (): MenuItem[] | undefined => {
        const where = loaded.current;
        const plain = fileSource ? null : plainMedia(editor.doc);
        if (!where || plain?.media.kind !== 'gif' || !editor.selection.includes(editor.doc.children[0]?.id)) {
            return undefined;
        }
        return [
            {label: i18nT('编辑帧'), keys: i18nT('双击'), run: editFrames},
            {
                label: i18nT('拆分'),
                run: () => {
                    saveRef.current();
                    splitGifCostume(where.targetId, where.costumeId, index)
                        .then(n => toast.success(i18nT('已拆分为 {n} 张造型', {n})))
                        .catch((e: Error) => toast.error(e.message));
                }
            }
        ];
    };

    /** 最新的那份 save，给定时器、卸载和事件回调用；闭包住旧的会存几秒前的文档。 */
    const saveRef = useRef(save);
    saveRef.current = save;
    /*
     * 字体可能晚于 400ms 保存到位。网页画布能重画，已保存的 SVG 图片却看不到
     * document.fonts：备齐后再写同一份文档。只追踪本地修改，不重写打开的原图或
     * 协作远端文档；换造型/后续改动时由 effect 清理淘汰过期结果。
     */
    useEffect(() => {
        if (loading || !loaded.current || editor.doc === pristine.current || editor.doc === remoteDoc.current) {
            return;
        }
        let cancelled = false;
        const where = loaded.current;
        /*
         * 字体是不是这一轮之后才到的。早就备好的（没有文字的文档也算）在同一轮里就回来，下面那个
         * effect 已经按节流排过这份文档的预览；这里再推一次就是每挪一下鼠标多换一遍皮肤，节流白做。
         */
        let late = false;
        const mark = window.setTimeout(() => {
            late = true;
        }, 0);
        void prepareTextFonts(editor.doc.children).then(() => {
            window.clearTimeout(mark);
            if (cancelled || loaded.current !== where) {
                return;
            }
            clearTextCache();
            if (dirty.current) {
                // 仍在编辑：只更新预览，正式保存沿用原来的停手防抖/分享确认。
                if (late) {
                    requestPreviewRef.current();
                }
            } else {
                // 先前那次保存早于字体到位：补上内嵌字形与正确的文字尺寸。
                dirty.current = true;
                saveRef.current();
            }
        });
        return () => {
            cancelled = true;
        };
    }, [editor.doc, loading]);

    /*
     * 边画边让舞台跟着变。
     *
     * 正式保存（上面的 save）要等停手 SETTLE_MS，而且一次保存要生成资产、算 md5、发
     * 事件、走资源库的传播 —— 拖一个图形时每一步都这么来太重。这里只做最轻的那一件：
     * 把当前文档序列化后直接换给渲染器里这张造型的皮肤，别的什么都不动。皮肤换了舞台
     * 就重画，用户拖着图形时舞台上的角色是跟着走的。停手后正式保存照常落地，把同一份
     * 内容再写一遍，资产和事件都在那一次。
     *
     * 节流到 PREVIEW_MS 一次：换皮肤要解析一遍 SVG、重新栅格化，大造型一次十几毫秒，
     * 每次鼠标移动都来会把拖动本身拖慢。三选一还没答的时候不预览 —— 答「只改这个
     * 角色」会分叉到另一张造型上，先改共用的那张会让别的角色跟着闪一下。
     */
    const previewAt = useRef(0);
    /** 上一次预览在主线程上花了多久；决定下一次隔多久，见 PREVIEW_COST_RATIO。 */
    const previewCost = useRef(0);
    const previewTimer = useRef(0);
    /** 排着的那次本地预览（先等够 PREVIEW_MS，再等一帧画完）；见保存那个 effect。 */
    const previewLater = useRef<{timer: number; raf: number} | null>(null);
    const dropPreviewLater = (): void => {
        window.clearTimeout(previewTimer.current);
        const pending = previewLater.current;
        if (pending) {
            window.clearTimeout(pending.timer);
            cancelAnimationFrame(pending.raf);
            previewLater.current = null;
        }
    };
    // 换造型、换文件、卸载时把排着的那次扔掉，别把这份文档推给下一张造型。
    useEffect(() => dropPreviewLater, [loading, fileSource]);
    /**
     * 排一次预览：离上一次够间隔了（见 PREVIEW_COST_RATIO），再等这一帧画完才推。已经排着就不动。
     *
     * 文档变了、上一张皮肤装好要补发，都走这里 —— 补发要是当场推，复杂造型上舞台会一张接一张
     * 连轴装，画布那边一直抢不到主线程。到点时读的是 previewRef，本来就是最新那份文档。
     */
    const schedulePreview = (): void => {
        if (previewLater.current) {
            return;
        }
        const gap = Math.max(PREVIEW_MS, previewCost.current * PREVIEW_COST_RATIO);
        const wait = Math.max(0, gap - (performance.now() - previewAt.current));
        const pending = {timer: 0, raf: 0};
        pending.timer = window.setTimeout(() => {
            pending.raf = requestAnimationFrame(() => {
                pending.timer = window.setTimeout(() => {
                    previewLater.current = null;
                    requestPreviewRef.current();
                }, 0);
            });
        }, wait);
        previewLater.current = pending;
    };
    // 皮肤装好的回调是挂在渲染器上的旧闭包，经 ref 叫当前这份。
    const schedulePreviewRef = useRef(schedulePreview);
    schedulePreviewRef.current = schedulePreview;
    /*
     * 上一张预览还在路上时，下一张先等着。
     *
     * 渲染器换一张 SVG 皮肤是异步的：交给浏览器解码、栅格化，到了才换上；这期间再来一张，
     * 正在装的那张就作废、从头装新的。带大位图的造型一张要装几百毫秒到几秒，比 PREVIEW_MS
     * 长得多 —— 拖着不放的那一路每 100ms 作废一次，没有一张装得完，舞台从按下起就停在原地，
     * 松手之后还要再等一整张（反馈 #141）。所以等上一张到了再发，发的是那一刻最新的文档：
     * 舞台按它装得动的速度跟着走。皮肤没人穿（角色藏着）时图根本不会去装，等 PREVIEW_STALL_MS
     * 就不等了。正式保存不经过这里，停手照常落地。
     */
    const previewBusy = useRef<{release: () => void} | null>(null);
    const previewQueued = useRef(false);
    /** 在路上的那张预览是哪份文档的。 */
    const previewedDoc = useRef<Doc | null>(null);
    /**
     * 停手的保存到点了，可这份文档的预览还在路上：等它到了再存。
     *
     * 保存会把同一份 SVG 再交给渲染器一遍，在路上的那张跟着作废重装 —— 大造型上等于松手后白等
     * 一张的工夫才看到最后的位置。预览先到，舞台就已经是对的，保存那一遍重装看不出来。
     */
    const saveWaiting = useRef(false);
    const holdPreview = (skin: Any): void => {
        if (!skin || skin._svgImageLoaded !== false ||
            typeof skin.once !== 'function' || typeof skin.removeListener !== 'function') {
            return;
        }
        previewBusy.current?.release();
        const token = {
            release: (): void => {
                if (previewBusy.current !== token) {
                    return;
                }
                previewBusy.current = null;
                window.clearTimeout(stall);
                skin.removeListener('WasAltered', arrived);
            }
        };
        const arrived = (): void => {
            token.release();
            if (saveWaiting.current) {
                saveWaiting.current = false;
                previewQueued.current = false;
                saveRef.current();
            } else if (previewQueued.current) {
                previewQueued.current = false;
                schedulePreviewRef.current();
            }
        };
        const stall = window.setTimeout(arrived, PREVIEW_STALL_MS);
        skin.once('WasAltered', arrived);
        previewBusy.current = token;
    };
    /** 要一次预览：上一张还没到就记一笔，到了补发。 */
    const requestPreview = (): void => {
        if (previewBusy.current) {
            previewQueued.current = true;
        } else {
            previewRef.current();
        }
    };
    const requestPreviewRef = useRef(requestPreview);
    requestPreviewRef.current = requestPreview;
    useEffect(() => () => {
        previewQueued.current = false;
        saveWaiting.current = false;
        previewBusy.current?.release();
    }, []);
    const preview = useCallback(() => {
        const where = loaded.current;
        if (!where || !dirty.current || choiceOpen.current) {
            return;
        }
        const costume = costumeById(where);
        const renderer = engine.vm.runtime.renderer;
        if (!costume || typeof costume.skinId !== 'number' || !renderer) {
            return;
        }
        const started = performance.now();
        try {
            const plain = plainBitmap(editor.doc);
            if (plain) {
                // 渲染器里的旋转中心是除过分辨率的，和 VM 的 _updateBitmap 一致。
                renderer.updateBitmapSkin(costume.skinId, plain.canvas, plain.resolution,
                    [plain.rotationCentre.x / plain.resolution, plain.rotationCentre.y / plain.resolution]);
            } else {
                const written = writeSVG(editor.doc);
                renderer.updateSVGSkin(costume.skinId, written.svg,
                    [written.rotationCentre.x, written.rotationCentre.y]);
                previewedDoc.current = editor.doc;
                holdPreview((renderer as Any)._allSkins?.[costume.skinId]);
            }
        } catch {
            // 预览失败不影响正式保存，那边会报。
        }
        previewAt.current = performance.now();
        previewCost.current = previewAt.current - started;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor.doc]);
    const previewRef = useRef(preview);
    previewRef.current = preview;

    /*
     * 画板已经开着这张造型时点「在画板中打开」：序号没变，装载 effect 不重跑，`arrive`
     * 里的 take 轮不到。在 set 的当口直接接过预置；正开着的三选一按「全部更新」收掉，
     * 等着的那次保存补上。
     */
    useEffect(() => presetShare.subscribe(itemId => {
        const where = loaded.current;
        if (!where || where.costumeId !== itemId) {
            return;
        }
        const got = presetShare.take(itemId);
        if (!got) {
            return;
        }
        where.share = got;
        if (choiceOpen.current) {
            choiceOpen.current = false;
            setChoice(null);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => saveRef.current(), 0);
        }
    }), []);

    /**
     * 第一次变脏时问一句：这张图别处还在用，改动是全部更新还是只改这个角色。
     *
     * 只问一次（答案记在 `loaded.share` 上，随造型切换重置）；只有一处在用、没有
     * 资源库（打包模式）、或者从资源面板预置过的都不问。问的时候改动已经在文档里，
     * 所以没有「取消」——Esc 等于只改这个角色，对别的角色无损。
     */
    const askShare = (): void => {
        const where = loaded.current;
        if (!where || where.share !== null || choiceOpen.current) {
            return;
        }
        // 协作里不问、不分叉：别人也在改同一张，分叉会让大家各画各的（评审 2.5）
        if (inCollab()) {
            where.share = 'all';
            return;
        }
        const costume = costumeById(where);
        const libraryId: unknown = costume?.libraryId;
        const library = engine.vm.library;
        if (typeof libraryId !== 'string' || !library) {
            return;
        }
        const uses: number = library.usesOf?.(libraryId) ?? 0;
        if (uses <= 1) {
            return;
        }
        const others: Any[] = (library.usages?.(libraryId) ?? [])
            .filter((u: Any) => u.itemId !== where.costumeId);
        const currentScene = getScenesSnapshot().currentId;
        const shown = others.slice(0, 3).map((u: Any) => {
            const elsewhere = u.sceneId && u.sceneId !== currentScene ? i18nT('{sceneName}的', {sceneName: u.sceneName}) : '';
            return `${elsewhere}${u.targetName} · ${String(u.name ?? '')}`;
        });
        choiceOpen.current = true;
        setChoice({
            others: others.length || uses - 1,
            entry: String(library.get?.(libraryId)?.name ?? costume.name ?? ''),
            shown
        });
    };

    const decide = (key: string): void => {
        choiceOpen.current = false;
        setChoice(null);
        const where = loaded.current;
        if (!where) {
            return;
        }
        where.share = key === 'all' ? 'all' : 'fork';
        if (where.share === 'fork') {
            forkNow(where);
        }
        // 对话框开着的那段时间保存一直在等，现在补上。
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => saveRef.current(), 0);
    };

    /**
     * 离开这张造型（切造型、关面板）：把没落地的改动存掉。
     *
     * 三选一还没答的按「只改这个角色」处理 —— 组件都要拆了没法再问，而分叉对别的
     * 角色无损；丢改动不可取。
     */
    const leave = (): void => {
        window.clearTimeout(timer.current);
        const where = loaded.current;
        if (where && dirty.current && choiceOpen.current) {
            choiceOpen.current = false;
            setChoice(null);
            where.share = 'fork';
            forkNow(where);
            toast.info('已改为独立副本');
        }
        saveRef.current();
    };
    const leaveRef = useRef(leave);
    leaveRef.current = leave;

    /*
     * 协作（阶段 2）：这张造型的矢量源在协作文档里实时同步。
     *
     * 本地每一笔推给会话（它自己节流、只写改过的节点）；别人改了，会话交回一份新文档，
     * 用 replaceDoc 换上 —— 不清撤销栈、不走「装载」那条路，选区和视口都留着。别人的
     * 那份也要马上落进舞台：下面那个 effect 照常标脏、预览、停手保存（SVG 由正在编辑
     * 的这边生成）。
     */
    const collabRef = useRef<MediaSession | null>(null);
    const remoteDoc = useRef<Doc | null>(null);
    useEffect(() => {
        const where = loaded.current;
        const ydoc = collabSync()?.doc;
        if (loading || !where || !ydoc) {
            return;
        }
        const session = openPaint(ydoc, where.costumeId, editor.doc, next => {
            /*
             * 我手上拿着的（选中着、正在改字的）以我这边为准：锁的规则是别人不能改它们，远程版本里要是
             * 还带着它们的旧样子（比如锁建立之前一瞬间别人刚改过），换上去会把我正在打的字、正在拖的位置
             * 跳回去。这几个节点留我这份，其余换成别人的新版本；下一次推送会把我的这份写回文档。
             */
            const mine = editorNow.current;
            const keep = new Set(mine.selection);
            if (mine.editing) {
                keep.add(mine.editing);
            }
            let merged = next as Doc;
            for (const id of keep) {
                const local = findNode(mine.doc, id);
                if (local && findNode(merged, id)) {
                    merged = updateNode(merged, id, () => local);
                }
            }
            remoteDoc.current = merged;
            editor.replaceDoc(merged);
        }, () => !canEdit('edit.costumes'));
        collabRef.current = session;
        return () => {
            session.close();
            collabRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [collabKey, loading, collabOn]);
    useEffect(() => {
        if (!collabRef.current || loading || editor.doc === pristine.current || editor.doc === remoteDoc.current) {
            return;
        }
        // 拖动中的每一帧（preview）也推：会话 80ms 合一次，别人看到的图形是跟着手走的
        collabRef.current.push(editor.doc);
    }, [editor.doc, loading]);

    /*
     * 协作者的指针（REQ-PRE-1）：画面坐标是造型文档坐标（和画布缩放、平移无关），
     * 两个人开着同一张造型才互相看得见。
     */
    /*
     * 协作：被一个人拿着（选中着、正在改字）的图形，别人不能同时改。
     *
     * 我这边选中了什么、在改哪个字，就报成"我拿着这些"；别人拿着的，设成锁，编辑器的选中一律跳过它们
     * （见 useEditor 的 setPaintLocks）。点到别人拿着的东西时提示一句是谁在改。已经选中的东西被别人
     * 抢先拿走了（两个人几乎同时点）：从我的选区里去掉，免得两个人一起改。
     */
    const editorNow = useRef(editor);
    editorNow.current = editor;
    const heldKey = collabOn && loaded.current ? `paint:${loaded.current.costumeId}` : '';
    useEffect(() => {
        if (!heldKey) {
            reportHolding(null);
            return;
        }
        const ids = [...editor.selection];
        if (editor.editing && !ids.includes(editor.editing)) {
            ids.push(editor.editing);
        }
        reportHolding({key: heldKey, ids});
    }, [heldKey, editor.selection, editor.editing]);
    useEffect(() => () => reportHolding(null), []);
    useEffect(() => {
        if (!heldKey) {
            setPaintLocks([]);
            return;
        }
        const apply = (): void => {
            const held = heldByOthers(heldKey);
            setPaintLocks(held.keys());
            // 用最新那一份编辑器状态（这个回调是在别人的在线状态变了时调的，闭包里的是旧的）
            const ed = editorNow.current;
            // 我正在改的字被别人先拿走了：收掉输入框（再打的字会和他的改动互相覆盖）
            if (ed.editing && held.has(ed.editing)) {
                ed.say(i18nT('{name} 正在编辑此文字', {name: held.get(ed.editing)!}));
                ed.endEditing();
            }
            // 重新套一次选区：被别人拿走的会被剔掉
            ed.setSelection(was => was);
        };
        apply();
        const off = onLivePeers(apply);
        return () => {
            off();
            setPaintLocks([]);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [heldKey, editor.editing]);
    editor.lockedHit.current = id => {
        const who = heldByOthers(heldKey).get(id) ?? [...heldByOthers(heldKey).values()][0];
        if (who) {
            editor.say(i18nT('{name} 正在编辑这个图形', {name: who}));
        }
    };

    const viewNow = useRef(editor.view);
    viewNow.current = editor.view;
    useEffect(() => {
        /*
         * 画布可能还没挂出来（装载中先画占位），这一刻找不到就在后面几帧再找：依赖里的那几个值
         * 之后不一定再变，只在 effect 那一刻找一次的话，这个画面就永远不登记了。
         */
        const el = host.current?.querySelector('.p2-canvas') as HTMLElement | null;
        if (collabOn && !el) {
            const again = window.setTimeout(() => setSurfaceRetry(n => n + 1), 200);
            return () => window.clearTimeout(again);
        }
        const where = loaded.current;
        if (!collabOn || loading || !where || !el) {
            return undefined;
        }
        return registerSurface({
            key: `paint:${where.costumeId}`,
            host: el,
            toDoc: (cx, cy) => {
                const b = el.getBoundingClientRect();
                return toDocument(viewNow.current, vec(cx - b.left, cy - b.top));
            },
            toClient: p => {
                const b = el.getBoundingClientRect();
                const s = toScreen(viewNow.current, vec(p.x, p.y));
                return {x: b.left + s.x, y: b.top + s.y};
            },
            panTo: (x, y, scale) => {
                const b = el.getBoundingClientRect();
                const k = Math.min(MAX_ZOOM, Math.max(0.02, scale));
                editor.setView(viewportOf({a: k, b: 0, c: 0, d: k, e: b.width / 2 - x * k, f: b.height / 2 - y * k}));
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [collabKey, loading, collabOn, surfaceRetry]);
    useEffect(() => {
        if (collabOn) {
            surfaceMoved();
        }
    }, [editor.view, collabOn]);

    // Every change to the document restarts the clock; the write happens once
    // the user stops for a moment.
    useEffect(() => {
        if (loading || (!loaded.current && !fileSource)) {
            return;
        }
        if (fileSource) {
            /*
             * 文件还没进画布（装载还在跑，或者读不出来）。
             *
             * 这一刻画布上是上一份文档（甚至角色造型那份），跟空的 filePristine 一比
             * 必然"不一样" —— 于是文件刚打开就闪一下「未保存」，还把造型的文档记到第
             * 0 帧的账上。装好了、或者干脆没装上，都轮不到这里下判断。
             */
            if (!filePristine.current) {
                return;
            }
            if (editor.doc !== filePristine.current) {
                fileFrameDocs.current.set(fileIndex.current, editor.doc);
                dirtyFrameIndices.current.add(fileIndex.current);
                fileDirtyAt.current += 1;
            } else if (fileFrames.current) {
                dirtyFrameIndices.current.delete(fileIndex.current);
            }
            const changed = dirtyFrameIndices.current.size > 0 || gifMetaDirtyRef.current ||
                (!fileFrames.current && editor.doc !== filePristine.current);
            fileDirty.current = changed;
            onFileDirty?.(changed);
            return;
        }
        if (editor.doc === remoteDoc.current) {
            /*
             * 协作里别人改的：SVG 由改的那个人生成、上传，经造型记录的 md5 同步过来（评审 2.4）。
             * 这边再存一次会生成字节不同的另一份 SVG（浮点格式化各端不同），两边就争起来了。
             * 所以只让舞台跟着看（预览），不标脏、不保存。
             */
            window.clearTimeout(previewTimer.current);
            previewTimer.current = window.setTimeout(() => {
                const was = dirty.current;
                dirty.current = true;
                previewRef.current();
                dirty.current = was;
            }, 0);
            return;
        }
        // 画板里有了新的一步（重读进来的、别人改的都不算）：批量修改不再是最近的那一下。
        if (editor.doc !== pristine.current) {
            coolBatch();
            if (!historyReplay.current) clearCostumeRedo(targetId);
        }
        historyReplay.current = false;
        // 存过别的内容之后又撤销回刚打开的那份：造型里还是那份「别的内容」，这也是一次要存的改动
        const savedOther = savedAs.current !== null && savedAs.current.from === pristine.current &&
            savedAs.current.doc !== pristine.current;
        if (editor.doc === pristine.current && !savedOther) {
            // 刚装载进来的那份（或撤销回到了它，而且没存过别的）：不是改动。已经脏了的照常排保存。
            if (!dirty.current) {
                return;
            }
        } else {
            const wasClean = !dirty.current;
            dirty.current = true;
            // 干净 → 脏的那一刻问一次；之后的改动都归同一个答案。
            if (wasClean) {
                // 本地画板先变脏，位图异步写回/分享确认之后才发的更新事件不能作为离开保护的起点。
                engine.vm.runtime.emitProjectChanged();
                askShare();
            }
        }
        window.clearTimeout(timer.current);
        const settled = editor.doc;
        timer.current = window.setTimeout(() => {
            if (previewBusy.current && previewedDoc.current === settled) {
                // 这份文档的预览还没到舞台：到了（或等不到）再存，见 saveWaiting。
                saveWaiting.current = true;
            } else {
                saveRef.current();
            }
        }, SETTLE_MS);
        /*
         * 舞台上先看到：离上一次预览够 PREVIEW_MS 了就推，并且等这一帧画完再推。
         *
         * 一次预览（序列化、换皮肤）十几毫秒，以前在这个 effect 里当场跑，正好夹在指针事件
         * 和画布重画之间，拖动时每隔几帧就卡一下。排上了就不再因为文档又变了而取消重排 ——
         * 拖动时文档每帧都变，那样会一直推不出去；到点时读的是 previewRef，本来就是最新那份。
         */
        schedulePreview();
        return () => {
            window.clearTimeout(timer.current);
            saveWaiting.current = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor.doc, loading, fileSource]);

    /*
     * And on the way out, so a costume closed straight after an edit is not
     * left with the edit unsaved.
     *
     * 只在真的卸载时跑（依赖为空）：以前依赖着 save，而 save 每改一笔就是新函数，
     * 于是每一笔都把上一版文档写了一次 VM —— 带传播时等于每一笔都给所有角色重建
     * 一遍皮肤。
     */
    useEffect(() => () => leaveRef.current(), []);

    /*
     * 造型条要一次改好几张之前，先把手上没落地的几笔存掉 —— 不然它改到开着的这张，
     * 画板会当成「别处改了、我这份也是脏的」，把这张分叉成独立副本。见 editorSync。
     */
    const historyReplay = useRef(false);
    useEffect(() => onHistoryPosition(() => ({
        sheet: `${loaded.current?.targetId}/${loaded.current?.costumeId}`,
        depth: editor.historyDepth()
    })), [editor.historyDepth]);
    useEffect(() => onPendingEdits(() => dirty.current), []);
    useEffect(() => onFlushRequest(() => {
        window.clearTimeout(timer.current);
        saveRef.current();
    }), []);
    // 点「完成编辑」退出像素模式时立即保存，避免切造型前还在防抖队列里（反馈 #774）。
    const wasBitmap = useRef(false);
    useEffect(() => {
        const active = editor.bitmap !== null;
        if (wasBitmap.current && !active && dirty.current) {
            window.clearTimeout(timer.current);
            saveRef.current();
        }
        wasBitmap.current = active;
    }, [editor.bitmap]);

    /*
     * 别处改了这张造型。
     *
     * 资源面板的「替换文件」「全部更新」的传播、「删除并从角色移除」都不经过这块
     * 画板；不听的话，下一次防抖保存会把旧内容写回去，替换就静默丢了。
     *
     * 自己保存发的那一下（`origin === 'editor'`，或正处在 save 栈里）要跳过 ——
     * 它是同步发的，不跳过就是每次保存都重装一遍文档。改名只带 name，也跳过。
     */
    useEffect(() => {
        const runtime = engine.vm.runtime;
        const onChange = (tid: string, change: [string, string, Any?]): void => {
            const where = loaded.current;
            if (!where || tid !== where.targetId || !Array.isArray(change)) {
                return;
            }
            const [op, id, data] = change;
            if (id !== where.costumeId) {
                return;
            }
            if (op === 'delete') {
                window.clearTimeout(timer.current);
                loaded.current = null;
                dirty.current = false;
                if (choiceOpen.current) {
                    choiceOpen.current = false;
                    setChoice(null);
                }
                // 自己在造型条上删的（origin 'editor'）不必提醒；资源面板、远端删的才说一声。
                if (data?.origin !== 'editor') {
                    toast.info('造型已被删除');
                }
                // 序号上现在是下一张（外面的面板会把越界的序号收回来），重读它。
                setReloadTick(t => t + 1);
                return;
            }
            /*
             * 自己写的那一下落地了。
             *
             * 位图是异步写的（VM 要等 toBlob），save 里记下的 assetId 还是旧的；这条
             * origin 为 editor 的事件才带着新的 id。不记下来，资源库随后的传播事件
             * 会被当成「别处改了」，把正在编辑的文档重装一遍。
             */
            if (op === 'update' && data?.origin === 'editor' && typeof data.assetId === 'string') {
                lastWritten.current = data.assetId;
            }
            if (op !== 'update' || !data || data.origin === 'editor' || writing.current) {
                return;
            }
            if (typeof data.assetId !== 'string' || data.assetId === lastWritten.current) {
                return;
            }
            if (collabRef.current) {
                // 协作里画布的内容由协作会话管，VM 里换了 SVG 只是它的结果，不用重装
                return;
            }
            if (!dirty.current) {
                setReloadTick(t => t + 1);
                return;
            }
            /*
             * 文档里有没存的改动：别处的新内容已经进了这张造型，我们这份是在旧图
             * 上画的。两边都不该丢 —— 把这个用法分出去，我们的改动落在副本上，
             * 别的角色留着替换后的图。
             */
            if (choiceOpen.current) {
                choiceOpen.current = false;
                setChoice(null);
            }
            where.share = 'fork';
            forkNow(where);
            toast.info('这张图在别处被改了，已改为独立副本');
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => saveRef.current(), 0);
        };
        runtime.on('TARGET_COSTUME_CHANGED', onChange);
        return () => {
            runtime.off('TARGET_COSTUME_CHANGED', onChange);
        };
    }, []);

    /* Camera ------------------------------------------------------------- */

    // 只在第一次打开(第一份有内容的造型就位时)自适应一次;之后切帧相机不动,
    // 免得逐帧点着看的时候画面一直跳。想重新对齐点右上角那个「适应内容」。
    const fittedOnce = useRef(false);
    const touched = useRef(false);
    /**
     * 相机摆好了没有。没摆好之前画布一笔都不画。
     *
     * 以前是「先按默认视口画一帧，量到尺寸再 fit」：打开画板的第一帧缩放写着
     * 100%、舞台框缩在左上角，下一帧才跳到 150% 居中 —— 用户看见的就是中心点
     * 先跑到左上角再弹回来。错一帧也是错，而且跳动比多等一帧扎眼得多，所以宁可
     * 空着：空是安静的，跳不是。
     */
    const [posed, setPosed] = useState(false);
    // 换角色时重新允许 fit 一次。
    useEffect(() => {
        fittedOnce.current = false;
        touched.current = false;
        setPosed(false);
    }, [targetId, fileSource?.id]);
    /**
     * 把相机对准内容。回 true = 这一下把视口改了，画布这帧别画（见 Canvas 的 onReady）。
     *
     * 宽高不到位（面板还在展开、这一刻量出来是 0 或者上一个布局的数）就不算数：
     * 拿那种尺寸算出来的 fit 正是「第一帧是错的」的来源。文档还没读完也不算。
     */
    const poseCamera = useCallback((width: number, height: number): boolean => {
        if (touched.current || fittedOnce.current || width < 2 || height < 2 || loading) {
            return false;
        }
        const bounds = docBounds(editor.doc);
        // 空造型没内容可对，fit 给的是「原点居中的 100%」—— 那也是对的第一帧。
        editor.setView(fit(bounds, {x: 0, y: 0, width, height}));
        setPosed(true);
        /*
         * 「对过了」只在真的对上了东西、或者确实落在某一张造型上时才记。
         *
         * 手上还没有造型（loaded 是空的，比如下标一时越界）那次不算数：不然等真
         * 正的造型读进来时这里已经关上门，画面就停在原点那个 100% 的视图上，造型
         * 在屏幕外。反过来，空造型是「落在某一张上、只是它是空的」，要记下来 ——
         * 否则用户画下第一笔时相机会猛地扑上去。
         */
        if (bounds || loaded.current || fileSource) {
            fittedOnce.current = true;
        }
        return true;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading, editor.doc]);

    /*
     * 尺寸一到手就摆相机 —— 赶在浏览器画这一帧之前。
     *
     * 放 useLayoutEffect 而不是等画布那个 rAF：rAF 在这一帧画完之后才跑，那样
     * 第一帧必然是错的（哪怕只错一帧）。布局副作用里改状态会在绘制前再同步渲染
     * 一次，所以屏幕上出现的第一帧就已经是对的那一帧。
     *
     * 面板刚展开时元素可能还是 0 宽高，这里就什么都不做，留给画布的
     * ResizeObserver（onReady → poseCamera）接手。
     */
    useLayoutEffect(() => {
        // 摆过了就别再量：editor.doc 每描一笔都是新的，量一次就强制一次布局。
        if (fittedOnce.current || touched.current || loading) {
            return;
        }
        const box = host.current?.querySelector('.p2-canvas')?.getBoundingClientRect();
        if (box) {
            poseCamera(box.width, box.height);
        }
    }, [poseCamera, loading]);

    const onView = useCallback((next: Viewport) => {
        touched.current = true;
        editor.setView(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /*
     * 撤销：画板自己的步子和造型条上的批量修改，谁是最近的那一下先撤谁。
     *
     * 刚做完一批就按 Ctrl+Z，撤的是那一批（见 batchCostumes 的 batchHot）；之后在画布
     * 上又动了几笔，就先一笔笔撤画板的，撤完了再轮到批量修改。造型条上按 Ctrl+Z 也走
     * 这里：它和画板在同一块面板里，按键先到画板。
     */
    const batchUndoable = useSyncExternalStore(onBatchHistory, () => canUndoBatch(targetId));
    const batchRedoable = useSyncExternalStore(onBatchHistory, () => canRedoBatch(targetId));
    const undoAny = (): void => {
        const sheet = `${loaded.current?.targetId}/${loaded.current?.costumeId}`;
        const batchFirst = (batchHot(targetId) === 'undo' ||
            batchAtBoundary(targetId, sheet, editor.historyDepth(), true)) && canUndoBatch(targetId);
        if (batchFirst || (!editor.canUndo && !editor.pen && canUndoBatch(targetId))) {
            void undoBatch(targetId);
            return;
        }
        // 撤了画板的一步，最近的那一下就是它了：接着重做先重做它，不是那一批。
        coolBatch();
        historyReplay.current = true;
        editor.undo();
    };
    const redoAny = (): void => {
        const sheet = `${loaded.current?.targetId}/${loaded.current?.costumeId}`;
        const batchFirst = (batchHot(targetId) === 'redo' ||
            batchAtBoundary(targetId, sheet, editor.historyDepth(), false)) && canRedoBatch(targetId);
        if (batchFirst || (!editor.canRedo && !editor.pen && canRedoBatch(targetId))) {
            void redoBatch(targetId);
            return;
        }
        coolBatch();
        historyReplay.current = true;
        editor.redo();
    };

    /** 替换颜色的浮层：开在右键菜单那儿，候选是这张造型里用到的颜色。 */
    const [recolour, setRecolour] = useState<{at: {x: number; y: number}; colours: string[]} | null>(null);
    const openRecolour = (at: {x: number; y: number}): void => {
        const palette = editor.bitmap
            ? normalised(pixelPalette(editor.bitmap.canvas))
            : docPalette(editor.doc);
        setRecolour({at, colours: topColours([palette], 16)});
    };

    /* Keys --------------------------------------------------------------- */

    /** keydown 放行 Ctrl+V 等待 paste 事件；若没有触发 paste 则由此定时器兜底内部粘贴。 */
    const pendingPaste = useRef<number | null>(null);

    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            /*
             * 撤销重做例外：指针在整块造型面板里就算。用完造型条的右键菜单，焦点
             * 落回 body、指针还停在造型条上 —— 这时按 Ctrl+Z 要撤的正是刚才那一批，
             * 不能因为指针不在画布上就没人接。
             */
            const undoKey = (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y');
            if (!ownsPaintKey(host.current, e, undoKey)) {
                return;
            }
            /*
             * 开着弹层（节点的「手柄」、对称、替换颜色……）时，Escape 先关弹层，别的都不动。
             * 这里在捕获阶段比弹层自己的监听先到，不让开的话，按一下 Esc 弹层关了、挑好的点
             * 也一起丢了。
             */
            if (e.key === 'Escape' && document.querySelector('.p2-pop')) {
                return;
            }
            /*
             * 焦点在造型条上时，它自己管的键归它：Delete 删的是造型，Ctrl+A 挑的是
             * 这一列造型。两边在同一块面板里，按键又先到这里（捕获阶段）—— 不让开的
             * 话，在造型条上按 Delete，画布上选中的图形也跟着删了。
             */
            if ((e.target as Element | null)?.closest?.('.p2-tl-track')) {
                const key = e.key.toLowerCase();
                if (key === 'delete' || key === 'backspace' ||
                    ((e.ctrlKey || e.metaKey) && key === 'a')) {
                    return;
                }
            }
            /*
             * 像素模式有自己的一套键。
             *
             * 放在最前面，因为这些字母在两种模式下的含义不一样：外面 R 是矩形
             * 工具，里面 R 是位图的矩形。撤销重做例外，两边都要能用。
             */
            /*
             * 位图命令的键：设置里登记过的照设置，没登记的用出厂默认（bitmapCombo）。
             * Mac 上 Cmd 当 Ctrl。
             */
            const rawCombo = comboOf(e);
            const aliasCombo = asCtrl(rawCombo);
            const combo = rawCombo.replace(/^meta\+/, 'ctrl+').replace(/\+meta\+/, '+ctrl+');
            const bmp = (id: string): boolean => Boolean(combo) && bitmapCombo(id) === combo;
            const vecHit = (id: string): boolean => {
                const bound = comboFor(id);
                return Boolean(bound) && (rawCombo === bound || aliasCombo === bound);
            };
            // 位图的自由变换：进入的键，和变换到一半时的 Enter / Esc / 方向键（见 bitmapKeys）。
            if (editor.bitmap && transformKey(e, combo, editor)) {
                return;
            }
            if (editor.bitmap && (e.ctrlKey || e.metaKey)) {
                const key = e.key.toLowerCase();
                if ((key === 'c' || key === 'x') && editor.region && !e.shiftKey) {
                    e.preventDefault();
                    editor.copyRegion(key === 'x');
                    return;
                }
                if (key === 'v' && !e.shiftKey) {
                    // 不阻止默认行为，让浏览器触发 paste 事件以读取系统剪贴板图片；
                    // 若未触发 paste（如合成按键事件），短暂兜底执行内部像素粘贴。
                    if (pendingPaste.current !== null) {
                        window.clearTimeout(pendingPaste.current);
                    }
                    pendingPaste.current = window.setTimeout(() => {
                        pendingPaste.current = null;
                        editor.pastePixels();
                    }, 60);
                    return;
                }
                if (key === 'a' && !e.shiftKey) {
                    // 全选就是整张图。
                    e.preventDefault();
                    const {canvas} = editor.bitmap;
                    editor.selectAllPixels(canvas.width, canvas.height);
                    return;
                }
                if (bmp('deselect')) {
                    e.preventDefault();
                    editor.clearRegion();
                    return;
                }
                if (bmp('invert')) {
                    e.preventDefault();
                    editor.invertPixels();
                    return;
                }
            }
            if (editor.bitmap && !e.ctrlKey && !e.metaKey) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    // 有选区就先取消选区，再按一次才退出 —— 一步一步来。
                    if (editor.region) {
                        editor.clearRegion();
                    } else {
                        editor.exitBitmap();
                    }
                    return;
                }
                if ((e.key === 'Delete' || e.key === 'Backspace') && editor.region) {
                    e.preventDefault();
                    editor.deleteRegion();
                    return;
                }
                /*
                 * 方向键挪像素：有选区挪选区，没有挪整张图。放在矢量那套方向键
                 * 之前 —— 像素模式里选中的是位图节点本身，落到那边会把整个节点挪走。
                 */
                if (!e.altKey && e.key.startsWith('Arrow')) {
                    e.preventDefault();
                    const step = e.shiftKey ? 10 : 1;
                    editor.nudgePixels(
                        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
                        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
                    );
                    return;
                }
                /*
                 * 工具键从设置里那张表来，不写死 —— 见 ui/keymap 的
                 * 「造型编辑器 · 位图」那一组。执行还留在这儿：换不换工具要看
                 * 焦点在不在画布上、在不在像素模式里，那些只有这里知道。
                 * 表里还没登记的几个工具按出厂键认。
                 */
                const tools: (typeof editor.brush.tool)[] = [
                    'marquee', 'lasso', 'wand', 'brush', 'pencil', 'eraser', 'fill',
                    'line', 'rect', 'ellipse', 'pick', 'move'
                ];
                /*
                 * 键位表里 `paint.bmp.*` 不止工具：加粗 / 变细 / 换色 / 裁剪也挂在
                 * 这个前缀下。不拿 tools 过一遍的话，按 `]` 会被当成「切到 sizeUp
                 * 工具」—— 于是 tool 变成一个不存在的值，`[` `]` `X` `D` 全部失灵。
                 */
                const named = paintTool(e, 'paint.bmp') as typeof editor.brush.tool | null;
                const wanted = (named && tools.includes(named) ? named : null) ??
                    tools.find(id => bmp(id)) ?? null;
                if (wanted && !e.altKey) {
                    e.preventDefault();
                    editor.setBrush({...editor.brush, tool: wanted});
                    return;
                }
                if (bmp('sizeUp') || bmp('sizeDown')) {
                    e.preventDefault();
                    editor.adjustSize(bmp('sizeUp') ? 1 : -1);
                    return;
                }
                if (bmp('hardnessUp') || bmp('hardnessDown')) {
                    e.preventDefault();
                    editor.adjustHardness(bmp('hardnessUp') ? 1 : -1);
                    return;
                }
                if (bmp('swap')) {
                    e.preventDefault();
                    editor.swapColours();
                    return;
                }
                if (bmp('reset')) {
                    e.preventDefault();
                    editor.resetColours();
                    return;
                }
                if (bmp('crop') && editor.region) {
                    e.preventDefault();
                    editor.cropPixels();
                    return;
                }
                // 别的键在像素模式下一律不动，免得 Delete 把整张图删了。
                if (e.key === 'Delete' || e.key === 'Backspace') {
                    return;
                }
            }

            const meta = e.ctrlKey || e.metaKey;
            if (meta && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                if (e.shiftKey) {
                    redoAny();
                } else {
                    undoAny();
                }
                return;
            }
            if (meta && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                redoAny();
                return;
            }
            /*
             * 带 Ctrl 的那一套。
             *
             * 全按 Figma 的来：这些键在每个设计工具里都是同一套，改一个都会让
             * 手熟的人错一次。剪贴板是编辑器自己的一份，不走系统剪贴板 ——
             * 系统剪贴板里只能放文本或图片，放不下「一个带渐变和阴影的节点」。
             */
            if (meta) {
                const key = e.key.toLowerCase();
                if (key === 'a') {
                    e.preventDefault();
                    editor.setSelection(editor.isolationSelection.filter(id => {
                        const n = findNode(editor.doc, id);
                        return n && !n.locked && !n.hidden;
                    }));
                    return;
                }
                if ((key === 'c' || key === 'x') && editor.selection.length) {
                    e.preventDefault();
                    editor.copy(key === 'x');
                    return;
                }
                if (key === 'v' && !e.shiftKey) {
                    // 不阻止默认行为，让浏览器触发 paste 事件以读取系统剪贴板图片；
                    // 若未触发 paste（如合成按键事件），短暂兜底执行内部节点粘贴。
                    if (pendingPaste.current !== null) {
                        window.clearTimeout(pendingPaste.current);
                    }
                    pendingPaste.current = window.setTimeout(() => {
                        pendingPaste.current = null;
                        editor.pasteCopied();
                    }, 60);
                    return;
                }
            }
            if (!editor.bitmap && editor.selection.length) {
                if (vecHit('paint.vec.duplicate')) {
                    e.preventDefault();
                    editor.duplicateSelection();
                    return;
                }
                if (vecHit('paint.vec.ungroup')) {
                    e.preventDefault();
                    editor.ungroupSelection();
                    return;
                }
                if (vecHit('paint.vec.group')) {
                    e.preventDefault();
                    editor.groupSelection();
                    return;
                }
                if (vecHit('paint.vec.releaseCompound')) {
                    e.preventDefault();
                    editor.uncompoundSelection();
                    return;
                }
                if (vecHit('paint.vec.compound')) {
                    e.preventDefault();
                    editor.compoundSelection();
                    return;
                }
                if (vecHit('paint.vec.releaseClip')) {
                    e.preventDefault();
                    editor.unclipSelection();
                    return;
                }
                if (vecHit('paint.vec.clip')) {
                    e.preventDefault();
                    editor.clipSelection();
                    return;
                }
                if (vecHit('paint.vec.outline')) {
                    e.preventDefault();
                    editor.textToPathSelection();
                    return;
                }
                if (vecHit('paint.vec.bringFront')) {
                    e.preventDefault();
                    editor.reorderSelection('front');
                    return;
                }
                if (vecHit('paint.vec.bringForward')) {
                    e.preventDefault();
                    editor.reorderSelection('forward');
                    return;
                }
                if (vecHit('paint.vec.sendBackward')) {
                    e.preventDefault();
                    editor.reorderSelection('backward');
                    return;
                }
                if (vecHit('paint.vec.sendBack')) {
                    e.preventDefault();
                    editor.reorderSelection('back');
                    return;
                }
            }

            /*
             * 方向键微调。
             *
             * 步长可在设置里调整（含小数），Shift 保持十倍；位图像素操作仍走上面的整像素分支。
             * 节点工具下有选中锚点时，移动的是选中的锚点而不是整块图形。
             */
            if (!meta && e.key.startsWith('Arrow')) {
                const step = paintNudgeStep * (e.shiftKey ? 10 : 1);
                const by = e.key === 'ArrowLeft' ? vec(-step, 0)
                    : e.key === 'ArrowRight' ? vec(step, 0)
                        : e.key === 'ArrowUp' ? vec(0, -step) : vec(0, step);
                if (editor.tool === 'node' && editor.anchors.size > 0) {
                    e.preventDefault();
                    editor.nudgeAnchors(by);
                    return;
                }
                if (editor.selection.length) {
                    e.preventDefault();
                    editor.nudgeSelection(by);
                    return;
                }
            }

            if (e.key === 'Delete' || e.key === 'Backspace') {
                // 钢笔画到一半：删掉刚放下的那个点，接着画。
                if (editor.pen) {
                    e.preventDefault();
                    editor.penBackspace();
                    return;
                }
                // 节点模式下挑了点，删的是点；否则删的是整个图形。
                if (editor.tool === 'node' && editor.anchors.size > 0) {
                    e.preventDefault();
                    editor.deleteAnchors();
                    return;
                }
                if (editor.selection.length) {
                    e.preventDefault();
                    editor.deleteSelection();
                    return;
                }
            }
            if (e.key === 'Enter' && editor.pen) {
                e.preventDefault();
                editor.endPen();
                return;
            }
            if (e.key === 'Escape') {
                /*
                 * 这一下 Escape 是我们的，得挡住。
                 *
                 * 面板最大化之后，dock 把任何没被拦下的 Escape 当成「退出最大
                 * 化」。不挡的话，在编辑器里按 Escape 取消选中，会连带把整个面
                 * 板收回去 —— 编辑器直接从眼前消失。
                 *
                 * 只在手上真有东西可取消时才挡：什么都没选时这一下是留给 dock
                 * 的，不然最大化之后按 Esc 永远退不出来。
                 */
                if (!editor.dragging && !editor.pen && !editor.selection.length && !editor.anchors.size) {
                    return;
                }
                e.preventDefault();
                if (editor.dragging) {
                    editor.onPointerCancel();
                    return;
                }
                if (editor.pen) {
                    editor.endPen();
                    return;
                }
                editor.setSelection([]);
                editor.setAnchors(new Set());
                return;
            }
            // 挑中的点在角点/平滑点之间切换。
            if (!editor.bitmap && editor.tool === 'node' && editor.anchors.size > 0 &&
                vecHit('paint.vec.toggleCorner')) {
                e.preventDefault();
                editor.toggleJoin();
                return;
            }
            /*
             * 工具快捷键。
             *
             * 正在用钢笔画的时候不换工具 —— 那些字母在画到一半时按下去，多半
             * 是想输入什么而不是想换工具。
             */
            if (!meta && !editor.pen) {
                /* 同上，这一组是「造型编辑器 · 矢量」。 */
                const wanted = paintTool(e, 'paint.vec');
                // 这一组里也有不是工具的两条：调画笔 / 橡皮的粗细，别的工具在手上时不管。
                if (wanted === 'sizeUp' || wanted === 'sizeDown') {
                    if (editor.tool === 'brush' || editor.tool === 'eraser') {
                        e.preventDefault();
                        editor.adjustPaintSize(wanted === 'sizeUp' ? 1 : -1);
                    }
                    return;
                }
                if (wanted && VEC_TOOLS.has(wanted)) {
                    e.preventDefault();
                    editor.setTool(wanted as typeof editor.tool);
                }
            }
        };
        /*
         * 捕获阶段，不是冒泡阶段。
         *
         * dock 的「Escape 退出最大化」也挂在 window 上，而且是先注册的（面板先
         * 于里面的编辑器挂载），冒泡阶段按注册顺序走，它会跑在我们前面 —— 那时
         * defaultPrevented 还是 false，于是在编辑器里按一下 Escape，整个面板就
         * 收回去了。捕获阶段总是先于冒泡，我们标记过的这一下它就会让开。
         */
        window.addEventListener('keydown', onKey, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            if (pendingPaste.current !== null) {
                window.clearTimeout(pendingPaste.current);
                pendingPaste.current = null;
            }
        };
    }, [editor, paintNudgeStep]);

    /*
     * 一个给测试用的窗口。
     *
     * 画布是 canvas，外面看不见里面有什么 —— 没有可以查的 DOM 节点，选中了
     * 哪个点、锚点在屏幕上的哪里，都只在 React 里。自动化测试要能问到这些才
     * 能测得准，否则只能靠猜坐标，猜错了看起来就像功能坏了。
     */
    const probeId = React.useId();
    useEffect(() => () => {
        const globals = window as unknown as {__paint2?: Any; __paint2Editors?: Record<string, Any>};
        const probes = globals.__paint2Editors;
        if (probes) delete probes[probeId];
        if (globals.__paint2?.probeId === probeId) {
            globals.__paint2 = probes ? Object.values(probes).find(p => p.followMedia && p.source.kind === 'file') ??
                Object.values(probes)[0] : undefined;
        }
    }, [probeId]);
    useEffect(() => {
        const probe = {
            probeId,
            targetId,
            followMedia,
            externalRevision: fileSource ? externalRevision : 0,
            source: fileSource ? {kind: 'file', id: fileSource.id, revision: fileSource.revision,
                frame: fileIndex.current, identity: fileIdentity.current} :
                {kind: 'role', id: loaded.current?.costumeId ?? null, index},
            // 读的时候才量：这个 effect 每次渲染都跑，量一次就逼浏览器重排一次，拖动时每帧都在付。
            get visible() {
                return !!host.current?.getClientRects().length;
            },
            problem,
            doc: editor.doc,
            view: editor.view,
            /** 相机摆好了没有、还在读造型没有：探针拿它判断画布此刻到底画不画。 */
            posed,
            loading,
            selection: editor.selection,
            canUndo: editor.canUndo,
            canRedo: editor.canRedo,
            anchors: [...editor.anchors],
            tool: editor.tool,
            pen: editor.pen,
            /** 钢笔指针正对着什么（闭合、接上、接着画、加点……）。 */
            penTarget: editor.penView?.target ?? null,
            /** 钢笔预览段画到哪（吸附、Shift 约束过的），文档坐标。 */
            penTo: editor.penView?.to ?? null,
            style: editor.style,
            editing: editor.editing,
            guides: editor.guides,
            bitmap: editor.bitmap,
            brush: editor.brush,
            region: editor.region,
            shapePreview: editor.shapePreview,
            /** 矢量画笔各笔型 / 橡皮的粗细。 */
            paintSizes: editor.paintSizes,
            /** 画笔手上的笔型；探针用 setBrushKind 换，不用去点选项栏。 */
            brushKind: editor.brushKind,
            setBrushKind(kind: BrushKind) {
                editor.setBrushKind(kind);
            },
            /** 油漆桶要倒的渐变；null 是倒当前颜色。 */
            bucketPaint: editor.bucketPaint,
            sides: editor.sides,
            /** 某个节点的锚点在屏幕上的位置，测试拿它去点。 */
            anchorsOf(id: string) {
                const node = findNode(editor.doc, id);
                if (!node || node.kind !== 'path') {
                    return [];
                }
                const m = matrixTo(editor.doc, id);
                const out: {sub: number; index: number; x: number; y: number}[] = [];
                node.path.subPaths.forEach((sub, si) => {
                    sub.anchors.forEach((a, ai) => {
                        const p = toScreen(editor.view, apply(m, a.at));
                        out.push({sub: si, index: ai, x: p.x, y: p.y});
                    });
                });
                return out;
            },
            /** 某个节点的包围盒在屏幕上的位置，测试拿它跟画出来的像素比。 */
            boundsOf(id: string) {
                const node = findNode(editor.doc, id);
                const local = node ? localBounds(node) : null;
                if (!local) {
                    return null;
                }
                const m = matrixTo(editor.doc, id);
                const corners = [
                    vec(local.x, local.y),
                    vec(local.x + local.width, local.y),
                    vec(local.x + local.width, local.y + local.height),
                    vec(local.x, local.y + local.height)
                ].map(p => toScreen(editor.view, apply(m, p)));
                const xs = corners.map(p => p.x);
                const ys = corners.map(p => p.y);
                return {
                    x: Math.min(...xs), y: Math.min(...ys),
                    width: Math.max(...xs) - Math.min(...xs),
                    height: Math.max(...ys) - Math.min(...ys)
                };
            },
            /*
             * 让自动化脚本能改选中。
             *
             * 上面那些字段都是只读快照，验「选中带动界面」的时候没法从外面制造一次
             * 选中：鼠标点要先把文档坐标换算成屏幕坐标（画布可平移缩放，很容易算偏
             * 而点空），键盘又要求焦点正好在画布上。给一个直通的入口最省事，走的还
             * 是界面同一个 setSelection。
             */
            select(ids: string[]) {
                editor.setSelection(ids);
            },
            /** 探针用：像一次真的编辑那样提交一份文档（进撤销栈、触发保存与协作同步）。 */
            setDocForTest(next: Doc) {
                editor.setDoc(next);
            },
            /** 探针用：像拖动中那样改文档（不进撤销栈）。 */
            previewForTest(next: Doc) {
                editor.replaceDoc(next);
            },
            selectAll() {
                editor.setSelection(editor.doc.children.map(c => c.id));
            },
            /** 位图模式的笔刷设置，测试拿它换工具、调大小，省得去点工具条。 */
            setBrush(patch: Partial<typeof editor.brush>) {
                editor.setBrush({...editor.brush, ...patch});
            },
            /** 换工具。探针靠它挑工具，不用去猜工具条按钮的位置。 */
            setTool(id: string) {
                editor.setTool(id as typeof editor.tool);
            },
            /** 画布上的渐变控制器正盯着哪一层填充。 */
            gradientTarget: editor.gradientTarget,
            /**
             * 点开 / 收起某一层填充的渐变控制器 —— 界面上就是点一下填充面板那一行。
             * 控制器只在点开时画（见 useEditor 的 gradientTarget），探针要先调它。
             */
            setGradientLayer(layer: number | null) {
                editor.setGradientLayer(layer);
            },
            /** 渐变控制器每颗把手在屏幕上的位置 —— 探针要拖它们。 */
            gradientHandles() {
                const rig = gradientRig(editor.doc, editor.view, editor.gradientTarget);
                return rig
                    ? rig.handles.map(h => ({key: h.key, x: h.at.x, y: h.at.y}))
                    : [];
            },
            /*
             * 直接换一层填充。
             *
             * 界面上要点好几下才到得了角度 / 菱形渐变，而且每一下都依赖右栏此刻
             * 滚到了哪儿；验渲染的时候那些都是噪音。
             */
            setFill(id: string, layer: number, fill: Fill) {
                editor.setDoc(editFills(editor.doc, [id], fills =>
                    fills.map((f, i) => (i === layer ? fill : f))));
            },
            /*
             * 整份换掉。验导出和舞台时要摆出「挪过的、转过的、带效果的」几种图形，一样
             * 样点界面摆既慢又依赖布局；跟用户的一次编辑一样进撤销、写回造型。
             */
            setDoc(next: typeof editor.doc) {
                editor.setDoc(next);
            }
        };
        const globals = window as unknown as {__paint2?: typeof probe; __paint2Editors?: Record<string, typeof probe>};
        (globals.__paint2Editors ??= {})[probeId] = probe;
        // Keep the legacy probe on the file owner instead of a hidden pinned role editor.
        const fileOwner = Object.values(globals.__paint2Editors).find(p => p.followMedia && p.source.kind === 'file');
        globals.__paint2 = fileOwner ?? probe;
    });

    /** 放大镜在矢量模式里的取样，跟取色读同一个地方；见 onCanvas。 */
    const peek = useRef<((screen: Vec, span: number) => Peek | null) | null>(null);

    /*
     * 取色器要的那把钥匙。
     *
     * 读的是烤好的文档层而不是屏幕上那张：两张一样大，只是文档层上没叠选框和悬
     * 停描边 —— 指针正压在选框线上时，要取的是底下的颜色。取色取一个像素，放大镜
     * 取周围一片，走的是同一个函数，所以放大镜正中那一格就是点下去取到的。
     */
    const onCanvas = useCallback((el: HTMLCanvasElement | null, layer: () => HTMLCanvasElement | null) => {
        if (!el) {
            peek.current = null;
            editor.pickColour.current = null;
            return;
        }
        peek.current = (screen, span) => {
            const from = layer() ?? el;
            /*
             * 按画布实际的像素密度换算，不按 devicePixelRatio。
             *
             * Canvas 至少按 2 倍画（见 Canvas.tsx），1 倍屏上 devicePixelRatio 是 1
             * 而画布是 2 倍 —— 读到的是左上角那四分之一里的点，取色取到别处去。
             * 取整用 floor：指针落在哪个像素的方格里就是哪个。
             */
            const box = el.getBoundingClientRect();
            const ratio = box.width > 0 ? from.width / box.width : 1;
            return peekPixels(from, Math.floor(screen.x * ratio), Math.floor(screen.y * ratio), span);
        };
        editor.pickColour.current = screen => peek.current?.(screen, 1)?.colour ?? null;
    }, [editor.pickColour]);

    /*
     * 粘贴。
     *
     * 剪贴板里有图就落一个位图节点，有文字就落一个文字节点，都放在当前视野的
     * 正中 —— 粘贴的东西必须出现在看得见的地方，落在文档原点上等于没粘。
     *
     * 挂在 window 上而不是画布上：canvas 不能聚焦，拿不到 paste 事件；所以自
     * 己判断这个面板是不是当前该管事的那个。
     */
    /** 导入文件的那个函数定义在下面（要用到视野）；粘贴在它前面，经这个 ref 叫它。 */
    const importRef = useRef<(file: File) => void>(() => undefined);
    useEffect(() => {
        const findClipboardImage = (data: DataTransfer | null): File | null => {
            if (!data) {
                return null;
            }
            for (const item of [...(data.items ?? [])]) {
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) {
                        return file;
                    }
                }
            }
            for (const file of [...(data.files ?? [])]) {
                if (file.type.startsWith('image/')) {
                    return file;
                }
            }
            return null;
        };
        const onPaste = (e: ClipboardEvent): void => {
            const hostEl = host.current;
            if (!hostEl || !hostEl.getClientRects().length) {
                return;
            }
            if (isPaintTextInput(e.target) || isPaintTextInput(document.activeElement)) {
                return;
            }
            const active = document.activeElement;
            const panel = hostEl.closest('.paint-panel');
            const owned = active && active !== document.body && active !== document.documentElement
                ? (hostEl.contains(active) || Boolean(panel?.contains(active)))
                : (hostEl.matches(':hover') || Boolean(panel?.matches(':hover')));
            if (!owned) {
                return;
            }
            if (pendingPaste.current !== null) {
                window.clearTimeout(pendingPaste.current);
                pendingPaste.current = null;
            }

            const file = findClipboardImage(e.clipboardData);
            const rect = hostEl.getBoundingClientRect();
            const middle = editor.toDocumentPoint(vec(
                (rect.width || 800) / 2, (rect.height || 600) / 2
            ));

            if (file) {
                e.preventDefault();
                // 矢量模式下贴进来的是一张 GIF：照导入处理（动图落成会动的组件）
                if (!editor.bitmap && file.type === 'image/gif') {
                    importRef.current(file);
                    return;
                }
                const intoBitmap = Boolean(editor.bitmap);
                const a = editor.toDocumentPoint(vec(0, 0));
                const b = editor.toDocumentPoint(vec(rect.width || 800, rect.height || 600));
                const fit = 0.8 * Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
                const reader = new FileReader();
                reader.onload = () => {
                    const dataURI = String(reader.result);
                    const image = new Image();
                    image.onload = () => {
                        if (intoBitmap) {
                            editor.pasteImagePixels(image);
                        } else {
                            editor.addImage(image, dataURI, middle, {fit});
                        }
                    };
                    image.src = dataURI;
                };
                reader.readAsDataURL(file);
                return;
            }

            // 剪贴板里没有图片：保持原有内部节点 / 像素选区粘贴行为不变。
            if (editor.bitmap) {
                if (editor.pastePixels()) {
                    e.preventDefault();
                }
                return;
            }
            if (editor.pasteCopied()) {
                e.preventDefault();
                return;
            }

            const text = e.clipboardData?.getData('text/plain');
            if (text && text.trim()) {
                e.preventDefault();
                editor.addText(text, middle);
            }
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    }, [editor]);

    /* Drawing ------------------------------------------------------------ */

    const overlay = useCallback((ctx: CanvasRenderingContext2D, view: Viewport) => {
        /*
         * 造型条在播放：这一帧整个盖在画布上，底下那份文档原封不动。
         *
         * 画在覆盖层里而不是把文档换掉 —— 换文档就要 reset，reset 会退出像素模式，
         * 而位图造型装载完又会进去，于是一个位图矢量混着的角色播起来就在两种模式
         * 之间来回跳。这里连撤销栈、防抖保存、共用三选一都碰不到。
         *
         * 背景和网格用 draw 铺一遍空文档：光 fillRect 会把网格和舞台框一起抹掉。
         */
        if (previewFrame) {
            const ratio = ctx.getTransform().a || 1;
            draw(ctx, {
                doc: {...editor.doc, children: []},
                view,
                theme: paintTheme(theme),
                width: ctx.canvas.width,
                height: ctx.canvas.height,
                ratio,
                showGrid: true,
                stage: stageShown ? stageRect(editor.doc) : null
            });
            const img = onionImgs.current.get(previewFrame.url);
            if (img && img.complete && img.naturalWidth > 0) {
                const zoom = zoomOf(view);
                const centre = toScreen(view, editor.doc.rotationCentre);
                // 换算同洋葱皮：两张造型只有舞台格是共同的尺度。
                const scale = zoom * ((editor.doc.bitmapResolution ?? 1) / previewFrame.res);
                const box = previewFrame.box
                    ?? {x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight};
                ctx.drawImage(
                    img,
                    centre.x - ((previewFrame.rcx - box.x) * scale),
                    centre.y - ((previewFrame.rcy - box.y) * scale),
                    box.width * scale,
                    box.height * scale
                );
            }
            return;
        }
        // 洋葱皮:相邻造型按旋转中心对到当前造型的旋转中心上,淡淡画在下面。
        const ghosts = onionUrls ?? [];
        if (ghosts.length > 0) {
            const zoom = zoomOf(view);
            const centre = toScreen(view, editor.doc.rotationCentre);
            const res = editor.doc.bitmapResolution ?? 1;
            for (const ghost of ghosts) {
                const img = onionImgs.current.get(ghost.url);
                if (!img || !img.complete || img.naturalWidth === 0) {
                    continue;
                }
                // 相邻帧的一个单位换到当前文档里是 res / ghost.res 个单位：两边只有舞台格是共同的。
                const scale = zoom * (res / ghost.res);
                const box = ghost.box ?? {x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight};
                ctx.save();
                ctx.globalAlpha = 0.3;
                ctx.drawImage(
                    img,
                    centre.x - ((ghost.rcx - box.x) * scale),
                    centre.y - ((ghost.rcy - box.y) * scale),
                    box.width * scale,
                    box.height * scale
                );
                ctx.restore();
            }
        }
        drawOverlay(ctx, view, {
            doc: editor.doc,
            selection: editor.selection,
            hover: editor.hover,
            band: editor.band,
            dragging: editor.dragging,
            nodeMode: editor.tool === 'node',
            anchors: editor.anchors,
            pen: editor.penView,
            // 预览按笔型画：粗细、颜色、马克笔的半透明都跟抬手之后一样。
            paintStroke: editor.paintStroke ? {
                points: editor.paintStroke.points,
                width: editor.paintStroke.erase ? editor.paintSizes.eraser : editor.paintSizes[editor.brushKind],
                colour: editor.style.fills[0]?.kind === 'solid' ? editor.style.fills[0].colour : '#000000',
                alpha: editor.paintStroke.erase ? 1
                    : (brushSpec(editor.brushKind).alpha ?? 1) * (editor.style.fills[0]?.opacity ?? 1),
                erase: editor.paintStroke.erase
            } : null,
            guides: editor.guides,
            spacing: editor.spacing,
            // 选区那圈虚线 —— 不给的话圈完了屏幕上一点动静都没有，看着就像选框和
            // 套索这两个工具坏了。
            region: editor.bitmap && editor.region
                ? {id: editor.bitmap.id, region: editor.region}
                : null,
            pixelTransform: editor.bitmap && editor.pixelTransform
                ? {id: editor.bitmap.id, frame: editor.pixelTransform}
                : null,
            shape: editor.shapePreview,
            pixelGrid: editor.bitmap && editor.brush.hard ? editor.bitmap.id : null,
            pixelMode: editor.bitmap !== null,
            stage: stageShown ? stageRect(editor.doc) : null,
            // 渐变控制器的几何每帧现算：它跟着视口走，缓存下来缩放一下就错位了。
            gradient: gradientRig(editor.doc, view, editor.gradientTarget),
            theme: paintTheme(theme)
        });
    }, [editor.doc, editor.selection, editor.hover, editor.band, editor.dragging,
        editor.gradientTarget,
        editor.tool, editor.anchors, editor.penView, editor.guides, editor.spacing,
        editor.paintStroke, editor.paintSizes, editor.brushKind, editor.style,
        editor.bitmap, editor.brush.hard, editor.region, editor.pixelTransform, editor.shapePreview, theme, rev,
        stageShown,
        onionUrls, onionTick, previewFrame]);

    if (!targetId && !fileSource) {
        return <div className="p2-empty">{i18nT('没有选中角色')}</div>;
    }

    const zoom = zoomOf(editor.view);
    /*
     * 像素网格现在显示吗?
     *
     * 位图硬边模式、且放大到「一个像素 ≥ 8 屏幕像素」时,overlay 才画像素网格。只有
     * 这时候才把背景网格关掉(两层网格叠着糊);没到这个放大倍数就照常显示背景网格,
     * 免得一进编辑模式网格全没了、很违和。
     */
    const pixelGridShown = (() => {
        const b = editor.bitmap;
        if (!b || !editor.brush.hard) {
            return false;
        }
        const node = findNode(editor.doc, b.id);
        const s = node ? scaleOf(node.transform) : 1;
        return zoom * s >= 8;
    })();

    /*
     * 画布在页面上的位置，页面坐标换成画布坐标要用。
     *
     * 从自己的根元素往下找，不是 document.querySelector —— 同时开两块画板时全局找
     * 总是拿到第一块那张，于是在第二块上右键会选中错位置的东西。
     */
    const box = (): DOMRect =>
        host.current?.querySelector('.p2-canvas')?.getBoundingClientRect() ?? new DOMRect();

    const centre = (): {x: number; y: number} => {
        const box = host.current?.getBoundingClientRect();
        return vec((box?.width ?? 800) / 2, (box?.height ?? 600) / 2);
    };

    /*
     * 导入一个图片 / 动图 / 视频文件。
     *
     * 工具条「导入图片」「导入视频」和把文件拖到画布上都走这里：落成一个位图节点、中心对准
     * `screen`（不给就是视野正中）。比视野大的缩到视野的八成 —— 缩的是变换，像素原封不动。
     *
     * 静态图片落下之后直接进像素模式。GIF 动图和视频（mp4 / webm）落成一个会动的组件：字节原样
     * 带在节点上，不进像素模式（在上面画一笔就只剩第一帧了）。
     */
    const imageInput = useRef<HTMLInputElement>(null);
    const videoInput = useRef<HTMLInputElement>(null);
    const importImageFile = useCallback((file: File, screen?: {x: number; y: number}) => {
        const type = file.type.toLowerCase().split(';')[0].trim();
        const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
        const videoFormat = Object.keys(VIDEO_COSTUME_MIME).find(f => VIDEO_COSTUME_MIME[f] === type) ??
            (VIDEO_COSTUME_MIME[ext] ? ext : '');
        if (!videoFormat && !type.startsWith('image/')) {
            if (type.startsWith('video/')) {
                toast.warn(i18nT('只能导入 mp4 和 webm 视频'));
            }
            return;
        }
        // 落点在读文件之前就定下来：读大文件要一会儿，这期间视野可能已经挪了
        const where = editor.toDocumentPoint(screen ?? centre());
        const fitOf = (): number => {
            const at = host.current?.getBoundingClientRect();
            const a = editor.toDocumentPoint(vec(0, 0));
            const b = editor.toDocumentPoint(vec(at?.width ?? 800, at?.height ?? 600));
            return 0.8 * Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        };
        const place = (
            dataURI: string, more: {edit?: boolean; media?: RasterMedia; size?: {width: number; height: number}}
        ): void => {
            const image = new Image();
            image.onload = () => editor.addImage(image, dataURI, where, {fit: fitOf(), ...more});
            image.onerror = () => toast.error(i18nT('无法打开此文件：{name}', {name: file.name}));
            image.src = dataURI;
        };
        if (videoFormat) {
            void file.arrayBuffer().then(async buffer => {
                const bytes = new Uint8Array(buffer);
                const poster = await videoPosterOf(bytes, VIDEO_COSTUME_MIME[videoFormat]);
                place(poster.dataURI, {
                    media: {kind: 'video', format: videoFormat, bytes},
                    size: {width: poster.width, height: poster.height}
                });
            }).catch(() => toast.error(i18nT('浏览器无法播放此视频：{name}', {name: file.name})));
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            const dataURI = String(reader.result);
            if (type !== 'image/gif' && ext !== 'gif') {
                place(dataURI, {edit: true});
                return;
            }
            // GIF：多于一帧的才是动图，只有一帧的照普通图片处理
            void file.arrayBuffer().then(buffer => {
                const bytes = new Uint8Array(buffer);
                place(dataURI, gifInfo(bytes)?.animated ? {media: {kind: 'gif', format: 'gif', bytes}} : {edit: true});
            });
        };
        reader.readAsDataURL(file);
    }, [editor]);
    importRef.current = importImageFile;

    /*
     * 把自己登记成一个可以接东西的“站点”，跨画板拖动靠它找到彼此。
     *
     * 四个回调包着 editor 的 API，只把页面坐标换成文档坐标 —— transfer 不应该知道
     * 镜头、缩放这些东西，它只管“指针在谁头上”。editor 每次渲染都是新对象，盯它会让
     * 站点每帧重登一次，所以依赖留空；里面用到的都是稳定的 useCallback 和 ref。
     */
    useEffect(() => {
        editor.host.current = host.current;
        const el = host.current;
        if (!el) {
            return;
        }
        const inDoc = (page: {x: number; y: number}): {x: number; y: number} => {
            const at = box();
            return editor.toDocumentPoint(vec(page.x - at.left, page.y - at.top));
        };
        return register({
            host: el,
            take: (nodes, page) => editor.take(nodes, inDoc(page)),
            move: (ids, page) => editor.moveTaken(ids, inDoc(page)),
            keep: ids => editor.keepTaken(ids),
            discard: ids => editor.discardTaken(ids)
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /*
     * 从组件库拖进来的东西，落在松手的地方。
     *
     * 拖放带的只是个名字，dataTransfer 装不下一棵场景树 —— 而且库本来就是全局的，
     * 拿名字去取比把节点序列化进拖放事件里轻得多。
     */
    const stampAt = useCallback((item: Component, screen: {x: number; y: number}) => {
        // 位图节点存的是 dataURI，得先解回可渲染的图；见 components.ts。
        hydrate(item.nodes)
            .then(nodes => {
                if (nodes.length === 0) {
                    editor.say(i18nT('无法打开此组件'));
                    return;
                }
                editor.stamp(nodes, editor.toDocumentPoint(vec(screen.x, screen.y)));
            })
            .catch(() => editor.say(i18nT('无法打开此组件')));
        // editor 每次渲染都是新对象，盯它会让这个回调每次都变。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** 缩放到一个确切的倍数，以视野正中为中心。 */
    const zoomTo = (target: number): void => {
        touched.current = true;
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
        editor.setView(zoomBy(editor.view, next / zoomOf(editor.view), centre()));
    };
    const fitTo = (box: Rect | null): void => {
        const area = host.current?.getBoundingClientRect();
        touched.current = true;
        editor.setView(fit(box, {
            x: 0, y: 0, width: area?.width ?? 800, height: (area?.height ?? 600) - 44
        }, 48, MAX_ZOOM));
    };

    // 两条工具条都要用，所以先做出来。
    const zoomBar = (
        <div className="p2-zoom">
                    <button
                        type="button"
                        title={i18nT('撤销  Ctrl+Z')}
                        disabled={!editor.canUndo && !batchUndoable}
                        onClick={undoAny}
                    ><LuUndo2 size={17} /></button>
                    <button
                        type="button"
                        title={i18nT('重做  Ctrl+Shift+Z')}
                        disabled={!editor.canRedo && !batchRedoable}
                        onClick={redoAny}
                    ><LuRedo2 size={17} /></button>
                    <div className="p2-sep" />
                    <button
                        type="button"
                        title={i18nT('缩小')}
                        onClick={() => {
                            touched.current = true;
                            editor.setView(zoomBy(editor.view, 1 / 1.25, centre()));
                        }}
                    ><LuMinus size={17} /></button>
                    {zoomEdit !== null ? (
                        <input
                            className="p2-zoom-pct p2-zoom-input"
                            autoFocus
                            value={zoomEdit}
                            aria-label={i18nT('缩放')}
                            onFocus={e => e.currentTarget.select()}
                            onChange={e => setZoomEdit(e.target.value)}
                            onBlur={() => setZoomEdit(null)}
                            onKeyDown={e => {
                                e.stopPropagation();
                                if (e.key === 'Escape') {
                                    setZoomEdit(null);
                                } else if (e.key === 'Enter') {
                                    const value = parseFloat(zoomEdit.replace('%', ''));
                                    setZoomEdit(null);
                                    if (Number.isFinite(value) && value > 0) {
                                        zoomTo(value / 100);
                                    }
                                }
                            }}
                        />
                    ) : (
                        <button
                            type="button"
                            className="p2-zoom-pct"
                            title={i18nT('缩放')}
                            onClick={() => posed && setZoomEdit(String(Math.round(zoom * 100)))}
                            onContextMenu={e => {
                                e.preventDefault();
                                setZoomMenu({x: e.clientX, y: e.clientY});
                            }}
                        >{/* 相机还没摆好时这个数是没意义的（默认视口的 100%），先空着：
                               宽度由 CSS 定死，所以填上去的时候旁边两个按钮不会挪。 */}
                            {posed ? `${Math.round(zoom * 100)}%` : ''}</button>
                    )}
                    <button
                        type="button"
                        title={i18nT('放大')}
                        onClick={() => {
                            touched.current = true;
                            editor.setView(zoomBy(editor.view, 1.25, centre()));
                        }}
                    ><LuPlus size={17} /></button>
                    <div className="p2-sep" />
                    <button
                        type="button"
                        title={i18nT('适应内容')}
                        onClick={() => {
                            const box = host.current?.getBoundingClientRect();
                            touched.current = true;
                            // 同上：主动点的就不设上限。
                            editor.setView(fit(docBounds(editor.doc), {
                                x: 0, y: 0,
                                width: box?.width ?? 800,
                                height: (box?.height ?? 600) - 44
                            }, 48, MAX_ZOOM));
                        }}
                    ><LuMaximize size={16} /></button>
        </div>
    );

    return (
        // 图层卡片收起时，顶部工具栏那条轨道跟着往左铺 —— 见 --p2-lane-l。
        <ContextSlots>
        <div
            className={`p2${layersOff ? ' is-layers-off' : ''}`}
            ref={host}
            // 工具、属性的名字和快捷键一碰就显示，不等浏览器的 title；见 ui/instantTips
            data-instant-tips=""
            tabIndex={-1}
            onPointerDownCapture={e => focusPaintSurface(e.currentTarget, e.target)}
        >
            {/* 像素模式:整条工具+笔刷控件留在顶部横条,矢量的工具都收进左边竖栏。 */}
            {editor.bitmap ? (
                <div className="p2-topbar">
                    <BitmapTools editor={editor} />
                </div>
            ) : null}
            <div className="p2-body">
                {/*
                  * 像素模式的工具竖栏 —— 贴着画布左边，排在图层抽屉外面。
                  *
                  * 它是 .p2-body 的第一个 flex 项，画布从它右边开始：抽屉、把手和
                  * 感应带都是按 .p2-stage 定位的，所以竖栏既不会压住组件 / 图层抽
                  * 屉，抽屉滑出来也不会盖住工具。矢量模式没有它（那边的工具浮在画
                  * 布上）。
                  */}
                {editor.bitmap ? <BitmapRail editor={editor} /> : null}
                {/*
                  * 拖放接在整个舞台上，不是接在 Canvas 里。
                  *
                  * Canvas 头上还压着工具栏、图层卡片这些浮层，拖到它们上面松手就接不到了；
                  * 而从组件库（就在左边那张卡片里）拖出来的手必然要扫过卡片边上。
                  */}
                <div
                    className={`p2-stage${rulersOn ? ' has-rulers' : ''}`}
                    onDragOver={e => {
                        if (e.dataTransfer.types.includes(COMPONENT_MIME) ||
                            e.dataTransfer.types.includes('Files')) {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'copy';
                        }
                    }}
                    onDrop={e => {
                        // 从文件管理器拖进来的图片 / 动图 / 视频，落在松手的位置。
                        const picture = [...e.dataTransfer.files].find(f =>
                            f.type.startsWith('image/') || f.type.startsWith('video/') || /\.(mp4|webm)$/i.test(f.name));
                        if (picture) {
                            e.preventDefault();
                            const at = host.current?.getBoundingClientRect();
                            importImageFile(picture, vec(
                                e.clientX - (at?.left ?? 0), e.clientY - (at?.top ?? 0)
                            ));
                            return;
                        }
                        const name = e.dataTransfer.getData(COMPONENT_MIME);
                        if (!name) {
                            return;
                        }
                        e.preventDefault();
                        const item = components().find(c => c.name === name);
                        if (item) {
                            const at = box();
                            stampAt(item, {x: e.clientX - at.left, y: e.clientY - at.top});
                        }
                    }}
                >
                    {problem ? <div className="p2-problem">{problem}</div> : null}
                    {!editor.bitmap ? <><FreeTransformPanel key={`free:${collabKey}`} editor={editor} /><ShapeBuilderPanel key={`builder:${collabKey}`} editor={editor} /></> : null}
                    {/* 画布底部的状态条：现在在哪一层（隔离）、测到了什么。读数是只读的，不挡操作。 */}
                    {!editor.bitmap ? <div className="p2-status">
                        {editor.isolation.length ? <div className="p2-chip p2-isolation" role="status">
                            <button type="button" onClick={editor.leaveIsolation} title={i18nT('返回上一级')}>
                                <LuChevronLeft size={14} />
                            </button>
                            <span className="is-dim">{i18nT('正在编辑')}</span>
                            {/* 没起名的跟图层列表叫同一个名字（路径、图片、组……），不能一律叫「组」。 */}
                            {editor.isolation.map((id, i) => {
                                const node = findNode(editor.doc, id);
                                return <span key={id}
                                    className={i === editor.isolation.length - 1 ? 'is-current' : 'is-dim'}>
                                    {node ? nodeLabel(node) : i18nT('组')}</span>;
                            })}
                        </div> : null}
                        <MeasurementPanel editor={editor} />
                    </div> : null}
                    {/* 改了什么但看不出来的操作，在这里说一声；见 useEditor 的 say。
                        key 带上序号，同一句话连说两次也会重放一遍动画。 */}
                    {editor.flash ? (
                        <div key={editor.flash.n} className="p2-flash" role="status">
                            {editor.flash.text}
                        </div>
                    ) : null}
                    <Canvas
                        doc={editor.doc}
                        view={editor.view}
                        showGrid={!pixelGridShown}
                        onView={onView}
                        onReady={poseCamera}
                        hold={!posed}
                        overlay={overlay}
                        animate={Boolean(editor.region)}
                        onCanvas={onCanvas}
                        onMenu={at => {
                            /*
                             * 右键先把点到的东西选上。
                             *
                             * 不选的话，菜单里的「复制」作用在之前选中的东西上，
                             * 而人以为是在对刚点的那个操作 —— 这种错位在所有右
                             * 键菜单里都是同一个坑。
                             */
                            editor.selectAtScreen(vec(at.x - box().left, at.y - box().top));
                            setMenuAt(at);
                        }}
                        /* 播放预览盖着画布，这时候落笔等于蒙着眼画 —— 不接。
                           滚轮缩放和中键平移在 Canvas 里面，照旧能用。 */
                        onPointerDown={previewFrame ? undefined : editor.onPointerDown}
                        onPointerMove={editor.onPointerMove}
                        onPointerUp={editor.onPointerUp}
                        onPointerCancel={editor.onPointerCancel}
                        patchRef={editor.patch}
                        cursor={editor.bitmap ? editor.pixelCursor ?? bitmapCursor(editor.brush.tool)
                            // 取色是放大镜、画笔橡皮是笔尖圈，指针处都已经有东西了，不再叠一个系统光标。
                            : editor.tool === 'eyedropper' || editor.tool === 'brush' || editor.tool === 'eraser'
                                ? 'none' : editor.tool === 'pen' ? editor.penCursor ?? penCursor('none') : editor.handleCursor ?? (
                                editor.tool === 'select' ? 'default'
                                    : editor.tool === 'text' ? 'text' : 'crosshair')}
                    >
                        <TextEditor editor={editor} />
                        <BrushCursor editor={editor} />
                        <PickLoupe editor={editor} peek={peek} />
                    </Canvas>
                    {/*
                      * 标尺。
                      *
                      * 放在 Canvas 之后、浮动工具栏之前：它要压在画布上（画布是块
                      * 满铺的底），但不能压住工具栏和图层卡片那些要点的东西。选中
                      * 范围在标尺上标出来，所以要把选中的包围盒递给它。
                      */}
                    <Rulers
                        doc={editor.doc}
                        view={editor.view}
                        selection={selectionBounds(editor.doc, editor.selection)}
                        /* 标尺读的是同一个视图矩阵，相机没摆好它也会先标错一轮刻度。
                           让位的只是那两条 canvas，.p2-stage 上的 has-rulers 照旧，
                           所以画布的位置和尺寸不会因为这一下变来变去。 */
                        on={rulersOn && posed}
                    />
                    {/* 滚动条：反映视口在「内容 + 舞台」里的位置，拖它平移。相机摆好之前不出来。 */}
                    <Hold when={editor.dragging}>
                        <Scrollbars doc={editor.doc} view={editor.view} onView={onView} on={posed} />
                    </Hold>
                    {/*
                      * Figma 式:工具栏悬浮在画布顶部,缩放/撤销贴右上角。
                      *
                      * 两张卡片放在同一条 flex 轨道里,而不是各自 absolute —— 面板
                      * 一窄,原来那个「居中再左移 96px」的工具栏就会钻到缩放组底下,
                      * 工具图标整排点不到。交给 flex 之后挤不下也只是换行。
                      */}
                    <div ref={lane} className={`p2-lane${laneTight ? ' is-tight' : ''}`}>
                        {editor.bitmap ? null : (
                            <div className="p2-toolbar">
                                <Hold when={editor.dragging}>
                                    <Tools
                                        value={editor.tool}
                                        compact={compactTools}
                                        onChange={tool => {
                                            if (tool === 'image') {
                                                imageInput.current?.click();
                                            } else if (tool === 'video') {
                                                videoInput.current?.click();
                                            } else {
                                                editor.setTool(tool);
                                            }
                                        }}
                                        colour={
                                            <CurrentColour
                                                value={editor.style.fills[0]?.kind === 'solid'
                                                    ? editor.style.fills[0].colour : 'transparent'}
                                                onChange={editor.setCurrentColour}
                                            />
                                        }
                                    />
                                    <input
                                        ref={imageInput}
                                        type="file"
                                        accept="image/*"
                                        hidden
                                        onChange={e => {
                                            const file = e.target.files?.[0];
                                            e.target.value = '';
                                            if (file) {
                                                importImageFile(file);
                                            }
                                        }}
                                    />
                                    <input
                                        ref={videoInput}
                                        type="file"
                                        accept="video/mp4,video/webm,.mp4,.webm"
                                        hidden
                                        onChange={e => {
                                            const file = e.target.files?.[0];
                                            e.target.value = '';
                                            if (file) {
                                                importImageFile(file);
                                            }
                                        }}
                                    />
                                    {/* 节点 / 对称 / 变换 / 形状生成器 / 测量，都收在这一张条里。 */}
                                    <ContextBar editor={editor} />
                                    {editor.tool === 'brush' || editor.tool === 'eraser' ? (
                                        <PaintBar editor={editor} />
                                    ) : null}
                                    {SHAPE_TOOLS.includes(editor.tool) ? <ShapeBar editor={editor} /> : null}
                                    {editor.tool === 'pen' ? <PenBar editor={editor} /> : null}
                                    {editor.tool === 'fill' ? <BucketBar editor={editor} /> : null}
                                </Hold>
                            </div>
                        )}
                        {/*
                          * 撤销/重做/缩放两个模式都挂在右上角。
                          *
                          * 像素模式原来把这一组接在顶部横条末尾,那条本来就装不下,
                          * 结果最先被挤出去的就是它和「完成」。挪到这里既腾出了
                          * 二百多像素,两个模式的位置也终于一致了。
                          */}
                        <div className="p2-hud">{zoomBar}</div>
                    </div>
                    {/*
                      * 图层卡片，浮在画布左侧。
                      *
                      * 以前在右栏属性下面，两者抢同一列高度，改一个图层要先把属性
                      * 栏滑到底。左边自从造型列表搬走就空下来了，图层放这儿正好：跟
                      * 右边属性栏各占一侧，互不干涉。
                      */}
                    {/* 收起、碰边展开、把手钉住 —— 都在 Drawer 里，跟右边属性栏同一套。 */}
                    <Drawer
                        side="left"
                        open={!layersOff}
                        onToggle={() => setSidePanel('layers', layersOff)}
                        className="p2-layers-card"
                        /* 关了「靠近自动展开」就别再许诺碰一下左边会展开；见 ui/uiFlags.ts。 */
                        titles={{
                            open: hoverExpand ? i18nT('收起图层（鼠标移至左侧边缘时展开）') : i18nT('收起图层'),
                            closed: i18nT('保持展开图层')
                        }}
                    >
                        {/* 组件在上、图层在下：一个是“能往里放什么”，一个是“里面现在有什么”。 */}
                        <Hold when={editor.dragging}>
                            <ComponentsPanel
                                editor={editor}
                                onStamp={item => stampAt(item, centre())}
                            />
                            <Layers editor={editor} />
                        </Hold>
                    </Drawer>
                    {zoomMenu ? (
                        <SharedMenu
                            menu={{
                                x: zoomMenu.x,
                                y: zoomMenu.y,
                                items: [
                                    {label: i18nT('适应内容'), onClick: () => fitTo(docBounds(editor.doc))},
                                    {
                                        label: i18nT('适应舞台'),
                                        onClick: () => fitTo(stageRect(editor.doc))
                                    },
                                    ...[25, 50, 75, 100, 200, 400].map((pct, i) => ({
                                        label: `${pct}%`, border: i === 0, onClick: () => zoomTo(pct / 100)
                                    }))
                                ]
                            }}
                            onClose={() => setZoomMenu(null)}
                        />
                    ) : null}
                    <ContextMenu
                        editor={editor}
                        at={menuAt}
                        onClose={() => setMenuAt(null)}
                        onReplaceColour={() => {
                            if (menuAt) {
                                openRecolour(menuAt);
                            }
                        }}
                        extra={menuAt ? mediaMenu() : undefined}
                    />
                    {recolour ? (
                        <ReplaceColour
                            at={recolour.at}
                            colours={recolour.colours}
                            onApply={swap => {
                                setRecolour(null);
                                if (!editor.replaceColour(swap)) {
                                    toast.info(i18nT('此造型中没有此颜色'));
                                }
                            }}
                            onClose={() => setRecolour(null)}
                        />
                    ) : null}
                    {/* 这张图被共用时，第一笔改动落下问一句。portal 到 body，放哪儿都一样。 */}
                    {choice ? (
                        <ChoiceDialog
                            title={i18nT('此图另有 {others} 处使用', {others: choice.others})}
                            body={
                                <span>
                                    {i18nT('「{entry}」也被 {who} 使用', {
                                        entry: choice.entry,
                                        who: choice.shown.join('、') +
                                            (choice.others > choice.shown.length
                                                ? i18nT(' 等 {others} 处', {others: choice.others}) : '')
                                    })}
                                </span>
                            }
                            choices={[
                                {key: 'fork', label: i18nT('仅修改此角色')},
                                {key: 'all', label: i18nT('全部更新'), primary: true}
                            ]}
                            onChoose={decide}
                            escapeKey="fork"
                        />
                    ) : null}
                    {/*
                      * 转曲是不可逆的，动手之前问一句。
                      *
                      * 三个入口（属性栏的按钮、右键菜单、Ctrl+Shift+O）都走
                      * `editor.textToPathSelection`，拦在那里，这里只负责画。
                      */}
                    {editor.askTextToPath ? (
                        <ConfirmDialog
                            title={i18nT('将文字转换为轮廓？')}
                            body={
                                <span>
                                    {i18nT('转换后文字将变为矢量图形，可编辑锚点、进行布尔运算，但')}
                                    <strong>{i18nT('无法再编辑文字')}</strong>
                                    {i18nT('，字体、字号和文字内容都不再保留。')}
                                    <br />
                                    {i18nT('如需保留可编辑的版本，请先复制一份再转换。')}
                                </span>
                            }
                            confirmLabel={i18nT('转为轮廓')}
                            rememberKey={ASK_TEXT_TO_PATH}
                            onConfirm={editor.confirmTextToPath}
                            onCancel={editor.cancelTextToPath}
                        />
                    ) : null}
                </div>
                {/*
                  * 属性栏。
                  *
                  * 它的把手和碰撞区在外面一层（PaintPanel 的 .paint-dock-handle）——
                  * 收起属性栏要连带把序列帧那条也往右铺开，而序列帧是那一层的东西。
                  * 这里只放面板本身，别再套一层 Drawer：套了就有两个把手控同一个开关，
                  * 右边会并排冒出两个箭头。
                  */}
                <div className="p2-dock p2-costume-dock">
                    <div className="p2-inspector-heading">
                        <span>{i18nT('属性栏')}</span>
                        {inspectorPin}
                    </div>
                    <div className="p2-dock-props">
                        <Hold when={editor.dragging}>
                            <Design editor={editor} />
                        </Hold>
                    </div>
                </div>
            </div>
        </div>
        </ContextSlots>
    );
};

export default CostumeEditor;
