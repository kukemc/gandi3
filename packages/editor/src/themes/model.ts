/**
 * 一套主题长什么样。
 *
 * 主题是一份 JSON：几个核心色、一张可选的逐项覆盖表、积木类别色、形状 / 阴影 /
 * 毛玻璃 / 动效四个倍数、字体、背景图、一段自定义 CSS。引擎（apply.ts）把它算成
 * 一整张 `--g-*` 变量表写到根元素上，theme.css 里的一千七百处 var() 就都跟着变。
 *
 * 分「核心色」和「覆盖」两层的原因：大多数人只想换一个强调色、把底色调暖一点，
 * 剩下二十几个表面 / 线条 / 悬停色由公式从核心色推出来（derive），改一处全跟着走；
 * 真要逐项抠的人再去高级页把某一项钉死（overrides）。
 */

import {normalizeCat, type ThemeCat} from './cats';
import {isBlockPalette, paintBlock, paletteFields, type BlockPalette} from './blockPalette';
import {adjustL, isColour, mix, nearColour, parseColour, toHex, withAlpha} from './colour';
import {normalizePanelOpacity} from './panelOpacity';
import {ICON_SLOTS, type IconSlot} from '@/files/icons/glyphs';
import {tm} from '@/i18n';

export type ThemeBase = 'dark' | 'light';

/** 八个核心色，配色页上的那几行。 */
export const CORE_KEYS = ['bg', 'panel', 'text', 'textDim', 'line', 'accent', 'danger', 'onAccent'] as const;
export type CoreKey = typeof CORE_KEYS[number];

/** 全部语义色令牌：theme.css 里 `--g-` 后面那一截。 */
export const COLOUR_TOKENS = [
    'bg', 'page', 'panel', 'panel-head', 'line', 'line-strong', 'hover', 'input', 'btn',
    'text', 'text-dim', 'accent', 'danger', 'on-accent', 'on-danger', 'warn', 'thumb',
    'track-1', 'track-2', 'track-3', 'track-4', 'track-5', 'track-6', 'track-7', 'track-8',
    'blocks-workspace', 'blocks-grid', 'blocks-flyout', 'blocks-toolbox', 'blocks-toolbox-text',
    'blocks-toolbox-selected', 'blocks-scrollbar', 'blocks-field-text', 'blocks-field',
    'blocks-insertion', 'blocks-report-bg', 'blocks-report-border',
    'monitor-bg', 'monitor-head', 'monitor-line', 'monitor-text'
] as const;
export type ColourToken = typeof COLOUR_TOKENS[number];

/** 铺了背景图之后要透出去的几块大表面。 */
export const SURFACE_TOKENS: ColourToken[] = [
    'bg', 'page', 'panel', 'panel-head', 'blocks-workspace', 'blocks-toolbox', 'blocks-flyout'
];

/** 积木类别，键名跟 gandi-blocks 的 Blockly.Colours 一致；extension 是扩展的默认色。 */
export const CATEGORIES = [
    'motion', 'looks', 'sounds', 'control', 'event', 'sensing', 'interpolation', 'pen',
    'operators', 'data', 'data_lists', 'more', 'extension'
] as const;
export type CategoryKey = typeof CATEGORIES[number];

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
    motion: tm('运动'),
    looks: tm('外观'),
    sounds: tm('声音'),
    control: tm('控制'),
    event: tm('事件'),
    sensing: tm('侦测'),
    interpolation: tm('插值'),
    pen: tm('画笔'),
    operators: tm('运算'),
    data: tm('变量'),
    data_lists: tm('列表'),
    more: tm('自制积木'),
    extension: tm('扩展默认')
};

/** 积木配色的三个选项：工作室的「积木」页和顶栏主题菜单共用。 */
export const BLOCK_PALETTE_OPTIONS: Array<{value: BlockPalette; label: string; title: string}> = [
    {value: 'default', label: tm('标准'), title: tm('按类别色原样显示')},
    {value: 'contrast', label: tm('高对比度'), title: tm('浅色积木、黑色文字，所有分类和扩展积木统一换色')},
    {value: 'dark', label: tm('深色'), title: tm('深色积木、彩色描边和文字，所有分类和扩展积木统一换色')}
];

export interface Triple {
    primary: string;
    secondary: string;
    tertiary: string;
}

