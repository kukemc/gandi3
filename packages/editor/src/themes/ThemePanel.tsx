import {flashToken} from './flashToken';
import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ColourSwatch} from '@/ui/ColourPicker';
import FontSelect from '@/ui/FontSelect';
import {cssFamily, parseFamily} from '@/paint2/model/fonts';
import ContextMenu, {type ContextMenuState} from '@/ui/ContextMenu';
import {toast} from '@/ui/toast';
import {listenTouchDown} from '@/ui/touchDown';
import {contrast, withHueOf} from './colour';
import {
    BLOCK_PALETTE_OPTIONS, BLOCK_SHAPE_RANGE, BlockShape, CATEGORIES, CATEGORY_LABELS, CategoryKey, ColourToken, CoreKey, cssVariables,
    DEFAULT_BACKGROUND, DEFAULT_FONTS, derive, Motion, resolveBlockShape, resolveCategories,
    resolveColours, SCRATCH_CATEGORIES, SoundEvent, ThemeBackground, ThemeBase, ThemeDoc, Triple, tripleFrom
} from './model';
import {DARK, LIGHT} from './presets';
import {
    canRedo, canUndo, currentThemeId, findTheme, importTheme, MAX_THEMES, redoTheme, selectTheme, undoTheme,
    usedAssetRefs, useThemes
} from './store';
import {copyText, readFileText, themeFromFile} from './share';
import {collectGarbage, deleteImage, imageInfo, putImage, putSound, SOUND_MAX_BYTES} from './assets';
import {forgetThemeSound, previewThemeSound, SOUND_EVENT_ROWS} from './sounds';
import CatPage from './CatPage';
import IconPage from './IconPage';
import {editCurrentTheme} from './editCurrent';
import {BlockTextSection, CategoryIconSection} from './BlockLookSections';
import {useThemeActions} from './useThemeActions';
import {workshopListURL} from '@/ui/workshop';
import {setSetting, useSettings} from '@/settings';
import {PANEL_OPACITY_MAX, PANEL_OPACITY_MIN} from './panelOpacity';
import {LuArrowUpRight} from 'react-icons/lu';
import Preview from './Preview';
import './theme-panel.css';
import {t as i18nT, tm} from '@/i18n';

/**
 * 主题工作室。
 *
 * 一个可停靠、可悬浮的面板，而不是设置里的一页：改主题要一边改一边看整个编辑器，
 * 模态框把编辑器压在后面就看不见了。所有改动即时应用、自动保存；内置主题改不了，
 * 一改就自动另存成自己的一套。
 *
 * 几页：预设（挑一套 / 新建 / 导入）、配色（八个核心色）、外观（圆角 阴影 毛玻璃
 * 动效 字体）、积木（类别色和工作区）、图标（文件树）、猫猫、背景（图片）、
 * 音效（每个时刻一段声音）、高级（逐项令牌和自定义 CSS）。
 */

type Tab = 'presets' | 'colours' | 'shape' | 'blocks' | 'icons' | 'cat' | 'background' | 'sounds' | 'advanced';

const TABS: Array<{id: Tab; label: string}> = [
    {id: 'presets', label: tm('预设')},
    {id: 'colours', label: tm('配色')},
    {id: 'shape', label: tm('外观')},
    {id: 'blocks', label: tm('积木')},
    {id: 'icons', label: tm('图标')},
    {id: 'cat', label: tm('猫猫')},
    {id: 'background', label: tm('背景')},
    {id: 'sounds', label: tm('音效')},
    {id: 'advanced', label: tm('高级')}
];

/** 核心色的键和 CSS 令牌名只差一个驼峰。 */
const CORE_TOKEN: Record<CoreKey, string> = {
    bg: 'bg', panel: 'panel', text: 'text', textDim: 'text-dim', line: 'line',
    accent: 'accent', danger: 'danger', onAccent: 'on-accent'
};

const CORE_ROWS: Array<{key: CoreKey; label: string; hint: string}> = [
    {key: 'accent', label: tm('强调色'), hint: tm('按钮、选中、链接、光标')},
    {key: 'bg', label: tm('底色'), hint: tm('面板之间露出来的最底层')},
    {key: 'panel', label: tm('面板'), hint: tm('每个面板的底；悬停、输入框、线条由它推出来')},
    {key: 'text', label: tm('文字'), hint: ''},
    {key: 'textDim', label: tm('次要文字'), hint: tm('说明、标签、图标')},
    {key: 'line', label: tm('线条'), hint: tm('分隔线、边框')},
    {key: 'danger', label: tm('危险色'), hint: tm('删除、出错')},
    {key: 'onAccent', label: tm('强调色上的文字'), hint: tm('主按钮的字')}
];

const TOKEN_GROUPS: Array<{title: string; keys: ColourToken[]}> = [
    {title: tm('表面'), keys: ['bg', 'page', 'panel', 'panel-head', 'input', 'btn', 'hover', 'thumb']},
    {title: tm('文字与强调'), keys: ['text', 'text-dim', 'accent', 'on-accent', 'danger', 'on-danger', 'warn']},
    {title: tm('线条'), keys: ['line', 'line-strong']},
    {title: tm('声音编辑器的八条音轨'), keys: ['track-1', 'track-2', 'track-3', 'track-4', 'track-5', 'track-6', 'track-7', 'track-8']},
    {
        title: tm('积木库'),
        keys: [
            'blocks-workspace', 'blocks-grid', 'blocks-flyout', 'blocks-toolbox', 'blocks-toolbox-text',
            'blocks-toolbox-selected', 'blocks-scrollbar', 'blocks-field-text', 'blocks-field',
            'blocks-insertion', 'blocks-report-bg', 'blocks-report-border'
        ]
    },
    {title: tm('舞台监视器'), keys: ['monitor-bg', 'monitor-head', 'monitor-line', 'monitor-text']}
];

