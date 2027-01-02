import {useEffect, useState} from 'react';
import {normalizePanelOpacity} from './themes/panelOpacity';

/**
 * The editor's own settings.
 *
 * These are the things 2.0 keeps in its settings dialog and that belong to the
 * person using the editor rather than to the project: which language the blocks
 * speak, what shape the stage is, whether the mouse position is shown.  They
 * are remembered in this browser, because there is no account to keep them in.
 *
 * The theme is not here: it lives in theme.ts, where the CSS can key off it
 * without React.
 */

/**
 * 界面和积木的语言。
 *
 * 不写成几个固定值的联合类型：加一门语言只该是往 `src/i18n/locales/` 放一个 JSON，
 * 不该回来改类型（改了还得改所有比较它的地方）。能选哪几门由 `i18n.available()` 说了算。
 * 代码和 Scratch 的一致（`zh-cn`、`en`、`ja`…），积木和扩展的语言包按同一个代码查。
 */
export type Locale = string;

/**
 * 舞台尺寸怎么定。
 *
 * - `fixed`：就用 stageWidth × stageHeight，两个数都由用户说了算（4:3、16:9 只是
 *   两个预设，填别的数一样认）。
 * - `viewport`：跟着舞台面板的形状走 —— 面板多大、舞台就多大（按下面那个基准高度
 *   等比折算），面板一变就跟着变。
 * - `growWidth`：高度锁在 stageHeight，宽度按面板的宽高比撑开。宽银幕的做法：上下
 *   不变，左右露出更多。
 * - `growHeight`：宽度锁在 stageWidth，高度按面板撑开。竖屏那一路。
 */
export type StageSizing = 'fixed' | 'viewport' | 'growWidth' | 'growHeight';

/** 界面大小：`auto` 按编辑器的大小自己定，数字是百分比。见 ui/uiScale.ts。 */
export type InterfaceSize = 'auto' | number;

/** 作者存的一种地形排法。 */
export interface SavedTerrainLayout {
    id: string;
    name: string;
    mode: 'corner' | 'edge' | 'blob';
    width: number;
    height: number;
    cells: Array<[number, number, number]>;
}

/** 手改过 localStorage、或者云端来的旧值：只留形状对的。 */
export const normalizeTerrainLayouts = (value: unknown): SavedTerrainLayout[] => {
    if (!Array.isArray(value)) {
        return [];
    }
    const out: SavedTerrainLayout[] = [];
    for (const item of value) {
        if (!item || typeof item !== 'object') {
            continue;
        }
        const raw = item as Record<string, unknown>;
        const mode = raw.mode === 'corner' || raw.mode === 'edge' || raw.mode === 'blob' ? raw.mode : null;
        const cells = Array.isArray(raw.cells) ? raw.cells.filter((cell): cell is [number, number, number] =>
            Array.isArray(cell) && cell.length === 3 && cell.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) : [];
        if (!mode || typeof raw.id !== 'string' || typeof raw.name !== 'string' || !cells.length) {
            continue;
        }
        const width = Math.max(...cells.map(cell => cell[0])) + 1;
        const height = Math.max(...cells.map(cell => cell[1])) + 1;
        out.push({id: raw.id, name: raw.name.slice(0, 40), mode, width, height, cells});
    }
    return out.slice(0, 50);
};