/** Scratch 自己的类别色，一个不改。 */
export const SCRATCH_CATEGORIES: Record<CategoryKey, Triple> = {
    motion: {primary: '#4c97ff', secondary: '#4280d7', tertiary: '#3373cc'},
    looks: {primary: '#9966ff', secondary: '#855cd6', tertiary: '#774dcb'},
    sounds: {primary: '#cf63cf', secondary: '#c94fc9', tertiary: '#bd42bd'},
    control: {primary: '#ffab19', secondary: '#ec9c13', tertiary: '#cf8b17'},
    event: {primary: '#ffbf00', secondary: '#e6ac00', tertiary: '#cc9900'},
    sensing: {primary: '#5cb1d6', secondary: '#47a8d1', tertiary: '#2e8eb8'},
    interpolation: {primary: '#12b0c9', secondary: '#0f9db4', tertiary: '#0d8a9e'},
    pen: {primary: '#0fbd8c', secondary: '#0da57a', tertiary: '#0b8e69'},
    operators: {primary: '#59c059', secondary: '#46b946', tertiary: '#389438'},
    data: {primary: '#ff8c1a', secondary: '#ff8000', tertiary: '#db6e00'},
    data_lists: {primary: '#ff661a', secondary: '#ff5500', tertiary: '#e64d00'},
    more: {primary: '#ff6680', secondary: '#ff4d6a', tertiary: '#ff3355'},
    extension: {primary: '#0fbd8c', secondary: '#0da57a', tertiary: '#0b8e69'}
};

/** 从本色推出次色和深色：Scratch 的三档大致是各暗 6% 和 12%。 */
export const tripleFrom = (primary: string): Triple => ({
    primary,
    secondary: toHex(parseColour(adjustL(primary, -6)) ?? {r: 0, g: 0, b: 0, a: 1}),
    tertiary: toHex(parseColour(adjustL(primary, -12)) ?? {r: 0, g: 0, b: 0, a: 1})
});

export type BackgroundTarget = 'app' | 'workspace';
export type BackgroundFit = 'cover' | 'contain' | 'tile';

export interface ThemeBackground {
    /**
     * `asset:<id>` 是本机 IndexedDB 里的一张图（themes/assets.ts）；`url:<地址>` 是
     * 网上的一张图；null 是没有图但保留其它设置。
     */
    image: string | null;
    target: BackgroundTarget;
    fit: BackgroundFit;
    /** 图本身的不透明度 0..1。 */
    opacity: number;
    /** 图的模糊，像素。 */
    blur: number;
    /** 压暗 0..0.9。 */
    dim: number;
    /** 表面透出多少：1 完全不透（等于没铺图），0.5 一半。 */
    surfaceAlpha: number;
    /**
     * 只在 target 为 'workspace' 时有意义：图平铺，并跟着工作区的平移和缩放一起动。
     * 老主题没有这一项，就是不跟随。
     */
    follow?: boolean;
}

export type Motion = 'full' | 'fast' | 'off';

export interface ThemeShape {
    /** 圆角倍数 0..2。 */
    radius: number;
    /** 阴影浓度倍数 0..2。 */
    shadow: number;
    /** 毛玻璃模糊倍数 0..2。 */
    blur: number;
    /** 浮窗底色的不透明度 0.35..1；低于 1 浮窗就成了玻璃，后面按 blur 那一档模糊。 */
    floatAlpha: number;
    /** 积木栏分类图标多大，像素 14..40。 */
    catIcon: number;
    /** 积木栏分类那行字多大，像素 0 或 9..20；0 是不要字，只留图标。 */
    catLabel: number;
    motion: Motion;
}

export interface ThemeFonts {
    ui: string;
    mono: string;
    blocks: string;
    /** 一个样式表地址（Google Fonts 那种），装上后上面三个才能用到里面的字。 */
    url: string | null;
}

/**
 * 积木长什么样。长度按格（gridUnit 是一格多少像素，Scratch 是 4），帽子按像素，
 * reporterRoundness 是 0..1。对应 gandi-blocks 的 `Blockly.BlockSvg.applyShape`。
 */
export interface BlockShape {
    /** 一格多少像素：整体大小。 */
    gridUnit: number;
    /** 拼接凸起的宽，格。 */
    notchWidth: number;
    /** 拼接凸起的高，格；0 就没有凸起。 */
    notchHeight: number;
    /** 积木四角的圆角，格。 */
    cornerRadius: number;
    /** 事件积木顶上那顶帽子的高度，像素；0 是平的。 */
    hatHeight: number;
    /** 输入槽（白色的数字 / 文本槽和空槽）两端的圆度：1 半圆，0 直角。 */
    argumentRoundness: number;
    /** 圆形积木两端的圆度：1 半圆，0 直角。 */
    reporterRoundness: number;
    /** 积木上文字的大小，pt；Scratch 是 12。 */
    fontSize: number;
}

export const DEFAULT_BLOCK_SHAPE: BlockShape = {
    gridUnit: 4,
    notchWidth: 8,
    notchHeight: 2,
    cornerRadius: 1,
    hatHeight: 16,
    argumentRoundness: 1,
    reporterRoundness: 1,
    fontSize: 12
};

