/**
 * 本机 MCP 的配对连接：连到本机 MCP 进程（ws://127.0.0.1:17394），发它启动时输出的配对码，
 * 之后替它执行工具调用（callTool）。
 *
 * 连接是整个编辑器的状态，不属于哪个组件：设置页「AI → 本机 MCP」发起和断开，顶栏的小标记
 * 只读。两边都用 useLocalMcp() 读同一份。
 *
 * 配对码存在 MCP 进程那台机器上，重启也不变（见 scripts/gandi-mcp.mjs），所以编辑器记着它：
 * - 打开编辑器时记着码就悄悄连一次；
 * - MCP 进程没开（或断掉后几次快速重连都没成）就进入「等待」，隔一会儿试一次，越试越慢；
 * - 桥拒绝配对时会说原因（pair-error）：码不对就忘掉这个码，已被别的标签占着也停下，都不再自动连。
 */
import {useSyncExternalStore} from 'react';
import {getSettings} from '@/settings';
import {t, tm} from '@/i18n';
import {toast} from '@/ui/toast';
import {clientBridge} from '@/client/mode';
import {isSourceReadOnly} from '@/client/sourcePolicy';
import {openWindow} from '@/ui/openWindow';
import {askChoice} from '@/ui/askChoice';
import {callTool, files} from './tools';
import {activityEnd, activityStart, activityTouched} from './activity';
import {captureBlocks, showBlockChanges} from './blockFlash';
import {connectDeviceBridge, revokeDeviceAuthorization, getDeviceAuthorizationURL,
    authorizeWebsite, usesWebsiteAuthorization, hasWebsiteAuthorization} from './deviceConnection';
import {authorizeDeviceOperation} from './deviceTrust';
import {observeApproval} from './approvalStatus';
import {createResponseOperation, onProjectOperationChange, projectOperationState, projectIdentity, type OperationContext} from './operation';
import {noteAgentWrite} from './sessionContinuity';
import {toolContract} from '../../../cli/lib/tool-contract.mjs';

/** What the bridge needs to know about the project: generation (this load) and identity (the same work across loads). */
const projectState = (): Record<string, unknown> => {
    const {key, recovered} = projectIdentity();
    return {...projectOperationState(), project: {key, ...(recovered ? {recovered} : {})}};
};

type Request = {id: number; method: string; args?: Record<string, unknown>; generation: string; session: string};
const requests = new Map<number, OperationContext>();
let bridgeSession = '';

export type LocalMcpPhase = 'idle' | 'connecting' | 'paired' | 'reconnecting' | 'waiting' | 'error' | 'authorization';

export interface LocalMcpState {
    phase: LocalMcpPhase;
    /** 一句原因（tm 标记过的键，显示时再 t()）。 */
    error: string;
}

const DEFAULT_ENDPOINT = 'ws://127.0.0.1:17394';
/** 断开后的快速重连；用完还连不上就通知一声，转入等待。 */
const RETRY_MS = [1000, 2000, 4000];
/** 等待 MCP 进程启动时的重试间隔，越试越慢，最长 30 秒。 */
const WAIT_MS = [2000, 4000, 8000, 15000, 30000];

const REFUSED = tm('无法连接本机 MCP，请确认其正在运行');
const REJECTED = tm('配对码错误，或已有其他编辑器页面连接');
const BAD_CODE = tm('配对码错误：请输入 MCP 进程终端中显示的配对码');
const TAKEN = tm('此 MCP 进程已与另一个编辑器标签页配对，请先在该标签页断开连接');
const EXPIRED = tm('MCP 进程已重启，请输入新的配对码');
const LOST = tm('连接已断开，重新连接失败');

/*
 * 记住配对码：只存在这个浏览器里（sessionStorage 不够，刷新页面就该接着连）。
 * 码只能连本机 127.0.0.1 上的那个进程，泄露面和「这台电脑上开着的一个程序」一样。
 */
