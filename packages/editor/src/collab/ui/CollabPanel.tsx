import React, {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {t, tm} from '@/i18n';
import {toast} from '@/ui/toast';
import {
    adoptSession, api, ApiError, authRevision, collabBase, collabInviteBase, currentProfile, errorMessage,
    Group, handoffSignIn, Invite, LoginOptions, loginOptions, onAuthChanged, RoomDetail,
    sameOriginWithCollab, signedIn, signIn, signOut, siteSession, siteSignIn
} from '../client/api';
import {formatInviteShare} from '../client/invite';
import {clientBridge, type HostCollaboration, type HostDesktopCollabAuth} from '@/client/mode';
import {
    fatalMessageKey, closeCurrentRoom, confirmCollabWrites, getCollabState, joinRoom, leaveRoom, onCollabState, onRosterChanged,
    prepareCollabExit, prepareCollabOffline
} from '../session';
import {CLOSE_UNAUTHORIZED} from '../client/provider';
import Dropdown from './Dropdown';
import AvatarFace from './AvatarFace';
import {rememberCollabUsers, useCollabUser} from '../identity';
import './collab.css';

/**
 * 协作管理：登录、我的房间、成员、权限组、邀请。
 */

/** 权限项的显示名。键是权限 id（和服务端 perms.rs 一致），不进界面。 */
const PERM_LABEL: Record<string, string> = {
    'edit.blocks': tm('积木、注释、变量'),
    'edit.costumes': tm('造型'),
    'edit.sounds': tm('声音'),
    'edit.sprites': tm('角色的增删和属性'),
    'edit.scenes': tm('场景'),
    'edit.library': tm('资源库'),
    'edit.code': tm('代码文件'),
    'edit.engine': tm('引擎物体、物理、光照'),
    'edit.project': tm('作品设置、扩展、监视器'),
    'lock.takeover': tm('接管编辑权（无需确认）'),
    'manage.members': tm('邀请和管理成员'),
    'manage.groups': tm('编辑权限组'),
    'project.import': tm('导入 / 回退整个作品'),
    'project.publish': tm('发布'),
    comment: tm('评论')
};

const FATAL_TEXT: Record<string, string> = {
    removed: tm('你已被移出这个协作，或登录已失效'),
    forbidden: tm('刚才的修改超出了你的权限，已被撤回。请重新进入'),
    full: tm('房间人数已满'),
    replaced: tm('作品已被整体替换（导入或回退），请重新进入'),
    closed: tm('连接已断开')
};

const copyText = async (text: string, message: string): Promise<void> => {
    try {
        await navigator.clipboard?.writeText(text);
        toast.info(message, {life: 2500});
    } catch {
        toast.error(t('无法复制到剪贴板，请手动复制。'));
    }
};

const confirmCloseCollaboration = (hasLocalSync: boolean): boolean => window.confirm(
    hasLocalSync
        ? t('关闭协作将把云端最新作品拉取并保存到本地，随后从云端删除该协作数据并断开其他协作者连接。确定关闭？')
        : t('关闭协作将从云端永久移除此作品及其协作历史，并断开其他协作者的连接。请先下载本地副本。确定关闭？')
);

/** 成员名单里的头像：右下角的小点表示在线。 */
const MemberAvatar: React.FC<{uid: string; name: string; online: boolean}> = ({uid, name, online}) => {
    const user = useCollabUser(uid, name);
    return (
        <span className="collab-member-avatar" style={{background: colourOfUid(uid)}}>
            <AvatarFace avatar={user.avatar} name={user.name || name} />
            <span className={`collab-dot${online ? ' is-on' : ''}`} />
        </span>
    );
};

const MemberName: React.FC<{uid: string; name: string; self: boolean}> = ({uid, name, self}) => {
    const user = useCollabUser(uid, name);
    return <span className="collab-item-name">{user.name || name}{self ? ` (${t('我')})` : ''}</span>;
};

const AVATAR_COLOURS = ['#e5484d', '#3e63dd', '#30a46c', '#f76b15', '#8e4ec6', '#12a594', '#d6409f', '#ffb224', '#0090ff', '#978365'];
const colourOfUid = (uid: string): string => {
    let h = 0;
    for (let i = 0; i < uid.length; i++) h = (h * 31 + uid.charCodeAt(i)) >>> 0;
    return AVATAR_COLOURS[h % AVATAR_COLOURS.length];
};

/** 桌面客户端账号统一在项目管理器登录，编辑器未登录时只引导前往项目管理器。 */
const DesktopSignInPrompt: React.FC<{auth: HostDesktopCollabAuth}> = ({auth}) => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const open = async (): Promise<void> => {
        setBusy(true);
        setError(null);
        try {
            await auth.openSignIn();
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="collab-section">
            <p className="collab-hint">{t('请先在项目管理器中登录账号，登录后所有编辑器窗口将自动共享登录状态。')}</p>
            <div className="collab-row">
                <button type="button" className="collab-btn is-primary" disabled={busy} onClick={() => void open()}>
                    {t('前往项目管理器登录')}
                </button>
            </div>
            {error ? <p className="collab-error">{error}</p> : null}
        </div>
    );
};

/*
 * 网页版登录入口：
 *  - 同源网页版：站点账号（Cookie + 弹窗，siteSignIn），站点已登录时自动续接；
 *  - 跨源网页版：浏览器 OAuth 交接（handoffSignIn）；
 *  - 测试账号：仅协作服务显式开启测试登录（本地开发）时显示。
 */
const SignIn: React.FC<{onDone: () => void}> = ({onDone}) => {
    const server = collabBase();
    const sameOrigin = sameOriginWithCollab();
    const [options, setOptions] = useState<LoginOptions | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    const [uid, setUid] = useState('');
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [waitingBrowser, setWaitingBrowser] = useState(false);
    const abortRef = useRef<AbortController | null>(null);
    const done = useRef(onDone);
    done.current = onDone;
    useEffect(() => {
        let live = true;
        setOptions(null);
        setLoadError(null);
        setError(null);
        void loginOptions().then(async o => {
            if (!live) return;
            setOptions(o);
            if (sameOrigin && o.site && await siteSession().catch(() => null) && live) {
                done.current();
            }
        }, e => {
            if (!live) return;
            setLoadError(errorMessage(e, t('无法连接到协作服务。')));
        });
        return () => {
            live = false;
            abortRef.current?.abort();
            abortRef.current = null;
        };
    }, [server, sameOrigin, reloadTick]);
    const run = async (fn: () => Promise<unknown>): Promise<void> => {
        setBusy(true);
        setError(null);
        try {
            await fn();
            onDone();
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };
    const runHandoff = async (): Promise<void> => {
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setBusy(true);
        setWaitingBrowser(true);
        setError(null);
        try {
            await handoffSignIn({signal: ctrl.signal});
            onDone();
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            if (abortRef.current === ctrl) {
                abortRef.current = null;
            }
            setWaitingBrowser(false);
            setBusy(false);
        }
    };
    if (loadError) {
        return (
            <div className="collab-section">
                <p className="collab-error">{t('无法连接到协作服务：{message}', {message: loadError})}</p>
                <div className="collab-row">
                    <button type="button" className="collab-btn" onClick={() => setReloadTick(n => n + 1)}>
                        {t('重试')}
                    </button>
                </div>
            </div>
        );
    }
    if (!options) {
        return <div className="collab-section"><div className="collab-empty">{t('正在读取…')}</div></div>;
    }
    const useSitePopup = sameOrigin && options.site;
    const useHandoff = !useSitePopup && Boolean(options.handoff);
    return (
        <div className="collab-section">
            {useSitePopup ? (
                <>
                    <p className="collab-hint">{t('协作需要登录 Gandi 账号（与反馈中心、创意工坊为同一账号）。')}</p>
                    <div className="collab-row">
                        <button type="button" className="collab-btn is-primary" disabled={busy}
                            onClick={() => void run(siteSignIn)}>
                            {busy ? t('正在登录…') : t('登录')}
                        </button>
                    </div>
                </>
            ) : useHandoff ? (
                <>
                    <p className="collab-hint">{t('将打开浏览器完成账号登录，登录完成后自动返回。')}</p>
                    <div className="collab-row">
                        <button type="button" className="collab-btn is-primary" disabled={busy}
                            onClick={() => void runHandoff()}>
                            {waitingBrowser ? t('等待浏览器完成登录…') : t('在浏览器中登录')}
                        </button>
                        {waitingBrowser ? (
                            <button type="button" className="collab-btn"
                                onClick={() => abortRef.current?.abort()}>
                                {t('取消')}
                            </button>
                        ) : null}
                    </div>
                </>
            ) : !sameOrigin && options.site ? (
                <p className="collab-hint">{t('当前协作服务端尚未开启跨源登录，请升级协作服务或在网页版中使用。')}</p>
            ) : null}
            {options.dev ? (
                <>
                    <p className="collab-hint">{t('使用测试账号登录协作。测试账号仅在此协作服务中有效。')}</p>
                    <div className="collab-row">
                        <input className="collab-input" placeholder="uid" value={uid} onChange={e => setUid(e.target.value)} />
                        <input className="collab-input" placeholder={t('名字')} value={name} onChange={e => setName(e.target.value)} />
                        <button type="button" className="collab-btn" disabled={busy || !uid.trim()}
                            onClick={() => void run(() => signIn({uid: uid.trim(), name: name.trim() || uid.trim()}))}>
                            {t('测试登录')}
                        </button>
                    </div>
                </>
            ) : null}
            {!useSitePopup && !useHandoff && !options.site && !options.dev ? <p className="collab-hint">{t('此协作服务没有开放网页登录。')}</p> : null}
            {error ? <p className="collab-error">{error}</p> : null}
        </div>
    );
};

/*
 * 宿主管账号时（比如桌面客户端）：不显示测试登录，用宿主的账号；不在协作里时只有「开启协作」一个入口，
 * 以前的协作在宿主自己的作品列表里找。能不能开（比如本地作品要先变成在线作品）由宿主判断。
 */
const HostEntry: React.FC<{host: HostCollaboration; onOpen: (id: string) => void}> = ({host, onOpen}) => {
    const [account, setAccount] = useState<{name: string; avatar: string} | null | undefined>(undefined);
    const [gate, setGate] = useState<Awaited<ReturnType<HostCollaboration['startGate']>> | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const refresh = useCallback(() => {
        host.account().then(next => {
            setAccount(next);
            if (next) host.startGate().then(setGate, e => setError((e as Error).message));
        }, () => setAccount(null));
    }, [host]);
    useEffect(() => {
        refresh();
        return host.onAccountChanged?.(refresh);
    }, [host, refresh]);
    const run = async (fn: () => Promise<void>): Promise<void> => {
        setBusy(true);
        setError(null);
        try {
            await fn();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    };
    const start = (): Promise<void> => run(async () => {
        if (host.invitation) {
            adoptSession(await host.session());
            const revision = authRevision();
            const roomId = await api.acceptInvite(host.invitation);
            if (revision !== authRevision()) throw new Error(t('连接已断开'));
            await joinRoom(roomId);
            onOpen(roomId);
            return;
        }
        if (!window.confirm(t('开启协作将上传作品和素材，建议保留本地副本。确定开启协作吗？'))) {
            return;
        }
        if (host.resolveRoom) {
            const bound = await host.resolveRoom(true);
            if (!bound) throw new Error(t('连接已断开'));
            adoptSession(bound.session);
            await joinRoom(bound.roomId);
            host.onRoomCreated?.(bound.roomId);
            onOpen(bound.roomId);
            return;
        }
        adoptSession(await host.session());
        let createdRoomId: string | null = null;
        try {
            const room = await api.createRoom(documentTitle());
            createdRoomId = room.id;
            await joinRoom(room.id);
            host.onRoomCreated?.(room.id);
            onOpen(room.id);
        } catch (e) {
            if (createdRoomId) await removeDraft(createdRoomId).catch(() => undefined);
            throw e;
        }
    });
    if (account === undefined) return <div className="collab-section"><div className="collab-empty">{t('正在读取…')}</div></div>;
    if (!account) {
        return (
            <div className="collab-section">
                <p className="collab-hint">{t('协作需要使用已登录的账号。')}</p>
                <button type="button" className="collab-btn is-primary" disabled={busy}
                    onClick={() => void run(() => host.signIn())}>{t('登录')}</button>
                {error ? <p className="collab-error">{error}</p> : null}
            </div>
        );
    }
    return (
        <div className="collab-section">
            {gate && !gate.ok ? (
                <>
                    <p className="collab-hint">{gate.reason}</p>
                    {gate.action && host.runGateAction ? (
                        <button type="button" className="collab-btn is-primary" disabled={busy}
                            onClick={() => void run(async () => { await host.runGateAction!(); refresh(); })}>
                            {gate.action.label}
                        </button>
                    ) : null}
                </>
            ) : (
                <>
                    <button type="button" className="collab-btn is-primary collab-start-btn" disabled={busy || !gate}
                        onClick={() => void start()}>{busy ? t('正在开启…') : host.invitation ? t('加入协作') : t('开启协作')}</button>
                    <p className="collab-beta-note">{t('当前为测试阶段，协作服务可能不稳定，请妥善保留本地副本。')}</p>
                </>
            )}
            {error ? <p className="collab-error">{error}</p> : null}
        </div>
    );
};

// 进房或宿主绑定失败时，已成功上传的房间必须保留。先查状态以兼容尚不支持条件删除的服务端。
const removeDraft = async (id: string): Promise<void> => {
    const {room} = await api.room(id);
    if (!room.initialized) await api.deleteRoom(id, room.generation);
};

/** 协作名字用作品名（和标题栏同一份记录）。 */
const documentTitle = (): string => {
    const namespace = clientBridge()?.documentNamespace;
    const key = namespace ? `gandi.projectTitle.${namespace}` : 'gandi.projectTitle';
    return (window.localStorage.getItem(key) || '').trim() || t('未命名协作');
};

/** 未进入协作时的精简入口：直接以当前作品文件名开启协作（ID 由服务端随机生成）。 */
const StartCollab: React.FC<{desktopAuth: HostDesktopCollabAuth | null; onOpen: (id: string) => void}> = ({
    desktopAuth, onOpen
}) => {
    const [error, setError] = useState<string | null>(null);
    const [limitHit, setLimitHit] = useState(false);
    const [busy, setBusy] = useState(false);

    const start = async (): Promise<void> => {
        setBusy(true);
        setError(null);
        setLimitHit(false);
        let createdRoomId: string | null = null;
        try {
            const roomName = documentTitle();
            if (desktopAuth?.ensureLocalFile) {
                await desktopAuth.ensureLocalFile(roomName);
            }
            const room = await api.createRoom(roomName);
            createdRoomId = room.id;
            await joinRoom(room.id);
            await desktopAuth?.onRoomBound?.({roomId: room.id, role: 'owner', roomName: room.name});
            await desktopAuth?.syncLocalNow?.().catch(() => undefined);
            onOpen(room.id);
        } catch (e) {
            if (createdRoomId) {
                try {
                    await removeDraft(createdRoomId);
                } catch (cleanupError) {
                    console.warn('[collab] could not remove unfinished collaboration', cleanupError);
                }
            }
            if ((e as {handled?: boolean} | null)?.handled) {
                return;
            }
            if (e instanceof ApiError && (e.status === 409 || e.code === 'room_limit_reached')) {
                setLimitHit(true);
                setError(t('每个账号最多同时开启 {n} 个协作，请先关闭旧的协作后再试。', {n: e.limit ?? 10}));
            } else {
                setError(errorMessage(e));
            }
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="collab-section">
            <button
                type="button"
                className="collab-btn is-primary collab-start-btn"
                disabled={busy}
                onClick={() => void start()}
            >
                {busy ? t('正在开启…') : t('开启协作')}
            </button>
            <p className="collab-beta-note">
                {t('当前为测试阶段，协作服务可能不稳定，请妥善保留本地副本。')}
            </p>
            {error ? <p className="collab-error">{error}</p> : null}
            {limitHit && desktopAuth ? (
                <button
                    type="button"
                    className="collab-btn"
                    onClick={() => void desktopAuth.openSignIn()}
                >
                    {t('前往项目列表管理旧协作')}
                </button>
            ) : null}
        </div>
    );
};

const PermGrid: React.FC<{
    all: string[];
    value: string[];
    mine: string[];
    disabled: boolean;
    onChange: (next: string[]) => void;
}> = ({all, value, mine, disabled, onChange}) => (
    <div className="collab-perms">
        {all.map(p => (
            <label key={p} className={`collab-perm${mine.includes(p) ? '' : ' is-locked'}`}>
                <input
                    type="checkbox"
                    checked={value.includes(p)}
                    disabled={disabled || !mine.includes(p)}
                    onChange={e => onChange(e.target.checked ? [...value, p] : value.filter(x => x !== p))}
                />
                <span>{PERM_LABEL[p] ? t(PERM_LABEL[p]) : p}</span>
            </label>
        ))}
    </div>
);

const Manage: React.FC<{roomId: string}> = ({roomId}) => {
    const [info, setInfo] = useState<RoomDetail | null>(null);
    const [closing, setClosing] = useState(false);
    const [invites, setInvites] = useState<Invite[]>([]);
    const [tab, setTab] = useState<'members' | 'groups' | 'invites'>('members');
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<Group | null>(null);
    const reload = useCallback(async () => {
        try {
            const next = await api.room(roomId);
            rememberCollabUsers(next.members);
            setInfo(next);
            if (next.perms.includes('manage.members')) {
                setInvites(await api.invites(roomId));
            }
        } catch (e) {
            setError((e as Error).message);
        }
    }, [roomId]);
    useEffect(() => {
        void reload();
    }, [reload]);
    /*
     * 有人进出协作：成员和在线状态要跟上。成员表是服务端的快照，面板打开以后不会自己变；有人第一次
     * 用邀请链接进来（新成员）、有人退出又进来，都要重新要一份，不然列表里找不到他。
     * 进出常常是一串（断线重连、几个人同时进），合并一下再要。
     */
    /*
     * 权限变了（有人给我换了组、改了我所在组的勾选、把我升成管理员）：服务端马上推给我（编辑器立刻
     * 变只读 / 可编辑），但面板上的成员表、组、我能不能邀请，是打开面板那一刻要的一份快照 —— 不重新要，
     * 就得关掉再开才对得上。所以推过来的权限一变，就重新要一份。
     */
    const livePerms = useSyncExternalStore(onCollabState, () => getCollabState().perms);
    const permsSig = livePerms.slice().sort().join(',');
    const firstPerms = React.useRef(true);
    useEffect(() => {
        if (firstPerms.current) {
            firstPerms.current = false;
            return;
        }
        void reload();
    }, [permsSig, reload]);
    useEffect(() => {
        let timer = 0;
        const off = onRosterChanged(() => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => void reload(), 250);
        });
        return () => {
            off();
            window.clearTimeout(timer);
        };
    }, [reload]);
    const act = async (fn: () => Promise<unknown>): Promise<void> => {
        setError(null);
        try {
            await fn();
            await reload();
        } catch (e) {
            setError((e as Error).message);
        }
    };
    if (!info) {
        return <div className="collab-empty">{error ?? t('正在读取…')}</div>;
    }
    const me = currentProfile();
    const can = (p: string): boolean => info.perms.includes(p);
    const groupName = (id: string | null): string =>
        id ? info.groups.find(g => g.id === id)?.name ?? id : t('所有者');
    const myGroup = info.members.find(m => m.uid === me?.uid)?.group ?? null;
    const desktopAuth = clientBridge()?.desktopCollabAuth ?? null;
    const closeCollaboration = async (): Promise<void> => {
        if (closing || !confirmCloseCollaboration(Boolean(desktopAuth?.syncLocalNow))) {
            return;
        }
        setError(null);
        setClosing(true);
        try {
            if (!await confirmCollabWrites()) {
                setError(t('未能确认云端写入，已取消关闭协作。请保留本地副本并稍后重试。'));
                return;
            }
            try {
                await prepareCollabOffline();
            } catch (error) {
                if (!window.confirm(t('部分场景素材无法下载到本地：{message}。关闭后这些素材可能无法恢复。仍要从云端删除协作作品吗？', {
                    message: errorMessage(error)
                }))) {
                    return;
                }
            }
            if (desktopAuth?.syncLocalNow) {
                try {
                    await desktopAuth.syncLocalNow();
                } catch (saveErr) {
                    if ((saveErr as {handled?: boolean} | null)?.handled) {
                        return;
                    }
                    setError(t('未能将云端作品保存到本地，已取消关闭协作：{message}', {message: errorMessage(saveErr)}));
                    return;
                }
            }
            await clientBridge()?.collaboration?.beforeRoomClose?.();
            await closeCurrentRoom(roomId);
            await desktopAuth?.onRoomClosed?.(roomId);
            toast.info(
                desktopAuth?.syncLocalNow
                    ? t('已将云端作品保存到本地并关闭协作')
                    : t('已关闭协作并移除云端数据'),
                {life: 3500}
            );
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setClosing(false);
        }
    };
    return (
        <div className="collab-section">
            <div className="collab-tabs">
                <button type="button" className={tab === 'members' ? 'is-on' : ''} onClick={() => setTab('members')}>
                    {t('成员')} {info.members.length}/{info.limits.humans}
                </button>
                <button type="button" className={tab === 'groups' ? 'is-on' : ''} onClick={() => setTab('groups')}>
                    {t('权限组')}
                </button>
                {can('manage.members') ? (
                    <button type="button" className={tab === 'invites' ? 'is-on' : ''} onClick={() => setTab('invites')}>
                        {t('邀请')}
                    </button>
                ) : null}
            </div>
            {tab === 'members' ? (
                <div className="collab-list">
                    {info.members.map(m => (
                        <div className="collab-item" key={m.uid}>
                            <MemberAvatar uid={m.uid} name={m.name} online={info.online.includes(m.uid)} />
                            <MemberName uid={m.uid} name={m.name} self={m.uid === me?.uid} />
                            {m.owner || !can('manage.members') || m.uid === me?.uid ? (
                                <span className="collab-item-meta">{groupName(m.group)}</span>
                            ) : (
                                <Dropdown
                                    value={m.group ?? ''}
                                    options={info.groups.map(g => ({value: g.id, label: g.name}))}
                                    onChange={gid => void act(() => api.moveMember(roomId, m.uid, gid))}
                                />
                            )}
                            {!m.owner && (m.uid === me?.uid || can('manage.members')) ? (
                                <button
                                    type="button"
                                    className="collab-btn is-danger"
                                    onClick={() => void act(async () => {
                                        if (m.uid === me?.uid) await prepareCollabExit();
                                        await api.removeMember(roomId, m.uid);
                                        if (m.uid === me?.uid && getCollabState().room === roomId) {
                                            leaveRoom();
                                        }
                                    })}
                                >{m.uid === me?.uid ? t('退出') : t('移除')}</button>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : null}
            {tab === 'groups' ? (
                <div className="collab-list">
                    {info.groups.map(g => (
                        <div className="collab-group" key={g.id}>
                            <div className="collab-item">
                                <span className="collab-item-name">{g.name}</span>
                                <span className="collab-item-meta">
                                    {t('{n} 项权限', {n: g.perms.length})}
                                    {g.id === myGroup ? ` · ${t('我所在的组')}` : ''}
                                </span>
                                {info.isOwner ? (
                                    <>
                                        <button type="button" className="collab-btn" onClick={() => setEditing(editing?.id === g.id ? null : {...g})}>
                                            {editing?.id === g.id ? t('收起') : t('编辑')}
                                        </button>
                                        <button type="button" className="collab-btn is-danger" onClick={() => void act(() => api.deleteGroup(roomId, g.id))}>
                                            {t('删除')}
                                        </button>
                                    </>
                                ) : null}
                            </div>
                            {!info.isOwner ? (
                                <div className="collab-group-perms">
                                    {g.perms.length
                                        ? g.perms.map(p => <span key={p} className="collab-chip">{PERM_LABEL[p] ? t(PERM_LABEL[p]) : p}</span>)
                                        : <span className="collab-item-meta">{t('只能查看')}</span>}
                                </div>
                            ) : null}
                            {editing?.id === g.id ? (
                                <div className="collab-group-edit">
                                    <input
                                        className="collab-input"
                                        value={editing.name}
                                        onChange={e => setEditing({...editing, name: e.target.value})}
                                    />
                                    <PermGrid
                                        all={info.allPerms}
                                        value={editing.perms}
                                        mine={info.perms}
                                        disabled={false}
                                        onChange={perms => setEditing({...editing, perms})}
                                    />
                                    <button
                                        type="button"
                                        className="collab-btn is-primary"
                                        onClick={() => void act(async () => {
                                            await api.updateGroup(roomId, g.id, {name: editing.name, perms: editing.perms});
                                            setEditing(null);
                                        })}
                                    >{t('保存')}</button>
                                </div>
                            ) : null}
                        </div>
                    ))}
                    {info.isOwner ? (
                        <button
                            type="button"
                            className="collab-btn"
                            onClick={() => void act(() => api.createGroup(roomId, t('新权限组'), []))}
                        >{t('新建权限组')}</button>
                    ) : null}
                    <p className="collab-hint">{info.isOwner ? t('仅协作创建者可修改权限组。') : t('仅协作创建者可修改权限组，此处仅可查看。')}</p>
                </div>
            ) : null}
            {tab === 'invites' ? (
                <div className="collab-list">
                    {invites.map(inv => {
                        const share = formatInviteShare(inv.token, {
                            currentHref: location.href,
                            inviteBase: collabInviteBase(),
                            queryCollab: clientBridge()?.collaboration ? null : new URLSearchParams(location.search).get('collab')
                        });
                        return (
                            <div className="collab-item" key={inv.token}>
                                <span className="collab-item-name">{groupName(inv.group)}</span>
                                {share.url ? (
                                    <button
                                        type="button"
                                        className="collab-btn"
                                        onClick={() => void copyText(share.url!, t('已复制邀请链接'))}
                                    >{t('复制链接')}</button>
                                ) : null}
                                <button
                                    type="button"
                                    className="collab-btn"
                                    onClick={() => void copyText(share.code, t('已复制邀请码'))}
                                >{t('复制邀请码')}</button>
                                <button
                                    type="button"
                                    className="collab-btn is-danger"
                                    onClick={() => void act(() => api.revokeInvite(roomId, inv.token))}
                                >{t('作废')}</button>
                            </div>
                        );
                    })}
                    <div className="collab-row">
                        {info.groups.map(g => (
                            <button
                                key={g.id}
                                type="button"
                                className="collab-btn"
                                onClick={() => void act(() => api.createInvite(roomId, g.id))}
                            >{t('生成「{name}」邀请链接', {name: g.name})}</button>
                        ))}
                    </div>
                    {!clientBridge()?.collaboration ? (
                        <p className="collab-hint">{t('协作者可在项目列表点击「加入协作」粘贴链接，或复制链接后切回项目列表自动加入。')}</p>
                    ) : null}
                </div>
            ) : null}
            {info.isOwner && !clientBridge()?.collaboration?.invitation && !clientBridge()?.collaboration?.managedTeam ? (
                <button type="button" className="collab-btn is-danger" disabled={closing} onClick={() => void closeCollaboration()}>
                    {closing ? t('正在拉取到本地并关闭…') : t('关闭协作并移除云端作品')}
                </button>
            ) : null}
            {error ? <p className="collab-error">{error}</p> : null}
        </div>
    );
};

const CollabPanel: React.FC = () => {
    const state = useSyncExternalStore(onCollabState, getCollabState);
    useSyncExternalStore(onAuthChanged, authRevision);
    const [, force] = useState(0);
    const [exitError, setExitError] = useState<string | null>(null);
    const me = currentProfile();
    const host = clientBridge()?.collaboration ?? null;
    const desktopAuth = clientBridge()?.desktopCollabAuth ?? null;
    const exit = async (signOutAfter: boolean): Promise<void> => {
        setExitError(null);
        try {
            await prepareCollabExit();
            leaveRoom();
            if (signOutAfter) {
                signOut();
                force(n => n + 1);
            }
        } catch (error) {
            setExitError(t('离开前无法保存协作素材：{message}', {message: errorMessage(error)}));
        }
    };
    return (
        <div className="collab-panel">
            <header className="collab-head">
                <span className="collab-title">
                    {state.room ? state.roomName : t('协作')}
                </span>
                {me ? (
                    <span className="collab-me">
                        {me.name}
                        {/* 宿主或桌面项目管理器管账号时，退出登录在宿主/项目管理器里做 */}
                        {host || desktopAuth ? null : (
                            <button type="button" className="collab-link" onClick={() => void exit(true)}>{t('退出登录')}</button>
                        )}
                    </span>
                ) : null}
            </header>
            {state.fatal ? (
                <div className="collab-banner is-error">
                    {state.fatal.code === CLOSE_UNAUTHORIZED && state.fatal.reason === 'collaboration closed' ? (
                        <>
                            <span>{t('该协作作品已被所有者关闭并从云端删除')}</span>
                            <button type="button" className="collab-btn" onClick={() => leaveRoom()}>{t('离开协作')}</button>
                        </>
                    ) : (
                        <>
                            <span>{t(FATAL_TEXT[fatalMessageKey(state.fatal.code)])}</span>
                            <button type="button" className="collab-btn" onClick={() => location.reload()}>{t('重新加载')}</button>
                        </>
                    )}
                </div>
            ) : null}
            {exitError ? <div className="collab-banner is-error">{exitError}</div> : null}
            <div className="collab-body">
                {state.room && signedIn() ? (
                    <Manage key={state.room} roomId={state.room} />
                ) : host ? (
                    <HostEntry host={host} onOpen={() => force(n => n + 1)} />
                ) : !signedIn() ? (
                    desktopAuth ? <DesktopSignInPrompt auth={desktopAuth} /> : <SignIn onDone={() => force(n => n + 1)} />
                ) : (
                    <StartCollab desktopAuth={desktopAuth} onOpen={() => force(n => n + 1)} />
                )}
            </div>
            {signedIn() && state.room ? (
                <footer className="collab-foot">
                    <button type="button" className="collab-btn" onClick={() => void exit(false)}>{t('离开协作')}</button>
                </footer>
            ) : null}
        </div>
    );
};

export default CollabPanel;