/** 每个数的范围，规整和滑杆都用它。 */
export const BLOCK_SHAPE_RANGE: Record<keyof BlockShape, [number, number]> = {
    gridUnit: [2, 8],
    notchWidth: [3, 16],
    notchHeight: [0, 4],
    cornerRadius: [0, 6],
    hatHeight: [0, 40],
    argumentRoundness: [0, 1],
    reporterRoundness: [0, 1],
    fontSize: [6, 24]
};

const normalizeShape = (raw: unknown): BlockShape | undefined => {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const r = raw as Record<string, unknown>;
    const out = {...DEFAULT_BLOCK_SHAPE};
    for (const key of Object.keys(DEFAULT_BLOCK_SHAPE) as Array<keyof BlockShape>) {
        const [lo, hi] = BLOCK_SHAPE_RANGE[key];
        const v = typeof r[key] === 'number' ? r[key] as number : parseFloat(String(r[key]));
        if (Number.isFinite(v)) {
            out[key] = Math.min(hi, Math.max(lo, v));
        }
    }
    return out;
};

export const resolveBlockShape = (doc: ThemeDoc): BlockShape => ({...DEFAULT_BLOCK_SHAPE, ...(doc.blockShape ?? {})});

export interface ThemeDoc {
    version: 1;
    id: string;
    name: string;
    base: ThemeBase;
    builtin?: boolean;
    author?: string;
    description?: string;
    colours: Record<CoreKey, string>;
    overrides: Partial<Record<ColourToken, string>>;
    categories: Partial<Record<CategoryKey, Triple>>;
    /**
     * 积木配色：高对比度 / 深色。没有这一项就是标准（类别色原样上）。
     *
     * 它是叠在类别色上面的一层：类别色（含自定义的）和扩展自己声明的颜色都是起点，
     * 按 themes/blockPalette.ts 的规则推出积木上实际画的颜色。
     */
    blockPalette?: BlockPalette;
    shape: ThemeShape;
    fonts: ThemeFonts;
    /** 积木的形状：凸起、圆角、帽子、输入槽、大小。没有就是 Scratch 原样。 */
    blockShape?: BlockShape;
    /** 猫猫帽子积木。没有这一项就是不开，见 themes/cats。 */
    cat?: ThemeCat | null;
    /**
     * 改积木上的字。
     *
     * 键是积木库的消息名（`MOTION_MOVESTEPS` 这种），值是要显示的话。里面的
     * `%1` `%2` 是参数的位置，**个数和顺序都不能动** —— 少一个那个输入框就没了。
     * 没列到的积木照常用当前语言的原文。
     */
    blockText?: Record<string, string>;
    /**
     * 换积木栏的分类图标。
     *
     * 键是分类 id（`motion`、`looks`…），值是图片（data URL）。没列到的用内置那套。
     */
    categoryIcons?: Record<string, string>;
    /** 文件树里的图标：用哪套预设、哪几个单独换过。没有这一项就是默认的线描。 */
    fileIcons?: ThemeFileIcons;
    background: ThemeBackground | null;
    /** 音效：事件 → 一段音频。没有这一项或某个事件缺席就是不响。 */
    sounds?: ThemeSounds;
    /** 自定义 CSS，原样注到页面里。 */
    css: string;
    updatedAt?: number;
}

/**
 * 主题能配音效的那几个时刻。中文名和提示在 themes/sounds.ts，面板和播放器共用。
 * 全部默认没有声音：主题里没给这一项，那一刻就安静。
 */
export const SOUND_EVENTS = [
    'connect', 'delete', 'pickup', 'drop', 'greenFlag', 'stop', 'save', 'error', 'undo', 'redo', 'switchTarget'
] as const;
export type SoundEvent = typeof SOUND_EVENTS[number];

export interface ThemeSound {
    /** `asset:<id>` 是本机 IndexedDB 里的一段音频（themes/assets.ts）；导出的文件里是 data URL；空串表示沿用默认音效（用于静音或调节默认音量，#740）。 */
    src: string;
    /** 上传时的文件名，只给面板显示。 */
    name?: string;
    /** 0..1，缺省 1。 */
    volume?: number;
    /** 静音：为 true 时不播放该事件音效（对积木接上/删除也会压掉内置默认音效，#740）。 */
    muted?: boolean;
}

export type ThemeSounds = Partial<Record<SoundEvent, ThemeSound>>;

