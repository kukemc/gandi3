import React, {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {LuChevronLeft, LuChevronRight, LuPin} from 'react-icons/lu';
import {engine, targetById} from '@/vm/engine';
import {useSettings} from '@/settings';
import {uiPx} from '@/ui/uiScale';
import {isModuleName} from '@/vm/sprites';
import {useCostumes} from '@/vm/useAssets';
import {chosenAsset, onCurrentAssetChanged} from '@/files/currentAsset';
import CostumeEditor, {type GifFrameOps, OnionGhost} from '@/paint2/ui/CostumeEditor';
import Timeline from './Timeline';
import GifTimeline from './GifTimeline';
import {easeAt} from './tweenFrames';
import {setTweenPrefs, useTweenPrefs} from './tweenPrefs';
import {CostumeItem} from '@/vm/useAssets';
import {onSidePanelsChanged, setSidePanel, sidePanels} from './panelPrefs';
import './paint.css';
import {registerEditorPage, reportEditorPage} from '@/collab/where';
import {t} from '@/i18n';
import {toast} from '@/ui/toast';
import {costumeChange, onCostumeHistorySelection} from './costumeHistory';
import {canRedoBatch, canUndoBatch, redoBatch, undoBatch} from './batchCostumes';
import {ownsPaintKey} from '@/paint2/ui/keyboard';
import {
    useImageSource, imageSource as currentImageSource, clearMediaSource, dropMediaSource, useMediaExternalRevision
} from '@/files/mediaOpen';
import {canEditMedia, costumeOfSource, mediaFileOf} from '@/files/mediaSource';
import {splitGifCostume} from './splitGif';
import type {GifDocument} from '@/files/gifFrames';
import type {GifTweenGroup} from './gifTweenGroups';
import {canExportGifWebm} from './exportGifWebm';
import {saveGifWebmProject} from './saveGifWebmProject';
import {createGifFrameCostumes, gifCostumeDestination} from './gifFramesToCostumes';
import GifCostumeDestinationDialog, {type GifCostumeDestination} from './GifCostumeDestinationDialog';
import {canEdit} from '@/collab/session';

/**
 * The costume tab: the sprite's costumes down the side, the editor beside
 * them.
 *
 * Selecting a costume shows it here rather than in a panel opened from a
 * preview -- listing and editing are the same place, as they are in Scratch
 * and in Gandi 2.0.
 *
 * The editor itself is scratch-paint, unchanged.  What is here is the wiring:
 * which costume it is showing, and what to do with the drawing when it changes.
 *
 * Costumes belong to a sprite, and this panel can be showing a sprite that is
 * not the one being edited -- so every call that would otherwise go through
 * vm.editingTarget names its target instead.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * 矢量造型的 viewBox，按资源缓存。
 *
 * 洋葱皮每次渲染都要重新算一遍相邻帧，SVG 文本不能每次都解码一遍。同一个 assetId
 * 内容不会变，所以存下来就够了；上限一小撮，够一个角色翻来覆去用。
 */
const viewBoxCache = new Map<string, OnionGhost['box']>();
const VIEWBOX_CACHE_MAX = 64;

const svgViewBox = (record: Any): OnionGhost['box'] => {
    const assetId = typeof record.assetId === 'string' ? record.assetId : null;
    if (assetId && viewBoxCache.has(assetId)) {
        return viewBoxCache.get(assetId) ?? null;
    }
    let box: OnionGhost['box'] = null;
    try {
        const text: string = record.asset?.decodeText?.() ?? '';
        const m = /<svg[^>]*\sviewBox\s*=\s*["']\s*([^"']+?)\s*["']/i.exec(text);
        const nums = m ? m[1].split(/[\s,]+/).map(Number) : [];
        if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
            box = {x: nums[0], y: nums[1], width: nums[2], height: nums[3]};
        }
    } catch {
        box = null;
    }
    if (assetId) {
        if (viewBoxCache.size >= VIEWBOX_CACHE_MAX) {
            viewBoxCache.delete(viewBoxCache.keys().next().value as string);
        }
        viewBoxCache.set(assetId, box);
    }
    return box;
};

/**
 * 洋葱皮要画的相邻帧:前一帧、后一帧。
 *
 * 图和旋转中心从 VM 造型记录里拿(CostumeItem 只有 url,旋转中心得回原始记录取)。
 * 按旋转中心对齐,paint2 那边就能把两帧叠正。
 *
 * 旋转中心是造型自己的坐标：位图是像素（高清位图一像素只有舞台半格，所以要带上
 * bitmapResolution），矢量是 SVG 用户坐标 —— 而 `<img>` 画出来的原点是 viewBox 的
 * 左上角，不是用户坐标的 (0, 0)，所以矢量的还得把 viewBox 一起带过去。以前这里
 * 两样都没给，虚影就按「图的左上角是 (0, 0)、一像素一格」画，viewBox 不从原点
 * 起或者位图是高清的，就偏到别处去了。
 */
/**
 * 一张造型画成虚影要的那几样：图、旋转中心、分辨率、viewBox。
 *
 * 洋葱皮的相邻帧和播放时的整帧预览是同一份东西 —— 两处都要把一张别的造型按旋转
 * 中心对到当前文档上，所以只留一份算法。
 */