export interface Settings {
    /** The language the blocks are written in. */
    locale: Locale;
    /** 4:3 is Scratch's stage; 16:9 is the wide one Gandi added. */
    stageRatio: '4:3' | '16:9';
    /** 舞台尺寸怎么定，见 StageSizing。 */
    stageSizing: StageSizing;
    /**
     * 舞台的基准尺寸，像素。
     *
     * fixed 下就是最终尺寸；动态的三种模式拿它当基准（growWidth 用它的高、
     * growHeight 用它的宽、viewport 用它的高来定缩放）。
     */
    stageWidth: number;
    stageHeight: number;
    /** A readout of where the pointer is over the stage, in stage units. */
    mousePosition: boolean;
    /**
     * 编辑器里舞台上的角色是不是个个都拖得动。
     *
     * 开着（默认）是原版的做法：哪个角色都拿得起来，拿在一张单独的画布上走，松手才落下。
     * 关掉就跟播放时一样：只有作品设成可拖动的角色能拖，角色本身跟着走；按住 Shift 照旧
     * 是编辑器的拖法。见 stage/stageInput。
     */
    stageDragInEditor: boolean;
    /**
     * 在舞台上双击角色时，编辑器切到这个角色（#826）。大作品调试时点舞台很多，
     * 会被它带走，所以可以关掉。
     */
    stageDoubleClickSelects: boolean;
    /**
     * 积木接上时的「咔」。
     *
     * 积木库自己发的两个声音之一（另一个是丢掉积木时的）。分成两个开关而不是一个
     * 「积木音效」：接积木是一秒好几次的事，删积木是偶尔一次，嫌吵的多半只嫌前者。
     */
    blockConnectSound: boolean;
    /** 积木被删掉时的那一声。 */
    blockDeleteSound: boolean;
    /** 脚本运行时的黄色发光和单块运行高亮。关掉可减少运行时的更新与绘制。 */
    blockExecutionGlow: boolean;
    /**
     * 文本参数太长时只显示前面一段加省略号（只截显示，值不变；鼠标停上去看全文）。
     * 关掉就按全文画，积木会横着变长。见 blocks/blockTruncate.ts。
     */
    blockTruncateLongText: boolean;
    /** 文本参数超过多宽开始截断，像素（工作区 100% 缩放时）。 */
    blockTruncateWidth: number;
    /** 顶栏上写出 CLI 正在做什么、刚改了什么（agent/LocalMcpStatus）。 */
    cliStatusText: boolean;
    /** CLI 改过的角色在角色栏里亮一下。 */
    cliSpriteFlash: boolean;
    /** CLI 改积木时，开着的工作区里配上「变出来」的效果（agent/blockFlash）。 */
    cliBlockMagic: boolean;
    /** 编辑器主窗口使用独立的紧凑标题栏。 */
    desktopSeparateTitleBar: boolean;
    /** 桌面客户端：是否启用 Windows 原生多窗口（把悬浮窗拖出主窗口成为独立系统窗口）。 */
    desktopNativeMultiWindow: boolean;
    /** 桌面客户端：独立子窗口拖回主窗口区域时是否自动合并；关闭后仅可通过拖动标签页合并。 */
    desktopAutoMerge: boolean;
    /** 桌面客户端：开启始终置顶的独立子窗口是否跳过自动合并。 */
    desktopNoMergeWhenPinned: boolean;
    /** 桌面客户端：是否自动检测本机 CLI 连接与 gandi up 请求；关闭后需在 CLI 分页手动连接。 */
    desktopCliAutoDetect: boolean;
    /**
     * 在工作区里复制积木时，同时把对应的 DSL 文本放进系统剪贴板。
     *
     * 复制出去的文字可以直接贴进聊天、文档或 AI 对话，再贴回工作区就变回积木。
     * 积木库自己的剪贴板照常工作，这一项只多写一份文本。
     */
    copyBlocksAsText: boolean;
    /**
     * 右键「整理积木」用哪一套排法。
     *
     * - `classic`（默认）：积木库原版，按现在的位置分列、列内由上到下摞；框当整体一起排。
     * - `smart`：升级版（blocks/arrangeApply），按调用 / 广播关系分组、按真尺寸装箱，
     *   积木全堆在同一个位置时也排得开。
     * 命令行和 AI 写入积木页走的排布（dsl/layout）不受这一项影响。
     */
    arrangeMode: 'classic' | 'smart';
    /**
     * Open a project before its costumes have finished loading, and fill them
     * in afterwards.
     *
     * Sounds are never deferred -- see load-sound.js in the VM for why -- so
     * this only trades a costume appearing late for the project opening
     * sooner.  Still off by default: the VM fetches every deferred asset at
     * once before it starts decoding them, so on the projects big enough to
     * want this the wait is not actually much shorter.
     */
    asyncAssets: boolean;
    /**
     * 积木栏放哪。
     *
     * detached（默认，默认布局配的就是它）：全局只有一个积木栏，是独立的面板。
     * embedded（经典布局配的）：每个工作区面板自己带一个，半透明盖在工作区一侧，
     * 切到造型编辑器积木栏就跟着工作区一起让开，省地方；边可以拖，宽度记在
     * toolboxWidth。
     */
    toolboxMode: ToolboxMode;
    /** 独立积木栏：屏幕上没有工作区时只留标题，把地方让给编辑器（dock/paletteRoom.ts）。 */
    toolboxGiveWay: boolean;
    /** 内置积木栏靠哪边。 */
    toolboxSide: 'left' | 'right';
    /** 内置积木栏的宽度，像素。折成分类条时不写回。布局带着它（dock/toolboxState）。 */
    toolboxWidth: number;
    /**
     * 工作区右下角的代码小地图。
     *
     * 默认不开：小作品用不上它，而它要为工作区里每一块积木画一份缩略图 —— 这份
     * 代价该由需要的人主动付。
     */
    minimap: boolean;
    /** 小地图的边长，像素。设置里能填，也能拖地图靠里的那个角。 */
    minimapSize: number;
    /** 小地图停在工作区的哪个角。 */
    minimapCorner: MinimapCorner;
    /**
     * 收起来的东西，鼠标靠近就自己展开。
     *
     * 管的是全编辑器所有「折起来之后贴着边留一条，鼠标碰到就滑出来」的地方：
     * 积木栏（独立面板和内置那条）、造型编辑器左边的图层抽屉和右边的属性栏、
     * 顶栏的「全部功能」抽屉。
     *
     * 默认开着 —— 这是一直以来的行为。关掉之后那些地方只认把手 / 按钮，鼠标
     * 路过不再有任何反应；每一处折叠态都有一颗常驻的把手，关了也进得去。
     */
    hoverExpand: boolean;
    /**
     * 舞台停靠在侧边时，随编辑区的页签自动缩小 / 收起（dock/dockedStage.ts）。
     *
     * 默认布局里舞台是浮窗，早就会随页签变形；停靠布局（经典、竖屏，或自己拖出来的）里舞台
     * 占着一格，规则相同：造型页缩小，声音页等收成一条。有人把舞台停靠就是为了一直看着，
     * 所以可以关。
     */
    dockedStageAutoFit: boolean;
    /**
     * 停靠布局（如经典布局）下，切到造型 / 声音等页签时把包含舞台与角色的整条侧栏一起收起，
     * 让画布和编辑器占满横向空间（#556）。只在 dockedStageAutoFit 开启时生效。
     */
    dockedStageCollapseSide: boolean;
    /**
     * 锁定布局时，悬浮窗仍保留完整标题栏和右上角关闭等按钮（而不是收成顶部居中的小横杠）。
     * 默认关，保持极简外观。
     */
    lockedFloatTitlebar: boolean;
    /** 界面大小（字、图标、间距），见 InterfaceSize。 */
    interfaceSize: InterfaceSize;
    /** 界面面板底色的不透明度（35..100%）；null 跟随当前主题。 */
    panelOpacity: number | null;
    /**
     * 瓦片地图：作者自己存的地形排法（一片瓦片的相对位置 → 掩码），跟着账号走，换作品、换一套同样
     * 排法的图都能套用。形状同 scratch-vm 的 terrain.js 的 TEMPLATES。
     */
    tilemapTerrainLayouts: SavedTerrainLayout[];
    /**
     * 竖排的分类条放不下时，允许自动把图标排成两列。
     *
     * 默认关：分类（装了很多扩展时）多到装不下，最紧只到「只留图标」的一列，再放不下就滚动。
     * 打开后最紧一档是两列图标，所有分类都在眼前、不用滚。有人不喜欢条自己变宽变样，所以做成开关。
     */
    stripTwoColumns: boolean;
    /**
     * 积木栏里的标题可以点开 / 收起（blocks/foldGroups）。
     *
     * 默认开（一直以来的行为）。关掉时积木栏和原版 Scratch 一样：标题只是标签、所有积木
     * 都铺出来；折叠的记忆（`gandi3.toolboxFolds`）留着不动，再打开时原样回来。
     */
    toolboxFoldSections: boolean;
    /**
     * 分类多到装不下时，分类条自己收紧（blocks/stripFit）。
     *
     * 默认开。关掉时分类条永远是原样，竖条放不下就在条里滚 —— 原版 Scratch 的样子；
     * `stripTwoColumns` 只在这一项开着时才有意义。
     */
    toolboxStripFit: boolean;
    /** 矢量造型方向键的移动步长；Shift 为十倍，像素编辑仍按整像素移动。 */
    paintNudgeStep: number;
    /** Scale path strokes with geometry, consistently inside and outside groups. */
    paintScaleStrokes: boolean;
    /**
     * 精简动效。
     *
     * 给跑不动的机器留的那一档：扩展库那近百张卡片的入场动画、悬停时的抬起和
     * 光斑、封面图的放大，开了这一项就全不做，封面图和文字照旧。
     */
    reducedEffects: boolean;
    /**
     * 新建的作品默认打开「原版增强」。
     *
     * 原版增强本身是作品设置（跟着作品走，见 vm/projectSettings.ts），这一项只管新建
     * 作品时的初值：常用补全积木的人不用每次新建都去作品设置里开一次。打开已有的作品
     * 仍然按作品自己存的来。
     */
    enhancedBlocksByDefault: boolean;
    /**
     * 新建作品时预装的扩展（扩展库里的 id）。
     *
     * 只影响「新建」：engine.newProject 和首次打开的空作品；打开已有作品、协作进房间都不碰。
     * 某个扩展装不上（离线、被下架）只提示，不挡新建。
     */
    newProjectExtensions: string[];
    /**
     * 文件图标是彩色的还是单色的（画成文字的暗色）。
     *
     * 只影响这台电脑上的显示，不进作品，也不影响协作里的别人。
     */
    fileIcons: FileIconStyle;
    /** 代码文件编辑器：右侧的缩略小地图。默认关，小文件用不上。 */
    fileMinimap: boolean;
    /** 代码文件编辑器：长行自动换行。 */
    fileWordWrap: boolean;
    /** 代码文件编辑器的字号，像素，FILE_FONT_MIN–FILE_FONT_MAX。 */
    fileFontSize: number;
    /** 新缩进的宽度。文件自己有缩进时按文件的来，这一项只管空文件和猜不出来的文件。 */
    fileTabSize: number;
    /** 代码字体的连字（`=>` `!==` 画成一个符号）。字体本身要支持。 */
    fileLigatures: boolean;
    /**
     * 角色栏用哪一套界面：`new` 是按资源管理器重写的那套（panels/sprites2），`classic` 是原来的。
     *
     * 临时开关，给新旧对比用；入口在角色栏「舞台」那一行的「⋮」菜单底部，设置对话框里没有。
     */
    spritesPanelStyle: SpritesPanelStyle;
    /** 角色栏（新界面）每一行多高、图标多大：紧凑 / 舒适 / 宽松。尺寸本身在 sprites2.css 里按档位给。 */
    spritesDensity: SpritesDensity;
    /** 角色栏的导航线：`line` 每层一条竖线；`branch` 竖线再分出横线连到每个子项，到最后一项为止。 */
    spritesGuides: SpritesGuides;
    /** 角色栏里展开的容器行（角色、文件夹）滚动时吸在列表顶上。默认开。 */
    spritesStickyRows: boolean;
    /** 角色栏容器行（文件夹、跨场景组）展开方式：`single` 单击展开，`double` 双击展开（反馈 #685）。 */
    spritesFolderClick: 'single' | 'double';
    /** 角色栏里造型和声音的名字后面也带后缀（`.svg` `.wav`），和代码文件一致。只是显示，名字本身不变。默认关。 */
    spritesAssetExt: boolean;
    /** 角色栏的缩进：`even` 箭头、图标、每层缩进等宽，子项箭头对齐父项图标；`narrow` 缩进更窄、箭头位更小，放得下更深的树。 */
    spritesIndent: SpritesIndent;
    /** 角色栏每层缩进再乘的倍数，0.1 到 2；不是 1 时等宽缩进的箭头就不再对齐父项图标。 */
    spritesIndentScale: number;
    /**
     * 在角色栏里单击代码文件：`preview` 是工作区窗口原地变成这个文件（预览，再点别的会换掉），
     * `tab` 是在工作区那一组里新开一个标签，积木和代码各占一个标签，互不替换。
     */
    fileClickOpens: FileClickOpens;
    /**
     * 实验性功能：代码模式。工作区窗口右上角多一个「积木 | 代码」的切换，把这一页积木看成文本（codemode/）。
     *
     * 默认关。关着时界面上没有任何入口，已经切到代码的窗口回到积木。
     */
    experimentalCodeMode: boolean;
}