/** 三套文件图标预设：线描、实心（files/icons/glyphs.ts 生成）、Material（files/icons/sprite.ts）。 */
export const FILE_ICON_PRESETS = ['line', 'solid', 'material'] as const;
export type FileIconPreset = typeof FILE_ICON_PRESETS[number];
export const DEFAULT_FILE_ICON_PRESET: FileIconPreset = 'line';

/** 一个图标的图最大多少字符（data URL）。每行都要解码一次，主题又整份存在 localStorage 里。 */
export const MAX_FILE_ICON_LENGTH = 64 * 1024;

export interface ThemeFileIcons {
    preset: FileIconPreset;
    /**
     * 单独换过的图标：键是图标位（glyphs.ts 的 ICON_SLOTS），值是另一套预设的名字，或者一张图（data URL）。
     *
     * 图直接存在主题里，和 categoryIcons 一样，所以导出的主题文件自己就带着它们。
     */
    slots?: Partial<Record<IconSlot, string>>;
}

/** 单个图标能换成的东西。主题文件是别人给的：图只认这几种格式，用的时候也只进 `<img>`，SVG 里的脚本跑不起来。 */
export const isFileIconChoice = (v: unknown): v is string =>
    typeof v === 'string' && (
        (FILE_ICON_PRESETS as readonly string[]).includes(v) ||
        (v.length <= MAX_FILE_ICON_LENGTH && /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/.test(v))
    );

export const resolveFileIcons = (doc: ThemeDoc): {preset: FileIconPreset; slots: Partial<Record<IconSlot, string>>} => ({
    preset: doc.fileIcons?.preset ?? DEFAULT_FILE_ICON_PRESET,
    slots: doc.fileIcons?.slots ?? {}
});

export const THEME_VERSION = 1;

export const DEFAULT_FONTS: ThemeFonts = {
    ui: "'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
    mono: "ui-monospace, 'SFMono-Regular', Consolas, 'Courier New', monospace",
    blocks: "'Helvetica Neue', Helvetica, sans-serif",
    url: null
};

export const DEFAULT_SHAPE: ThemeShape = {
    radius: 1, shadow: 1, blur: 1, floatAlpha: 1, catIcon: 20, catLabel: 12, motion: 'full'
};

export const DEFAULT_BACKGROUND: ThemeBackground = {
    image: null,
    target: 'app',
    fit: 'cover',
    opacity: 1,
    blur: 0,
    dim: 0.25,
    surfaceAlpha: 0.8
};

const MOTION_FACTOR: Record<Motion, number> = {
    full: 1,
    fast: 0.55,
    /* 不是 0：有几处等 transitionend 收尾，时长为零那个事件就不来了。 */
    off: 0.02
};

/* --- 从核心色推出其余的 ----------------------------------------------- */

/**
 * 深色底上表面越靠前越亮，浅色底上反过来；线条、悬停、输入框都是面板色往那个
 * 方向挪几个百分点。数字是照 2.0 的深浅两套量出来的（见 theme.css 顶上那张表），
 * 所以套回内置主题时基本落在原值上。
 */
export const derive = (base: ThemeBase, c: Record<CoreKey, string>): Record<ColourToken, string> => {
    const dark = base === 'dark';
    const dir = dark ? 1 : -1;
    const page = mix(c.bg, c.panel, dark ? 0.3 : 0.35);
    const panelHead = adjustL(c.panel, dir * (dark ? 6 : 3));
    const input = adjustL(c.panel, dir * (dark ? 10 : 5));
    const hover = adjustL(c.panel, dir * (dark ? 12 : 8));
    const lineStrong = adjustL(c.line, dir * 10);
    return {
        bg: c.bg,
        page,
        panel: c.panel,
        'panel-head': panelHead,
        line: c.line,
        'line-strong': lineStrong,
        hover,
        input,
        btn: panelHead,
        text: c.text,
        'text-dim': c.textDim,
        accent: c.accent,
        danger: c.danger,
        'on-accent': c.onAccent,
        'on-danger': '#ffffff',
        warn: dark ? '#ffb454' : '#b8730b',
        thumb: '#f3f4f6',
        'track-1': dark ? '#4c8dff' : '#2d6fe0',
        'track-2': dark ? '#46d6a8' : '#10916d',
        'track-3': dark ? '#ffb454' : '#b8730b',
        'track-4': dark ? '#ff6f91' : '#d4436b',
        'track-5': dark ? '#a78bfa' : '#7c4dd6',
        'track-6': dark ? '#58d6ef' : '#0f8fae',
        'track-7': dark ? '#b6e05a' : '#5d8b12',
        'track-8': dark ? '#ff8f5a' : '#cf6224',
        'blocks-workspace': page,
        'blocks-grid': adjustL(page, dir * 4),
        'blocks-flyout': dark ? c.bg : adjustL(c.panel, -3),
        'blocks-toolbox': panelHead,
        'blocks-toolbox-text': dark ? mix(c.panel, c.text, 0.82) : c.text,
        'blocks-toolbox-selected': dark ? panelHead : hover,
        'blocks-scrollbar': dark ? c.line : lineStrong,
        'blocks-field-text': '#575e75',
        'blocks-field': '#ffffff',
        'blocks-insertion': dark ? '#ffffff' : '#000000',
        'blocks-report-bg': dark ? adjustL(c.panel, -1) : '#ffffff',
        'blocks-report-border': dark ? c.line : lineStrong,
        'monitor-bg': '#3b414d',
        'monitor-head': '#2e3644',
        'monitor-line': '#1d2634',
        'monitor-text': '#ffffff'
    };
};

