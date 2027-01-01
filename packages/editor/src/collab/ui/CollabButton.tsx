import React, {useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {LuUsers} from 'react-icons/lu';
import {engine} from '@/vm/engine';
import {bindFollowDock, currentFollow, goTo, onFollowChanged, startFollow, stopFollow} from '../follow';
import {collabActive, onCollabActive} from '../surfaces';
import {t, tm} from '@/i18n';
import {toast} from '@/ui/toast';
import {clientBridge, type HostDesktopCollabLaunch} from '@/client/mode';
import {
    collabPresence, closeCurrentRoom, confirmCollabWrites, getCollabState, joinRoom, onCollabState, prepareCollabOffline
} from '../session';
import {api, ApiError, authRevision, errorMessage, onAuthChanged, signedIn} from '../client/api';
import {CLOSE_UNAUTHORIZED} from '../client/provider';
import type {Peer} from '../presence';
import {useDock} from '@/dock/DockContext';
import CollabPanel from './CollabPanel';
import AvatarFace from './AvatarFace';
import {useCollabUser} from '../identity';
import './collab.css';

/**
 * 顶栏上的协作入口：没进协作时是一个按钮；进了之后是同步状态 + 在线的人。
 *
 * 地址栏带 `?invite=<token>` 打开时，登录后自动接受邀请并进入房间。
 */
const usePeers = (): Peer[] => {
    const state = useSyncExternalStore(onCollabState, getCollabState);
    // 在线状态是进房间最后一步才建好的：跟着"协作就绪"重新订阅
    const active = useSyncExternalStore(onCollabActive, collabActive);
    const [peers, setPeers] = useState<Peer[]>([]);
    useEffect(() => {
        const p = collabPresence();
        if (!p) {
            setPeers([]);
            return;
        }
        setPeers(p.getPeers());
        return p.onChange(() => setPeers(p.getPeers()));
    }, [state.room, state.status, active]);
    return peers;
};

const PeerAvatar: React.FC<{peer: Peer; followed: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void}> = ({peer, followed, onClick}) => {
    const user = useCollabUser(peer.uid, peer.name);
    return (
        <button
            type="button"
            className={`collab-peer${followed ? ' is-followed' : ''}`}
            style={{background: peer.colour}}
            title={user.name || peer.name}
            onClick={onClick}
        ><AvatarFace avatar={user.avatar} name={user.name || peer.name} /></button>
    );
};

const STATUS_TEXT: Record<string, string> = {
    connecting: tm('连接中'),
    syncing: tm('同步中'),
    synced: tm('已连接'),
    offline: tm('已离线，恢复连接后将自动合并'),
    closed: tm('已断开'),
    joining: tm('正在进入')
};

const COMPACT_WIDTH = 276;
const FULL_WIDTH = 420;
const LOCAL_SYNC_DEBOUNCE_MS = 5000;

const CollabButton: React.FC = () => {
    const state = useSyncExternalStore(onCollabState, getCollabState);
    const peers = usePeers();
    const dock = useDock();
    const [isOpen, setOpen] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const popup = useRef<HTMLDivElement>(null);
    const inRoom = !!state.room;
    const [position, setPosition] = useState({left: 8, top: 44, caretX: 138});
    const place = useCallback((): void => {
        const rect = button.current?.getBoundingClientRect();
        if (!rect) return;
        const targetW = inRoom ? FULL_WIDTH : COMPACT_WIDTH;
        const measuredW = popup.current?.offsetWidth || targetW;
        const popW = Math.min(measuredW, window.innerWidth - 16);
        const cx = rect.left + rect.width / 2;
        const left = Math.round(Math.max(8, Math.min(cx - popW / 2, window.innerWidth - popW - 8)));
        const top = Math.round(Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 128)));
        const caretX = Math.round(Math.max(16, Math.min(popW - 16, cx - left)));
        setPosition({left, top, caretX});
    }, [inRoom]);
    const show = (): void => {
        place();
        setOpen(true);
    };
    useLayoutEffect(() => {
        if (!isOpen) return;
        place();
    }, [isOpen, inRoom, place]);
    useEffect(() => {
        if (!isOpen) return;
        const onPointer = (event: PointerEvent): void => {
            const target = event.target as Element;
            const inside = button.current?.contains(target) || popup.current?.contains(target) ||
                target.closest?.('.collab-dd-menu');
            if (!inside) {
                setOpen(false);
            }
        };
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('pointerdown', onPointer, true);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => {
            window.removeEventListener('pointerdown', onPointer, true);
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place, true);
        };
    }, [isOpen, place]);
    // 进协作时弹层会盖住加载层（上传进度就看不见了），先收起来
    useEffect(() => {
        if (state.joining) setOpen(false);
    }, [state.joining]);

    // 登录状态变了要重新看一遍邀请链接与桌面端待同步协作
    const auth = useSyncExternalStore(onAuthChanged, authRevision);

    // 桌面端：打开已绑定协作的作品时，立刻拉取云端最新作品并写回本地；
    // 若通过项目列表点「关闭协作」进入，拉取并保存到本地后执行云端删除。
    const pendingDesktopLaunch = useRef<HostDesktopCollabLaunch | null>(null);
    const launchingDesktopRoom = useRef(false);
    const signInWarnedRoom = useRef<string | null>(null);

    const runDesktopLaunch = useCallback(async (launch: HostDesktopCollabLaunch): Promise<void> => {
        const desktopAuth = clientBridge()?.desktopCollabAuth;
        if (!desktopAuth || launchingDesktopRoom.current) return;
        if (!signedIn()) {
            pendingDesktopLaunch.current = launch;
            // 没登录进不了协作：先让宿主载入本地副本，登录后再切进协作
            void desktopAuth.settleLaunchRoom?.(false).catch(() => undefined);
            if (signInWarnedRoom.current !== launch.roomId) {
                signInWarnedRoom.current = launch.roomId;
                toast.info(t('请先在项目管理器登录账号以同步云端协作内容'), {life: 5000});
            }
            return;
        }
        launchingDesktopRoom.current = true;
        pendingDesktopLaunch.current = null;
        try {
            try {
                await joinRoom(launch.roomId);
            } catch (joinErr) {
                // 进不去协作：载入本地副本，下面再按原因提示
                await desktopAuth.settleLaunchRoom?.(false).catch(() => undefined);
                throw joinErr;
            }
            await desktopAuth.settleLaunchRoom?.(true).catch(() => undefined);
            // 拉取云端最新作品后立即写回本地 .sb3
            try {
                await prepareCollabOffline();
                if (launch.autoClose && !desktopAuth.syncLocalNow) throw new Error('local save unavailable');
                await desktopAuth.syncLocalNow?.();
            } catch (syncErr) {
                console.warn('[collab] initial local sync failed', syncErr);
                if (launch.autoClose) {
                    toast.error(t('未能将云端作品保存到本地，已取消关闭协作：{message}', {message: errorMessage(syncErr)}));
                    return;
                }
            }
            if (launch.autoClose && launch.role === 'owner') {
                const confirmed = window.confirm(
                    t('已将云端最新作品拉取并保存到本地。确定立即删除云端协作数据并关闭协作吗？')
                );
                if (confirmed) {
                    if (!await confirmCollabWrites()) {
                        toast.error(t('未能确认云端写入，已取消关闭协作。请保留本地副本并稍后重试。'));
                        return;
                    }
                    await prepareCollabOffline();
                    await desktopAuth.syncLocalNow?.();
                    await closeCurrentRoom(launch.roomId);
                    await desktopAuth.onRoomClosed?.(launch.roomId);
                    toast.info(t('已将云端作品保存到本地并关闭协作'), {life: 4000});
                }
            }
        } catch (e) {
            if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
                if (launch.role === 'collaborator') {
                    await desktopAuth.onRoomDeleted?.(launch.roomId);
                    toast.error(t('该协作作品已被所有者关闭或删除'), {life: 6000});
                } else if (e.status === 404) {
                    await desktopAuth.onRoomClosed?.(launch.roomId);
                    toast.info(t('该作品的云端协作已关闭，当前正在编辑本地副本'), {life: 5000});
                } else {
                    toast.error(t('无法同步协作：{message}', {message: errorMessage(e)}), {life: 5000});
                }
            } else {
                toast.warn(t('暂时无法连接协作服务，当前显示本地副本：{message}', {message: errorMessage(e)}), {life: 5000});
            }
        } finally {
            launchingDesktopRoom.current = false;
        }
    }, []);

    useEffect(() => {
        const desktopAuth = clientBridge()?.desktopCollabAuth;
        if (!desktopAuth) return undefined;
        const initial = desktopAuth.consumeLaunchRoom?.();
        if (initial) {
            void runDesktopLaunch(initial);
        }
        return desktopAuth.onLaunchRoom?.(launch => {
            void runDesktopLaunch(launch);
        });
    }, [runDesktopLaunch]);

    useEffect(() => {
        if (signedIn() && pendingDesktopLaunch.current) {
            const next = pendingDesktopLaunch.current;
            pendingDesktopLaunch.current = null;
            void runDesktopLaunch(next);
        }
    }, [auth, runDesktopLaunch]);

    // 桌面端协作期间：云端内容变更时自动防抖写回本地 .sb3，保证本地文件持续同步云端内容
    useEffect(() => {
        const syncLocalNow = clientBridge()?.desktopCollabAuth?.syncLocalNow;
        if (!state.room || state.status !== 'synced' || state.joining || !syncLocalNow) {
            return undefined;
        }
        let timer = 0;
        let syncing = false;
        let dirtyWhileSyncing = false;
        const flushLocalFile = async (): Promise<void> => {
            if (syncing) {
                dirtyWhileSyncing = true;
                return;
            }
            if (!getCollabState().room || getCollabState().joining) return;
            syncing = true;
            try {
                await syncLocalNow();
            } catch {
                // 静默忽略单次自动写回失败，下次改动再试
            } finally {
                syncing = false;
                if (dirtyWhileSyncing) {
                    dirtyWhileSyncing = false;
                    schedule();
                }
            }
        };
        const schedule = (): void => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => void flushLocalFile(), LOCAL_SYNC_DEBOUNCE_MS);
        };
        engine.vm.runtime.on('PROJECT_CHANGED', schedule);
        return () => {
            window.clearTimeout(timer);
            engine.vm.runtime.off('PROJECT_CHANGED', schedule);
        };
    }, [state.room, state.status, state.joining]);

    // 协作者在线时若所有者关闭了协作，立即把项目列表里的协作条目标记为已删除
    useEffect(() => {
        if (!state.room || !state.fatal) return;
        if (state.fatal.code === CLOSE_UNAUTHORIZED && state.fatal.reason === 'collaboration closed') {
            void clientBridge()?.desktopCollabAuth?.onRoomDeleted?.(state.room);
            toast.error(t('该协作作品已被所有者关闭并从云端删除'), {life: 6000});
        }
    }, [state.room, state.fatal]);

    // 邀请链接
    useEffect(() => {
        const host = clientBridge()?.collaboration;
        if (host?.resolveRoom || host?.invitation) {
            if (host.invitation && !state.room) show();
            return;
        }
        const params = new URLSearchParams(location.search);
        const token = params.get('invite');
        if (!token) {
            return;
        }
        if (!signedIn()) {
            show();
            return;
        }
        params.delete('invite');
        const url = new URL(location.href);
        url.search = params.toString();
        history.replaceState(null, '', url.toString());
        void api.acceptInvite(token).then(room => joinRoom(room)).catch(e => {
            console.warn('[collab] invite', e);
            show();
        });
        // 登录之后（auth 变了）再走一遍
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.room, auth]);

    const readOnly = inRoom && !state.perms.some(p => p.startsWith('edit.'));
    const follow = useSyncExternalStore(onFollowChanged, currentFollow);
    useEffect(() => {
        bindFollowDock(dock);
    }, [dock]);
    // 被跟随的人走了：自动取消（presence 里他的状态没了）
    useEffect(() => {
        if (follow && !peers.some(p => p.clientId === follow.clientId)) {
            stopFollow();
        }
    }, [follow, peers]);
    const [menu, setMenu] = useState<{peer: Peer; x: number; y: number} | null>(null);
    return (
        <>
            <button
                ref={button}
                type="button"
                className={`collab-bar${inRoom ? ' is-in' : ''}${isOpen ? ' is-on' : ''} is-${state.status}${state.fatal ? ' is-error' : ''}`}
                title={inRoom ? (STATUS_TEXT[state.status] ? t(STATUS_TEXT[state.status]) : t('协作')) : t('协作')}
                aria-haspopup="dialog"
                aria-expanded={isOpen}
                aria-controls="collab-popover"
                onClick={() => isOpen ? setOpen(false) : show()}
            >
                <LuUsers />
                {inRoom ? (
                    <>
                        <span className="collab-bar-dot" />
                        {readOnly ? <span className="collab-bar-tag">{t('只读')}</span> : null}
                    </>
                ) : null}
            </button>
            {isOpen ? createPortal(
                <div
                    id="collab-popover"
                    ref={popup}
                    className={`collab-popover${inRoom ? '' : ' is-compact'}`}
                    style={{
                        left: position.left,
                        top: position.top,
                        maxHeight: window.innerHeight - position.top - 8,
                        '--collab-caret-x': `${position.caretX}px`
                    } as React.CSSProperties}
                    role="dialog"
                    aria-label={t('协作')}
                >
                    <CollabPanel />
                </div>, document.body
            ) : null}
            {inRoom && peers.length ? (
                <span className="collab-peers">
                    {peers.slice(0, 5).map(p => (
                        <PeerAvatar
                            key={p.clientId}
                            peer={p}
                            followed={follow?.clientId === p.clientId}
                            onClick={e => {
                                const r = e.currentTarget.getBoundingClientRect();
                                setMenu({peer: p, x: r.left, y: r.bottom + 6});
                            }}
                        />
                    ))}
                    {peers.length > 5 ? <span className="collab-peer is-more">+{peers.length - 5}</span> : null}
                </span>
            ) : null}
            {follow ? (
                <span className="collab-following">
                    {t('正在跟随 {name}', {name: follow.name})}
                    <button type="button" className="collab-link" onClick={() => stopFollow()}>{t('停止跟随')}</button>
                </span>
            ) : null}
            {menu ? (
                <PeerMenu
                    peer={menu.peer}
                    at={menu}
                    following={follow?.clientId === menu.peer.clientId}
                    onClose={() => setMenu(null)}
                />
            ) : null}
        </>
    );
};