const ghostOf = (
    records: Any[], costumes: CostumeItem[], i: number, side: 'prev' | 'next'
): OnionGhost | null => {
    const r = records[i] as Any;
    // 虚影要原图（叠在画布上按原尺寸画），不用缩略图；只取前后两张
    const url: string | null = costumes[i] ? (r?.asset?.encodeDataURI?.() ?? null) : null;
    if (!r || !url) {
        return null;
    }
    const vector = r.dataFormat === 'svg';
    return {
        url,
        rcx: r.rotationCenterX ?? 0,
        rcy: r.rotationCenterY ?? 0,
        res: vector ? 1 : (r.bitmapResolution ?? 1),
        box: vector ? svgViewBox(r) : null,
        side
    };
};

const onionNeighbours = (targetId: string, costumes: CostumeItem[], selected: number): OnionGhost[] => {
    const records = targetById(targetId)?.getCostumes() ?? [];
    const ghosts: OnionGhost[] = [];
    const add = (i: number, side: 'prev' | 'next'): void => {
        const ghost = ghostOf(records, costumes, i, side);
        if (ghost) {
            ghosts.push(ghost);
        }
    };
    if (selected - 1 >= 0) {
        add(selected - 1, 'prev');
    }
    if (selected + 1 < costumes.length) {
        add(selected + 1, 'next');
    }
    return ghosts;
};

/**
 * 面板宽度的档位。
 *
 * 分界点是从「顶部那条轨道要放得下工具栏 + 缩放组」反推出来的,见 paint.css 里
 * 自适应那一段。量的是面板自己的宽度,不是窗口的 —— 这块可以停靠、可以和角色树
 * 、积木栏并排,窗口 1920 的时候它也常常只有 690 宽。
 */
type Wide = 'lg' | 'md' | 'sm' | 'xs';

const widthClass = (w: number): Wide =>
    (w >= 1180 ? 'lg' : w >= 900 ? 'md' : w >= 620 ? 'sm' : 'xs');

/**
 * 左右两块浮层的宽度，拖它们靠画布的那条边调，记在这台机器上。
 *
 * 只在面板够宽（lg）时生效：窄档的宽度是为了给顶部轨道腾地方算出来的，不能让一个存下来的
 * 数把它顶翻。存的是未缩放的像素，用的时候再乘界面大小（`--g-ui`），拖的时候换算回来。
 */
const SIDE_KEY = {layers: 'paint2.layersW', dock: 'paint2.dockW'} as const;
// 默认和 paint.css 里的一致：右栏的路径按钮、封套那几行在 288 以下会折行、下拉被截断。
const SIDE_DEFAULT = {layers: 216, dock: 288};
const SIDE_RANGE = [184, 400] as const;

const readSide = (side: keyof typeof SIDE_KEY): number => {
    try {
        const n = Number(window.localStorage.getItem(SIDE_KEY[side]));
        return n >= SIDE_RANGE[0] && n <= SIDE_RANGE[1] ? n : SIDE_DEFAULT[side];
    } catch (e) {
        return SIDE_DEFAULT[side];
    }
};

const SideResize: React.FC<{
    side: keyof typeof SIDE_KEY;
    width: number;
    onWidth: (w: number) => void;
}> = ({side, width, onWidth}) => (
    <div
        className={`paint-side-resize is-${side}`}
        role="separator"
        aria-orientation="vertical"
        onDoubleClick={() => {
            onWidth(SIDE_DEFAULT[side]);
            try {
                window.localStorage.removeItem(SIDE_KEY[side]);
            } catch (e) { /* 存不下就只在这次会话里生效 */ }
        }}
        onPointerDown={e => {
            e.preventDefault();
            const target = e.currentTarget;
            target.setPointerCapture(e.pointerId);
            const startX = e.clientX;
            const start = width;
            const k = uiPx(1) || 1;
            let last = start;
            const move = (ev: PointerEvent): void => {
                const dx = (ev.clientX - startX) / k;
                last = Math.round(Math.min(SIDE_RANGE[1], Math.max(SIDE_RANGE[0],
                    start + (side === 'layers' ? dx : -dx))));
                onWidth(last);
            };
            const up = (): void => {
                target.removeEventListener('pointermove', move);
                target.removeEventListener('pointerup', up);
                target.removeEventListener('pointercancel', up);
                try {
                    window.localStorage.setItem(SIDE_KEY[side], String(last));
                } catch (err) { /* 同上 */ }
            };
            target.addEventListener('pointermove', move);
            target.addEventListener('pointerup', up);
            target.addEventListener('pointercancel', up);
        }}
    />
);

