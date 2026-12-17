/**
 * 造型编辑器三块侧栏的展开状态。
 *
 * 左边的图层抽屉、右边的属性栏、下面的序列帧 —— 三块**默认都收起**：一打开画板
 * 就该是一整块画布，三边只留把手，要用哪块点开哪块。桌面上这样最清爽，手机上更是
 * 必须如此，否则一屏里画布只剩中间巴掌大一块。
 *
 * 用户点过把手之后就记住他的选择，跨会话、跨作品都留着 —— 这是「这个人习惯怎么
 * 用」，不是作品的内容，所以存 localStorage，不进 VM（写进作品会把它标成已修改，
 * 还会让别人打开时看到你的布局）。
 */

const KEY = 'paint2.sidePanels';

export interface SidePanels {
    /** 左边的图层 / 组件抽屉。 */
    layers: boolean;
    /** 右边的属性栏是否固定，自动展开只在各画板内生效。 */
    propsPinned: boolean;
    /** 底下的序列帧。 */
    frames: boolean;
}

const DEFAULTS: SidePanels = {layers: false, propsPinned: false, frames: false};

const read = (): SidePanels => {
    try {
        const raw = window.localStorage.getItem(KEY);
        if (raw === null) {
            return {...DEFAULTS};
        }
        const got = JSON.parse(raw) as Partial<SidePanels> | null;
        // 旧版 props 也会记下自动展开，不能把它当成用户固定过。
        return {
            layers: got?.layers === true,
            propsPinned: got?.propsPinned === true,
            frames: got?.frames === true
        };
    } catch {
        // 隐私模式 / 存储被禁 / 坏 JSON：记不住而已，不该把画板炸掉。
        return {...DEFAULTS};
    }
};

/*
 * 缓存一份快照给 useSyncExternalStore。
 *
 * 它要求同样的状态必须返回**同一个对象**，每次现读现 parse 会返回新对象，
 * React 认为状态一直在变，于是无限重渲染。
 */
let snapshot: SidePanels = read();
const listeners = new Set<() => void>();

export const sidePanels = (): SidePanels => snapshot;

export const onSidePanelsChanged = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

export const setSidePanel = (which: keyof SidePanels, open: boolean): void => {
    if (snapshot[which] === open) {
        return;
    }
    snapshot = {...snapshot, [which]: open};
    try {
        // Another open editor may have changed a different panel since we loaded.
        const latest = {...read(), [which]: open};
        window.localStorage.setItem(KEY, JSON.stringify(latest));
        snapshot = latest;
    } catch {
        // 写不进去就只在这次会话里生效。
    }
    listeners.forEach(fn => fn());
};
