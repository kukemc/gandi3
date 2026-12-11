/**
 * 协作里的人长什么样：名字、头像。
 *
 * 默认用协作服务给的资料（在线状态里的 user、房间成员名单）。宿主可以通过 `collabIdentity.resolveUser`
 * 换成自己账号体系里的资料（接入其他社区的协作时，头像、昵称都由那边的账号系统决定），编辑器不关心来源。
 * 同一个 uid 只问宿主一次，结果缓存在这里；宿主资料变了可以调 `refreshCollabIdentity()` 清缓存重取。
 */
import {useSyncExternalStore} from 'react';
import {clientBridge, type HostCollabUser} from '@/client/mode';

interface Known {
    name: string;
    avatar: string;
}

/** 协作服务给的资料 */
const fromServer = new Map<string, Known>();
/** 宿主补充 / 覆盖的资料（undefined = 还没问；null = 问过了没有） */
const fromHost = new Map<string, Partial<Known> | null>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
let revision = 0;

const notify = (): void => {
    revision++;
    listeners.forEach(fn => fn());
};

const safeAvatar = (url: unknown): string => {
    const s = typeof url === 'string' ? url.trim() : '';
    return /^(https?:|data:image\/|blob:)/i.test(s) ? s : '';
};

let hostWatched = false;
const watchHost = (): void => {
    if (hostWatched) return;
    const onChanged = clientBridge()?.collabIdentity?.onChanged;
    if (!onChanged) return;
    hostWatched = true;
    onChanged(() => refreshCollabIdentity());
};

const askHost = (user: HostCollabUser): void => {
    watchHost();
    const resolve = clientBridge()?.collabIdentity?.resolveUser;
    if (!resolve || fromHost.has(user.uid) || asking.has(user.uid)) return;
    asking.add(user.uid);
    Promise.resolve()
        .then(() => resolve(user))
        .then(r => {
            fromHost.set(user.uid, r ? {
                ...(typeof r.name === 'string' && r.name.trim() ? {name: r.name.trim()} : {}),
                ...(safeAvatar(r.avatar) ? {avatar: safeAvatar(r.avatar)} : {})
            } : null);
        }, () => {
            fromHost.set(user.uid, null);
        })
        .finally(() => {
            asking.delete(user.uid);
            notify();
        });
};

/** 记下协作服务给的资料（在线状态、成员名单拿到时调用）。 */
export const rememberCollabUsers = (users: Array<{uid: string; name?: string; avatar?: string}>): void => {
    let changed = false;
    for (const u of users) {
        if (!u?.uid) continue;
        const next: Known = {name: String(u.name ?? ''), avatar: safeAvatar(u.avatar)};
        const prev = fromServer.get(u.uid);
        if (!prev || prev.name !== next.name || (next.avatar && prev.avatar !== next.avatar)) {
            fromServer.set(u.uid, prev && !next.avatar ? {...next, avatar: prev.avatar} : next);
            changed = true;
        }
        askHost({uid: u.uid, name: next.name, avatar: next.avatar});
    }
    if (changed) notify();
};

/** 一个人现在该显示的名字和头像（头像可能是空串：显示首字）。 */
export const collabUser = (uid: string, fallbackName = ''): Known => {
    const server = fromServer.get(uid);
    const host = fromHost.get(uid);
    const name = host?.name || server?.name || fallbackName;
    const avatar = host?.avatar || server?.avatar || '';
    if (!fromHost.has(uid)) askHost({uid, name, avatar});
    return {name, avatar};
};

/** 宿主账号资料变了：清掉宿主那边的缓存，重新问。 */
export const refreshCollabIdentity = (): void => {
    fromHost.clear();
    notify();
};

const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
};

/** 在 React 里读某个人的名字和头像，资料到了自动刷新。 */
export const useCollabUser = (uid: string, fallbackName = ''): Known => {
    useSyncExternalStore(subscribe, () => revision);
    return collabUser(uid, fallbackName);
};