export type FileIconStyle = 'color' | 'mono';

export type SpritesPanelStyle = 'new' | 'classic';

export type FileClickOpens = 'preview' | 'tab';

export type SpritesDensity = 'compact' | 'cozy' | 'roomy';

export const SPRITES_DENSITIES: readonly SpritesDensity[] = ['compact', 'cozy', 'roomy'];

/** 存过的值不认识（旧版本、手改坏了）就回到默认的「舒适」。 */
export const normalizeSpritesDensity = (value: unknown): SpritesDensity =>
    (SPRITES_DENSITIES.includes(value as SpritesDensity) ? value as SpritesDensity : 'cozy');

export type SpritesGuides = 'line' | 'branch' | 'none';

export type SpritesIndent = 'even' | 'narrow';

export const SPRITES_INDENT_SCALE_MIN = 0.1;
export const SPRITES_INDENT_SCALE_MAX = 2;

export const normalizeSpritesIndentScale = (value: unknown): number =>
    (typeof value === 'number' && Number.isFinite(value) ?
        Math.round(Math.max(SPRITES_INDENT_SCALE_MIN, Math.min(SPRITES_INDENT_SCALE_MAX, value)) * 10) / 10 : 1);

/** 代码文件编辑器的字号范围，像素。 */
export const FILE_FONT_MIN = 10;
export const FILE_FONT_MAX = 28;
export const FILE_FONT_DEFAULT = 13;