const CODE_KEY = 'gandi3.mcp.pairingCode';
const rememberCode = (value: string | null): void => {
    try {
        if (value) localStorage.setItem(CODE_KEY, value);
        else localStorage.removeItem(CODE_KEY);
    } catch {
        // 存不住就每次输
    }
};
/** 上次用过的配对码，设置页的输入框拿它预填。 */
export const rememberedLocalMcpCode = (): string => {
    try {
        return localStorage.getItem(CODE_KEY) ?? '';
    } catch {
        return '';
    }
};

let deviceMode = true;
let deviceAuthorized = false;
let discoveryEpoch = 0;
let discovery: AbortController | null = null;
let endpoint = DEFAULT_ENDPOINT;
export const localDeviceAuthorizationURL = getDeviceAuthorizationURL;
const CONNECTION_FAILED = tm('无法连接 CLI，请检查本机服务或浏览器网络权限');
const ORIGIN_REJECTED = tm('CLI 拒绝了当前编辑器来源，请检查可信来源设置后重试');
const PERMISSION_DENIED = tm('浏览器拒绝了 CLI 连接权限，请检查网站权限');
const POPUP_BLOCKED = tm('请允许 CLI 授权弹窗后重试');
const AUTH_TIMEOUT = tm('CLI 授权超时，请重新连接');
/** 授权窗口跳到本机授权页之前的那一页：说明在等什么。失败时 authorizeWebsite 会把它关掉（地址仍是 about:blank）。 */
const openWaitingWindow = (): Window | null => {
    let popup: Window | null = null;
    try { popup = openWindow('about:blank'); } catch { return null; }
    if (!popup) return null;
    try {
        const doc = popup.document;
        doc.title = t('连接 CLI');
        const body = doc.body ?? doc.documentElement.appendChild(doc.createElement('body'));
        body.style.cssText = 'margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
            'background:#1e1f22;color:#d6d7da;font:14px/1.7 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif';
        const box = body.appendChild(doc.createElement('div'));
        box.style.cssText = 'max-width:440px;padding:24px';
        const line = (text: string, css: string): void => {
            const p = box.appendChild(doc.createElement('p'));
            p.style.cssText = css;
            p.textContent = text;
        };
        line(t('正在连接本机 CLI…'), 'margin:0 0 12px;font-size:16px;color:#f2f3f5');
        line(t('如编辑器页面询问是否允许访问本地网络或本机设备，请返回编辑器页面并点击「允许」。'), 'margin:0 0 8px');
        line(t('CLI 尚未运行。请在终端运行 gandi start，然后返回编辑器点击「连接 CLI」。'), 'margin:0;color:#9a9ca1');
    } catch { /* 写不进去也照常授权，只是空白。 */ }
    return popup;
};
const DESKTOP_EDITOR_ID_KEY = 'gandi3.device.editorId';
let desktopEditorId = '';
let desktopPreviousId: string | undefined;
let desktopPromptOpen = false;
let desktopUpWatcherInstalled = false;

const getDesktopEditorIdentity = (): {editorId: string; previous?: string; title: string} => {
    if (!desktopEditorId) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        desktopEditorId = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        try {
            const stored = window.sessionStorage?.getItem(DESKTOP_EDITOR_ID_KEY);
            if (typeof stored === 'string' && /^[0-9a-f]{32}$/.test(stored) && stored !== desktopEditorId) {
                desktopPreviousId = stored;
            }
            window.sessionStorage?.setItem(DESKTOP_EDITOR_ID_KEY, desktopEditorId);
        } catch { /* ignore storage restrictions */ }
    }
    const rawTitle = (document.title || 'Gandi 3').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120);
    return {editorId: desktopEditorId, ...(desktopPreviousId ? {previous: desktopPreviousId} : {}), title: rawTitle || 'Gandi 3'};
};

