/**
 * 桌面版：发现新版本时的弹窗，以及设置「客户端」页里的「版本更新」一组。
 *
 * 只在宿主给了 desktopUpdate（client/mode.ts）时出现。状态在桌面端原生那边，这里只显示和发命令。
 * 后台检查发现新版本时宿主只通知一个窗口（有焦点的那个），所以开着好几个编辑器也只弹一次。
 * 强制更新（当前版本低于服务器要求的最低版本）时弹窗关不掉，也不能跳过。
 */
import React, {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {clientBridge, type HostDesktopUpdate, type HostDesktopUpdateState} from '@/client/mode';
import {Changelog, formatBytes, progressRatio, useDesktopUpdate} from '@/client/desktopUpdate';
import {Row, Select, Toggle} from '@/ui/SettingsControls';
import {toast} from '@/ui/toast';
import {t} from '@/i18n';
import './desktop-update.css';

const bridge = (): HostDesktopUpdate | null => clientBridge()?.desktopUpdate ?? null;

const errorText = (err: unknown): string =>
    typeof err === 'string' ? err : (err instanceof Error ? err.message : String(err));

/** 「立即更新」：没下好就先下，下好就装（会关掉所有窗口，没保存的作品会先问）。 */
export const runUpdate = async (b: HostDesktopUpdate, state: HostDesktopUpdateState): Promise<void> => {
    try {
        if (!state.canInstall) {
            if (state.latest?.url) clientBridge()?.openExternal?.(state.latest.url);
            return;
        }
        let s = state;
        if (s.phase === 'available' || s.phase === 'error') {
            s = await b.download();
        }
        if (s.phase === 'ready') {
            await b.install();
        } else if (s.error) {
            toast.error(s.error);
        }
    } catch (err) {
        toast.error(errorText(err));
    }
};

const ProgressBar: React.FC<{state: HostDesktopUpdateState}> = ({state}) => {
    const ratio = progressRatio(state);
    const p = state.progress;
    return (
        <div className="desktop-update-progress">
            <div className={`desktop-update-bar${ratio === null ? ' is-indeterminate' : ''}`}>
                <i style={ratio === null ? undefined : {width: `${(ratio * 100).toFixed(1)}%`}} />
            </div>
            <span>
                {p ? (p.total ? `${formatBytes(p.downloaded)} / ${formatBytes(p.total)}` : formatBytes(p.downloaded)) : t('正在连接…')}
            </span>
        </div>
    );
};

export const DesktopUpdateDialog: React.FC<{onClose: () => void}> = ({onClose}) => {
    const b = bridge();
    const state = useDesktopUpdate(b);
    const latest = state?.latest;
    const forced = Boolean(latest?.forced);

    useEffect(() => {
        if (forced) return undefined;
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [forced, onClose]);

    // 别处（另一个窗口、设置页）把这个版本装上了或换了渠道：没东西可显示了就收起
    useEffect(() => {
        if (state && !latest && state.phase !== 'checking') onClose();
    }, [state, latest, onClose]);

    if (!b || !state || !latest) return null;
    const busy = state.phase === 'downloading' || state.phase === 'installing';
    const ready = state.phase === 'ready';

    return createPortal(
        <div className="name-dialog-backdrop" role="presentation">
            <div className="name-dialog desktop-update-dialog" role="alertdialog" aria-modal="true" aria-label={t('发现新版本')}>
                <div className="desktop-update-head">
                    <div className="name-dialog-head">{forced ? t('需要更新后才能继续使用') : t('发现新版本')}</div>
                    <div className="desktop-update-versions">
                        <span>{state.currentVersion}</span>
                        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        <b>{latest.version}</b>
                        {latest.size ? <em>{formatBytes(latest.size)}</em> : null}
                    </div>
                </div>
                {latest.changelog ? <Changelog className="desktop-update-log" text={latest.changelog} /> : null}
                {state.phase === 'downloading' ? <ProgressBar state={state} /> : null}
                {state.error ? <div className="desktop-update-error">{state.error}</div> : null}
                {state.phase === 'installing' ? <div className="desktop-update-note">{t('正在关闭窗口，关闭后自动安装并重新打开 Gandi 3。')}</div> : null}
                {ready ? <div className="desktop-update-note">{t('安装时会关闭所有窗口，未保存的作品会先询问是否保存。')}</div> : null}
                <div className="name-dialog-foot">
                    {!forced && !busy ? (
                        <button
                            type="button"
                            className="is-ghost desktop-update-skip"
                            onClick={() => {
                                // The shared state closes the old dialog; a later notification may open a new one.
                                void b.skip(latest.version).catch(err => toast.error(errorText(err)));
                            }}
                        >
                            {t('跳过此版本')}
                        </button>
                    ) : null}
                    {state.phase === 'downloading' ? (
                        <button type="button" className="is-ghost" onClick={() => b.cancel()}>{t('取消下载')}</button>
                    ) : null}
                    {!forced && !busy ? <button type="button" className="is-ghost" onClick={onClose}>{t('以后再说')}</button> : null}
                    {state.phase !== 'downloading' ? (
                        <button
                            type="button"
                            className="is-primary"
                            disabled={busy}
                            autoFocus
                            onClick={() => { void runUpdate(b, state); }}
                        >
                            {!state.canInstall ? t('前往下载') : ready ? t('重启并安装') : t('立即更新')}
                        </button>
                    ) : null}
                </div>
            </div>
        </div>,
        document.body
    );
};

/** 挂在编辑器根上：后台检查发现新版本时弹出更新弹窗。 */
export const DesktopUpdatePrompt: React.FC = () => {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const b = bridge();
        if (!b?.onAvailable) return undefined;
        return b.onAvailable(() => setOpen(true));
    }, []);
    return open ? <DesktopUpdateDialog onClose={() => setOpen(false)} /> : null;
};

