import React, {useEffect, useRef, useState} from 'react';
import {draggingBlocks} from '@/blocks/dragState';
import {applyLocale, BLOCKS_MEDIA, loadBlockly} from '@/blocks/loadBlockly';
import {installExtensionBlocks, onExtensionBlocksRefreshed, onExtensionPaletteRefreshed} from '@/blocks/extensions';
import {installMenus} from '@/blocks/menus';
import {
    buildArrangedToolboxXml,
    buildToolboxXml,
    categoryInk,
    paletteTarget,
    withPalette
} from '@/blocks/toolbox';
import {
    applyFoldGroups,
    type FoldAnchor,
    foldCategoryContents,
    installFoldGroups,
    restoreFoldAnchor
} from '@/blocks/foldGroups';
import {installToolboxGeometry} from '@/blocks/toolboxGeometry';
import {fitCategoryStrip} from '@/blocks/stripFit';
import {installPaletteScrollX} from '@/blocks/paletteScrollX';
import {onPaletteFocusChanged} from '@/blocks/paletteFocus';
import {
    getPaletteLayout,
    onPaletteLayoutChanged,
    type PaletteLayout
} from '@/blocks/paletteLayout';
import {indexToolbox, searchToolbox} from '@/blocks/paletteSearch';
import {installDynamicCategories, onSourcesChanged, pinPaletteTarget, setEditingTarget}
    from '@/blocks/dynamicCategories';
import {installVariableFieldFix} from '@/blocks/variables';
import {installFlyoutLifecycle} from '@/blocks/flyoutLifecycle';
import {install as installVariablePrompt} from '@/blocks/variablePrompt';
import {installDragBridge, PALETTE, registerWorkspace} from '@/blocks/dragBridge';
import {blocklyColours, blocklyShapeVersion, prepareBlockly} from '@/blocks/colours';
import {onToolboxPrefsChanged} from '@/blocks/toolboxPrefs';
import {onProjectSettingsChanged} from '@/vm/projectSettings';
import ToolboxSettings from '@/blocks/ToolboxSettings';
import {QUICKADD_OPEN_EVENT, type QuickAddOpenDetail} from '@/quickadd/QuickAdd';
import {useDock} from '@/dock/DockContext';
import {engine} from '@/vm/engine';
import {PartsSignature} from '@/vm/partsSignature';
import {onThemeApplied} from '@/theme';
import {TOOLBOX_STRIP_WIDTH, useSettings} from '@/settings';
import {onUiScale, uiBlockScale, uiPx, uiScale} from '@/ui/uiScale';
import {holdHoverUntilLeave} from '@/ui/uiFlags';
import './panels.css';
import {t as i18nT} from '@/i18n';

/**
 * The palette, once for the whole editor.
 *
 * Scratch gives every workspace its own; here the workspaces are many and the
 * palette is one, so it is a panel like any other -- dockable, floatable, and
 * shared by whichever sprites happen to be open.
 *
 * Blockly's flyout only exists as part of a workspace, so this is a workspace
 * whose own canvas is never shown.  Dragging a block out of it is the same
 * cross-window drop as dragging between two sprites, and goes through the same
 * bridge: the palette is just a source that belongs to no sprite.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Narrower than this and the palette keeps only its category strip. */
const FOLD_BELOW = 210;

/** What the palette is when it is showing blocks: strip plus flyout. */
const FULL_WIDTH = 321;

/**
 * The category strip on its own, which is all a folded palette shows.
 *
 * 这几个宽度都是 100% 界面时的像素，用的时候乘界面大小（uiPx）。
 */
const STRIP_WIDTH = TOOLBOX_STRIP_WIDTH;

/**
 * 分类条的宽度跟着界面大小走。
 *
 * gandi-blocks 把它写死在原型上（Toolbox.prototype.NO_FLYOUT_WIDTH = 68），积木列表从这个宽度
 * 往右排、收起时 HtmlDiv 也裁到这个宽度。不动积木库：在这个积木栏的实例上盖一个值，
 * 同一个数写到 `.toolbox-area` 的 --g-strip-w 上给 CSS（条宽、折叠的 clip-path）用。
 */
const applyStripWidth = (ws: Any, area: HTMLElement | null | undefined): void => {
    const w = Math.round(STRIP_WIDTH * uiScale());
    const toolbox = ws?.getToolbox?.();
    if (toolbox) toolbox.NO_FLYOUT_WIDTH = w;
    area?.style.setProperty('--g-strip-w', `${w}px`);
};
/** 积木栏里积木的缩放（100% 界面时）。 */
const PALETTE_SCALE = 0.675;

/** The panel's own border and margins, which the strip has to fit inside. */
const FRAME = 12;

/**
 * 内置在工作区面板里时的那份约定。
 *
 * side 决定分类条在哪边（和独立面板的「靠左 / 靠右」布局是同一套画法）；
 * onFold 是点分类条上那颗折叠按钮时的回调 —— 独立面板是去改停靠栏的宽度，
 * 内置时宽度归工作区面板管。
 */
export interface EmbeddedToolbox {
    side: 'left' | 'right';
    /** 现在是不是折成分类条了。内置时积木栏内部始终按完整宽度排版，只是外层裁掉一截，所以自己量不出来。 */
    folded: boolean;
    onFold: (fold: boolean) => void;
}

/**
 * 一块积木对应的监视器 id。
 *
 * 对**带字段的报告积木**(「造型 编号▾」「当前时间 年▾」这类),监视器不是按积木
 * id 存的 —— VM 在 `blocks.js` 的 `case 'checkbox'` 里会用
 * `getMonitorIdForBlockWithArgs` 拼成「积木id_字段值」,因为同一块积木选不同的
 * 下拉项是不同的监视器,各自能独立开关。
 *
 * 而 `flyout.checkboxes_` 是按积木 id 存的。两边不换算的话,`wanted.get(积木id)`
 * 对这类积木永远取不到,`?? false` 就把刚点亮的勾又按回去 —— 表现是"一勾上就自己
 * 弹掉"。
 *
 * 拼法必须和 VM 那份逐字一致(含 CURRENTMENU 要转小写那条),否则算出来的 id 对不
 * 上、症状照旧。私有变量和列表按当前角色查监视器。
 * @param block 积木栏里的那块积木。
 * @param id 它的积木 id(拿不到 block 时的兜底)。
 * @return 该去监视器表里查的 id。
 */
const monitorIdOf = (block: Any, id: string): string => {
    if (!block) return id;
    if (block.type === 'data_variable' || block.type === 'data_listcontents') {
        const runtime = engine.vm.runtime;
        return runtime.monitorBlocks.variableMonitorId(id, runtime.getPaletteTarget());
    }
    let suffix = '';
    for (const input of (block.inputList ?? []) as Any[]) {
        for (const field of (input.fieldRow ?? []) as Any[]) {
            if (!field.name) {
                continue;   // 纯文字标签没有名字,不参与
            }
            const value = String(field.getValue?.() ?? '');
            suffix += `_${field.name === 'CURRENTMENU' ? value.toLowerCase() : value}`;
        }
    }
    return `${block.id ?? id}${suffix}`;
};