const installDesktopUpPrompt = (): void => {
    if (desktopUpWatcherInstalled) return;
    const desktopCli = clientBridge()?.desktopCli;
    if (!desktopCli?.onUpRequest) return;
    desktopUpWatcherInstalled = true;
    desktopCli.onUpRequest(({requestId}) => {
        if (!getSettings().desktopCliAutoDetect) return;
        if (isSourceReadOnly()) return;
        if (state.phase === 'paired' || state.phase === 'connecting' || state.phase === 'reconnecting') return;
        if (desktopPromptOpen) return;
        desktopPromptOpen = true;
        void askChoice(
            t('允许本机 CLI 连接？'),
            t('检测到终端运行了 gandi up，正在请求连接当前编辑器。允许后 CLI 可读写当前作品、运行测试与安装扩展，随时可在设置中断开或撤销。'),
            [
                {key: 'allow', label: t('允许连接'), primary: true},
                {key: 'deny', label: t('拒绝')}
            ],
            'deny'
        ).then(choice => {
            if (choice === 'allow') {
                void authorizeLocalDevice();
            } else {
                desktopCli.dismissUpRequest?.(requestId);
            }
        }).finally(() => {
            desktopPromptOpen = false;
        });
    });
};

export const authorizeLocalDevice = async (): Promise<void> => {
    if (isSourceReadOnly()) {
        refuseReadOnly();
        return;
    }
    const desktopCli = clientBridge()?.desktopCli;
    if (desktopCli) {
        stop(); deviceMode = true; auto = true; fromUser = true;
        const epoch = ++discoveryEpoch;
        set({phase: 'connecting', error: ''});
        try {
            const connection = await desktopCli.connect({...getDesktopEditorIdentity(), prompt: true});
            if (epoch !== discoveryEpoch || !auto) return;
            endpoint = connection.wsEndpoint;
            code = connection.pairingToken;
            deviceAuthorized = connection.grant.persistent === true;
            connect();
        } catch (error) {
            if (epoch !== discoveryEpoch) return;
            deviceAuthorized = false;
            auto = false; fromUser = false;
            const failure = error as {code?: string};
            const reason = failure?.code === 'E_DEVICE_AUTH_REQUIRED' ? '' :
                failure?.code === 'E_ORIGIN' ? ORIGIN_REJECTED : CONNECTION_FAILED;
            set({phase: failure?.code === 'E_DEVICE_AUTH_REQUIRED' ? 'authorization' : 'error', error: reason});
            if (reason) toast.error(t(reason));
        }
        return;
    }
    stop(); deviceMode = true; auto = true; fromUser = true;
    if (!usesWebsiteAuthorization()) {
        window.open(getDeviceAuthorizationURL(), '_blank', 'noopener,noreferrer');
        void discoverDevice(); return;
    }
    if (hasWebsiteAuthorization()) { await discoverDevice(); return; }
    const epoch = ++discoveryEpoch;
    const controller = new AbortController(); discovery = controller;
    set({phase: 'authorization', error: ''});
    // 窗口要在点击里同步开（不然被拦）；先问本机要授权地址要等一会儿，网页还可能先弹「访问本地网络」的权限框，
    // 那个框在编辑器页上、被这个新窗口挡着。空窗口里不写字，用户只看到一页 about:blank。
    const popup = openWaitingWindow();
    try {
        await authorizeWebsite(controller.signal, popup);
        if (epoch !== discoveryEpoch || controller.signal.aborted || !auto) return;
        discovery = null;
        await discoverDevice();
    } catch (error) {
        // 有几种失败在 authorizeWebsite 接手窗口之前就抛了（来源不在名单里、已取消），窗口得在这里关；
        // 还停在等待页（about:blank）的才关，用户已经跳走的不动。
        try { if (popup && !popup.closed && popup.location.href === 'about:blank') popup.close(); } catch { /* 已跨源。 */ }
        if (epoch !== discoveryEpoch) return;
        auto = false; fromUser = false;
        const failure = error as {code?: string};
        const reason = failure.code === 'E_ABORT' ? '' : failure.code === 'E_DEVICE_POPUP_BLOCKED' ? POPUP_BLOCKED :
            failure.code === 'E_DEVICE_AUTH_TIMEOUT' ? AUTH_TIMEOUT :
                failure.code === 'E_DEVICE_PERMISSION' ? PERMISSION_DENIED :
                    failure.code === 'E_ORIGIN' ? ORIGIN_REJECTED : CONNECTION_FAILED;
        set({phase: 'authorization', error: reason});
        // 用户刚才看的是授权窗口，设置页里那行字不一定看得到
        if (reason) toast.error(t(reason));
    } finally {if (discovery === controller) discovery = null;}
};
export const revokeLocalDevice = async (): Promise<void> => {
    stop(); auto = false; deviceAuthorized = false;
    set({phase: 'authorization', error: ''});
    const desktopCli = clientBridge()?.desktopCli;
    if (desktopCli) {
        await desktopCli.revoke();
        return;
    }
    await revokeDeviceAuthorization();
};
async function discoverDevice(): Promise<void> {
    if (!deviceMode || !auto) return;
    // 只开放查看源码的作品不给 CLI：连上就能把整个作品拉到本机（client/sourcePolicy）
    if (isSourceReadOnly()) {
        refuseReadOnly();
        return;
    }
    window.clearTimeout(retryTimer);
    if (socket) {
        const previous = socket; socket = null; bridgeSession = ''; deviceAuthorized = false;
        cancelRequests(); previous.close();
    }
    const epoch = ++discoveryEpoch;
    discovery?.abort(); const controller = new AbortController(); discovery = controller;
    set({phase: 'connecting', error: ''});
    const desktopCli = clientBridge()?.desktopCli;
    if (desktopCli) {
        try {
            const connection = await desktopCli.connect({...getDesktopEditorIdentity(), prompt: false});
            if (epoch !== discoveryEpoch || controller.signal.aborted || !auto) return;
            endpoint = connection.wsEndpoint; code = connection.pairingToken;
            deviceAuthorized = connection.grant.persistent === true;
            connect();
        } catch (error) {
            if (epoch !== discoveryEpoch || controller.signal.aborted || !auto) return;
            deviceAuthorized = false;
            const failure = error as {code?: string};
            const required = failure?.code === 'E_DEVICE_AUTH_REQUIRED';
            set({phase: required ? 'authorization' : 'idle', error: ''});
            if (!required && !fromUser) {
                // 等待用户后续运行 gandi up，或由桌面监听主动唤醒
                const delay = WAIT_MS[Math.min(waits++, WAIT_MS.length - 1)];
                retryTimer = window.setTimeout(() => { void discoverDevice(); }, delay);
            } else {
                auto = false; fromUser = false;
            }
        } finally { if (discovery === controller) discovery = null; }
        return;
    }
    try {
        const connection = await connectDeviceBridge(controller.signal);
        if (epoch !== discoveryEpoch || controller.signal.aborted || !auto) return;
        endpoint = connection.wsEndpoint; code = connection.pairingToken;
        deviceAuthorized = connection.grant.persistent === true;
        connect();
    } catch (error) {
        if (epoch !== discoveryEpoch || controller.signal.aborted || !auto) return;
        deviceAuthorized = false;
        const failure = error as {code?: string};
        const required = failure.code === 'E_DEVICE_AUTH_REQUIRED';
        const online = usesWebsiteAuthorization();
        set({phase: required ? 'authorization' : online ? 'error' : 'waiting',
            error: required ? '' : failure.code === 'E_DEVICE_PERMISSION' ? PERMISSION_DENIED :
                failure.code === 'E_ORIGIN' ? ORIGIN_REJECTED : CONNECTION_FAILED});
        // Never keep probing an unauthenticated website or repeat a browser LAN prompt.
        // Legacy same-site cookie authorization still polls while its human form is open.
        if (!online) retryTimer = window.setTimeout(() => {void discoverDevice();}, 3000);
        else if (!required && failure.code === 'E_NO_DEVICE_HUB' && !fromUser && hasWebsiteAuthorization()) {
            // A previously authorized tab waits for a stopped CLI to restart; first-time
            // authorization or an explicit permission refusal never enters this retry loop.
            set({phase: 'waiting', error: CONNECTION_FAILED});
            const delay = WAIT_MS[Math.min(waits++, WAIT_MS.length - 1)];
            retryTimer = window.setTimeout(() => {void discoverDevice();}, delay);
        } else { auto = false; fromUser = false; }
    } finally {if (discovery === controller) discovery = null;}
}
const reconnect = (): void => {if (deviceMode) void discoverDevice(); else connect();};
let state: LocalMcpState = {phase: 'idle', error: ''};
let socket: WebSocket | null = null;
let code = '';
/** 断了要不要自己连回去；用户断开、配对被拒之后为 false。 */
let auto = false;
/** 这一次是用户点「连接」发起的（成功时报一声）。 */
let fromUser = false;
/** 配对过（之后被拒多半是 MCP 带着新码重启了）。 */
let everPaired = false;
/** 报过「已断开」，连回来时要再报一声。 */
let toldLost = false;
let retry = 0;
let waits = 0;
let retryTimer = 0;
const cancelRequests = (): void => {
    for (const context of requests.values()) context.cancel('Bridge disconnected or project changed');
    requests.clear();
};
onProjectOperationChange(() => {
    cancelRequests();
    bridgeSession = '';
    if (socket?.readyState === WebSocket.OPEN && state.phase === 'paired') {
        try { socket.send(JSON.stringify({type: 'project-reset', ...projectState()})); }
        catch { socket.close(); }
    }
});
const listeners = new Set<() => void>();

