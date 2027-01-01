import packagedLoudnessHostScript from './loudnessHost.js?raw';

/**
 * The packaged game runs in an opaque, sandboxed iframe whose direct microphone
 * access is disabled. The trusted host captures audio and sends only loudness
 * values to that iframe, never the microphone stream itself.
 */
export {packagedLoudnessHostScript};

const CHANNEL = 'gandi3-packaged-loudness';

interface LoudnessVM {
    runtime: {
        audioEngine?: {getLoudness(): number};
        paused?: boolean;
        on(event: string, listener: (value?: boolean) => void): unknown;
        off(event: string, listener: (value?: boolean) => void): unknown;
    };
}

export const createPackagedLoudnessIntegration = (vm: LoudnessVM) => {
    const runtime = vm.runtime;
    const audio = runtime.audioEngine;
    if (!audio || typeof window === 'undefined' || window.parent === window) return {};

    const parent = window.parent;
    const original = audio.getLoudness;
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    let requested = false;
    let disposed = false;
    let level = -1;
    let paused = Boolean(runtime.paused);

    const send = (action: string) => {
        parent.postMessage({channel: CHANNEL, action, id, paused}, '*');
    };
    const receive = (event: MessageEvent) => {
        const data = event.data;
        if (disposed || !requested || event.source !== parent || !data || data.channel !== CHANNEL ||
            data.action !== 'level' || data.id !== id) return;
        if (data.value === -1 || (typeof data.value === 'number' && Number.isFinite(data.value) &&
            data.value >= 0 && data.value <= 100)) {
            level = data.value;
        }
    };
    // Like the editor, keep listening across project restarts. Loudness hats and
    // monitors continue to read the value even after other scripts have stopped.
    const getLoudness = (): number => {
        if (disposed) return -1;
        if (!requested) {
            requested = true;
            send('start');
        }
        return level;
    };
    const onPause = (value?: boolean) => {
        paused = Boolean(value);
        if (requested && !disposed) send(paused ? 'pause' : 'resume');
    };
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        level = -1;
        if (requested) send('stop');
        window.removeEventListener('message', receive);
        window.removeEventListener('pagehide', dispose);
        runtime.off('PROJECT_RUN_PAUSE', onPause);
        if (audio.getLoudness === getLoudness) audio.getLoudness = original;
    };

    window.addEventListener('message', receive);
    window.addEventListener('pagehide', dispose);
    runtime.on('PROJECT_RUN_PAUSE', onPause);
    audio.getLoudness = getLoudness;
    return {dispose};
};