/** 推导 + 覆盖，得到每个令牌的最终色。 */
export const resolveColours = (doc: ThemeDoc): Record<ColourToken, string> => {
    const out = derive(doc.base, doc.colours);
    // 积木配色自带一套输入框颜色（深色配色下白色输入框太刺眼）；高级页钉死的仍然优先。
    const fields = paletteFields(doc.blockPalette ?? 'default');
    if (fields) {
        out['blocks-field'] = fields.field;
        out['blocks-field-text'] = fields.fieldText;
    }
    for (const key of COLOUR_TOKENS) {
        const pinned = doc.overrides[key];
        if (pinned && isColour(pinned)) {
            out[key] = pinned;
        }
    }
    return out;
};

/** 覆盖表里跟推导值一样的项去掉 —— 复制内置主题出来改时，核心色才能带着别的一起动。 */
export const slimOverrides = (doc: ThemeDoc): Partial<Record<ColourToken, string>> => {
    const derived = derive(doc.base, doc.colours);
    const out: Partial<Record<ColourToken, string>> = {};
    for (const key of COLOUR_TOKENS) {
        const pinned = doc.overrides[key];
        if (pinned && !nearColour(pinned, derived[key], 5)) {
            out[key] = pinned;
        }
    }
    return out;
};

export const resolveCategories = (doc: ThemeDoc): Record<CategoryKey, Triple> => {
    const out = {} as Record<CategoryKey, Triple>;
    for (const key of CATEGORIES) {
        out[key] = doc.categories[key] ?? SCRATCH_CATEGORIES[key];
    }
    return out;
};

/**
 * 积木上实际画出来的类别色：类别色过一道积木配色。小样、分享预览图用；积木库那边是
 * 自己按 Block.setPaint 推的，规则同一份。text 是积木上字的颜色。
 */
export const paintedCategories = (doc: ThemeDoc): Record<CategoryKey, Triple & {text: string}> => {
    const cats = resolveCategories(doc);
    const out = {} as Record<CategoryKey, Triple & {text: string}>;
    for (const key of CATEGORIES) {
        const p = paintBlock(doc.blockPalette ?? 'default', cats[key].primary);
        out[key] = p ?
            {primary: p.primary, secondary: p.secondary, tertiary: p.tertiary, text: p.text} :
            {...cats[key], text: '#ffffff'};
    }
    return out;
};

/* --- 变量表 ------------------------------------------------------------ */

const num = (v: unknown, fallback: number, lo: number, hi: number): number => {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    if (!Number.isFinite(n)) {
        return fallback;
    }
    return n < lo ? lo : n > hi ? hi : n;
};

/**
 * 整套主题算成 CSS 变量。`imageURL` 是背景图解析出来的地址（blob: 或 http），
 * 还没解析出来就传 null，引擎稍后补写那一条。
 */