const set = (next: LocalMcpState): void => {
    state = next;
    for (const fn of [...listeners]) {
        fn();
    }
};

const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

export const getLocalMcpState = (): LocalMcpState => state;

export const useLocalMcp = (): LocalMcpState => useSyncExternalStore(subscribe, getLocalMcpState);

/** 探针用：连到别的端口上的 MCP 进程（它用 GANDI_MCP_TEST_PORT=0 起在随机端口时）。 */
export const setLocalMcpEndpoint = (url?: string): void => {
    deviceMode = false; endpoint = url || DEFAULT_ENDPOINT;
};

/** 回执里写到的文件 → 路径和角色 id（顶栏的 CLI 活动、角色栏亮一下用）。 */
const touchedBy = (result: unknown): {paths: string[]; targets: string[]} => {
    const paths = new Set<string>();
    const add = (value: unknown): void => {
        if (value && typeof value === 'object' && typeof (value as {path?: unknown}).path === 'string') paths.add((value as {path: string}).path);
    };
    add(result);
    const list = (result as {files?: unknown})?.files;
    if (Array.isArray(list)) list.forEach(add);
    const sprites = files.sourceList().filter(file => file.kind === 'sprite');
    const targets = new Set<string>();
    for (const path of paths) {
        const owner = sprites.find(file => path.startsWith(file.path.slice(0, -'sprite.json'.length)));
        if (owner) targets.add(owner.id.slice('sprite:'.length));
    }
    return {paths: [...paths], targets: [...targets]};
};

