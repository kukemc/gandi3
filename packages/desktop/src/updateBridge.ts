/**
 * 桌面版自动更新在前端的那一半：把原生 updater（src-tauri/src/updater.rs）的命令和事件包成
 * 编辑器认识的 HostDesktopUpdate（packages/editor/src/client/mode.ts）。项目管理器和编辑器窗口共用这一份。
 */
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import type {HostDesktopUpdate, HostDesktopUpdateState} from '@/client/mode';

export type {HostDesktopUpdate, HostDesktopUpdateState};

export const createDesktopUpdate = (): HostDesktopUpdate => {
    const stateListeners = new Set<(s: HostDesktopUpdateState) => void>();
    const availableListeners = new Set<(s: HostDesktopUpdateState) => void>();
    // 提醒可能在界面挂上监听之前就到了（编辑器窗口还在加载）：先存着，挂上时补发
    let pendingAvailable: HostDesktopUpdateState | null = null;

    void listen<HostDesktopUpdateState>('gandi://update-state', event => {
        for (const fn of [...stateListeners]) fn(event.payload);
    });
    void listen<HostDesktopUpdateState>('gandi://update-notify', event => {
        if (!availableListeners.size) {
            pendingAvailable = event.payload;
            return;
        }
        for (const fn of [...availableListeners]) fn(event.payload);
    });

    return {
        getState: () => invoke<HostDesktopUpdateState>('update_get_state'),
        onState(handler) {
            stateListeners.add(handler);
            return () => { stateListeners.delete(handler); };
        },
        check: () => invoke<HostDesktopUpdateState>('update_check'),
        download: () => invoke<HostDesktopUpdateState>('update_download'),
        cancel() {
            void invoke('update_cancel').catch(() => undefined);
        },
        install: () => invoke<void>('update_install'),
        skip: version => invoke<void>('update_skip', {version}),
        setAutoCheck(on) {
            void invoke('update_set_auto_check', {on}).catch(() => undefined);
        },
        setChannel: channel => invoke<HostDesktopUpdateState>('update_set_channel', {channel}),
        onAvailable(handler) {
            availableListeners.add(handler);
            if (pendingAvailable) {
                const s = pendingAvailable;
                pendingAvailable = null;
                handler(s);
            }
            return () => { availableListeners.delete(handler); };
        }
    };
};

/** 「立即更新」时某个窗口取消了关闭（比如没保存的作品点了取消）：撤销这次安装，别的窗口照常用。 */
export const abortPendingInstall = (): void => {
    void invoke('update_abort_install').catch(() => undefined);
};
