/**
 * 协作服务的 HTTP 接口。
 *
 * 服务地址按生产标准固定读取：宿主注入（`GandiEditorHost.collabUrl`）→ 构建变量 `VITE_COLLAB_URL`
 * （仅本地开发期允许 `?collab=<url>` 覆盖与 `http://127.0.0.1:1234` 兜底）。
 *
 * 账号来源：
 *  1. 同源网页版：站点账号 Cookie（`siteSignIn` / `siteSession`）；
 *  2. 桌面端：由项目管理器统一通过系统浏览器 OAuth 交接完成登录（`performHandoffSignIn`），
 *     各编辑器窗口自动共享登录态；
 *  3. 嵌在宿主里：宿主替编辑器换好协作会话（`adoptSession`）；
 *  4. 本地开发：测试账号（`signIn`）。
 */
import {t} from '@/i18n';
import {clientBridge} from '@/client/mode';
import {isSameOriginUrl, normalizeCollabUrl} from './invite';

export interface Profile {
    uid: string;
    name: string;
    avatar: string;
}

export interface RoomInfo {
    id: string;
    name: string;
    owner: string;
    generation: number;
    initialized: boolean;
    created_at: number;
}

export interface Group {
    id: string;
    name: string;
    perms: string[];
}

export interface Member {
    uid: string;
    name: string;
    avatar: string;
    group: string | null;
    owner: boolean;
}

export interface Invite {
    token: string;
    group: string;
    created_by: string;
    created_at: number;
}

export interface RoomDetail {
    room: RoomInfo;
    groups: Group[];
    members: Member[];
    online: string[];
    perms: string[];
    limits: {humans: number; groups: number};
    /** 能勾给权限组的项（不含所有者专属的「编辑权限组」）。 */
    allPerms: string[];
    /** 我是不是所有者：权限组只有所有者能编辑。 */
    isOwner: boolean;
}

export interface HistoryEntry {
    id: number;
    generation: number;
    reason: string;
    created_at: number;
    bytes: number;
}

export interface InvitePreview {
    roomId: string;
    roomName: string;
    ownerUid: string;
    ownerName: string;
    ownerAvatar: string;
    groupId: string;
    groupName: string;
    memberCount: number;
    maxMembers: number;
    initialized: boolean;
    alreadyMember: boolean;
    isOwner: boolean;
}

export class ApiError extends Error {
    constructor (
        readonly status: number,
        message: string,
        readonly code?: string,
        readonly limit?: number
    ) {
        super(message);
    }
}

export const errorMessage = (e: unknown, fallback = ''): string => {
    if (e instanceof Error && e.message) return e.message;
    if (typeof e === 'string' && e.trim()) return e.trim();
    return fallback || String(e ?? '');
};

const TOKEN_KEY = 'gandi3.collab.session';
const PROFILE_KEY = 'gandi3.collab.profile';
const SESSIONS_KEY = 'gandi3.collab.sessions';
const DEFAULT_LOCAL_COLLAB = 'http://127.0.0.1:1234';

interface StoredSession {
    token: string;
    profile: Profile;
}

const envCollabUrl = (): string => {
    const env = (import.meta as unknown as {env?: Record<string, string>}).env;
    return normalizeCollabUrl(env?.VITE_COLLAB_URL);
};

const envInviteBase = (): string => {
    const env = (import.meta as unknown as {env?: Record<string, string>}).env;
    return normalizeCollabUrl(env?.VITE_GANDI_COLLAB_INVITE_BASE);
};

/** 当前构建或宿主是否配置了协作服务地址。 */
export const collabConfigured = (): boolean =>
    Boolean(normalizeCollabUrl(clientBridge()?.collabUrl) || envCollabUrl());

