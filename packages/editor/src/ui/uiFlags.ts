/**
 * 把几条「影响整个编辑器」的设置挂到 <html> 上，让 CSS 也能读到。
 *
 * 有些行为写在纯 CSS 里（折叠面板的 `:hover` 展开、扩展库卡片的动效），既不经过
 * React 也不经过任何组件的 props。要让一个设置管住它们，最省事也最不容易漏的办法
 * 就是在根元素上立一面旗子，CSS 自己去看：规则写成
 * `html:not([data-hover-expand="off"]) .xxx:hover { … }`，关掉就整条不生效。
 *
 * 只有「不是默认值」的时候才写属性（hoverExpand 默认开、reducedEffects 默认关）：
 * 默认那一档不该在 DOM 上留痕迹，选择器也就不用为它多绕一层。
 */
import {getSettings, onSettingsChanged, type Settings} from '@/settings';
import {setThemePanelOpacity} from '@/themes/apply';

/*
 * 没有悬停的设备（平板、手机）上「靠近自动展开」一律当作关。
 *
 * 触屏浏览器点一下之后会把 :hover 留在那个元素上（粘滞悬停），于是点一下工具、点一下
 * 折叠的积木栏，悬停才该出现的菜单就弹出来不收了。关掉之后这些地方都走各自的「点一下
 * 展开」那条路。接了鼠标的触屏电脑主指针是鼠标，不受影响。
 */
const noHover = typeof window.matchMedia === 'function' ? window.matchMedia('(hover: none)') : null;

const apply = (s: Settings): void => {
    const root = document.documentElement;
    setThemePanelOpacity(s.panelOpacity);
    if (s.hoverExpand && !noHover?.matches) {
        root.removeAttribute('data-hover-expand');
    } else {
        root.setAttribute('data-hover-expand', 'off');
    }
    if (s.reducedEffects) {
        root.setAttribute('data-reduced-effects', 'on');
    } else {
        root.removeAttribute('data-reduced-effects');
    }
    // 文件图标的单色模式：树里的文件夹是 CSS 画的，也要跟着变
    if (s.fileIcons === 'mono') {
        root.setAttribute('data-file-icons', 'mono');
    } else {
        root.removeAttribute('data-file-icons');
    }
};

/**
 * 点了折叠按钮之后，鼠标还停在它上面：别让「靠近自动展开」把刚折起来的面板立刻又顶开。
 *
 * 折叠按钮就在面板边上，悬停展开（纯 CSS 的 `:hover`）一碰就开，结果是点一下没反应，
 * 要把鼠标移开才折得起来。这里在根上立一面旗子，CSS 里的悬停展开规则都带
 * `:not([data-hover-hold])`；指针离开这颗按钮就摘掉，之后碰一下边上照常展开。
 * @param from 被点的那颗折叠按钮
 */
export const holdHoverUntilLeave = (from: Element | null): void => {
    if (!from) {
        return;
    }
    const root = document.documentElement;
    root.setAttribute('data-hover-hold', 'on');
    const release = (e: PointerEvent): void => {
        if (e.target instanceof Node && from.contains(e.target)) {
            return;
        }
        root.removeAttribute('data-hover-hold');
        window.removeEventListener('pointermove', release, true);
    };
    window.addEventListener('pointermove', release, true);
};

/** 装一次就好，之后设置一改就跟着改。 */
export const installUiFlags = (): void => {
    apply(getSettings());
    onSettingsChanged(apply);
    noHover?.addEventListener?.('change', () => apply(getSettings()));
};