const TOKEN_LABELS: Partial<Record<ColourToken, string>> = {
    bg: tm('底色'), page: tm('页面'), panel: tm('面板'), 'panel-head': tm('面板标题'), input: tm('输入框'), btn: tm('按钮'), hover: tm('悬停'),
    thumb: tm('缩略图底'), text: tm('文字'), 'text-dim': tm('次要文字'), accent: tm('强调'), 'on-accent': tm('强调色上的字'),
    danger: tm('危险'), 'on-danger': tm('危险色上的字'), warn: tm('警告'), line: tm('线条'), 'line-strong': tm('深线条'),
    'blocks-workspace': tm('工作区底色'), 'blocks-grid': tm('网格'), 'blocks-flyout': tm('积木栏内层'),
    'blocks-toolbox': tm('积木栏底色'), 'blocks-toolbox-text': tm('积木栏文字'), 'blocks-toolbox-selected': tm('选中的分类'),
    'blocks-scrollbar': tm('滚动条'), 'blocks-field-text': tm('输入槽文字'), 'blocks-field': tm('输入槽底'),
    'blocks-insertion': tm('插入标记'), 'blocks-report-bg': tm('结果气泡'), 'blocks-report-border': tm('气泡边框'),
    'monitor-bg': tm('卡片'), 'monitor-head': tm('卡片标题'), 'monitor-line': tm('卡片分隔线'), 'monitor-text': tm('卡片文字')
};