/** 当前生效的协作服务基地址（末尾无斜杠）。生产环境严格来自宿主或构建变量 VITE_COLLAB_URL。 */
export const collabBase = (): string => {
    if (clientBridge()?.collaboration) return normalizeCollabUrl(clientBridge()?.collabUrl) || envCollabUrl();
    if (import.meta.env.DEV) {
        const fromQuery = normalizeCollabUrl(new URLSearchParams(location.search).get('collab'));
        if (fromQuery) return fromQuery;
    }
    return normalizeCollabUrl(clientBridge()?.collabUrl) || envCollabUrl() || DEFAULT_LOCAL_COLLAB;
};

/** 公开网页邀请链接前缀（桌面端用于拼可点击的邀请链接）；未配置时返回空串。 */
export const collabInviteBase = (): string =>
    normalizeCollabUrl(clientBridge()?.collabInviteBase) || envInviteBase();

/** 当前页面与协作服务是否同源。 */
export const sameOriginWithCollab = (): boolean => isSameOriginUrl(collabBase(), location.href);

const readStoredSessions = (): Record<string, StoredSession> => {
    try {
        const raw = JSON.parse(window.localStorage.getItem(SESSIONS_KEY) || '{}');
        return raw && typeof raw === 'object' ? raw as Record<string, StoredSession> : {};
    } catch {
        return {};
    }
};

const writeStoredSessions = (map: Record<string, StoredSession>): void => {
    try {
        if (Object.keys(map).length === 0) {
            window.localStorage.removeItem(SESSIONS_KEY);
        } else {
            window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(map));
        }
    } catch {
        // 隐私模式或空间满时降级为仅 sessionStorage
    }
};

const isHostManagedAuth = (): boolean =>
    Boolean(clientBridge()?.collaboration || clientBridge()?.desktopCollabAuth);

const loadSessionForCurrentBase = (): StoredSession | null => {
    if (clientBridge()?.collaboration) return null;
    if (!isHostManagedAuth()) {
        const saved = readStoredSessions()[collabBase()];
        if (saved?.token && saved?.profile?.uid) {
            return saved;
        }
    }
    try {
        const tVal = sessionStorage.getItem(TOKEN_KEY);
        const pVal = JSON.parse(sessionStorage.getItem(PROFILE_KEY) || 'null') as Profile | null;
        if (tVal && pVal?.uid) {
            return {token: tVal, profile: pVal};
        }
    } catch {
        // ignore
    }
    return null;
};

let initialSession = loadSessionForCurrentBase();
let token: string | null = initialSession?.token ?? null;
let profile: Profile | null = initialSession?.profile ?? null;
initialSession = null;

export const currentProfile = (): Profile | null => profile;

export const signedIn = (): boolean => !!token && !!profile;

const authListeners = new Set<() => void>();
let authVersion = 0;

export const onAuthChanged = (fn: () => void): (() => void) => {
    authListeners.add(fn);
    return () => authListeners.delete(fn);
};

/** 登录状态的版本号：每次登录 / 退出加一，给 useSyncExternalStore 用 */
export const authRevision = (): number => authVersion;

const notifyAuth = (): void => {
    authVersion++;
    authListeners.forEach(fn => fn());
};

const syncFromStorage = (): void => {
    if (isHostManagedAuth()) return;
    const next = loadSessionForCurrentBase();
    const nextToken = next?.token ?? null;
    const nextUid = next?.profile?.uid ?? null;
    const nextName = next?.profile?.name ?? null;
    if (nextToken === token && nextUid === (profile?.uid ?? null) && nextName === (profile?.name ?? null)) {
        return;
    }
    token = nextToken;
    profile = next?.profile ?? null;
    if (token && profile) {
        sessionStorage.setItem(TOKEN_KEY, token);
        sessionStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } else {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(PROFILE_KEY);
    }
    notifyAuth();
};

if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
        if (event.key === SESSIONS_KEY) {
            syncFromStorage();
        }
    });
}

