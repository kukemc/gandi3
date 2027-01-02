/**
 * Gandi 3 桌面端宿主启动入口。
 *
 * 在编辑器首帧渲染之前运行（由 packages/desktop/vite.config.ts 替换 @/client/hostBootstrap），
 * 挂载 window.GandiEditorHost（GandiClientBridge），接管：
 *  1. 无边框窗口拖动与最小化 / 最大化 / 关闭控制；
 *  2. 本地 .sb3 文件打开、覆盖保存（Ctrl+S）、另存为、文件关联启动与单实例二次打开；
 *  3. 关闭窗口前的未保存改动拦截；
 *  4. 外部链接转系统默认浏览器打开；
 *  5. 内置本机 CLI 桥接与 `gandi up` 自动检测弹窗。
 */
import {writeFileAtomic} from './writeFileAtomic';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {open as openDialog, save as saveDialog} from '@tauri-apps/plugin-dialog';
import {openUrl} from '@tauri-apps/plugin-opener';
import type {
    GandiClientBridge,
    HostDesktopCliConnection,
    HostDesktopCliShimStatus,
    HostDesktopCollabLaunch,
    HostProjectLoadState,
    HostTearOffDragEnd,
    HostTearOffPlacement,
    HostTearOffWindow,
    LeaveGuardDocument
} from '@/client/mode';
import {askChoice} from '@/ui/askChoice';
import {installWindowChrome, isWindowMaximized, onWindowMaximizedChanged, setWindowChromeLabels} from './windowChrome';
import {installBrowserMenuSuppression} from './contextMenu';
import {onLocaleChanged, t} from '@/i18n';
import {adoptSession, collabBase, currentProfile, signOut as collabSignOut} from '@/collab/client/api';
import {abortPendingInstall, createDesktopUpdate} from './updateBridge';
import {createDesktopPackager} from './packagerBridge';
import {desktopCliErrorCode} from './cliErrorCode';

/*
 * 站点服务地址（官方扩展服务、社区扩展集市、素材站）不在桌面端源码里硬编码：
 * 由构建时环境变量 VITE_GANDI_*（见 packages/editor/.env.example，可写在本地 .env.local 中）提供，
 * 编辑器通过 packages/editor/src/config/site.ts 统一读取；未配置时留空。
 */

interface DesktopReadResult {
    path: string;
    name: string;
    bytes: number[];
}

interface WindowLaunchSpec {
    path?: string | null;
    newTitle?: string | null;
    targetSavePath?: string | null;
    collabRoomId?: string | null;
    collabRole?: string | null;
    collabRoomName?: string | null;
    collabAutoClose?: boolean | null;
}

interface DesktopCliStatusResult {
    authorized: boolean;
    capabilities: Array<'project' | 'extensions' | 'network'>;
}

interface DesktopCollabSession {
    serverUrl: string;
    token: string;
    profile: {uid: string; name: string; avatar: string};
}

const isTauriRuntime = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const fileNameOf = (filePath: string): string => {
    const parts = filePath.split(/[/\\]/);
    return parts[parts.length - 1] || 'project.sb3';
};