/**
 * 积木栏里的勾照监视器表重打一遍。
 *
 * `setCheckboxState` 会顺手发一个 checkbox 事件，VM 当成用户点了勾。VM 每次通报之后
 * 那一遍要这个事件：监视器从别处关掉时（「隐藏变量」积木、舞台上的右键），VM 记在积木
 * 上的 isMonitored 还是真，要靠它改回来，不然下次勾上什么也不发生。
 *
 * 另外两个时候用 `quiet`，只改带下拉那几块的勾，不发事件 —— VM 那边本来就对，错的
 * 只有勾：
 * - 积木栏刚重建完。新铺的勾是 getCheckboxState 按积木 id 查的（blocks/menus），带
 *   下拉的查不到「积木id_下拉值」那个监视器，换个角色、展开一节，勾就掉了。加载作品时
 *   也会重建，那时 vm.clear 刚把编辑目标清空，发事件 VM 会抛错。
 * - 在积木栏里换了下拉项。「按下鼠标 右键▾?」换成左键就是另一个监视器，VM 不会为
 *   这个通报。
 *
 * 没勾过的勾初值是 undefined（getCheckboxState 取的 isMonitored 没设过），按真假比，
 * 一样就不动 —— 不然每一遍都给每个没勾过的发一次「取消」。
 *
 * 刚点过、事件还排在 Blockly 队列里（setTimeout 0 才发）的勾也不动：VM 还不知道
 * 这一下，监视器表还是点之前的样子。点勾本身就会让「按下鼠标?」「鼠标的 x 坐标」的
 * 读数变，通报恰好在这时候来，照表对就把刚取消的勾打回去，监视器又开回来了。
 * @param flyout 积木栏的 flyout。
 * @param quiet 只改带下拉的那几块，不发事件。
 */
const syncMonitorTicks = (flyout: Any, quiet = false): void => {
    if (!flyout?.setCheckboxState) {
        return;
    }
    const wanted = new Map<string, boolean>();
    engine.vm.runtime.getMonitorState()?.forEach?.((record: Any) => {
        wanted.set(record.get('id'), record.get('visible') !== false);
    });
    const events = (window as Any).Blockly?.Events;
    const clicked = new Set<string>();
    for (const e of (events?.FIRE_QUEUE_ ?? []) as Any[]) {
        if (e?.element === 'checkbox') {
            clicked.add(e.blockId);
        }
    }
    for (const id of Object.keys(flyout.checkboxes_ ?? {})) {
        const box = flyout.checkboxes_[id];
        const monitorId = monitorIdOf(box?.block, id);
        const want = wanted.get(monitorId) ?? false;
        if (Boolean(box?.clicked) === want || (quiet && monitorId === id) || clicked.has(id)) {
            continue;
        }
        if (!quiet) {
            flyout.setCheckboxState(id, want);
            continue;
        }
        events?.disable();
        try {
            flyout.setCheckboxState(id, want);
        } finally {
            events?.enable();
        }
    }
};

/**
 * 重建前记下积木栏停在哪：当前分类里往下多远。
 *
 * 重建（新建 / 删除变量、运行中变量名或造型名变了……）之后 Blockly 会把「选中的分类」
 * 滚回它的开头，看着就是积木栏自己动了。照分类内的偏移量记，而不是绝对位置：分类上面的
 * 内容变长变短（变量多了一行）时，用户盯着的那块东西还在原处。
 *
 * @returns 重建后调 `restore` 放回去；没有可记的（没选中分类、还没布局）返回 null。
 */
const holdScroll = (flyout: Any, categoryId: string | undefined): (() => void) | null => {
    const spots: Any[] = flyout?.categoryScrollPositions ?? [];
    const at = spots.find(spot => spot.categoryId === categoryId);
    if (!flyout?.workspace_ || !at) {
        return null;
    }
    const offset = flyout.getScrollPos() - at.position;
    return (): void => {
        const now = (flyout.categoryScrollPositions ?? []).find((spot: Any) =>
            spot.categoryId === categoryId);
        if (!now) {
            return;
        }
        const workspace = flyout.getWorkspace?.();
        const scale = workspace?.scale || 1;
        let wanted = (now.position + offset) * scale;
        const metrics = workspace?.getMetrics?.();
        if (metrics) {
            wanted = Math.min(wanted, metrics.contentHeight - metrics.viewHeight);
        }
        // 选中分类时 Blockly 排了一段滚动动画，不掐掉它会在下一帧把这里放好的位置拉走。
        flyout.scrollTarget = null;
        flyout.setScrollPos(Math.max(0, wanted) / scale);
    };
};

/** 带坐标的运动积木里那几个数字格（makeToolboxXml 给它们的影子起了固定 id）。 */
const POSITION_SHADOWS: Array<[string, 'x' | 'y']> = [
    ['movex', 'x'], ['movey', 'y'], ['glidex', 'x'], ['glidey', 'y'], ['setx', 'x'], ['sety', 'y']
];

/**
 * 「移到 x: () y: ()」这几块的默认值是角色现在的位置，和原版一样：在舞台上把角色拖到想要
 * 的地方，积木栏里的数就跟着变，拖出来就是那个坐标。
 *
 * 只改字段，不重建积木栏。事件照常发：积木栏的积木在 VM 里也有一份（点一下就运行的那份），
 * 它也得是新坐标。
 * @param flyout 积木栏的 flyout。
 * @param target 积木栏现在为谁服务。
 */
const syncPositionDefaults = (flyout: Any, target: Any): void => {
    const flyoutWs = flyout?.getWorkspace?.();
    if (!flyoutWs || !target || target.isStage) {
        return;
    }
    for (const [id, axis] of POSITION_SHADOWS) {
        const field = flyoutWs.getBlockById?.(id)?.inputList?.[0]?.fieldRow?.[0];
        const value = String(Math.round(Number(target[axis]) || 0));
        if (field && field.getValue?.() !== value) {
            field.setValue(value);
        }
    }
};