const request = async <T>(
    method: string,
    path: string,
    body?: unknown,
    opts: {raw?: boolean; credentials?: RequestCredentials; signal?: AbortSignal; baseUrl?: string; authToken?: string | null} = {}
): Promise<T> => {
    const base = opts.baseUrl ?? collabBase();
    const headers: Record<string, string> = {};
    const effectiveToken = opts.authToken !== undefined ? opts.authToken : (opts.baseUrl ? null : token);
    if (effectiveToken) {
        headers.authorization = `Bearer ${effectiveToken}`;
    }
    let payload: BodyInit | undefined;
    if (opts.raw) {
        payload = body as BodyInit;
        headers['content-type'] = 'application/octet-stream';
    } else if (body !== undefined) {
        payload = JSON.stringify(body);
        headers['content-type'] = 'application/json';
    }
    const sameOrigin = isSameOriginUrl(base, location.href);
    const credentials = opts.credentials ?? (sameOrigin ? 'include' : 'omit');
    const res = await fetch(base + path, {
        method,
        headers,
        body: payload,
        credentials,
        signal: opts.signal
    });
    const type = res.headers.get('content-type') || '';
    if (!res.ok) {
        let message = res.statusText;
        let code: string | undefined;
        let limit: number | undefined;
        if (type.includes('json')) {
            const parsed = await res.json().catch(() => null) as {error?: string; code?: string; limit?: number} | null;
            if (parsed?.error) message = parsed.error;
            if (typeof parsed?.code === 'string') code = parsed.code;
            if (typeof parsed?.limit === 'number') limit = parsed.limit;
        }
        if (res.status === 401 && effectiveToken === token && opts.authToken === undefined &&
            path !== '/api/session' && !path.startsWith('/api/auth/handoff')) {
            signOut();
            void clientBridge()?.desktopCollabAuth?.clearSession?.();
        }
        throw new ApiError(res.status, message, code, limit);
    }
    if (type.includes('json')) {
        return await res.json() as T;
    }
    return new Uint8Array(await res.arrayBuffer()) as unknown as T;
};

/** 协作服务接受哪几种登录：站点账号（OAuth）、桌面/跨源浏览器交接登录（handoff）、测试账号。 */
export interface LoginOptions {
    site: boolean;
    dev: boolean;
    handoff?: boolean;
    ccw?: boolean;
}

/** 老版本的协作服务没有这个接口（404）：按只有测试账号处理；网络不可达时抛出以便界面提示。 */
export const loginOptions = async (baseUrl?: string): Promise<LoginOptions> => {
    try {
        return await request<LoginOptions>('GET', '/api/login-options', undefined, {baseUrl});
    } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
            return {site: false, dev: true, handoff: false};
        }
        throw e;
    }
};

/** 站点账号已经登录着（反馈中心、创意工坊用的同一个账号）时直接换一个协作会话；没登录返回 null。 */
export const siteSession = async (): Promise<Profile | null> => {
    try {
        return adoptSession(await request<{token: string; profile: Profile}>(
            'POST',
            '/api/feedback/auth/collab-session',
            undefined,
            {credentials: 'include'}
        ));
    } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
            return null;
        }
        throw e;
    }
};

const SITE_LOGIN_TIMEOUT_MS = 5 * 60_000;

/*
 * 同源网页版用站点账号（KukeAuth）登录：在小窗口里走一遍站点的登录，编辑器这边轮询，
 * 登录完成就换协作会话、关掉小窗口。整页跳过去会丢掉编辑器里没保存的作品，所以不跳。
 */
export const siteSignIn = (): Promise<Profile> => {
    const popup = window.open(`${collabBase()}/api/feedback/auth/login?return=collab`, 'gandi-login',
        'popup,width=480,height=720');
    if (!popup) {
        return Promise.reject(new Error(t('浏览器拦截了登录窗口。请允许此网站打开弹出窗口后再试。')));
    }
    const started = Date.now();
    return new Promise((resolve, reject) => {
        const tick = async (): Promise<void> => {
            try {
                const who = await siteSession();
                if (who) {
                    popup.close();
                    resolve(who);
                    return;
                }
            } catch (e) {
                popup.close();
                reject(e);
                return;
            }
            if (popup.closed) {
                reject(new Error(t('登录窗口已关闭，没有完成登录。')));
                return;
            }
            if (Date.now() - started > SITE_LOGIN_TIMEOUT_MS) {
                popup.close();
                reject(new Error(t('登录超时，请重试。')));
                return;
            }
            window.setTimeout(() => void tick(), 1000);
        };
        window.setTimeout(() => void tick(), 1000);
    });
};