export const cssVariables = (doc: ThemeDoc, imageURL: string | null, panelOpacity: number | null = null): Record<string, string> => {
    const vars: Record<string, string> = {};
    const colours = resolveColours(doc);
    const bg = doc.background;
    const showImage = !!(bg && bg.image);
    const customOpacity = normalizePanelOpacity(panelOpacity);
    const themeAlpha = showImage ? num(bg.surfaceAlpha, 0.8, 0.05, 1) : 1;
    const alpha = showImage && customOpacity !== null ? Math.max(themeAlpha, customOpacity / 100) : themeAlpha;
    const solid = (colour: string): string => {
        const c = parseColour(colour);
        return c ? toHex(c) : colour;
    };
    const veiled = new Set<ColourToken>(
        showImage ? (bg.target === 'app' ? SURFACE_TOKENS : ['blocks-workspace']) : []
    );
    for (const key of COLOUR_TOKENS) {
        if (veiled.has(key) && customOpacity === 100) {
            vars[`--g-${key}`] = solid(colours[key]);
        } else {
            vars[`--g-${key}`] = veiled.has(key) && alpha < 0.999 ? withAlpha(colours[key], alpha) : colours[key];
        }
    }
    vars['--g-bg-solid'] = toHex(parseColour(colours.bg) ?? {r: 22, g: 25, b: 31, a: 1});
    vars['--g-panel-solid'] = toHex(parseColour(colours.panel) ?? {r: 36, g: 39, b: 49, a: 1});
    // Concrete colours work on Chromium 109, whose color-mix fallback needs fixed percentages.
    if (customOpacity !== null) {
        const panel = vars['--g-panel-solid'];
        const atLeast = (minimum: number): string => withAlpha(panel, Math.max(customOpacity, minimum) / 100);
        vars['--g-ui-panel-bg'] = withAlpha(panel, customOpacity / 100);
        vars['--g-ui-panel-bg-hover'] = atLeast(94);
        vars['--g-ui-solid-bg'] = atLeast(93);
        vars['--g-ui-solid-bg-strong'] = atLeast(96);
    }
    // 扩展库这类整页不透明的界面用：背景图的「面板透明度」不该让它透出底下的图。
    for (const key of SURFACE_TOKENS) vars[`--g-opaque-${key}`] = colours[key];

    const cats = resolveCategories(doc);
    for (const key of CATEGORIES) {
        vars[`--g-cat-${key}`] = cats[key].primary;
        vars[`--g-cat-${key}-2`] = cats[key].secondary;
        vars[`--g-cat-${key}-3`] = cats[key].tertiary;
    }

    vars['--g-radius'] = String(num(doc.shape.radius, 1, 0, 2));
    vars['--g-shadow'] = String(num(doc.shape.shadow, 1, 0, 2));
    vars['--g-blur'] = String(num(doc.shape.blur, 1, 0, 2));
    /*
     * 浮窗透明：给浮窗里那几块大表面各配一个带透明度的颜色（theme.css 里挂了
     * data-float='glass' 的浮窗把 --g-panel 那几个换成这些），模糊半径由「毛玻璃」
     * 倍数再乘一次。不透明时原样，浮窗和平时一模一样。
     */
    const themeFloatAlpha = num(doc.shape.floatAlpha, 1, 0.35, 1);
    const floatAlpha = customOpacity !== null && themeFloatAlpha < 0.999 ?
        Math.max(themeFloatAlpha, customOpacity / 100) : themeFloatAlpha;
    const glass = floatAlpha < 0.999;
    vars['--g-float-alpha'] = String(floatAlpha);
    for (const key of SURFACE_TOKENS) {
        if (!glass && customOpacity === 100 && themeFloatAlpha < 0.999) {
            vars[`--g-float-${key}`] = solid(colours[key]);
        } else {
            vars[`--g-float-${key}`] = glass ? withAlpha(colours[key], floatAlpha) : colours[key];
        }
    }
    vars['--g-float-blur'] = glass ? '18px' : '0px';
    /*
     * 积木栏那一条分类：图标多大、底下那行字多大。
     *
     * 分类条是积木库自己画的 DOM（.scratchCategoryItemIcon 那一套），尺寸写死在
     * core/css.js 里；这两个变量让 panels.css 那边的规则盖过去。字号给 0 就是不要
     * 字、只留图标 —— 认图标比认字快，条也能收得更窄。
     */
    const catIcon = num(doc.shape.catIcon, 20, 14, 40);
    const catLabel = num(doc.shape.catLabel, 12, 0, 20);
    vars['--g-cat-icon'] = `${catIcon}px`;
    vars['--g-cat-label'] = `${catLabel}px`;
    vars['--g-cat-label-line'] = `${catLabel ? Math.round(catLabel * 4 / 3) : 0}px`;
    vars['--g-motion'] = String(MOTION_FACTOR[doc.shape.motion] ?? 1);

    vars['--g-font'] = doc.fonts.ui || DEFAULT_FONTS.ui;
    vars['--g-font-mono'] = doc.fonts.mono || DEFAULT_FONTS.mono;
    vars['--g-blocks-font'] = doc.fonts.blocks || DEFAULT_FONTS.blocks;
    // 积木上的字号：样式表里 .blocklyText 读它；画布文字层由 blocks/colours 另行同步。
    vars['--blockly-font-size'] = `${resolveBlockShape(doc).fontSize}pt`;

    if (showImage && imageURL) {
        vars['--g-bg-image'] = `url("${imageURL.replace(/"/g, '%22')}")`;
    } else {
        vars['--g-bg-image'] = 'none';
    }
    vars['--g-bg-size'] = bg ? (bg.fit === 'tile' ? 'auto' : bg.fit) : 'cover';
    vars['--g-bg-repeat'] = bg && bg.fit === 'tile' ? 'repeat' : 'no-repeat';
    vars['--g-bg-opacity'] = String(bg ? num(bg.opacity, 1, 0, 1) : 1);
    vars['--g-bg-blur'] = `${bg ? num(bg.blur, 0, 0, 60) : 0}px`;
    vars['--g-bg-dim'] = String(bg ? num(bg.dim, 0, 0, 0.9) : 0);
    vars['--g-surface-alpha'] = String(alpha);
    return vars;
};