const ToolboxPanel: React.FC<{
    /** 钉在这个角色上：不跟着「最后点过的工作区」走。内置模式用。 */
    pinTargetId?: string | null;
    embedded?: EmbeddedToolbox;
}> = ({pinTargetId = null, embedded}) => {
    const dock = useDock();
    const pinNow = useRef(pinTargetId);
    pinNow.current = pinTargetId;
    const embeddedNow = useRef(embedded);
    embeddedNow.current = embedded;
    const host = useRef<HTMLDivElement>(null);
    // The width the palette had before it was folded, so unfolding puts it
    // back rather than guessing.
    const unfoldedFraction = useRef<number | null>(null);
    /**
     * 量一次宽度、落一次折叠状态（类、注入容器宽度、svgResize）。传 true / false
     * 是按意图强行落状态，不量。
     *
     * 独立面板的折叠是改停靠栏那一栏的宽度，宽度带过渡；过渡半路上量到的宽度不
     * 算数 —— 点折叠那一刻就按意图先把状态落下去，过渡走完再按真实宽度校一次。
     * 以前完全靠 ResizeObserver 量，过渡中途状态来回翻，箭头不翻、积木列表时有
     * 时无都是它。
     */
    const measureNow = useRef((_force?: boolean) => undefined as void);
    /** 过渡结束的时间戳；在这之前 ResizeObserver 量到的都不算。 */
    const foldingUntil = useRef(0);
    /**
     * 折叠前面板有多宽。
     *
     * 折叠时积木栏内部就按这个宽度排版（不是固定的 FULL_WIDTH）：悬停揭开看到的
     * 和展开着一模一样，展开回来那一栏长到这个宽度时内部一像素都不用重排 ——
     * 折叠 ↔ 展开就是一段宽度过渡，没有任何跳变。
     */
    const expandedPx = useRef<number | null>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const workspace = useRef<any>(null);
    const [error, setError] = useState<string | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [chosenLayout, setLayout] = useState<PaletteLayout>(() => getPaletteLayout());
    // 内置时布局跟着放在哪边走；网格布局要搜索栏，盖在工作区上太占地方，不提供。
    // 内置时靠左/靠右跟着放在哪边走；网格照样能用（分类横排在顶上，带搜索）。
    const layout: PaletteLayout = embedded ? (chosenLayout === 'grid' ? 'grid' : embedded.side) : chosenLayout;
    // 搜索只在网格模式里出现，见 blocks/paletteLayout。
    const [query, setQuery] = useState('');
    const [hits, setHits] = useState<number | null>(null);
    /*
     * 给 rebuild 读的当下值。
     *
     * rebuild 是一个 ref 里的函数，任何一路事件都能叫它（扩展装好了、角色换了、
     * 偏好改了），它拿不到这次渲染的闭包 —— 所以布局和搜索词也走 ref。
     */
    const layoutNow = useRef(layout);
    layoutNow.current = layout;
    const queryNow = useRef(query);
    queryNow.current = query;
    /** 上次铺出来的列数，和让它重铺的那个定时器；见下面的 ResizeObserver。 */
    const columns = useRef(0);
    const reflow = useRef(0);
    /**
     * 分类条挑一档放得下的排法（见 blocks/stripFit）。网格时条的高度会变，flyout 要跟着
     * 重新量；竖条的高度是整个面板，变的只是里面的排法。
     * @param resize 条高变了要不要顺手 svgResize（调用方自己马上要 resize 的传 false）。
     */
    const fitStrip = (resize = true): void => {
        const ws = workspace.current;
        const grid = layoutNow.current === 'grid';
        if (fitCategoryStrip(host.current?.parentElement ?? null, grid, twoColumnsNow.current, stripFitNow.current) &&
            grid && resize && ws) {
            (window as unknown as {Blockly?: {svgResize: (w: unknown) => void}}).Blockly?.svgResize(ws);
        }
    };
    // The blocks' language is baked in when they are built, so a change to it
    // means injecting again.  Colours are not: see the effect below.
    const {locale, stripTwoColumns, toolboxStripFit, toolboxFoldSections} = useSettings();
    // fitStrip 被好几处异步回调用，读最新的设置要走 ref，别被闭包钉在旧值上。
    const twoColumnsNow = useRef(stripTwoColumns);
    twoColumnsNow.current = stripTwoColumns;
    const stripFitNow = useRef(toolboxStripFit);
    stripFitNow.current = toolboxStripFit;
    // 开关一动就重新挑一档。
    useEffect(() => {
        fitStrip();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stripTwoColumns, toolboxStripFit]);

    useEffect(() => {
        if (!host.current) {
            return;
        }
        let disposed = false;
        let bridge: {listener: (e: never) => void; release: () => void} | null = null;
        let sweep: (() => void) | null = null;
        let releaseFlyout: (() => void) | null = null;

        loadBlockly().then(Blockly => {
            if (disposed || !host.current) {
                return;
            }
            applyLocale(Blockly);
            /*
             * 扩展按 `runtime.scratchBlocks` 找积木库，这是 Gandi 的约定。
             *
             * 要动积木外观的扩展（动态增减参数、自定义字段、给 Blockly.Blocks 挂
             * Proxy 的）都得先拿到积木库。放在这里设是因为两边都齐了：Blockly 刚
             * 加载完，engine 早就建好了 —— loadBlockly 里够不着 runtime（import
             * engine 会成环），engine 里又等不到 Blockly。
             *
             * window.ScratchBlocks 那份在 loadBlockly 里给了，两条路都通。
             */
            const rt = engine.vm.runtime as unknown as {scratchBlocks?: unknown};
            if (!rt.scratchBlocks) {
                rt.scratchBlocks = Blockly;
            }
            installExtensionBlocks(Blockly, engine.vm);
            // The costume, sound and sprite dropdowns, which ship with
            // placeholder options until an editor fills them in.
            installMenus(Blockly, engine.vm);
            // 主题的积木形状先交给渲染器，再注入：第一批积木就是主题的样子。
            prepareBlockly();
            const ws = Blockly.inject(host.current, {
                toolbox: buildToolboxXml(),
                // The palette owns this whole panel: the category strip and
                // the flyout fill it, and there is no workspace canvas beside
                // them to leave dead space or take a drop.
                paletteMode: true,
                colours: blocklyColours(),
                trashcan: false,
                media: BLOCKS_MEDIA,
                readOnly: false,
                // A stack dragged out of this workspace carries on
                // into whichever one the pointer takes it to, as the
                // same stack; see BlockDragger.transferToWorkspace_.
                crossWorkspaceDrag: true,
                scrollbars: false,
                // 界面大小（ui/uiScale）跟着乘：分类条不缩，积木和界面其余部分一起缩。
                zoom: {controls: false, wheel: false, startScale: PALETTE_SCALE * uiBlockScale()}
            });
            workspace.current = ws;
            applyStripWidth(ws, host.current?.parentElement);

            // Variables and My Blocks come from the sprite being edited, not
            // from this empty workspace.
            installDynamicCategories(Blockly, ws);
            pinPaletteTarget(ws, pinNow.current);
            releaseFlyout = installFlyoutLifecycle(Blockly, engine.vm, ws, () => paletteTarget(ws));
            /*
             * 摆法当场落下，不等下面那个换布局的 effect 去轮询（它每 120ms 看一次工作区
             * 建好没有）：注入出来的积木栏是默认的「靠左」，靠右 / 网格的人每次打开工作区
             * 都先看到一眼靠左的样子再跳过去。这里和注入同一个任务，浏览器还没来得及画。
             */
            if (layoutNow.current !== 'left') {
                ws.getToolbox?.()?.setPaletteLayout?.(layoutNow.current);
                fitStrip(false);
                Blockly.svgResize(ws);
                ws.getToolbox?.()?.showAll_?.();
            }
            if (embeddedNow.current) {
                ws.getToolbox?.()?.HtmlDiv?.classList.toggle('collapsed', embeddedNow.current.folded);
            }
            // 扩展声明的可折叠分组：那一行是个 flyout 按钮，回调注册在这里。
            installFoldGroups(ws, anchor => rebuild.current(anchor), host.current);
            // flyout 比装它的盒子高出一整条头部，最后 29px 的积木够不着。
            installToolboxGeometry(ws);
            // 比面板宽的长积木：横着滚过去看（触控板左右滑 / Shift + 滚轮）。
            installPaletteScrollX(ws, host.current);
            // Renaming or deleting a variable from a block in the palette acts
            // on the sprite that owns it, not on the flyout it was clicked in.
            installVariableFieldFix(Blockly);
            // Naming a variable is asked in the editor's own dialog rather than
            // in the browser's.
            installVariablePrompt(Blockly);

            // The flyout keeps its own block store in the runtime; without
            // this the blocks it shows have no meaning to the VM.
            const flyout = ws.getFlyout && ws.getFlyout();
            const flyoutWs = flyout && flyout.getWorkspace();
            if (flyoutWs) {
                // Lifecycle bridge owns VM listeners; keep visual checkbox synchronization here.
                flyoutWs.addChangeListener((e: Any) => {
                    if (e.type === 'change' && e.element === 'field' && flyout.checkboxes_?.[e.blockId]) {
                        syncMonitorTicks(flyout, true);
                    }
                });
            }

            // Dragging out of a flyout does not continue in the flyout: Blockly
            // creates the block on the host workspace and drags it there, so
            // that is where dragOutside and endDrag come from.  The same
            // listener routes it, which is what turns the drop into blocks the
            // VM can hand to a sprite.
            installDragBridge();
            bridge = registerWorkspace(PALETTE, host.current, ws);
            ws.addChangeListener(bridge.listener);

            /*
             * The palette is a palette, not a second place to build scripts.
             *
             * Blockly only knows how to drag a block out of a flyout onto the
             * workspace that hosts it, so this panel has a real workspace
             * behind the flyout -- and a block let go of over the palette
             * stayed there, on a canvas the user never asked for and no sprite
             * owns.  Anything that lands on it is thrown away, which also gives
             * the palette its usual second job: dropping a block back on it
             * deletes the block.
             */
            // After Blockly has finished settling the drag, not during it.
            sweep = (): void => {
                window.setTimeout(() => {
                    const live = workspace.current;
                    if (!live || live.getTopBlocks(false).length === 0) {
                        return;
                    }
                    /*
                     * Deleting these is bookkeeping, not an edit anyone should
                     * hear about -- least of all the VM.
                     *
                     * Except one thing does have to hear.  Anything that lands
                     * here was announced to the flyout listener as created, so
                     * it is sitting in runtime.flyoutBlocks; disposing it in
                     * silence would leave it there for the rest of the session,
                     * and deleting a script by dropping it on the palette is a
                     * thing people do often.  So the VM is told these went, and
                     * nobody else is.
                     */
                    const going = live.getTopBlocks(false);
                    const ids = going.map((block: Any) => block.id);
                    Blockly.Events.disable();
                    try {
                        for (const block of going) {
                            block.dispose(false);
                        }
                    } finally {
                        Blockly.Events.enable();
                    }
                    const flyoutBlocks = engine.vm.runtime.flyoutBlocks;
                    for (const id of ids) {
                        if (flyoutBlocks?.getBlock?.(id)) {
                            flyoutBlocks.deleteBlock(id);
                        }
                    }
                }, 0);
            };

            ws.addChangeListener((e: {type?: string}) => {
                if (e.type === 'endDrag') {
                    sweep?.();
                }
            });

            // A drag that ended over another sprite's workspace is finished by
            // the VM rather than by this one, and Blockly has by then put its
            // copy back here.  Sweeping on that too is what keeps stray blocks
            // from collecting on a palette that is never meant to hold any.
            engine.vm.runtime.on('BLOCK_DRAG_END', sweep);

            // Built once more as soon as this has settled: the palette is
            // injected while the project may still be arriving, and what it
            // was built from then -- a sprite with no costumes yet, or no
            // project at all -- is not what it should be showing.
            window.setTimeout(() => rebuild.current(), 0);
        }).catch((err: unknown) => {
            console.error('[toolbox] 加载失败', err);
            if (!disposed) {
                setError(err instanceof Error ? err.message : String(err));
            }
        });

        return () => {
            disposed = true;
            releaseFlyout?.();
            if (sweep) {
                engine.vm.runtime.off('BLOCK_DRAG_END', sweep);
            }
            if (bridge) {
                bridge.release();
            }
            if (workspace.current) {
                pinPaletteTarget(workspace.current, null);
                workspace.current.dispose();
                workspace.current = null;
            }
        };
    }, [locale]);

    /*
     * 主题换了。
     *
     * 工作区里积木的颜色由 blocks/colours 统一原地换，这里不管。要管的只有分类
     * 图标：它们是按文字色染过的 data URI（见 blocks/toolbox），颜色变了得把工具
     * 箱重建一遍才换得掉；颜色没变就什么都不做。
     */
    useEffect(() => {
        let ink = categoryInk();
        let shape = blocklyShapeVersion();
        return onThemeApplied(() => {
            /*
             * 等一帧再看：换色和换形状都在下一帧才做（blocks/colours），形状的版本号
             * 也是那时候才涨。形状变了积木的高矮都变了，积木栏得整个重建才排得开。
             */
            requestAnimationFrame(() => {
                const nextInk = categoryInk();
                const nextShape = blocklyShapeVersion();
                if ((nextInk !== ink || nextShape !== shape) && workspace.current) {
                    ink = nextInk;
                    shape = nextShape;
                    rebuild.current();
                }
            });
        });
    }, []);
    /*
     * 折叠按钮的箭头要跟着状态翻。
     *
     * gandi-blocks 靠 .blocklyToolboxDiv.collapsed 这个类把箭头转 180°；它自己的
     * 折叠逻辑内置时不走（宽度归工作区面板管，见 BlocksPanel），所以这里照
     * embedded.folded 把类打上去，箭头才会指对方向。
     */
    useEffect(() => {
        const div = workspace.current?.getToolbox?.()?.HtmlDiv;
        if (div && embedded) {
            div.classList.toggle('collapsed', embedded.folded);
        }
    }, [embedded?.folded, embedded]);
    /* 钉的角色换了（工作区面板换了角色）：重钉、重建。 */
    useEffect(() => {
        const ws = workspace.current;
        if (ws) {
            pinPaletteTarget(ws, pinTargetId);
            rebuild.current();
        }
    }, [pinTargetId]);

    /*
     * 布局模式：交给积木栏自己去摆。
     *
     * 光靠 CSS 摆不平 —— 网格模式下分类条在积木上方而不是旁边，于是 flyout 少了
     * 那么高、多了那么宽，这两个数是 Blockly 自己算的（见
     * Blockly.Toolbox.setPaletteLayout）。svgResize 是让它重新量一遍。
     */
    useEffect(() => onPaletteLayoutChanged(setLayout), []);
    useEffect(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const apply = (): boolean => {
            const ws = workspace.current;
            const toolbox = ws?.getToolbox?.();
            const blockly = (window as unknown as {Blockly?: Any}).Blockly;
            if (!toolbox?.setPaletteLayout || !blockly) {
                return false;
            }
            const was = toolbox.getPaletteLayout?.();
            toolbox.setPaletteLayout(layout);
            fitStrip(false);
            blockly.svgResize(ws);
            // 换布局改的是每块积木摆在哪，光 resize 不重排 —— 得重新铺一遍。
            // 只在真的换了的时候：注入之后本来就会重建一次。
            if (was !== layout) {
                rebuild.current();
            }
            return true;
        };
        if (apply()) {
            return;
        }
        // 积木库是异步加载的，面板挂载时工作区还没建好。
        const timer = window.setInterval(() => {
            if (apply()) {
                window.clearInterval(timer);
            }
        }, 120);
        return () => window.clearInterval(timer);
    }, [layout]);

    /* 搜索词停下来再重建，不然每敲一个字重铺一次积木栏。 */
    const searchTimer = useRef(0);
    const searched = useRef('');
    useEffect(() => {
        // 搜索词没变就没事可做 —— 这个 effect 也会因为换布局而跑。
        if (query === searched.current) {
            return;
        }
        searched.current = query;
        window.clearTimeout(searchTimer.current);
        searchTimer.current = window.setTimeout(() => rebuild.current(), 180);
        return () => window.clearTimeout(searchTimer.current);
    }, [query, layout]);

    /*
     * The ticks beside the reporters follow the monitors, not the other way
     * round.
     *
     * A monitor can be hidden from its own right-click menu, or by a block
     * ("hide variable"), or by a project being loaded -- none of which the
     * flyout hears about.  Reading the state back after every announcement
     * keeps the checkbox honest whichever way the monitor was turned off.
     */
    useEffect(() => {
        const onMonitors = (): void => syncMonitorTicks(workspace.current?.getFlyout?.());
        engine.vm.on('MONITORS_UPDATE', onMonitors);
        return () => {
            engine.vm.off('MONITORS_UPDATE', onMonitors);
        };
    }, []);

    /*
     * Clicking a reporter in the palette shows what it says.
     *
     * The VM runs the block and announces the value; drawing the bubble is the
     * editor's job.  BlocksPanel does it for blocks in a sprite's workspace,
     * and a block in the palette is in the flyout's own workspace, which
     * nothing was watching -- so the click did run the block and the answer
     * went nowhere, which reads as the click doing nothing at all.
     */
    useEffect(() => {
        const onReport = (data: {id: string; value: unknown}): void => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const flyoutWs = (workspace.current as any)?.getFlyout?.()?.getWorkspace?.();
            if (flyoutWs && data?.id && flyoutWs.getBlockById(data.id)) {
                flyoutWs.reportValue(data.id, data.value);
            }
        };
        engine.vm.on('VISUAL_REPORT', onReport);
        return () => {
            engine.vm.off('VISUAL_REPORT', onReport);
        };
    }, []);

    /*
     * The fold button folds the *panel*, not just what is drawn inside it.
     *
     * gandi-blocks has its own button that collapses the toolbox to its
     * category strip, which left the panel as wide as it was and a strip of
     * empty workspace beside it -- the user still had to drag the divider.
     * Here the button says how wide the panel should be, and the width decides
     * everything else: the fold is the panel being narrow.
     */
    useEffect(() => {
        const el = host.current;
        if (!el) {
            return;
        }
        /*
         * Blockly binds its own collapse to *mouseup* (and to touchend, which
         * it maps onto the same handler), so swallowing mousedown alone does
         * not keep it out of this -- both would run, and they disagree: this
         * one widens the panel while Blockly's narrows the toolbox inside it,
         * leaving a wide panel wrapped around a folded palette.  Every event
         * it listens on is taken; only mousedown acts.
         */
        const swallow = (e: Event): boolean => {
            if (!(e.target as HTMLElement)?.closest?.('.toolboxSwitchButton')) {
                return false;
            }
            e.stopPropagation();
            e.preventDefault();
            return true;
        };
        /*
         * 折叠 / 展开时那一栏的宽度带过渡。
         *
         * 停靠栏的分栏是 flex-grow 分的，浮窗是 width，两个都能过渡；平时不带
         * （拖分隔条要跟手），只在这一下前后 400ms 挂个类，见 dock.css。
         */
        const animateWidth = (node: HTMLElement | null, folding: boolean): void => {
            foldingUntil.current = performance.now() + 420;
            // 折叠：状态立刻落下去，这一栏缩的时候里面已经是分类条了；
            // 展开：先让这一栏长开，长到位再按真实宽度落状态。
            if (folding) {
                expandedPx.current = el.clientWidth;
                // 下一帧再落状态：先让那一栏的宽度过渡起步，状态落地要 svgResize，
                // 排一次版几十毫秒，同步做的话过渡会晚一拍才开始。
                window.requestAnimationFrame(() => measureNow.current(true));
            }
            node?.classList.add('is-animating-width');
            window.setTimeout(() => {
                node?.classList.remove('is-animating-width');
                foldingUntil.current = 0;
                measureNow.current();
            }, 420);
        };
        const onClick = (e: Event): void => {
            if (!swallow(e)) {
                return;
            }

            const float = el.closest('.dock-float') as HTMLElement | null;
            const group = el.closest('.dock-group') as HTMLElement | null;
            const folded = el.clientWidth < uiPx(FOLD_BELOW);
            // 这一下是在折叠：鼠标还压在按钮上，悬停展开先别把它顶开（见 holdHoverUntilLeave）
            if (embeddedNow.current ? !embeddedNow.current.folded : !folded) {
                holdHoverUntilLeave((e.target as Element | null)?.closest?.('.toolboxSwitchButton') ?? null);
            }
            // 内置时宽度归工作区面板管，见 BlocksPanel。
            if (embeddedNow.current) {
                embeddedNow.current.onFold(!embeddedNow.current.folded);
                return;
            }

            if (float) {
                const windowId = float.dataset.windowId ?? '';
                animateWidth(float, !folded);
                if (folded) {
                    dock.moveFloating(windowId, {width: unfoldedFraction.current ?? 380});
                    unfoldedFraction.current = null;
                } else {
                    unfoldedFraction.current = float.getBoundingClientRect().width;
                    dock.moveFloating(windowId, {width: uiPx(STRIP_WIDTH + FRAME)});
                }
                return;
            }
            if (!group) {
                return;
            }
            const groupId = group.dataset.groupId ?? '';
            animateWidth(group.parentElement?.parentElement ?? null, !folded);
            const cell = group.parentElement;
            const splitBox = cell?.parentElement?.getBoundingClientRect();
            if (!splitBox || !splitBox.width) {
                return;
            }
            if (folded) {
                dock.resizeGroup(groupId, unfoldedFraction.current ?? 0.24);
                unfoldedFraction.current = null;
            } else {
                unfoldedFraction.current =
                    group.getBoundingClientRect().width / splitBox.width;
                dock.resizeGroup(groupId, (uiPx(STRIP_WIDTH + FRAME)) / splitBox.width);
            }
        };
        /*
         * 收起状态下，点分类要能把积木揭出来。
         *
         * 桌面上这件事是 `:hover` 做的（见 panels.css 的 .is-folded:hover），
         * 手机没有 hover —— 积木明明就在旁边铺着，只是被面板裁掉了，而唯一能揭开
         * 它的条件永远不成立，于是「收起积木栏之后就再也拖不出积木」。
         *
         * 这里点一下分类就挂上 .is-peeking，等于替手指补一次 hover。手指从积木栏
         * 里拖走一块积木、或者点到别处，就把它摘掉。
         */
        const peek = (e: Event): void => {
            if (el.clientWidth >= uiPx(FOLD_BELOW)) {
                return;
            }
            const t = e.target as HTMLElement | null;
            // 折叠按钮自己有别的事要做（上面那个 onClick），别跟它抢。
            if (t?.closest?.('.toolboxSwitchButton')) {
                return;
            }
            // 分类项是 .scratchCategoryMenuItem —— 不是 Blockly 原版那个
            // .blocklyTreeRow，scratch-blocks 自己换过一套分类条。
            if (t?.closest?.('.scratchCategoryMenuItem')) {
                el.classList.add('is-peeking');
            }
        };
        /**
         * 收回去：手指在积木栏之外抬起来。
         *
         * 不能只看事件 target 在不在积木栏里 —— 揭开的 flyout 本身就在
         * `.toolbox-host` 内部，从它拖走一块积木时 target 自始至终都在里面，
         * 于是积木栏一直摊在那儿盖着工作区。改看手指最后落在哪：抬手时的坐标
         * 出了积木栏这一格就收回去。
         *
         * 用坐标而不是 target，还顺带覆盖了「拖出去松手」和「点别处」两种情况。
         */
        const liftedOutside = (x: number, y: number): boolean => {
            const box = el.getBoundingClientRect();
            return x < box.left || x > box.right || y < box.top || y > box.bottom;
        };
        const unpeek = (e: Event): void => {
            if (!el.classList.contains('is-peeking')) {
                return;
            }
            let x = 0;
            let y = 0;
            const touch = (e as TouchEvent).changedTouches?.[0];
            if (touch) {
                x = touch.clientX;
                y = touch.clientY;
            } else {
                x = (e as MouseEvent).clientX;
                y = (e as MouseEvent).clientY;
            }
            if (liftedOutside(x, y)) {
                el.classList.remove('is-peeking');
            }
        };
        const afterDrag = (): void => el.classList.remove('is-peeking');

        // Captured, so they run before gandi-blocks' own handler on the same
        // button.
        el.addEventListener('mousedown', onClick, true);
        el.addEventListener('touchstart', onClick, true);
        // 只给触屏：鼠标有 hover，揭开收起都由它管。以前 mousedown 也挂，鼠标点一下
        // 分类就把积木列表钉开，移开也不收，要点到面板外面才关 —— 折叠模式
        // 「有时候收不回去」就是它。
        el.addEventListener('touchstart', peek, true);
        const leave = (): void => el.classList.remove('is-peeking');
        el.addEventListener('mouseleave', leave);
        // 抬手才判，不是按下就判：拖动全程手指都还压在积木栏里。
        document.addEventListener('touchend', unpeek, true);
        document.addEventListener('mouseup', unpeek, true);
        engine.vm.runtime.on('BLOCK_DRAG_END', afterDrag);
        for (const name of ['mouseup', 'touchend', 'touchcancel']) {
            el.addEventListener(name, swallow, true);
        }
        return () => {
            el.removeEventListener('mousedown', onClick, true);
            el.removeEventListener('touchstart', onClick, true);
            el.removeEventListener('touchstart', peek, true);
            el.removeEventListener('mouseleave', leave);
            document.removeEventListener('touchend', unpeek, true);
            document.removeEventListener('mouseup', unpeek, true);
            engine.vm.runtime.off('BLOCK_DRAG_END', afterDrag);
            for (const name of ['mouseup', 'touchend', 'touchcancel']) {
                el.removeEventListener(name, swallow, true);
            }
        };
    }, [dock]);

    /*
     * The palette is rebuilt, not refreshed.
     *
     * Refreshing regenerates the open category, which is enough for a new
     * variable but not for anything that changes the palette itself: an added
     * extension brings a category, and the sprite the palette is serving
     * decides which blocks exist at all (the stage has no motion) and what the
     * costume and sound dropdowns say.  Rebuilding covers all of it.
     *
     * Blockly selects the first category whenever a toolbox is populated, so
     * the one the user was reading is put back afterwards -- otherwise every
     * new variable would throw them back to Motion.
     */
    const rebuildTimer = useRef(0);
    // XML keeps the same opcodes across locales, but its constructors changed.
    // Neither the retained-block cache nor legacy id-only recycling may win.
    const definitionsChanged = useRef(false);
    /*
     * 展开 / 收起一个分组时，用户点的那一行要留在原地。
     *
     * 重建会把滚动位置清掉、还会顺手滚到当前分类的开头，所以点下去那一刻记下来的
     * 位置得一路带到真正重建完的那一刻 —— 包括「有人正在拖东西，等 250ms 再来」
     * 的那条路。见 blocks/foldGroups。
     */
    const anchorNow = useRef<FoldAnchor | null>(null);
    /** 上一次重建用的、排好序但还没折叠的积木栏；点折叠行时只重折一类，见 refold。 */
    const lastArranged = useRef<string | null>(null);
    /*
     * 点了一条折叠行：积木清单、排序都没变，变的只有折叠状态。
     *
     * 不走整份重建（生成清单 → 排序 → 折叠 → updateToolbox 重建分类条和整个 flyout），
     * 只把那一类重新折一遍换进工具箱，再让 flyout 按新内容铺一遍 —— flyout 会把没变的
     * 积木和标题原样留下（gandi-blocks 的 Flyout.show_），只动变了的和需要挪位置的。
     * 装十个大扩展时折叠一下从几秒降到几十毫秒。
     *
     * 分类自己那一条（键就是分类 id）连这一类都不用重折：折起的分类是 flyout.show
     * 那一层拦掉的（foldGroups 的 withoutCollapsedCategories）。自制积木这类动态分类
     * 的小节由它的生成函数自己看折叠状态，同样只要重铺。
     *
     * 做不了（没有上一次的清单、正在搜索、找不到那一类）就返回 false，走整份重建。
     */
    const refold = (ws: Any, anchor: FoldAnchor): boolean => {
        const toolbox = ws.getToolbox?.();
        const categories: Any[] | undefined = toolbox?.categoryMenu_?.categories_;
        if (!lastArranged.current || !categories || typeof toolbox.showAll_ !== 'function' ||
            (queryNow.current.trim() && layoutNow.current === 'grid')) {
            return false;
        }
        const cut = anchor.key.indexOf('::');
        if (cut >= 0) {
            const category = categories.find(c => c.id_ === anchor.key.slice(0, cut));
            if (!category) {
                return false;
            }
            if (!category.custom_) {
                const contents = foldCategoryContents(lastArranged.current, category.id_);
                if (!contents) {
                    return false;
                }
                category.contents_ = contents;
            }
        }
        toolbox.showAll_();
        return true;
    };
    const rebuild = useRef((_anchor?: FoldAnchor) => undefined as void);
    rebuild.current = (anchor?: FoldAnchor): void => {
        if (anchor) {
            anchorNow.current = anchor;
        }
        const ws = workspace.current;
        if (!ws?.updateToolbox) {
            return;
        }
        /*
         * Never while something is being dragged.
         *
         * Dragging a custom block out of My Blocks lands it in the destination
         * the moment the pointer crosses, which counts as a change to the
         * project's custom blocks and asks for this -- so the palette, and the
         * very flyout the drag came out of, would be torn down and rebuilt
         * under the pointer, mid-drag.  It waits until the drag is over.
         */
        // 真的有人在拖才算 —— 残留的手势不算，见 blocks/dragState。
        if (draggingBlocks()) {
            window.clearTimeout(rebuildTimer.current);
            rebuildTimer.current = window.setTimeout(() => rebuild.current(), 250);
            return;
        }
        const pendingAnchor = anchorNow.current;
        if (!definitionsChanged.current && pendingAnchor && refold(ws, pendingAnchor)) {
            anchorNow.current = null;
            syncMonitorTicks(ws.getFlyout?.(), true);
            restoreFoldAnchor(ws, pendingAnchor);
            return;
        }
        const toolbox = ws.getToolbox?.();
        const wasOpen = toolbox?.getSelectedCategoryId?.();
        // 就是 buildToolboxXml()，拆成两步是为了留下没折叠的那一份给 refold 和搜索用。
        const wanted = queryNow.current.trim();
        const searching = !!wanted && layoutNow.current === 'grid';
        const arranged = withPalette(ws, () => buildArrangedToolboxXml(searching));
        lastArranged.current = arranged;
        const xml = applyFoldGroups(arranged);
        /*
         * 搜索：把整份积木栏换成「匹配到的那一类」。
         *
         * 只在网格模式里有 —— 搜索框也只在那儿。索引建在这里而不是敲键的时候：
         * 这一步要为每个 opcode 造一块（无渲染的）积木读它的文字，几百毫秒的事，
         * 摊在积木栏重建里没人察觉，放在 onChange 里就是每敲一个字卡一下。
         */
        let showing = xml;
        if (searching) {
            // 搜的是没折叠过的那一份：折起来的组只是没铺出来，不是没有。
            const all = arranged;
            indexToolbox(all, locale, (engine.vm.runtime as Any)._blockInfo);
            const found = searchToolbox(all, wanted, categoryInk());
            if (found) {
                showing = found.xml;
                setHits(found.count);
            }
        } else {
            setHits(null);
        }
        const flyout = ws.getFlyout?.();
        // 搜索结果整份换掉了，没有「原来的位置」可言；折叠锚点自己会补位置。
        const restoreScroll = !wanted && !anchorNow.current ? holdScroll(flyout, wasOpen) : null;
        const invalidate = definitionsChanged.current;
        const recycling = flyout?.recyclingEnabled_;
        if (invalidate) {
            flyout?.setRecyclingEnabled?.(false);
            flyout?.emptyRecycleBlocks_?.();
        }
        try {
            ws.updateToolbox(showing);
            definitionsChanged.current = false;
        } finally {
            if (invalidate && typeof recycling === 'boolean') {
                flyout?.setRecyclingEnabled?.(recycling);
            }
        }
        // 分类条是整个重建的，而且分类可能多了少了：重挑一档。
        fitStrip();
        syncMonitorTicks(ws.getFlyout?.(), true);
        syncPositionDefaults(ws.getFlyout?.(), paletteTarget(ws));
        const held = anchorNow.current;
        anchorNow.current = null;
        const menu = ws.getToolbox?.()?.categoryMenu_;
        if (wasOpen && menu?.categories_) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const again = menu.categories_.find((c: any) => c.id_ === wasOpen);
            if (again) {
                // 折叠时只把分类**选回来**，不要滚过去 —— 该滚到哪由下面那一行说了算。
                ws.getToolbox().setSelectedItem(again, !held && !restoreScroll);
            }
        }
        restoreScroll?.();
        if (held) {
            restoreFoldAnchor(ws, held);
        }
    };

    /*
     * One rebuild, however many things ask for it.
     *
     * Rebuilding the palette means throwing away every block in the flyout and
     * building them all again -- two thousand of them once a project brings
     * forty extensions with it.  Each extension announces itself separately as
     * it loads, and each announcement asked for a rebuild, so opening such a
     * project rebuilt the whole palette forty times over: 71% of a 42-second
     * load, all of it thrown away by the next one.
     *
     * A timeout rather than a microtask, deliberately: the extensions arrive
     * inside one long synchronous stretch of work, and this has to wait until
     * that stretch has finished rather than run in the middle of it.  What the
     * user sees is unchanged -- the palette is rebuilt from whatever is true
     * when it finally runs, which is what every one of those rebuilds was
     * computing anyway.
     */
    const pending = useRef(0);
    const schedule = useRef(() => undefined as void);
    schedule.current = (): void => {
        if (pending.current) {
            return;
        }
        pending.current = window.setTimeout(() => {
            pending.current = 0;
            rebuild.current();
        }, 0);
    };

    useEffect(() => {
        const run = (): void => schedule.current();
        /*
         * What the palette depends on, in one string.
         *
         * targetsUpdate is announced whenever anything about a sprite changes,
         * which while a project is running is every frame -- rebuilding the
         * palette on each one would be absurd.  Only some of it matters here:
         * which sprite the palette is serving, whether it is the stage, and
         * the costume and sound names the dropdowns are built from.
         */
        /*
         * 逐项比，不拼串：这条每帧都跑，变量多的作品里拼 `id:名字` 长串是积木栏每帧最大的一笔。
         * 第一次 commit 一定算变了，和原来 `was = ''` 的第一次照样重建一致。
         */
        const sig = new PartsSignature();
        /*
         * 变量和列表叫什么。
         *
         * 在编辑器里改名，改名那个工作区会通知积木栏（见 BlocksPanel 的 variableListener）；
         * 可 VM 那头直接改的 —— 协作里别人改了名 —— 只有这一条 targetsUpdate，不放进来的话
         * 代码区跟着刷新成新名字，积木栏还是旧的。只看名字不看值：值每帧都在变。
         */
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const addVariableNames = (owner: any): void => {
            const vars = owner?.variables ?? {};
            // 键数先放进去，名单本身增删也算变（原来拼串时由分隔符带出来）
            const ids = Object.keys(vars);
            sig.add(ids.length);
            for (let i = 0; i < ids.length; i++) {
                sig.add(ids[i]);
                sig.add(vars[ids[i]].name);
            }
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const stageOf = (target: any): any => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const runtime = engine.vm.runtime as any;
            return runtime.getStageForTarget?.(target) ?? runtime.getTargetForStage?.();
        };
        const onTargets = (data: {editingTarget?: string}): void => {
            setEditingTarget(data?.editingTarget ?? null);
            const target = paletteTarget(workspace.current);
            if (!target) {
                return;
            }
            // 角色被拖动（或者脚本在挪它）：只换那几个数字，不重建。
            syncPositionDefaults(workspace.current?.getFlyout?.(), target);
            sig.begin();
            sig.add(target.id);
            sig.add(target.isStage);
            const costumes = target.getCostumes();
            sig.add(costumes.length);
            for (let i = 0; i < costumes.length; i++) {
                sig.add(costumes[i].name);
            }
            const sounds = target.getSounds();
            sig.add(sounds.length);
            for (let i = 0; i < sounds.length; i++) {
                sig.add(sounds[i].name);
            }
            addVariableNames(target);
            addVariableNames(target.isStage ? null : stageOf(target));
            if (sig.commit()) {
                run();
            }
        };
        const offSources = onSourcesChanged(run);
        // 钉死的积木栏不关心焦点在哪。
        const offFocus = pinNow.current ? (): void => undefined : onPaletteFocusChanged(run);
        engine.vm.on('targetsUpdate', onTargets);
        engine.vm.on('EXTENSION_ADDED', run);
        // 卸载同样要重建：扩展那一类和它的积木都得从积木栏里拿掉。以前漏了这一条，
        // 卸载之后积木栏纹丝不动，要换个角色（触发别的重建）才看得到它没了。
        engine.vm.on('EXTENSION_DELETED', run);
        // Run after constructors have refreshed; XML alone cannot invalidate
        // flyout blocks whose opcode/id stayed the same in another language.
        const offDefinitions = onExtensionBlocksRefreshed(() => {
            definitionsChanged.current = true;
            run();
        });
        const offPalette = onExtensionPaletteRefreshed(run);
        // A project that has just been opened brings its own sprites, whose
        // costumes and sounds the dropdowns are built from.
        engine.vm.runtime.on('PROJECT_LOADED', run);
        return () => {
            offSources();
            offFocus();
            engine.vm.off('targetsUpdate', onTargets);
            engine.vm.off('EXTENSION_ADDED', run);
            engine.vm.off('EXTENSION_DELETED', run);
            offDefinitions();
            offPalette();
            engine.vm.runtime.off('PROJECT_LOADED', run);
            window.clearTimeout(pending.current);
            pending.current = 0;
        };
    }, []);

    /*
     * How wide this panel is decides whether the palette shows its blocks.
     *
     * 2.0 has a button that collapses the palette to its category strip,
     * because there the palette is a fixed column and that button is the only
     * way to get the space back.  Here the panel can simply be dragged
     * narrower -- so the button has nothing to say, and the width says it
     * instead: past the threshold the blocks fold away to the icons, and
     * hovering a category floats them back out over whatever is beside the
     * panel.  Nothing to remember, and a 68px palette is still a whole palette.
     */
    useEffect(() => {
        const el = host.current;
        if (!el) {
            return;
        }
        const measure = (force?: boolean): void => {
            const ws = workspace.current;
            const blockly = (window as unknown as {Blockly?: {svgResize: (w: unknown) => void}}).Blockly;
            if (!ws || !blockly) {
                return;
            }
            if (force === undefined && performance.now() < foldingUntil.current) {
                return;
            }
            /*
             * 面板被藏起来了（所在页签切走，display: none）：量到的 0 不算数。照 0 去
             * svgResize，flyout 的视口塌成 0 高，滚动位置被夹回顶上 —— 切回来积木栏
             * 就跑回了「动作」。
             */
            if (el.clientWidth === 0 && el.getClientRects().length === 0) {
                return;
            }
            /*
             * 网格模式没有「收起」这回事。
             *
             * 收起的意思是「只留下那条竖着的分类条」，而网格模式的分类条是横着
             * 铺在顶上的 —— 把面板拉窄，分类会自己换行，积木列数自己变少，本来
             * 就已经是它该有的样子了。
             */
            const folded = force ?? (layoutNow.current !== 'grid' && el.clientWidth < uiPx(FOLD_BELOW));
            // Folded, the palette is still laid out at its full width -- the
            // panel simply clips it to the category strip, and hovering stops
            // the clipping so the blocks are already there, at their proper
            // size, over the neighbour.  Nothing re-lays-out on hover, which
            // is what makes it instant.
            el.classList.toggle('is-folded', folded);
            // 箭头跟着翻：gandi-blocks 靠 .collapsed 类把折叠按钮转 180°。内置时由
            // embedded.folded 那个 effect 管，这里只管独立面板。
            if (!embeddedNow.current) {
                ws.getToolbox?.()?.HtmlDiv?.classList.toggle('collapsed', folded);
            }
            const div = ws.getInjectionDiv?.();
            if (div) {
                const laidOut = expandedPx.current ?? uiPx(FULL_WIDTH);
                div.style.width = folded ? `${laidOut}px` : '100%';
                /*
                 * 靠右模式收起来的时候，多出来的宽度要挂在左边。
                 *
                 * 收起 = 面板窄到只剩分类条，积木仍然按全宽铺着、被面板裁掉。默认
                 * 是从面板左上角往右铺，所以裁掉的是右边 —— 靠左模式里右边正好是
                 * 积木，留下分类条；靠右模式里分类条自己就在右边，照裁的话裁掉的
                 * 就是它，剩下一条谁也认不出来的积木。往左挂，两种模式就都是「露
                 * 分类条、藏积木」了。
                 */
                // 靠右折叠时注入容器贴着宿主右边（panels.css 里 position: absolute; right: 0），
                // 不再用 marginLeft 按当前宽度算：那一栏的宽度在过渡，半路算出来的边距
                // 过渡结束还要再算一次，分类条会先跑到面板外面再跳回来。
                div.style.marginLeft = '';
            }
            fitStrip(false);
            blockly.svgResize(ws);

            /*
             * 网格模式：列数变了才重铺。
             *
             * 积木摆在第几列是 layout_ 里算的，而 layout_ 只在 flyout.show() 里跑
             * —— resize 本身不会重排。但重排等于把两千块积木重新造一遍，拖分隔条
             * 的每一帧都来一次是不行的。所以只看列数：它每 250 像素才变一次，而且
             * 变了才是真的需要重铺。
             */
            if (layoutNow.current !== 'grid') {
                columns.current = 0;
                return;
            }
            const now = Math.max(1, Math.round(el.clientWidth / 250));
            if (now === columns.current) {
                return;
            }
            columns.current = now;
            window.clearTimeout(reflow.current);
            reflow.current = window.setTimeout(() => {
                workspace.current?.getToolbox?.()?.refreshSelection?.();
            }, 200);
        };
        measureNow.current = measure;
        const ro = new ResizeObserver(() => measure());
        ro.observe(el);
        return () => {
            ro.disconnect();
            window.clearTimeout(reflow.current);
        };
    }, []);

    // flyout 只在建的时候抄一次缩放，两边都要改。宿主用 setScale 同步画布和拖动层：
    // 只改 ws.scale 会让刚拖起的积木仍按旧比例绘制，跨到工作区时才恢复，产生跳变。
    useEffect(() => onUiScale(() => {
        const ws = workspace.current;
        if (!ws) return;
        const scale = PALETTE_SCALE * uiBlockScale();
        const flyout = ws.getFlyout?.();
        if (flyout?.workspace_) flyout.workspace_.scale = scale;
        // 软键盘弹出也会触发自动缩放，保留其他工作区中正在编辑的输入框。
        ws.setScale(scale, true);
        applyStripWidth(ws, host.current?.parentElement);
        measureNow.current();
        // 条宽变了，积木列表要从新的位置排
        void loadBlockly().then(B => {
            B.svgResize(ws);
            ws.getToolbox?.()?.refreshSelection?.();
        });
    }), []);

    // The palette follows the arrangement as it is being edited: the settings
    // page has no preview of its own because the palette is the preview.
    useEffect(() => onToolboxPrefsChanged(() => schedule.current()), []);
    /*
     * 「标题可折叠」一拨，积木栏整份重建：折没折是在生成 XML（applyFoldGroups）和铺之前
     * （foldGroups 的 withoutCollapsedCategories）两处现读设置的，重建一次两处都跟上。
     * 第一次挂载时积木栏还没注入，跳过。
     */
    const foldSectionsWas = useRef(toolboxFoldSections);
    useEffect(() => {
        if (foldSectionsWas.current === toolboxFoldSections) {
            return;
        }
        foldSectionsWas.current = toolboxFoldSections;
        anchorNow.current = null;
        schedule.current();
    }, [toolboxFoldSections]);
    /*
     * 作品设置变了也要重建：「插值」那一类是跟着「动画插值」开关出现和收起的
     * （见 blocks/toolbox.ts 的 keepInterpolation）。
     */
    useEffect(() => onProjectSettingsChanged(() => schedule.current()), []);

    if (error) {
        return <div className="panel-placeholder">{i18nT('积木栏加载失败：{error}', {error})}</div>;
    }
    return (
        <div className={`toolbox-area is-palette-${layout}${embedded ? ' is-embedded' : ''}`}>
            {/*
              * 搜索框，网格模式独有。
              *
              * 原版 Scratch 没有搜索：你得知道一块积木属于哪一类。日常用的几块确实
              * 知道，但「当前时间在哪一类」这种问题只能靠滚过去找，而一个作品带上
              * 三十个扩展之后就根本找不着了。
              */}
            {layout === 'grid' ? (
                <div className="toolbox-search">
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                        <circle
                            cx="10.5"
                            cy="10.5"
                            r="6.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                        />
                        <path
                            d="M15.4 15.4L21 21"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                        />
                    </svg>
                    <input
                        type="search"
                        spellCheck={false}
                        value={query}
                        placeholder={i18nT('搜索积木')}
                        aria-label={i18nT('搜索积木')}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === 'Escape') {
                                setQuery('');
                            }
                        }}
                    />
                    {query ? (
                        <span className="toolbox-search-count">
                            {hits === null ? '…' : i18nT('{hits} 块', {hits})}
                        </span>
                    ) : null}
                    {query ? (
                        <button
                            type="button"
                            className="toolbox-search-clear"
                            title={i18nT('清空 (Esc)')}
                            onClick={() => setQuery('')}
                        >✕</button>
                    ) : null}
                </div>
            ) : null}
            <div className="toolbox-host" ref={host} />
            {/* 快捷添加：以前只有中键能呼出。位置见 toolbox-settings.css（三种形态各摆各的）。 */}
            <button
                type="button"
                className="toolbox-quickadd-button"
                title={i18nT('快捷添加积木（或按鼠标中键）')}
                aria-label={i18nT('快捷添加积木')}
                onClick={e => {
                    const r = e.currentTarget.parentElement?.getBoundingClientRect();
                    window.dispatchEvent(new CustomEvent<QuickAddOpenDetail>(QUICKADD_OPEN_EVENT, {
                        detail: {targetId: pinTargetId, toolbox: r ? {left: r.left, right: r.right} : undefined}
                    }));
                }}
            >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path d="M12 4v16M4 12h16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
            </button>
            <button
                type="button"
                className="toolbox-settings-button"
                title={i18nT('积木栏设置')}
                onClick={() => setSettingsOpen(true)}
            >
                {/*
                  * 推子，不是齿轮。
                  *
                  * 右上角那颗齿轮是「整个编辑器的设置」，这一颗是「这一栏怎么显示」——
                  * 作用域不一样，图标就不该长一样；两颗并排时用户分不出哪颗是哪颗。
                  * 齿轮 = 应用设置、推子 = 眼前这块面板的选项，是界面上通行的分法。
                  *
                  * 两条轨道，旋钮是实心圆。
                  *
                  * 上一版画的是三条在手柄处断开的轨道加三根竖杆 —— 16px 里九段笔画，
                  * 糊成一团。轨道连着画、旋钮用实心圆压在上面，笔画降到四段，小尺寸下
                  * 才认得出是推子。实心圆用的是 currentColor，和轨道同色，所以按钮落在
                  * 什么底色上都不用跟着改（上一版避开实心圆的理由不成立）。
                  *
                  * 两条不是三条：三条挤在 16px 里行距只剩 5px，两条的间距才够让人一眼
                  * 看出是「一排可以推的东西」。旋钮错开摆，不然像个等号。
                  */}
                <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    aria-hidden="true"
                >
                    <path d="M3.5 8.5H20.5M3.5 15.5H20.5" />
                    <circle cx="8.5" cy="8.5" r="2.6" fill="currentColor" stroke="none" />
                    <circle cx="15.5" cy="15.5" r="2.6" fill="currentColor" stroke="none" />
                </svg>
            </button>
            {settingsOpen ? (
                <ToolboxSettings onClose={() => setSettingsOpen(false)} />
            ) : null}
        </div>
    );
};

export default ToolboxPanel;
