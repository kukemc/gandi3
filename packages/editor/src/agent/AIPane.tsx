import React, {useEffect, useRef, useState} from 'react';
import {t, tm} from '@/i18n';
import {docsLink} from '@/i18n/docs';
import {clientBridge, type HostDesktopCliShimStatus} from '@/client/mode';
import {takeSettingsAnchor} from '@/ui/openSettings';
import {setSetting, useSettings} from '@/settings';
import {Row, Toggle} from '@/ui/SettingsControls';
import {disconnectLocalMcp, authorizeLocalDevice, revokeLocalDevice, resumeLocalMcp, useLocalMcp, type LocalMcpPhase} from './localMcp';
import './aiSettings.css';
import {address, disconnectAddon, refresh, setAddonOption, trustAddon, useAddonDev} from './addonDev';

const DOCS = 'https://gandi.kuke.ink/docs/local-mcp';

const PHASE: Record<LocalMcpPhase, string> = {
    idle: tm('未连接'),
    connecting: tm('连接 CLI 中…'),
    paired: tm('CLI 已连接'),
    reconnecting: tm('CLI 正在重连…'),
    waiting: tm('等待 CLI 启动'),
    error: tm('未连接'),
    authorization: tm('等待 CLI 授权')
};

/** 终端里要敲的一行命令，点一下复制。 */
const Command: React.FC<{text: string}> = ({text}) => {
    const [copied, setCopied] = useState(false);
    const copy = (): void => {
        void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
        }, () => undefined);
    };
    return (
        <span className="local-mcp-cmd">
            <code>{text}</code>
            <button type="button" className="settings-button is-quiet" onClick={copy}>
                {copied ? t('已复制') : t('复制')}
            </button>
        </span>
    );
};