const answer = async (ws: WebSocket, message: Request): Promise<void> => {
    const context = createResponseOperation(undefined, message.generation);
    const activity = activityStart(message.method, message.args ?? {});
    requests.set(message.id, context);
    if (deviceMode && deviceAuthorized) authorizeDeviceOperation(context,
        () => deviceMode && deviceAuthorized && socket === ws && bridgeSession === message.session);
    const report = (status: 'waiting-approval' | 'running'): void => {
        if (socket !== ws || ws.readyState !== WebSocket.OPEN || message.session !== bridgeSession || context.signal.aborted) return;
        try { ws.send(JSON.stringify({type: 'progress', id: message.id, status})); }
        catch { context.cancel('Bridge progress could not be queued'); }
    };
    const stopObserving = observeApproval(context.signal, report);
    try {
        if (!bridgeSession || message.session !== bridgeSession) throw Object.assign(new Error('Stale bridge session'), {code: 'E_SESSION'});
        context.check();
        report('running');
        // 要改作品的请求：先记下开着的工作区里的脚本，返回后给改动配效果（blockFlash.ts）
        const writes = (toolContract[message.method]?.effects ?? []).some((e: string) => e === 'project-write' || e === 'project-replace');
        const captured = writes && message.args?.dryRun !== true ? captureBlocks() : null;
        const result = await callTool(message.method, message.args ?? {}, context);
        if (captured) showBlockChanges(captured);
        const touched = touchedBy(result);
        if (touched.paths.length) activityTouched(activity, touched.paths, touched.targets);
        activityEnd(activity, true);
        // 改了作品：记一次，过一会儿存一份，刷新后能装回来（sessionContinuity.ts）
        const effects = toolContract[message.method]?.effects ?? [];
        if ((effects.includes('project-write') || effects.includes('project-replace')) && message.args?.dryRun !== true) noteAgentWrite();
        context.check();
        if (socket === ws && ws.readyState === WebSocket.OPEN) {
            const frame = JSON.stringify({type: 'response', id: message.id, result});
            if (new TextEncoder().encode(frame).byteLength > 12 * 1024 * 1024)
                throw Object.assign(new Error('Serialized response exceeds bridge frame limit; effects may already be committed'),
                    {code: 'E_RESPONSE_SIZE', details: {outcome: 'unknown', warning: 'Inspect current project; never blindly retry'}});
            ws.send(frame);
            // FIFO on this socket guarantees the accepted receipt precedes project-reset.
            // No response/failed send means dispose abandons the prepared replacement.
            context.acknowledgeResponse();
        }
    } catch (error) {
        const e = error as Error & {code?: string; path?: string; details?: unknown};
        activityEnd(activity, false, e.message);
        if (socket === ws && ws.readyState === WebSocket.OPEN) {
            try {
                ws.send(JSON.stringify({type: 'response', id: message.id,
                    error: {code: e.code ?? 'E_INTERNAL', message: e.message, path: e.path, details: e.details}}));
            } catch {
                // A failed transport send cannot acknowledge a replacement; finally abandons it.
                context.cancel('Bridge response could not be queued');
            }
        }
    } finally {
        stopObserving();
        context.dispose();
        if (requests.get(message.id) === context) requests.delete(message.id);
    }
};

