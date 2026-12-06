/**
 * 项目管理器里的版本更新：页脚的版本号和「检查更新」，有新版本时页脚变成一颗醒目的按钮；
 * 后台检查发现新版本时（且这个窗口是被通知的那个）弹出更新窗口。
 *
 * 状态和编辑器里的更新弹窗是同一份（原生 updater.rs），所以在哪个窗口里点「立即更新」都一样。
 */
import React, {useEffect, useMemo, useState} from 'react';
import {openUrl} from '@tauri-apps/plugin-opener';
import {Changelog, formatBytes, progressRatio, useDesktopUpdate} from '@/client/desktopUpdate';
import type {HostDesktopUpdate, HostDesktopUpdateState} from '@/client/mode';
import {createDesktopUpdate} from '../updateBridge';

const errorText = (err: unknown): string =>
    typeof err === 'string' ? err : (err instanceof Error ? err.message : String(err));

const UpdateModal: React.FC<{
    bridge: HostDesktopUpdate;
    state: HostDesktopUpdateState;
    onClose: () => void;
    onError: (msg: string) => void;
}> = ({bridge, state, onClose, onError}) => {
    const latest = state.latest;
    const forced = Boolean(latest?.forced);
    const busy = state.phase === 'downloading' || state.phase === 'installing';
    const ready = state.phase === 'ready';

    useEffect(() => {
        if (state.phase !== 'checking' && !latest) onClose();
    }, [state.phase, latest, onClose]);

    useEffect(() => {
        if (forced) return undefined;
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape' && !busy) {
                e.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [forced, busy, onClose]);

    if (!latest) return null;

    const go = async (): Promise<void> => {
        try {
            if (!state.canInstall) {
                if (latest.url) await openUrl(latest.url);
                return;
            }
            let s = state;
            if (s.phase === 'available' || s.phase === 'error') s = await bridge.download();
            if (s.phase === 'ready') await bridge.install();
            else if (s.error) onError(s.error);
        } catch (err) {
            onError(errorText(err));
        }
    };

    const ratio = progressRatio(state);
    const p = state.progress;

    return (
        <div className="modal-backdrop" onClick={() => { if (!forced && !busy) onClose(); }}>
            <div className="modal update-modal" role="alertdialog" aria-modal="true" aria-label="发现新版本" onClick={e => e.stopPropagation()}>
                <div className="update-head">
                    <h2>{forced ? '需要更新后才能继续使用' : '发现新版本'}</h2>
                    <div className="update-versions">
                        <span>{state.currentVersion}</span>
                        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        <b>{latest.version}</b>
                        {latest.size ? <em>{formatBytes(latest.size)}</em> : null}
                    </div>
                </div>
                {latest.changelog ? <Changelog className="update-log" text={latest.changelog} /> : null}
                {state.phase === 'downloading' ? (
                    <div className="update-progress">
                        <div className={`update-bar${ratio === null ? ' is-indeterminate' : ''}`}>
                            <i style={ratio === null ? undefined : {width: `${(ratio * 100).toFixed(1)}%`}} />
                        </div>
                        <span>{p ? (p.total ? `${formatBytes(p.downloaded)} / ${formatBytes(p.total)}` : formatBytes(p.downloaded)) : '正在连接…'}</span>
                    </div>
                ) : null}
                {state.error ? <div className="modal-error">{state.error}</div> : null}
                {state.phase === 'installing' ? <div className="update-note">正在关闭窗口，关闭后自动安装并重新打开 Gandi 3。</div> : null}
                {ready ? <div className="update-note">安装时会关闭所有窗口，未保存的作品会先询问是否保存。</div> : null}
                <div className="modal-actions">
                    {!forced && !busy ? (
                        <button
                            type="button"
                            className="btn is-quiet update-skip"
                            onClick={() => {
                                // The shared state closes the old dialog; a later notification may open a new one.
                                void bridge.skip(latest.version).catch(err => onError(errorText(err)));
                            }}
                        >
                            跳过此版本
                        </button>
                    ) : null}
                    {state.phase === 'downloading' ? (
                        <button type="button" className="btn" onClick={() => bridge.cancel()}>取消下载</button>
                    ) : null}
                    {!forced && !busy ? <button type="button" className="btn" onClick={onClose}>以后再说</button> : null}
                    {state.phase !== 'downloading' ? (
                        <button type="button" className="btn is-main" disabled={busy} autoFocus onClick={() => { void go(); }}>
                            {!state.canInstall ? '前往下载' : ready ? '重启并安装' : '立即更新'}
                        </button>
                    ) : null}
                </div>
            </div>
        </div>
    );
};

/** 页脚的版本号 / 检查更新，加上更新弹窗。 */
const LauncherUpdate: React.FC<{onNotice: (msg: string) => void}> = ({onNotice}) => {
    const bridge = useMemo(() => createDesktopUpdate(), []);
    const state = useDesktopUpdate(bridge);
    const [open, setOpen] = useState(false);

    useEffect(() => bridge.onAvailable?.(s => { if (s.latest) setOpen(true); }), [bridge]);
    useEffect(() => {
        if (state && !state.latest) setOpen(false);
    }, [state]);

    if (!state) return null;
    const hasNew = Boolean(state.latest) && ['available', 'downloading', 'ready', 'installing'].includes(state.phase);

    const check = async (): Promise<void> => {
        try {
            const s = await bridge.check();
            if (s.phase === 'available' || s.phase === 'ready') setOpen(true);
            else if (s.phase === 'latest') onNotice(`已是最新版本 ${s.currentVersion}`);
            else if (s.phase === 'error' && s.error) onNotice(s.error);
            else if (s.phase === 'disabled') onNotice('这个版本没有配置更新服务，请到官网下载新版本');
        } catch (err) {
            onNotice(errorText(err));
        }
    };

    return (
        <>
            {hasNew ? (
                <button type="button" className="foot-link foot-update is-new" onClick={() => setOpen(true)}>
                    <i />
                    {state.phase === 'downloading' ? `正在下载 ${state.latest?.version}` :
                        state.phase === 'ready' ? `${state.latest?.version} 可以安装了` :
                            `新版本 ${state.latest?.version}`}
                </button>
            ) : (
                <button
                    type="button"
                    className="foot-link foot-update"
                    title={state.phase === 'disabled' ? '这个版本没有配置更新服务' : '检查更新'}
                    disabled={state.phase === 'checking'}
                    onClick={() => { void check(); }}
                >
                    v{state.currentVersion}
                    <span>{state.phase === 'checking' ? '检查中…' : state.phase === 'disabled' ? '' : '检查更新'}</span>
                </button>
            )}
            {open && state.latest ? (
                <UpdateModal bridge={bridge} state={state} onClose={() => setOpen(false)} onError={onNotice} />
            ) : null}
        </>
    );
};

export default LauncherUpdate;
