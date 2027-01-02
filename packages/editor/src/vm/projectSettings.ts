import {engine} from './engine';
import {applyHqToCanvasExtensions} from './canvasExtensionHq';
import {setEnhancedBlocksSource} from '@/blocks/enhancedBlocks';

/**
 * 作品自己的设置：帧率、克隆体上限、加速、编译、高清、围栏、插值。
 *
 * 和 `src/settings.ts` 的区别是**跟着谁走**：那一份是这台机器上这个人的偏好（语言、
 * 主题、快捷键），换一个作品还是那样；这一份是作品的一部分，跟着作品走 —— 别人打开
 * 同一个作品，帧率和克隆体上限必须还是作者定的那些，否则同一份代码在两个人手里跑出
 * 两种结果。
 *
 * 存在哪：运行期把它们全部显式写进入口场景舞台上的一条配置注释里（TurboWarp 那套格式），
 * 连等于默认值的项也写明，见 `scratch-vm` 的 `generateProjectOptions`。这样默认值随版本变化时
 * 作品也不丢设置；这里不自己存，只是把 VM 上分散的几个开关收成一份。
 */

export interface ProjectSettings {
    rendererPreference: 'webgpu' | 'webgl';
    /** 每秒跑多少帧。新作品 60；从原版 Scratch / Gandi 2 导入的作品保持 30。 */
    framerate: number;
    /** 每个场景最多几个克隆体。Infinity = 不限。 */
    maxClones: number;
    /** 加速模式：不等屏幕刷新，一帧里尽量多跑。 */
    turbo: boolean;
    /** 编译模式：脚本编译成 JavaScript 再跑。 */
    compiled: boolean;
    /**
     * 高清画布：「高级画笔」这类扩展自己开的画布按屏幕分辨率开，而不是和舞台一样大。
     *
     * 自带的画笔不看它，总是高清的。新作品默认开；以前的作品可能按像素读写画布，照它自己存的来。
     */
    hq: boolean;
    /** 角色围栏：角色不能整个跑到舞台外面。默认关，开了就是原版那种手感。 */
    fencing: boolean;
    /** 动画插值：帧与帧之间补出中间位置，低帧率下看着顺。 */
    interpolation: boolean;
    /**
     * 原版增强：积木栏里给不给补全的核心积木（见 docs/features/core-blocks.md）。
     * 用到它们的作品原版 Scratch 打不开，所以是作品的设置，默认关。
     */
    enhancedBlocks: boolean;
}

type Listener = (now: ProjectSettings) => void;
const listeners = new Set<Listener>();

/* VM 上这几样散在不同地方，类型也没导出，统一走一个宽松别名（和 debug/budget.ts 一样）。 */
type Any = any;
const vm = (): Any => engine.vm as Any;

/** 读一份当前值。每次现读 VM，不留副本 —— 积木也能改这些，副本会过时。 */
export const readProjectSettings = (): ProjectSettings => {
    const runtime = vm().runtime;
    const options = runtime.runtimeOptions || {};
    return {
        rendererPreference: runtime.rendererPreference === 'webgl' ? 'webgl' : 'webgpu',
        framerate: runtime.frameLoop?.framerate ?? 30,
        maxClones: typeof options.maxClones === 'number' ? options.maxClones : 300,
        turbo: Boolean(runtime.turboMode),
        compiled: Boolean(runtime.compilerOptions?.enabled),
        hq: Boolean(runtime.renderer?.useHighQualityRender),
        fencing: Boolean(options.fencing),
        interpolation: Boolean(runtime.interpolationEnabled),
        enhancedBlocks: Boolean(runtime.enhancedBlocks)
    };
};

// 积木那边（积木栏、下拉）问「原版增强开着吗」时来这里读 —— 它们够不着 engine（会成环）
setEnhancedBlocksSource(() => Boolean(vm().runtime.enhancedBlocks));

const announce = (): void => {
    const now = readProjectSettings();
    for (const fn of [...listeners]) {
        fn(now);
    }
};

/** 这几样任何一样变了就叫一声（设置面板改的、积木改的、打开作品带来的，都算）。 */
export const onProjectSettingsChanged = (fn: Listener): (() => void) => {
    listeners.add(fn);
    if (listeners.size === 1) {
        for (const ev of EVENTS) {
            vm().on(ev, announce);
        }
    }
    return () => {
        listeners.delete(fn);
        if (listeners.size === 0) {
            for (const ev of EVENTS) {
                vm().off(ev, announce);
            }
        }
    };
};

const EVENTS = [
    'FRAMERATE_CHANGED',
    'RUNTIME_OPTIONS_CHANGED',
    'COMPILER_OPTIONS_CHANGED',
    'INTERPOLATION_CHANGED',
    'ENHANCED_BLOCKS_CHANGED',
    'TURBO_MODE_ON',
    'TURBO_MODE_OFF',
    'PROJECT_LOADED'
];

/** 改一样。名字和 ProjectSettings 的字段一一对应。 */
export const setProjectSetting = <K extends keyof ProjectSettings>(key: K, value: ProjectSettings[K]): void => {
    const machine = vm();
    switch (key) {
    case 'rendererPreference':
        machine.runtime.setRendererPreference(value);
        break;
    case 'framerate':
        // 0 = 不限：跟着屏幕刷新率跑，见 scratch-vm tw-frame-loop
        machine.setFramerate(Number(value) === 0 ? 0 : Math.max(1, Math.min(250, Number(value) || 30)));
        break;
    case 'maxClones':
        machine.setRuntimeOptions({maxClones: Number(value)});
        break;
    case 'fencing':
        machine.setRuntimeOptions({fencing: Boolean(value)});
        break;
    case 'turbo':
        engine.setTurbo(Boolean(value));
        break;
    case 'compiled':
        engine.setCompiled(Boolean(value));
        break;
    case 'hq':
        machine.renderer?.setUseHighQualityRender(Boolean(value));
        // 扩展自己那张底图不归渲染器管，得单独说一声（见 canvasExtensionHq）
        applyHqToCanvasExtensions(machine, Boolean(value));
        break;
    case 'interpolation':
        machine.setInterpolation(Boolean(value));
        break;
    case 'enhancedBlocks':
        machine.runtime.setEnhancedBlocks(Boolean(value));
        break;
    default:
        return;
    }
    /*
     * 立刻写回作品里那条配置注释。
     *
     * 保存时（saveToFile）本来也会写一次，这里再写一次是为了两件事：作品被标成「改过了」，
     * 以及这一刻的设置就是作品的内容 —— 中途换个方式导出、或者别处读这份作品，拿到的都对。
     * 舞台还没建好时跳过：注释是挂在舞台上的。
     */
    if (machine.runtime?.getTargetForStage?.()) {
        machine.storeProjectOptions?.();
    }
    announce();
};

/** 新作品的帧率。彻底离开原版的 30 —— 但只对新作品，导入的老作品按它自己写的来。 */
export const NEW_PROJECT_FRAMERATE = 60;
/** 原版 Scratch 和 Gandi 2 的作品没有写帧率，就按它们本来的 30 跑。 */
export const LEGACY_FRAMERATE = 30;
