import {assetHost} from '@/config/site';
import {setPlayerBridge} from '@/client/mode';
import {extensionHost} from './extensionHost';
import mediaFrame from './mediaFrame.js?raw';
import {mountDomFrame} from './domFrame';
import {capture} from './capture';
import type {MountReleaseOptions} from '@/embed/types';
import {StageAudio, rasterize} from './media';
import {controlConfig} from './project';
import type {ReleaseControls, ReleaseEvents, ReleasePlayer} from './types';
import {workerStage} from './workerStage';
import type {Boot, Post, Update} from './worker/protocol';

class Unsupported extends Error {}

const dataURL = (blob: Blob): Promise<string | null> => new Promise(resolve => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.readAsDataURL(blob);
});

const workerSession = (
    el: HTMLElement, data: ArrayBuffer, options: MountReleaseOptions,
    emit: <K extends keyof ReleaseEvents>(name: K, value: ReleaseEvents[K]) => void,
    controller: AbortController
) => {
    if (typeof Worker === 'undefined' || !HTMLCanvasElement.prototype.transferControlToOffscreen ||
        typeof OffscreenCanvas === 'undefined' || !OffscreenCanvas.prototype.convertToBlob) {
        throw new Unsupported('This browser does not support the Worker player (OffscreenCanvas)');
    }
    const worker = new Worker(new URL('./worker/runtime.ts', import.meta.url), {type: 'module'});
    const {port1, port2} = new MessageChannel();
    const {signal} = controller;
    const post: Post = (msg, transfer = []) => {
        if (!signal.aborted) port1.postMessage(msg, transfer);
    };
    let paused = false;
    let hasMediaFrame = false;
    let keys: Array<string | number> = [];
    let config: Record<string, unknown> = {};
    let finishShot: ((url: string | null) => void) | undefined;
    let shot: Promise<string | null> | undefined;
    const audio = new StageAudio(post, signal);
    const devices = capture(post, signal);
    signal.addEventListener('abort', () => {
        port1.close();
        worker.terminate();
        audio.destroy();
        finishShot?.(null);
    });
    const extensions = extensionHost(options, signal);
    for (const type of ['pointerdown', 'keydown', 'touchend']) {
        window.addEventListener(type, audio.unlock, {signal, capture: true});
    }

    const stage = workerStage(el, post, signal);
    let loaded = false;
    const ready = new Promise<void>((resolve, reject) => {
        const fail = (error: Error): void => {
            if (signal.aborted) return;
            if (loaded) emit('error', error.message);
            reject(error);
            controller.abort();
        };
        signal.addEventListener('abort', () => reject(new DOMException('Playback canceled', 'AbortError')));
        worker.onerror = event => fail(new Error(event.message || 'Playback Worker failed'));
        port1.onmessageerror = () => fail(new Error('Invalid Worker response'));
        const receive = async (message: Update): Promise<void> => {
            if (signal.aborted) return;
            switch (message.type) {
            case 'capture':
                if (message.device === 'stop') devices.stop();
                else devices.request(message.device);
                break;
            case 'mediaFrame': {
                if (hasMediaFrame) throw new Error('Duplicate media frame');
                hasMediaFrame = true;
                const frame = document.createElement('iframe');
                frame.hidden = true;
                frame.sandbox.add('allow-scripts');
                frame.allow = 'autoplay';
                frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; media-src https: blob: data:; connect-src https: blob: data:; worker-src blob:"><script>${mediaFrame}</script>`;
                frame.onload = () => {
                    frame.onload = null;
                    frame.contentWindow?.postMessage({}, '*', [message.port]);
                };
                signal.addEventListener('abort', () => frame.remove());
                el.appendChild(frame);
                break;
            }
            case 'domFrame':
                mountDomFrame(stage.canvas, message.id, message.port, signal);
                break;
            case 'extension':
                extensions.attach(message.id, message.port);
                break;
            case 'keys':
                keys = message.keys;
                break;
            case 'ready':
                stage.display(message);
                keys = message.keys;
                config = message.config;
                loaded = true;
                resolve();
                emit('ready', {width: message.width, height: message.height});
                break;
            case 'progress':
                emit('progress', {loaded: message.loaded, total: message.total, mediaBytes: message.mediaBytes});
                break;
            case 'state':
                paused = message.paused;
                audio.pause(paused);
                emit('state', message.state);
                break;
            case 'greenFlag':
            case 'activity':
                emit(message.type, undefined);
                break;
            case 'svg': {
                const result = await rasterize(message.text, signal);
                if (signal.aborted) result.image.close();
                else post({type: 'raster', id: message.id, ...result}, [result.image]);
                break;
            }
            case 'size':
            case 'fields':
            case 'question':
            case 'monitors':
                stage.display(message);
                break;
            case 'snapshot':
                finishShot?.(message.image ? await dataURL(message.image) : null);
                finishShot = undefined;
                shot = undefined;
                break;
            case 'error':
                fail(new Error(message.message));
                break;
            case 'unsupported':
                fail(new Unsupported(message.message));
                break;
            default:
                await audio.receive(message);
            }
        };
        port1.onmessage = ({data: update}) => receive(update).catch(fail);
        const canvas = stage.canvas.transferControlToOffscreen();
        const init: Boot = {canvas, data, port: port2, trusted: options.trustedRelease, assetHost: assetHost()};
        worker.postMessage(init, [canvas, port2, data]);
    });
    return {
        ready, post, audio, extensions,
        paused: () => paused,
        keys: () => keys.slice(),
        config: () => controlConfig(config),
        setConfig(value: Record<string, unknown>) {
            config = controlConfig(value);
            post({type: 'config', config});
        },
        screenshot(): Promise<string | null> {
            if (!loaded || signal.aborted) return Promise.resolve(null);
            if (!shot) {
                shot = new Promise(resolve => { finishShot = resolve; });
                post({type: 'snapshot'});
            }
            return shot;
        }
    };
};