export const normalizeFileFontSize = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value)
        ? Math.max(FILE_FONT_MIN, Math.min(FILE_FONT_MAX, Math.round(value))) : FILE_FONT_DEFAULT;

export const normalizeFileTabSize = (value: unknown): number =>
    value === 2 || value === 3 || value === 4 || value === 8 ? value : 2;

/**
 * 小地图能停的四个角。
 *
 * 默认右下 —— 那里本来就是 Blockly 缩放按钮的地界，两样东西并排，工作区中间不被占。
 * 换角是因为有人的脚本就堆在右下，或者浮动的舞台面板正好压在那儿。
 */
export type MinimapCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type ToolboxMode = 'detached' | 'embedded';
/** 积木栏宽度按 100% 界面的像素保存，显示和拖动时换算界面比例。 */
export const TOOLBOX_STRIP_WIDTH = 68;
export const TOOLBOX_WIDTH_MIN = 220;
export const TOOLBOX_WIDTH_MAX = 640;
export const TOOLBOX_WIDTH_DEFAULT = 321;

/** 小地图的边长范围，像素。和 blocks/minimap 那边的手柄共用这三个数。 */
export const MINIMAP_SIZE_MIN = 120;
export const MINIMAP_SIZE_MAX = 420;
export const MINIMAP_SIZE_DEFAULT = 176;

