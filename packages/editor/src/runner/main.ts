/**
 * 后台舞台（runner.html）：编辑器放在屏幕外的同源 iframe 里的一台独立 VM，给 AI 跑作品、读状态、截图用，
 * 不碰用户正在用的舞台。设计见 docs/collaboration/ai-mcp-design.md §8.2。
 *
 * - 只有 VM、渲染器、资源存储和扩展装载，没有积木区和编辑界面。
 * - 同源、不加 sandbox：iframe 只隔离运行状态（VM、克隆、计时、扩展实例、输入），不做安全隔离 ——
 *   里面跑的就是这个作品本身，它的扩展编辑器打开作品时已经装过了。
 * - 默认静音：不接音频引擎，声音积木什么都不做。
 * - 时间只在单步时走：逐帧推进复用编辑器同一份 runProject（agent/runner.ts），结果可复现。
 * - 只听父窗口（同源）发来的固定指令，见 protocol.ts。
 */
import '../uuidShim';
// 站点配置（扩展服务、素材站）要在读它的模块求值之前就位，见 siteConfig.ts
import './siteConfig';
import {Buffer} from 'buffer';

(globalThis as unknown as {Buffer: typeof Buffer}).Buffer ??= Buffer;

import VM from 'scratch-vm';
import Renderer from 'scratch-render';
import ScratchStorage from 'scratch-storage';
import svgRenderer from 'scratch-svg-renderer';
import {cacheBuiltinAssets} from '@/vm/builtin';
import {GANDI_ASSET_HOST, gandiAssetUrl, md5ext, scratchAssetUrl} from '@/vm/assetHosts';
import {useNativeFetch} from '@/vm/fetchTool';
import {installGandiAssetTypes} from '@/vm/gandiAssets';
import {installCompileProfiles} from '@/vm/compileProfiles';
import {installQuestionCarrier} from '@/vm/question';
import {installOwnEngineBundles} from '@/vm/engineBundles';
import {loadExtensionServices} from '@/extensions/services';
import {makeCcwAPI} from '@/vm/ccwApi';
import {evaluateAssertion, readState, runProject, readLogs, installRunnerDiagnostics,
    resetRunnerDiagnostics, applyRunnerProjectOptions} from '@/agent/runner';
import {runSceneAction, withSceneForeground} from '@/agent/sceneRuntime';
import type {RunnerMessage, RunnerReply, RunnerRequest} from './protocol';
import {waitForSkins as warmSkins} from './skins';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const vm: Any = new VM();
// 开发时让探针能直接看后台舞台里的 VM（扩展内部状态只在这份 VM 里）；发布版不挂
if (import.meta.env.DEV) (window as Any).__runnerVm = vm;
installRunnerDiagnostics(vm, window);
vm.setCompilerOptions({enabled: true, warpTimer: true});
/*
 * 扩展装载时要的东西和编辑器那台 VM 一样，要在装任何扩展之前挂好：
 * - QUESTION 监听器：高级数据结构（moreDataTypes）这类社区扩展在构造函数里从最后一个 QUESTION 监听器上偷 VM，
 *   这台 VM 没有它，构造当场抛「e is not a function」，扩展装不上，脚本编译报 IR: Unknown input（#831）。
 * - 引擎三件套装这份编辑器自己带的包，不照作品里记的别处地址（和编辑器同一条规则，见 vm/engineBundles）。
 */
installQuestionCarrier(vm);
installOwnEngineBundles(vm);
installCompileProfiles(vm);
const storage: Any = new ScratchStorage();
useNativeFetch(storage);
cacheBuiltinAssets(storage);
const imageAndSound = [storage.AssetType.ImageVector, storage.AssetType.ImageBitmap, storage.AssetType.Sound];
if (GANDI_ASSET_HOST) storage.addWebStore(imageAndSound, (asset: Any) => gandiAssetUrl(md5ext(asset)));
storage.addWebStore(imageAndSound, (asset: Any) => scratchAssetUrl(md5ext(asset)));
const gandiTypes = installGandiAssetTypes(storage);
// 「动态资源」那块积木只许从这个站点加载图片（scratch-vm gandi_async_asset.js），没配置就不加载
if (GANDI_ASSET_HOST) storage.projectAssetCDNHost = GANDI_ASSET_HOST;
vm.attachStorage(storage);
vm.runtime.gandi.supportedAssetTypes = gandiTypes;
vm.attachV2BitmapAdapter(new svgRenderer.BitmapAdapter());
vm.setCCWAPI(makeCcwAPI(vm));

const canvas = document.createElement('canvas');
canvas.width = 480;
canvas.height = 360;
canvas.style.width = '100%';
canvas.style.height = '100%';
document.getElementById('stage')?.appendChild(canvas);
const renderer: Any = Renderer.forProject(canvas);
renderer.setLayerGroupOrdering(['background', 'video', 'pen', 'sprite']);
vm.attachRenderer(renderer);
vm.start();
vm.setCompatibilityMode(true);

const applyStageSize = (): void => {
    const width = vm.runtime.stageWidth ?? 480;
    const height = vm.runtime.stageHeight ?? 360;
    renderer.setStageSize(-width / 2, width / 2, -height / 2, height / 2);
    renderer.resize(width, height);
    const host = document.getElementById('stage');
    if (host) {
        host.style.width = `${width}px`;
        host.style.height = `${height}px`;
    }
};