/** CLI device authorization, reconnect, disconnect and explicit revoke. */
const LocalMcpSettings: React.FC<{focus: boolean}> = ({focus}) => {
    const state = useLocalMcp();
    const [failure, setFailure] = useState('');
    const [shim, setShim] = useState<HostDesktopCliShimStatus | null>(null);
    const [shimBusy, setShimBusy] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const desktopCli = clientBridge()?.desktopCli;
    const live = state.phase === 'paired' || state.phase === 'reconnecting';
    useEffect(() => {
        if (!focus) return;
        box.current?.scrollIntoView({block: 'start'});
    }, [focus]);
    useEffect(() => {
        if (!desktopCli?.shimStatus) return;
        let alive = true;
        void desktopCli.shimStatus().then(s => { if (alive) setShim(s); }).catch(() => undefined);
        return () => { alive = false; };
    }, [desktopCli]);
    const repairShim = (): void => {
        if (!desktopCli?.ensureShim || shimBusy) return;
        setShimBusy(true);
        setFailure('');
        void desktopCli.ensureShim()
            .then(s => { setShim(s); })
            .catch(() => { setFailure(t('注册命令行工具失败')); })
            .finally(() => { setShimBusy(false); });
    };
    const revoke = (): void => {
        setFailure('');
        void revokeLocalDevice().catch(() => setFailure(t('撤销失败，请检查本机连接进程')));
    };
    const authorize = (): void => { setFailure(''); void authorizeLocalDevice(); };
    return (
        <div ref={box} className="local-mcp">
            <div className="settings-group">{t('CLI')}</div>
            <div className="settings-row">
                <div className="settings-label">
                    <span className={`local-mcp-state is-${state.phase}`}>
                        <i aria-hidden="true" />{t(PHASE[state.phase])}
                    </span>
                    {state.error ? <span className="settings-hint local-mcp-error" role="alert">{t(state.error)}</span> : null}
                </div>
                <div className="settings-control">
                    {live || state.phase === 'waiting' || state.phase === 'connecting' || state.phase === 'authorization' ? (
                        <button type="button" className="settings-button is-quiet" onClick={disconnectLocalMcp}>
                            {live ? t('断开') : t('取消')}
                        </button>
                    ) : null}
                </div>
            </div>
            <div className="settings-row">
                <div className="settings-label">
                    {t('设备授权')}
                    {/* 没连上时把要做的写全：桌面版已内置 CLI 无需手动安装，终端直接 gandi up 即弹窗询问 */}
                    {!live ? (
                        desktopCli?.bundled ? (
                            <span className="settings-hint local-mcp-steps">
                                <span>{t('桌面版已内置 CLI，无需单独安装。在任意新终端直接运行：')}</span>
                                <Command text="gandi up" />
                                <span>
                                    {t('运行后桌面端会自动弹窗询问是否连接，也可直接点击右侧「连接 CLI」。')}
                                    {' '}<a href={docsLink(DOCS)} target="_blank" rel="noopener noreferrer">{t('说明')}</a>
                                </span>
                                {shim && !shim.nodeAvailable ? (
                                    <span className="local-mcp-error">{t('未检测到 Node.js 20+，请在系统安装 Node.js 后使用 gandi 命令。')}</span>
                                ) : null}
                                {shim && shim.installed ? (
                                    <span>{t('内置命令目录：{dir}', {dir: shim.binDir})}</span>
                                ) : null}
                            </span>
                        ) : (
                            <span className="settings-hint local-mcp-steps">
                                <span>{t('1. 在本机终端安装 CLI（需要 Node.js 20 或更高版本）：')}</span>
                                <Command text="npm install -g @kukemc/gandi-cli" />
                                <span>{t('2. 启动 CLI：')}</span>
                                <Command text="gandi up" />
                                <span>
                                    {t('3. 点击「连接 CLI」，在弹出的窗口里确认授权。')}
                                    {' '}<a href={docsLink(DOCS)} target="_blank" rel="noopener noreferrer">{t('说明')}</a>
                                </span>
                            </span>
                        )
                    ) : null}
                    <span className="settings-hint">
                        {t('授权包含作品读写与运行、扩展代码和脚本联网；协作权限与版本检查仍有效。可随时撤销。')}
                    </span>
                    {!desktopCli?.bundled ? (
                        <span className="settings-hint">
                            {t('网站授权凭据仅保存在此网站的浏览器存储中；同源脚本或 XSS 可读取它，请仅在可信网站授权。')}
                        </span>
                    ) : null}
                    {failure ? <span role="alert" className="settings-hint local-mcp-error">{failure}</span> : null}
                </div>
                <div className="settings-control">
                    {!live ? <button type="button" className="settings-button" onClick={authorize}>
                        {t('连接 CLI')}
                    </button> : null}
                    {state.phase === 'idle' ? <button type="button" className="settings-button" onClick={resumeLocalMcp}>
                        {t('自动连接')}
                    </button> : null}
                    {desktopCli?.ensureShim ? (
                        <button type="button" className="settings-button is-quiet" disabled={shimBusy} onClick={repairShim}>
                            {shim?.installed ? t('重新注册 gandi 命令') : t('注册 gandi 命令')}
                        </button>
                    ) : null}
                    <button type="button" className="settings-button is-quiet" onClick={revoke}>
                        {t('撤销设备授权')}
                    </button>
                </div>
            </div>
        </div>
    );
};

/** CLI 在编辑器里留下的痕迹：顶栏的状态、角色栏亮一下、积木的效果，各自能关。 */
const CliActivitySettings: React.FC = () => {
    const settings = useSettings();
    return (
        <>
            <div className="settings-group">{t('CLI 操作时')}</div>
            <Row label={t('在顶栏显示 CLI 当前操作')} hint={t('作品运行状态，以及最近修改积木的角色')}>
                <Toggle on={settings.cliStatusText} onChange={on => setSetting('cliStatusText', on)} />
            </Row>
            <Row label={t('在角色栏中高亮已修改的角色')}>
                <Toggle on={settings.cliSpriteFlash} onChange={on => setSetting('cliSpriteFlash', on)} />
            </Row>
            <Row label={t('积木变化特效')} hint={t('当前查看的积木页被 CLI 增删或修改脚本时播放')}>
                <Toggle on={settings.cliBlockMagic} onChange={on => setSetting('cliBlockMagic', on)} />
            </Row>
        </>
    );
};

