/**
 * Worker 入口：VM 和渲染器整个在这里跑，画到主线程转过来的 OffscreenCanvas 上。
 *
 * 主线程只剩三件事：把画布交过来、转发输入、收状态。协议就是下面 onmessage 的几种消息，
 * 原型阶段不追求和 Engine 的接口一致（见报告「落地路线」）。
 *
 * 第一行必须是 workerShims：它要在 scratch-vm / scratch-render 求值之前补上 document / window。
 */
import './workerShims';
import {bootRuntime, type Host, type HostMessage} from './host';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const scope = globalThis as Any;

const post = (msg: HostMessage | Record<string, unknown>): void => scope.postMessage(msg);
let host: Host | null = null;

scope.onmessage = async (e: MessageEvent) => {
    const msg = e.data;
    switch (msg.type) {
    case 'init':
        // 渲染器 resize 读 window.devicePixelRatio，Worker 里没有，用主线程报过来的真值
        scope.devicePixelRatio = msg.dpr || 1;
        try {
            host = await bootRuntime({canvas: msg.canvas, bytes: msg.bytes, emit: post});
        } catch (err) {
            post({type: 'error', message: String((err as Error)?.stack || err)});
        }
        break;
    case 'greenFlag':
        host?.greenFlag();
        break;
    case 'stop':
        host?.stopAll();
        break;
    case 'io':
        host?.postIO(msg.device, msg.data);
        break;
    case 'ping':
        // 原样带回主线程的时间戳：往返时间只用主线程的钟算，两边的 timeOrigin 不同
        post({type: 'pong', t: msg.t});
        break;
    }
};