/** 积木长文本截断宽度的范围，像素。默认值和积木库的 Blockly.Field.MAX_DISPLAY_WIDTH 一致。 */
export const BLOCK_TRUNCATE_WIDTH_MIN = 80;
export const BLOCK_TRUNCATE_WIDTH_MAX = 2000;
export const BLOCK_TRUNCATE_WIDTH_DEFAULT = 240;

export const INTERFACE_SIZE_MIN = 50;
export const INTERFACE_SIZE_MAX = 150;
export const normalizeInterfaceSize = (value: unknown): InterfaceSize =>
    typeof value === 'number' && Number.isFinite(value) ?
        Math.min(INTERFACE_SIZE_MAX, Math.max(INTERFACE_SIZE_MIN, Math.round(value))) : 'auto';

export const normalizePaintNudgeStep = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0.01 && value <= 1000 ? value : 1;

const KEY = 'gandi3.settings';

const DEFAULTS: Settings = {
    // 第一次打开时按浏览器说的语言挑，见 read()。
    locale: 'zh-cn',
    // 和新作品一样是 16:9（vm/engine.ts 的 NEW_PROJECT_STAGE）；打开的作品自带尺寸时以作品为准
    stageRatio: '16:9',
    stageSizing: 'fixed',
    stageWidth: 640,
    stageHeight: 360,
    mousePosition: false,
    stageDragInEditor: true,
    stageDoubleClickSelects: true,
    blockConnectSound: true,
    blockDeleteSound: true,
    blockExecutionGlow: true,
    cliStatusText: true,
    cliSpriteFlash: true,
    cliBlockMagic: true,
    copyBlocksAsText: true,
    arrangeMode: 'smart',
    asyncAssets: false,
    toolboxMode: 'detached',
    toolboxGiveWay: true,
    toolboxSide: 'left',
    toolboxWidth: TOOLBOX_WIDTH_DEFAULT,
    minimap: false,
    minimapSize: MINIMAP_SIZE_DEFAULT,
    blockTruncateLongText: true,
    blockTruncateWidth: BLOCK_TRUNCATE_WIDTH_DEFAULT,
    minimapCorner: 'bottom-right',
    paintNudgeStep: 1,
    paintScaleStrokes: false,
    hoverExpand: true,
    dockedStageAutoFit: true,
    dockedStageCollapseSide: true,
    lockedFloatTitlebar: false,
    interfaceSize: 'auto',
    panelOpacity: null,
    tilemapTerrainLayouts: [],
    stripTwoColumns: false,
    toolboxFoldSections: true,
    toolboxStripFit: true,
    reducedEffects: false,
    enhancedBlocksByDefault: false,
    newProjectExtensions: [],
    fileIcons: 'color',
    fileMinimap: false,
    fileWordWrap: false,
    fileFontSize: FILE_FONT_DEFAULT,
    fileTabSize: 2,
    fileLigatures: false,
    spritesPanelStyle: 'new',
    spritesDensity: 'cozy',
    spritesGuides: 'line',
    spritesStickyRows: true,
    spritesFolderClick: 'single',
    spritesAssetExt: false,
    spritesIndent: 'even',
    spritesIndentScale: 1,
    fileClickOpens: 'preview',
    experimentalCodeMode: false,
    desktopSeparateTitleBar: false,
    desktopNativeMultiWindow: true,
    desktopAutoMerge: true,
    desktopNoMergeWhenPinned: true,
    desktopCliAutoDetect: true
};