const FONT_PRESETS: Array<{label: string; value: string}> = [
    {label: tm('系统默认'), value: DEFAULT_FONTS.ui},
    {label: tm('圆润'), value: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Noto Sans SC', system-ui, sans-serif"},
    {label: tm('衬线'), value: "'Noto Serif SC', 'Songti SC', 'SimSun', Georgia, serif"},
    {label: tm('等宽'), value: "ui-monospace, 'Cascadia Code', 'JetBrains Mono', Consolas, 'Microsoft YaHei', monospace"}
];

/** 积木形状的几个滑杆。范围在 model 里，这里只管怎么念出来。 */
const SHAPE_ROWS: Array<{
    key: keyof BlockShape; label: string; hint?: string; step: number; format: (v: number) => string;
}> = [
    {key: 'gridUnit', label: tm('大小', '积木形状'), hint: tm('每格的像素数，Scratch 为 4'), step: 0.25, format: v => `${v}px`},
    {key: 'notchHeight', label: tm('凸起高度'), hint: tm('积木拼接处的凸起；0 为无'), step: 0.25, format: v => i18nT('{v} 格', {v})},
    {key: 'notchWidth', label: tm('凸起宽度'), step: 0.5, format: v => i18nT('{v} 格', {v})},
    {key: 'cornerRadius', label: tm('圆角'), hint: tm('积木四角'), step: 0.25, format: v => i18nT('{v} 格', {v})},
    {key: 'hatHeight', label: tm('帽子'), hint: tm('事件积木顶部的弧度，0 为平直'), step: 1, format: v => `${v}px`},
    {key: 'argumentRoundness', label: tm('输入槽圆度'), hint: tm('数字 / 文本槽和空槽的两端；1 为半圆，0 为直角'), step: 0.05, format: v => v.toFixed(2)},
    {key: 'reporterRoundness', label: tm('圆形积木圆度'), hint: tm('1 为半圆，0 为直角'), step: 0.05, format: v => v.toFixed(2)},
    {key: 'fontSize', label: tm('文字大小'), hint: tm('积木上的字，Scratch 是 12'), step: 0.5, format: v => `${v}pt`}
];

/* --- 小零件 -------------------------------------------------------------- */

const Section: React.FC<{title: string; hint?: string; children: React.ReactNode; aside?: React.ReactNode}> =
    ({title, hint, children, aside}) => (
        <section className="tp-section">
            <header className="tp-section-head">
                <span className="tp-section-title">{i18nT(title)}</span>
                {hint ? <span className="tp-section-hint">{hint}</span> : null}
                {aside ? <span className="tp-section-aside">{aside}</span> : null}
            </header>
            <div className="tp-card">{children}</div>
        </section>
    );

/*
 * 一行设置。
 *
 * 字在这里翻：滑块那几排的名字写在模块顶层的表里（SHAPE_ROWS 之类），只能用 tm
 * 标记，翻译要落在用它的地方。已经翻过的字再翻一次也无妨 —— 查不到就是原样返回。
 */
/** `flash`：颜色令牌名（`--g-` 后面那截）。点名字，界面上用到它的部件闪一下（flashToken.ts）。 */
const Row: React.FC<{label: string; hint?: string; flash?: string; children: React.ReactNode}> =
    ({label, hint, flash, children}) => (
    <div className="tp-row">
        <div
            className={`tp-row-label${flash ? ' is-flash' : ''}`}
            onClick={flash ? () => flashToken(flash) : undefined}
        >
            {i18nT(label)}
            {hint ? <span className="tp-row-hint">{i18nT(hint)}</span> : null}
        </div>
        <div className="tp-row-control">{children}</div>
    </div>
);

const Range: React.FC<{
    value: number; min: number; max: number; step: number;
    onChange: (value: number) => void; format?: (value: number) => string; disabled?: boolean; label?: string;
}> = ({value, min, max, step, onChange, format, disabled, label}) => (
    <span className="tp-range">
        <input
            type="range"
            aria-label={label}
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={disabled}
            style={{'--p': `${((value - min) / (max - min)) * 100}%`} as React.CSSProperties}
            onChange={e => onChange(Number(e.target.value))}
        />
        <span className="tp-range-value">{format ? format(value) : String(value)}</span>
    </span>
);

const PanelOpacityRow: React.FC = () => {
    const {panelOpacity} = useSettings();
    return (
        <Row
            label={i18nT('界面面板不透明度')}
            hint={i18nT('只调整面板底色，不影响文字和图标；100% 为完全不透明。对所有主题生效，并会提高背景图上的面板和浮窗的不透明度')}
        >
            <span className="tp-panel-opacity">
                <Range
                    value={panelOpacity ?? 86}
                    min={PANEL_OPACITY_MIN}
                    max={PANEL_OPACITY_MAX}
                    step={1}
                    label={i18nT('界面面板不透明度')}
                    format={v => panelOpacity === null ? i18nT('默认') : String(v) + '%'}
                    onChange={v => setSetting('panelOpacity', v)}
                />
                <span className="tp-panel-opacity-actions">
                    <button type="button" className="tp-link" disabled={panelOpacity === 100}
                        onClick={() => setSetting('panelOpacity', 100)}>{i18nT('设为完全不透明')}</button>
                    <button type="button" className="tp-link" disabled={panelOpacity === null}
                        onClick={() => setSetting('panelOpacity', null)}>{i18nT('恢复默认')}</button>
                </span>
            </span>
        </Row>
    );
};

const Segmented = <T extends string>({value, options, onChange}: {
    value: T;
    options: Array<{value: T; label: string; title?: string}>;
    onChange: (value: T) => void;
}): React.ReactElement => (
    <span className="tp-seg" role="radiogroup">
        {options.map(o => (
            <button
                type="button"
                key={o.value}
                role="radio"
                aria-checked={o.value === value}
                title={o.title}
                className={`tp-seg-item${o.value === value ? ' is-on' : ''}`}
                onClick={() => onChange(o.value)}
            >{o.label}</button>
        ))}
    </span>
);

/** 对比度标签：文字压在底色上够不够看。 */
const Contrast: React.FC<{fg: string; bg: string}> = ({fg, bg}) => {
    const ratio = contrast(fg, bg);
    const grade = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? i18nT('大字') : i18nT('低');
    const tone = ratio >= 4.5 ? 'good' : ratio >= 3 ? 'meh' : 'bad';
    return (
        <span className={`tp-contrast is-${tone}`} title={i18nT('对比度 {p} : 1', {p: ratio.toFixed(2)})}>
            {grade} · {ratio.toFixed(1)}
        </span>
    );
};

const ThemeCard: React.FC<{
    doc: ThemeDoc;
    current: boolean;
    onPick: () => void;
    onMenu: (e: React.MouseEvent) => void;
}> = ({doc, current, onPick, onMenu}) => (
    <button
        type="button"
        className={`tp-theme-card${current ? ' is-current' : ''}`}
        aria-pressed={current}
        title={i18nT('右键有更多')}
        onClick={onPick}
        onContextMenu={onMenu}
    >
        <Preview doc={doc} />
        <span className="tp-theme-card-name">
            {/* 内置那几套的名字是 tm 标记的，在这里翻；用户自己起的名字原样显示 */}
            {doc.builtin ? i18nT(doc.name) : doc.name}
            {current ? (
                <svg className="tp-theme-card-check" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                    <path d="M2.5 6.2l2.4 2.4L9.6 3.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            ) : null}
        </span>
        <span className="tp-theme-card-sub">{doc.builtin ? i18nT('内置') : (doc.base === 'dark' ? i18nT('深色 · 自定义') : i18nT('浅色 · 自定义'))}</span>
    </button>
);

/* --- 面板 -------------------------------------------------------------- */

const ThemePanel: React.FC = () => {
    const {themes, currentId, current} = useThemes();
    const [tab, setTab] = useState<Tab>('presets');
    const [menuOpen, setMenuOpen] = useState(false);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const tabsRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const actions = useThemeActions({onCopied: () => setTab('colours')});

    /* 分段条下面那条滑动的指示器：量出选中项的位置写成变量。 */
    useLayoutEffect(() => {
        const bar = tabsRef.current;
        if (!bar) {
            return;
        }
        const on = bar.querySelector<HTMLElement>('.tp-tab.is-on');
        if (on) {
            bar.style.setProperty('--x', `${on.offsetLeft}px`);
            bar.style.setProperty('--w', `${on.offsetWidth}px`);
        }
    }, [tab]);

    useEffect(() => {
        if (!menuOpen) {
            return undefined;
        }
        const close = (e: MouseEvent): void => {
            if (!menuRef.current?.contains(e.target as Node)) {
                setMenuOpen(false);
            }
        };
        window.addEventListener('mousedown', close, true);
        const offTouch = listenTouchDown(close);
        return () => {
            window.removeEventListener('mousedown', close, true);
            offTouch();
        };
    }, [menuOpen]);

    const edit = editCurrentTheme;

    const colours = useMemo(() => resolveColours(current), [current]);
    const cats = useMemo(() => resolveCategories(current), [current]);
    const derived = useMemo(() => derive(current.base, current.colours), [current]);
    const swatches = useMemo(() => Array.from(new Set([
        current.colours.accent, current.colours.bg, current.colours.panel, current.colours.text,
        current.colours.textDim, current.colours.line, current.colours.danger
    ])), [current]);

    const openContextMenu = (e: React.MouseEvent, doc: ThemeDoc): void => {
        e.preventDefault();
        e.stopPropagation();
        setContextMenu({x: e.clientX, y: e.clientY, items: actions.items(doc, {currentId})});
    };

    /* --- 导入 --- */

    const doImportFile = async (file: File): Promise<void> => {
        try {
            const doc = await themeFromFile(await readFileText(file));
            if (!doc) {
                toast.error('这不是 Gandi 的主题文件');
                return;
            }
            const id = importTheme(doc, true);
            if (!id) {
                toast.warn(`最多存 ${MAX_THEMES} 套主题`);
                return;
            }
            toast.success(i18nT('已导入「{p}」', {p: findTheme(id)?.name ?? doc.name}));
            setTab('colours');
        } catch (err) {
            toast.error(`读不了：${(err as Error).message}`);
        }
    };

    /* --- 背景图 --- */

    const [dragOver, setDragOver] = useState(false);
    const [imageMeta, setImageMeta] = useState<{width: number; height: number; size: number} | null>(null);
    const bgRef = current.background?.image ?? null;
    useEffect(() => {
        let dead = false;
        if (bgRef?.startsWith('asset:')) {
            imageInfo(bgRef).then(info => {
                if (!dead) {
                    setImageMeta(info);
                }
            });
        } else {
            setImageMeta(null);
        }
        return () => {
            dead = true;
        };
    }, [bgRef]);

    const setImage = async (file: File): Promise<void> => {
        if (!file.type.startsWith('image/')) {
            toast.warn('只认图片');
            return;
        }
        const id = toast.loading(i18nT('正在处理图片…'));
        try {
            const ref = await putImage(file);
            const old = findTheme(currentThemeId())?.background?.image;
            edit('bg-image', doc => {
                doc.background = {...(doc.background ?? DEFAULT_BACKGROUND), image: ref};
            });
            if (old?.startsWith('asset:')) {
                void deleteImage(old);
            }
            toast.success(i18nT('背景图已换上'), {id});
        } catch (err) {
            toast.error(`存不进去：${(err as Error).message}`, {id});
        }
    };

    const removeImage = (): void => {
        const old = current.background?.image;
        edit('bg-image', doc => {
            if (doc.background) {
                doc.background = {...doc.background, image: null};
            }
        });
        if (old?.startsWith('asset:')) {
            void deleteImage(old);
        }
    };

    const setBg = <K extends keyof ThemeBackground>(key: K, value: ThemeBackground[K]): void => {
        edit(`bg-${String(key)}`, doc => {
            doc.background = {...(doc.background ?? DEFAULT_BACKGROUND), [key]: value};
        });
    };

    /* --- 音效 --- */

    const setSound = async (key: SoundEvent, file: File): Promise<void> => {
        if (!file.type.startsWith('audio/')) {
            toast.warn('只认音频');
            return;
        }
        if (file.size > SOUND_MAX_BYTES) {
            toast.warn(`音效不能超过 ${Math.round(SOUND_MAX_BYTES / 1024 / 1024)} MB`);
            return;
        }
        try {
            const ref = await putSound(file, file.name);
            const old = findTheme(currentThemeId())?.sounds?.[key];
            edit(`sound-${key}`, doc => {
                const volume = old?.volume ?? 1;
                doc.sounds = {...(doc.sounds ?? {}), [key]: {src: ref, name: file.name, volume}};
            });
            if (old?.src) {
                forgetThemeSound(old.src);
            }
            // 换下来的那段可能还有别的主题在用（另存的副本共用文件），只清没人引用的。
            void collectGarbage(usedAssetRefs());
        } catch (err) {
            toast.error(`存不进去：${(err as Error).message}`);
        }
    };

    const removeSound = (key: SoundEvent): void => {
        const old = current.sounds?.[key];
        edit(`sound-${key}`, doc => {
            if (!doc.sounds) {
                return;
            }
            const next = {...doc.sounds};
            delete next[key];
            doc.sounds = Object.keys(next).length ? next : undefined;
        });
        if (old?.src) {
            forgetThemeSound(old.src);
        }
        void collectGarbage(usedAssetRefs());
    };

    const setSoundVolume = (key: SoundEvent, volume: number): void => {
        edit(`sound-vol-${key}`, doc => {
            const sound = doc.sounds?.[key];
            if (sound) {
                doc.sounds = {...doc.sounds, [key]: {...sound, volume}};
            } else if (key === 'connect' || key === 'delete') {
                doc.sounds = {...doc.sounds, [key]: {src: '', volume}};
            }
        });
    };

    const toggleSoundMute = (key: SoundEvent): void => {
        edit(`sound-mute-${key}`, doc => {
            const sound = doc.sounds?.[key];
            if (sound) {
                const muted = !sound.muted;
                if (!muted && !sound.src && (sound.volume === undefined || sound.volume === 1)) {
                    const next = {...doc.sounds};
                    delete next[key];
                    doc.sounds = Object.keys(next).length ? next : undefined;
                } else {
                    doc.sounds = {...doc.sounds, [key]: {...sound, muted: muted || undefined}};
                }
            } else {
                doc.sounds = {...doc.sounds, [key]: {src: '', muted: true}};
            }
        });
    };

    /* --- 高级页 --- */

    const [filter, setFilter] = useState('');
    const [cssDraft, setCssDraft] = useState<string | null>(null);
    const cssTimer = useRef(0);
    useEffect(() => () => window.clearTimeout(cssTimer.current), []);

    const copyCss = async (): Promise<void> => {
        const vars = cssVariables(current, null);
        const text = `:root {\n${Object.keys(vars).map(k => `    ${k}: ${vars[k]};`).join('\n')}\n}\n`;
        toast[(await copyText(text)) ? 'success' : 'warn'](i18nT('已复制成 CSS 变量'));
    };

    /* --- 页面 --- */

    const presets = (
        <>
            <div className="tp-toolbar">
                <button type="button" className="tp-btn is-primary" onClick={() => actions.copy(current)}>
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                    {i18nT('新建一套')}
                </button>
                <button type="button" className="tp-btn" onClick={() => fileInput.current?.click()}>{i18nT('导入文件')}</button>
                <a className="tp-btn is-more" href={workshopListURL('theme')} target="_blank" rel="noopener noreferrer">{i18nT('获取更多主题')}<LuArrowUpRight aria-hidden="true" /></a>
                <input
                    ref={fileInput}
                    type="file"
                    accept=".json,application/json"
                    hidden
                    onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) {
                            void doImportFile(file);
                        }
                    }}
                />
            </div>
            <div className="tp-cards">
                {themes.map(t => (
                    <ThemeCard
                        key={t.id}
                        doc={t}
                        current={t.id === currentId}
                        onPick={() => selectTheme(t.id)}
                        onMenu={e => openContextMenu(e, t)}
                    />
                ))}
            </div>
            <p className="tp-note">{i18nT('点击即可切换；右键可另存、重命名、导出和删除。修改内置主题时将自动另存为副本。')}</p>
        </>
    );

    const setBase = (base: ThemeBase): void => {
        if (base === current.base) {
            return;
        }
        edit('base', doc => {
            const from = base === 'light' ? LIGHT : DARK;
            doc.base = base;
            // 深浅一换，底色、面板、文字都得跟着翻过来；强调色留着。
            doc.colours = {
                ...doc.colours,
                bg: from.colours.bg,
                panel: from.colours.panel,
                text: from.colours.text,
                textDim: from.colours.textDim,
                line: from.colours.line
            };
            doc.overrides = {};
            doc.shape.shadow = base === 'light' ? 0.55 : 1;
        });
    };

    const fromAccent = (): void => {
        edit('from-accent', doc => {
            const dark = doc.base === 'dark';
            const a = doc.colours.accent;
            doc.colours = {
                ...doc.colours,
                bg: withHueOf(a, dark ? 0.22 : 0.18, dark ? 0.07 : 0.9),
                panel: withHueOf(a, dark ? 0.2 : 0.3, dark ? 0.12 : 0.985),
                line: withHueOf(a, dark ? 0.2 : 0.2, dark ? 0.24 : 0.88),
                text: withHueOf(a, dark ? 0.15 : 0.35, dark ? 0.97 : 0.14),
                textDim: withHueOf(a, dark ? 0.16 : 0.18, dark ? 0.66 : 0.44)
            };
            doc.overrides = {};
        });
    };

    const coloursPage = (
        <>
            <Section title={i18nT('基调')} hint={i18nT('决定系统控件、代码编辑器和画布的明暗')}>
                <Row label={i18nT('深色还是浅色')}>
                    <Segmented
                        value={current.base}
                        options={[{value: 'dark', label: i18nT('深色')}, {value: 'light', label: i18nT('浅色')}]}
                        onChange={setBase}
                    />
                </Row>
            </Section>
            <Section
                title={i18nT('核心色')}
                hint={i18nT('其余二十几个颜色由这八个推出来')}
                aside={<button type="button" className="tp-link" onClick={fromAccent}>{i18nT('按强调色生成整套')}</button>}
            >
                {CORE_ROWS.map(row => (
                    <Row key={row.key} label={row.label} hint={row.hint} flash={CORE_TOKEN[row.key]}>
                        {row.key === 'text' || row.key === 'textDim' ? (
                            <Contrast fg={current.colours[row.key]} bg={current.colours.panel} />
                        ) : null}
                        {row.key === 'onAccent' ? (
                            <Contrast fg={current.colours.onAccent} bg={current.colours.accent} />
                        ) : null}
                        <ColourSwatch
                            value={current.colours[row.key]}
                            swatches={swatches}
                            showHex
                            onChange={value => edit(`core-${row.key}`, doc => {
                                doc.colours = {...doc.colours, [row.key]: value};
                            })}
                        />
                    </Row>
                ))}
            </Section>
        </>
    );

    const shapePage = (
        <>
            <Section title={i18nT('形状与质感')}>
                <Row label={i18nT('圆角')} hint={i18nT('0 为直角，1 为原始样式')}>
                    <span className="tp-radius-demo" style={{'--r': current.shape.radius} as React.CSSProperties}>
                        <i /><i /><i />
                    </span>
                    <Range value={current.shape.radius} min={0} max={2} step={0.05} format={v => v.toFixed(2)}
                        onChange={v => edit('radius', doc => { doc.shape.radius = v; })} />
                </Row>
                <Row label={i18nT('阴影')} hint={i18nT('浮层和卡片的投影浓度')}>
                    <Range value={current.shape.shadow} min={0} max={2} step={0.05} format={v => v.toFixed(2)}
                        onChange={v => edit('shadow', doc => { doc.shape.shadow = v; })} />
                </Row>
                <Row label={i18nT('毛玻璃')} hint={i18nT('悬浮于内容之上的元素的模糊程度；0 为关闭')}>
                    <Range value={current.shape.blur} min={0} max={2} step={0.05} format={v => v.toFixed(2)}
                        onChange={v => edit('blur', doc => { doc.shape.blur = v; })} />
                </Row>
                <Row label={i18nT('浮窗透明')} hint={i18nT('1 为不透明，数值越低越透明')}>
                    <Range value={current.shape.floatAlpha} min={0.35} max={1} step={0.05} format={v => v.toFixed(2)}
                        onChange={v => edit('floatAlpha', doc => { doc.shape.floatAlpha = v; })} />
                </Row>
                <PanelOpacityRow />
                <Row label={i18nT('动效')}>
                    <Segmented<Motion>
                        value={current.shape.motion}
                        options={[{value: 'full', label: i18nT('正常')}, {value: 'fast', label: i18nT('快')}, {value: 'off', label: i18nT('关')}]}
                        onChange={v => edit('motion', doc => { doc.shape.motion = v; })}
                    />
                </Row>
            </Section>
            <Section title={i18nT('积木栏分类')}>
                <Row label={i18nT('图标大小')}>
                    <Range value={current.shape.catIcon} min={14} max={40} step={1} format={v => `${v}px`}
                        onChange={v => edit('catIcon', doc => { doc.shape.catIcon = v; })} />
                </Row>
                <Row label={i18nT('文字大小')} hint={i18nT('0 为隐藏文字，仅显示图标')}>
                    <Range value={current.shape.catLabel} min={0} max={20} step={1} format={v => (v ? `${v}px` : i18nT('不显示'))}
                        onChange={v => edit('catLabel', doc => { doc.shape.catLabel = v ? Math.max(9, v) : 0; })} />
                </Row>
            </Section>
            <Section title={i18nT('字体')} hint={i18nT('填写字体族，以逗号分隔；未安装的字体将回退到下一项')}>
                <Row label={i18nT('界面')}>
                    <Segmented
                        value={FONT_PRESETS.find(p => p.value === current.fonts.ui)?.value ?? '__custom'}
                        options={[...FONT_PRESETS.map(p => ({value: p.value, label: p.label})), {value: '__custom', label: i18nT('自定义')}]}
                        onChange={v => {
                            if (v !== '__custom') {
                                edit('font-ui', doc => { doc.fonts.ui = v; });
                            }
                        }}
                    />
                </Row>
                <div className="tp-row is-stack">
                    <input
                        className="tp-input"
                        value={current.fonts.ui}
                        spellCheck={false}
                        onChange={e => edit('font-ui', doc => { doc.fonts.ui = e.target.value; })}
                    />
                </div>
                <Row label={i18nT('等宽')} hint={i18nT('终端、代码、数字')}>
                    <input
                        className="tp-input"
                        value={current.fonts.mono}
                        spellCheck={false}
                        onChange={e => edit('font-mono', doc => { doc.fonts.mono = e.target.value; })}
                    />
                </Row>
                <Row label={i18nT('网络字体')} hint={i18nT('样式表地址（如 Google Fonts 的 https://…），加载后即可在上方字段中使用')}>
                    <input
                        className="tp-input"
                        placeholder="https://fonts.googleapis.com/css2?family=…"
                        value={current.fonts.url ?? ''}
                        spellCheck={false}
                        onChange={e => edit('font-url', doc => {
                            const v = e.target.value.trim();
                            doc.fonts.url = /^https:\/\//.test(v) ? v : null;
                        })}
                    />
                </Row>
            </Section>
        </>
    );

    const setCategory = (key: CategoryKey, part: keyof Triple, value: string, auto: boolean): void => {
        edit(`cat-${key}-${part}`, doc => {
            const now = doc.categories[key] ?? SCRATCH_CATEGORIES[key];
            doc.categories = {
                ...doc.categories,
                [key]: part === 'primary' && auto ? tripleFrom(value) : {...now, [part]: value}
            };
        });
    };

    const shape = resolveBlockShape(current);
    const palette = current.blockPalette ?? 'default';
    const blocksPage = (
        <>
            <Section
                title={i18nT('积木配色')}
                hint={i18nT('按统一规则换掉全部积木的颜色，包括扩展积木')}
            >
                <Row label={i18nT('预设')}>
                    <Segmented
                        value={palette}
                        options={BLOCK_PALETTE_OPTIONS.map(o => ({value: o.value, label: i18nT(o.label), title: i18nT(o.title)}))}
                        onChange={v => edit('block-palette', doc => {
                            if (v === 'default') {
                                delete doc.blockPalette;
                            } else {
                                doc.blockPalette = v;
                            }
                        })}
                    />
                </Row>
            </Section>
            <Section
                title={i18nT('形状')}
                hint={i18nT('改了全部积木重排')}
                aside={
                    <button type="button" className="tp-link" onClick={() => edit('shape-reset', doc => { delete doc.blockShape; })}>
                        {i18nT('恢复 Scratch 原样')}
                    </button>
                }
            >
                {SHAPE_ROWS.map(row => (
                    <Row key={row.key} label={row.label} hint={row.hint}>
                        <Range
                            value={shape[row.key]}
                            min={BLOCK_SHAPE_RANGE[row.key][0]}
                            max={BLOCK_SHAPE_RANGE[row.key][1]}
                            step={row.step}
                            format={row.format}
                            onChange={v => edit(`shape-${row.key}`, doc => {
                                doc.blockShape = {...resolveBlockShape(doc), [row.key]: v};
                            })}
                        />
                    </Row>
                ))}
            </Section>
            <Section
                title={i18nT('类别色')}
                hint={palette === 'default' ?
                    i18nT('修改本色后，另外两档随之更新') :
                    i18nT('积木配色以这里的本色为起点推导，积木上显示的是推导后的颜色')}
                aside={
                    <button type="button" className="tp-link" onClick={() => edit('cat-reset', doc => { doc.categories = {}; })}>
                        {i18nT('恢复 Scratch 原色')}
                    </button>
                }
            >
                {CATEGORIES.map(key => {
                    const t = cats[key];
                    const auto = tripleFrom(t.primary).secondary === t.secondary &&
                        tripleFrom(t.primary).tertiary === t.tertiary;
                    return (
                        <Row key={key} label={i18nT(CATEGORY_LABELS[key])}>
                            <span className="tp-triple">
                                <ColourSwatch value={t.primary} onChange={v => setCategory(key, 'primary', v, true)} title={i18nT('本色')} />
                                <ColourSwatch value={t.secondary} onChange={v => setCategory(key, 'secondary', v, false)} title={i18nT('输入槽')} className={auto ? 'is-auto' : ''} />
                                <ColourSwatch value={t.tertiary} onChange={v => setCategory(key, 'tertiary', v, false)} title={i18nT('描边')} className={auto ? 'is-auto' : ''} />
                            </span>
                        </Row>
                    );
                })}
            </Section>
            <Section title={i18nT('工作区')} hint={i18nT('留空的项由配色页推算')}>
                {(['blocks-workspace', 'blocks-grid', 'blocks-toolbox', 'blocks-toolbox-text', 'blocks-field-text', 'blocks-insertion'] as ColourToken[]).map(key => (
                    <Row key={key} label={TOKEN_LABELS[key] ?? key}>
                        {current.overrides[key] ? (
                            <button type="button" className="tp-mini" title={i18nT('恢复为推算值')} onClick={() => edit(`unpin-${key}`, doc => { delete doc.overrides[key]; })}>
                                {i18nT('重置')}
                            </button>
                        ) : <span className="tp-pill">{i18nT('公式')}</span>}
                        <ColourSwatch
                            value={colours[key]}
                            swatches={swatches}
                            showHex
                            onChange={v => edit(`token-${key}`, doc => { doc.overrides = {...doc.overrides, [key]: v}; })}
                        />
                    </Row>
                ))}
                {/*
                  * 积木字体：上面挑一个（内置的、下过的、自己传的都在里面），下面那行
                  * 是它展开成的 font-family 串 —— 想写一整串回退字体的照样能直接改。
                  */}
                <Row label={i18nT('积木字体')}>
                    {current.fonts.blocks !== DEFAULT_FONTS.blocks ? (
                        <button
                            type="button"
                            className="tp-reset"
                            onClick={() => edit('font-blocks', doc => {
                                doc.fonts.blocks = DEFAULT_FONTS.blocks;
                            })}
                        >
                            {i18nT('重置')}
                        </button>
                    ) : null}
                    <FontSelect
                        value={parseFamily(current.fonts.blocks)}
                        defaultOption={{name: 'Helvetica Neue', label: 'Helvetica Neue', group: '西文'}} // @i18n-ignore 组名兼作 id
                        onChange={name => edit('font-blocks', doc => {
                            doc.fonts.blocks = name === 'Helvetica Neue' ? DEFAULT_FONTS.blocks : cssFamily(name);
                        })}
                    />
                </Row>
                <div className="tp-row is-stack">
                    <input
                        className="tp-input"
                        value={current.fonts.blocks}
                        spellCheck={false}
                        onChange={e => edit('font-blocks', doc => { doc.fonts.blocks = e.target.value; })}
                    />
                </div>
            </Section>
            {/* 分类图标和积木文案：说的也是「积木看上去什么样」，所以在同一页。 */}
            <CategoryIconSection current={current} edit={edit} />
            <BlockTextSection current={current} edit={edit} />
        </>
    );

    const bg = current.background ?? DEFAULT_BACKGROUND;
    const hasImage = !!bg.image;
    const backgroundPage = (
        <>
            <div
                className={`tp-drop${dragOver ? ' is-over' : ''}${hasImage ? ' has-image' : ''}`}
                onDragOver={e => {
                    e.preventDefault();
                    setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                        void setImage(file);
                    }
                }}
            >
                {hasImage ? (
                    <div className="tp-drop-preview" style={{backgroundImage: 'var(--g-bg-image)'}} />
                ) : null}
                <div className="tp-drop-text">
                    <label className="tp-btn is-primary">
                        {hasImage ? i18nT('换一张') : i18nT('选一张图片')}
                        <input
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={e => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) {
                                    void setImage(file);
                                }
                            }}
                        />
                    </label>
                    <span className="tp-drop-hint">{hasImage
                        ? (imageMeta ? `${imageMeta.width} × ${imageMeta.height} · ${(imageMeta.size / 1024).toFixed(0)} KB` : i18nT('来自网络的图片'))
                        : i18nT('或者把图片拖到这里')}</span>
                    {hasImage ? <button type="button" className="tp-link is-danger" onClick={removeImage}>{i18nT('移除')}</button> : null}
                </div>
            </div>
            <Section title={i18nT('图片地址')} hint={i18nT('也可使用网络图片，分享链接时将一并包含')}>
                <div className="tp-row is-stack">
                    <input
                        className="tp-input"
                        placeholder="https://…"
                        defaultValue={bg.image?.startsWith('url:') ? bg.image.slice(4) : ''}
                        spellCheck={false}
                        onKeyDown={e => {
                            if (e.key === 'Enter') {
                                const v = (e.target as HTMLInputElement).value.trim();
                                if (/^https?:\/\//.test(v)) {
                                    setBg('image', `url:${v}`);
                                    toast.success(i18nT('已用这张图'));
                                }
                            }
                        }}
                    />
                </div>
            </Section>
            <Section title={i18nT('怎么铺')}>
                <Row label={i18nT('范围')}>
                    <Segmented
                        value={bg.target}
                        options={[{value: 'app', label: i18nT('整个编辑器')}, {value: 'workspace', label: i18nT('只在工作区')}]}
                        onChange={v => setBg('target', v)}
                    />
                </Row>
                {bg.target === 'workspace' ? (
                    <Row label={i18nT('跟随镜头')} hint={i18nT('平铺，随工作区平移和缩放')}>
                        <Segmented
                            value={bg.follow ? 'on' : 'off'}
                            options={[{value: 'off', label: i18nT('关')}, {value: 'on', label: i18nT('开')}]}
                            onChange={v => setBg('follow', v === 'on')}
                        />
                    </Row>
                ) : null}
                <Row label={i18nT('填充')}>
                    <Segmented
                        value={bg.fit}
                        options={[{value: 'cover', label: i18nT('铺满')}, {value: 'contain', label: i18nT('适应')}, {value: 'tile', label: i18nT('平铺')}]}
                        onChange={v => setBg('fit', v)}
                    />
                </Row>
                <Row label={i18nT('面板透明度')} hint={i18nT('面板透出多少图来')}>
                    <Range value={Math.round((1 - bg.surfaceAlpha) * 100)} min={0} max={95} step={1} format={v => `${v}%`}
                        onChange={v => setBg('surfaceAlpha', 1 - v / 100)} disabled={!hasImage} />
                </Row>
                <Row label={i18nT('图片不透明度')}>
                    <Range value={Math.round(bg.opacity * 100)} min={5} max={100} step={1} format={v => `${v}%`}
                        onChange={v => setBg('opacity', v / 100)} disabled={!hasImage} />
                </Row>
                <Row label={i18nT('模糊')}>
                    <Range value={bg.blur} min={0} max={40} step={1} format={v => `${v}px`}
                        onChange={v => setBg('blur', v)} disabled={!hasImage} />
                </Row>
                <Row label={i18nT('压暗')}>
                    <Range value={Math.round(bg.dim * 100)} min={0} max={90} step={1} format={v => `${v}%`}
                        onChange={v => setBg('dim', v / 100)} disabled={!hasImage} />
                </Row>
            </Section>
        </>
    );

    const q = filter.trim().toLowerCase();
    const advancedPage = (
        <>
            <div className="tp-toolbar">
                <input
                    className="tp-input tp-search"
                    placeholder={i18nT('找一项：名字或 --g- 变量名')}
                    value={filter}
                    onChange={e => setFilter(e.target.value)}
                />
                <button type="button" className="tp-btn" onClick={copyCss}>{i18nT('复制成 CSS')}</button>
            </div>
            {TOKEN_GROUPS.map(group => {
                const keys = group.keys.filter(k => !q || k.includes(q) || (TOKEN_LABELS[k] ?? '').includes(q));
                if (keys.length === 0) {
                    return null;
                }
                return (
                    <Section key={group.title} title={group.title}>
                        {keys.map(key => {
                            const pinned = !!current.overrides[key];
                            return (
                                <Row key={key} label={TOKEN_LABELS[key] ?? key} hint={`--g-${key}`} flash={key}>
                                    {pinned ? (
                                        <button type="button" className="tp-mini" title={i18nT('恢复为推算值 {p}', {p: derived[key]})}
                                            onClick={() => edit(`unpin-${key}`, doc => { delete doc.overrides[key]; })}>
                                            {i18nT('重置')}
                                        </button>
                                    ) : <span className="tp-pill">{i18nT('公式')}</span>}
                                    <ColourSwatch
                                        value={colours[key]}
                                        swatches={swatches}
                                        alpha={!key.startsWith('blocks-')}
                                        showHex
                                        onChange={v => edit(`token-${key}`, doc => { doc.overrides = {...doc.overrides, [key]: v}; })}
                                    />
                                </Row>
                            );
                        })}
                    </Section>
                );
            })}
            <Section title={i18nT('自定义 CSS')} hint={i18nT('原样注入页面，最后生效。若出现问题，删除即可')}>
                <div className="tp-row is-stack">
                    <textarea
                        className="tp-css"
                        spellCheck={false}
                        placeholder={'.app-bar { letter-spacing: 0.02em; }\n.dock-tab.is-active { font-weight: 600; }'}
                        value={cssDraft ?? current.css}
                        onChange={e => {
                            const v = e.target.value;
                            setCssDraft(v);
                            window.clearTimeout(cssTimer.current);
                            cssTimer.current = window.setTimeout(() => {
                                edit('css', doc => { doc.css = v; });
                                setCssDraft(null);
                            }, 400);
                        }}
                    />
                </div>
            </Section>
        </>
    );

    const soundsPage = (
        <Section title={i18nT('音效')} hint={i18nT('没配的时刻不响')}>
            {SOUND_EVENT_ROWS.map(row => {
                const sound = current.sounds?.[row.key];
                const hasCustom = Boolean(sound?.src);
                const hasBuiltin = row.key === 'connect' || row.key === 'delete';
                const muted = Boolean(sound?.muted);
                const pick = (
                    <label className="tp-btn">
                        {hasCustom ? i18nT('换一段') : i18nT('上传')}
                        <input
                            type="file"
                            accept="audio/*"
                            hidden
                            onChange={e => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) {
                                    void setSound(row.key, file);
                                }
                            }}
                        />
                    </label>
                );
                const muteBtn = (
                    <button
                        type="button"
                        className={`tp-btn${muted ? ' is-on' : ''}`}
                        title={muted ? i18nT('取消静音') : i18nT('静音')}
                        onClick={() => toggleSoundMute(row.key)}
                    >
                        {muted ? i18nT('已静音') : i18nT('静音')}
                    </button>
                );
                return (
                    <div className={`tp-row is-sound${hasCustom ? ' has-sound' : ''}`} key={row.key}>
                        <div className="tp-row-label">
                            {/* 事件名和提示在 sounds.ts 的顶层表里（tm 标记过），在这里翻。 */}
                            {i18nT(row.label)}
                            {row.hint ? <span className="tp-row-hint">{i18nT(row.hint)}</span> : null}
                        </div>
                        <div className="tp-row-control">
                            {hasCustom && sound ? (
                                <>
                                    <button
                                        type="button"
                                        className="tp-icon"
                                        title={i18nT('试听')}
                                        onClick={() => void previewThemeSound(sound)}
                                    >
                                        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                            <path d="M4.5 3.2v9.6L12.5 8z" fill="currentColor" />
                                        </svg>
                                    </button>
                                    <span className="tp-sound-name" title={sound.name ?? ''}>{sound.name || i18nT('音效')}</span>
                                    <Range
                                        value={Math.round((sound.volume ?? 1) * 100)}
                                        min={0}
                                        max={100}
                                        step={1}
                                        format={v => `${v}%`}
                                        onChange={v => setSoundVolume(row.key, v / 100)}
                                    />
                                    {muteBtn}
                                    {pick}
                                    <button type="button" className="tp-link is-danger" onClick={() => removeSound(row.key)}>{i18nT('移除')}</button>
                                </>
                            ) : hasBuiltin ? (
                                <>
                                    <Range
                                        value={Math.round((sound?.volume ?? 1) * 100)}
                                        min={0}
                                        max={100}
                                        step={1}
                                        format={v => `${v}%`}
                                        onChange={v => setSoundVolume(row.key, v / 100)}
                                    />
                                    {muteBtn}
                                    {pick}
                                </>
                            ) : (
                                <>
                                    {muteBtn}
                                    {pick}
                                </>
                            )}
                        </div>
                    </div>
                );
            })}
        </Section>
    );

    const pages: Record<Tab, React.ReactNode> = {
        presets, colours: coloursPage, shape: shapePage, blocks: blocksPage, background: backgroundPage,
        // 猫猫单独一个文件：这一页自己有状态，而这个面板已经九百多行了。
        cat: <CatPage current={current} edit={edit} />,
        icons: <IconPage current={current} edit={edit} />,
        sounds: soundsPage, advanced: advancedPage
    };

    const undoOk = canUndo(currentId) && !current.builtin;
    const redoOk = canRedo(currentId) && !current.builtin;

    return (
        <div className="tp">
            <header className="tp-head">
                <div className="tp-title">
                    <button
                        type="button"
                        className="tp-name"
                        title={current.builtin ? i18nT('内置主题，无法重命名；修改将另存为副本') : i18nT('改名')}
                        onClick={() => actions.rename(current)}
                        onContextMenu={e => openContextMenu(e, current)}
                    >
                        {i18nT(current.name)}
                        {current.builtin ? (
                            <svg className="tp-lock" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                                <rect x="2.5" y="5.5" width="7" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
                                <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
                            </svg>
                        ) : null}
                    </button>
                    <span className={`tp-badge is-${current.base}`}>{current.base === 'dark' ? i18nT('深色') : i18nT('浅色')}</span>
                </div>
                <div className="tp-actions">
                    <button type="button" className="tp-icon" title={i18nT('撤销')} disabled={!undoOk} onClick={() => undoTheme(currentId)}>
                        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M6 4 3 7l3 3M3.5 7H10a3 3 0 0 1 0 6H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                    <button type="button" className="tp-icon" title={i18nT('重做')} disabled={!redoOk} onClick={() => redoTheme(currentId)}>
                        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="m10 4 3 3-3 3M12.5 7H6a3 3 0 0 0 0 6h2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                    <div className="tp-more" ref={menuRef}>
                        <button type="button" className={`tp-icon${menuOpen ? ' is-on' : ''}`} title={i18nT('更多')} onClick={() => setMenuOpen(o => !o)}>
                            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="3.5" cy="8" r="1.4" fill="currentColor" /><circle cx="8" cy="8" r="1.4" fill="currentColor" /><circle cx="12.5" cy="8" r="1.4" fill="currentColor" /></svg>
                        </button>
                        {menuOpen ? (
                            <div className="tp-menu">
                                <button type="button" onClick={() => { setMenuOpen(false); actions.copy(current); }}>{i18nT('另存为副本')}</button>
                                {!current.builtin ? <button type="button" onClick={() => { setMenuOpen(false); actions.rename(current); }}>{i18nT('重命名')}</button> : null}
                                <button type="button" onClick={() => { setMenuOpen(false); void actions.exportFile(current); }}>{i18nT('导出文件')}</button>
                                {!current.builtin ? (
                                    <>
                                        <button type="button" onClick={() => { setMenuOpen(false); actions.share(current); }}>{i18nT('分享到创意工坊…')}</button>
                                        <div className="tp-menu-sep" />
                                        <button type="button" className="is-danger" onClick={() => { setMenuOpen(false); actions.remove(current); }}>{i18nT('删除这套')}</button>
                                    </>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                </div>
            </header>

            <div className="tp-tabs" ref={tabsRef} role="tablist">
                {/* 标签名在顶层的 TABS 表里（tm 标记过），在这里翻。 */}
                {TABS.map(t => (
                    <button
                        type="button"
                        key={t.id}
                        role="tab"
                        aria-selected={tab === t.id}
                        className={`tp-tab${tab === t.id ? ' is-on' : ''}`}
                        onClick={() => setTab(t.id)}
                    >{i18nT(t.label)}</button>
                ))}
                <span className="tp-tabs-ink" />
            </div>

            <div className="tp-body">
                <div className="tp-pane" key={tab}>{pages[tab]}</div>
            </div>

            {contextMenu ? <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} /> : null}
            {actions.dialogs}
        </div>
    );
};

export default ThemePanel;
