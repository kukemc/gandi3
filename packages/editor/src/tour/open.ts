/**
 * 引导什么时候出现。
 *
 * 开关是 App 的局部状态，设置页够不着，所以和 ui/openSettings 一样走一个事件。
 */

const SEEN_KEY = 'gandi3.tourSeen';
/** 只在横屏且宽高足够时自动弹：手机、竖屏和平板等小窗口放不下。设置里仍可手动打开。 */
const MIN_WIDTH = 1024;
const MIN_HEIGHT = 600;

const listeners = new Set<() => void>();
const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'drop'] as const;

let initial: {previous: boolean; blocked: boolean} | null = null;
let consumed = false;
let interacted = false;

const isPreview = (): boolean => new URLSearchParams(window.location.search).has('tour');
const fitsViewport = (): boolean =>
    window.innerWidth >= MIN_WIDTH && window.innerHeight >= MIN_HEIGHT &&
    window.innerWidth >= window.innerHeight;

const stopTracking = (): void => {
    for (const name of INTERACTION_EVENTS) {
        window.removeEventListener(name, onInteraction, true);
    }
};

function onInteraction(e: Event): void {
    // 编辑器自动触发的点击不算用户操作。
    if (!e.isTrusted) return;
    interacted = true;
    markTourSeen();
}

/**
 * 在编辑器模块求值、写下默认设置和布局之前记录有没有旧数据。
 * 换语言会重挂 App，这一页只记一次。
 */
export const prepareTour = (): void => {
    if (initial) return;
    try {
        const storage = window.localStorage;
        let previous = !!storage.getItem(SEEN_KEY);
        for (let i = 0; !previous && i < storage.length; i++) {
            const key = storage.key(i);
            // 嵌入站点可能共用 localStorage，宿主自己的数据不算编辑器操作记录。
            if (key && /^gandi[23]?[.:_-]/i.test(key)) previous = true;
        }
        initial = {previous, blocked: false};
    } catch {
        initial = {previous: false, blocked: true};
    }
    if (!initial.previous && !initial.blocked && !navigator.webdriver) {
        for (const name of INTERACTION_EVENTS) {
            window.addEventListener(name, onInteraction, true);
        }
    }
};

/**
 * 这一次打开要不要自动弹。
 *
 * 地址带 ?tour 总是弹，方便预览。自动化浏览器不弹：探针都是干净的配置目录，每次都算
 * 第一次来，一层遮罩会让它们的点击全部落空。读不了 localStorage 的（隐私模式）也不弹，
 * 否则每次打开都弹一遍。
 */
export const shouldShowTour = (): boolean => {
    if (isPreview()) return true;
    if (navigator.webdriver || !fitsViewport()) return false;
    prepareTour();
    if (!initial || initial.blocked || initial.previous || consumed || interacted) return false;
    try {
        return !localStorage.getItem(SEEN_KEY);
    } catch {
        return false;
    }
};

export const isAutomaticTour = (): boolean => !isPreview();

/** 等待作品加载期间，用户已经操作过编辑器，或另一个页面已经显示过引导。 */
export const automaticTourInterrupted = (): boolean => {
    if (consumed || interacted) return true;
    try {
        return !!localStorage.getItem(SEEN_KEY);
    } catch {
        return true;
    }
};

/** 显示出来就记住，包括没点关闭就刷新或离开页面；完成、跳过和直接关闭也不再弹。 */
export function markTourSeen(): boolean {
    consumed = true;
    stopTracking();
    try {
        localStorage.setItem(SEEN_KEY, '1');
        return true;
    } catch {
        // 记不住也不影响使用
        return false;
    }
}

/** 真正显示前再看一次窗口和记录；保存不了就不自动弹，免得下次又弹。 */
export const beginAutomaticTour = (): boolean => {
    if (!shouldShowTour()) {
        stopTracking();
        return false;
    }
    return markTourSeen();
};

export const openTour = (): void => {
    for (const fn of [...listeners]) {
        fn();
    }
};

export const onOpenTour = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};
