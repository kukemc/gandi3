import {installParticleBlockMenu} from '@/particles/blockMenu';
import {onUiScale, uiBlockScale, uiPx, uiScale} from '@/ui/uiScale';
import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {applyLocale, BLOCKS_MEDIA, loadBlockly} from '@/blocks/loadBlockly';
import {watchProcedureCarry} from '@/blocks/carryProcedures';
import {installExtensionBlocks, onExtensionBlocksRefreshed} from '@/blocks/extensions';
import {onPlaceholdersResolved, placeholdersIn} from '@/blocks/placeholders';
import {installMenus} from '@/blocks/menus';
import {installCopyDslMenu} from '@/blocks/copyDslMenu';
import {installFrameColour} from '@/blocks/frameColour';
import {installReplaceMenu} from '@/blocks/replaceMenu';
import {notifySourcesChanged, registerSourceWorkspace, updateView}
    from '@/blocks/dynamicCategories';
import {installGlobalProcedures} from '@/blocks/globalProcedures';
import {installVariableFieldFix, syncVariables} from '@/blocks/variables';
import {install as installVariablePrompt} from '@/blocks/variablePrompt';
import {install as installBlockDialog, clear as clearBlockDialog, onRequest, Request}
    from '@/blocks/customBlockBroker';
import CustomBlockDialog from '@/blocks/CustomBlockDialog';
import {installDragBridge, registerWorkspace} from '@/blocks/dragBridge';
import {restyleStackGlow} from '@/blocks/stackGlow';
import {syncStackGlow} from '@/blocks/syncStackGlow';
import {applyExecutionGlowEvent, registerExecutionGlowWorkspace} from '@/blocks/executionGlow';
import type {ExecutionGlowEvent} from '@/blocks/executionGlow';
import {
    beginViewEdit,
    endViewEdit,
    isViewEditing,
    joinMirror,
    leaveMirror,
    mirrorEvent,
    watchDrags
} from '@/blocks/mirror';
import {parkedState, parkWorkspace, takeWorkspace} from '@/blocks/workspacePool';
import {
    categoryOf, holdContentBox, mergeBoxes, rememberSizes, ScriptBox, sizeOfScript, skeletonOf, unionOf
} from '@/blocks/fillLayout';
import {installRichComments} from '@/blocks/comments/install';
import {trace} from '@/blocks/trace';
import {focusWorkspace, forgetIfFocused} from '@/blocks/paletteFocus';
import {installPinchZoom} from '@/blocks/pinchZoom';
import {draggingBlocks} from '@/blocks/dragState';
import {tidyLostLayout} from '@/blocks/lostLayout';
import {installCleanUp} from '@/blocks/arrangeApply';
import {installArrangeProMenu} from '@/blocks/arrangePro';
import {setInset} from '@/blocks/visibleArea';
import {
    blocksOfFile,
    claim,
    commentsOfFile,
    firstFileId,
    fileLabel,
    fileOfBlock,
    framesOfFile,
    getFile,
    listFiles,
    moveBlockToFile,
    onCodeFilesChanged,
    pageOfFrame,
    pagesOfIds
} from '@/files/codeFiles';
import {clearMoveRequest, MoveRequest, onMoveRequest} from '@/files/moveBroker';
import {currentFileOf, onCurrentFileChanged} from '@/files/currentFile';
import FilePicker from '@/files/FilePicker';
import {blocklyColours, blocklyGridColour, prepareBlockly} from '@/blocks/colours';
import {installBlockSounds} from '@/blocks/blockSounds';
import {installBlockTruncate} from '@/blocks/blockTruncate';
import {installBlockKeys} from '@/blocks/blockKeys';
import {
    clearSnippetNameRequest,
    finishSnippetNameRequest,
    installSnippetMenu,
    onSnippetNameRequest,
    SnippetNameRequest
} from '@/blocks/snippetMenu';
import {insertBlocksXml, insertSnippet, noteWorkspaceEvent} from '@/library/snippets';
import {installBackpackBlockMenu} from '@/apps/backpack/blockMenu';
import {blocksFromSvg} from '@/blocks/exportBlock';
import {toast} from '@/ui/toast';
import {hasLibraryType, libEntryIdsOf, readLibraryDrop} from '@/library/dnd';
import NameDialog from '@/ui/NameDialog';
import {engine} from '@/vm/engine';
import {canEdit as canEditCollab} from '@/collab/session';
import {isCodeScriptHeld} from '../codemode/collaboration';
import {isRestoringCodeMove} from '../codemode/moveTransaction';
import {useTheme} from '@/theme';
import {setSetting, TOOLBOX_STRIP_WIDTH, TOOLBOX_WIDTH_MAX, TOOLBOX_WIDTH_MIN, useSettings} from '@/settings';
import ToolboxPanel from './ToolboxPanel';
import Minimap from '@/blocks/minimap/Minimap';
import {getPaletteLayout, onPaletteLayoutChanged} from '@/blocks/paletteLayout';
import './panels.css';
import {t as i18nT} from '@/i18n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const targetInAnyScene = (id: string): Any => {
    const runtime = engine.vm.runtime;
    return runtime.scenes?.getTargetInAnyScene(id) ?? runtime.getTargetById(id);
};

/**
 * 成批拆积木时别每拆一块就重算一次滚动范围。
 *
 * `BlockSvg.dispose` 每拆**一块**（连同脚本里的每个子块）都调一次 `resizeContents()`，
 * 那是把工作区里所有顶层脚本的包围盒重算一遍。拆一页一万多块就是一万多次全量包围盒：
 * 实测换积木页时整页卡死 28～35 秒。`Workspace.clear` 不卡，因为它先关了 resize；
 * 这里照它的办法，全部拆完只算一次。
 *
 * 只在进来时 resize 是开着的才在出去时打开：填充中途 `Xml.domToWorkspace` 自己关着、
 * 排了一个 setTimeout 去开，那一次留给它。
 */
const withoutResize = <T, >(ws: Any, fn: () => T): T => {
    const was = ws?.resizesEnabled_ !== false && typeof ws?.setResizesEnabled === 'function';
    if (was) {
        ws.setResizesEnabled(false);
    }
    try {
        return fn();
    } finally {
        if (was) {
            ws.setResizesEnabled(true);
        }
    }
};

/** Whether a workspace event concerns a custom block definition. */
const touchesProcedures = (e: Any, workspace: Any): boolean => {
    if (!e || !workspace) {
        return false;
    }
    if (e.type === 'create' || e.type === 'delete') {
        const xml = e.xml ?? e.oldXml;
        if (!xml || typeof xml.getAttribute !== 'function') {
            return false;
        }
        /*
         * By asking the tree, not by turning it back into text.
         *
         * outerHTML serialises the whole script -- for a stack of two hundred
         * blocks that is a long string built to be thrown away, and this runs
         * once per block as a sprite's scripts arrive.  A custom block is
         * always the outermost block or one named inside it, and querySelector
         * answers that without writing anything down.
         */
        const type = xml.getAttribute('type');
        if (typeof type === 'string' && type.startsWith('procedures_')) {
            return true;
        }
        return !!xml.querySelector?.(
            '[type^="procedures_"], [type^="argument_reporter"]'
        );
    }
    if (e.type === 'change') {
        return workspace.getBlockById?.(e.blockId)?.type?.startsWith('procedures_') ?? false;
    }
    return false;
};

/**
 * One sprite's workspace.
 *
 * Several of these are alive at once, one per sprite the user has opened,
 * which is the thing Scratch cannot do.  Two consequences shape the code:
 *
 * The workspace is injected without a toolbox.  The palette is a panel of its
 * own, shared by every workspace, so a workspace that carried its own would be
 * both wasteful and wrong.
 *
 * Its change listener is bound to this sprite rather than to whichever sprite
 * is selected.  scratch-vm's usual listener routes to the editing target; with
 * two workspaces open, edits in the one that is merely visible would land on
 * the one that is selected.  blockListenerForTarget exists for this.
 */
/**
 * One file of one sprite's scripts.
 *
 * A sprite's scripts are kept in files -- see files/codeFiles -- and a panel
 * shows one of them: the scripts assigned to it, and nothing else.  The blocks
 * all still live in the one target, so the project a Scratch user opens is the
 * ordinary one; the file is a view, and which view is a property of the panel.
 *
 * A panel with no file named shows the sprite's first file, which is where a
 * project that has never been filed -- anything from Scratch -- has all of its
 * scripts.
 */

