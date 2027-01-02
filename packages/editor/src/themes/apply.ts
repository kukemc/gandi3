/**
 * 把一套主题落到页面上。
 *
 * 全部走根元素的行内样式：`--g-*` 一条条 setProperty 上去，行内的优先级压过
 * theme.css 里 `:root[data-theme]` 那两块，所以整张样式表一处不改就跟着变了；
 * 不经过 React。自定义 CSS 注成一个 <style>，字体地址注成一个 <link>。
 *
 * 画布和 Blockly 读不到 CSS，它们订阅这里的「应用了」事件（onThemeApplied）自己
 * 重画；`revision` 每应用一次加一，缓存按它失效。
 */

import {syncBgFollow} from './bgFollow';
import {cachedImageURL, resolveImageURL} from './assets';
import {cssVariables, ThemeDoc} from './model';
import {BLOCKS_THEME_VARS} from './blocksContract';
import {updateColorMixCompat} from './colorMixCompat';
import {normalizePanelOpacity} from './panelOpacity';

type Listener = (doc: ThemeDoc, revision: number) => void;

let revision = 0;
let current: ThemeDoc | null = null;
const listeners = new Set<Listener>();
let written = new Set<string>();
let switchTimer = 0;

export const themeRevision = (): number => revision;
export const appliedTheme = (): ThemeDoc | null => current;

/** 每次应用完叫一声。返回取消订阅的函数。 */
export const onThemeApplied = (fn: Listener): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

const writeVars = (root: HTMLElement, vars: Record<string, string>): void => {
    const next = new Set<string>();
    for (const name of Object.keys(vars)) {
        root.style.setProperty(name, vars[name]);
        next.add(name);
    }
    for (const name of written) {
        if (!next.has(name)) {
            root.style.removeProperty(name);
        }
    }
    written = next;
};

const CSS_ID = 'g3-theme-css';
const FONT_ID = 'g3-theme-font';

/**
 * 主题挑的字体要真的在。
 *
 * 挑的可能是用户上传的（存在 IndexedDB 里，得注册回 `document.fonts`），也可能是
 * 要现下的 —— 光把名字写进 `--g-blocks-font` 的话，积木上出现的是回退字体，而用户
 * 明明选过了。字体那套在 paint2 的模型里，动态引进来，别把它挂到启动路径上。
 * @param doc 正在应用的主题。
 */