/** 不再自动连：停在「未连接」，带一句原因。 */
const refuse = (error: string, loud: boolean): void => {
    socket = null;
    auto = false;
    set({phase: 'error', error});
    if (loud) toast.error(t(error));
};

/** MCP 进程不在：隔一会儿再试。 */
const wait = (error: string): void => {
    socket = null;
    set({phase: 'waiting', error});
    retryTimer = window.setTimeout(reconnect, WAIT_MS[Math.min(waits, WAIT_MS.length - 1)]);
    waits += 1;
};

/** 只开放查看源码的作品：不连，界面上说明原因。 */
function refuseReadOnly(): void {
    auto = false;
    set({phase: 'idle', error: tm('这个作品只开放查看源码，不能连接 CLI')});
}

function connect(): void {
    if (isSourceReadOnly()) {
        refuseReadOnly();
        return;
    }
    const ws = new WebSocket(endpoint);
    socket = ws;
    let paired = false;
    /** 桥说明了拒绝原因：之后跟着来的 close 不能把原因盖掉 */
    let refused = false;
    ws.onopen = () => ws.send(JSON.stringify({type: 'pair', code, ...projectState()}));
    ws.onmessage = event => {
        if (socket !== ws) return;
        let message: Request & {type?: string; code?: string};
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }
        if (!message || typeof message !== 'object') return;
        if (message.type === 'paired') {
            if (message.generation !== projectOperationState().generation || typeof message.session !== 'string') return;
            bridgeSession = message.session;
            paired = true;
            everPaired = true;
            retry = 0;
            waits = 0;
            if (!deviceMode) rememberCode(code);
            if (fromUser || toldLost) toast.success(deviceMode ? t('CLI 已连接') : t('已连接本机 MCP'));
            fromUser = false;
            toldLost = false;
            set({phase: 'paired', error: ''});
            return;
        }
        if (message.type === 'pair-error') {
            refused = true;
            const loud = fromUser || everPaired;
            if (deviceMode) {
                deviceAuthorized = false; cancelRequests(); bridgeSession = ''; socket = null;
                ws.close(); set({phase: 'waiting', error: ''});
                retryTimer = window.setTimeout(reconnect, 1000); return;
            }
            if (message.code === 'E_BAD_CODE') {
                rememberCode(null);
                refuse(everPaired ? EXPIRED : BAD_CODE, loud);
            } else {
                refuse(message.code === 'E_ALREADY_PAIRED' ? TAKEN : REJECTED, loud);
            }
            return;
        }
        if (message.type === 'cancel' && Number.isSafeInteger(message.id)) {
            requests.get(message.id)?.cancel('Bridge cancelled this request');
            return;
        }
        if (message.type !== 'request' || !Number.isSafeInteger(message.id) ||
            typeof message.generation !== 'string' || typeof message.session !== 'string' ||
            typeof message.method !== 'string' || requests.has(message.id)) return;
        void answer(ws, message);
    };
    ws.onclose = event => {
        if (socket === ws) { cancelRequests(); bridgeSession = ''; }
        // 自己断开的、已经被新的一次配对顶掉的、桥已经说了原因的，不算数
        if (socket !== ws || refused) return;
        // 没说原因的 1008：老版本的桥
        if (event.code === 1008 && deviceMode) {
            deviceAuthorized = false; socket = null;
            set({phase: 'waiting', error: ''}); retryTimer = window.setTimeout(reconnect, 1000); return;
        }
        if (event.code === 1008) {
            if (everPaired) rememberCode(null);
            refuse(everPaired ? EXPIRED : REJECTED, fromUser || everPaired);
            return;
        }
        if (paired || state.phase === 'reconnecting') {
            if (retry < RETRY_MS.length) {
                socket = null;
                set({phase: 'reconnecting', error: ''});
                retryTimer = window.setTimeout(reconnect, RETRY_MS[retry]);
                retry += 1;
                return;
            }
            toast.warn(deviceMode ? t('CLI 已断开') : t('本机 MCP 已断开'));
            toldLost = true;
            retry = 0;
            wait(LOST);
            return;
        }
        if (!auto) {
            socket = null;
            set({phase: 'error', error: REFUSED});
            return;
        }
        wait(state.error || REFUSED);
    };
}