const AddonSettings: React.FC = () => {
    const s = useAddonDev();
    const m = s.found;
    const [templates, showTemplates] = useState(false);
    const ready = s.trusted && !!m && s.loadedRevision === m.revision;
    return <>
        <div className="settings-group">{t('扩展与插件开发')}</div>
        <Row label={t('开发者模式')} hint={t('自动发现本机开发服务，加载已信任的扩展和插件。')}>
            <Toggle on={s.enabled} onChange={value => setAddonOption('enabled', value)} />
        </Row>
        {s.enabled && <>
            <Row label={t('热更新')} hint={s.filename ? t('使用 --watch 时，保存后自动加载 CLI 上传的新版本。') : t('保存代码后自动重新加载，保留当前作品。')}>
                <Toggle on={s.hot} onChange={value => setAddonOption('hot', value)} />
            </Row>
            <div className="settings-row">
                <div className="settings-label addon-label">
                    <span className={`local-mcp-state is-${s.error ? 'error' : ready ? 'paired' : 'waiting'}`}>
                        <i />{m?.name ?? (s.paused ? t('已断开') : t('等待本地服务'))}
                    </span>
                    {!m ? <span className="settings-hint">{t('运行 npm run dev，或通过 gandi addon upload 直接调试 JS 文件。')}</span> : <>
                        <span className="settings-hint">{m.types.map(k => k === 'extension' ? t('积木扩展') : t('编辑器插件')).join(' + ')}
                            {' · '}{s.filename ? `CLI · ${s.filename}` : address}{' · '}{ready ? (s.blocks === undefined ? t('已加载') : t('已加载 {n} 个积木', {n:s.blocks})) :
                                s.trusted ? t('等待更新') : `Session: ${m.key.slice(-16)}`}</span>
                        {!s.trusted && <span className="settings-hint">{t('请核对终端中的 Session。此服务的代码将以编辑器权限运行。')}</span>}
                        {s.error && <span role="alert" className="settings-hint local-mcp-error">{s.error}</span>}
                    </>}
                </div>
                <div className="settings-control">
                    {s.paused ? <button className="settings-button" onClick={() => disconnectAddon(false)}>{t('重新连接')}</button> :
                        !m ? <button className="settings-button" onClick={() => showTemplates(!templates)}>{t('开发指南')}</button> : <>
                            {s.trusted ? <button className="settings-button is-quiet" disabled={s.busy} onClick={() => void refresh(true)}>{t('重新加载')}</button> :
                                <button className="settings-button" onClick={() => trustAddon(m)}>{t('信任并加载')}</button>}
                            <button className="settings-button is-quiet" onClick={() => disconnectAddon()}>{t('断开')}</button>
                        </>}
                </div>
            </div>
            {templates && !m && <div className="settings-row"><div className="settings-label local-mcp-steps">
                {t('直接调试本地文件（无需模板）')}
                <Command text="gandi up" />
                <Command text="gandi addon upload demo.js --type extension --watch" />
                <Command text="gandi addon upload demo.js --type plugin --watch" />
                {t('从模板创建')}
                <Command text="git clone https://github.com/kukemc/gandi3-devkit.git" />
                <Command text="node gandi3-devkit/create.mjs my-addon" />
                <Command text="cd my-addon" /><Command text="npm install" /><Command text="npm run dev" />
            </div></div>}
        </>}
    </>;
};

/** 设置里的「CLI」页：本机 CLI 的连接与授权，以及 CLI 操作时编辑器里的提示。 */
const AIPane: React.FC = () => {
    const [anchor] = useState(takeSettingsAnchor);
    return (
        <>
            <LocalMcpSettings focus={anchor === 'mcp'} />
            <AddonSettings />
            <CliActivitySettings />
        </>
    );
};

export default AIPane;