export const startIsolatedPlayer = (el: HTMLElement, options: MountReleaseOptions): ReleasePlayer => {
    const trusted = options.trustedRelease && {...options.trustedRelease};
    const listeners = new Map<keyof ReleaseEvents, Set<(value: ReleaseEvents[keyof ReleaseEvents]) => void>>();
    const emit = <K extends keyof ReleaseEvents>(name: K, value: ReleaseEvents[K]): void => {
        for (const fn of [...(listeners.get(name) ?? [])]) {
            try { fn(value); } catch { /* host listeners are independent */ }
        }
    };
    let session: ReturnType<typeof workerSession> | undefined;
    let compat: ReleasePlayer | undefined;
    let current: AbortController | undefined;
    let username = '';
    let muted = false;
    let destroyed = false;
    const close = (): void => {
        current?.abort();
        current = undefined;
        session = undefined;
        compat?.destroy();
        compat = undefined;
        setPlayerBridge({assetHost: options.assetHost});
    };
    const controls: ReleaseControls = {
        kind: 'gandi3-release',
        start() {
            session?.audio.unlock();
            session?.post({type: 'start'});
            compat?.controls.start();
        },
        stop() {
            session?.post({type: 'stop'});
            compat?.controls.stop();
        },
        setPaused(paused) {
            if (typeof paused !== 'boolean') return;
            session?.post({type: 'pause', paused});
            compat?.controls.setPaused(paused);
        },
        isPaused: () => session?.paused() ?? compat?.controls.isPaused() ?? false,
        setMuted(value) {
            if (typeof value !== 'boolean') return;
            muted = value;
            session?.audio.mute(value);
            session?.post({type: 'mute', muted: value});
            compat?.controls.setMuted(value);
        },
        key(key, down) {
            if (typeof key !== 'string' || typeof down !== 'boolean') return;
            session?.post({type: 'key', key, down});
            compat?.controls.key(key, down);
        },
        joystick(id, direction, distance) {
            if (typeof id !== 'string' || !Number.isFinite(direction) || !Number.isFinite(distance)) return;
            session?.post({type: 'joystick', id, direction, distance});
            compat?.controls.joystick(id, direction, distance);
        },
        getMonitoredKeys: () => session?.keys() ?? compat?.controls.getMonitoredKeys() ?? [],
        getVirtualControlConfig: () => session?.config() ?? compat?.controls.getVirtualControlConfig() ?? {},
        setVirtualControlConfig(config) {
            session?.setConfig(config);
            compat?.controls.setVirtualControlConfig(config);
        },
        async screenshotAsync() {
            return session?.screenshot() ?? compat?.controls.screenshotAsync() ?? null;
        },
        showLog() { compat?.controls.showLog(); },
        closePanel(panel) {
            session?.post({type: 'closePanel', panel});
            compat?.controls.closePanel(panel);
        },
        on<K extends keyof ReleaseEvents>(name: K, listener: (value: ReleaseEvents[K]) => void) {
            if (destroyed) return () => undefined;
            if (!listeners.has(name)) listeners.set(name, new Set());
            const notify = (value: ReleaseEvents[keyof ReleaseEvents]): void => listener(value as ReleaseEvents[K]);
            listeners.get(name)!.add(notify);
            return () => { listeners.get(name)?.delete(notify); };
        }
    };
    return {
        controls,
        setUsername(value) {
            if (typeof value !== 'string') return;
            username = value;
            session?.extensions.refresh();
            session?.post({type: 'username', username});
            compat?.setUsername(username);
        },
        async load(data) {
            if (destroyed) throw new Error('Player destroyed');
            close();
            const attempt = new AbortController();
            current = attempt;
            try {
                try {
                    session = workerSession(el, data.slice(0), {...options, trustedRelease: trusted}, emit, attempt);
                    session.audio.mute(muted);
                    session.post({type: 'mute', muted});
                    await session.ready;
                    attempt.signal.throwIfAborted();
                    session.post({type: 'username', username});
                    return;
                } catch (error) {
                    throw error;
                }
            } catch (error) {
                if (current === attempt) {
                    close();
                    emit('error', String((error as Error).message ?? error).slice(0, 400));
                }
                throw error;
            }
        },
        destroy() {
            destroyed = true;
            close();
            listeners.clear();
        }
    };
};