/**
 * Bumped when a saved setting has to be thrown away rather than honoured.
 *
 * Asynchronous asset loading was briefly on by default, and a browser that saw
 * that default kept it: changing the default does nothing for anyone who
 * already has the old value written down.  Nobody chose it, and while it was
 * on every sound in an opened project read as 0.00 seconds, so it is dropped
 * rather than migrated.
 */
const VERSION = 2;

const read = (): Settings => {
    try {
        const saved = window.localStorage.getItem(KEY);
        if (saved) {
            const parsed = JSON.parse(saved) as Partial<Settings> & {version?: number};
            if ((parsed.version ?? 1) < VERSION) {
                delete parsed.asyncAssets;
            }
            delete parsed.version;
            // 界面缩放这个功能撤了（CSS zoom 把坐标搅得到处对不上），存过的值不再有人读。
            delete (parsed as Partial<Settings> & {uiScale?: unknown}).uiScale;
            // 底部状态栏换成了顶栏上那个读数，它不占地方也就不需要开关了。
            delete (parsed as Partial<Settings> & {statusBar?: unknown}).statusBar;
            // 文件图标早先有色块 / 圆点 / 文档形三种样式，现在只有彩色和单色；旧值一律当彩色。
            if (parsed.fileIcons !== 'mono') {
                parsed.fileIcons = 'color';
            }
            return {...DEFAULTS, ...parsed, paintNudgeStep: normalizePaintNudgeStep(parsed.paintNudgeStep),
                paintScaleStrokes: parsed.paintScaleStrokes === true,
                blockExecutionGlow: parsed.blockExecutionGlow !== false,
                toolboxGiveWay: parsed.toolboxGiveWay !== false,
                dockedStageCollapseSide: parsed.dockedStageCollapseSide !== false,
                lockedFloatTitlebar: parsed.lockedFloatTitlebar === true,
                // 手改过 localStorage 的垃圾值不能让新建作品抛错：只留非空字符串，去重
                newProjectExtensions: Array.isArray(parsed.newProjectExtensions) ?
                    [...new Set(parsed.newProjectExtensions.filter(
                        (id): id is string => typeof id === 'string' && id !== ''))] : [],
                spritesPanelStyle: parsed.spritesPanelStyle === 'classic' ? 'classic' : 'new',
                spritesDensity: normalizeSpritesDensity(parsed.spritesDensity),
                spritesGuides: parsed.spritesGuides === 'branch' || parsed.spritesGuides === 'none' ? parsed.spritesGuides : 'line',
                spritesStickyRows: parsed.spritesStickyRows !== false,
                spritesFolderClick: parsed.spritesFolderClick === 'double' ? 'double' : 'single',
                spritesAssetExt: parsed.spritesAssetExt === true,
                spritesIndent: parsed.spritesIndent === 'narrow' ? 'narrow' : 'even',
                spritesIndentScale: normalizeSpritesIndentScale(parsed.spritesIndentScale),
                fileClickOpens: parsed.fileClickOpens === 'tab' ? 'tab' : 'preview',
                experimentalCodeMode: parsed.experimentalCodeMode === true,
                desktopSeparateTitleBar: parsed.desktopSeparateTitleBar === true,
                desktopNativeMultiWindow: parsed.desktopNativeMultiWindow !== false,
                desktopAutoMerge: parsed.desktopAutoMerge !== false,
                desktopNoMergeWhenPinned: parsed.desktopNoMergeWhenPinned !== false,
                desktopCliAutoDetect: parsed.desktopCliAutoDetect !== false,
                fileFontSize: normalizeFileFontSize(parsed.fileFontSize ?? FILE_FONT_DEFAULT),
                fileTabSize: normalizeFileTabSize(parsed.fileTabSize ?? 2),
                interfaceSize: normalizeInterfaceSize(parsed.interfaceSize),
                panelOpacity: normalizePanelOpacity(parsed.panelOpacity),
                tilemapTerrainLayouts: normalizeTerrainLayouts(parsed.tilemapTerrainLayouts)};
        }
    } catch {
        // Unreadable settings are settings that have not been chosen yet.
    }
    return {...DEFAULTS};
};

