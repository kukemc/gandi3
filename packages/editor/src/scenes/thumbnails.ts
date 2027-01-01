import {useSyncExternalStore} from 'react';
import {engine} from '@/vm/engine';
import {getScenesSnapshot} from './useScenes';

/**
 * 场景缩略图。
 *
 * 舞台一次只画一个场景，所以别的场景的图只能是「上次离开时的样子」：切走前抓
 * 一张记下来。抓图要同步画一帧再读像素（见 engine.captureStage），几毫秒，所以
 * 只在编辑器切换时抓 —— 脚本切换发生在 _step 里，每次都抓会掉帧，而且抓到的是
 * 游戏中途的画面，不是编辑态。
 *
 * 模块级而不是组件级：场景面板会随 dock 重建面板列表而重挂，图不该跟着丢。
 */

const WIDTH = 160;
const HEIGHT = 120;

/** 切换后等这么久再抓新场景：SVG 皮肤是惰性的，首帧常常还是空白。 */
const SETTLE_MS = 450;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const captured = new Map<string, string>();
/** 没图时用背景造型顶上，按 asset 缓存：encodeDataURI 对位图不便宜。 */
const placeholders = new Map<string, string>();
const listeners = new Set<() => void>();
let installed = false;
let switchedAt = 0;

const announce = (): void => {
    for (const fn of listeners) {
        fn();
    }
};

export const captureCurrent = (): string | null => engine.captureStage(WIDTH, HEIGHT, 'jpeg', false, true);

/**
 * 当前场景的 id，直接问运行时。
 *
 * React 那份快照要等 SCENES_UPDATE 走完一圈事件才更新，而这里的回调有些就在
 * 那圈事件里 —— 问快照可能拿到上一个场景。
 */
const currentSceneId = (): string | null => {
    const scenes = engine.vm.runtime?.scenes;
    if (scenes && typeof scenes.currentId === 'string') {
        return scenes.currentId;
    }
    return getScenesSnapshot().currentId;
};

const remember = (id: string | null | undefined, image: string | null): void => {
    if (!id || !image) {
        return;
    }
    captured.set(id, image);
    announce();
};

const captureInto = (id: string | null | undefined): void => remember(id, captureCurrent());

const install = (): void => {
    if (installed) {
        return;
    }
    installed = true;
    const vm = engine.vm;
    // 旧场景的 target 这时还在舞台上，抓的是它最后的样子。
    vm.on('SCENE_WILL_SWITCH', (e: {from?: string; source?: string} | undefined) => {
        if (e?.source === 'editor' && e.from) {
            captureInto(e.from);
        }
    });
    vm.on('SCENE_SWITCHED', (e: {to?: string; source?: string} | undefined) => {
        const to = e?.to;
        // 脚本 / 绿旗的切换不抓：作品正在跑，抓到的是游戏中途的画面，还要在主线程上
        // 同步画一帧；停下来那一刻由 PROJECT_RUN_STOP 抓。
        if (!to || e?.source !== 'editor') {
            return;
        }
        switchedAt = performance.now();
        window.setTimeout(() => {
            // 这期间又切走了的话，舞台上已经不是它了。
            if (currentSceneId() === to) {
                captureInto(to);
            }
        }, SETTLE_MS);
    });
    // 停下来的那一刻是最像「这个场景长什么样」的画面。切换会先发一次 STOP（旧线程
    // 全清），那一帧多半是空白的，交给上面那个延时抓。
    vm.runtime.on('PROJECT_RUN_STOP', () => {
        if (performance.now() - switchedAt < SETTLE_MS) {
            return;
        }
        captureInto(currentSceneId());
    });
    vm.runtime.on('PROJECT_LOADED', () => {
        captured.clear();
        placeholders.clear();
        announce();
    });
};

/** 该场景的舞台 target：活动场景问运行时，休眠场景在场景记录里。 */
const stageOf = (id: string): Any | null => {
    const runtime = engine.vm.runtime;
    try {
        const scene = runtime.scenes?.get?.(id);
        if (Array.isArray(scene?.targets)) {
            return scene.targets.find((t: Any) => t?.isStage) ?? null;
        }
        // targets 为 null 就是活动场景；没有场景管理器时舞台也只有这一个。
        if (!scene && runtime.scenes && currentSceneId() !== id) {
            return null;
        }
        return runtime.getTargetForStage?.() ?? null;
    } catch {
        return null;
    }
};

const placeholderOf = (id: string): string | null => {
    const stage = stageOf(id);
    const costume = stage?.sprite?.costumes?.[stage.currentCostume];
    const asset = costume?.asset;
    if (!asset || typeof asset.encodeDataURI !== 'function') {
        return null;
    }
    const key: string = asset.assetId ?? costume.md5 ?? '';
    const cached = key ? placeholders.get(key) : undefined;
    if (cached) {
        return cached;
    }
    try {
        const uri: string = asset.encodeDataURI();
        if (key && uri) {
            placeholders.set(key, uri);
        }
        return uri || null;
    } catch {
        return null;
    }
};

/** 有抓到的图就用抓到的，没有就用该场景当前的背景，再没有就 null。 */
export const thumbnailOf = (id: string): string | null =>
    captured.get(id) ?? placeholderOf(id);

/** 复制场景时把源场景的图一并给副本，免得副本卡片先空一阵。 */
export const copyThumbnail = (fromId: string, toId: string): void => {
    const image = captured.get(fromId);
    if (image) {
        captured.set(toId, image);
        announce();
    }
};

/** 面板刚露面时补抓一张当前场景，让它不必等到下一次停止。 */
export const refreshCurrentThumbnail = (): void => {
    install();
    captureInto(currentSceneId());
};

const subscribe = (fn: () => void): (() => void) => {
    install();
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

export const useThumbnail = (id: string): string | null =>
    useSyncExternalStore(subscribe, () => thumbnailOf(id));

/*
 * 一装载就开始听，不等面板第一次露面。
 *
 * 否则面板打开之前的那几次切换全没抓到，打开时一排都是背景占位；抓一张就
 * 几毫秒，而且只在编辑器切换时抓，等着没有意义。
 */
// 推到微任务里：这个模块在引擎单例自己的依赖链上，模块求值顺序一变（嵌入包、播放器换了入口）
// 顶层直接读 engine 就是「初始化之前访问」。微任务在任何场景切换之前就会跑完。
queueMicrotask(install);
