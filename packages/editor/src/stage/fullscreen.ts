/**
 * Whether the stage is filling the window.
 *
 * It is a mode of the editor rather than a property of the panel, because two
 * things outside the panel need to know: the stage's own input, which drags
 * sprites in the editor and must not in full screen, and anything that wants
 * to stay out of the way while the stage is covering the window.
 *
 * Not the browser's full screen.  2.0 covers the window itself, and the
 * difference is not cosmetic: the browser's leaves the page laid out for a
 * window it no longer occupies, so the stage was scaled up from the panel's
 * few hundred pixels and looked it.  This way the stage is simply given the
 * window, and can be drawn at the size it is shown.
 */

const listeners = new Set<() => void>();
let on = false;

export const onStageFullscreenChanged = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

export const isStageFullscreen = (): boolean => on;

/**
 * 根元素上的标记，给 CSS 用。
 *
 * 全屏是 `position: fixed` 铺满窗口的，而**带 backdrop-filter 的祖先会替 fixed
 * 定位造一个新的包含块** —— 主题里「浮窗透明」调到 1 以下时浮窗就带上了毛玻璃，
 * 舞台又正好住在一扇浮窗里，于是「全屏」被关进那扇小窗里，看上去像是坏了。
 *
 * 所以全屏期间把浮窗的模糊摘掉（见 theme.css）。挡在全屏层后面的浮窗本来也看不见，
 * 摘掉没有视觉代价。
 */
const FLAG = 'stageFull';

export const setStageFullscreen = (next: boolean): void => {
    if (on === next) {
        return;
    }
    on = next;
    const root = typeof document === 'undefined' ? null : document.documentElement;
    if (root) {
        if (next) {
            root.dataset[FLAG] = '';
        } else {
            delete root.dataset[FLAG];
        }
    }
    for (const fn of [...listeners]) {
        fn();
    }
};

// 嵌在别人页面里的播放器（player/mount.tsx）：没有编辑器，整页都是在玩。
let playerOnly = false;

export const markPlayerOnly = (): void => {
    playerOnly = true;
};

/** 是不是嵌在别人页面里的播放器（没有编辑器）。舞台缓冲的像素预算按它分档，见 vm/engine.ts。 */
export const isPlayerOnly = (): boolean => playerOnly;

/**
 * Whether a sprite can be picked up and moved by dragging it on the stage.
 *
 * In the editor any sprite can be, because moving one is how you place it.  In
 * full screen, and in the embedded player, the project is being played rather
 * than built, so only the sprites the project itself marked draggable can be
 * moved -- which is what "set drag mode" is for, and what 2.0 does
 * (containers/stage.jsx:414).
 */
export const useEditorDragStyle = (): boolean => !on && !playerOnly;