interface HandoffStart {
    id: string;
    pollSecret: string;
    loginUrl: string;
    expiresIn?: number;
}

interface HandoffPoll {
    status: 'pending' | 'ready';
    token?: string;
    profile?: Profile;
}

const waitDelay = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
    if (signal?.aborted) {
        reject(new Error(t('已取消登录。')));
        return;
    }
    const onAbort = (): void => {
        window.clearTimeout(timer);
        reject(new Error(t('已取消登录。')));
    };
    const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, {once: true});
});

/**
 * 执行一次浏览器 OAuth 交接登录并返回原始会话 `{token, profile}`（供桌面项目管理器与编辑器共用）。
 */
export const performHandoffSignIn = async (opts: {
    baseUrl?: string;
    openUrl?: (url: string) => Promise<void> | void;
    signal?: AbortSignal;
} = {}): Promise<{token: string; profile: Profile}> => {
    const base = opts.baseUrl ?? collabBase();
    const start = await request<HandoffStart>('POST', '/api/auth/handoff', undefined, {
        signal: opts.signal,
        baseUrl: base
    });
    if (!start?.id || !start?.pollSecret || !start?.loginUrl) {
        throw new Error(t('协作服务返回了无效的登录会话。'));
    }
    let loginUrl: URL;
    try {
        loginUrl = new URL(start.loginUrl, base + '/');
    } catch {
        throw new Error(t('协作服务返回了无效的登录地址。'));
    }
    if (loginUrl.protocol !== 'http:' && loginUrl.protocol !== 'https:') {
        throw new Error(t('协作服务返回了不受支持的登录地址。'));
    }
    const openExternal = opts.openUrl ?? clientBridge()?.openExternal;
    let popup: Window | null = null;
    if (openExternal) {
        try {
            await openExternal(loginUrl.toString());
        } catch (e) {
            throw new Error(t('无法打开系统浏览器：{message}', {message: errorMessage(e)}));
        }
    } else {
        popup = window.open(loginUrl.toString(), 'gandi-login', 'popup,width=480,height=720');
        if (!popup) {
            throw new Error(t('浏览器拦截了登录窗口。请允许此网站打开弹出窗口后再试。'));
        }
    }
    const timeoutMs = Math.min(Math.max(60_000, (start.expiresIn ?? 300) * 1000), SITE_LOGIN_TIMEOUT_MS);
    const deadline = Date.now() + timeoutMs;
    const pollPath = `/api/auth/handoff/${encodeURIComponent(start.id)}/poll`;
    try {
        while (Date.now() < deadline) {
            await waitDelay(1200, opts.signal);
            let res: HandoffPoll;
            try {
                res = await request<HandoffPoll>('POST', pollPath, {pollSecret: start.pollSecret}, {
                    signal: opts.signal,
                    baseUrl: base
                });
            } catch (e) {
                if (opts.signal?.aborted) {
                    throw new Error(t('已取消登录。'));
                }
                if (e instanceof ApiError && (e.status === 404 || e.status === 410)) {
                    throw new Error(t('登录会话已过期，请重试。'));
                }
                if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
                    throw e;
                }
                // 短暂网络波动继续重试
                continue;
            }
            if (res.status === 'ready' && res.token && res.profile) {
                popup?.close();
                return {token: res.token, profile: res.profile};
            }
            if (popup?.closed) {
                throw new Error(t('登录窗口已关闭，没有完成登录。'));
            }
        }
        throw new Error(t('登录超时，请重试。'));
    } catch (e) {
        popup?.close();
        throw e;
    }
};