/* --- 规整 -------------------------------------------------------------- */

const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);

const normalizeSounds = (raw: unknown): ThemeSounds | undefined => {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const r = raw as Record<string, unknown>;
    const out: ThemeSounds = {};
    let any = false;
    for (const key of SOUND_EVENTS) {
        const v = r[key];
        if (!v || typeof v !== 'object') {
            continue;
        }
        const sv = v as Record<string, unknown>;
        const hasSrc = typeof sv.src === 'string' && /^(asset:|data:audio\/)/.test(sv.src);
        const muted = sv.muted === true;
        const hasVol = sv.volume !== undefined && (key === 'connect' || key === 'delete');
        if (!hasSrc && !muted && !hasVol) {
            continue;
        }
        const sound: ThemeSound = {src: hasSrc ? String(sv.src) : ''};
        if (hasSrc && typeof sv.name === 'string' && sv.name) {
            sound.name = sv.name.slice(0, 80);
        }
        if (sv.volume !== undefined) {
            sound.volume = num(sv.volume, 1, 0, 1);
        }
        if (muted) {
            sound.muted = true;
        }
        out[key] = sound;
        any = true;
    }
    return any ? out : undefined;
};

/**
 * 积木文案：只留值是字符串的。
 *
 * 参数位（%1 %2）对不对不在这里管 —— 那要问积木库当前语言的原文，而规整一份主题
 * 的时候积木库不一定加载好了。应用的时候会逐条检查，不合格的那条跳过（blocks/blockText）。
 */
const normalizeBlockText = (raw: unknown): Record<string, string> | undefined => {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const out: Record<string, string> = {};
    let any = false;
    for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string') {
            out[key] = v.slice(0, 200);
            any = true;
        }
    }
    return any ? out : undefined;
};

/**
 * 分类图标：只收内联的图（data:image/）。
 *
 * 外部地址一律扔掉 —— 主题文件是能互相传的，留一条 http 地址就等于「打开这套主题
 * 就替对方向那台服务器发一个请求」，谁开过这套主题、什么时候开的全漏出去了。
 */
const normalizeCategoryIcons = (raw: unknown): Record<string, string> | undefined => {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const out: Record<string, string> = {};
    let any = false;
    for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string' && v.startsWith('data:image/')) {
            out[key] = v;
            any = true;
        }
    }
    return any ? out : undefined;
};

const normalizeFileIcons = (raw: unknown): ThemeFileIcons | undefined => {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const r = raw as {preset?: unknown; slots?: unknown};
    const preset = (FILE_ICON_PRESETS as readonly unknown[]).includes(r.preset) ?
        r.preset as FileIconPreset : DEFAULT_FILE_ICON_PRESET;
    const given = (r.slots && typeof r.slots === 'object' ? r.slots : {}) as Record<string, unknown>;
    const slots: Partial<Record<IconSlot, string>> = {};
    for (const slot of ICON_SLOTS) {
        const v = given[slot];
        if (isFileIconChoice(v)) {
            slots[slot] = v;
        }
    }
    if (Object.keys(slots).length) {
        return {preset, slots};
    }
    return preset === DEFAULT_FILE_ICON_PRESET ? undefined : {preset};
};

const triple = (v: unknown): Triple | null => {
    if (!v || typeof v !== 'object') {
        return null;
    }
    const t = v as Partial<Triple>;
    if (typeof t.primary !== 'string' || !isColour(t.primary)) {
        return null;
    }
    const auto = tripleFrom(t.primary);
    return {
        primary: t.primary,
        secondary: typeof t.secondary === 'string' && isColour(t.secondary) ? t.secondary : auto.secondary,
        tertiary: typeof t.tertiary === 'string' && isColour(t.tertiary) ? t.tertiary : auto.tertiary
    };
};

/**
 * 把外面来的东西（旧存档、导入的文件、分享链接）整成一份合法的主题。
 *
 * 缺的补默认值，认不出的颜色扔掉，数字夹到范围里。宁可少一项也不要整份不认：
 * 一个字段写坏不该让整套主题打不开。
 */
