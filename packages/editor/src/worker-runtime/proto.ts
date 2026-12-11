/**
 * Worker 原型的对照页：同一个作品，`main` 模式在主线程跑（和现在的编辑器一样），`worker` 模式整个搬进 Worker。
 * 探针（_tmp/perf-overnight/worker/proto-bench.mjs）通过 window.__proto 驱动它，页面自己没有界面。
 *
 * 量三样：
 * - VM 每秒跑了几步、每步多少毫秒（两边都由 host.ts 在 _step 外面计时，回报方式一样）；
 * - 主线程的空闲：探针用 CDP 跟踪数主线程任务时间，这里另给一个 rAF 计数当「界面帧率」；
 * - 输入延迟：按下空格送进 VM → 「当按下空格」那一步跑完、计数器变了 → 主线程收到。
 *   worker 模式多出来的就是两次 postMessage 加上等 Worker 下一帧。
 * `__proto.busy(ms)` 让主线程每帧空转 ms 毫秒，模拟编辑器界面很忙（React 重画、积木区拖动）。
 */
import type {HostMessage} from './host';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const canvas = document.getElementById('stage') as HTMLCanvasElement;
let mode: 'main' | 'worker' | null = null;
let worker: Worker | null = null;
let mainHost: Any = null;

const stats: Array<{steps: number; stepMs: number; maxStep: number; secs: number}> = [];
let keyWaiter: ((value: number) => void) | null = null;
let pongWaiter: ((t: number) => void) | null = null;
let ready: ((loadMs: number) => void) | null = null;
const errors: string[] = [];

const onHostMessage = (msg: HostMessage | Any): void => {
    switch (msg.type) {
    case 'ready': ready?.(msg.loadMs); break;
    case 'stats': stats.push(msg); break;
    case 'keys': keyWaiter?.(msg.value); break;
    case 'pong': pongWaiter?.(msg.t); break;
    case 'error': errors.push(msg.message); break;
    }
};

// 「界面帧率」：主线程 rAF 每秒几次；busy 让每帧空转
let rafCount = 0;
let busyMs = 0;
const tick = (): void => {
    rafCount++;
    if (busyMs > 0) {
        const until = performance.now() + busyMs;
        while (performance.now() < until) { /* 模拟界面工作 */ }
    }
    requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

const boot = async (bytes: ArrayBuffer, which: 'main' | 'worker'): Promise<number> => {
    mode = which;
    const loaded = new Promise<number>(resolve => { ready = resolve; });
    if (which === 'worker') {
        worker = new Worker(new URL('./vmWorker.ts', import.meta.url), {type: 'module'});
        worker.onmessage = e => onHostMessage(e.data);
        worker.onerror = e => errors.push(`worker error: ${e.message}`);
        const off = canvas.transferControlToOffscreen();
        worker.postMessage({type: 'init', canvas: off, bytes, dpr: window.devicePixelRatio}, [off, bytes]);
    } else {
        const {bootRuntime} = await import('./host');
        mainHost = await bootRuntime({canvas, bytes, emit: onHostMessage});
    }
    return loaded;
};

const send = (msg: Any): void => {
    if (mode === 'worker') {
        worker!.postMessage(msg);
        return;
    }
    if (msg.type === 'greenFlag') mainHost.greenFlag();
    else if (msg.type === 'stop') mainHost.stopAll();
    else if (msg.type === 'io') mainHost.postIO(msg.device, msg.data);
};

/** 按一下空格，返回「送出 → 计数器变化回到主线程」的毫秒数。 */
const pressSpace = async (): Promise<number> => {
    const t0 = performance.now();
    const changed = new Promise<number>(resolve => { keyWaiter = resolve; });
    send({type: 'io', device: 'keyboard', data: {key: ' ', code: 'Space', isDown: true}});
    const timeout = new Promise<number>(resolve => setTimeout(() => resolve(-1), 2000));
    const r = await Promise.race([changed, timeout]);
    keyWaiter = null;
    const dt = performance.now() - t0;
    send({type: 'io', device: 'keyboard', data: {key: ' ', code: 'Space', isDown: false}});
    return r < 0 ? -1 : dt;
};

/** 纯消息往返（不经过 VM 的帧）：worker 模式下 postMessage 的来回开销。 */
const ping = async (): Promise<number> => {
    if (mode !== 'worker') return 0;
    const t0 = performance.now();
    const back = new Promise<number>(resolve => { pongWaiter = resolve; });
    worker!.postMessage({type: 'ping', t: t0});
    await back;
    pongWaiter = null;
    return performance.now() - t0;
};

(window as Any).__proto = {
    boot,
    greenFlag: () => send({type: 'greenFlag'}),
    stop: () => send({type: 'stop'}),
    pressSpace,
    ping,
    busy: (ms: number) => { busyMs = ms; },
    /** 取出并清空：VM 步数统计、主线程 rAF 次数 */
    drain: () => {
        const out = {stats: stats.splice(0), raf: rafCount, errors: errors.splice(0)};
        rafCount = 0;
        return out;
    }
};
