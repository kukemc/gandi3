import type {ReleaseControls} from './types';

type Listener = (value?: unknown) => void;

/**
 * 给仍共用旧版控制条和虚拟按键的宿主。只转发播放器公开的操作和事件，
 * 不暴露 Worker、VM、作品内容或扩展加载器。与 player 一起销毁。
 */
export const createPlaybackBridge = (controls: ReleaseControls) => {
    const events = new Map<string, Set<Listener>>();
    const on = (name: string, fn: Listener): void => {
        if (!events.has(name)) events.set(name, new Set());
        events.get(name)!.add(fn);
    };
    const off = (name: string, fn: Listener): void => {
        events.get(name)?.delete(fn);
    };
    const emit = (name: string, value?: unknown): void => {
        for (const fn of [...(events.get(name) ?? [])]) fn(value);
    };
    const runtime = {
        on, off, emit,
        paused: controls.isPaused(),
        setPaused(paused: boolean) {
            runtime.paused = paused;
            controls.setPaused(paused);
        },
        logSystem: {show: controls.showLog, NEW_LOG_MESSAGE: 'logLevel', on, off}
    };
    on('GANDI_EVENT_CLOSE_LEADERBOARD', () => controls.closePanel('leaderboard'));
    on('GANDI_EVENT_CLOSE_ACHIEVEMENT', () => controls.closePanel('achievement'));
    controls.on('greenFlag', () => emit('PROJECT_START'));
    controls.on('activity', () => emit('KEY_PRESSED'));
    controls.on('missingExtension', id => emit('EXTENSION_NOT_FOUND', id));
    controls.on('logLevel', level => emit('logLevel', level));
    controls.on('progress', progress => emit('LOAD_ASSETS_PROGRESS', progress));
    controls.on('state', state => {
        runtime.paused = state === 'paused';
        emit('PROJECT_RUN_PAUSE', runtime.paused);
        if (state === 'running') emit('PROJECT_RUN_START');
        if (state === 'stopped') {
            emit('PROJECT_RUN_STOP');
            emit('PROJECT_STOP_ALL');
        }
    });
    return {
        on, off, runtime,
        // Worker 在 load 完成时已启动循环。旧控制条总是连调 start 和 greenFlag。
        start: () => undefined,
        greenFlag: controls.start,
        stopAll: controls.stop,
        setPaused: (paused: boolean) => runtime.setPaused(paused),
        isPaused: controls.isPaused,
        setMuted: controls.setMuted,
        getMonitoredKeys: controls.getMonitoredKeys,
        getGandiConfigProperty: (name: string) => name === 'virtualControl' ? controls.getVirtualControlConfig() : undefined,
        setGandiConfigProperty(name: string, config: Record<string, unknown>) {
            if (name === 'virtualControl') controls.setVirtualControlConfig(config);
        },
        postIOData(device: string, data: Record<string, unknown>) {
            if (device === 'keyboard') controls.key(String(data.key), Boolean(data.isDown));
            if (device === 'joystick') controls.joystick(String(data.id), Number(data.direction), Number(data.distance));
        }
    };
};