const BlocksPanel: React.FC<{
    targetId: string | null;
    fileId?: string | null;
    noToolbox?: boolean;
    /** 积木视图正被文件 / 代码视图盖着（WorkspaceHost）：盖着时不动，掀开时重量一次。 */
    covered?: boolean;
}> =
    ({targetId, fileId = null, noToolbox = false, covered = false}) => {
    const host = useRef<HTMLDivElement>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const workspace = useRef<any>(null);
    /** 卸载双指手势的那个函数；工作区换了或面板拆了都要调。 */
    const dropPinch = useRef<(() => void) | null>(null);
    /* ---- 内置积木栏 ----------------------------------------------------- */
    /*
     * 每个工作区面板自己带一个积木栏，半透明盖在一侧。
     *
     * 宽度三档：面板够宽就按用户拖出来的宽度（记在设置里，所有面板共用）；
     * 面板窄了或者用户点了折叠，就只留分类条，悬停展开；再窄就整个不放。
     * 宽度和阈值按 100% 界面的像素定义，跟着界面比例一起缩。
     */
    const toolboxSettings = useSettings();
    useSyncExternalStore(onUiScale, uiScale);
    // 小地图和积木栏读的是同一份设置。
    const {minimap: showMinimap, minimapSize, minimapCorner} = toolboxSettings;
    // 合并审核里嵌着的目标工作区不带积木栏：那里是对照着拖积木，不是写新积木。
    const embeddedToolbox = toolboxSettings.toolboxMode === 'embedded' && !!targetId && !noToolbox;
    const toolboxSide = toolboxSettings.toolboxSide;
    const areaRef = useRef<HTMLDivElement>(null);
    const [areaWidth, setAreaWidth] = useState(0);
    useEffect(() => {
        const el = areaRef.current;
        if (!el || !embeddedToolbox) {
            return undefined;
        }
        // 页签切走时面板是 display: none（keepMounted），量到的 0 不是真宽度：照收的话
        // 积木栏会被卸掉，切回来重挂，滚动位置和积木里填的值全丢、还闪一下默认样子。
        const ro = new ResizeObserver(() => {
            if (el.clientWidth > 0 || el.getClientRects().length > 0) {
                setAreaWidth(el.clientWidth);
            }
        });
        ro.observe(el);
        // 同一条规矩：开积木栏那一刻面板若正藏着，量到的 0 也不收，等 ResizeObserver 报真宽度。
        if (el.clientWidth > 0 || el.getClientRects().length > 0) {
            setAreaWidth(el.clientWidth);
        }
        return () => ro.disconnect();
    }, [embeddedToolbox]);
    const [toolboxFolded, setToolboxFolded] = useState(false);
    const [toolboxDrag, setToolboxDrag] = useState<number | null>(null);
    /*
     * 完整宽度和显示宽度分开。
     *
     * 积木栏内部**始终按完整宽度排版**，折叠只是外层容器裁掉一截、悬停再滑开
     * （panels.css 的 .blocks-toolbox.is-folded）。这样折起来和展开着是同一份
     * 布局、同一层毛玻璃，动画是一条 width 过渡，Blockly 一次 resize 都不用做。
     * 以前是真把容器缩到 80px，Blockly 自己的折叠逻辑接管后把积木列表探到毛玻璃
     * 外面去，样式就变了。
     */
    const toolboxFull = ((): number => {
        if (!embeddedToolbox || areaWidth < uiPx(300)) {
            return 0;
        }
        const want = uiPx(toolboxDrag ?? toolboxSettings.toolboxWidth);
        const cap = Math.max(uiPx(TOOLBOX_WIDTH_MIN), Math.floor(areaWidth * 0.55));
        return Math.min(Math.max(want, uiPx(TOOLBOX_WIDTH_MIN)), cap, uiPx(TOOLBOX_WIDTH_MAX));
    })();
    // 网格摆法是分类横排在顶上，没有「只留一条分类条」这回事，不折。
    const [paletteLayoutNow, setPaletteLayoutNow] = useState(() => getPaletteLayout());
    useEffect(() => onPaletteLayoutChanged(setPaletteLayoutNow), []);
    const toolboxIsFolded = paletteLayoutNow !== 'grid' && (toolboxFolded || areaWidth < uiPx(520));
    // 和 ToolboxPanel 的条宽取同一个整数；多留的像素会露出积木列表的边缘。
    const toolboxWidth = toolboxFull === 0 ? 0 :
        (toolboxIsFolded ? Math.round(uiPx(TOOLBOX_STRIP_WIDTH)) : toolboxFull);
    /*
     * 内置积木栏盖住了工作区的哪一条。
     *
     * 积木栏是**盖**在工作区上的，工作区自己的宽度是满的，所以「看得见多少」只有这
     * 里知道（哪一边、露出多宽、窄面板下压根没放）。凡是要把东西挪到视野里的地方都
     * 得刨掉这一条，否则挪过去的东西正好躲在积木栏底下 —— 小地图拖到最左端时最左边
     * 的积木就是这么不见的。见 blocks/visibleArea。
     *
     * 只算**露出来**的那点宽度：折着的时候悬停会滑开到完整宽度，那是纯 CSS 的一下，
     * 而且那会儿用户正对着积木栏，不该把视野算法一起带偏。
     */
    const hiddenEdge = embeddedToolbox && toolboxWidth > 0 ? {[toolboxSide]: toolboxWidth} : null;
    const hiddenEdgeRef = useRef(hiddenEdge);
    hiddenEdgeRef.current = hiddenEdge;
    const startToolboxGrip = (e: React.PointerEvent<HTMLDivElement>): void => {
        const area = areaRef.current;
        if (!area) {
            return;
        }
        e.preventDefault();
        const box = area.getBoundingClientRect();
        const grip = e.currentTarget;
        grip.setPointerCapture(e.pointerId);
        let last = toolboxFull / uiScale();
        const move = (ev: PointerEvent): void => {
            const raw = toolboxSide === 'left' ? ev.clientX - box.left : box.right - ev.clientX;
            last = Math.min(Math.max(Math.round(raw / uiScale()), TOOLBOX_WIDTH_MIN), TOOLBOX_WIDTH_MAX);
            setToolboxDrag(last);
        };
        const up = (): void => {
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', up);
            grip.removeEventListener('pointercancel', up);
            setToolboxDrag(null);
            setSetting('toolboxWidth', last);
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', up);
    };
    // How deep we are inside handling this workspace's own edit; see below.
    const selfEdit = useRef(0);
    const [error, setError] = useState<string | null>(null);
    const [blockRequest, setBlockRequest] = useState<Request | null>(null);
    // A script waiting to be told which file to move to; see files/moveBroker.
    const [moving, setMoving] = useState<MoveRequest | null>(null);
    // 右键「添加到资源库」问的名字；见 blocks/snippetMenu。
    const [naming, setNaming] = useState<SnippetNameRequest | null>(null);
    // 资源库里的一个代码片段正拖在这块工作区上面。
    const [scriptOver, setScriptOver] = useState(false);
    /**
     * 这一页里有多少块是占位的、来自哪些没加载的扩展。填完一页算一次。
     *
     * 占位块是灰的、写着类型名，但用户未必知道那意味着什么 —— 一条提示说清楚：
     * 扩展没到，积木先顶着，扩展到了会自己恢复。见 blocks/placeholders。
     */
    const [missing, setMissing] = useState<{count: number; extensions: string[]} | null>(null);
    /**
     * 这一页里没能放上工作区的脚本。
     *
     * 脚本放不上去时作品数据和运行都不受影响，只看工作区根本发现不了少了东西，所以要说
     * 一声。和 broken 分开：broken 决定「别再自动重放」，而协作中途出现的环同步后会自己
     * 好，得留着重放的机会。
     */
    const unplaced = useRef<Set<string>>(new Set());
    const [unplacedIds, setUnplacedIds] = useState<string[]>([]);
    const hurry = useRef<(key: number) => void>(() => undefined);
    // Blockly writes its colours into the SVG as it injects, so a theme switch
    // means injecting again rather than restyling.
    const theme = useTheme();
    // The blocks' language is baked in when they are built, as the colours
    // are, so a change to either means injecting again.
    const {locale} = useSettings();

    /*
     * Which file this panel is showing.
     *
     * A panel pinned to a file shows that one and nothing else.  A panel that
     * is not pinned follows the sprite, and so follows whichever of its files
     * the explorer last opened -- clicking a file in the tree switches this
     * workspace over, rather than opening another one.
     */
    const following = useSyncExternalStore(onCurrentFileChanged, () =>
        (targetId ? currentFileOf(targetId) : ''));
    const file = targetId ? (fileId ?? following ?? firstFileId(targetId)) : '';
    /*
     * 每一页有自己的工作区（建工作区那个 effect 依赖 file，换页 = 停放这一页、取回那一页）。
     * 工作区里的监听器、比对读的是这里，始终是眼下这一页。
     */
    const fileRef = useRef(file);
    fileRef.current = file;
    /** 工作区上现在摆的是哪一页（上一次整页装载或比对完的那页）。 */
    const shownPage = useRef('');
    // 协作的远程改动，拖动中攒成一批（见 onBlocksChanged 里 'remote' 那段）
    const pendingRemote = useRef({changed: [] as string[], removed: [] as string[], comments: false, frames: false, queued: false, rounds: 0});
    const framesNeedSync = useRef(false);

    /**
     * What a page holds: each script and note, and how big it is.
     *
     * The XML is left unwritten until each piece is wanted -- writing out every
     * script of a sprite with twenty-five thousand blocks is seconds of work,
     * and doing all of it before the first block reaches the screen is what
     * makes the editor look stuck.
     *
     * The size comes with it, because how the fill is paced depends on it: a
     * script of five thousand blocks cannot be put in without stopping
     * everything for several seconds, so it is not put in at the same time as
     * the small ones.  Counting them is one walk of the sprite's blocks, which
     * costs a few milliseconds and saves knowing nothing.  See loadPage.
     */
    /** 超过这个数的脚本按段向 VM 要 XML，理由见下面 pieces 的注释。 */
    const PIECES_FROM = 600;
    const pagePieces = (t: Any, pageId: string):
        {id: string; write: () => string; pieces?: () => string[]; size: number; far: number; x: number; y: number}[] => {
        const all = t.blocks._blocks as Record<string, Any>;
        const sizeOf = (id: string): number => {
            let n = 0;
            const seen = new Set<string>();
            // 显式栈，不递归：一条几千块的积木链（alt+拖着复制堆出来的）递归
            // 到几千层就 "Maximum call stack size exceeded"，整页积木装不出来。
            const stack = [id];
            while (stack.length > 0) {
                const at = stack.pop() as string;
                const block = all[at];
                if (!block || seen.has(at)) {
                    continue;
                }
                seen.add(at);
                n += 1;
                if (block.next) {
                    stack.push(block.next);
                }
                for (const input of Object.values(block.inputs ?? {}) as Any[]) {
                    if (input.block) {
                        stack.push(input.block);
                    }
                    if (input.shadow && input.shadow !== input.block) {
                        stack.push(input.shadow);
                    }
                }
            }
            return n;
        };
        const notes = commentsOfFile(targetId ?? '', pageId).map((id: string) => ({
            id,
            write: () => t.comments[id]?.toXML?.() ?? '',
            size: 1,
            far: 0,
            x: t.comments[id]?.x ?? 0,
            y: t.comments[id]?.y ?? 0
        }));
        /**
         * 从 root 往下（next、输入口）走，会不会走回**当前这条路上**的积木。
         *
         * 只看「走到过」不够：一块被两处引用（手改、程序生成的作品里有）不是环，VM 能
         * 正常写出 XML，积木库也放得下。当成环的话整串脚本写成空串、一声不响地消失。
         */
        const hasCycle = (tg: Any, root: string): boolean => {
            const finished = new Set<string>();
            const onPath = new Set<string>();
            const stack: {id: string; leaving: boolean}[] = [{id: root, leaving: false}];
            while (stack.length) {
                const {id, leaving} = stack.pop()!;
                if (leaving) {
                    onPath.delete(id);
                    finished.add(id);
                    continue;
                }
                if (onPath.has(id)) {
                    return true;
                }
                if (finished.has(id)) {
                    continue;
                }
                onPath.add(id);
                stack.push({id, leaving: true});
                const b = tg.blocks.getBlock(id);
                if (!b) {
                    continue;
                }
                if (b.next) {
                    stack.push({id: b.next, leaving: false});
                }
                for (const k in b.inputs) {
                    const inp = b.inputs[k];
                    if (inp.block) {
                        stack.push({id: inp.block, leaving: false});
                    }
                    if (inp.shadow && inp.shadow !== inp.block) {
                        stack.push({id: inp.shadow, leaving: false});
                    }
                }
            }
            return false;
        };
        const scripts = blocksOfFile(targetId ?? '', pageId).map((blockId: string) => {
            const block = all[blockId];
            // How far from the corner the workspace opens at, so that what is
            // on screen is built first and the rest arrives behind it.
            const x = block?.x ?? 0;
            const y = block?.y ?? 0;
            const size = sizeOf(blockId);
            return {
                id: blockId,
                /*
                 * 排队到真要放的时候才写：那时 VM 可能刚被协作改过、这串里出了环（交错落地留下的，
                 * 同步引擎马上会修好）。VM 序列化会在环上死循环，整页卡死 —— 有环就这一轮不放。
                 */
                write: () => (hasCycle(t, blockId) ? '' : t.blocks.blockToXML(blockId, t.comments) ?? ''),
                /*
                 * 大脚本按段要 XML，一段一段解析。
                 *
                 * 浏览器的 XML 解析器嵌套超过约 5000 层就拒收（"Excessive depth"），
                 * 一块积木沿 next 占两层，一条两千多块的长链整段解析要么报错要么
                 * **悄悄丢掉后半截**。VM 那边按 200 块一段给，每段自己是合法的
                 * XML；placeBig 把各段的链节拆下来再接成一串。
                 */
                pieces: size > PIECES_FROM && typeof t.blocks.blockToXMLPieces === 'function'
                    ? () => t.blocks.blockToXMLPieces(blockId, t.comments, 200) as string[]
                    : undefined,
                size,
                far: (x * x) + (y * y),
                x,
                y
            };
        });
        return notes.concat(scripts.sort((a, c) => a.far - c.far));
    };

    /**
     * A script big enough that building it cannot be interrupted.
     *
     * Blockly builds a script in one go -- there is no way in from the middle
     * -- so a script's size is the length of the shortest stall it can cause.
     * Six hundred blocks is roughly a tenth of a second on this machine, which
     * a person does not notice; the sprite in the test project has three
     * scripts of five and a half thousand, which is four seconds each, and
     * those have to wait for a moment when nobody is doing anything.
     */
    const HUGE_SCRIPT = 600;

    /**
     * Nothing has been touched for this long: a safe moment for a big one.
     *
     * Long enough that it is a pause rather than the gap between two
     * mousemoves, short enough that reading the screen for a second is enough
     * for the rest of the sprite to arrive.
     */
    const QUIET_MS = 700;

    /**
     * How long a big script may wait for that moment before it stops asking.
     *
     * Waiting for quiet is only ever an optimisation, and looking for the
     * script that has not arrived -- scrolling around the workspace hunting for
     * it -- is exactly the behaviour that keeps the workspace from ever going
     * quiet.  So the wait has an end: past this, the script is built at the
     * next opportunity that is not mid-drag, stall and all.  A stall the user
     * can see the reason for beats a script that never appears.
     */
    const BIG_WAIT_MS = 2500;

    /**
     * Put a page's scripts into the workspace without freezing it.
     *
     * Three things are going on:
     *
     *  - the ordinary scripts go in in slices of about a frame, so the first
     *    of them is on screen in well under a second and the rest arrive while
     *    it is being looked at;
     *  - the few enormous ones are held back, because building one is a stall
     *    of several seconds however it is sliced, and are put in one at a time
     *    only when nothing has been touched for a moment;
     *  - anything a drag is in the middle of stops the fill entirely until the
     *    drag is over.
     *
     * The result is that the workspace is usable straight away and the parts
     * that cost the most arrive in the gaps, rather than the editor being
     * unusable for ten seconds and then perfect.
     */
    const filling = useRef(0);
    /**
     * The scripts of this page that are not in the workspace yet.
     *
     * Whether the workspace agrees with the page is how a reload decides
     * whether to happen -- see showFile -- and for the seconds a big sprite
     * takes to fill, the honest answer is "not yet".  Without this, every
     * change that reached showFile during the fill read as a disagreement and
     * started the fill again from the top, which is what made dragging a block
     * throw the workspace back to its corner.
     */
    const pendingIds = useRef<Set<string>>(new Set());
    /**
     * 这一页里怎么放都放不进来的脚本。
     *
     * 一串脚本建到一半抛出去（作品里有块积木长得跟当前的定义对不上、缺的扩展顶
     * 上来的占位块接不住），`put` 会把已经建出来的半截清干净再放弃它。清干净之后
     * 工作区里就真的没有这串了，而 showFile 的比对正是「页面里有、工作区里没有」
     * 就补 —— 补一次抛一次，无限重来。所以记下来，比对时把它们算作已经交代过了。
     * 换页、或者缺的扩展到了要重来一遍时清空。
     */
    const broken = useRef<Set<string>>(new Set());
    /**
     * 把 VM 里属于这一页的代码框画到工作区上。
     *
     * 3.0 自己拼 XML 装页（见 loadPage），从来没走过 VM 的 emitWorkspaceUpdate，
     * 所以那里的 `<custom-frameset>` 一直没人读 —— 存过的作品打开来框全没了。
     * 框按 id 认它的积木，必须等积木都在工作区上再建；loadPage 填完（done）
     * 调这里。
     *
     * 一个角色的脚本分在几页里，框跟着它的积木走：框里第一块活着的积木在哪页，
     * 框就在哪页；一块积木都没有的空框放主页。框里只有一部分积木在这一页
     * （脚本被挪到别的文件去了）就只带在这一页的那些，VM 里的记录不动。
     *
     * 压着事件建：这些框 VM 早就有了，再发一遍 frame_create 只是白跑，而
     * 「有积木找不到」那条 frame_change 会把 VM 里的记录改掉。
     */
    const loadFrames = (blockly: Any, ws: Any, t: Any, pageId: string): void => {
        const frames = Object.values((t.frames?._frames ?? {}) as Record<string, Any>);
        if (frames.length === 0 || typeof ws.createFrame !== 'function' || !targetId) {
            return;
        }
        blockly.Events.disable();
        try {
            for (const frame of frames) {
                // 框画在哪一页就只在哪一页（见 codeFiles.pageOfFrame）。
                if (!frame?.id || pageOfFrame(targetId, frame) !== pageId) {
                    continue;
                }
                const ids: string[] = Array.isArray(frame.blocks) ? frame.blocks : [];
                const here = ids.filter(id => t.blocks.getBlock(id) && ws.getBlockById(id));
                const existing = ws.getFrameById?.(frame.id);
                if (existing) {
                    const currentIds: string[] = existing.getBlockIds?.() ?? [];
                    if (currentIds.length !== here.length || here.some(id => !currentIds.includes(id))) {
                        existing.setBlockIds?.(here);
                    }
                    if (existing.title !== frame.title) existing.setTitle?.(frame.title);
                    if (existing.color !== frame.color) existing.setColor?.(frame.color);
                    if (existing.locked !== !!frame.locked) existing.setLocked?.(!!frame.locked);
                    const rect = existing.getBoundingFrameRect?.();
                    if (rect && (rect.x !== frame.x || rect.y !== frame.y ||
                            rect.width !== frame.width || rect.height !== frame.height)) {
                        existing.setBoundingClientRect?.({x: frame.x, y: frame.y, width: frame.width, height: frame.height});
                    }
                    if (existing.isCollapsed !== !!frame.collapsed) existing.setCollapsed?.(!!frame.collapsed, false);
                    continue;
                }
                try {
                    ws.createFrame({
                        id: frame.id,
                        title: frame.title,
                        color: frame.color,
                        locked: !!frame.locked,
                        isCollapsed: !!frame.collapsed,
                        blocks: here,
                        x: Number(frame.x) || 0,
                        y: Number(frame.y) || 0,
                        width: Number(frame.width) || 0,
                        height: Number(frame.height) || 0
                    });
                } catch (err) {
                    console.warn('[blocks] 代码框放不上去，跳过', frame.id, err);
                }
            }
        } finally {
            blockly.Events.enable();
        }
    };

    const loadPage = (
        blockly: Any,
        ws: Any,
        t: Any,
        pageId: string,
        opts?: {only?: string[] | null}
    ): void => {
        // Only these scripts, and left alone whatever else is already there.
        const only = opts?.only ? new Set(opts.only) : null;
        // 协作按"角色 + 积木页"判断两人是不是在看同一处（指针、拖动预览只在同一页出现）
        ws.__collabPage = pageId;
        trace('填充', targetId, '页', pageId,
            only ? i18nT('只放 {size} 串', {size: only.size}) : i18nT('整页'),
            new Error(i18nT('调用来源')).stack?.split('\n').slice(2, 5).join(' ← '));
        // Anything still arriving from a previous page is not wanted now.
        const run = filling.current + 1;
        filling.current = run;

        /*
         * 坐标丢了的作品，先把这一页排开再去读积木。
         *
         * 有些工具重新序列化 sb3 时不写顶层脚本的 x/y，一个角色几十串脚本全落在
         * 原点，打开就是一团黑影。判据、排法、通知和撤销都在 blocks/lostLayout
         * 里；这里只管**时机**：必须赶在 `pagePieces` 读坐标之前，脚本才能一进来
         * 就落在排好的位置上，而不是先叠给人看一眼再跳开。
         *
         * 只在整页装载时排。`only` 那种是补几串回来（拖动、改定义之后重放），这
         * 时工作区上还有别的脚本按老坐标摆着，按这几串自己算出来的一列会直接盖上
         * 去。
         */
        if (!only && targetId) {
            try {
                tidyLostLayout(blockly, ws, targetId, pageId);
            } catch (err) {
                // 排不开也得把积木装出来：一团叠着的脚本仍然好过空白工作区。
                console.warn('[blocks] 排开丢了坐标的脚本失败', err);
            }
        }

        if (!only) {
            shownPage.current = pageId;
        }
        const pieces = pagePieces(t, pageId)
            .filter(piece => !only || only.has(piece.id));
        pendingIds.current = new Set(pieces.map(piece => piece.id));
        /*
         * 每串脚本最终占多大一块：骨架（还没建好的脚本先画一块占位）和固定的内容范围用的是
         * 同一份数据，见 blocks/fillLayout。注释不画骨架（只有一小块，到得也快）。
         */
        const vmBlocks = (t.blocks?._blocks ?? {}) as Record<string, Any>;
        const boxes: ScriptBox[] = [];
        for (const piece of pieces) {
            const top = vmBlocks[piece.id];
            if (!top) {
                continue;
            }
            const size = sizeOfScript(targetId ?? '', vmBlocks, piece.id);
            boxes.push({id: piece.id, x: piece.x, y: piece.y, w: size.w, h: size.h, cat: categoryOf(top.opcode)});
        }
        const skeleton = skeletonOf(ws);
        skeleton.show(boxes, !!only);
        if (!only) {
            // 整页重来：上一页放不进来的那几串跟这一页没关系了。
            broken.current = new Set();
            unplaced.current = new Set();
        } else {
            // 被点名要重放的，再给一次机会 —— 缺的扩展到了、定义改了，之前放不进
            // 来的现在多半放得进来。
            for (const piece of pieces) {
                broken.current.delete(piece.id);
                unplaced.current.delete(piece.id);
            }
        }
        const small = pieces.filter(piece => piece.size <= HUGE_SCRIPT);
        const huge = pieces.filter(piece => piece.size > HUGE_SCRIPT)
            // Smallest of the big ones first: the sooner each stall is over,
            // the sooner the next quiet moment can be used.
            .sort((a, c) => a.size - c.size);

        /*
         * 填充期间视口一步都不许动。
         *
         * 有两件事会把它顶走，两件都在真机上逐帧量过：
         *
         *  1. **滚动范围是一批批长出来的，而积木库每次重算都会把视口夹回范围里。**
         *     一块脚本放进来，`Xml.domToBlock` 就调一次 `resizeContents`，滚动条按
         *     新的内容包围盒重算把手位置，落在范围外的视口被 `constrainHandle_`
         *     夹到边上。刚打开的工作区停在原点，而这个角色的脚本离原点很远 ——
         *     视口就被一把拽到当时的内容左上角（实测一次跳 1662 个工作区单位），
         *     而那个「当时」还在变。
         *
         *  2. **原来这里「对齐视口」的办法本身会把视口甩出去。** 它走的是
         *     `scrollbar.set`：滚动条先按**上一次量到的内容尺寸**把收到的数折成把手
         *     位置，`setMetrics` 再按**这一次**的内容尺寸折回滚动量。平时两个尺寸
         *     一样，来回换算抵消；可 `Xml.domToWorkspace` 会先关掉 resize、再把重新
         *     打开推迟到一个 `setTimeout` 里，于是整场填充里滚动条量到的都是上一批
         *     的尺寸 —— 这一批内容长高三倍，「对齐」就把视口按三倍甩出去。实测在
         *     填充过程中来回跳 23134 个单位，正是用户说的「来回位移」。
         *
         * 所以视口一律不经滚动条摆：直接按 `setTopLevelWorkspaceMetrics_` 的算法写
         * 画布位移 —— 那是滚动量的定义，跟滚动条量到哪儿了无关。滚动条把手会在下一次
         * 真正的 resize（domToWorkspace 推迟的那个）里自己对齐。
         */
        /** 视口左上角现在对着画布的哪个点，像素（就是 metrics 的 viewLeft/viewTop）。 */
        const cameraNow = (): {left: number; top: number} | null =>
            (typeof ws.scrollX === 'number' && typeof ws.scrollY === 'number'
                ? {left: -ws.scrollX, top: -ws.scrollY}
                : null);
        /** 把视口左上角摆到某个点。 */
        const putCamera = (at: {left: number; top: number} | null): void => {
            if (!at || (ws.scrollX === -at.left && ws.scrollY === -at.top)) {
                return;
            }
            const now = ws.getMetrics?.();
            if (!now) {
                return;
            }
            ws.scrollX = -at.left;
            ws.scrollY = -at.top;
            const x = ws.scrollX + now.absoluteLeft;
            const y = ws.scrollY + now.absoluteTop;
            // translate 自己会排下一次裁剪，所以视口外的积木跟着一起对。
            ws.translate(x, y);
            ws.grid_?.moveTo?.(x, y);
        };
        /**
         * 放一批积木，视口钉住。
         *
         * 每一批各记各的位置，而不是整场填充记一个：两批之间用户自己滚了、缩放了，
         * 那是用户的意思，得跟着走；只有这一批自己引起的位移才要抹掉。
         *
         * 摆视口和排裁剪都不许把这条填充链带走 —— 这条链是一个个回调自己接自己的，
         * 中间断一次就再也接不上，界面上看到的就是长脚本那张卡片永远停在「待放置」。
         */
        const batch = <T, >(fn: () => T): T => {
            const at = cameraNow();
            try {
                return fn();
            } finally {
                try {
                    putCamera(at);
                    ws.intersectionObserver?.queueIntersectionCheck?.();
                } catch (err) {
                    console.warn('[blocks] 填充时对齐视口失败', err);
                }
            }
        };

        /*
         * 积木库自己重算滚动范围的时候，也得钉着相机。
         *
         * 一批一批地钉不够，量出来的：按批钉之后仍然整整跳一次 1625 个单位，之后每
         * 一批都老老实实把这个已经被夹歪的位置「保持」下去。跳的那一下不在任何一批
         * 里面 —— 给 `scrollX` 装了个 setter 抓调用栈，是这两条：
         *
         *  - `WorkspaceSvg.resize`（面板尺寸一变就由 `Blockly.svgResize` 调）。它直接
         *    `scrollbar.resize()`，**没有**像 `resizeContents` 那样把滚动量放回去，于是
         *    视口被 `constrainHandle_` 夹到当时的内容边上。填充中面板本来就在动
         *    （进度条、停靠布局落定），所以这一下几乎必中。
         *  - `resizeContents` 自己：`Xml.domToWorkspace` 把「重新打开 resize」推迟到一个
         *    `setTimeout` 里，那一次落在两批**之间**，按批钉钉不到。
         *
         * 所以给这个工作区的这两个方法各包一层：照常重算滚动范围（滚动条、滚轮都还是
         * 对的），只是重算完把相机摆回它进来时的地方。包装挂在实例上、按这一轮填充
         * 认领，填完或者这一轮作废就摘掉 —— 见 `done`。
         */
        const HELD_METHODS = ['resize', 'resizeContents'];
        const holdThroughResize = (): void => {
            const already = ws.fillCameraHold_;
            if (already) {
                // 上一轮还没收摊；同一层包装换这一轮接手，别再套一层。
                already.run = run;
                return;
            }
            const original: Record<string, Any> = {};
            for (const name of HELD_METHODS) {
                if (typeof ws[name] !== 'function') {
                    continue;
                }
                const inner = ws[name];
                original[name] = inner;
                ws[name] = function (...args: unknown[]): unknown {
                    const at = cameraNow();
                    const out = inner.apply(this, args);
                    putCamera(at);
                    return out;
                };
            }
            ws.fillCameraHold_ = {run, original};
        };
        const releaseResize = (): void => {
            const held = ws.fillCameraHold_;
            if (!held || held.run !== run) {
                return;
            }
            ws.fillCameraHold_ = null;
            for (const name of HELD_METHODS) {
                if (held.original[name]) {
                    ws[name] = held.original[name];
                }
            }
            // 摘掉之后认认真真算一次：填充期间滚动范围是跟着长的，但一直没人按最终的
            // 内容量过它。相机此刻已经在最终范围里（见下面那次提前夹），所以这一次
            // 不会把它挪走。
            //
            // 只在这个工作区还挂在面板上的时候算。填到一半用户切走了角色，它已经被
            // 停放起来、从文档里摘下来了（见 blocks/workspacePool），量一个不在文档里
            // 的工作区量到的是 0×0 —— 滚动位置会被按空尺寸算回原点，用户再回来时就
            // 不在他离开的地方了。面板自己的 ResizeObserver 躲的是同一个坑。
            if (workspace.current !== ws) {
                return;
            }
            try {
                ws.resizeContents?.();
            } catch (err) {
                console.warn('[blocks] 填完重算滚动范围失败', err);
            }
        };
        holdThroughResize();

        /*
         * 这一轮填完之后整页的内容范围。整页重填就是这些脚本的并集；只补几串时还要并上工作区里
         * 已经有的积木（问原型上的那个方法，绕过上一轮可能还挂着的固定范围）。
         */
        let whole = unionOf(boxes);
        if (whole && only) {
            const real = Object.getPrototypeOf(ws).getBlocksBoundingBox?.call(ws);
            if (real && (real.width > 0 || real.height > 0)) {
                whole = mergeBoxes(whole, real);
            }
        }

        if (!only) {
            blockly.Events.disable();
            try {
                // 清空同样会把滚动范围清掉，视口一样会被夹走。
                batch(() => ws.clear());
            } finally {
                blockly.Events.enable();
            }
            /*
             * 滚动范围按**最终**内容定一次，而不是等积木一批批长出来。
             *
             * 每串顶层脚本的坐标 VM 里就有（`pagePieces` 已经读过了），所以这一页填完
             * 之后内容的左上角在哪儿，一块积木都还没建的时候就知道。积木库夹视口用的
             * 下界是「内容左边 - 半屏」（`getContentDimensionsBounded_`），拿最终值先
             * 夹一次：该动的在第一块积木出现之前一次动完，之后每一批长出来的内容都在
             * 这条线的右边和下边，再也夹不动视口。
             *
             * 只往右下夹、不往左上拉：填充只会让内容往右下长，右边和下边的边界只会
             * 变松，永远顶不到视口。
             */
            const at = cameraNow();
            const now = at ? ws.getMetrics?.() : null;
            if (at && now && whole) {
                /*
                 * 整页的范围现在就知道（每串的坐标 + 量过 / 估出来的尺寸，见 blocks/fillLayout），
                 * 填充期间工作区只认它：滚动条从第一块积木出现起就是最终的长度和位置，放一批积木
                 * 不再改；滚轮按同一个范围换算，不会被拽歪。视口先夹进这个范围（算法照
                 * `getContentDimensionsBounded_`：内容四周各留半屏），之后不再有谁要夹它。
                 */
                const scale = ws.scale || 1;
                const vw = now.viewWidth;
                const vh = now.viewHeight;
                const cl = whole.x * scale;
                const cr = (whole.x + whole.width) * scale;
                const ct = whole.y * scale;
                const cb = (whole.y + whole.height) * scale;
                const minLeft = Math.min(cl - (vw / 2), cr - vw);
                const maxLeft = Math.max(cr + (vw / 2), cl + vw) - vw;
                const minTop = Math.min(ct - (vh / 2), cb - vh);
                const maxTop = Math.max(cb + (vh / 2), ct + vh) - vh;
                putCamera({
                    left: Math.min(maxLeft, Math.max(minLeft, at.left)),
                    top: Math.min(maxTop, Math.max(minTop, at.top))
                });
            } else if (at && now && pieces.length > 0) {
                const scale = ws.scale || 1;
                const nearest = pieces.reduce(
                    (corner, piece) => ({x: Math.min(corner.x, piece.x), y: Math.min(corner.y, piece.y)}),
                    {x: pieces[0].x, y: pieces[0].y});
                putCamera({
                    left: Math.max(at.left, (nearest.x * scale) - (now.viewWidth / 2)),
                    top: Math.max(at.top, (nearest.y * scale) - (now.viewHeight / 2))
                });
            }
        }
        if (whole) {
            // 填充期间工作区只认这个范围，填完（done）撤掉、按真积木校正一次。
            ws.fillBoxHold_?.release?.();
            ws.fillBoxHold_ = {run, release: holdContentBox(ws, whole, draggingBlocks)};
            // 照这个范围摆一次滚动条；batch 钉着视口。
            batch(() => ws.resizeContents?.());
        }

        /**
         * 视口现在框着工作区的哪一块（工作区坐标）。填充期间视口是钉住的，所以「先放哪串」
         * 可以按它排；用户自己滚了，`inView` 每次现问，跟着走。
         */
        const viewRect = (): {l: number; t: number; r: number; b: number} | null => {
            const m = ws.getMetrics?.();
            const sc = ws.scale || 1;
            if (!m || !(m.viewWidth > 0) || !(m.viewHeight > 0)) {
                return null;
            }
            return {l: m.viewLeft / sc, t: m.viewTop / sc, r: (m.viewLeft + m.viewWidth) / sc,
                b: (m.viewTop + m.viewHeight) / sc};
        };
        /**
         * 一串还没放的脚本有没有落在屏幕上。只知道它左上角在哪、有多少块：高度按每块
         * 20 个单位粗估（一句带一两个影子，一句约 45 个单位），宽度按 600 估。估宽一点没关系，
         * 代价只是早放一串。
         */
        const inView = (piece: {x: number; y: number; size: number}): boolean => {
            const v = viewRect();
            return !!v && piece.x <= v.r && piece.x + 600 >= v.l &&
                piece.y <= v.b && piece.y + (piece.size * 20) >= v.t;
        };
        /*
         * 小脚本按离**视口中心**多远排，而不是离原点多远。新工作区视口刚被夹到内容角上，两种
         * 排法差不多；可复用的工作区（停着时被改过、整页重建）视口停在用户离开时的地方，按原点
         * 排就是先放一堆看不见的。
         */
        {
            const v = viewRect();
            if (v) {
                const cx = (v.l + v.r) / 2;
                const cy = (v.t + v.b) / 2;
                const far = (p: {x: number; y: number}): number => ((p.x - cx) ** 2) + ((p.y - cy) ** 2);
                small.sort((a, c) => far(a) - far(c));
            }
        }

        // When the user last did anything, so a stall never lands on a drag.
        let touchedAt = 0;
        const touched = (): void => {
            touchedAt = performance.now();
        };
        // Moving the pointer is not doing anything, and a workspace being read
        // is a workspace with a pointer wandering over it -- counting that as
        // activity meant the quiet moment never came for anyone who was looking
        // at the screen.  A drag is caught by busy() instead.
        const watching = ['mousedown', 'wheel', 'keydown', 'touchstart'];
        for (const name of watching) {
            window.addEventListener(name, touched, {passive: true, capture: true});
        }
        const stopWatching = (): void => {
            for (const name of watching) {
                window.removeEventListener(name, touched, true);
            }
        };

        const put = (xml: string, id?: string): void => {
            try {
                putNow(xml, id);
            } finally {
                // 真积木到了（或者放不上、放弃了）：骨架在同一个任务里拿掉，中间不出帧。
                if (id) {
                    skeleton.remove(id);
                }
            }
        };
        const putNow = (xml: string, id?: string): void => {
            if (id) {
                pendingIds.current.delete(id);
            }
            if (!xml) {
                // 写不出来：这串脚本里有环（见 hasCycle）。
                if (id && t.blocks.getBlock(id)) {
                    console.warn('[blocks] 这串脚本里有环，没有放上工作区', id);
                    unplaced.current.add(id);
                }
                return;
            }
            /*
             * 已经在工作区上的就别再放一遍。
             *
             * 一次填充是分帧摊开的,排队期间用户还在编辑:一段脚本可能已经被拖进了某个
             * 参数槽,或者被别的路径先建好了。这时再放一次,Blockly 会因为 id 撞号而另
             * 发一个 —— VM 里一个,屏幕上两个,而且多出来的那个谁也不认。
             *
             * 整页填充前工作区是清空过的,所以这里不会误伤;refill 也会先 dispose 掉要
             * 重建的那几串。
             */
            if (id && (ws.getBlockById?.(id) || ws.getCommentById?.(id))) {
                return;
            }
            /*
             * 要么整串进来，要么一块都别留。
             *
             * `domToWorkspace` 不是原子的：它一块一块地建，建到哪块出问题就从哪儿
             * 抛出去，**已经建好的那半截全留在工作区上**，而且各自成了顶层块 ——
             * 顶层块的 x/y 是在整串建完之后才设的，所以它们全落在原点 (0,0)，摞成
             * 一堆。用户报的「加载积木会把积木原顺序挤掉」就是这一堆。
             *
             * 原来这里是让调用方 catch 了接着放下一串，半截没人收：屏幕上多出十几
             * 块认不出来的散积木，本来那串脚本的帽子也躺在原点。抛了就把这一趟新建
             * 出来的东西全部撤掉，剩下的脚本一个都不动位置。
             */
            const before = new Set<string>([
                ...(ws.getTopBlocks?.(false) ?? []).map((block: Any) => block.id),
                ...(ws.getTopComments?.(false) ?? []).map((note: Any) => note.id)
            ]);
            blockly.Events.disable();
            try {
                blockly.Xml.domToWorkspace(
                    blockly.Xml.textToDom(`<xml>${xml}</xml>`), ws
                );
            } catch (err) {
                for (const block of (ws.getTopBlocks?.(false) ?? []) as Any[]) {
                    if (!before.has(block.id) && block.workspace) {
                        block.dispose(false);
                    }
                }
                for (const note of (ws.getTopComments?.(false) ?? []) as Any[]) {
                    if (!before.has(note.id)) {
                        note.dispose();
                    }
                }
                if (id) {
                    broken.current.add(id);
                    unplaced.current.add(id);
                }
                throw err;
            } finally {
                blockly.Events.enable();
            }
        };

        /*
         * Show what has arrived.
         *
         * Blocks off screen are not drawn -- that is what makes a big
         * workspace bearable -- and which ones are off screen is worked out
         * when the view changes.  Filling is not a view change, so without
         * asking, nothing appears until something else happens to ask, and the
         * first slice may as well not have been hurried.
         */
        /*
         * How far along the fill is, in blocks rather than in scripts.
         *
         * Scripts are wildly uneven -- three blocks in one, five thousand in
         * the next -- so counting them would give a bar that races to nine
         * tenths and then sits there.  Only shown when there is enough to be
         * worth saying anything about; a sprite that arrives in one frame
         * should not flash a progress bar on the way past.
         */
        const total = pieces.reduce((n, piece) => n + piece.size, 0);
        const worthShowing = total > 500;
        let placed = 0;
        // 不再画进度条（还没到的脚本由骨架占位，见 blocks/fillLayout）；进度留在工作区上给探针看。
        const report = (): void => {
            if (worthShowing && filling.current === run) {
                ws.fillProgress_ = {done: placed, total};
            }
        };


        /*
         * 有人在拖，工作区就是用户的，谁也别动。
         *
         * 问的是 blocks/dragState 而不是「哪个工作区上挂着 currentGesture_」：
         * 一个收不了摊的残留手势（松手落在窗口外面、拖到一半切走窗口）会让这句话
         * 永远是真，于是这一整条填充链一步也走不下去 —— 长脚本那张卡片就永远停在
         * 「待放置」，点它也没用。见 dragState 里的整段说明。
         */
        const busy = (): boolean => draggingBlocks();

        /* --- building one enormous script without one enormous stall ----- */

        /**
         * Roughly how many blocks to build per frame inside a big script.
         *
         * The stall a script causes used to be its whole size, because Blockly
         * builds a script in one call and there is no way into the middle of
         * one.  There is a way in from the *outside*, though: a stack is a
         * chain of blocks joined at their next connections, and joining two
         * stacks is a connect() away.  So the script is cut into lengths, each
         * length built on its own frame, and the lengths joined back up.
         *
         * 120 是量出来的（拿一串 1347 块的脚本，一边放一边用 16ms 的定时器记它
         * 迟到多久）：250 一段时每段要占住主线程 ~280ms，手感上就是「卡一下」；
         * 120 一段是 ~120ms、整串 ~570ms；再切到 60 每段只剩 ~60ms，但段数翻倍、
         * 接头的开销上来，整串反而要 ~1000ms。
         */
        const SEGMENT_BLOCKS = 120;

        const childNamed = (el: Any, tag: string): Any => {
            for (const child of Array.from(el.children ?? []) as Any[]) {
                if (child.tagName === tag) {
                    return child;
                }
            }
            return null;
        };

        /** Unhook a chain into its links, each only itself and its inputs. */
        const unhookLinks = (root: Any): Any[] => {
            const links: Any[] = [];
            let at: Any = root;
            while (at) {
                const nextEl = childNamed(at, 'next');
                let following: Any = null;
                if (nextEl) {
                    following = childNamed(nextEl, 'block');
                    at.removeChild(nextEl);
                }
                links.push(at);
                at = following;
            }
            return links;
        };

        /** 一块积木连同它各个输入里的一切（拆下 next 之后）有多少块。 */
        const sizeOfLink = (el: Any): number => 1 +
            el.getElementsByTagName('block').length + el.getElementsByTagName('shadow').length;

        /**
         * 要单独建的一段，和建好之后接到哪。
         *
         * `attach` 为空的是整串的头，落在脚本自己的坐标上；否则接在 id 那块积木的 next 口上，
         * 写了 `input` 就是接进它那个语句口（C 形积木的肚子）。积木 id 是 VM 给的，建出来的积木
         * 用的是同一个 id，所以按 id 找得到要接的那块。
         */
        type Item = {root: Any; size: number; attach: {id: string; input?: string} | null};

        /**
         * 把一串脚本切成从上往下依次建的若干段。
         *
         * 沿 next 走，攒够 SEGMENT_BLOCKS 块切一刀。碰到一块自己就很大的 C 形积木（重复执行、
         * 如果……），把它肚子里太长的子栈先拿出来：C 形积木带着空口先建，子栈按同样的办法
         * 一段段接进它的语句口，嵌套的 C 递归处理。以前只在最外层的 next 处切，主体全塞在一个
         * 「重复执行」里的脚本只能一口气建完 —— 1300 块就是 1.5～2.8 秒的整页卡死。
         *
         * 从上往下建：脚本顶上那一截（多半就是屏幕上那一截）第一段就出来。原来是从最后一段
         * 往前建，理由是「接在下面要重排上面整串」；渲染冒泡后来改成挂在 next 口上的不重画
         * 上一块，实测（2081 块、18 段）从上往下 650 ms，从下往上反而要 760 ms。
         */
        const planOf = (links: Any[], doc: Any): Item[] => {
            const items: Item[] = [];
            const hook = (seg: Any[]): Any => {
                for (let i = 0; i < seg.length - 1; i++) {
                    const next = doc.createElement('next');
                    next.appendChild(seg[i + 1]);
                    seg[i].appendChild(next);
                }
                return seg[0];
            };
            const chain = (chainLinks: Any[], attach: Item['attach']): void => {
                let seg: Any[] = [];
                let size = 0;
                let at = attach;
                const flush = (): void => {
                    if (seg.length === 0) {
                        return;
                    }
                    const last = seg[seg.length - 1];
                    items.push({root: hook(seg), size, attach: at});
                    at = {id: last.getAttribute('id')};
                    seg = [];
                    size = 0;
                };
                for (const link of chainLinks) {
                    const belly: {input: string; first: Any}[] = [];
                    if (sizeOfLink(link) > SEGMENT_BLOCKS) {
                        for (const st of Array.from(link.children ?? []) as Any[]) {
                            /*
                             * VM 写 XML 时语句口也写成 `<value>`（不是 Blockly 的 `<statement>`），
                             * 两种都认。只拆「接着 next 的一串」：那一定是语句；参数里的一大坨
                             * 算式没有 next，也没有 previous 口可接，拆了只会接不上。
                             */
                            const first = st.tagName === 'statement' || st.tagName === 'value' ?
                                childNamed(st, 'block') : null;
                            // 子栈连同它后面接着的全算上（getElementsByTagName 数的是所有后代）。
                            if (first && childNamed(first, 'next') && sizeOfLink(first) > SEGMENT_BLOCKS / 2) {
                                st.removeChild(first);
                                belly.push({input: st.getAttribute('name'), first});
                            }
                        }
                    }
                    const s = sizeOfLink(link);
                    if (size > 0 && size + s > SEGMENT_BLOCKS) {
                        flush();
                    }
                    seg.push(link);
                    size += s;
                    if (belly.length > 0) {
                        // C 形积木得先在工作区里，肚子里的段才有地方接。
                        const id = link.getAttribute('id');
                        flush();
                        for (const part of belly) {
                            chain(unhookLinks(part.first), {id, input: part.input});
                        }
                        at = {id};
                    }
                }
                flush();
            };
            chain(links, null);
            return items;
        };

        /**
         * Put a big script in, a length at a time, then call `then`.
         *
         * 一段一帧，从上往下（见 planOf）。每段先建成一串独立的积木，再按 `attach` 接到已经
         * 建好的那块上：接在 next 口，或者接进 C 形积木的语句口。
         *
         * Every length is built at the script's own coordinates, so the script
         * grows downwards from where it belongs rather than assembling itself
         * somewhere else and jumping into place.
         */
        const placeBig = (
            piece: {id: string; write: () => string; pieces?: () => string[]; size: number; x: number; y: number},
            written: string,
            then: () => void
        ): void => {
            const whole = (): void => {
                /*
                 * 放不下也要往下走。
                 *
                 * 这是最后一条路（分段失败才落到这儿），它再抛，这一串就是放不进去
                 * 了 —— 但队列后面还排着别的脚本，整条链不能陪它一起停。
                 */
                try {
                    batch(() => put(written, piece.id));
                } catch (err) {
                    console.warn('[blocks] 这串长脚本放不进去，跳过', piece.id, err);
                }
                pendingIds.current.delete(piece.id);
                placed += piece.size;
                report();
                then();
            };
            let dom: Any = null;
            let items: Item[] = [];
            try {
                let links: Any[] = [];
                let doc: Any = null;
                // written 为空就是有环：blockToXMLPieces 沿 next 走，碰上环出不来。
                if (piece.pieces && written) {
                    // 一段一段解析，各段的链节拆下来汇成一串。
                    for (const text of piece.pieces()) {
                        const part = blockly.Xml.textToDom(`<xml>${text}</xml>`);
                        if (!part || part.tagName !== 'xml' || part.getElementsByTagName('parsererror').length > 0) {
                            throw new Error(i18nT('此段 XML 无法解析'));
                        }
                        const root = part.firstElementChild;
                        if (!root || root.tagName !== 'block') {
                            throw new Error(i18nT('此段内容不是积木'));
                        }
                        doc = part.ownerDocument;
                        for (const link of unhookLinks(root)) {
                            links.push(link);
                        }
                    }
                    dom = doc.createElement('xml');
                } else {
                    dom = blockly.Xml.textToDom(`<xml>${written}</xml>`);
                    const root = dom.firstElementChild;
                    if (root && root.tagName === 'block') {
                        links = unhookLinks(root);
                        doc = dom.ownerDocument;
                    }
                }
                if (doc && links.length > 0) {
                    items = planOf(links, doc);
                }
            } catch (err) {
                console.warn('[blocks] 长脚本分段解析失败，改为整段放置', err);
                items = [];
            }
            if (items.length < 2 || items.some(item => item.attach && !item.attach.id)) {
                // XML this does not understand, or blocks without ids to join on.
                whole();
                return;
            }
            let at = 0;
            // 分段之前工作区上有哪些顶层块：一段建到一半抛出去的话，靠这份名单把这一串
            // 已经建出来的全部收走（接上去的都挂在头一段下面，头一段也是新的顶层块）。
            const beforeBig = new Set<string>(
                ((ws.getTopBlocks?.(false) ?? []) as Any[]).map(block => block.id));
            const one = (): void => {
                if (filling.current !== run || !workspace.current) {
                    // 这一轮填充已经作废（换了页/换了角色），或者面板的工作区被收走
                    // 了。收摊，别把 building 留成真 —— 留着的话卡片会永远写着
                    // 「正在放置长脚本…」，而没有谁还会去放它。
                    building = false;
                    done();
                    return;
                }
                // 这一段没放成的话是哪儿出的错；收拾干净之后才改走整段那条路。
                let failed: unknown = null;
                batch(() => {
                    try {
                        blockly.Events.disable();
                        try {
                            const item = items[at];
                            item.root.setAttribute('x', String(piece.x));
                            item.root.setAttribute('y', String(piece.y));
                            const holder = dom.cloneNode(false);
                            holder.appendChild(item.root);
                            const ids = blockly.Xml.domToWorkspace(holder, ws);
                            const block = ws.getBlockById(ids[0]);
                            if (!block) {
                                throw new Error(i18nT('此段创建失败'));
                            }
                            if (item.attach) {
                                const host = ws.getBlockById(item.attach.id);
                                const socket = item.attach.input ?
                                    host?.getInput?.(item.attach.input)?.connection :
                                    host?.nextConnection;
                                if (!socket || !block.previousConnection || socket.isConnected?.()) {
                                    throw new Error(i18nT('此段无法连接'));
                                }
                                socket.connect(block.previousConnection);
                            }
                        } finally {
                            blockly.Events.enable();
                        }
                    } catch (err) {
                        /*
                         * Back to one call, with what was half-built cleared away.
                         *
                         * A script half in the workspace is worse than a stall, and
                         * the whole-script path is the one that has always worked.
                         */
                        failed = err ?? new Error(i18nT('此段放置失败'));
                        blockly.Events.disable();
                        try {
                            withoutResize(ws, () => {
                                for (const block of (ws.getTopBlocks?.(false) ?? []) as Any[]) {
                                    if (!beforeBig.has(block.id)) {
                                        block.dispose(false);
                                    }
                                }
                            });
                        } finally {
                            blockly.Events.enable();
                        }
                    }
                });
                if (failed) {
                    console.warn('[blocks] 分段放置失败，改为整段放置', failed);
                    whole();
                    return;
                }
                placed += items[at].size;
                at += 1;
                report();
                if (at >= items.length) {
                    pendingIds.current.delete(piece.id);
                    // 最后一段接上了：骨架下面剩的那截（估多了的部分）一起拿掉。
                    skeleton.remove(piece.id);
                    then();
                    return;
                }
                window.requestAnimationFrame(one);
            };
            one();
        };

        /* --- the big ones, one per quiet moment ------------------------- */
        /*
         * The queue, and what the user is told about it.
         *
         * Each of these is a card on the workspace where the script will land,
         * so that the gap is explained rather than silent, and scrolling to
         * one asks for it: a script being looked for is a script wanted now,
         * whatever the queue thought the order should be.  See hurry.
         */
        const queue = huge.map((piece, i) => ({...piece, key: i}));
        let building = false;
        let timer = 0;
        const publish = (): void => {
            if (filling.current !== run) {
                return;
            }
            // 排着的长脚本由骨架占位（见 blocks/fillLayout），不再画卡片；数目留给探针看。
            ws.fillWaiting_ = {queued: queue.length, building};
        };
        const schedule = (ms: number): void => {
            window.clearTimeout(timer);
            timer = window.setTimeout(nextBig, ms);
        };
        const done = (): void => {
            window.clearTimeout(timer);
            stopWatching();
            // 固定的内容范围先撤（这一轮装的才撤，后一轮已经换上自己的了），下面 releaseResize
            // 那一次 resizeContents 就是按真积木的校正。
            const hold = ws.fillBoxHold_;
            if (hold && hold.run === run) {
                ws.fillBoxHold_ = null;
                hold.release();
            }
            // 不管是填完了还是这一轮作废了，包在 resizeContents 上的那层都要摘掉：
            // 留着的话这个工作区的滚动范围就再也不会跟着积木走了。
            releaseResize();
            if (filling.current === run) {
                ws.fillProgress_ = null;
                ws.fillWaiting_ = null;
                skeleton.clear();
                if (pendingIds.current.size === 0 && targetId) {
                    // 真尺寸记下来，下次装这一页时骨架和范围就是准的。
                    rememberSizes(targetId, ws);
                }
                pendingIds.current.clear();
                // 填完了，数一数有几块是占位的（扩展没加载），给提示条。
                const found = placeholdersIn(ws);
                setMissing(found.count > 0 ? found : null);
                setUnplacedIds([...unplaced.current].filter(id => !ws.getBlockById?.(id)));
                // 积木都在了，代码框才放得上去（框按 id 找它的积木）。
                loadFrames(blockly, ws, t, pageId);
                // 填好的积木按 VM 此刻的运行状态对齐黄光（反馈 GANDI-915）。
                syncStackGlow(ws, engine.vm.runtime, t);
            }
        };
        // When this script started waiting, so that a workspace that never
        // goes quiet still gets it.
        let waitingSince = 0;
        // Whether the ordinary scripts are all in.  A big one is never built
        // before them, however loudly it is asked for.
        let placedSmall = false;
        // When the last big one landed, so that two asked for in a row still
        // get a breath between them rather than one stall of six seconds.
        let lastPlacedAt = 0;
        // Asked for by name -- the user scrolled to it, or clicked its card.
        let asked = false;

        function nextBig(): void {
            if (filling.current !== run || !workspace.current) {
                done();
                return;
            }
            if (queue.length === 0) {
                done();
                // The custom blocks of other sprites are this workspace's to
                // know about too, and it has all of its own now.
                installGlobalProcedures(blockly, ws, targetId ?? '');
                // And the variables: the scripts just loaded only brought the
                // ones they use, so anything nothing refers to is still
                // missing.  See blocks/variables.
                syncVariables(blockly, ws, targetId);
                return;
            }
            /*
             * 屏幕上正看着的那串先放，而且不必等用户停手：它现在是分段一帧一帧建的，
             * 不会整页卡死，等的那 700 ms 只会让人对着一张「待放置」卡片发呆。
             */
            const shown = queue.findIndex(inView);
            if (shown > 0) {
                queue.unshift(queue.splice(shown, 1)[0]);
                waitingSince = 0;
            }
            if (!waitingSince) {
                waitingSince = performance.now();
                publish();
            }
            const dragging = busy();
            const quiet = performance.now() - touchedAt > QUIET_MS && !dragging;
            const overdue = performance.now() - waitingSince > BIG_WAIT_MS;
            // Never mid-drag, however overdue: the workspace is the user's.
            if (!dragging && !quiet && !overdue && !asked && shown < 0) {
                schedule(120);
                return;
            }
            if (dragging) {
                schedule(120);
                return;
            }
            asked = false;
            building = true;
            publish();
            /*
             * In two halves, with a frame between them.
             *
             * Writing the script out and building it are both about a second
             * for one of these, and they have nothing to do with each other --
             * the first is only strings.  Splitting them turns one stall into
             * two shorter ones with a chance to answer the pointer in between,
             * and it is the frame in which the card says "正在放置".
             */
            const piece = queue[0];
            /* 这一串完了（放成了，或者放不成被跳过），接着排下一串。 */
            const next = (): void => {
                if (filling.current !== run) {
                    return;
                }
                queue.shift();
                building = false;
                waitingSince = 0;
                lastPlacedAt = performance.now();
                publish();
                // A moment for the browser to answer whatever came in
                // while that one was being built, before taking the next.
                schedule(queue.some(inView) ? 16 : QUIET_MS);
            };
            /*
             * 一串放不成，不能让后面的跟着一起永远放不成。
             *
             * 整条填充链是一串首尾相接的回调（一个 rAF 接一个 timeout），中间任何
             * 一步抛出去，链就断在那里，没有任何东西会把它接回来：卡片永远停在
             * 「待放置」，点它也没用，只能刷新页面。所以每一步都得自己收住。
             */
            const skip = (err: unknown): void => {
                console.warn('[blocks] 这串长脚本没能放下，跳过', piece.id, err);
                unplaced.current.add(piece.id);
                pendingIds.current.delete(piece.id);
                skeleton.remove(piece.id);
                placed += piece.size;
                report();
                next();
            };
            let written = '';
            try {
                written = piece.write();
            } catch (err) {
                skip(err);
                return;
            }
            window.requestAnimationFrame(() => {
                if (filling.current !== run || !workspace.current) {
                    building = false;
                    done();
                    return;
                }
                try {
                    placeBig(piece, written, next);
                } catch (err) {
                    skip(err);
                }
            });
        }

        /*
         * Bring one script to the front of the queue and stop waiting for it.
         *
         * The card for a script that is on screen calls this, so that the one
         * being looked at is the one being built, rather than the smallest one
         * somewhere else.
         */
        hurry.current = (key: number): void => {
            if (filling.current !== run || building) {
                return;
            }
            const at = queue.findIndex(piece => piece.key === key);
            if (at < 0) {
                return;
            }
            if (at > 0) {
                queue.unshift(queue.splice(at, 1)[0]);
                waitingSince = 0;
                publish();
            }
            asked = true;
            // Not ahead of the ordinary scripts, though: those are the rest of
            // the screen, and they are done in under a second.
            if (placedSmall) {
                schedule(Math.max(0, QUIET_MS - (performance.now() - lastPlacedAt)));
            }
        };

        /* --- the ordinary ones, about a frame at a time ------------------ */
        const SLICE_MS = 12;
        let at = 0;
        const step = (): void => {
            if (filling.current !== run || !workspace.current) {
                done();
                return;
            }
            if (busy()) {
                // Something is being dragged; the workspace is the user's.
                window.setTimeout(step, 120);
                return;
            }
            const until = performance.now() + SLICE_MS;
            batch(() => {
                do {
                    const piece = small[at];
                    try {
                        put(piece.write(), piece.id);
                    } catch (err) {
                        // 同上：一串放不下是这一串的事。把它记成放过了，接着放下一串，
                        // 否则整页（连同还排着的长脚本）都停在这里。
                        console.warn('[blocks] 这串脚本没能放下，跳过', piece.id, err);
                        unplaced.current.add(piece.id);
                        pendingIds.current.delete(piece.id);
                    }
                    placed += piece.size;
                    at += 1;
                } while (at < small.length && performance.now() < until);
            });
            report();
            if (at < small.length) {
                window.requestAnimationFrame(step);
            } else {
                placedSmall = true;
                schedule(queue.some(inView) ? 16 : QUIET_MS);
            }
        };
        // The cards go up before anything is placed, so that the gaps in the
        // first screenful are already explained.
        publish();
        if (small.length > 0) {
            step();
        } else {
            placedSmall = true;
            schedule(queue.some(inView) ? 16 : QUIET_MS);
        }
    };

    /**
     * 取回一个停着时被改过的工作区：只重建被改动碰到的那几串，别的原样留着。
     *
     * 以前是整页 clear 再重建 —— 2.4 万块的角色停着时被改了一个数字，切回来要填 20 秒。
     * 改动的积木 id 由池子记下（见 blocks/workspacePool 的 `record`），这里换成「要拆的旧
     * 脚本」和「要建的新脚本」：
     *
     *  - 旧：这块积木在停着的工作区里属于哪串（它被挪走、删掉之前的那串）；
     *  - 新：这块积木现在在 VM 里属于哪串，只要这一页的；
     *  - 旧的那串在 VM 里还在（只是少了一块），也要重建。
     *
     * 碰到的脚本太多就不零碎补了，直接整页重建：拆补几百串不比重建快，还更容易出错。
     * 调用时工作区已经挂回文档，能量文字；拆走用 withoutResize，建走 loadPage 的 only
     * （视口钉住、拖动中等松手、大脚本分段），和协作重建是同一条路。
     */
    /**
     * 工作区里这块积木和 VM 里的只差字段值时，就地把值改过来，返回 true。
     *
     * 只在「形状完全没变」时才这么做：父块、下一块、每个输入口里接的积木都和 VM 一致，
     * 没有 mutation（自制积木、可扩展参数改了形状得重建），字段里没有变量（变量字段要工作区的
     * 变量表配合，交给重建）。差一点就返回 false，走重建那条路 —— 那条路永远是对的。
     */
    const refreshFieldsInPlace = (wsBlock: Any, vmBlock: Any): boolean => {
        if (!wsBlock || !vmBlock || vmBlock.mutation || typeof wsBlock.getField !== 'function') {
            return false;
        }
        if ((wsBlock.getParent?.()?.id ?? null) !== (vmBlock.parent ?? null) ||
                (wsBlock.getNextBlock?.()?.id ?? null) !== (vmBlock.next ?? null)) {
            return false;
        }
        if (vmBlock.topLevel) {
            const xy = wsBlock.getRelativeToSurfaceXY?.();
            if (!xy || Math.abs(xy.x - vmBlock.x) > 0.5 || Math.abs(xy.y - vmBlock.y) > 0.5) {
                return false;
            }
        }
        const vmInputs = (vmBlock.inputs ?? {}) as Record<string, Any>;
        for (const input of (wsBlock.inputList ?? []) as Any[]) {
            if (!input?.connection || !input.name) {
                continue;
            }
            const vm = vmInputs[input.name];
            const want = vm ? (vm.block ?? vm.shadow ?? null) : null;
            if ((input.connection.targetBlock?.()?.id ?? null) !== want) {
                return false;
            }
        }
        for (const name of Object.keys(vmInputs)) {
            if (!wsBlock.getInput?.(name)) {
                return false;
            }
        }
        const fields = (vmBlock.fields ?? {}) as Record<string, Any>;
        const changes: [Any, string][] = [];
        for (const name of Object.keys(fields)) {
            const field = wsBlock.getField(name);
            const want = fields[name];
            if (!field || want?.id || field.referencesVariables?.()) {
                return false;
            }
            const value = String(want?.value ?? '');
            if (String(field.getValue?.() ?? '') !== value) {
                changes.push([field, value]);
            }
        }
        for (const [field, value] of changes) {
            field.setValue(value);
        }
        return true;
    };

    const patchParked = (blockly: Any, ws: Any, t: Any, ids: string[]): void => {
        const page = fileRef.current;
        const all = (t.blocks?._blocks ?? {}) as Record<string, Any>;
        const rootInVm = (id: string): Any => {
            let cur = all[id];
            const seen = new Set<string>();
            while (cur?.parent && !seen.has(cur.id)) {
                seen.add(cur.id);
                cur = all[cur.parent];
            }
            return cur ?? null;
        };
        const onThisPage = (id: string): boolean =>
            !!all[id]?.topLevel && fileOfBlock(targetId ?? '', id) === page;
        // 只改了字段值的，就地改，不重建整串：一个数字在两千块的长脚本里，重建要两秒。
        let inPlace = 0;
        blockly.Events.disable();
        try {
            ids = ids.filter(id => {
                const done = refreshFieldsInPlace(ws.getBlockById?.(id), all[id]);
                inPlace += done ? 1 : 0;
                return !done;
            });
        } finally {
            blockly.Events.enable();
        }
        const stale = new Set<string>();
        const wanted = new Set<string>();
        for (const id of ids) {
            const root = ws.getBlockById?.(id)?.getRootBlock?.();
            if (root?.id) {
                stale.add(root.id);
            }
            const now = rootInVm(id);
            if (now?.id && onThisPage(now.id)) {
                wanted.add(now.id);
            }
        }
        for (const id of stale) {
            if (onThisPage(id)) {
                wanted.add(id);
            }
        }
        const pageTops = blocksOfFile(targetId ?? '', page).length;
        if (stale.size + wanted.size > Math.max(30, pageTops * 0.3)) {
            trace('取回的工作区改动太多，整页重建', targetId, stale.size, wanted.size, '/', pageTops);
            loadPage(blockly, ws, t, page);
            return;
        }
        trace('取回的工作区只补改过的', targetId, '就地改', inPlace, '块，拆', stale.size, '串，建', wanted.size, '串');
        blockly.Events.disable();
        try {
            withoutResize(ws, () => {
                for (const id of stale) {
                    ws.getBlockById?.(id)?.dispose(false);
                }
            });
        } finally {
            blockly.Events.enable();
        }
        if (wanted.size > 0) {
            // 放完时 loadPage 自己会装全局积木、同步变量。
            loadPage(blockly, ws, t, page, {only: [...wanted]});
        } else {
            installGlobalProcedures(blockly, ws, targetId ?? '');
        }
        // 页里新多出来的、挪去别页的，交给比对。
        showFile.current();
        ws.intersectionObserver?.queueIntersectionCheck?.();
    };

    useEffect(() => {
        if (!targetId || !host.current) {
            return;
        }
        /*
         * 这个工作区装的是哪一页。一页一个工作区（见 blocks/workspacePool）：换页就是这个
         * effect 收摊、停放这一页，再为那一页取回或新建一个 —— 和换角色走同一条路。
         *
         * 记在局部变量里而不是到处读 fileRef：收摊时 fileRef 已经是新的那页了，拿它当
         * 停放的键会把这一页的积木存到别的页名下。
         */
        const page = file;
        trace('面板建立工作区', targetId, '页', page, '主题', theme, '语言', locale);
        let disposed = false;
        // The runtime only announces glows and reported values for scripts it
        // believes are on screen, which used to mean the selected sprite's
        // alone; this workspace says its sprite's are shown too, so a script
        // run here lights up here.  Claimed before Blockly is even loaded so
        // that it is released exactly once, by this effect's own cleanup.
        engine.vm.runtime.watchTarget(targetId);
        let listener: ((e: unknown) => void) | null = null;
        let bridge: {listener: (e: never) => void; release: () => void} | null = null;
        let onBlocksChanged: ((targetId: string) => void) | null = null;
        let unregisterSource: (() => void) | null = null;
        let unregisterDialog: (() => void) | null = null;
        let variableListener: ((e: Any) => void) | null = null;
        let stopProcedureCarry: (() => void) | null = null;
        // Blockly's own element inside the panel, which is what gets parked.
        let container: HTMLDivElement | null = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const glowHandlers: [string, (data: any) => void][] = [];
        let unregisterExecutionGlow: (() => void) | null = null;

        loadBlockly().then(Blockly => {
            if (disposed || !host.current) {
                return;
            }
            /*
             * 注释的内容由我们来画。
             *
             * 装一次就够(它自己会认)。注释的外壳、连线、拖动、折叠、存进作品都还是
             * 积木库自己的事,我们只接管 foreignObject 里显示什么 —— 见
             * blocks/comments/install。
             */
            installRichComments();
            // Before any XML is read: a project that uses pen or music has
            // blocks Blockly has never heard of, and loading stops at the first
            // one.
            applyLocale(Blockly);
            installExtensionBlocks(Blockly, engine.vm);
            // The costume, sound and sprite dropdowns, which ship with
            // placeholder options until an editor fills them in.
            installMenus(Blockly, engine.vm);
            // 右键一段积木 →「添加到资源库」。装在 installMenus 之后：两处都是往
            // ContextMenu.show 上再包一层，谁先包谁在里面，两条菜单项都还在。
            installSnippetMenu(Blockly);
            // 右键一段积木 →「放进云背包」（宿主给了云背包才有）
            installBackpackBlockMenu(Blockly);
            installParticleBlockMenu(Blockly);
            installCopyDslMenu(Blockly);
            installFrameColour(Blockly);
            installReplaceMenu(Blockly);
            /*
             * The one this sprite was using last time, if it is still around.
             *
             * Coming back to a sprite is then a resize rather than a rebuild,
             * and it comes back scrolled and zoomed to wherever it was left.
             * See blocks/workspacePool.
             */
            // 主题不在戳里：颜色由 blocks/colours 原地换，不必重建。
            const kept = takeWorkspace(targetId, page, `${locale}`);
            let ws: Any;
            // Whether its contents can be trusted, or whether the sprite was
            // edited from somewhere else while this was parked.
            let asLeft = false;
            // 停着时被改过的积木：回来只重建它们所在的那几串，见 patchParked。
            let patchIds: string[] | null = null;
            if (kept) {
                container = kept.container;
                host.current.appendChild(container);
                ws = kept.ws;
                const state = parkedState(kept);
                asLeft = state.kind === 'clean';
                if (state.kind === 'patch') {
                    patchIds = state.ids;
                }
                if (state.kind === 'rebuild') {
                    trace('取回的工作区要整页重建', targetId, state.why);
                }
                // It was measured for a panel it is no longer in, and Blockly
                // caches those measurements.
                //
                // 但面板此刻要是藏着（页签切走了，display: none），量到的是 0×0：照着改，
                // 视口剔除会把整个角色的积木从文档里摘光。这时不量，等面板露出来时由下面
                // 的 ResizeObserver 量 —— 和那里「藏着不量」是同一条规矩。
                const box = host.current.getBoundingClientRect();
                if (box.width >= 1 && box.height >= 1) {
                    Blockly.svgResize(ws);
                }
                // Injection is what usually sets this, and this workspace is
                // not being injected.
                Blockly.mainWorkspace = ws;
            } else {
                // Blockly's own container, so that parking is a matter of
                // moving one element rather than of what React put where.
                container = document.createElement('div');
                container.className = 'blocks-canvas';
                host.current.appendChild(container);
                // 记下注入时的积木字体、把主题的积木形状先交给渲染器。
                prepareBlockly();
                ws = Blockly.inject(container, {
                    // No palette here; there is one for the whole editor.
                    toolbox: null,
                    trashcan: false,
                    media: BLOCKS_MEDIA,
                    colours: blocklyColours(),
                    // 初始缩放跟着界面大小（ui/uiScale）走，之后用户自己缩放
                    zoom: {controls: true, wheel: true, startScale: 0.675 * uiBlockScale()},
                    grid: {spacing: 40, length: 2, colour: blocklyGridColour()},
                    comments: true,
                    // A stack dragged out of this workspace carries on
                    // into whichever one the pointer takes it to, as the
                    // same stack; see BlockDragger.transferToWorkspace_.
                    crossWorkspaceDrag: true,
                    scrollbars: true
                });
            }
            workspace.current = ws;
            // 内置积木栏盖住的那一条，跟着这个工作区走；见 blocks/visibleArea。
            setInset(ws, hiddenEdgeRef.current);
            /*
             * 设置里的积木音效开关和键位，推给积木库。
             *
             * 放在这里而不是注入的那一段：面板会从池子里复用已经建好的工作区，走的
             * 是另一条路，装在注入分支里的东西那时候一次都不会跑。这两个都是幂等的。
             */
            installBlockSounds();
            installBlockKeys();
            installBlockTruncate();
            // 「脚本运行中」那圈黄光换成跟着外形走的细边，见 blocks/stackGlow。
            restyleStackGlow(ws);
            unregisterExecutionGlow = registerExecutionGlowWorkspace(
                Blockly, ws, () => workspace.current, engine.vm.runtime,
                () => targetInAnyScene(targetId)
            );
            // 双指缩放/平移。Blockly 自己不认多点触控，见 blocks/pinchZoom。
            dropPinch.current?.();
            dropPinch.current = installPinchZoom(ws);
            // Whatever the last sprite this panel showed had not finished
            // placing is not this sprite's business.
            pendingIds.current = new Set();
            // Before anything is loaded into it: a workspace that joins late
            // misses the edits made while it was filling.
            joinMirror(ws);
            // 右键「整理积木」换成按关系分组、按真尺寸装箱的新排法（blocks/arrangeApply）。
            installCleanUp(Blockly, ws);
            installArrangeProMenu(Blockly);

            installBlockDialog(Blockly);
            // A variable dropdown on a block can ask for a name too, whether or
            // not the palette panel is open.
            installVariablePrompt(Blockly);
            installVariableFieldFix(Blockly);

            // Two views of one sprite are two views of one document: a stack
            // dragged from one file to another is the same stack being filed
            // somewhere else, not a stack deleted here and made there.  See
            // BlockDragger.transferToWorkspace_.
            ws.documentId = targetId;
            // And which view of it: the same file can be open in two panels,
            // and a stack cannot be carried from a view to itself.
            ws.viewId = `${targetId}/${fileRef.current}`;

            const target = targetInAnyScene(targetId);
            if (target && asLeft) {
                /*
                 * Nothing to build: it is already there, as it was left.
                 *
                 * Still worth one comparison, because what a page holds can
                 * change without the sprite's blocks changing -- a script
                 * refiled onto another page, say -- and that is exactly what
                 * showFile checks.  It only ever touches the difference.
                 */
                installGlobalProcedures(Blockly, ws, targetId);
                // 比对认的「刚才摆着的是哪页」跟着工作区走：上一个工作区摆的是别的页。
                shownPage.current = page;
                showFile.current();
                ws.intersectionObserver?.queueIntersectionCheck?.();
            } else if (target && patchIds) {
                shownPage.current = page;
                patchParked(Blockly, ws, target, patchIds);
            } else if (target) {
                // Show what this file holds -- not the sprite's every script --
                // and a screenful of it straight away; see loadPage.  A parked
                // workspace that fell out of date is refilled where it stands:
                // loadPage 钉着视口填，所以用户离开时看的还是那一块。
                loadPage(Blockly, ws, target, fileRef.current);
            } else {
                // Nothing to fill it with, so the global blocks are all it
                // needs to know about.  (loadPage does this itself when it
                // has finished filling.)
                installGlobalProcedures(Blockly, ws, targetId);
            }
            // 取回停放的工作区时，它停着那段时间错过的发光开关在这里补上（反馈 GANDI-915）。
            // 整页重填是分批的，填完时 loadPage 还会再对一次。
            if (target) {
                syncStackGlow(ws, engine.vm.runtime, target);
            }

            // The VM announces TARGET_BLOCKS_CHANGED for *every* edit, including
            // the ones this workspace just made -- dragging a block emits a move,
            // which reaches the VM, which announces a change, which would rebuild
            // the workspace the user is still dragging in and drop everything back
            // at the origin.  The announcement is emitted synchronously while the
            // VM handles our event, so a depth counter around the call is enough
            // to tell our own edits from someone else's.
            const toVm = engine.vm.blockListenerForTarget(targetId);
            /*
             * 代码框的事件（frame_*）VM 的积木监听器不认（没有 blockId），要另走
             * 一条；2.0 挂的是 vm.frameListener，那个记到编辑目标名下，这里几个
             * 角色的工作区同时开着，得按角色记。没这条，target.frames 永远是空的，
             * 存盘时框一个都写不进去。
             */
            const toVmFrames = typeof engine.vm.frameListenerForTarget === 'function'
                ? engine.vm.frameListenerForTarget(targetId)
                : null;
            listener = (e: Any) => {
                // VM still has the old tree here: include both ends of a move,
                // and every deleted id, before forwarding Blockly's event.
                const affected = [e?.blockId, e?.oldParentId, e?.newParentId, ...(e?.ids ?? [])];
                const roots = new Set<string>();
                for (const id of affected) {
                    let block = target.blocks?._blocks?.[id];
                    const seen = new Set<string>();
                    while (block?.parent && !seen.has(block.id)) {
                        seen.add(block.id);
                        block = target.blocks?._blocks?.[block.parent];
                    }
                    if (block?.id) roots.add(block.id);
                }
                const leaseBlocked = !e?.isUiEvent && [...roots].some(root => isCodeScriptHeld(targetId, fileRef.current, root));
                if (!canEditCollab('edit.blocks') || leaseBlocked) {
                    // 权限在拖动途中撤销、或程序绕过 Blockly.locked 时，不让事件写进 VM。
                    // 远端文档仍是原样，重装当前积木页清掉本地的临时改动。
                    window.setTimeout(() => engine.vm.runtime.emitTargetBlocksChanged?.(targetId,
                        ['remote', {changed: [], removed: []}]), 0);
                    return;
                }
                /*
                 * 一段积木被拖到资源面板上松手 = 存成代码片段。
                 *
                 * 拖动是 Blockly 的指针手势，落点收不到 dragover / drop，所以只能听工作区
                 * 自己的事件：endDrag 在构造时就把这段积木的 XML 拍好了快照，晚一点收到
                 * 也还是对的。见 library/snippets。
                 */
                noteWorkspaceEvent(e);
                /*
                 * A script made here, or dragged in here, is this file's.
                 *
                 * Claimed before the VM is told rather than after: telling the
                 * VM makes it announce the change, and the sprite's other open
                 * files would each have to decide whether the new script is
                 * theirs.  Claiming first means the answer is already written
                 * down by the time they are asked.
                 */
                if (e?.blockId && (e.type === 'create' ||
                        (e.type === 'move' && !e.newParentId &&
                            !isRestoringCodeMove(targetId, fileRef.current, e.blockId)))) {
                    claim(targetId, fileRef.current, [e.blockId]);
                }
                // A comment written on this page is this page's. But rendered
                // attached comments also emit create when first made visible,
                // including after native snapshot replay. Read the current VM
                // target before forwarding: only an exact existing attachment
                // proves this is not a new note needing a claim. Claiming that
                // echo would prune other attached-note assignments in claim().
                if (e?.commentId && e.type === 'comment_create') {
                    const commentTarget = targetInAnyScene(targetId);
                    const nativeComment = commentTarget?.comments &&
                        Object.prototype.hasOwnProperty.call(commentTarget.comments, e.commentId)
                        ? commentTarget.comments[e.commentId] : null;
                    const nativeBlock = typeof e.blockId === 'string' && e.blockId
                        ? commentTarget?.blocks?.getBlock?.(e.blockId) : null;
                    const existingAttachment = typeof e.commentId === 'string' &&
                        nativeComment?.id === e.commentId && nativeComment?.blockId === e.blockId &&
                        nativeBlock?.id === e.blockId && nativeBlock?.comment === e.commentId;
                    if (!existingAttachment) {
                        claim(targetId, fileRef.current, [e.commentId]);
                    }
                }
                // So is a code frame drawn on it.
                if (e?.frameId && e.type === 'frame_create') {
                    claim(targetId, fileRef.current, [e.frameId]);
                }
                selfEdit.current++;
                beginViewEdit(ws);
                try {
                    /*
                     * 把一块接到它自己的子孙下面：工作区里不可能，但 VM 这一刻的形状可能和工作区不同（协作
                     * 的远程改动刚落进 VM，工作区还没重建）—— 在 VM 里照做就是一个环，之后序列化这串脚本
                     * 的地方全部死循环。这种事件不交给 VM，请面板按 VM 核对一遍。
                     */
                    const vmTarget = e?.type === 'move' && e.newParentId ? targetInAnyScene(targetId) : null;
                    let loops = false;
                    if (vmTarget) {
                        const seen = new Set<string>();
                        for (let cur: string | null = e.newParentId; cur && !seen.has(cur);
                            cur = vmTarget.blocks.getBlock(cur)?.parent ?? null) {
                            if (cur === e.blockId) {
                                loops = true;
                                break;
                            }
                            seen.add(cur);
                        }
                    }
                    if (loops) {
                        window.setTimeout(() => engine.vm.runtime.emitTargetBlocksChanged?.(targetId,
                            ['remote', {changed: [], removed: []}]), 0);
                    } else if (toVmFrames && typeof e?.type === 'string' && e.type.startsWith('frame_')) {
                        toVmFrames(e);
                    } else {
                        toVm(e);
                    }
                } catch (err) {
                    /*
                     * 工作区和 VM 对不上时（协作的远程改动刚把 VM 改了、工作区这一刻还是旧的），这次
                     * 事件指着的父积木在 VM 里可能已经没了，VM 按它执行就抛。抛出去会把 Blockly 的
                     * 事件队列和手势一起打断；这里接住，再请面板按 VM 核对一遍（对不上的脚本重建）。
                     */
                    console.warn('[blocks] VM rejected a workspace event, re-syncing', e?.type, err);
                    window.setTimeout(() => engine.vm.runtime.emitTargetBlocksChanged?.(targetId,
                        ['remote', {changed: [], removed: []}]), 0);
                } finally {
                    endViewEdit(ws);
                    selfEdit.current--;
                }
                /*
                 * And show it in the other panels on this same file.
                 *
                 * Not through the VM: its announcement says which sprite
                 * changed, not what changed inside a stack, so a block deleted
                 * from the middle of one was news the other panel could not
                 * read.  See blocks/mirror.
                 */
                mirrorEvent(ws, e);
                // Defining or renaming a custom block changes what the palette
                // should offer, and the palette has no way to notice: it reads
                // this workspace but is not listening to it.  Only procedure
                // edits are announced -- regenerating the flyout on every block
                // move would rebuild the whole palette mid-drag.
                if (touchesProcedures(e, workspace.current)) {
                    notifySourcesChanged();
                }
            };
            ws.addChangeListener(listener);

            // Variables are not blocks: they live on the stage (or, when they
            // are "for this sprite only", on the sprite), and the VM has a
            // separate listener for them -- one that reads whichever sprite is
            // being edited.  Here a workspace can be showing a sprite that is
            // not the one being edited, so it says which sprite it means.
            const VARIABLE_EVENTS = ['var_create', 'var_rename', 'var_delete'];
            variableListener = (e: Any) => {
                if (!VARIABLE_EVENTS.includes(e?.type)) {
                    return;
                }
                selfEdit.current++;
                beginViewEdit(ws);
                try {
                    (engine.vm.runtime.scenes?.editingStage() ?? engine.vm.runtime.getTargetForStage()).blocks.blocklyListen(
                        e, 'variable', targetInAnyScene(targetId)
                    );
                } finally {
                    endViewEdit(ws);
                    selfEdit.current--;
                }
                // The other panels on this file need the variable itself, not
                // just the news that there is one.
                mirrorEvent(ws, e);
                // A new variable belongs in the palette, which reads this
                // workspace but does not listen to it.
                notifySourcesChanged();
            };
            ws.addChangeListener(variableListener);
            stopProcedureCarry = watchProcedureCarry(ws, targetId);

            /*
             * Whether an announced change is about what this page shows.
             *
             * The VM announces per sprite, and a sprite's pages are several
             * workspaces over the one sprite: page two hears about every edit
             * made on page one.  Rebuilding on those is a flash of a whole
             * workspace for something that happened somewhere else, so the
             * blocks named in the announcement are checked against what this
             * workspace is actually showing.
             */
            const concerns = (change?: Any): boolean => {
                if (!Array.isArray(change)) {
                    // Nothing said about what changed: it might be ours.
                    return true;
                }
                const [what, payload] = change as [string, Any];
                const shown = (id?: string): boolean =>
                    !!id && !!ws.getBlockById?.(id);
                if (what === 'add' && Array.isArray(payload)) {
                    return payload.some((block: Any) => block && (
                        shown(block.id) || shown(block.parent) ||
                        (block.topLevel &&
                            fileOfBlock(targetId, block.id) === fileRef.current)
                    ));
                }
                if (what === 'update' && payload && typeof payload === 'object') {
                    /*
                     * Or a block of this page that this workspace is not
                     * showing -- which sounds impossible and is not.
                     *
                     * Two windows can be open on one page, and a stack dragged
                     * from this one into that one leaves here without a word:
                     * it is the same block in the same page, so nothing was
                     * deleted and nothing was created, and the only news is
                     * that it moved.  This workspace has to hear that news, or
                     * it is left with a hole where the stack used to be.
                     */
                    return Object.keys(payload).some(id => shown(id) ||
                        fileOfBlock(targetId, id) === fileRef.current);
                }
                if (what === 'delete') {
                    // Already gone from the VM, so only the workspace can say.
                    return shown(payload as string);
                }
                if (what === 'deleteInput') {
                    return shown(payload?.id);
                }
                return true;
            };

            // Blocks can arrive from somewhere other than this workspace --
            // dropped in from another sprite's, most of all -- and the VM is
            // the only thing that knows.  Without this the blocks land in the
            // sprite and the workspace showing that sprite stays empty.
            /**
             * 等手里的积木放下再做。
             *
             * 拖着一块积木时 VM 来一条关于这串脚本的更新（另一页移动了它、
             * 扩展改了 mutation、运行时改了字段），重建会把手里那块 dispose
             * 掉、手势当场断掉 —— 用户报的「拖到一半积木卡没了」就是这个。
             * 看的是**所有**工作区的手势：从积木栏往这里拖，手势在积木栏那边。
             * 松手后隔一拍再动手，让 Blockly 把落点事件先派发完。
             */
            const anyGesture = (): boolean => draggingBlocks();
            const whenDragSettles = (fn: () => void): void => {
                if (!anyGesture()) {
                    fn();
                    return;
                }
                const timer = window.setInterval(() => {
                    if (!anyGesture() && workspace.current) {
                        window.clearInterval(timer);
                        fn();
                    }
                    if (!workspace.current) {
                        window.clearInterval(timer);
                    }
                }, 150);
            };
            /**
             * 协作：别人改了注释（文字、位置、大小、折叠、删掉），VM 已经按文档改好了，这里让工作区上画着的
             * 注释跟 VM 对齐。
             *
             * 整页比对（showFile）只管"这一页该有哪些注释"，一条注释在两边都有、只是内容不同，它看不出来；
             * 而按脚本重建的那条路只重建积木。所以注释的内容要单独对一遍：工作区注释逐条比、挂在积木上的
             * 注释在积木身上比。全程不发事件 —— 这是把工作区补成 VM 已经有的样子，不是一次新的编辑。
             */
            const syncCommentsFromVm = (ws: Any, tg: Any): void => {
                const B = (window as Any).Blockly;
                const vmNotes: Record<string, Any> = tg.comments ?? {};
                B.Events.disable();
                try {
                    // 工作区（顶层）注释
                    for (const c of (ws.getTopComments?.(false) ?? []) as Any[]) {
                        const want = vmNotes[c.id];
                        if (!want) {
                            // VM 里没有了：删掉（这一页不该有的由 showFile 管，这里只删 VM 里已经没有的）
                            c.dispose();
                            continue;
                        }
                        if (want.blockId) {
                            continue;
                        }
                        const text = String(want.text ?? '');
                        if ((c.getText?.() ?? '') !== text) {
                            c.setText(text);
                        }
                        const xy = c.getXY?.();
                        if (xy && typeof want.x === 'number' && typeof want.y === 'number' &&
                                (Math.abs(xy.x - want.x) > 0.5 || Math.abs(xy.y - want.y) > 0.5)) {
                            c.moveBy(want.x - xy.x, want.y - xy.y);
                        }
                        const size = c.getHeightWidth?.();
                        if (size && typeof want.width === 'number' && typeof want.height === 'number' &&
                                (Math.abs(size.width - want.width) > 0.5 || Math.abs(size.height - want.height) > 0.5)) {
                            c.setSize?.(want.width, want.height);
                        }
                        if (!!c.isMinimized?.() !== !!want.minimized) {
                            c.setMinimized?.(!!want.minimized);
                        }
                    }
                    // 挂在积木上的注释（ScratchBlockComment 没有 getText，文字在 text_ 上）
                    for (const blk of ws.getAllBlocks(false) as Any[]) {
                        const c = blk.comment;
                        if (!c || typeof c !== 'object') {
                            continue;
                        }
                        const want = vmNotes[c.id];
                        if (!want) {
                            continue;
                        }
                        const text = String(want.text ?? '');
                        if ((c.getText?.() ?? c.text_ ?? '') !== text) {
                            c.setText(text);
                        }
                        const size = c.getHeightWidth?.();
                        if (size && typeof want.width === 'number' && typeof want.height === 'number' &&
                                (Math.abs(size.width - want.width) > 0.5 || Math.abs(size.height - want.height) > 0.5)) {
                            c.setSize?.(want.width, want.height);
                        }
                        if (!!c.isMinimized?.() !== !!want.minimized) {
                            c.setMinimized?.(!!want.minimized);
                        }
                    }
                } finally {
                    B.Events.enable();
                }
            };

            onBlocksChanged = (changedTargetId: string, change?: Any): void => {
                if (!workspace.current) {
                    return;
                }
                if (changedTargetId !== targetId) {
                    // Another sprite's edit can still concern this workspace:
                    // it may have just defined a global block, which every
                    // sprite is allowed to call.
                    installGlobalProcedures(Blockly, workspace.current, targetId);
                    notifySourcesChanged();
                    return;
                }
                /*
                 * 协作的远程改动不是这个视图做的：就算它正好落在本视图"自己在改"的那一刻（高频拖动时
                 * 常有），也不能按"是我自己的回声"吞掉，否则这一批改动永远不上屏，工作区和 VM 从此
                 * 不一致（积木留在原处 / 多出一块）。
                 */
                const remoteChange = change?.[0] === 'remote';
                if (!remoteChange && (selfEdit.current > 0 || isViewEditing(workspace.current))) {
                    /*
                     * This view made the change; it is already showing it.
                     *
                     * "This view" rather than "this panel": a second panel on
                     * the same file has been shown the edit by the mirror, and
                     * this announcement is the same edit coming round the other
                     * way.  Rebuilding on it would undo the point of the
                     * mirror.
                     */
                    return;
                }
                const t = targetInAnyScene(targetId);
                if (!t) {
                    return;
                }

                /*
                 * 协作：别人改的，同步引擎已经把 VM 改好了（collab/sync/engine）。
                 *
                 * 只重建受影响的那几串脚本 —— 改过的积木现在所在的脚本，加上它们
                 * 从前所在的脚本（积木被拖走、删掉之后旧脚本也要跟着变）。注释 / 代码框
                 * 没有按脚本的增量路径，交给"比对后补齐"那条。
                 */
                if (change?.[0] === 'remote' && change[1] && typeof change[1] === 'object') {
                    const {changed = [], removed = [], comments, frames} = change[1] as {
                        changed?: string[]; removed?: string[]; comments?: boolean; frames?: boolean;
                    };
                    /*
                     * 拖动中攒着：高频协作时一次拖动期间会来好几批远程改动，每批各等各的松手、松手后
                     * 各按各的"改了谁"重建，后一批重建时前一批已经把脚本换过一遍了 —— 按旧名单拆装，
                     * 漏掉的那串就停在错的位置上。攒成一批，松手后按最新的 VM 一次重建。
                     */
                    // 带着上一轮留下的核对次数（见 run 末尾）：别人新来的改动从 0 重算
                    if (changed.length || removed.length) {
                        pendingRemote.current.rounds = 0;
                    }
                    pendingRemote.current.changed.push(...changed);
                    pendingRemote.current.removed.push(...removed);
                    pendingRemote.current.comments ||= !!comments;
                    pendingRemote.current.frames ||= !!frames;
                    if (pendingRemote.current.queued) {
                        return;
                    }
                    pendingRemote.current.queued = true;
                    /** 从 root 往下走会不会走回走过的积木（VM 里交错落地留下的环）。 */
                    const hasCycleIn = (tg: Any, root: string): boolean => {
                        const seen = new Set<string>();
                        const stack = [root];
                        while (stack.length) {
                            const id = stack.pop()!;
                            if (seen.has(id)) {
                                return true;
                            }
                            seen.add(id);
                            const b = tg.blocks.getBlock(id);
                            if (b?.next) {
                                stack.push(b.next);
                            }
                            for (const k in b?.inputs ?? {}) {
                                if (b.inputs[k].block) {
                                    stack.push(b.inputs[k].block);
                                }
                            }
                        }
                        return false;
                    };
                    /** 一串脚本多少块（数到 601 就停）。 */
                    const sizeOfStack = (tg: Any, root: string): number => {
                        let n = 0;
                        const stack = [root];
                        while (stack.length && n <= 600) {
                            const b = tg.blocks.getBlock(stack.pop()!);
                            if (!b) {
                                continue;
                            }
                            n++;
                            if (b.next) {
                                stack.push(b.next);
                            }
                            for (const k in b.inputs) {
                                if (b.inputs[k].block) {
                                    stack.push(b.inputs[k].block);
                                }
                            }
                        }
                        return n;
                    };
                    /*
                     * 协作预览：别人手里正拖着的（半透明），或者他刚松手、结果还在路上的（__collabSettling，已经不透明了）。
                     * 按 VM 对账时一律跳过：VM 这会儿还是他拿起之前的样子，按它重建就是把刚放下的积木拽回原处。
                     */
                    const isCollabPreview = (root: Any): boolean =>
                        !!(root.__collabGhost || root.__collabSettling || root.getSvgRoot?.()?.style.opacity);
                    const visuallyDetached = (block: Any): boolean => {
                        const parent = block.getParent?.();
                        if (!parent || parent.getNextBlock?.() !== block) {
                            return false;
                        }
                        const mine = block.previousConnection;
                        const theirs = parent.nextConnection;
                        if (mine && theirs && (Math.abs(mine.x_ - theirs.x_) > 1 || Math.abs(mine.y_ - theirs.y_) > 1)) {
                            return true;
                        }
                        const blockPath = block.getSvgRoot?.()?.querySelector(':scope > path.blocklyPath')?.getBoundingClientRect();
                        const parentPath = parent.getSvgRoot?.()?.querySelector(':scope > path.blocklyPath')?.getBoundingClientRect();
                        return !!(blockPath?.width && parentPath?.width &&
                            Math.abs((block.workspace?.RTL ? blockPath.right - parentPath.right : blockPath.left - parentPath.left)) > 2);
                    };
                    /** 工作区和 VM 的"谁挂在谁下面"还有对不上的吗（只看本页、不算协作预览）。 */
                    const workspaceDisagrees = (ws: Any, t: Any): boolean => {
                        for (const blk of ws.getAllBlocks(false)) {
                            if (blk.isShadow?.() || blk.isInsertionMarker?.()) {
                                continue;
                            }
                            const root = blk.getRootBlock?.() ?? blk;
                            if (isCollabPreview(root)) {
                                continue;
                            }
                            const rec = t.blocks.getBlock(blk.id);
                            if (!rec || (rec.parent ?? null) !== (blk.getParent?.()?.id ?? null) || visuallyDetached(blk)) {
                                return true;
                            }
                        }
                        return false;
                    };
                    const run = (): void => {
                        const batch = pendingRemote.current;
                        pendingRemote.current = {changed: [], removed: [], comments: false, frames: false, queued: false, rounds: batch.rounds};
                        const {changed, removed, comments, frames} = batch;
                        const ws = workspace.current;
                        if (!ws) {
                            return;
                        }
                        const tops = new Set<string>();
                        const rootInVm = (id: string): string | null => {
                            let cur = t.blocks.getBlock(id);
                            const seen = new Set<string>();
                            while (cur?.parent && !seen.has(cur.id)) {
                                seen.add(cur.id);
                                cur = t.blocks.getBlock(cur.parent);
                            }
                            return cur?.id ?? null;
                        };
                        /*
                         * 只动这一页的：别的积木页上的改动跟这个工作区无关，重建它们等于把
                         * 别人那一页的脚本塞进这一页。原本显示在这里、现在归到别的页的，
                         * 只拆掉不放回。
                         */
                        for (const id of [...changed, ...removed]) {
                            const shown = ws.getBlockById(id)?.getRootBlock?.();
                            if (shown?.id) {
                                tops.add(shown.id);
                            }
                            const root = rootInVm(id);
                            if (root && fileOfBlock(targetId, root) === fileRef.current) {
                                tops.add(root);
                            }
                        }
                        /*
                         * 工作区里不在 VM 里的积木（别处的拖放落到这里时被远程改动抢先、Blockly
                         * 建了新 id 的那一份，VM 却已经按文档换掉了）：它们不属于任何一串脚本，上面按
                         * "变了的积木所在的脚本"找不到它们，一并拆掉。协作的临时预览（__collabGhost）
                         * 和正在拖的不算。
                         */
                        /*
                         * 全量对一遍工作区和 VM 的"谁挂在谁下面"，对不上的脚本都重建。
                         *
                         * 上面按改动名单找脚本只够平时用：高频协作时，本地一次拖放和远程改动交错，
                         * VM 的结果可能和 Blockly 手上画的不一样（它按拖之前看到的父积木去摘，父积木
                         * 已经被远程改过），而这类差别不在任何改动名单里。两千块以内一次遍历不到一毫秒。
                         */
                        const rootInWs = (b: Any): Any => b.getRootBlock?.() ?? b;
                        for (const blk of ws.getAllBlocks(false)) {
                            if (blk.isShadow?.() || blk.isInsertionMarker?.()) {
                                continue;
                            }
                            const root = rootInWs(blk);
                            if (isCollabPreview(root)) {
                                continue;
                            }
                            const rec = t.blocks.getBlock(blk.id);
                            const wsParent = blk.getParent?.()?.id ?? null;
                            if (!rec || (rec.parent ?? null) !== wsParent || visuallyDetached(blk)) {
                                tops.add(root.id);
                                const vmRoot = rec ? rootInVm(blk.id) : null;
                                if (vmRoot && fileOfBlock(targetId, vmRoot) === fileRef.current) {
                                    tops.add(vmRoot);
                                }
                            }
                        }
                        // VM 里这一页该有、工作区里却没有的（被拆了没装回来）
                        for (const id of Object.keys(t.blocks._blocks)) {
                            const b = t.blocks._blocks[id];
                            if (b.shadow || ws.getBlockById(id)) {
                                continue;
                            }
                            const vmRoot = rootInVm(id);
                            if (vmRoot && fileOfBlock(targetId, vmRoot) === fileRef.current &&
                                !pendingIds.current.has(vmRoot)) {
                                tops.add(vmRoot);
                            }
                        }
                        if (!tops.size && !comments && !frames) {
                            return;
                        }
                        Blockly.Events.disable();
                        try {
                            withoutResize(ws, () => {
                                for (const id of tops) {
                                    ws.getBlockById(id)?.dispose(false);
                                }
                                for (const id of removed) {
                                    ws.getBlockById(id)?.dispose(false);
                                }
                            });
                        } finally {
                            Blockly.Events.enable();
                        }
                        const wanted = [...tops].filter(id => t.blocks.getBlock(id)?.topLevel &&
                            fileOfBlock(targetId, id) === fileRef.current);
                        /*
                         * 要装回去的脚本里，有积木此刻还挂在工作区里别的脚本下面（两边形状不同，正是要
                         * 重建的原因）：先把它们从那边摘掉。不摘的话装的时候 id 撞号，积木库会悄悄给新建
                         * 的那块换一个随机 id —— 工作区里就多出一块 VM 不认识的积木。dispose(true) 摘的是
                         * 这一块本身，它下面接着的会接回它的位置，别的脚本不受牵连。
                         */
                        const inWanted = new Set<string>();
                        for (const root of wanted) {
                            const stack = [root];
                            while (stack.length) {
                                const id = stack.pop()!;
                                if (inWanted.has(id)) {
                                    continue;
                                }
                                inWanted.add(id);
                                const b = t.blocks.getBlock(id);
                                if (b?.next) {
                                    stack.push(b.next);
                                }
                                for (const k in b?.inputs ?? {}) {
                                    if (b.inputs[k].block) {
                                        stack.push(b.inputs[k].block);
                                    }
                                }
                            }
                        }
                        Blockly.Events.disable();
                        try {
                            withoutResize(ws, () => {
                                for (const id of inWanted) {
                                    const clash = ws.getBlockById(id);
                                    if (clash && !clash.isShadow?.()) {
                                        clash.dispose(true);
                                    }
                                }
                            });
                        } finally {
                            Blockly.Events.enable();
                        }
                        /*
                         * VM 里这几串有环（交错落地留下的，同步引擎马上会按文档修好）：这时序列化会在
                         * 环上死循环，整页卡死。先不装，稍后再来一轮。
                         */
                        const cyclic = [...inWanted].some(id => {
                            const seen = new Set<string>();
                            for (let cur: string | null = id; cur; cur = t.blocks.getBlock(cur)?.parent ?? null) {
                                if (seen.has(cur)) {
                                    return true;
                                }
                                seen.add(cur);
                            }
                            return false;
                        });
                        if (cyclic) {
                            window.setTimeout(() => engine.vm.runtime.emitTargetBlocksChanged?.(targetId,
                                ['remote', {changed: [], removed: []}]), 200);
                            return;
                        }
                        /*
                         * 协作重建的几串当场装好，不走分帧填充：分帧的话写 XML 在后面某一帧，那时 VM 可能又被
                         * 远程改过，而且中间工作区和 VM 对不上的这段时间里，用户松手、别的重建都会按半截的
                         * 工作区去算，撞出重复的积木。几串脚本同步装不到几毫秒。长脚本（分段的那种）照旧走填充。
                         */
                        const small = wanted.filter(id => !hasCycleIn(t, id) && sizeOfStack(t, id) <= 600);
                        const big = wanted.filter(id => !small.includes(id));
                        Blockly.Events.disable();
                        try {
                            for (const id of small) {
                                if (ws.getBlockById(id)) {
                                    continue;
                                }
                                const xml = t.blocks.blockToXML(id, t.comments);
                                if (!xml) {
                                    continue;
                                }
                                try {
                                    Blockly.Xml.domToWorkspace(Blockly.Xml.textToDom(`<xml>${xml}</xml>`), ws);
                                } catch (err) {
                                    console.warn('[blocks] 协作重建放不进去', id, err);
                                }
                            }
                        } finally {
                            Blockly.Events.enable();
                        }
                        if (big.length) {
                            loadPage(Blockly, ws, t, fileRef.current, {only: big});
                        }
                        /*
                         * 重建完再核对一遍：拆的时候按工作区的父子关系找脚本根，装的时候按 VM 的，
                         * 两边形状不同的那一刻（这正是要重建的原因），工作区里可能还留着拆漏的一截
                         * （它的根在工作区里是另一串、而那一串不在这次名单里）。还有对不上的，下一帧
                         * 再来一轮；最多三轮，防止两边真的来回打架时停不下来。
                         */
                        if (workspaceDisagrees(ws, t)) {
                            if (batch.rounds < 3) {
                                pendingRemote.current.rounds = batch.rounds + 1;
                                window.setTimeout(() => engine.vm.runtime.emitTargetBlocksChanged?.(targetId,
                                    ['remote', {changed: [], removed: []}]), 0);
                            } else {
                                /*
                                 * 增量重建三轮都没对上：这一页整个按 VM 重装（清空再填）。慢一些，但一定对。
                                 */
                                pendingRemote.current.rounds = 0;
                                console.warn('[blocks] 协作重建三轮仍对不上，整页重装');
                                Blockly.Events.disable();
                                try {
                                    ws.clear();
                                } finally {
                                    Blockly.Events.enable();
                                }
                                loadPage(Blockly, ws, t, fileRef.current);
                            }
                        } else {
                            pendingRemote.current.rounds = 0;
                        }
                        if (comments) {
                            syncCommentsFromVm(ws, t);
                        }
                        if (comments || frames) {
                            if (frames) framesNeedSync.current = true;
                            showFile.current();
                        }
                        notifySourcesChanged();
                    };
                    whenDragSettles(run);
                    return;
                }

                /*
                 * Blocks arriving are added, not reloaded.
                 *
                 * Rebuilding the workspace for a stack that was dropped into it
                 * throws away every block and draws them all again, which is
                 * visible as a flash -- and the thing that flashes is the whole
                 * script the user was looking at, for one block arriving.  The
                 * VM says what changed, so when it is an addition only the new
                 * stacks are built.
                 */
                if (change?.[0] === 'add' && Array.isArray(change[1])) {
                    const arrived = change[1] as Any[];
                    const tops = arrived.filter(block => block?.topLevel &&
                        // Another file of the same sprite may have been the one
                        // that changed; its scripts are not shown here.
                        fileOfBlock(targetId, block.id) === fileRef.current &&
                        /*
                         * 已经在工作区上的不再建一遍（协作的重建可能刚按 VM 把它放好）：id 撞号时
                         * 积木库会悄悄给新建的那块换一个随机 id，工作区里就多出一块谁也不认的积木。
                         */
                        !workspace.current.getBlockById(block.id));
                    if (tops.length > 0 && tops.every(block => t.blocks.getBlock(block.id))) {
                        const xml = tops
                            .map(block => t.blocks.blockToXML(block.id))
                            .filter(Boolean)
                            .join('');
                        Blockly.Events.disable();
                        try {
                            // domToWorkspace rather than domToBlock: only the
                            // former reads the x and y the blocks were given,
                            // and where a dropped stack lands is the whole
                            // point of having dropped it there.
                            Blockly.Xml.domToWorkspace(
                                Blockly.Xml.textToDom(`<xml>${xml}</xml>`),
                                workspace.current
                            );
                        } finally {
                            Blockly.Events.enable();
                        }
                        // 新拖入/背包导入的脚本可能带有新变量、列表或自制积木定义：
                        // domToWorkspace 期间禁用了事件，需要同步变量并通知积木栏立即刷新（反馈 #728）。
                        syncVariables(Blockly, workspace.current, targetId);
                        installGlobalProcedures(Blockly, workspace.current, targetId);
                        notifySourcesChanged();
                        return;
                    }
                }
                /*
                 * A block deleted anywhere is deleted here, without a rebuild.
                 *
                 * The mirror covers deletions made *in* a workspace, but not
                 * the commonest one of all: a stack dragged onto the palette is
                 * carried into the palette's own workspace and swept up there,
                 * so the delete belongs to a workspace that is nobody's view.
                 * The VM's announcement is the only word of it -- and the
                 * rebuild it used to trigger could not see the difference,
                 * since deleting a block from the middle of a stack leaves
                 * every top-level script id exactly as it was.
                 */
                if (change?.[0] === 'delete' && typeof change[1] === 'string') {
                    if (workspace.current.getBlockById(change[1])) {
                        whenDragSettles(() => {
                            const gone = workspace.current?.getBlockById(change[1]);
                            if (!gone) {
                                return;
                            }
                            Blockly.Events.disable();
                            try {
                                gone.dispose(false);
                            } finally {
                                Blockly.Events.enable();
                            }
                        });
                    }
                    return;
                }
                /*
                 * 扩展删掉自己积木的一个输入 —— 这里什么都不用做。
                 *
                 * 有些扩展的积木参数个数可以增减（加号减号按钮），减一个参数时它
                 * 走两步：先在 Blockly 这边 removeInput 把显示改好，再到 VM 里把
                 * 对应的输入删掉。第二步会广播出来，而广播落到这里就触发整页重建
                 * —— 重建会 dispose 掉这块积木再照 VM 的数据画一遍，于是它换了个
                 * 新对象、掉到别的位置，看起来就是「一减参数积木就跳走」。
                 *
                 * 显示已经由扩展改好了，这条广播是它自己那一步的回声。
                 */
                if (change?.[0] === 'deleteInput') {
                    return;
                }
                /*
                 * Everything else is a rebuild, so first: is it ours?
                 *
                 * A sprite's pages are several workspaces over one target, and
                 * the VM announces every edit to the target -- so without this
                 * a block moved on page one would rebuild page two, three and
                 * four, each a visible flash of a page nothing happened on.
                 */
                if (!concerns(change)) {
                    return;
                }
                /*
                 * And when it can be said which scripts changed, only those.
                 *
                 * Rebuilding the page for an announcement about one block is
                 * how a sprite of twenty-five thousand blocks comes to be
                 * built again from nothing -- with a progress bar, which is
                 * what "it reloads every time" looks like.  A `update` names
                 * the blocks it is about, and a block belongs to exactly one
                 * script, so what has to be built again is that script and
                 * nothing else.
                 */
                const scriptsHolding = (ids: string[]): string[] => {
                    const tops = new Set<string>();
                    for (const id of ids) {
                        const block = workspace.current.getBlockById(id);
                        const root = block?.getRootBlock?.();
                        if (root?.id) {
                            tops.add(root.id);
                        }
                    }
                    return [...tops];
                };
                const refill = (tops: string[]): void => {
                    if (anyGesture()) {
                        whenDragSettles(() => refill(tops));
                        return;
                    }
                    trace('重建', tops.length, '串脚本', tops.slice(0, 3));
                    Blockly.Events.disable();
                    try {
                        const ws = workspace.current;
                        withoutResize(ws, () => {
                            for (const id of tops) {
                                ws.getBlockById(id)?.dispose(false);
                            }
                        });
                    } finally {
                        Blockly.Events.enable();
                    }
                    loadPage(Blockly, workspace.current, t, fileRef.current, {
                        only: [...tops, ...pendingIds.current]
                    });
                };
                if (change?.[0] === 'update' && change[1] && typeof change[1] === 'object') {
                    const tops = scriptsHolding(Object.keys(change[1] as object));
                    if (tops.length > 0) {
                        refill(tops);
                    } else {
                        // None of them is here yet: that is a script arriving,
                        // and the comparison puts in what is missing and
                        // nothing more.
                        showFile.current();
                    }
                    return;
                }
                if (change?.[0] === 'deleteInput' && change[1]?.id) {
                    const tops = scriptsHolding([change[1].id as string]);
                    if (tops.length > 0) {
                        refill(tops);
                        return;
                    }
                }
                /*
                 * And never mid-drag.
                 *
                 * A stack halfway into this workspace is not in the VM yet, so
                 * a rebuild would take it out of the user's hand.  The reload
                 * that waits for the drag settles it instead; see showFile.
                 */
                const busy = draggingBlocks();
                if (busy) {
                    showFile.current();
                    return;
                }
                // Rebuilding the workspace makes Blockly announce every block
                // it creates, and those announcements come back as fresh
                // edits, which change the target, which rebuilds again.
                //
                // Detaching the listener around the load does not stop it:
                // Blockly batches its events and fires them on a timer, by
                // which time the listener is back.  Suppressing them at the
                // source is what loadPage does around every batch.
                /*
                 * Nothing said about what changed.  That is not the same as
                 * everything having changed.
                 *
                 * The VM announces with a payload naming what it touched, and
                 * every payload has its own path above.  What is left is
                 * announcements that carry nothing at all -- extensions emit
                 * them, sometimes with no arguments whatsoever -- and treating
                 * those as "rebuild the page" is how switching sprites came to
                 * cost twenty-five thousand blocks.
                 *
                 * So the page is compared instead: it puts in whatever is
                 * genuinely missing, takes out whatever has been refiled, and
                 * costs one pass over the top-level scripts when the answer is
                 * "nothing", which it almost always is.
                 */
                trace('收到没说明内容的变更', targetId, change, '→ 只做比对');
                showFile.current();
            };
            engine.vm.on('TARGET_BLOCKS_CHANGED', onBlocksChanged);
            const onFramesChanged = (changedTargetId: string, change?: Any): void => {
                if (changedTargetId !== targetId || !workspace.current) {
                    return;
                }
                if (change?.[0] === 'add') {
                    // 等调用方在 await shareFrameToTarget 之后把新框 claim 到当前页再画，
                    // 这样在非首页积木页拖入旧版代码框也能立即显示（反馈 #728）。
                    queueMicrotask(() => {
                        if (disposed || !workspace.current) {
                            return;
                        }
                        const t = engine.vm.runtime.getTargetById(targetId);
                        if (t) {
                            loadFrames(Blockly, workspace.current, t, fileRef.current);
                        }
                    });
                }
            };
            engine.vm.on('TARGET_FRAMES_CHANGED', onFramesChanged);
            glowHandlers.push(['TARGET_FRAMES_CHANGED', onFramesChanged]);

            /*
             * What a running script looks like.
             *
             * Clicking a stack runs it, and while it runs it is outlined in
             * yellow; clicking a reporter shows its value in a bubble beside
             * it.  None of that is Blockly's doing -- the VM announces it and
             * the editor draws it, which 2.0 wires in its blocks container and
             * this had not wired at all, so a clicked block did nothing
             * visible and a clicked reporter reported nowhere.
             *
             * The events name a block; a block only exists in the workspace
             * showing its sprite, so each workspace answers for its own and
             * ignores the rest.
             */
            const glowEvents: ExecutionGlowEvent[] = [
                'SCRIPT_GLOW_ON', 'SCRIPT_GLOW_OFF', 'BLOCK_GLOW_ON', 'BLOCK_GLOW_OFF'
            ];
            for (const event of glowEvents) {
                const handler = (data: {id: string}): void => {
                    applyExecutionGlowEvent(workspace.current, event, data);
                };
                engine.vm.on(event, handler);
                glowHandlers.push([event, handler]);
            }

            // The value of a reporter that was clicked, shown in a bubble.
            const onVisualReport = (data: {id: string; value: unknown}): void => {
                const live = workspace.current;
                if (live && data?.id && live.getBlockById(data.id)) {
                    live.reportValue(data.id, data.value);
                }
            };
            engine.vm.on('VISUAL_REPORT', onVisualReport);
            glowHandlers.push(['VISUAL_REPORT', onVisualReport]);

            // The palette reads this sprite's variables and custom blocks from
            // here; it has no workspace of its own to read them from.
            unregisterSource = registerSourceWorkspace(targetId, ws, fileRef.current);

            // Carrying a stack into another sprite's workspace.
            installDragBridge();
            bridge = registerWorkspace(targetId, host.current, ws);
            ws.addChangeListener(bridge.listener);

            // The make-a-block form, drawn by the workspace that asked for it.
            unregisterDialog = onRequest(ws, setBlockRequest);
        }).catch((err: Error) => {
            if (!disposed) {
                console.error('[blocks] 装载失败', err);
                setError(err.message);
            }
        });

        return () => {
            trace('面板拆除工作区', targetId);
            disposed = true;
            dropPinch.current?.();
            dropPinch.current = null;
            engine.vm.runtime.unwatchTarget(targetId);
            unregisterExecutionGlow?.();
            for (const [event, handler] of glowHandlers) {
                engine.vm.off(event, handler);
            }
            if (unregisterSource) {
                unregisterSource();
            }
            if (unregisterDialog) {
                unregisterDialog();
            }
            if (onBlocksChanged) {
                engine.vm.off('TARGET_BLOCKS_CHANGED', onBlocksChanged);
            }
            if (bridge) {
                bridge.release();
            }
            if (workspace.current) {
                leaveMirror(workspace.current);
                if (listener) {
                    workspace.current.removeChangeListener(listener);
                }
                stopProcedureCarry?.();
                if (variableListener) {
                    workspace.current.removeChangeListener(variableListener);
                }
                if (bridge) {
                    workspace.current.removeChangeListener(bridge.listener);
                }
                /*
                 * 这个工作区上要是还开着字段编辑器，先按正常路径提交并收掉。
                 *
                 * 它挂在 document 级的 WidgetDiv 上，工作区被收进池子它一无所知，
                 * 留在那儿就是一块关不掉的浮层，而且用户刚打的字还没写回字段。
                 */
                (window as unknown as {Blockly?: Any}).Blockly
                    ?.WidgetDiv?.hideIfWorkspace?.(workspace.current);
                /*
                 * Kept rather than disposed, now that it is deaf and blind.
                 *
                 * Everything above has just detached this workspace from every
                 * source of change there is, which is the precondition for
                 * parking it: see blocks/workspacePool.  If there is nowhere to
                 * park it -- no container, because injection never got that far
                 * -- it goes the old way.
                 */
                if (container) {
                    parkWorkspace({
                        targetId,
                        fileId: page,
                        container,
                        ws: workspace.current,
                        stamp: `${locale}`
                    });
                } else {
                    workspace.current.dispose();
                }
                workspace.current = null;
            }
        };
    }, [targetId, file, locale]);

    /*
     * Someone else refiled a script.
     *
     * Moving a script to another file from its right-click menu, or deleting a
     * file, changes what this panel should be showing without anything having
     * happened in this workspace.  The blocks are compared rather than trusted:
     * most changes to the record are about some other file, and rebuilding for
     * those would be a flash of the whole workspace for nothing.
     */
    // See showFile: a reload that arrives mid-drag waits for the drag.
    const reloadTimer = useRef(0);
    /*
     * 扩展后来到了：这一页要是有它的占位块，整页重填一次，占位块就换回真积木。
     *
     * 只在真有占位块的时候重填 —— 别的扩展到了跟这一页没关系，重填一次几千块
     * 积木的页不便宜。填充期间事件是关着的，VM 里的积木一直是原样，所以重填就
     * 是"照 VM 再画一遍"，没有丢东西的风险。
     */
    useEffect(() => onPlaceholdersResolved(resolved => {
        const ws = workspace.current;
        const blockly = (window as unknown as {Blockly?: Any}).Blockly;
        if (!ws || !targetId || !blockly) {
            return;
        }
        // 有放不进来的脚本时也重填：那几串一块积木都没建出来，工作区里当然找不到
        // 占位块，可它们正是最需要这次重填的。
        const has = broken.current.size > 0 ||
            ws.getAllBlocks().some((b: Any) => b.isPlaceholder_ && resolved.includes(b.type));
        if (!has) {
            return;
        }
        const t = targetInAnyScene(targetId);
        if (t) {
            trace('扩展到了，重填占位块', targetId, resolved.join(','));
            const go = (): void => {
                const busy = draggingBlocks();
                if (busy) {
                    // 拖着积木时不重建，见 onBlocksChanged 里的 whenDragSettles。
                    window.setTimeout(go, 150);
                    return;
                }
                if (workspace.current === ws) {
                    loadPage(blockly, ws, t, fileRef.current);
                }
            };
            go();
        }
        // loadPage 每次渲染都是新的闭包，但它只读 ref；订阅一次就够。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [targetId]);

    // Locale changes can finish rebuilding the panel before the VM has fetched
    // extension translations. Redraw only after the new constructors are ready.
    useEffect(() => {
        let timer = 0;
        const pending = new Set<string>();
        const refresh = (): void => {
            const ws = workspace.current;
            const blockly = (window as unknown as {Blockly?: Any}).Blockly;
            if (!ws || !targetId || !blockly) {
                pending.clear();
                return;
            }
            if (draggingBlocks() || blockly.Events?.FIRE_QUEUE_?.length || blockly.Events?.firing_) {
                timer = window.setTimeout(refresh, 100);
                return;
            }
            const has = ws.getAllBlocks().some((b: Any) => pending.has(b.type));
            pending.clear();
            const target = targetInAnyScene(targetId);
            if (has && target) {
                // loadPage disables events and keeps the viewport; this is a
                // presentation refresh, not a new project edit or undo barrier.
                loadPage(blockly, ws, target, fileRef.current);
            }
        };
        const off = onExtensionBlocksRefreshed(types => {
            types.forEach(type => pending.add(type));
            window.clearTimeout(timer);
            timer = window.setTimeout(refresh, 0);
        });
        return () => {
            off();
            window.clearTimeout(timer);
        };
        // loadPage reads the current refs, as the placeholder subscription does.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetId]);

    const showFile = useRef(() => undefined as void);
    showFile.current = (): void => {
        const ws = workspace.current;
        const blockly = (window as unknown as {Blockly?: Any}).Blockly;
        if (!ws || !targetId || !blockly) {
            return;
        }
        // 协作按"角色 + 积木页"判断是不是看着同一处；换页（含从工作区池里取回整页）都走这里
        ws.__collabPage = fileRef.current;
        const t = targetInAnyScene(targetId);
        if (!t) {
            return;
        }
        /*
         * Never while something is being dragged.
         *
         * A stack halfway into this workspace exists here but not yet in the
         * VM -- the VM is told when the drag ends -- so what the page holds and
         * what the workspace shows disagree, and rebuilding on that difference
         * would tear the stack out of the user's hand and drop it wherever the
         * XML happened to put it.  The drag settles the difference itself; this
         * only has to wait for it.
         */
        const gestures = draggingBlocks();
        if (gestures) {
            window.clearTimeout(reloadTimer.current);
            reloadTimer.current = window.setTimeout(() => showFile.current(), 250);
            return;
        }
        /*
         * Nor while the workspace still has edits the VM has not heard.
         *
         * Blockly batches its events and fires them on a timer, so for a
         * moment after every edit the workspace is ahead of the VM.  Comparing
         * then reads the workspace's present against the VM's past, and the
         * difference that turns up is not a disagreement -- it is the edit
         * itself, still in flight.
         *
         * The two guards further down cover a block the workspace has just
         * *gained*.  One it has just *lost* is indistinguishable from a script
         * the page is missing, so undoing a block out of existence was
         * answered by building it straight back: Ctrl+Z after dragging a block
         * out of the palette deleted it and then, a beat later, put it back --
         * which is what made undo look like it did nothing at all.
         *
         * Waiting is enough: the queue drains on the next tick, and whatever
         * asked gets its answer then, against two sides that agree.
         */
        if (blockly.Events?.FIRE_QUEUE_?.length || blockly.Events?.firing_) {
            window.clearTimeout(reloadTimer.current);
            reloadTimer.current = window.setTimeout(() => showFile.current(), 50);
            return;
        }

        /*
         * 刚才摆着的那一页被删了：整页重来，不比对。
         *
         * 删页是直接在 VM 里删的（codeFiles.deleteFile），工作区没人通知；下面的比对
         * 把「VM 不认识的」当成刚建的、还没报给 VM 的东西留着，被删那页的脚本和框
         * 就一直挂在工作区上。
         */
        const shown = shownPage.current;
        shownPage.current = fileRef.current;
        if (shown && shown !== fileRef.current && !getFile(targetId, shown)) {
            trace('刚才那页被删了，整页重来', targetId, shown, '→', fileRef.current);
            loadPage(blockly, ws, t, fileRef.current);
            return;
        }

        ws.viewId = `${targetId}/${fileRef.current}`;
        // And whatever else asks this workspace what it is showing: a script's
        // "move to another page" reads it, and a page switched in place would
        // otherwise still name the page the panel opened on.
        updateView(ws, fileRef.current);
        const wanted = [
            ...blocksOfFile(targetId, fileRef.current),
            ...commentsOfFile(targetId, fileRef.current)
        ];
        const showing = [
            ...ws.getTopBlocks(false).map((block: Any) => block.id),
            ...(ws.getTopComments ? ws.getTopComments(false) : [])
                .map((comment: Any) => comment.id)
        ].filter(Boolean);
        /*
         * Reload only when the page and the workspace really disagree.
         *
         * "The workspace has something the VM has not been told about yet" is
         * not a disagreement -- it is a script or a note a moment old, and
         * rebuilding on it would throw the new thing away before it was
         * saved.  What counts is something this page holds and the workspace
         * is not showing, or something the workspace shows that has since been
         * filed on another page.
         */
        const have = new Set(showing);
        /*
         * A script still on its way in is not a disagreement.
         *
         * Filling a big sprite takes seconds, and for all of them the page
         * holds scripts the workspace has not got to yet.  Reading that as
         * "the workspace is wrong" meant that any edit during the fill --
         * dragging one block is enough, since claiming it as this page's is a
         * change to the file record -- started the whole fill again, with the
         * view thrown back to the corner each time.
         */
        /*
         * 也不算:这个块工作区里有,只是已经不在顶层了。
         *
         * `wanted` 读的是 VM 的 topLevel 标记,`showing` 只列工作区的顶层块。把一个
         * reporter 拖进积木的参数槽,松手那一刻工作区已经接好了(它不再是顶层),而
         * Blockly 的事件是攒着定时发的,VM 还没听说 —— 于是两边一比,这个块"页面里
         * 有、工作区没显示",被当成缺的又建了一遍:VM 里一个,屏幕上两个。
         *
         * 这跟上面那条是同一件事的两个方向:工作区领先于 VM,不是分歧。只要工作区里
         * 还有这个块(在谁的槽里都算),就没什么可补的。
         */
        /*
         * 也不算：这串怎么放都放不进来（见 broken）。
         *
         * 它确实不在工作区里，可再补一次还是会抛，抛完还是不在 —— 算成分歧就是一
         * 个死循环，每一圈都把整页重填一遍。
         */
        const missing = wanted.filter((id: string) =>
            !have.has(id) && !pendingIds.current.has(id) &&
            !broken.current.has(id) && !ws.getBlockById?.(id));
        // One pass over the sprite's blocks for the whole list; see pagesOfIds.
        const pages = pagesOfIds(targetId, showing);
        const elsewhere = showing.filter((id: string) => {
            const page = pages.get(id) ?? null;
            return page !== null && page !== fileRef.current;
        });
        /*
         * 代码框也一样：画在哪一页就只在哪一页（codeFiles.pageOfFrame）。
         *
         * 换页不是整页重来，是在这里补缺的、拿走多的；框要是不算进来，上一页的框
         * 就一直留在工作区上，它的脚本拿走以后剩一个空框 —— 新建一页、切过去，
         * 原来那页的框全跟过来了。VM 还没记下的框是刚在这里画的，不算别处的。
         */
        const framesHere = new Set(framesOfFile(targetId, fileRef.current));
        const recorded = (t.frames?._frames ?? {}) as Record<string, Any>;
        const framesElsewhere = ((ws.getAllFrames ? ws.getAllFrames() : []) as Any[])
            .filter((frame: Any) => !recorded[frame.id] || !framesHere.has(frame.id));
        const framesMissing = [...framesHere].filter(id => !ws.getFrameById?.(id));
        if (framesNeedSync.current && framesElsewhere.length === 0 && framesMissing.length === 0) {
            loadFrames(blockly, ws, t, fileRef.current);
            framesNeedSync.current = false;
        }
        if (missing.length === 0 && elsewhere.length === 0 &&
                framesElsewhere.length === 0 && framesMissing.length === 0) {
            return;
        }
        trace('比对', targetId, '页', fileRef.current,
            '缺', missing.length, '串（', missing.slice(0, 3), '）',
            '多', elsewhere.length, '串，还在填的有', pendingIds.current.size,
            '框：缺', framesMissing.length, '多', framesElsewhere.length);
        /*
         * Put right what differs, rather than starting again.
         *
         * A script refiled somewhere else is one script leaving; a script
         * refiled here is one script arriving.  Emptying the workspace and
         * rebuilding it for that is seconds of work and a flash of everything
         * the user was looking at, for a change that touches one stack.
         */
        blockly.Events.disable();
        try {
            withoutResize(ws, () => {
                for (const id of elsewhere) {
                    const block = ws.getBlockById?.(id);
                    if (block) {
                        block.dispose(false);
                        continue;
                    }
                    ws.getCommentById?.(id)?.dispose();
                }
                // 只拿掉框，积木留着：还在这一页的由这一页管。
                for (const frame of framesElsewhere) {
                    frame.dispose(true);
                }
            });
        } finally {
            blockly.Events.enable();
        }
        if (missing.length === 0) {
            // 没有脚本要补，框就在这里放：它的积木都已经在了。
            if (framesMissing.length > 0 || framesNeedSync.current) {
                loadFrames(blockly, ws, t, fileRef.current);
                framesNeedSync.current = false;
            }
            return;
        }
        // Together with whatever the fill in progress had not reached yet:
        // starting a new one takes the old one's queue over.
        loadPage(blockly, ws, t, fileRef.current, {
            only: [...missing, ...pendingIds.current]
        });
    };

    // Someone refiled a script, or this panel was switched to another file.
    useEffect(() => onCodeFilesChanged(() => showFile.current()), []);
    useEffect(() => {
        trace('面板换页', targetId, '→', file);
        showFile.current();
    }, [file]);

    // The workspace measures itself when it is injected, and a docked panel is
    // resized constantly afterwards.  This has to re-run whenever the host
    // element comes or goes: until a sprite is selected the panel renders a
    // placeholder instead, so on the first pass there is nothing to observe,
    // and Blockly would keep the size it was injected at for ever -- with its
    // scrollbars and zoom buttons left stranded mid-panel.
    useEffect(() => {
        const el = host.current;
        if (!el) {
            return;
        }
        // Whether the panel is currently a hidden tab, so that coming and
        // going is logged once rather than on every divider drag.
        let hidden = false;
        const ro = new ResizeObserver(() => {
            const ws = workspace.current;
            if (!ws) {
                return;
            }
            /*
             * A panel that is merely hidden must not be measured.
             *
             * A blocks panel is kept mounted when its tab is switched away
             * from -- see DockView -- so switching sprites leaves this
             * workspace alive under `display: none`, and the observer reports
             * it as nought by nought.  Telling Blockly that is telling it that
             * nothing is on screen, and viewport culling means exactly what it
             * says: every block in the sprite is detached from the document,
             * the text layer is wiped, and coming back has to put all of it
             * together again.  That is the "it reloads every time I come back"
             * -- not the loader at all.
             *
             * Left unmeasured, the workspace keeps the size it had, keeps its
             * document, and coming back is one resize.
             */
            const box = el.getBoundingClientRect();
            if (box.width < 1 || box.height < 1) {
                // 移动端软键盘把面板暂时压扁时，容器仍在可见布局里，不能误关 WidgetDiv（#575）。
                const trulyHidden = el.offsetParent === null ||
                    window.getComputedStyle(el).display === 'none';
                if (!hidden && trulyHidden) {
                    hidden = true;
                    (window as unknown as {Blockly?: Any}).Blockly
                        ?.WidgetDiv?.hideIfWorkspace?.(ws);
                    trace('面板转入后台，保持原样', targetId,
                        '画布上有', ws.getCanvas?.()?.childElementCount, '串');
                }
                return;
            }
            if (hidden) {
                hidden = false;
                trace('面板回到前台', targetId, Math.round(box.width), '×',
                    Math.round(box.height), '，画布上有',
                    ws.getCanvas?.()?.childElementCount, '串');
            }
            const Blockly = (window as unknown as {Blockly?: Any}).Blockly;
            if (Blockly) {
                Blockly.svgResize(ws);
                if (Blockly.WidgetDiv?.isVisible?.()) {
                    Blockly.WidgetDiv.repositionForWindowResize?.();
                }
            }
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [targetId, error]);

    /*
     * 从代码 / 文件视图回到积木：工作区和积木栏各重量一次。
     *
     * 盖着的时候积木层只是 visibility: hidden，尺寸照旧，掀开时面板的盒子和盖上之前一样大，
     * 上面那个 ResizeObserver 不会再响。所以盖着那段时间里工作区要是被量错过（反馈 #276：
     * 回到积木后整块积木区空着、缩放按钮和网格都不见，本地没复现出是哪一步量错的），回来也
     * 没人纠正。掀开这一刻不管对不对都重量一次，量对时 svgResize 什么都不改。
     */
    const wasCovered = useRef(covered);
    useEffect(() => {
        const before = wasCovered.current;
        wasCovered.current = covered;
        if (covered || !before) {
            return undefined;
        }
        const frame = window.requestAnimationFrame(() => {
            const el = host.current;
            const ws = workspace.current;
            const Blockly = (window as unknown as {Blockly?: Any}).Blockly;
            if (!el || !ws || !Blockly) {
                return;
            }
            const box = el.getBoundingClientRect();
            if (box.width < 1 || box.height < 1) {
                return;
            }
            Blockly.svgResize(ws);
            const area = areaRef.current;
            if (area && area.clientWidth > 0) {
                setAreaWidth(area.clientWidth);
            }
        });
        return () => window.cancelAnimationFrame(frame);
    }, [covered]);

    /*
     * Working in a workspace is what points the palette at its sprite.
     *
     * The palette is shared, so it has to be told whose blocks to offer --
     * this sprite's costumes in "switch costume to", its sounds, its
     * variables.  Touching the workspace is the plainest signal there is, and
     * it moves nothing else: the sprite selected in the sprite list stays
     * selected, so the workspaces that follow the selection stay where they
     * are.  See blocks/paletteFocus.
     */
    useEffect(() => {
        const el = host.current;
        if (!el || !targetId) {
            return;
        }
        const take = (): void => focusWorkspace(targetId);
        el.addEventListener('mousedown', take, true);
        el.addEventListener('touchstart', take, true);
        return () => {
            el.removeEventListener('mousedown', take, true);
            el.removeEventListener('touchstart', take, true);
            forgetIfFocused(targetId);
        };
    }, [targetId]);

    // 积木栏那一条报给 blocks/visibleArea；工作区是异步建出来的，注入那一头也要报
    // 一次（见上面 `workspace.current = ws` 附近），这里只管后来的变化。
    useEffect(() => {
        setInset(workspace.current, hiddenEdgeRef.current);
    }, [targetId, embeddedToolbox, toolboxWidth, toolboxSide, theme, locale]);

    // The same for "move this script to another file", which a block's own
    // menu asks for and any workspace can answer.
    useEffect(() => onMoveRequest(setMoving), []);

    // 「添加到资源库」的起名框，同样是块菜单提请求、面板来画。
    useEffect(() => onSnippetNameRequest(setNaming), []);

    // A stack being carried in one panel is shown moving in the others; see
    // blocks/mirror.  One loop for the editor however many panels are open.
    useEffect(() => watchDrags(), []);


    if (!targetId) {
        return <div className="panel-placeholder">{i18nT('没有选中角色')}</div>;
    }
    if (error) {
        return <div className="panel-placeholder">{i18nT('积木加载失败：{error}', {error})}</div>;
    }
    /*
     * 资源库里的代码片段拖进来就落地。
     *
     * dragover 只认 `-script` 这个空标记：那会儿浏览器不给读内容，一张图片拖过工作区时
     * 这里不该先亮起来、再在松手时拒绝。
     */
    const takesScript = (e: React.DragEvent): boolean => hasLibraryType(e, 'script');
    /*
     * 从文件管理器拖进来的 SVG。
     *
     * 导出的那张 SVG 里藏着积木的原始数据（见 blocks/exportBlock），拖回来就原样长出
     * 来。dragover 那会儿浏览器不给读文件内容，只看得到类型 —— 所以是「看着像 SVG 就
     * 亮起来」，真不是我们的那种图，松手时静静地什么也不做。
     */
    const takesSvgFile = (e: React.DragEvent): boolean =>
        [...(e.dataTransfer?.items ?? [])].some(
            item => item.kind === 'file' && item.type === 'image/svg+xml');
    return (
        <>
            <div
                ref={areaRef}
                className={`blocks-area${embeddedToolbox && toolboxWidth > 0 ? ` has-toolbox has-toolbox-${toolboxSide}` : ''}`}
                style={{'--toolbox-w': `${toolboxWidth}px`} as React.CSSProperties}
                onDragOver={e => {
                    if (!takesScript(e) && !takesSvgFile(e)) {
                        return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    if (!scriptOver) {
                        setScriptOver(true);
                    }
                }}
                onDragLeave={e => {
                    // 进出子元素也会冒上来；真的离开了才收。
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setScriptOver(false);
                    }
                }}
                onDrop={e => {
                    setScriptOver(false);
                    const files = [...(e.dataTransfer?.files ?? [])]
                        .filter(file => /.svg$/i.test(file.name));
                    if (files.length && workspace.current) {
                        e.preventDefault();
                        const ws = workspace.current;
                        const {clientX, clientY} = e;
                        void (async () => {
                            for (let i = 0; i < files.length; i += 1) {
                                const xml = blocksFromSvg(await files[i].text());
                                if (!xml) {
                                    toast.info(i18nT('此 SVG 不含积木数据'));
                                    continue;
                                }
                                await insertBlocksXml(xml, ws,
                                    {clientX: clientX + (i * 24), clientY: clientY + (i * 24)});
                            }
                        })();
                        return;
                    }
                    const payload = readLibraryDrop(e);
                    // 混着图片 / 声音的一批只收片段那几条，剩下的静静丢掉。
                    const ids = payload ? libEntryIdsOf(payload, 'script') : [];
                    const ws = workspace.current;
                    if (!ids.length || !ws) {
                        return;
                    }
                    e.preventDefault();
                    const {clientX, clientY} = e;
                    // 多选逐条落，每条错开一点：全叠在松手那一点上，看不出插进来几段。
                    void (async () => {
                        for (let i = 0; i < ids.length; i += 1) {
                            await insertSnippet(ids[i], ws,
                                {clientX: clientX + (i * 24), clientY: clientY + (i * 24)});
                        }
                    })();
                }}
            >
                {/* Whose workspace this is, on the element itself: several are
                    on screen at once, and telling them apart from the outside
                    -- debugging, or a check running against the page -- is
                    otherwise guesswork. */}
                <div className="blocks-host" data-target-id={targetId} ref={host} />
                {/* 右下角的代码总览，默认不开，见 settings.minimap。 */}
                {showMinimap ? (
                    <Minimap
                        workspace={workspace}
                        size={minimapSize}
                        corner={minimapCorner}
                        onSize={value => setSetting('minimapSize', value)}
                    />
                ) : null}
                {embeddedToolbox && toolboxWidth > 0 && targetId ? (
                    <div
                        className={`blocks-toolbox is-${toolboxSide}${toolboxIsFolded ? ' is-folded' : ''}${paletteLayoutNow === 'grid' ? ' is-grid' : ''}${toolboxDrag !== null ? ' is-resizing' : ''}`}
                        style={{width: toolboxWidth, '--toolbox-full': `${toolboxFull}px`} as React.CSSProperties}
                    >
                        <div className="blocks-toolbox-inner" style={{width: toolboxFull}}>
                            <ToolboxPanel
                                pinTargetId={targetId}
                                embedded={{side: toolboxSide, folded: toolboxIsFolded, onFold: setToolboxFolded}}
                            />
                        </div>
                        {toolboxIsFolded ? null : (
                            <div
                                className="blocks-toolbox-grip"
                                title={i18nT('拖动调整宽度')}
                                onPointerDown={startToolboxGrip}
                            />
                        )}
                    </div>
                ) : null}
                {/* 这一页里有扩展没加载的积木：灰色占位块顶着，说一声。 */}
                {missing ? (
                    <div className="blocks-notice" role="status">
                        <b>{i18nT('{count} 块积木的扩展未加载', {count: missing.count})}</b>
                        <span>
                            {missing.extensions.length > 3
                                ? i18nT('{names} 等：已用灰色占位块代替，扩展加载后将自动恢复。', {
                                    names: missing.extensions.slice(0, 3).join('、')
                                })
                                : i18nT('{names}：已用灰色占位块代替，扩展加载后将自动恢复。', {
                                    names: missing.extensions.join('、')
                                })}
                        </span>
                    </div>
                ) : null}
                {/* 有脚本放不上工作区：数据还在，只是看不见，得说一声。和上一条同时出现时叠在它上面。 */}
                {unplacedIds.length > 0 ? (
                    <div
                        className="blocks-notice"
                        role="status"
                        style={missing ? {bottom: 84} : undefined}
                    >
                        <b>{i18nT('{count} 条脚本无法显示', {count: unplacedIds.length})}</b>
                        <span>
                            {i18nT('这些脚本的积木数据有误，仍保留在作品中。脚本 ID：{ids}', {
                                ids: unplacedIds.slice(0, 3).join('、') +
                                    (unplacedIds.length > 3 ? ' …' : '')
                            })}
                        </span>
                    </div>
                ) : null}
                {/* 落点提示。颜色走 theme.css 的令牌；样式写在这里而不是 panels.css，
                    是因为这一版只动得了本文件。 */}
                {scriptOver ? (
                    <div
                        style={{
                            position: 'absolute',
                            inset: 0,
                            pointerEvents: 'none',
                            display: 'grid',
                            placeItems: 'end center',
                            padding: '16px',
                            border: '2px dashed var(--g-accent)',
                            borderRadius: '8px',
                            background: 'color-mix(in srgb, var(--g-accent) 8%, transparent)'
                        }}
                    >
                        <span
                            style={{
                                padding: '4px 10px',
                                fontSize: '12px',
                                color: 'var(--g-text)',
                                background: 'var(--g-panel)',
                                borderRadius: '999px',
                                boxShadow: '0 2px 8px rgb(0 0 0 / 25%)'
                            }}
                        >{i18nT('松开以放置这段积木')}</span>
                    </div>
                ) : null}
            </div>
            {/* Only one panel draws it, whichever is showing the file the
                script is in now. */}
            {moving && moving.fromFileId === file ? (
                <FilePicker
                    title={i18nT('移动到哪个积木页')}
                    items={listFiles(moving.targetId)
                        .filter(f => f.id !== moving.fromFileId)
                        .map(f => ({
                            targetId: moving.targetId,
                            fileId: f.id,
                            label: fileLabel(moving.targetId, f.id),
                            path: f.path
                        }))}
                    onPick={item => {
                        moveBlockToFile(moving.targetId, moving.blockId, item.fileId);
                        clearMoveRequest();
                    }}
                    onCancel={clearMoveRequest}
                />
            ) : null}

            {/* 只有菜单来自的那块工作区画它：一页可以开好几个积木面板。 */}
            {naming && naming.workspaceId === workspace.current?.id ? (
                <NameDialog
                    title={i18nT('添加到资源库')}
                    label={i18nT('输入名称，之后可从资源库拖出使用')}
                    initial={naming.initial || i18nT('代码片段')}
                    okLabel={i18nT('添加')}
                    onOk={finishSnippetNameRequest}
                    onCancel={clearSnippetNameRequest}
                />
            ) : null}

            {blockRequest ? (
                <CustomBlockDialog
                    mutation={blockRequest.mutation}
                    targetId={targetId}
                    workspace={blockRequest.workspace}
                    blockId={blockRequest.blockId}
                    isEditing={blockRequest.isEditing}
                    onOk={mutation => {
                        // Blockly refuses a name that is already taken; the
                        // form stays up so the name can be changed.
                        const accepted = blockRequest.callback(mutation) !== false;
                        if (accepted) {
                            clearBlockDialog();
                        }
                        return accepted;
                    }}
                    onCancel={clearBlockDialog}
                />
            ) : null}
        </>
    );
};

export default BlocksPanel;