/*
 * 皮肤是懒加载的：一张造型要先被画一次（「要贴图」），才开始把 SVG 交给浏览器栅格化，栅格化还是异步的。
 * 后台舞台没人每帧在画，所以截图前自己画几遍、等看得见的角色的造型都装好（有上限，装不上也照截）。
 */
let progress = (_phase: string, _pendingSkins?: number): void => {};
const waitForSkins = (limitMs = 3000): Promise<boolean> => warmSkins(vm, renderer, limitMs,
    pending => progress('skins', pending));

/** 截此刻的舞台：画和读必须在同一个任务里（画布没开 preserveDrawingBuffer）。 */
const screenshot = async (width: number, height: number, format: 'png' | 'jpeg' = 'png'): Promise<{image: string; width: number; height: number;
    complete: boolean}> => {
    const w = Math.min(Math.max(Math.round(width), 60), 960);
    const h = Math.min(Math.max(Math.round(height), 45), 720);
    const complete = await waitForSkins();
    renderer.dirty = true;
    renderer.draw();
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) throw Object.assign(new Error('Could not capture the background stage'), {code: 'E_NO_STAGE'});
    ctx.drawImage(renderer.canvas, 0, 0, w, h);
    return {image: off.toDataURL(`image/${format}`, 0.85), width: w, height: h, complete};
};

/** 截一个不一定是前台的场景：临时换成前台、截完还原，见 withSceneForeground。 */
const screenshotScene = async (ref: string, width: number, height: number, format: 'png' | 'jpeg' | undefined) => {
    const {value, ...describe} = await withSceneForeground(vm, ref, () => screenshot(width, height, format));
    return {...value, ...describe};
};

import {importAddon} from '@/agent/addonSession';

const handle = async (request: RunnerRequest): Promise<unknown> => {
    switch (request.op) {
    case 'load': {
        vm.stopAll();
        resetRunnerDiagnostics(vm);
        // 官方扩展服务：作品里有这类扩展时 VM 自己去拉（必须同步写入服务列表，否则 loadProject 里
        // needsGandiExtensionServices 会因为列表仍为空而直接跳过拉取，#639）
        void loadExtensionServices(vm.extensionManager).catch(() => undefined);
        progress('project-load');
        await vm.loadProject(request.sb3);
        await renderer.engine.ready;
        if (request.addon) {
            const {source, uploaded} = request.addon;
            const instance = uploaded ?
                (await vm.extensionManager.readDevelopmentExtension(() => importAddon(source))).instance :
                new (await importAddon(source)).default(vm.runtime);
            if (instance.getInfo().id !== request.addon.id) throw Error('DevKit ID mismatch');
            vm.extensionManager.registerExtension(request.addon.id, instance, true);
        }
        const settings = applyRunnerProjectOptions(vm, request.options);
        progress('stage-size');
        applyStageSize();
        // 刚装好的作品不跑：等 run 指令（帧循环照常开着，但暂停）
        vm.runtime.setPaused?.(true);
        /*
         * 预热：先把脚本编译好、把看得见的造型栅格化并上传成纹理，再告诉编辑器「装好了」。
         * 不预热的话这些活全落在 run 的头几帧里，大素材的作品一帧几百毫秒，看上去像卡死。
         */
        const warmStart = performance.now();
        progress('compile');
        try { vm.runtime.precompile?.(); } catch { /* 编不过的脚本留给运行时报 */ }
        const skinsReady = await waitForSkins(15000);
        return {targets: vm.runtime.targets.filter((t: Any) => t.isOriginal).length,
            stage: {width: vm.runtime.stageWidth ?? 480, height: vm.runtime.stageHeight ?? 360},
            settings, warmMs: Math.round(performance.now() - warmStart), skinsReady};
    }
    case 'run': return runProject(vm, request.options);
    case 'state': return readState(vm, request.query);
    case 'logs': return readLogs(vm, request.query, 'background');
    case 'assert': {
        const results = request.checks.map(check => evaluateAssertion(vm, String(check)));
        return {passed: results.filter(item => item.pass).length, failed: results.filter(item => !item.pass).length, results};
    }
    case 'screenshot': return request.scene === undefined ? screenshot(request.width, request.height, request.format) :
        screenshotScene(request.scene, request.width, request.height, request.format);
    case 'scene': return runSceneAction(vm, request.args);
    case 'stop':
        vm.stopAll();
        return {stopped: true};
    default:
        throw Object.assign(new Error('Unknown runner command'), {code: 'E_RUNNER'});
    }
};

window.addEventListener('message', event => {
    // 只听同源的父窗口：别的页面、别的 iframe 发来的一律不理
    if (event.source !== window.parent || event.origin !== location.origin) return;
    const message = event.data as RunnerMessage;
    if (!message || message.gandiRunner !== 1 || !Number.isSafeInteger(message.id) || !message.request) return;
    const reply = (body: Omit<RunnerReply, 'gandiRunner' | 'id'>): void => {
        window.parent.postMessage({gandiRunner: 1, id: message.id, ...body} satisfies RunnerReply, location.origin);
    };
    progress = (phase, pendingSkins) => window.parent.postMessage({gandiRunner: 1, id: message.id,
        progress: {op: message.request.op, phase, ...(pendingSkins === undefined ? {} : {pendingSkins})}}, location.origin);
    progress('start');
    handle(message.request).then(result => reply({ok: true, result}), (error: Any) => reply({ok: false, error: {
        code: error?.code ?? 'E_RUNNER', message: String(error?.message ?? error), details: error?.details}}));
});

window.parent.postMessage({gandiRunner: 1, ready: true}, location.origin);