/** 点头像弹出的菜单：跳到他那里 / 跟随他。 */
const PeerMenu: React.FC<{peer: Peer; at: {x: number; y: number}; following: boolean; onClose: () => void}> = ({
    peer, at, following, onClose
}) => {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const onDown = (e: PointerEvent): void => {
            if (!box.current?.contains(e.target as Node)) {
                onClose();
            }
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('keydown', onKey, true);
        return () => {
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('keydown', onKey, true);
        };
    }, [onClose]);
    const myId = collabPresence()?.clientId ?? -1;
    const where = peer.where;
    const target = where?.target ? engine.vm.runtime.getTargetById(where.target) : null;
    const place = target ? (target.isStage ? t('舞台') : target.getName()) : null;
    return createPortal(
        <div ref={box} className="collab-peer-menu" style={{left: Math.min(at.x, window.innerWidth - 220), top: at.y}}>
            <div className="collab-peer-menu-head">
                <span className="collab-peer" style={{background: peer.colour}}>{peer.name.slice(0, 1)}</span>
                <span className="collab-peer-menu-name">{peer.name}</span>
                {place ? <span className="collab-item-meta">{t('在 {place}', {place})}</span> : null}
            </div>
            <button
                type="button"
                className="collab-peer-menu-item"
                disabled={!where}
                onClick={() => {
                    onClose();
                    if (where) {
                        void goTo(where, {openPanels: true});
                    }
                }}
            >{t('跳转到对方位置')}</button>
            <button
                type="button"
                className="collab-peer-menu-item"
                // 他正在跟随我：再跟随他就是互相跟随，两边都会被对方拽着走
                disabled={!following && peer.following === myId}
                onClick={() => {
                    onClose();
                    if (following) {
                        stopFollow();
                    } else {
                        startFollow({clientId: peer.clientId, name: peer.name});
                    }
                }}
            >{following ? t('停止跟随') : t('跟随')}</button>
            <p className="collab-peer-menu-hint">
                {!following && peer.following === myId
                    ? t('{name} 正在跟随你，无法同时跟随对方。', {name: peer.name})
                    : t('跟随期间，布局将临时切换为对方的布局且无法调整，内容仍可编辑。')}
            </p>
        </div>,
        document.body
    );
};
export default CollabButton;