/** 跨源客户端的浏览器 OAuth 交接登录并写入当前编辑器会话。 */
export const handoffSignIn = async (opts: {signal?: AbortSignal} = {}): Promise<Profile> => {
    const session = await performHandoffSignIn(opts);
    return adoptSession(session);
};

/*
 * 测试账号登录：只有协作服务开着测试登录（本地开发）时才有。能不能登、登成什么 uid 由协作服务决定
 * （同时接受站点登录的服务会把测试账号放进单独的命名空间，冒充不了真实用户）。
 */
export const signIn = async (dev: {uid: string; name: string}): Promise<Profile> => {
    const r = await request<{token: string; profile: Profile}>('POST', '/api/session', dev);
    return adoptSession(r);
};

/** 宿主替编辑器换好的协作会话（宿主管账号时用，编辑器自己不登录）。 */
export const adoptSession = (session: {token: string; profile: Profile}): Profile => {
    if (typeof session?.token !== 'string' || !session.token || typeof session.profile?.uid !== 'string' ||
        !session.profile.uid) {
        throw new Error('Invalid collaboration session');
    }
    token = session.token;
    profile = {
        uid: session.profile.uid,
        name: String(session.profile.name || session.profile.uid),
        avatar: String(session.profile.avatar || '')
    };
    if (!clientBridge()?.collaboration) {
        sessionStorage.setItem(TOKEN_KEY, token);
        sessionStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    }
    if (!isHostManagedAuth()) {
        const all = readStoredSessions();
        all[collabBase()] = {token, profile};
        writeStoredSessions(all);
    }
    notifyAuth();
    return profile;
};

export const signOut = (): void => {
    token = null;
    profile = null;
    if (!clientBridge()?.collaboration) {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(PROFILE_KEY);
    }
    if (!isHostManagedAuth()) {
        const all = readStoredSessions();
        if (Object.prototype.hasOwnProperty.call(all, collabBase())) {
            delete all[collabBase()];
            writeStoredSessions(all);
        }
    }
    notifyAuth();
};

const expectedGeneration = (generation?: number): string => generation === undefined ? '' : `?generation=${generation}`;