const ago = (ms: number | null): string => {
    if (!ms) return t('还没检查过');
    const d = new Date(ms);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const sameDay = new Date().toDateString() === d.toDateString();
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return sameDay ?
        t('上次检查：今天 {time}', {time}) :
        t('上次检查：{date}', {date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`});
};

const statusLine = (s: HostDesktopUpdateState): string => {
    switch (s.phase) {
    case 'disabled': return t('这个版本没有配置更新服务，请到官网下载新版本。');
    case 'checking': return t('正在检查更新…');
    case 'latest': return t('已是最新版本。') + ' ' + ago(s.lastChecked);
    case 'available': return t('有新版本 {version}', {version: s.latest?.version ?? ''});
    case 'downloading': return t('正在下载 {version}…', {version: s.latest?.version ?? ''});
    case 'ready': return t('{version} 已下载好，可以安装了', {version: s.latest?.version ?? ''});
    case 'installing': return t('正在准备安装…');
    case 'error': return s.error || t('检查更新失败');
    default: return ago(s.lastChecked);
    }
};

/** 设置「客户端」页里的「版本更新」一组。 */
export const DesktopUpdateSettings: React.FC = () => {
    const b = bridge();
    const state = useDesktopUpdate(b);
    const [dialog, setDialog] = useState(false);
    if (!b || !state) return null;
    const disabled = state.phase === 'disabled';
    const busy = state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'installing';
    const hasNew = Boolean(state.latest) && ['available', 'downloading', 'ready', 'installing'].includes(state.phase);

    const check = async (): Promise<void> => {
        try {
            const s = await b.check();
            if (s.phase === 'available' || s.phase === 'ready') setDialog(true);
        } catch (err) {
            toast.error(errorText(err));
        }
    };

    return (
        <>
            <div className="settings-group">{t('版本更新')}</div>
            <Row label={t('当前版本 {version}', {version: state.currentVersion})} hint={statusLine(state)}>
                {state.phase === 'downloading' ? <ProgressBar state={state} /> : null}
                {hasNew ? (
                    <button type="button" className="settings-button" onClick={() => setDialog(true)}>
                        {state.phase === 'ready' ? t('安装更新') : t('查看更新')}
                    </button>
                ) : (
                    <button type="button" className="settings-button" disabled={disabled || busy} onClick={() => { void check(); }}>
                        {state.phase === 'checking' ? t('检查中…') : t('检查更新')}
                    </button>
                )}
            </Row>
            {!disabled ? (
                <>
                    <Row label={t('自动检查更新')} hint={t('启动后和之后每隔几小时检查一次，有新版本时提醒')}>
                        <Toggle on={state.autoCheck} onChange={on => b.setAutoCheck(on)} />
                    </Row>
                    <Row label={t('更新渠道')} hint={t('测试版能更早用到新功能，但可能不太稳定')}>
                        <Select
                            value={state.channel}
                            options={[
                                {value: 'stable', label: t('正式版')},
                                {value: 'beta', label: t('测试版')}
                            ]}
                            onChange={value => {
                                if (value === state.channel) return;
                                void b.setChannel(value).catch(err => toast.error(errorText(err)));
                            }}
                        />
                    </Row>
                </>
            ) : null}
            {dialog ? <DesktopUpdateDialog onClose={() => setDialog(false)} /> : null}
        </>
    );
};