export const normalizeTheme = (raw: unknown, fallback: ThemeDoc): ThemeDoc | null => {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const r = raw as Record<string, unknown>;
    const base: ThemeBase = r.base === 'light' ? 'light' : 'dark';
    const rc = (r.colours && typeof r.colours === 'object' ? r.colours : {}) as Record<string, unknown>;
    const colours = {} as Record<CoreKey, string>;
    for (const key of CORE_KEYS) {
        const v = rc[key];
        colours[key] = typeof v === 'string' && isColour(v) ? v : fallback.colours[key];
    }
    const ro = (r.overrides && typeof r.overrides === 'object' ? r.overrides : {}) as Record<string, unknown>;
    const overrides: Partial<Record<ColourToken, string>> = {};
    for (const key of COLOUR_TOKENS) {
        const v = ro[key];
        if (typeof v === 'string' && isColour(v)) {
            overrides[key] = v;
        }
    }
    const rcat = (r.categories && typeof r.categories === 'object' ? r.categories : {}) as Record<string, unknown>;
    const categories: Partial<Record<CategoryKey, Triple>> = {};
    for (const key of CATEGORIES) {
        const t = triple(rcat[key]);
        if (t) {
            categories[key] = t;
        }
    }
    const rs = (r.shape && typeof r.shape === 'object' ? r.shape : {}) as Record<string, unknown>;
    const motion = rs.motion === 'fast' || rs.motion === 'off' ? rs.motion : 'full';
    const rf = (r.fonts && typeof r.fonts === 'object' ? r.fonts : {}) as Record<string, unknown>;
    const fontUrl = str(rf.url, '');
    let background: ThemeBackground | null = null;
    if (r.background && typeof r.background === 'object') {
        const rb = r.background as Record<string, unknown>;
        const image = typeof rb.image === 'string' && /^(asset:|url:https?:\/\/|data:image\/)/.test(rb.image) ? rb.image : null;
        background = {
            image,
            target: rb.target === 'workspace' ? 'workspace' : 'app',
            fit: rb.fit === 'contain' || rb.fit === 'tile' ? rb.fit : 'cover',
            opacity: num(rb.opacity, 1, 0, 1),
            blur: num(rb.blur, 0, 0, 60),
            dim: num(rb.dim, 0.25, 0, 0.9),
            surfaceAlpha: num(rb.surfaceAlpha, 0.8, 0.05, 1),
            ...(rb.follow === true ? {follow: true} : {})
        };
    }
    return {
        version: 1,
        id: str(r.id, fallback.id),
        name: str(r.name, fallback.name).slice(0, 40) || fallback.name,
        base,
        builtin: r.builtin === true ? true : undefined,
        author: typeof r.author === 'string' ? r.author.slice(0, 60) : undefined,
        description: typeof r.description === 'string' ? r.description.slice(0, 200) : undefined,
        colours,
        overrides,
        categories,
        ...(isBlockPalette(r.blockPalette) && r.blockPalette !== 'default' ? {blockPalette: r.blockPalette} : {}),
        shape: {
            radius: num(rs.radius, 1, 0, 2),
            shadow: num(rs.shadow, 1, 0, 2),
            blur: num(rs.blur, 1, 0, 2),
            floatAlpha: num(rs.floatAlpha, 1, 0.35, 1),
            catIcon: num(rs.catIcon, 20, 14, 40),
            // 0 是「不要字」，所以下限不能是 9，见 model 的 ThemeShape。
            catLabel: rs.catLabel === 0 ? 0 : num(rs.catLabel, 12, 9, 20),
            motion
        },
        fonts: {
            ui: str(rf.ui, DEFAULT_FONTS.ui).slice(0, 300) || DEFAULT_FONTS.ui,
            mono: str(rf.mono, DEFAULT_FONTS.mono).slice(0, 300) || DEFAULT_FONTS.mono,
            blocks: str(rf.blocks, DEFAULT_FONTS.blocks).slice(0, 300) || DEFAULT_FONTS.blocks,
            url: /^https:\/\//.test(fontUrl) ? fontUrl.slice(0, 500) : null
        },
        background,
        blockShape: normalizeShape(r.blockShape),
        cat: normalizeCat(r.cat),
        blockText: normalizeBlockText(r.blockText),
        categoryIcons: normalizeCategoryIcons(r.categoryIcons),
        fileIcons: normalizeFileIcons(r.fileIcons),
        sounds: normalizeSounds(r.sounds),
        css: str(r.css, '').slice(0, 20000),
        updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : undefined
    };
};

export const cloneTheme = (doc: ThemeDoc): ThemeDoc => JSON.parse(JSON.stringify(doc)) as ThemeDoc;

/** 一个不会撞车的 id：时间 + 随机。 */
export const newThemeId = (): string =>
    `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