const PaintPanel: React.FC<{targetId: string | null; followMedia?: boolean}> = ({targetId, followMedia = false}) => {
    const globalImageSource = useImageSource();
    // Only the unpinned following panel owns the shared file source.
    const imageSource = followMedia ? globalImageSource : null;
    const externalRevision = useMediaExternalRevision('image');
    // 正在改的「文件」可以是作品里的一个文件，也可以是角色的一张 GIF 造型（双击画布上的动图进来的），见 mediaSource
    const imageFile = imageSource ? mediaFileOf(imageSource.id) : null;
    const sourceCostume = costumeOfSource(imageSource?.id);
    /*
     * 正在改帧的那张造型没了（被删、被拆开、撤销掉了），或者这块窗口已经换到别的角色：
     * 退回角色的造型。前一种不问（已经没东西可留）；后一种和换文件一样，有没保存的修改先问。
     */
    useEffect(() => {
        if (!sourceCostume) return;
        if (!imageFile) {
            dropMediaSource('image');
        } else if (targetId && sourceCostume.targetId !== targetId) {
            clearMediaSource('image');
        }
    }, [sourceCostume?.targetId, sourceCostume?.costumeId, Boolean(imageFile), targetId]);
    const [gif, setGif] = useState<GifDocument | null>(null);
    const [gifGroups, setGifGroups] = useState<GifTweenGroup[]>([]);
    const [fileFrame, setFileFrame] = useState(0);
    const [gifPlaying, setGifPlaying] = useState(false);
    const [gifOnion, setGifOnion] = useState(false);
    const [gifPreviewFrame, setGifPreviewFrame] = useState<number | null>(null);
    const [fileDirty, setFileDirty] = useState(false);
    const [saveFileRequest, setSaveFileRequest] = useState(0);
    /** 结构改动（复制/排序/删除/补间）之后 +1：帧下标可能没变，但那张帧已经换了。 */
    const [fileFrameTick, setFileFrameTick] = useState(0);
    /**
     * 改帧结构的操作在 CostumeEditor 那边执行 —— 按帧存的账（哪帧改过、改成哪份
     * 文档）只在它那儿，见那里的 GifFrameOps。
     */
    const gifOpsRef = useRef<GifFrameOps | null>(null);
    const [gifCreatingImages, setGifCreatingImages] = useState(false);
    const gifCreateRef = useRef<object | null>(null);
    const [gifDestination, setGifDestination] = useState<{initialTargetId: string; sourceId: string; revision: number} | null>(null);
    useEffect(() => {
        setGifDestination(null);
        setGifCreatingImages(false);
        return () => { gifCreateRef.current = null; };
    }, [imageSource?.id, imageSource?.revision]);
    const [gifExporting, setGifExporting] = useState(false);
    const gifExportRef = useRef<AbortController | null>(null);
    useEffect(() => {
        setGifExporting(false);
        return () => {
            gifExportRef.current?.abort(new DOMException('Export cancelled', 'AbortError'));
            gifExportRef.current = null;
        };
    }, [imageSource?.id, imageSource?.revision]);
    const gifGhostCache = useRef(new Map<string, string>());
    useEffect(() => {
        gifGhostCache.current.clear();
        return () => gifGhostCache.current.clear();
    }, [imageSource?.id, imageSource?.revision]);
    // 帧序列换了（改延时、改帧结构、存回新像素），洋葱皮/播放盖的那两张也得重画。
    useEffect(() => { gifGhostCache.current.clear(); }, [gif]);
    useEffect(() => {
        if (!gifPlaying || !gif?.frames.length) return undefined;
        const timer = window.setTimeout(() => setGifPreviewFrame(at => ((at ?? fileFrame) + 1) % gif.frames.length),
            gif.frames[gifPreviewFrame ?? fileFrame]?.delayMs ?? 100);
        return () => window.clearTimeout(timer);
    }, [gifPlaying, gif, fileFrame, gifPreviewFrame]);
    useEffect(() => { if (!gifPlaying) setGifPreviewFrame(null); }, [gifPlaying]);
    useEffect(() => { setGifPlaying(false); setFileFrame(0); }, [imageSource?.id, imageSource?.revision]);
    const costumes = useCostumes(targetId);
    /** 补间插几张、怎么缓动：跟角色造型补间共用一份习惯设置，见 tweenPrefs。 */
    const tweenPrefs = useTweenPrefs();
    const [onion, setOnion] = React.useState(false);
    const [shell, setShell] = useState<HTMLDivElement | null>(null);
    const [{width: panelWidth, height: panelHeight}, setPanelSize] = useState({width: 1180, height: 600});
    const size = widthClass(panelWidth);
    const [sideW, setSideW] = useState(() => ({layers: readSide('layers'), dock: readSide('dock')}));
    const {propsPinned} = useSyncExternalStore(onSidePanelsChanged, sidePanels);
    // 自动开合取决于当前画板，避免另一个停靠或浮动的画板改动这边的布局。
    const [hasSelection, setHasSelection] = useState(false);
    const [dockDismissed, setDockDismissed] = useState(false);
    const [dockHoverHeld, setDockHoverHeld] = useState(false);
    const dockHandle = useRef<HTMLButtonElement>(null);
    const onSelectionChange = useCallback((selected: boolean) => {
        setHasSelection(selected);
        if (!selected) {
            setDockDismissed(false);
        }
    }, []);

    useEffect(() => {
        if (!shell) {
            return undefined;
        }
        const observer = new ResizeObserver(entries => {
            const {width, height} = entries[0].contentRect;
            if (width > 0 && height > 0) setPanelSize({width: Math.round(width), height: Math.round(height)});
        });
        observer.observe(shell);
        return () => observer.disconnect();
    }, [shell]);

    /*
     * 告诉外面造型条有多高。
     *
     * 舞台缩成小窗贴在这块面板右下角时要躲开造型条（见 dock/floatContext.ts 和
     * paint.css 里的 --dock-inset-bottom）。造型条是内容撑起来的、还会折叠，
     * 静态写不出一个数，这里量了写进 --p2-tl-h：它自己的高度加上离底边那 12px。
     * 造型条是 Timeline 画的，换造型、换角色都可能重建，所以盯的是 shell，
     * 每次找一遍。
     */
    useEffect(() => {
        if (!shell) {
            return undefined;
        }
        let watched: Element | null = null;
        const ro = new ResizeObserver(() => {
            const strip = shell.querySelector<HTMLElement>('.p2-timeline');
            const h = strip ? strip.getBoundingClientRect().height : 0;
            shell.style.setProperty('--p2-tl-h', `${Math.round(h) + 12}px`);
            if (strip !== watched) {
                if (watched) {
                    ro.unobserve(watched);
                }
                watched = strip;
                if (strip) {
                    ro.observe(strip);
                }
            }
        });
        ro.observe(shell);
        return () => ro.disconnect();
        /*
         * 造型条整条换掉时（进出 GIF 的帧编辑、换角色）也要重量一次：旧的那条卸下来会报一次高度 0，
         * 新的那条挂上去时面板自己的尺寸没变，没人再量 —— 舞台小窗就按「没有造型条」压在它上面，
         * 正好盖住右端的保存。
         */
    }, [shell, imageSource?.id, Boolean(gif), targetId]);

    const dockOff = !propsPinned && (!hasSelection || dockDismissed);
    const pinTitle = propsPinned ? t('取消固定属性栏') : t('固定属性栏');
    const {hoverExpand} = useSettings();

    /*
     * 哪张造型开着，是这块画板自己的事。
     *
     * 以前存在 currentAsset 里——按角色存、全局共享，于是同一个角色开两块
     * 画板时两边总是同一张，想对照着改造型一和造型二根本做不到。现在各管各的。
     *
     * 资源管理器那边点造型仍然能打开（见下面那个 effect），只是不再反过来
     * 把所有画板都拽过去。
     */
    const [selected, setSelected] = useState(0);
    /*
     * 造型条正在播放时预览到哪一帧；null 是没在播。
     *
     * 播放**不动** selected：编辑器手里还是用户那张造型，画布上只是盖一张这一帧的
     * 图（见 CostumeEditor 的 preview）。让选中跟着播放跑的话，编辑器每帧都要重装
     * 一份文档 —— 位图和矢量混着放的角色于是在像素模式和矢量模式之间一秒切八次，
     * 左边工具竖栏和顶上那条横条装了又拆；顺带每帧惊动一次防抖保存、撤销栈和舞台
     * 预览。
     */
    const [preview, setPreview] = useState<number | null>(null);

    /*
     * 资源管理器里点一张造型，当前这块画板跟过去。
     *
     * 只听“真的发生了一次选择”（chosenAsset 不为 null），且只在值真变了的
     * 时候跟；自己在序列帧里切造型不会写回去，所以不会惊动其他画板。
     */
    const opened = useSyncExternalStore(onCurrentAssetChanged, () =>
        (targetId ? chosenAsset(targetId, 'costume') : null));
    useEffect(() => {
        if (opened !== null) {
            if (imageSource) {
                clearMediaSource('image');
                if (currentImageSource()) return;
            }
            setSelected(opened);
        }
    }, [opened, targetId]);

    /*
     * 换了角色就从头开始，上一个角色的下标对新角色没意义 —— 除非外面已经替这个角色
     * 点好了一张（资源面板「在画板中打开」、全局搜索跳过来的时候面板往往还没挂出来，
     * `dock.openBeside` 刚把它打开）。以前这里一律归零，而它排在上面那个 effect 后面，
     * 挂载那一刻把刚跟过去的那张又盖成了第一张：从资源面板打开的永远是造型 1，
     * 「全部更新」的预置也就落在了错的那张上。
     */
    useEffect(() => {
        setSelected(targetId ? (chosenAsset(targetId, 'costume') ?? 0) : 0);
    }, [targetId]);

    /*
     * scratch-paint keeps one paper.js project per editor and tears it down
     * when the costume changes.  It reads window.paper.projectReady to know
     * whether there is a project to tear down; without it being set, switching
     * costume or tool throws reading `dispose` of undefined and the drawing
     * never reaches the VM.  2.0's wrapper does the same thing.
     */
    useEffect(() => {
        const paper = (window as Any).paper;
        if (paper) {
            paper.projectReady = true;
        }
    });

    /*
     * A sprite with fewer costumes than before must not leave this pointing
     * past the end of the list.
     *
     * 按 VM 里此刻的张数夹，不按 `costumes.length`：`targetsUpdate` 是 VM 下一步才发的，
     * 「加一张再选中它」那一下，新造型已经在 VM 里而列表还是旧的 —— 按旧长度夹会把
     * 刚选中的新造型又夹回上一张，于是复制 / 新建 / 从库里加的都选不中。
     */
    useEffect(() => {
        const live = targetById(targetId ?? '')?.getCostumes?.().length
            ?? costumes.length;
        if (selected >= live && live > 0) {
            setSelected(live - 1);
        }
    }, [costumes.length, selected, targetId]);

    /*
     * 协作的跟随 / 跳转：这块画板开着哪张造型（按造型 id）报给协作，跟随时按对方的翻过来。
     * 三块侧栏开没开是各人自己的习惯，不跟。
     */
    const costumeIdNow = targetId ? targetById(targetId)?.getCostumes?.()[selected]?.id ?? null : null;
    useEffect(() => {
        reportEditorPage('paint', {costume: costumeIdNow});
    }, [costumeIdNow]);
    const targetRef = useRef(targetId);
    targetRef.current = targetId;
    useEffect(() => registerEditorPage('paint', state => {
        const want = state as {costume?: string | null} | null;
        if (!want) {
            return;
        }
        const tid = targetRef.current;
        const list = tid ? targetById(tid)?.getCostumes?.() ?? [] : [];
        const i = want.costume ? list.findIndex((c: Any) => c.id === want.costume) : -1;
        if (i >= 0) {
            setSelected(i);
        }
    }), []);
    useEffect(() => () => reportEditorPage('paint', null), []);
    // 探针：像在序列帧里点一张那样切造型
    useEffect(() => {
        if (import.meta.env.DEV) {
            (window as unknown as {__paintPanel?: unknown}).__paintPanel = {select: (i: number) => setSelected(i)};
        }
    });
    useEffect(() => onCostumeHistorySelection((tid, id) => {
        if (tid !== targetId) return;
        const target = targetById(tid);
        const at = id ? target?.getCostumeIndexById(id) ?? -1 : -1;
        setSelected(Math.max(0, at));
    }), [targetId]);
    // 删到零张后 CostumeEditor 卸载了，撤销键仍由这个面板接住，不能让最后一张恢复不了。
    useEffect(() => {
        if (!shell || !targetId || costumes.length) return;
        const onKey = (e: KeyboardEvent): void => {
            const key = e.key.toLowerCase();
            if (!(e.ctrlKey || e.metaKey) || !['z', 'y'].includes(key) || !ownsPaintKey(shell, e, true)) return;
            const redo = key === 'y' || e.shiftKey;
            if (redo ? canRedoBatch(targetId) : canUndoBatch(targetId)) {
                e.preventDefault();
                e.stopPropagation();
                void (redo ? redoBatch(targetId) : undoBatch(targetId));
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [shell, targetId, costumes.length]);
    if (imageSource && !imageFile) {
        return <div className="panel-placeholder">{t('无法读取此文件')}</div>;
    }
    if (!targetId && !imageFile) {
        return <div className="panel-placeholder">{t('没有选中角色')}</div>;
    }
    // A module is never drawn, so it has no 造型 worth showing. But old Gandi let a module carry
    // costumes, and an upgraded project still has them: those stay viewable and editable. Only the
    // empty module keeps the placeholder, so nothing invites adding costumes to a module.
    if (!imageFile && costumes.length === 0 && isModuleName(targetById(targetId)?.getName() ?? '')) {
        return <div className="panel-placeholder">{t('模块仅包含代码，没有造型')}</div>;
    }
    /*
     * 真的一张造型都没有才说这句话。
     *
     * useCostumes 现在同步读 VM（见 vm/useAssets），所以这里的空数组是「确实没有」，
     * 不再是「还没读到」—— 以前每次切到这一页都会先闪一下这句假的空状态。
     */
    const onStage = Boolean(targetById(targetId)?.isStage);
    /**
     * 新建一张空白造型并选中它，画布直接能画。造型条的「新建」和空状态的按钮是同一个动作。
     * 把 Promise 交回去：造型条要等它落定，才能把新造型搬进当时站着的那个文件夹（见 Timeline 的 addInto）。
     */
    const createBlank = (): Promise<void> => {
        const blank = {
            // 舞台上画的是一张背景。
            name: onStage ? t('背景') : t('造型'),
            dataFormat: 'svg',
            rotationCenterX: 0,
            rotationCenterY: 0,
            asset: engine.storage.createAsset(
                engine.storage.AssetType.ImageVector,
                'svg',
                new TextEncoder().encode(
                    '<svg xmlns="http://www.w3.org/2000/svg" ' +
                    'version="1.1" width="2" height="2" />'
                ),
                null,
                true
            )
        } as Any;
        blank.assetId = blank.asset.assetId;
        blank.md5 = `${blank.assetId}.svg`;
        return engine.vm.addCostume(blank.md5, blank, targetId)
            .then(() => {
                /*
                 * 空白造型的字节张张一样，资源库按 md5 会把它们认成一条共用的
                 * 条目，画第二张时就要问「还有 N 处在用」。新画的这张自成一条。
                 */
                try {
                    const list = targetById(targetId)?.getCostumes?.() ?? [];
                    const made = list[list.length - 1];
                    if (made?.id) {
                        engine.vm.library?.forkUse?.(targetId, 'costume', made.id);
                    }
                } catch {
                    // 没有资源库（打包模式）：共用也能画，不必打扰。
                }
                // 让造型条先拿到新列表，再选中新的那张（见上面夹下标那段）。
                engine.vm.emitTargetsUpdate?.();
                setSelected(costumes.length);
            });
    };
    // 一张造型都没有是合法状态（角色什么都不画）：说一句，给一个从零开始的按钮。
    if (!imageFile && costumes.length === 0) {
        return (
            <div className="panel-placeholder paint-empty paint-panel" ref={setShell} tabIndex={0}>
                <span>{onStage ? t('没有背景') : t('没有造型')}</span>
                <button
                    type="button"
                    className="paint-empty-create"
                    onClick={() => {
                        if (!targetId) return;
                        void costumeChange(targetId, t('新建造型'), createBlank)
                            .catch((e: Error | undefined) => toast.error(e?.message || t('新建造型失败')));
                    }}
                >
                    {onStage ? t('新建背景') : t('新建造型')}
                </button>
            </div>
        );
    }

    const target = targetById(targetId);
    // 换角色时 selected 归零要等 effect，这一帧先夹住，免得闪一下「造型不见了」。
    const shown = Math.min(selected, costumes.length - 1);
    const costume = target?.getCostumes()[shown];
    if (!costume && !imageFile) {
        return <div className="panel-placeholder">{t('造型不见了')}</div>;
    }
    // 播放预览的那一帧。越界的（列表刚变短）当没在播，别拿一个空记录去画。
    const previewGhost = preview === null || preview >= costumes.length
        ? null
        : ghostOf(target?.getCostumes() ?? [], costumes, preview, 'next');
    const gifGhost = (at: number, side: 'prev' | 'next'): OnionGhost | null => {
        const frame = gif?.frames[at];
        if (!frame || !gif) return null;
        let url = gifGhostCache.current.get(String(at));
        if (!url) {
            const canvas = document.createElement('canvas');
            canvas.width = gif.width;
            canvas.height = gif.height;
            canvas.getContext('2d')?.putImageData(frame.image, 0, 0);
            url = canvas.toDataURL('image/png');
            gifGhostCache.current.set(String(at), url);
        }
        return {url, rcx: gif.width / 2, rcy: gif.height / 2,
            res: 1, box: null, side};
    };

    /**
     * 改帧结构（复制 / 排序 / 删除 / 补间）的统一入口。
     *
     * 操作本身在 CostumeEditor 里做（账在那儿），这里只负责：停下播放、按它报回来的
     * 下标改选中、再 +1 那个 tick —— 删掉当前帧时下标可能一动不动，但那张帧已经换了，
     * 得让装载重跑一次。
     */
    const runGifOp = (op: (ops: GifFrameOps) => Promise<number | null>): void => {
        const ops = gifOpsRef.current;
        if (!ops) return;
        setGifPlaying(false);
        void op(ops).then(selection => {
            if (selection === null) return;
            setFileFrame(selection);
            setFileFrameTick(tick => tick + 1);
        }).catch(error => toast.error(String(error instanceof Error ? error.message : error)));
    };

    const doGifCreateImages = (at?: number, place?: GifCostumeDestination): void => {
        const ops = gifOpsRef.current;
        if (!ops || !imageFile || gifCreateRef.current) return;
        if (!canEdit('edit.costumes')) { toast.error(t('没有编辑造型的权限')); return; }
        if (at === undefined && !place) {
            if (!gifDestination) setGifDestination({initialTargetId: gifCostumeDestination(imageFile.owner) ?? '',
                sourceId: imageFile.id, revision: imageSource?.revision ?? 0});
            return;
        }
        const destination = place?.targetId ?? gifCostumeDestination(imageFile.owner);
        if (!destination) { toast.error(t('角色已不存在')); return; }
        const sourceId = imageFile.id;
        const revision = imageSource?.revision;
        const token = {};
        gifCreateRef.current = token;
        setGifCreatingImages(true);
        setGifPlaying(false);
        const isCurrent = (): boolean => gifCreateRef.current === token &&
            currentImageSource()?.id === sourceId && currentImageSource()?.revision === revision &&
            !!mediaFileOf(sourceId);
        // Snapshot includes current unsaved edits, while keeping the GIF ledger and grouping untouched.
        void ops.snapshot().then(snapshot => createGifFrameCostumes({snapshot, targetId: destination,
            baseName: imageFile.name, indices: at === undefined ? undefined : [at], isCurrent, folder: place?.folder}))
            .then(ids => toast.success(t('已创建 {n} 张图片', {n: ids.length})))
            .catch(error => { if (gifCreateRef.current === token) toast.error(String(error instanceof Error ? error.message : error)); })
            .finally(() => {
                if (gifCreateRef.current === token) { gifCreateRef.current = null; setGifCreatingImages(false); }
            });
    };

    /**
     * 把正在改的这张 GIF 造型拆成一帧一张造型。拆的是存下来的那份，所以有没保存的修改先说一声。
     * 拆完那张造型就没了，上面那个 effect 会带这块窗口退回角色的造型。
     */
    const doGifSplit = (): void => {
        if (!sourceCostume) return;
        if (fileDirty) {
            toast.warn(t('先保存再拆分'));
            return;
        }
        setGifPlaying(false);
        splitGifCostume(sourceCostume.targetId, sourceCostume.costumeId)
            .then(n => toast.success(t('已拆分为 {n} 张造型', {n})))
            .catch((error: Error) => toast.error(error.message));
    };

    const doGifWebmExport = (): void => {
        const ops = gifOpsRef.current;
        if (!ops || !imageFile || gifExportRef.current || !canExportGifWebm()) return;
        if (!canEditMedia(imageFile.id)) {
            toast.error(t('没有编辑权限'));
            return;
        }
        const sourceId = imageFile.id;
        const sourceRevision = imageSource?.revision;
        const isCurrent = (): boolean => {
            const source = currentImageSource();
            return source?.id === sourceId && source.revision === sourceRevision;
        };
        const controller = new AbortController();
        gifExportRef.current = controller;
        setGifExporting(true);
        setGifPlaying(false);
        // snapshot() rasterizes every edited per-frame doc without saving or clearing dirty state.
        void ops.snapshot().then(snapshot => saveGifWebmProject(sourceId, snapshot, controller.signal, isCurrent))
            .then(file => toast.success(t('已保存为 {name}', {name: file.fileName})))
            .catch(error => {
                if (!controller.signal.aborted) toast.error(String(error instanceof Error ? error.message : error));
            }).finally(() => {
                if (gifExportRef.current === controller) {
                    gifExportRef.current = null;
                    setGifExporting(false);
                }
            });
    };

    // 「改哪个角色的造型」现在由编辑器自己管，见 paint2/ui/CostumeEditor 里
    // 保存那一段 —— 它得在写回的那一刻才知道当时打开的是谁。

    return (
        <div
            className={`paint-panel is-w-${size}${dockOff ? ' is-dock-off' : ''}` +
                (propsPinned ? ' is-inspector-pinned' : '') +
                (panelHeight < 280 ? ' is-short' : '')}
            ref={setShell}
            style={size === 'lg' ? {
                ['--p2-layers-w' as string]: `calc(${sideW.layers}px * var(--g-ui, 1))`,
                ['--p2-dock-w' as string]: `calc(${sideW.dock}px * var(--g-ui, 1))`
            } : size === 'xs' && propsPinned ? {
                ['--p2-dock-w' as string]: `${Math.min(240, Math.round(panelWidth * 0.50))}px`,
                ['--p2-layers-w' as string]: `${Math.min(184, Math.round(panelWidth * 0.32))}px`
            } : undefined}
            data-costume-id={imageFile ? undefined : costume?.id}
            data-file-id={imageFile?.id}
        >
            {/* GIF 的返回 / 保存在底下那条帧编辑条的标题上（见 GifTimeline），不另占一条 */}
            {imageFile && !(imageFile.dataFormat.toLowerCase() === 'gif' && gif) ? <div className="paint-file-bar">
                <button type="button" onClick={() => clearMediaSource('image')}>
                    {sourceCostume ? t('← 返回造型') : t('← 角色造型')}
                </button>
                <span title={imageFile.path}>{sourceCostume ? imageFile.name : imageFile.path}</span>
                {externalRevision > 0 ? <b role="status">{t('文件已在别处更新；本地修改保留，保存将覆盖远端版本。')}</b> : null}
                {fileDirty ? <b>{t('● 未保存')}</b> : <span>{t('已保存')}</span>}
                <button type="button" onClick={() => setSaveFileRequest(n => n + 1)}>
                    {imageFile.dataFormat.toLowerCase() === 'gif' ? t('保存 GIF') : t('保存文件')}
                </button>
            </div> : null}
            {size === 'lg' ? (
                <>
                    <SideResize
                        side="layers"
                        width={sideW.layers}
                        onWidth={layers => setSideW(w => ({...w, layers}))}
                    />
                    <SideResize
                        side="dock"
                        width={sideW.dock}
                        onWidth={dock => setSideW(w => ({...w, dock}))}
                    />
                </>
            ) : null}
            <div className="paint-stage">
                {/*
                  * 新的矢量编辑器；见 paint2。
                  *
                  * 每块画布各管各的，所以不再需要 paint/owner 那套「谁在画」
                  * 的协调 —— 那是 paper.js 只有一个全局作用域逼出来的。
                  */}
                <div className="paint-editor-host">
                    <CostumeEditor
                        followMedia={followMedia}
                        targetId={targetId}
                        index={shown}
                        compactTools={size === 'xs' && propsPinned}
                        onSelectionChange={onSelectionChange}
                        inspectorPin={
                            <button
                                type="button"
                                className="p2-icon-button p2-inspector-pin"
                                aria-label={t('固定属性栏')}
                                aria-pressed={propsPinned}
                                title={pinTitle}
                                onClick={() => {
                                    setDockDismissed(false);
                                    setSidePanel('propsPinned', !propsPinned);
                                    if (propsPinned && !hasSelection) {
                                        dockHandle.current?.focus();
                                    }
                                }}
                            >
                                <LuPin size={15} aria-hidden="true" />
                            </button>
                        }
                        onionUrls={imageFile ? (gifOnion && gif ? [gifGhost((fileFrame - 1 + gif.frames.length) % gif.frames.length, 'prev'),
                            gifGhost((fileFrame + 1) % gif.frames.length, 'next')].filter((g): g is OnionGhost => !!g) : null) :
                            (onion && targetId ? onionNeighbours(targetId, costumes, shown) : null)}
                        previewFrame={imageFile ? (gifPreviewFrame === null ? null : gifGhost(gifPreviewFrame, 'next')) : previewGhost}
                        fileFrame={fileFrame}
                        fileFrameTick={fileFrameTick}
                        onFileFrames={setGif}
                        gifDocument={gif}
                        gifOpsRef={gifOpsRef}
                        onGifGroups={setGifGroups}
                        onFileDirty={setFileDirty}
                        saveFileRequest={saveFileRequest}
                    />
                </div>
                {/*
                  * 属性栏的抽屉把手。
                  *
                  * 放在这里而不是编辑器里面:收起属性栏要连带把序列帧那条也往右
                  * 铺开,而序列帧是这一层的东西 —— 状态放在共同的祖先上,两边才
                  * 不会各算各的。
                  */}
                <button
                    ref={dockHandle}
                    type="button"
                    className={`paint-dock-handle${dockHoverHeld ? ' is-hover-held' : ''}`}
                    /* 关了「靠近自动展开」就别再许诺鼠标移过去会展开 —— 那时候只认这颗按钮。 */
                    title={dockOff
                        ? t('保持展开属性栏')
                        : (hoverExpand ? t('收起属性栏（鼠标移至右侧边缘时展开）') : t('收起属性栏'))}
                    onPointerLeave={() => setDockHoverHeld(false)}
                    onClick={e => {
                        // 收起后等指针离开把手，再恢复把手的悬停展开。
                        setDockHoverHeld(!dockOff && e.currentTarget.matches(':hover'));
                        setDockDismissed(!dockOff && hasSelection);
                        setSidePanel('propsPinned', dockOff);
                    }}
                >
                    {dockOff ? <LuChevronLeft size={13} /> : <LuChevronRight size={13} />}
                </button>
                {/* 收起后贴右边缘的碰撞区，鼠标碰到就把属性栏推出来；见 paint.css。 */}
                {dockOff ? <div className="paint-dock-edge" /> : null}
                {imageFile?.dataFormat.toLowerCase() === 'gif' && gif ? (
                    <GifTimeline groups={gifGroups} gif={gif} selected={fileFrame} playing={gifPlaying} onion={gifOnion}
                        onSelect={at => { setGifPlaying(false); setFileFrame(at); }}
                        onPlay={() => setGifPlaying(v => !v)} onOnion={() => setGifOnion(v => !v)}
                        name={imageFile.name} dirty={fileDirty} stale={externalRevision > 0}
                        onSave={() => setSaveFileRequest(n => n + 1)}
                        onBack={() => clearMediaSource('image')}
                        backTitle={sourceCostume ? t('返回造型') : t('返回角色造型')}
                        onSplit={sourceCostume ? doGifSplit : undefined}
                        onDelay={(ms, all) => setGif({...gif, frames: gif.frames.map((frame, at) =>
                            all || at === fileFrame ? {...frame, delayMs: ms} : frame)})}
                        onDuplicate={(at = fileFrame) => runGifOp(ops => ops.duplicate(at))}
                        onMove={(by, at = fileFrame) => runGifOp(ops => ops.move(at, by))}
                        onRemove={(at = fileFrame) => runGifOp(ops => ops.remove(at))}
                        onDissolveGroup={id => gifOpsRef.current?.dissolveGroup(id)}
                        onRemoveGroup={id => runGifOp(ops => ops.removeGroup(id))}
                        onTween={(at = fileFrame) => runGifOp(ops => ops.tween(at, tweenPrefs.count,
                            value => easeAt(tweenPrefs.ease, value)))}
                        tweenCount={tweenPrefs.count} onTweenCount={count => setTweenPrefs({count})}
                        creatingImages={gifCreatingImages} canCreateImages={canEdit('edit.costumes') && !!gifCostumeDestination(imageFile.owner)}
                        onCreateImages={doGifCreateImages}
                        exporting={gifExporting} canExport={canExportGifWebm() && canEditMedia(imageFile.id)} onExport={doGifWebmExport}
                        onCancelExport={() => gifExportRef.current?.abort(new DOMException('Export cancelled', 'AbortError'))} />
                ) : !imageFile && targetId ? <Timeline
                    targetId={targetId}
                    costumes={costumes}
                    selected={selected}
                    onSelect={setSelected}
                    onPreview={setPreview}
                    onion={onion}
                    onToggleOnion={() => setOnion(v => !v)}
                    onCreate={createBlank}
                /> : null}
            </div>
            {gifDestination ? <GifCostumeDestinationDialog initialTargetId={gifDestination.initialTargetId}
                onCancel={() => setGifDestination(null)}
                onConfirm={place => {
                    const source = currentImageSource();
                    if (source?.id !== gifDestination.sourceId || source.revision !== gifDestination.revision) {
                        setGifDestination(null); return;
                    }
                    setGifDestination(null);
                    doGifCreateImages(undefined, place);
                }} /> : null}
        </div>
    );
};

export default PaintPanel;
