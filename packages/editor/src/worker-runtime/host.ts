/**
 * Worker 原型里 VM + 渲染器的最小装配（主线程对照组和 Worker 里用同一份，比较才公平）。
 *
 * 照 runner/main.ts 的独立舞台抄的最小子集：VM、渲染器、资源存储。刻意不接的：
 * - 音频引擎：AudioContext 只在主线程有，远程音频代理这次只设计不实现（见报告）。
 * - cacheBuiltinAssets / installGandiAssetTypes / ccwAPI：它们 import 了 i18n、站点配置，
 *   会把 localStorage、window.GandiEditorHost 一路带进 Worker；原型作品用不到。
 *
 * BitmapAdapter 必须接：load-costume 的位图路径没有它直接拒绝（即使不需要放大）。它只在 bitmapResolution 1
 * 的老位图放大时 createElement('canvas')，垫片给的是 OffscreenCanvas。
 *
 * 原型用，默认不加载：只有 worker-runtime/proto.html 引它。
 */
import '../uuidShim';
import {Buffer} from 'buffer';
import VM from 'scratch-vm';
import {numericPool} from './numericPool';
import Renderer from 'scratch-render';
import ScratchStorage from 'scratch-storage';
import svgRenderer from 'scratch-svg-renderer';
import {useNativeFetch} from '@/vm/fetchTool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

(globalThis as unknown as {Buffer: typeof Buffer}).Buffer ??= Buffer;

export type HostMessage =
    | {type: 'ready'; loadMs: number; targets: string[]}
    | {type: 'stats'; steps: number; stepMs: number; maxStep: number; secs: number}
    | {type: 'keys'; value: number}
    | {type: 'error'; message: string};

export interface BootOptions {
    canvas: HTMLCanvasElement | OffscreenCanvas;
    bytes: ArrayBuffer;
    emit: (msg: HostMessage) => void;
    afterStep?: () => void;
}

export interface Host {
    vm: Any;
    greenFlag: () => void;
    stopAll: () => void;
    postIO: (device: string, data: unknown) => void;
}

export const bootRuntime = async ({canvas, bytes, emit, afterStep}: BootOptions): Promise<Host> => {
    const t0 = performance.now();
    const vm: Any = new VM();
    vm.runtime.numericWorkers = numericPool();
    vm.setCompilerOptions({enabled: true, warpTimer: true});
    const storage: Any = new ScratchStorage();
    useNativeFetch(storage);
    vm.attachStorage(storage);
    vm.attachV2BitmapAdapter(new svgRenderer.BitmapAdapter());

    const renderer: Any = Renderer.forProject(canvas);
    renderer.setLayerGroupOrdering(['background', 'video', 'pen', 'sprite']);
    vm.attachRenderer(renderer);
    renderer.setStageSize(-240, 240, -180, 180);
    renderer.resize(480, 360);

    await vm.loadProject(bytes);
    await renderer.engine.ready;
    // sb3 里的 gandi.configs.framerate 不归 VM 读（编辑器 Engine 读），这里直接定 60
    vm.setFramerate(60);
    vm.start();

    // 每步计时 + 按键计数器变化回报（测输入延迟：按键送进 VM → 「当按下空格」那一步跑完 → 回报）
    const rt = vm.runtime;
    const step = rt._step;
    let steps = 0;
    let stepMs = 0;
    let maxStep = 0;
    let windowStart = performance.now();
    let lastKeys = 0;
    rt._step = function (this: Any, ...args: Any[]) {
        const s = performance.now();
        try {
            return step.apply(this, args);
        } finally {
            afterStep?.();
            const dt = performance.now() - s;
            steps++;
            stepMs += dt;
            if (dt > maxStep) maxStep = dt;
            const keys = Number(rt.getTargetForStage()?.variables?.keysid?.value) || 0;
            if (keys !== lastKeys) {
                lastKeys = keys;
                emit({type: 'keys', value: keys});
            }
        }
    };
    setInterval(() => {
        const now = performance.now();
        emit({type: 'stats', steps, stepMs, maxStep, secs: (now - windowStart) / 1000});
        steps = 0;
        stepMs = 0;
        maxStep = 0;
        windowStart = now;
    }, 1000);

    emit({type: 'ready', loadMs: performance.now() - t0, targets: rt.targets.map((t: Any) => t.id)});
    return {
        vm,
        greenFlag: () => vm.greenFlag(),
        stopAll: () => vm.stopAll(),
        postIO: (device, data) => vm.postIOData(device, data)
    };
};
