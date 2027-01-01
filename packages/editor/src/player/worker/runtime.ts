import {setVisibility} from '@/worker-runtime/workerShims';
import '@/bufferShim';
import '@/uuidShim';
import VM from 'scratch-vm';
import {numericPool} from '../../worker-runtime/numericPool';
import Renderer from 'scratch-render';
import ScratchStorage from 'scratch-storage';
import svgRenderer from 'scratch-svg-renderer';
import {cacheBuiltinAssets} from '@/vm/builtin/assets';
import {installGandiAssetTypes} from '@/vm/gandiAssets';
import {scratchAssetUrl, md5ext} from '@/vm/assetHosts';
import {useNativeFetch} from '@/vm/fetchTool';
import {inferStageSize} from '@/vm/projectStage';
import {checkRelease, controlConfig} from '../project';
import {WorkerAudio} from './audio';
import {stageInput} from './input';
import {stageDisplay} from './display';
import {installReleaseExtensions} from './extensions';
import {textFields} from './textFields';
import {cameraProvider} from './camera';
import {inRange, type Boot, type Command, type Send} from './protocol';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
class Unsupported extends Error {}

const checkFeatures = (project: Any): void => {
    if (project.projectVersion !== 3) throw new Unsupported('Worker playback requires SB3');
    for (const scene of [project, ...(project.scenes ?? [])]) {
        for (const target of scene.targets ?? []) {
            for (const costume of target.costumes ?? []) {
                if (/^(gif|mp4|webm|mov|m4v|ogv)$/i.test(costume.dataFormat)) {
                    throw new Unsupported('Animated media requires compatibility mode');
                }
            }
        }
    }
};

const configureStorage = (vm: Any, host: string): void => {
    const storage = new ScratchStorage();
    storage.projectAssetCDNHost = host.replace(/\/$/, '');
    useNativeFetch(storage);
    cacheBuiltinAssets(storage);
    const types = [storage.AssetType.ImageVector, storage.AssetType.ImageBitmap, storage.AssetType.Sound];
    if (host) storage.addWebStore(types, (asset: Any) => host + '/' + md5ext(asset));
    storage.addWebStore(types, (asset: Any) => scratchAssetUrl(md5ext(asset)));
    const gandiTypes = installGandiAssetTypes(storage, host);
    vm.attachStorage(storage);
    vm.runtime.gandi.supportedAssetTypes = gandiTypes;
};