const stop = (): void => {
    discoveryEpoch++; discovery?.abort(); discovery = null; deviceAuthorized = false;
    cancelRequests();
    bridgeSession = '';
    window.clearTimeout(retryTimer);
    const ws = socket;
    socket = null;
    retry = 0;
    waits = 0;
    ws?.close();
};

/** 用配对码连接。已经连着的会先断开。MCP 还没开也没关系，开了会自己连上。 */
export const pairLocalMcp = (pairingCode: string): void => {
    const trimmed = pairingCode.trim();
    if (!trimmed) return;
    stop(); deviceMode = false;
    code = trimmed;
    auto = true;
    fromUser = true;
    everPaired = false;
    toldLost = false;
    rememberCode(trimmed);
    set({phase: 'connecting', error: ''});
    connect();
};

/** 打开编辑器时调一次：记着上次的配对码就悄悄连。 */
export const resumeLocalMcp = (): void => {
    installDesktopUpPrompt();
    if (clientBridge()?.desktopCli && !getSettings().desktopCliAutoDetect) return;
    if (state.phase !== 'idle') return;
    if (deviceMode) {auto = true; fromUser = false; void discoverDevice(); return;}
    const saved = rememberedLocalMcpCode();
    if (!saved || state.phase !== 'idle') return;
    code = saved;
    auto = true;
    fromUser = false;
    set({phase: 'connecting', error: ''});
    connect();
};

/** 断开（或不再等），回到未连接。记着的码留着，下次打开编辑器还会自动连。 */
export const disconnectLocalMcp = (): void => {
    stop();
    auto = false;
    code = '';
    set({phase: 'idle', error: ''});
};

/** 连着（或正在把断掉的连回来）。顶栏的小标记只在这时出现。 */
export const isLocalMcpLive = (s: LocalMcpState): boolean => s.phase === 'paired' || s.phase === 'reconnecting';