const sanitizeFileName = (title: string): string => {
    const clean = title.replace(/[\\/:*?"<>|]/g, '_').trim();
    return clean ? (clean.toLowerCase().endsWith('.sb3') ? clean : `${clean}.sb3`) : 'project.sb3';
};

const detectPlatform = (): 'windows' | 'macos' | 'linux' => {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('mac')) return 'macos';
    if (ua.includes('linux')) return 'linux';
    return 'windows';
};

export const installHost = async (): Promise<void> => {
    if (!isTauriRuntime()) return;

    const appWindow = getCurrentWindow();
    let currentFilePath: string | null = null;
    let currentLeaveDoc: LeaveGuardDocument | null = null;
    let snapshotTaker: (() => Promise<{title: string; bytes: ArrayBuffer; cover: string | null}>) | null = null;
    let revisionCounter = 0;
    let projectReceiver: ((file: File) => Promise<void> | void) | null = null;
    const loadStateListeners = new Set<(state: HostProjectLoadState) => void>();
    const upRequestListeners = new Set<(req: {requestId: string; since?: number}) => void>();
    const launchRoomListeners = new Set<(launch: HostDesktopCollabLaunch) => void>();
    const pendingUpRequests: Array<{requestId: string; since?: number}> = [];
    let pendingLaunchPath: string | null = null;
    let pendingNewSavePath: string | null = null;
    let deferredCollabLaunch: HostDesktopCollabLaunch | null = null;
    let readyCollabLaunch: HostDesktopCollabLaunch | null = null;
    // 打开已绑定协作的本地 .sb3 时先不读本地文件，直接进协作拉云端作品；进不去（离线、未登录、协作已关闭）再读它。
    let collabFallbackPath: string | null = null;
    let initialTitle: string | undefined;

    const releaseCollabLaunch = (launch: HostDesktopCollabLaunch): void => {
        if (launchRoomListeners.size > 0) {
            for (const fn of [...launchRoomListeners]) fn(launch);
        } else {
            readyCollabLaunch = launch;
        }
    };

    const syncBoundProject = (path: string | null, title?: string | null, coverDataUrl?: string | null): void => {
        void invoke('set_window_bound_project', {
            path,
            title: title ?? null,
            coverDataUrl: coverDataUrl ?? null
        }).catch(() => undefined);
    };

    const emitLoadState = (state: HostProjectLoadState): void => {
        for (const fn of [...loadStateListeners]) fn(state);
    };

    const loadLocalPath = async (filePath: string, confirmIfDirty: boolean): Promise<void> => {
        if (confirmIfDirty && currentLeaveDoc?.isDirty()) {
            const choice = await askChoice(
                t('打开新作品'),
                t('当前作品有尚未保存的更改，打开新文件将丢失这些更改。是否先保存？'),
                [
                    {key: 'save', label: t('保存并打开'), primary: true},
                    {key: 'discard', label: t('不保存直接打开')},
                    {key: 'cancel', label: t('取消')}
                ],
                'cancel'
            );
            if (choice === 'cancel') return;
            if (choice === 'save') {
                await currentLeaveDoc.save();
            }
        }
        emitLoadState({state: 'preparing', title: fileNameOf(filePath).replace(/\.sb3$/i, '')});
        try {
            const result = await invoke<DesktopReadResult>('read_project_file', {path: filePath});
            const bytes = new Uint8Array(result.bytes);
            const file = new File([bytes], result.name, {type: 'application/x.scratch.sb3'});
            currentFilePath = result.path;
            syncBoundProject(result.path, result.name.replace(/\.sb3$/i, ''), null);
            if (projectReceiver) {
                await projectReceiver(file);
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            emitLoadState({state: 'failed', message: msg});
            throw error;
        }
    };

    // 读取当前编辑器窗口的启动参数（从项目管理器打开已有 .sb3、新建项目、协作项目，或空白编辑器）
    try {
        const spec = await invoke<WindowLaunchSpec>('get_window_launch_spec');
        const specCollab: HostDesktopCollabLaunch | null = spec?.collabRoomId
            ? {
                roomId: spec.collabRoomId,
                role: spec.collabRole === 'collaborator' ? 'collaborator' : 'owner',
                roomName: spec.collabRoomName ?? undefined,
                autoClose: Boolean(spec.collabAutoClose)
            }
            : null;
        if (spec?.path && specCollab) {
            currentFilePath = spec.path;
            collabFallbackPath = spec.path;
            deferredCollabLaunch = specCollab;
            initialTitle = specCollab.roomName?.trim() || fileNameOf(spec.path).replace(/\.sb3$/i, '');
            syncBoundProject(spec.path, initialTitle, null);
        } else if (spec?.path) {
            pendingLaunchPath = spec.path;
        } else if (spec?.targetSavePath) {
            currentFilePath = spec.targetSavePath;
            if (spec.newTitle?.trim()) {
                initialTitle = spec.newTitle.trim();
            } else if (specCollab?.roomName?.trim()) {
                initialTitle = specCollab.roomName.trim();
            }
            if (specCollab) {
                // 首次加入协作的本地缓存文件尚不存在：不要把空作品先落盘，等拉取云端完成后再写入
                deferredCollabLaunch = specCollab;
            } else {
                pendingNewSavePath = spec.targetSavePath;
            }
        } else if (specCollab) {
            deferredCollabLaunch = specCollab;
            if (specCollab.roomName?.trim()) {
                initialTitle = specCollab.roomName.trim();
            }
        }
    } catch {
        pendingLaunchPath = null;
    }

    // 监听单实例二次打开 .sb3（例如已运行桌面版时双击另一个 .sb3 文件）
    void listen<string>('gandi://open-file', event => {
        const filePath = event.payload;
        if (typeof filePath !== 'string' || !filePath) return;
        void appWindow.unminimize().catch(() => undefined);
        void appWindow.setFocus().catch(() => undefined);
        void loadLocalPath(filePath, true).catch(() => undefined);
    });

    // 监听 Rust 后台检测到的 `gandi up` 请求
    void listen<{requestId: string; since?: number}>('gandi://cli-up-request', event => {
        const req = event.payload;
        if (!req || typeof req.requestId !== 'string') return;
        if (upRequestListeners.size === 0) {
            pendingUpRequests.push(req);
            return;
        }
        for (const fn of [...upRequestListeners]) fn(req);
    });

    // Windows 独立悬浮子窗口（Tear-off Window）宿主桥接
    const tearOffReadyResolvers = new Map<string, () => void>();
    const tearOffLiveMergeListeners = new Set<(payload: {token: string; relX: number; relY: number; width: number; height: number}) => void>();
    const tearOffLiveMoveListeners = new Set<(payload: {token: string; relX: number; relY: number}) => void>();
    const tearOffLiveDetachListeners = new Set<(payload: {token: string}) => void>();
    const tearOffEndListeners = new Set<(payload: HostTearOffDragEnd) => void>();
    const tearOffCloseListeners = new Set<(payload: {token: string}) => void>();
    const tearOffResizeListeners = new Set<(payload: {token: string; width: number; height: number}) => void>();
    const tearOffMaximizedListeners = new Set<(payload: {token: string; maximized: boolean}) => void>();
    const tearOffFullscreenListeners = new Set<(payload: {token: string; fullscreen: boolean}) => void>();
    const dragGhostReleaseListeners = new Set<(payload: {physX: number; physY: number}) => void>();
    const crossEditorDropListeners = new Set<(payload: {
        sourceLabel: string;
        dropId: string;
        kind: 'blocks' | 'paint';
        payload: string;
        screenX: number;
        screenY: number;
    }) => void>();
    const crossEditorDropAckListeners = new Set<(payload: {
        dropId: string;
        action: 'delete';
    }) => void>();
    let tearOffCounter = 0;

    const platform = detectPlatform();
    let tearOffWindow: HostTearOffWindow | undefined;
    if (platform === 'windows') {
        void listen<{token: string}>('gandi://tearoff-ready', event => {
            const tok = event.payload?.token;
            if (!tok) return;
            const resolve = tearOffReadyResolvers.get(tok);
            if (resolve) {
                tearOffReadyResolvers.delete(tok);
                resolve();
            }
        });
        void listen<{token: string; relX: number; relY: number; width: number; height: number}>('gandi://tearoff-live-merge', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffLiveMergeListeners]) fn(event.payload);
        });
        void listen<{token: string; relX: number; relY: number}>('gandi://tearoff-live-move', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffLiveMoveListeners]) fn(event.payload);
        });
        void listen<{token: string}>('gandi://tearoff-live-detach', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffLiveDetachListeners]) fn(event.payload);
        });
        void listen<HostTearOffDragEnd>('gandi://tearoff-drag-end', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffEndListeners]) fn(event.payload);
        });
        void listen<{token: string}>('gandi://tearoff-close-request', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffCloseListeners]) fn(event.payload);
        });
        void listen<{token: string; width: number; height: number}>('gandi://tearoff-resized', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffResizeListeners]) fn(event.payload);
        });
        void listen<{token: string; maximized: boolean}>('gandi://tearoff-maximized', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffMaximizedListeners]) fn(event.payload);
        });
        void listen<{token: string; fullscreen: boolean}>('gandi://tearoff-fullscreen', event => {
            if (!event.payload?.token) return;
            for (const fn of [...tearOffFullscreenListeners]) fn(event.payload);
        });
        void listen('gandi://tearoff-reload-request', () => {
            window.location.reload();
        });
        void listen<{physX: number; physY: number}>('gandi://drag-ghost-release', event => {
            if (!event.payload) return;
            for (const fn of [...dragGhostReleaseListeners]) fn(event.payload);
        });
        void listen<{
            sourceLabel: string;
            dropId: string;
            kind: 'blocks' | 'paint';
            payload: string;
            screenX: number;
            screenY: number;
        }>(
            'gandi://cross-editor-drop',
            event => {
                if (!event.payload) return;
                for (const fn of [...crossEditorDropListeners]) fn(event.payload);
            }
        );
        void listen<{dropId: string; action: 'delete'}>(
            'gandi://cross-editor-drop-ack',
            event => {
                if (!event.payload) return;
                for (const fn of [...crossEditorDropAckListeners]) fn(event.payload);
            }
        );

        tearOffWindow = {
            async allocate() {
                const token = `tw-${Date.now().toString(36)}-${++tearOffCounter}`;
                const ready = new Promise<void>((resolve, reject) => {
                    const timer = window.setTimeout(() => {
                        tearOffReadyResolvers.delete(token);
                        reject(new Error('tearoff window ready timeout'));
                    }, 5000);
                    tearOffReadyResolvers.set(token, () => {
                        window.clearTimeout(timer);
                        resolve();
                    });
                });
                const popup = window.open('about:blank', `gandi-tearoff:${token}`, 'width=480,height=360');
                if (!popup) {
                    tearOffReadyResolvers.delete(token);
                    throw new Error('window.open returned null for tearoff window');
                }
                await ready;
                return {token, win: popup};
            },
            showAndDrag({token, title, width, height, grabX, grabY, alwaysOnTop}) {
                return invoke<void>('tearoff_show_and_drag', {
                    token,
                    title,
                    width,
                    height,
                    grabX,
                    grabY,
                    alwaysOnTop
                });
            },
            showAt({token, title, screenX, screenY, width, height, alwaysOnTop, maximized}) {
                return invoke<HostTearOffPlacement>('tearoff_show_at', {
                    token,
                    title,
                    screenX,
                    screenY,
                    width,
                    height,
                    alwaysOnTop,
                    maximized
                });
            },
            markReloading(entries) {
                return invoke<void>('tearoff_mark_reloading', {entries});
            },
            swapIntoReloading({windowId, newToken, title}) {
                return invoke<HostTearOffPlacement | null>('tearoff_swap_into_reloading', {
                    windowId,
                    newToken,
                    title
                });
            },
            cleanupReloading() {
                return invoke<void>('tearoff_cleanup_reloading');
            },
            destroyAll() {
                return invoke<void>('tearoff_destroy_all');
            },
            beginDrag({token, grabX, grabY}) {
                return invoke<void>('tearoff_begin_drag', {token, grabX, grabY});
            },
            beginResize(token, edge) {
                return invoke<void>('tearoff_begin_resize', {token, edge});
            },
            minimize(token) {
                return invoke<void>('tearoff_minimize', {token});
            },
            toggleMaximize(token) {
                return invoke<boolean>('tearoff_toggle_maximize', {token});
            },
            setFullscreen(token, fullscreen) {
                return invoke<void>('tearoff_set_fullscreen', {token, fullscreen});
            },
            setAlwaysOnTop(token, alwaysOnTop) {
                return invoke<void>('tearoff_set_always_on_top', {token, alwaysOnTop});
            },
            setMergePolicy({autoMerge, noMergeWhenPinned}) {
                return invoke<void>('tearoff_set_merge_policy', {autoMerge, noMergeWhenPinned});
            },
            hide(token) {
                return invoke<void>('tearoff_hide', {token});
            },
            destroy(token) {
                return invoke<void>('tearoff_destroy', {token});
            },
            onLiveMerge(handler) {
                tearOffLiveMergeListeners.add(handler);
                return () => { tearOffLiveMergeListeners.delete(handler); };
            },
            onLiveMove(handler) {
                tearOffLiveMoveListeners.add(handler);
                return () => { tearOffLiveMoveListeners.delete(handler); };
            },
            onLiveDetach(handler) {
                tearOffLiveDetachListeners.add(handler);
                return () => { tearOffLiveDetachListeners.delete(handler); };
            },
            onDragEnd(handler) {
                tearOffEndListeners.add(handler);
                return () => { tearOffEndListeners.delete(handler); };
            },
            onCloseRequest(handler) {
                tearOffCloseListeners.add(handler);
                return () => { tearOffCloseListeners.delete(handler); };
            },
            onResized(handler) {
                tearOffResizeListeners.add(handler);
                return () => { tearOffResizeListeners.delete(handler); };
            },
            onMaximizedChanged(handler) {
                tearOffMaximizedListeners.add(handler);
                return () => { tearOffMaximizedListeners.delete(handler); };
            },
            onFullscreenChanged(handler) {
                tearOffFullscreenListeners.add(handler);
                return () => { tearOffFullscreenListeners.delete(handler); };
            },
            showDragGhost({rgba, width, height, grabX, grabY}) {
                return invoke<void>('drag_ghost_show', {
                    rgba: Array.from(rgba),
                    width,
                    height,
                    grabX,
                    grabY
                });
            },
            hideDragGhost() {
                return invoke<void>('drag_ghost_hide');
            },
            onDragGhostRelease(handler) {
                dragGhostReleaseListeners.add(handler);
                return () => { dragGhostReleaseListeners.delete(handler); };
            },
            sendCrossEditorDrop({dropId, kind, payload, screenX, screenY}) {
                return invoke<void>('cross_editor_drop', {
                    dropId: dropId ?? '',
                    kind,
                    payload,
                    screenX,
                    screenY
                });
            },
            onCrossEditorDrop(handler) {
                crossEditorDropListeners.add(handler);
                return () => { crossEditorDropListeners.delete(handler); };
            },
            ackCrossEditorDrop({targetLabel, dropId, action}) {
                return invoke<void>('cross_editor_drop_ack', {
                    targetLabel,
                    dropId,
                    action
                });
            },
            onCrossEditorDropAck(handler) {
                crossEditorDropAckListeners.add(handler);
                return () => { crossEditorDropAckListeners.delete(handler); };
            }
        };
    }

    // 拦截页面内 <a target="_blank" href="http(s)://..."> 外链，转交系统默认浏览器打开
    document.addEventListener('click', event => {
        const target = event.target as HTMLElement | null;
        const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!anchor) return;
        const href = anchor.getAttribute('href') || '';
        if (!/^https?:\/\//i.test(href)) return;
        if (anchor.target === '_blank' || anchor.rel.includes('noopener')) {
            event.preventDefault();
            void openUrl(href).catch(() => undefined);
        }
    }, true);

    const windowControls = {
        startDragging() {
            void appWindow.startDragging().catch(() => undefined);
        },
        toggleMaximize() {
            void appWindow.toggleMaximize().catch(() => undefined);
        },
        minimize() {
            void appWindow.minimize().catch(() => undefined);
        },
        close() {
            void appWindow.close().catch(() => undefined);
        },
        isMaximized() {
            return appWindow.isMaximized().catch(() => isWindowMaximized());
        },
        isAlwaysOnTop: () => appWindow.isAlwaysOnTop(),
        setAlwaysOnTop: (pinned: boolean) => appWindow.setAlwaysOnTop(pinned),
        onMaximizedChanged: onWindowMaximizedChanged,
        platform: detectPlatform()
    };

    // 按钮和拖动区本来已由 index.html 里的独立脚本先挂上（见 windowChrome.ts）；这里兜底，
    // 再把提示文字换成当前语言。
    installWindowChrome();
    installBrowserMenuSuppression();
    const syncChromeLabels = (): void => setWindowChromeLabels({
        group: t('窗口控制'),
        minimize: t('最小化'),
        maximize: t('最大化'),
        restore: t('还原'),
        close: t('关闭')
    });
    syncChromeLabels();
    onLocaleChanged(syncChromeLabels);

    const host: GandiClientBridge = {
        // 舞台画中画在 WebView2 里不好用，先藏起来，后面换成桌面版自己的浮动舞台窗口。
        disabledFeatures: ['stagePictureInPicture'],
        expectsProject: Boolean(pendingLaunchPath),
        ...(initialTitle ? {initialTitle} : {}),

        goHome() {
            void invoke('open_launcher_window').catch(() => undefined);
        },

        provideSnapshot(take) {
            snapshotTaker = take;
            // 新建项目首次初始化完成后，走编辑器的正式保存流程把空白工程与首帧封面落盘到目标 .sb3，
            // 同时同步清除未保存（dirty）标记，使首次打开即为「已保存」状态。
            if (pendingNewSavePath) {
                const target = pendingNewSavePath;
                pendingNewSavePath = null;
                window.setTimeout(() => {
                    if (currentLeaveDoc) {
                        void currentLeaveDoc.save().catch(() => undefined);
                        return;
                    }
                    void take().then(async snap => {
                        await writeFileAtomic(target, new Uint8Array(snap.bytes));
                        syncBoundProject(target, snap.title, snap.cover);
                    }).catch(() => undefined);
                }, 400);
            } else if (!pendingLaunchPath && deferredCollabLaunch) {
                // 打开协作作品：等编辑器引擎初始化完成即刻拉取云端作品（不先载入本地副本）
                const launch = deferredCollabLaunch;
                deferredCollabLaunch = null;
                window.setTimeout(() => {
                    releaseCollabLaunch(launch);
                }, 250);
            }
            return () => {
                if (snapshotTaker === take) snapshotTaker = null;
            };
        },

        onProjectLoadState(handler) {
            loadStateListeners.add(handler);
            return () => { loadStateListeners.delete(handler); };
        },

        onProjectReceived(handler) {
            projectReceiver = handler;
            if (pendingLaunchPath) {
                const pathToOpen = pendingLaunchPath;
                pendingLaunchPath = null;
                void loadLocalPath(pathToOpen, false).catch(() => undefined);
            }
            return () => {
                if (projectReceiver === handler) projectReceiver = null;
            };
        },

        onDocumentReset() {
            currentFilePath = null;
            syncBoundProject(null);
        },

        async openDocument() {
            const selected = await openDialog({
                multiple: false,
                directory: false,
                filters: [{name: 'Gandi / Scratch 3 Project', extensions: ['sb3']}]
            });
            if (!selected || typeof selected !== 'string') return;
            await loadLocalPath(selected, true);
        },

        async saveDocument({title, bytes, cover}) {
            let targetPath = currentFilePath;
            if (!targetPath) {
                const chosen = await saveDialog({
                    defaultPath: sanitizeFileName(title),
                    filters: [{name: 'Gandi / Scratch 3 Project', extensions: ['sb3']}]
                });
                if (!chosen) {
                    throw Object.assign(new Error(t('已取消保存')), {handled: true});
                }
                targetPath = chosen;
            }
            await writeFileAtomic(targetPath, new Uint8Array(bytes));
            currentFilePath = targetPath;
            syncBoundProject(targetPath, title, cover ?? null);
            revisionCounter += 1;
            return {revision: String(revisionCounter)};
        },

        async saveFile({name, bytes}) {
            const extMatch = /\.([A-Za-z0-9]+)$/.exec(name);
            const ext = extMatch ? extMatch[1].toLowerCase() : null;
            const chosen = await saveDialog({
                defaultPath: name,
                ...(ext ? {filters: [{name: `${ext.toUpperCase()} File`, extensions: [ext]}]} : {})
            });
            if (!chosen) return false;
            await writeFileAtomic(chosen, new Uint8Array(bytes));
            return true;
        },

        onTitleChanged(title) {
            const clean = (title || 'Gandi 3').trim();
            void appWindow.setTitle(`${clean} — Gandi 3`).catch(() => undefined);
        },

        installLeaveGuard(doc) {
            currentLeaveDoc = doc;
            let closing = false;
            const unlistenPromise = appWindow.onCloseRequested(async event => {
                if (closing) return;
                if (!doc.isDirty()) return;
                event.preventDefault();
                closing = true;
                try {
                    const choice = await askChoice(
                        t('关闭前保存更改？'),
                        t('当前作品有尚未保存的更改，直接关闭将会丢失这些修改。'),
                        [
                            {key: 'save', label: t('保存并退出'), primary: true},
                            {key: 'discard', label: t('不保存退出')},
                            {key: 'cancel', label: t('取消')}
                        ],
                        'cancel'
                    );
                    if (choice === 'cancel') {
                        closing = false;
                        // 是「立即更新」在关所有窗口的话，这个窗口不关了，那次安装也就撤销
                        abortPendingInstall();
                        return;
                    }
                    if (choice === 'save') {
                        try {
                            await doc.save();
                        } catch {
                            // 保存取消或失败时留在窗口里，不强关
                            closing = false;
                            abortPendingInstall();
                            return;
                        }
                    }
                    await appWindow.destroy();
                } catch {
                    closing = false;
                }
            });
            return () => {
                if (currentLeaveDoc === doc) currentLeaveDoc = null;
                void unlistenPromise.then(unlisten => unlisten()).catch(() => undefined);
            };
        },

        openExternal(url) {
            return openUrl(url);
        },

        windowControls,
        ...(tearOffWindow ? {tearOffWindow} : {}),

        desktopUpdate: createDesktopUpdate(),
        resetMicrophonePermission: platform === 'windows' ?
            () => invoke<void>('reset_microphone_permission') : undefined,
        exportProject: createDesktopPackager(() => currentFilePath || initialTitle || 'untitled'),

        desktopCollabAuth: {
            async openSignIn() {
                await invoke('open_launcher_window');
            },
            async clearSession() {
                await invoke('collab_auth_clear').catch(() => undefined);
            },
            consumeLaunchRoom() {
                const next = readyCollabLaunch;
                readyCollabLaunch = null;
                return next;
            },
            async settleLaunchRoom(joined) {
                const fallback = collabFallbackPath;
                collabFallbackPath = null;
                if (!joined && fallback) {
                    await loadLocalPath(fallback, false);
                }
            },
            onLaunchRoom(handler) {
                launchRoomListeners.add(handler);
                if (readyCollabLaunch) {
                    const next = readyCollabLaunch;
                    readyCollabLaunch = null;
                    handler(next);
                }
                return () => { launchRoomListeners.delete(handler); };
            },
            async ensureLocalFile() {
                if (currentFilePath) return;
                if (currentLeaveDoc) {
                    await currentLeaveDoc.save();
                    if (!currentFilePath) {
                        throw Object.assign(new Error(t('已取消保存')), {handled: true});
                    }
                    return;
                }
                throw new Error(t('请先将作品保存到本地后再开启协作'));
            },
            async onRoomBound({roomId, role, roomName}) {
                if (!currentFilePath) return;
                const me = currentProfile();
                await invoke('projects_bind_collab', {
                    path: currentFilePath,
                    collab: {
                        roomId,
                        serverUrl: collabBase(),
                        role,
                        accountUid: me?.uid ?? null,
                        ownerName: role === 'owner' ? (me?.name ?? null) : null,
                        roomName,
                        deleted: false
                    }
                });
            },
            async syncLocalNow() {
                if (!currentFilePath) return;
                if (currentLeaveDoc) {
                    await currentLeaveDoc.save();
                    return;
                }
                if (snapshotTaker) {
                    const snap = await snapshotTaker();
                    await writeFileAtomic(currentFilePath, new Uint8Array(snap.bytes));
                    syncBoundProject(currentFilePath, snap.title, snap.cover);
                }
            },
            async onRoomClosed(roomId) {
                await invoke('projects_clear_collab', {roomId}).catch(() => undefined);
            },
            async onRoomDeleted(roomId) {
                await invoke('projects_mark_collab_deleted', {roomId}).catch(() => undefined);
            }
        },

        desktopCli: {
            bundled: true,
            async connect({editorId, title, previous, prompt}) {
                try {
                    return await invoke<HostDesktopCliConnection>('cli_connect_desktop', {
                        editorId,
                        title,
                        previous: previous ?? null,
                        editorOrigin: window.location.origin,
                        explicitApprove: Boolean(prompt)
                    });
                } catch (err) {
                    const message = typeof err === 'string' ? err : (err instanceof Error ? err.message : String(err));
                    // Rust 侧把本机 CLI 的真实错误码带在消息里（E_ORIGIN / E_AUTH / E_NO_DEVICE_HUB 等）。
                    // 以前这里把除 E_DEVICE_AUTH_REQUIRED 之外的一切都压成 E_NO_DEVICE_HUB，
                    // 来源校验失败会被误报成「请检查本机服务或浏览器网络权限」。透传真实码。
                    const code = desktopCliErrorCode(message);
                    throw Object.assign(new Error(message), {code});
                }
            },
            status() {
                return invoke<DesktopCliStatusResult>('cli_get_status');
            },
            async revoke() {
                await invoke('cli_revoke_desktop');
            },
            onUpRequest(handler) {
                upRequestListeners.add(handler);
                while (pendingUpRequests.length > 0) {
                    const next = pendingUpRequests.shift()!;
                    handler(next);
                }
                return () => { upRequestListeners.delete(handler); };
            },
            dismissUpRequest(requestId) {
                void invoke('cli_dismiss_up', {requestId}).catch(() => undefined);
            },
            shimStatus() {
                return invoke<HostDesktopCliShimStatus>('cli_shim_status');
            },
            ensureShim() {
                return invoke<HostDesktopCliShimStatus>('cli_ensure_shim', {force: true});
            }
        }
    };

    (window as Window & {GandiEditorHost?: GandiClientBridge}).GandiEditorHost = host;

    // 同步项目管理器中已登录的协作账号，并监听跨窗口登录/退出广播
    const expectedServer = collabBase();
    const applySharedSession = (session: DesktopCollabSession | null): void => {
        if (session && session.serverUrl.replace(/\/+$/, '') === expectedServer && session.token && session.profile?.uid) {
            adoptSession({token: session.token, profile: session.profile});
        } else {
            collabSignOut();
        }
    };
    try {
        const initial = await invoke<DesktopCollabSession | null>('collab_auth_get', {serverUrl: expectedServer});
        if (initial) {
            applySharedSession(initial);
        }
    } catch {
        // 忽略读取失败，编辑器可照常打开
    }
    void listen<DesktopCollabSession | null>('gandi://collab-auth-changed', event => {
        applySharedSession(event.payload ?? null);
    });
};