let current: Settings = read();
const listeners = new Set<(settings: Settings) => void>();

/**
 * 这一项用户自己选过吗（还是在用出厂值）。
 *
 * 语言要用它：第一次打开时该按浏览器说的语言挑，而不是一律上中文；但用户选过之后
 * 就得听用户的，哪怕他选的正好等于出厂值。分不出这两种情况，改浏览器语言就会把
 * 用户挑过的语言顶掉。
 */
export const wasChosen = (key: keyof Settings): boolean => {
    try {
        const saved = window.localStorage.getItem(KEY);
        return Boolean(saved) && key in (JSON.parse(saved as string) as object);
    } catch {
        return false;
    }
};

export const getSettings = (): Settings => current;

/** 订阅设置变化，给不是 React 的那些用（useSettings 走的是同一份名单）。 */
export const onSettingsChanged = (fn: (settings: Settings) => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

export const setSetting = <K extends keyof Settings>(key: K, value: Settings[K]): void => {
    if (key === 'panelOpacity') {
        value = normalizePanelOpacity(value) as Settings[K];
    }
    if (current[key] === value) {
        return;
    }
    current = {...current, [key]: value};
    try {
        window.localStorage.setItem(KEY, JSON.stringify({...current, version: VERSION}));
    } catch {
        // Not being able to remember a choice is not a reason to refuse it.
    }
    for (const listener of listeners) {
        listener(current);
    }
};

export const useSettings = (): Settings => {
    const [settings, setLocal] = useState(current);
    useEffect(() => {
        listeners.add(setLocal);
        setLocal(current);
        return () => {
            listeners.delete(setLocal);
        };
    }, []);
    return settings;
};

/** The stage in project units, which the wide setting changes. */
export const stageSizeFor = (ratio: Settings['stageRatio']): {width: number; height: number} =>
    (ratio === '16:9' ? {width: 640, height: 360} : {width: 480, height: 360});

/**
 * Which ratio a stage of this size is, or null for one that is neither.
 *
 * A project says how big its stage is, not which of these two buttons it
 * would have pressed, and it is free to say something else entirely -- a
 * project made in an editor with a free-form stage size, or one hand-edited.
 * Rounding such a stage to the nearer button would quietly resize the project,
 * so an unfamiliar size leaves the buttons alone.
 */
export const ratioFor = (
    width: number, height: number
): Settings['stageRatio'] | null => {
    for (const ratio of ['4:3', '16:9'] as const) {
        const size = stageSizeFor(ratio);
        if (size.width === width && size.height === height) {
            return ratio;
        }
    }
    return null;
};

/** 舞台尺寸的上下限，像素。太小画不下东西，太大是白烧显存。 */
export const STAGE_MIN = 16;
export const STAGE_MAX = 4096;

const clamp = (n: number): number =>
    Math.max(STAGE_MIN, Math.min(STAGE_MAX, Math.round(n)));

/**
 * 按当前设置和面板的形状，算出舞台该多大。
 *
 * `box` 是舞台面板给出来的可用空间（CSS 像素）。动态模式没有它就算不了 —— 那时
 * 退回基准尺寸，宁可先画对一帧，也不要因为面板还没量出来就画成 0。
 *
 * 三种动态模式的取舍：
 *
 * - viewport 完全跟着面板走，等于「所见即舞台」。舞台单位的密度保持不变（按基准
 *   高度折算），所以同样大的角色在任何面板尺寸下看着一样大，只是能看到的范围变了。
 * - growWidth / growHeight 各锁一边。作品是照某个高度（或宽度）画的，锁住那一边，
 *   另一边随窗口露出更多 —— 横屏游戏改宽、竖屏应用改高，都不必重画素材。
 *
 * 三种都只改「舞台有多少格」，不改一格有多大。真按面板像素当舞台尺寸的话，同一个
 * 作品在大屏上角色会变小、坐标也全乱套。
 */
export const stageSizeFrom = (
    settings: Settings, box?: {width: number; height: number} | null
): {width: number; height: number} => {
    const base = {width: settings.stageWidth, height: settings.stageHeight};
    if (settings.stageSizing === 'fixed' || !box ||
        box.width < 1 || box.height < 1) {
        return {width: clamp(base.width), height: clamp(base.height)};
    }
    const aspect = box.width / box.height;
    if (settings.stageSizing === 'growWidth') {
        // 高度不动，宽度按面板的比例铺开。
        return {width: clamp(base.height * aspect), height: clamp(base.height)};
    }
    if (settings.stageSizing === 'growHeight') {
        // 宽度不动，高度按面板的比例铺开。
        return {width: clamp(base.width), height: clamp(base.width / aspect)};
    }
    /*
     * viewport：两边都跟着面板。
     *
     * 用基准高度定「一个舞台单位等于几个 CSS 像素」，再按这个密度换算面板的宽高。
     * 拿高度而不是宽度当基准，是因为改比例时人更在意「上下能看到多少」—— 宽屏变化
     * 通常是往两边扩。
     */
    const perPixel = base.height / box.height;
    return {
        width: clamp(box.width * perPixel),
        height: clamp(base.height)
    };
};