const boot = async ({canvas, data, port, assetHost, trusted}: Boot, send: Send): Promise<void> => {
    const vm = new VM();
    vm.runtime.numericWorkers = numericPool();
    vm.setIsPlayerOnly(true);
    vm.setCompilerOptions({enabled: true, warpTimer: true});
    configureStorage(vm, assetHost);
    vm.attachV2BitmapAdapter(new svgRenderer.BitmapAdapter());
    const audio = new WorkerAudio(send);
    vm.attachAudioEngine(audio);
    const runtime = vm.runtime;
    const camera = cameraProvider(send);
    runtime.ioDevices.video.setProvider(camera);
    if (typeof self.requestAnimationFrame !== 'function') throw new Unsupported('Worker frame scheduling unavailable');
    let renderer;
    try {
        renderer = Renderer.forProject(canvas);
    } catch (error) {
        if (!Renderer.isSupported(canvas)) throw new Unsupported('Worker graphics unavailable');
        throw error;
    }
    renderer.setLayerGroupOrdering(['background', 'video', 'pen', 'sprite']);
    vm.attachRenderer(renderer);
    renderer.setStageSize(-240, 240, -180, 180);
    Object.assign(canvas, {clientWidth: 480, clientHeight: 360});
    renderer.resize(480, 360);

    let nextImage = 0;
    type Raster = Extract<Command, {type: 'raster'}>;
    const rasters = new Map<number, (result: Raster) => void>();
    const queued: Array<() => void> = [];
    const raster = async (text: string): Promise<Raster> => {
        // Bound concurrent document decodes and transfers, especially for large backdrops.
        if (rasters.size >= 6) await new Promise<void>(resolve => queued.push(resolve));
        const result = await new Promise<Raster>(resolve => {
            const id = ++nextImage;
            rasters.set(id, resolve);
            send({type: 'svg', id, text});
        });
        queued.shift()?.();
        return result;
    };
    renderer.rasterUI = async (text: string) => (await raster(text)).image;
    renderer.createSVGSkinAsync = async (text: string, center?: number[]): Promise<number> => {
        const {image, resolution, x, y} = await raster(text);
        try {
            const cx = center?.[0] ?? image.width / resolution / 2;
            const cy = center?.[1] ?? image.height / resolution / 2;
            return renderer.createBitmapSkin(image, resolution, [cx - x, cy - y]);
        } finally {
            image.close();
        }
    };

    const input = stageInput(vm, canvas);
    let fields: ReturnType<typeof textFields> | undefined;
    let display: ReturnType<typeof stageDisplay> | undefined;
    let takingShot = false;
    const receive = (msg: Command): void => {
        if (!msg || typeof msg !== 'object') return;
        switch (msg.type) {
        case 'camera':
            if (msg.image instanceof ImageBitmap) camera.receive(msg.image);
            return;
        case 'level':
            if (inRange(msg.value, 0, 100)) audio.level = msg.value;
            return;
        case 'edit':
            fields?.(msg);
            return;
        case 'mute':
            if (typeof msg.muted === 'boolean') {
                runtime.releaseMuted = msg.muted;
                runtime.emit('RELEASE_MUTE', msg.muted);
            }
            return;
        case 'raster': {
            const done = rasters.get(msg.id);
            if (!done || !(msg.image instanceof ImageBitmap) || !inRange(msg.resolution, 0.00001, 2) ||
                !Number.isFinite(msg.x) || !Number.isFinite(msg.y)) return;
            rasters.delete(msg.id);
            done(msg);
            return;
        }
        case 'decoded':
            audio.decoded(msg.sound);
            return;
        case 'ended':
            audio.active.get(msg.voice)?.end();
            return;
        case 'visibility':
            if (typeof msg.hidden === 'boolean') setVisibility(msg.hidden);
            return;
        case 'resize': {
            const {width, height, dpr} = msg;
            if (!inRange(width, 1, 16384) || !inRange(height, 1, 16384) || !inRange(dpr, 0.1, 10)) return;
            Object.assign(canvas, {clientWidth: width, clientHeight: height});
            if ('style' in canvas) {
                const style = canvas.style as CSSStyleDeclaration;
                style.width = width + 'px';
                style.height = height + 'px';
            }
            Object.assign(globalThis, {devicePixelRatio: Math.min(dpr, 4096 / Math.max(width, height))});
            renderer.resize(width, height);
            if (display) renderer.draw();
            return;
        }
        }
        if (!display) return;
        switch (msg.type) {
        case 'start':
            camera.play(true);
            audio.enableInput(true);
            vm.greenFlag();
            break;
        case 'stop':
            camera.play(false);
            audio.enableInput(false);
            send({type: 'capture', device: 'stop'});
            input(msg);
            vm.stopAll();
            state('stopped');
            break;
        case 'pause':
            if (typeof msg.paused === 'boolean') vm.setPaused(msg.paused);
            break;
        case 'username':
            if (typeof msg.username === 'string' && msg.username.length <= 1024) {
                vm.postIOData('userData', {username: msg.username});
            }
            break;
        case 'config':
            vm.setGandiConfigProperty('virtualControl', controlConfig(msg.config));
            break;
        case 'closePanel':
            if (msg.panel === 'leaderboard') runtime.emit('GANDI_EVENT_CLOSE_LEADERBOARD');
            if (msg.panel === 'achievement') runtime.emit('GANDI_EVENT_CLOSE_ACHIEVEMENT');
            break;
        case 'answer':
        case 'scroll':
        case 'slider':
            display(msg);
            break;
        case 'snapshot':
            if (takingShot) return;
            takingShot = true;
            // WebGL can discard the last presented frame, including while paused.
            renderer.dirty = true;
            renderer.draw();
            canvas.convertToBlob({type: 'image/png'}).catch(() => null).then(image => {
                takingShot = false;
                send({type: 'snapshot', image});
            });
            break;
        default:
            input(msg);
        }
    };
    port.onmessage = event => receive(event.data);
    // 按条目累计素材字节。只把计数交给宿主，原始素材留在 Worker。
    const seen = new WeakSet<object>();
    let mediaBytes = 0;
    runtime.prependListener('LOAD_ASSETS_PROGRESS', (entry?: {
        asset?: {assetType?: {contentType?: string}; data?: Uint8Array}
    }) => {
        const asset = entry?.asset;
        if (!entry || !asset?.data?.byteLength || seen.has(entry) ||
            !/^(image|audio)\//.test(asset.assetType?.contentType ?? '')) return;
        seen.add(entry);
        mediaBytes += asset.data.byteLength;
    });
    vm.on('LOAD_ASSETS_PROGRESS', ({loaded, total}: {loaded: number; total: number}) => {
        if (total > 0) send({type: 'progress', loaded, total, mediaBytes});
    });
    const verified = await checkRelease(data, trusted, vm, new AbortController().signal);
    await vm.loadProject(verified.data, (json: unknown) => {
        verified.checkProject(json);
        checkFeatures(json);
    }, {prepareExtensions: installReleaseExtensions(vm, canvas, send)});
    delete runtime.trustCompiledPrograms;
    try {
        await renderer.engine.ready;
    } catch {
        throw new Unsupported('Worker graphics unavailable');
    }
    const size = inferStageSize(runtime);
    if (size) vm.setStageSize(size.width, size.height);
    display = stageDisplay(vm, send);
    if (vm.extensionManager.isExtensionLoaded('WitCatInput') || vm.extensionManager.isExtensionLoaded('gandiUI')) {
        fields = textFields(runtime, send);
    }
    runtime.on('STAGE_SIZE_CHANGED', (width: number, height: number) => send({type: 'size', width, height}));
    runtime.on('PROJECT_START', () => send({type: 'greenFlag'}));
    runtime.on('KEY_PRESSED', () => send({type: 'activity'}));
    const state = (value: 'running' | 'stopped' | 'paused'): void =>
        send({type: 'state', state: value, paused: vm.isPaused()});
    runtime.on('PROJECT_RUN_START', () => state('running'));
    runtime.on('PROJECT_RUN_STOP', () => state('stopped'));
    vm.on('SCENE_SWITCHED', () => send({type: 'keys', keys: vm.getMonitoredKeys()}));
    runtime.on('PROJECT_RUN_PAUSE', (paused: boolean) => state(paused ? 'paused' : 'running'));
    vm.start();
    renderer.draw();
    send({type: 'ready', width: runtime.stageWidth, height: runtime.stageHeight, keys: vm.getMonitoredKeys(),
        config: controlConfig(vm.getGandiConfigProperty('virtualControl'))});
};

// One project per Worker. Only the private port accepts commands after initialization.
self.onmessage = (event: MessageEvent<Boot>) => {
    const init = event.data;
    if (!(init?.port instanceof MessagePort) || !(init.canvas instanceof OffscreenCanvas) ||
        !(init.data instanceof ArrayBuffer)) return;
    self.onmessage = null;
    const {port} = init;
    const send: Send = message => port.postMessage(message, 'port' in message ? [message.port] : []);
    boot(init, send).catch(error => send({
        type: error instanceof Unsupported ? 'unsupported' : 'error',
        message: String(error?.message ?? error).slice(0, 400)
    }));
};