export const api = {
    me: () => request<Profile>('GET', '/api/me'),
    rooms: () => request<{rooms: RoomInfo[]}>('GET', '/api/rooms').then(r => r.rooms),
    createRoom: (name: string) => request<{room: RoomInfo}>('POST', '/api/rooms', {name}).then(r => r.room),
    room: (id: string) => request<RoomDetail>('GET', `/api/rooms/${id}`),
    renameRoom: (id: string, name: string) => request('PATCH', `/api/rooms/${id}`, {name}),
    deleteRoom: (id: string, generation?: number) => request('DELETE', `/api/rooms/${id}${expectedGeneration(generation)}`),
    ticket: (id: string) => request<{ticket: string}>('POST', `/api/rooms/${id}/ticket`).then(r => r.ticket),
    document: (id: string) => request<Uint8Array>('GET', `/api/rooms/${id}/document`),
    putDocument: (id: string, update: Uint8Array, generation?: number) =>
        request<{generation: number}>('PUT', `/api/rooms/${id}/document${expectedGeneration(generation)}`, update, {raw: true}),
    history: (id: string) => request<{history: HistoryEntry[]}>('GET', `/api/rooms/${id}/history`).then(r => r.history),
    restore: (id: string, hid: number, generation: number) =>
        request<{generation: number}>('POST', `/api/rooms/${id}/history/${hid}/restore${expectedGeneration(generation)}`),
    createGroup: (id: string, name: string, perms: string[]) =>
        request<{group: Group}>('POST', `/api/rooms/${id}/groups`, {name, perms}).then(r => r.group),
    updateGroup: (id: string, gid: string, patch: {name?: string; perms?: string[]}) =>
        request<{group: Group}>('PATCH', `/api/rooms/${id}/groups/${gid}`, patch).then(r => r.group),
    deleteGroup: (id: string, gid: string) => request('DELETE', `/api/rooms/${id}/groups/${gid}`),
    moveMember: (id: string, uid: string, group: string) =>
        request('PATCH', `/api/rooms/${id}/members/${uid}`, {group}),
    removeMember: (id: string, uid: string) => request('DELETE', `/api/rooms/${id}/members/${uid}`),
    invites: (id: string) => request<{invites: Invite[]}>('GET', `/api/rooms/${id}/invites`).then(r => r.invites),
    createInvite: (id: string, group: string) =>
        request<{invite: Invite}>('POST', `/api/rooms/${id}/invites`, {group}).then(r => r.invite),
    revokeInvite: (id: string, tokenId: string) => request('DELETE', `/api/rooms/${id}/invites/${tokenId}`),
    previewInvite: (tokenId: string) =>
        request<InvitePreview>('GET', `/api/invites/${encodeURIComponent(tokenId)}`),
    acceptInvite: (tokenId: string) =>
        request<{room: string}>('POST', `/api/invites/${encodeURIComponent(tokenId)}/accept`).then(r => r.room),
    hasAsset: async (room: string, name: string): Promise<boolean> => {
        const {url, headers} = assetRequest(room, name);
        return (await fetch(url, {method: 'HEAD', headers, credentials: sameOriginWithCollab() ? 'include' : 'omit'})).ok;
    },
    /**
     * 进房预取用：一次要一批素材的对象存储直连地址（服务端按房间成员身份签发，几分钟后过期）。
     * 老的协作服务没有这个接口（404）、或没配对象存储时给空表：调用方全部走 assetRequest 那条老路。
     */
    signAssets: (room: string, names: string[], signal?: AbortSignal) =>
        request<{urls: Record<string, string>}>('POST', `/api/rooms/${room}/assets-sign`, {names}, {signal})
            .then(r => r.urls ?? {}),
    putAsset: (room: string, name: string, data: Uint8Array) =>
        request('PUT', `/api/rooms/${room}/assets/${name}`, data, {raw: true}),
    /** 自检修正了什么（见 SyncEngine 的 onDrift），报给协作服务 */
    diagnostic: (room: string, kind: string, detail: unknown) =>
        request('POST', `/api/rooms/${room}/diagnostics`, {kind, detail})
};

/** 供桌面项目管理器等独立窗口携带显式会话令牌调用协作服务端接口。 */
export const desktopCollabApi = {
    previewInvite: (baseUrl: string, tokenId: string, authToken?: string | null) =>
        request<InvitePreview>('GET', `/api/invites/${encodeURIComponent(tokenId)}`, undefined, {
            baseUrl,
            authToken: authToken ?? null
        }),
    acceptInvite: (baseUrl: string, tokenId: string, authToken: string) =>
        request<{room: string}>('POST', `/api/invites/${encodeURIComponent(tokenId)}/accept`, undefined, {
            baseUrl,
            authToken
        }).then(r => r.room),
    rooms: (baseUrl: string, authToken: string) =>
        request<{rooms: RoomInfo[]; limits?: {ownedRooms?: number}}>('GET', '/api/rooms', undefined, {
            baseUrl,
            authToken
        }),
    room: (baseUrl: string, roomId: string, authToken: string) =>
        request<RoomDetail>('GET', `/api/rooms/${encodeURIComponent(roomId)}`, undefined, {
            baseUrl,
            authToken
        }),
    deleteRoom: (baseUrl: string, roomId: string, authToken: string) =>
        request('DELETE', `/api/rooms/${encodeURIComponent(roomId)}`, undefined, {
            baseUrl,
            authToken
        })
};

/** 协作服务只把资源给本房间的成员，所以读资源也得带令牌；scratch-storage 的 web store 认这种请求配置。 */
export const assetRequest = (room: string, name: string): {url: string; headers: Record<string, string>} => ({
    url: `${collabBase()}/api/rooms/${room}/assets/${name}`,
    headers: token ? {authorization: `Bearer ${token}`} : {}
});