const ensureThemeFonts = (doc: ThemeDoc): void => {
    const names = [doc.fonts.blocks, doc.fonts.ui, doc.fonts.mono]
        .map(v => (v || '').split(',')[0].trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    if (names.length === 0) {
        return;
    }
    void import('@/paint2/model/fonts').then(async fonts => {
        await fonts.restoreFonts();
        await Promise.all(names.map(name => fonts.ensureFont(name)));
    }).catch(() => {
        // 字体没装上不该影响主题的其它部分，回退字体照样能看。
    });
};

const applyCustomCss = (css: string): void => {
    let el = document.getElementById(CSS_ID) as HTMLStyleElement | null;
    if (!css.trim()) {
        el?.remove();
        return;
    }
    if (!el) {
        el = document.createElement('style');
        el.id = CSS_ID;
        document.head.appendChild(el);
    }
    if (el.textContent !== css) {
        el.textContent = css;
    }
};

const applyFontLink = (url: string | null): void => {
    let el = document.getElementById(FONT_ID) as HTMLLinkElement | null;
    if (!url) {
        el?.remove();
        return;
    }
    if (!el) {
        el = document.createElement('link');
        el.id = FONT_ID;
        el.rel = 'stylesheet';
        document.head.appendChild(el);
    }
    if (el.href !== url) {
        el.href = url;
    }
};

/**
 * 整套切换时给外壳一段交叉淡入淡出（theme.css 里 .theme-switching 那条）。
 * 先挂类再改变量，过渡看的是改完之后的样式，所以这个顺序才有动画。
 */
const crossfade = (root: HTMLElement): void => {
    root.classList.add('theme-switching');
    window.clearTimeout(switchTimer);
    switchTimer = window.setTimeout(() => root.classList.remove('theme-switching'), 340);
};

export interface ApplyOptions {
    /** 整套换：外壳淡入淡出。拖滑块时不要。 */
    crossfade?: boolean;
}

/*
 * 主题写到哪个元素上。编辑器是整页的，写 <html>；播放器嵌在别人的页面里，只写它自己的根，
 * 不动宿主页面的 <html>（宿主自己也靠 theme 属性换肤）。
 */
let themeRoot: HTMLElement | null = null;
export const setThemeRoot = (el: HTMLElement | null): void => {
    themeRoot = el;
};

// Only the editor installs this personal preference; standalone players keep their own theme.
let panelOpacity: number | null = null;
export const setThemePanelOpacity = (value: unknown): void => {
    const next = normalizePanelOpacity(value);
    if (next === panelOpacity) return;
    panelOpacity = next;
    if (current) applyTheme(current);
};

export const applyTheme = (doc: ThemeDoc, options: ApplyOptions = {}): void => {
    const root = themeRoot ?? document.documentElement;
    const ownsPage = root === document.documentElement;
    const ref = doc.background?.image ?? null;
    const url = ref ? cachedImageURL(ref) : null;
    if (options.crossfade) {
        crossfade(root);
    }
    writeVars(root, {...BLOCKS_THEME_VARS, ...cssVariables(doc, url, panelOpacity)});
    root.dataset.theme = doc.base;
    // gandi-blocks 有一条规则按裸的 theme 属性分叉，一并写上。只写在自己的页面上。
    if (ownsPage) root.setAttribute('theme', doc.base);
    root.style.colorScheme = doc.base;
    // 积木配色：积木上的颜色由 blocks/colours 交给积木库，这里只给样式表一个钩子
    //（高对比度下把积木上的白色箭头图标换成黑色，见 theme.css）。
    if (doc.blockPalette && doc.blockPalette !== 'default') {
        root.dataset.blockPalette = doc.blockPalette;
    } else {
        delete root.dataset.blockPalette;
    }
    if (ref && doc.background) {
        root.dataset.bg = doc.background.target;
    } else {
        delete root.dataset.bg;
    }
    // 跟随镜头只在「只在工作区」铺图时有效（见 themes/bgFollow.ts）
    const follow = !!(ref && doc.background?.follow && doc.background.target === 'workspace');
    if (follow) {
        root.dataset.bgFollow = 'on';
    } else {
        delete root.dataset.bgFollow;
    }
    syncBgFollow(root, follow ? url : null);
    // 浮窗透明：低于 1 挂上 glass，theme.css 里浮窗改按 --g-float-* 那几条画。
    if ((doc.shape.floatAlpha ?? 1) < 0.999 && panelOpacity !== 100) {
        root.dataset.float = 'glass';
    } else {
        delete root.dataset.float;
    }
    // 毛玻璃调到 0：blur(0) 也算 backdrop-filter，照样让整页文字退成灰度，常驻的那几层要整条拿掉。
    if ((doc.shape.blur ?? 1) <= 0) {
        root.dataset.blur = 'off';
    } else {
        delete root.dataset.blur;
    }
    // 自定义 CSS、字体链接都是整页生效的，嵌在别人页面里（播放器）时不装。
    if (ownsPage) {
        applyCustomCss(doc.css);
        applyFontLink(doc.fonts.url);
    }
    ensureThemeFonts(doc);
    current = doc;
    updateColorMixCompat(root);
    revision++;
    for (const fn of [...listeners]) {
        try {
            fn(doc, revision);
        } catch (err) {
            console.warn('[theme] 订阅者出错', err);
        }
    }
    if (ref && !url) {
        // 图在 IndexedDB 里，读出来再补写那一条；中途换了主题就作废。
        resolveImageURL(ref).then(resolved => {
            if (resolved && current === doc) {
                root.style.setProperty('--g-bg-image', `url("${resolved.replace(/"/g, '%22')}")`);
            }
        });
    }
};
