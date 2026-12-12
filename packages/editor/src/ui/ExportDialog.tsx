import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
    LuAppWindow, LuFileOutput, LuFilm, LuGlobe, LuImage, LuMonitor, LuPackage, LuPlus, LuSmartphone, LuWrench, LuX
} from 'react-icons/lu';
import type {HostBuildEvent, HostExport} from '@/client/mode';
import {
    ALMOST_INFINITY, defaultExportSettings, isGandi2Only, normalizeExportSettings,
    normalizePackageName, parseExportSettings, serializeExportSettings, settingsFromStorable, settingsToStorable,
    type DefaultExportSettingsInit, type ExportSettings
} from '@/client/exportSettings';
import {Row, Select, Toggle} from './SettingsControls';
import {t, tm} from '@/i18n';
import {toast} from './toast';
import BuildProgress, {applyBuildEvent, emptyBuild, finishBuild, type BuildState} from './BuildProgress';
import './settings.css';
import './export-dialog.css';

/**
 * 导出作品。和设置对话框是同一套骨架：左边分页、右边一行一项，样式只读主题变量。
 *
 * 选项、文案和默认值照 Gandi 2 的打包弹窗；Gandi 3 用不了的选项仍然显示，整行置灰，
 * 悬停提示「仅支持 Gandi 2」。怎么打包由宿主做（HostExport.run），这里只管设置。
 */

type Page = 'format' | 'info' | 'run' | 'loading' | 'app' | 'advanced';

const PAGES: {id: Page; label: string; icon: React.ReactNode}[] = [
    {id: 'format', label: tm('输出格式'), icon: <LuPackage />},
    {id: 'info', label: tm('作品信息'), icon: <LuFileOutput />},
    {id: 'run', label: tm('运行与舞台'), icon: <LuMonitor />},
    {id: 'loading', label: tm('加载页'), icon: <LuFilm />},
    {id: 'app', label: tm('应用设置'), icon: <LuAppWindow />},
    {id: 'advanced', label: tm('高级'), icon: <LuWrench />}
];

const FORMAT_ICON: Record<string, React.ReactNode> = {
    html: <LuGlobe />,
    zip: <LuGlobe />,
    'zip-one-asset': <LuGlobe />,
    'windows-webview2': <LuMonitor />,
    'webview2-win64': <LuMonitor />,
    'electron-win64': <LuMonitor />,
    'electron-win32': <LuMonitor />,
    'electron-win-arm': <LuMonitor />,
    'electron-mac': <LuMonitor />,
    'electron-mac-arm64': <LuMonitor />,
    'electron-mac-x64': <LuMonitor />,
    'electron-linux64': <LuMonitor />,
    'electron-linux-arm64': <LuMonitor />,
    'electron-linux-arm32': <LuMonitor />,
    'android-apk': <LuSmartphone />
};

const GANDI2_ONLY_HINT = tm('仅支持 Gandi 2');

/**
 * 一行；Gandi 3 用不了的整行置灰并贴「仅支持 Gandi 2」（off）。
 * 只是依赖别的选项而暂时用不了（locked，比如编译器关了就没有无刷新计时器）也置灰，但不贴那个标签——它不是 Gandi 3 做不到。
 */
const Line: React.FC<{
    label: string; hint?: string; off?: boolean; locked?: boolean; children: React.ReactNode;
}> = ({label, hint, off, locked, children}) => (
    <div className={`export-line${off || locked ? ' is-off' : ''}`} title={off ? t(GANDI2_ONLY_HINT) : undefined}>
        <Row label={label} hint={hint}>
            {off ? <span className="export-off-tag">{t(GANDI2_ONLY_HINT)}</span> : null}
            <div className="export-control" aria-disabled={off || locked || undefined}>{children}</div>
        </Row>
    </div>
);

const readAsDataUrl = (file: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read image.'));
    reader.readAsDataURL(file);
});
const MAX_LOADING_COVER_BYTES = 4 * 1024 * 1024;
const estimateCoverBytes = (item: string | {type: 'html'; content: string}): number => {
    if (typeof item === 'string') {
        const comma = item.indexOf(',');
        const b64 = comma >= 0 ? item.slice(comma + 1) : item;
        return Math.floor((b64.length * 3) / 4);
    }
    return new TextEncoder().encode(item.content || '').length;
};
const compressCoverDataUrl = async (raw: string, maxSide = 1280, quality = 0.85): Promise<string> => {
    if (!/^data:image\/(?:png|jpeg|webp);base64,/i.test(raw)) return raw;
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('decode failed'));
            el.src = raw;
        });
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return raw;
        ctx.drawImage(img, 0, 0, width, height);
        const webp = canvas.toDataURL('image/webp', quality);
        const candidate = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
        return candidate.length < raw.length ? candidate : raw;
    } catch {
        return raw;
    }
};
const compressCoverImage = async (file: Blob): Promise<string> =>
    compressCoverDataUrl(await readAsDataUrl(file), 1280, 0.85);
const ensureCoversUnderLimit = async (
    placeholders: ExportSettings['loadingScreen']['placeholders']
): Promise<ExportSettings['loadingScreen']['placeholders']> => {
    const totalOf = (list: typeof placeholders) => list.reduce((sum, item) => sum + estimateCoverBytes(item), 0);
    if (totalOf(placeholders) <= MAX_LOADING_COVER_BYTES) return placeholders;
    let current = placeholders;
    for (const [maxSide, quality] of [[1280, 0.82], [1024, 0.72], [800, 0.62]] as const) {
        current = await Promise.all(current.map(item =>
            typeof item === 'string' ? compressCoverDataUrl(item, maxSide, quality) : Promise.resolve(item)));
        if (totalOf(current) <= MAX_LOADING_COVER_BYTES) return current;
    }
    return current;
};
const readAsText = (file: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read file.'));
    reader.readAsText(file);
});

const PREVIEW_INTRO_TIPS = tm('友善的发言 Welcome');

const ExportDialog: React.FC<{
    host: HostExport;
    title: string;
    stage: {width: number; height: number};
    projectSettings?: Pick<DefaultExportSettingsInit, 'framerate' | 'turbo' | 'interpolation' | 'highQualityPen' | 'maxClones' | 'fencing' | 'compiled' | 'warpTimer'>;
    introPreviews?: {classic?: string; unity?: string};
    snapshot: () => Promise<{sb3: ArrayBuffer; cover: string | null}>;
    onClose: () => void;
}> = ({host, title, stage, projectSettings, introPreviews, snapshot, onClose}) => {
    const formats = host.formats;
    const allowed = useMemo(() => formats.map(f => f.value), [formats]);
    const [settings, setSettings] = useState<ExportSettings>(() => ({
        ...defaultExportSettings({title, stageWidth: stage.width, stageHeight: stage.height, ...projectSettings}),
        target: allowed[0] ?? 'zip'
    }));
    const [page, setPage] = useState<Page>('format');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [build, setBuild] = useState<BuildState | null>(null);
    const [buildFailed, setBuildFailed] = useState('');
    const [error, setError] = useState('');
    const abort = useRef<AbortController | null>(null);
    const loaded = useRef(false);
    const fileInput = useRef<HTMLInputElement>(null);
    const iconUrl = useIcon(settings.app.icon);

    const unsupported = useMemo(() => new Set(host.unsupported), [host.unsupported]);
    const hidden = useMemo(() => new Set(host.hidden ?? []), [host.hidden]);
    const off = (key: string): boolean => isGandi2Only(key) || unsupported.has(key);
    const isHidden = (key: string): boolean => hidden.has(key);

    // 这个作品上次的设置（宿主按作品存）
    useEffect(() => {
        let alive = true;
        void host.settings?.load().then(saved => {
            if (!alive) return;
            if (saved) {
                setSettings(current => normalizeExportSettings(settingsFromStorable(saved, current), allowed));
            }
            loaded.current = true;
        }).catch(() => { loaded.current = true; });
        if (!host.settings) loaded.current = true;
        return () => { alive = false; };
    }, [host, allowed]);

    const set = (patch: Partial<ExportSettings>): void => setSettings(current => ({...current, ...patch}));
    const setApp = (patch: Partial<ExportSettings['app']>): void =>
        setSettings(current => ({...current, app: {...current.app, ...patch}}));
    const setLoading = (patch: Partial<ExportSettings['loadingScreen']>): void =>
        setSettings(current => ({...current, loadingScreen: {...current.loadingScreen, ...patch}}));

    const format = formats.find(f => f.value === settings.target) ?? formats[0];
    const pages = format?.pages ?? [];
    const visiblePages = PAGES.filter(item => item.id !== 'app' || pages.length > 0);
    const hasDesktop = pages.includes('desktop');
    const hasAndroid = pages.includes('android');
    const hasWebview2 = pages.includes('webview2');

    useEffect(() => {
        if (page === 'app' && pages.length === 0) setPage('format');
    }, [page, pages.length]);

    const close = (): void => {
        abort.current?.abort();
        onClose();
    };

    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape' && !busy) {
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    });

    const start = async (): Promise<void> => {
        setBusy(true);
        setError('');
        setBuildFailed('');
        const controller = new AbortController();
        abort.current = controller;
        let state = emptyBuild();
        const push = (event: HostBuildEvent): void => {
            state = applyBuildEvent(state, event);
            setBuild(state);
        };
        try {
            const rawNext = normalizeExportSettings(settings, allowed);
            const shrunkPlaceholders = await ensureCoversUnderLimit(rawNext.loadingScreen.placeholders);
            const coverBytes = shrunkPlaceholders.reduce((sum, item) => sum + estimateCoverBytes(item), 0);
            if (coverBytes > MAX_LOADING_COVER_BYTES) {
                throw new Error(t('加载封面总大小超过 4 MB 上限，请删减大图或 GIF 后重试'));
            }
            const next = shrunkPlaceholders === rawNext.loadingScreen.placeholders
                ? rawNext
                : {...rawNext, loadingScreen: {...rawNext.loadingScreen, placeholders: shrunkPlaceholders}};
            void host.settings?.save(await settingsToStorable(next)).catch(() => undefined);
            setStatus(t('正在准备作品…'));
            push({step: 'snapshot', label: t('正在准备作品…'), completed: 0, total: 1, log: t('正在读取当前作品快照…')});
            const {sb3, cover} = await snapshot();
            push({step: 'snapshot', completed: 1, total: 1, done: true});
            const result = await host.run({
                title, sb3, cover, settings: next, signal: controller.signal,
                onProgress: (stage: string, progress?: number) =>
                    setStatus(`${t(stage)}${progress == null ? '' : ` ${Math.round(progress * 100)}%`}`),
                onEvent: push
            });
            if (result.canceled) {
                setBusy(false);
                setStatus('');
                setBuild(null);
                return;
            }
            setBuild(current => (current ? finishBuild(current) : current));
            toast.success(t('导出完成'));
            onClose();
        } catch (cause) {
            const msg = cause instanceof Error ? cause.message : t('导出失败');
            if (!controller.signal.aborted) {
                setError(msg);
                setBuildFailed(msg);
            } else {
                setBuild(null);
            }
            setBusy(false);
            setStatus('');
        }
    };

    const exportJson = async (): Promise<void> => {
        try {
            const text = await serializeExportSettings(settings);
            const url = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
            const link = document.createElement('a');
            link.href = url;
            // 文件名和 Gandi 2 导出的一样，换语言不改它。
            link.download = 'Gandi-打包设置.json'; // @i18n-ignore
            document.body.appendChild(link);
            link.click();
            window.setTimeout(() => { link.remove(); URL.revokeObjectURL(url); }, 10000);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    };
    const importJson = async (file: File): Promise<void> => {
        try {
            const next = parseExportSettings(await readAsText(file), settings);
            setSettings(normalizeExportSettings({...next, target: next.target}, allowed));
            setError('');
            toast.success(t('设置已导入'));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    };

    const addCovers = async (files: File[]): Promise<void> => {
        try {
            const added = await Promise.all(files.map(async file =>
                file.type === 'text/html' || /\.html?$/i.test(file.name) ?
                    {type: 'html' as const, content: await readAsText(file), name: file.name} :
                    compressCoverImage(file)));
            setLoading({placeholders: settings.loadingScreen.placeholders.concat(added)});
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    };

    const number = (value: number, onChange: (value: number) => void, min: number, max: number, disabled = false) => (
        <input
            className="settings-input is-num" type="number" min={min} max={max} value={value} disabled={disabled}
            onChange={e => onChange(Number(e.target.value))}
        />
    );

    return (
        <div className="settings-backdrop" onMouseDown={() => { if (!busy) close(); }}>
            <div className="settings export-dialog" onMouseDown={e => e.stopPropagation()} role="dialog" aria-label={t('导出作品')}>
                <div className="settings-head">
                    {t('导出作品')}
                    <button type="button" className="settings-close" aria-label={t('关闭')} onClick={close}><LuX size={16} /></button>
                </div>
                <div className="settings-body">
                    {build ? (
                        <BuildProgress
                            state={build}
                            title={`${settings.app.windowTitle || title} · ${t(format?.label ?? settings.target)}`}
                            failed={buildFailed || undefined}
                            finished={!busy && !buildFailed}
                        />
                    ) : (
                    <>
                    <div className="settings-nav">
                        {visiblePages.map(item => (
                            <button
                                type="button" key={item.id}
                                className={`settings-nav-item${page === item.id ? ' is-on' : ''}`}
                                onClick={() => setPage(item.id)}
                            >
                                <span className="settings-nav-icon">{item.icon}</span>
                                {t(item.label)}
                            </button>
                        ))}
                    </div>
                    <div className="settings-pane export-pane">
                        {page === 'format' ? (
                            <>
                                <div className="settings-group">{t('输出格式')}</div>
                                <div className="export-formats">
                                    {formats.map(f => (
                                        <button
                                            type="button" key={f.value}
                                            className={`settings-card export-format${settings.target === f.value ? ' is-on' : ''}`}
                                            onClick={() => set({target: f.value})}
                                        >
                                            <span className="export-format-icon">{FORMAT_ICON[f.value] ?? <LuPackage />}</span>
                                            <b>{t(f.label)}</b>
                                            <span>{t(f.hint)}</span>
                                        </button>
                                    ))}
                                </div>
                            </>
                        ) : null}

                        {page === 'info' ? (
                            <>
                                <div className="settings-group">{t('作品信息')}</div>
                                <Row label={t('作品名')} hint={t('页面标题、窗口标题和安装名都用它')}>
                                    <input
                                        className="settings-input export-wide" type="text" value={settings.app.windowTitle}
                                        onChange={e => {
                                            const old = settings.app.windowTitle;
                                            setApp({
                                                windowTitle: e.target.value,
                                                ...(settings.app.packageName === normalizePackageName(old) ?
                                                    {packageName: normalizePackageName(e.target.value)} : {})
                                            });
                                        }}
                                    />
                                </Row>
                                <Row label={t('应用图标')} hint={t('桌面程序和安卓应用的图标；网页用作页签图标')}>
                                    {iconUrl ? <img className="export-icon" src={iconUrl} alt="" /> : (
                                        <span className="export-icon is-empty"><LuImage size={18} /></span>
                                    )}
                                    <label className="settings-button is-quiet export-pick">
                                        {t('选择图片')}
                                        <input
                                            type="file" accept="image/*" hidden
                                            onChange={e => { setApp({icon: e.target.files?.[0] ?? null}); e.target.value = ''; }}
                                        />
                                    </label>
                                    {settings.app.icon ? (
                                        <button type="button" className="settings-button is-quiet" onClick={() => setApp({icon: null})}>{t('移除')}</button>
                                    ) : null}
                                </Row>
                                <Row label={t('版本号')}>
                                    <input
                                        className="settings-input is-num" type="text" value={settings.app.version}
                                        onChange={e => setApp({version: e.target.value})}
                                    />
                                </Row>
                            </>
                        ) : null}

                        {page === 'run' ? (
                            <>
                                <div className="settings-group">{t('运行与舞台')}</div>
                                <Row label={t('帧率')}>{number(settings.framerate, framerate => set({framerate}), 0, 240)}</Row>
                                <Row label={t('舞台尺寸')}>
                                    <div className="stage-size">
                                        {number(settings.stageWidth, stageWidth => set({stageWidth}), 1, 4096)}
                                        <span className="stage-size-x">×</span>
                                        {number(settings.stageHeight, stageHeight => set({stageHeight}), 1, 4096)}
                                    </div>
                                </Row>
                                <Row label={t('舞台缩放模式')}>
                                    <Select
                                        value={settings.resizeMode}
                                        options={[
                                            {value: 'preserve-ratio', label: t('保持宽高比')},
                                            {value: 'stretch', label: t('拉伸填满')},
                                            {value: 'dynamic-resize', label: t('动态调整舞台')},
                                            {value: 'dynamic-fit-width', label: t('宽度适配，高度扩展')},
                                            {value: 'dynamic-fit-height', label: t('高度适配，宽度扩展')}
                                        ]}
                                        onChange={resizeMode => set({resizeMode})}
                                    />
                                </Row>
                                <div className="settings-group">{t('运行选项')}</div>
                                <Row label={t('加速模式')}><Toggle on={settings.turbo} onChange={turbo => set({turbo})} /></Row>
                                <Row label={t('角色插值')}><Toggle on={settings.interpolation} onChange={interpolation => set({interpolation})} /></Row>
                                <Row label={t('高质量画笔')}><Toggle on={settings.highQualityPen} onChange={highQualityPen => set({highQualityPen})} /></Row>
                                <Row label={t('无限克隆体')}>
                                    <Toggle on={settings.maxClones >= ALMOST_INFINITY} onChange={on => set({maxClones: on ? ALMOST_INFINITY : 300})} />
                                </Row>
                                <Row label={t('移除舞台边界限制')}><Toggle on={!settings.fencing} onChange={on => set({fencing: !on})} /></Row>
                                <Row label={t('移除其他限制')}><Toggle on={!settings.miscLimits} onChange={on => set({miscLimits: !on})} /></Row>
                                <Row label={t('作品停止后关闭')}><Toggle on={settings.closeWhenStopped} onChange={closeWhenStopped => set({closeWhenStopped})} /></Row>
                                <Row label={t('打开后自动运行')} hint={t('跳过「开始运行」按钮')}>
                                    <Toggle on={settings.autoplay} onChange={autoplay => set({autoplay})} />
                                </Row>
                                <Row label={t('显示暂停按钮')}><Toggle on={settings.showPauseButton} onChange={showPauseButton => set({showPauseButton})} /></Row>
                            </>
                        ) : null}

                        {page === 'loading' ? (
                            <>
                                <div className="settings-group">{t('开场动画')}</div>
                                <div className="export-intros">
                                    {([
                                        ['classic', t('Gandi 轨道动画')],
                                        ['unity', t('简洁标志动画（Unity 风格）')]
                                    ] as const).map(([value, label]) => (
                                        <button
                                            type="button" key={value}
                                            className={`settings-card export-intro${settings.loadingScreen.intro === value ? ' is-on' : ''}`}
                                            onClick={() => setLoading({intro: value})}
                                        >
                                            {introPreviews?.[value] ? <img src={introPreviews[value]} alt="" /> : (
                                                <span className={`export-intro-fallback is-${value}`} />
                                            )}
                                            <span className="settings-card-name">{label}</span>
                                        </button>
                                    ))}
                                </div>
                                <Row label={t('展示加载进度条')}>
                                    <Toggle on={settings.loadingScreen.showProgress} onChange={showProgress => setLoading({showProgress})} />
                                </Row>
                                <div className="settings-group">{t('加载封面与提示')}</div>
                                <Row label={t('加载封面')} hint={t('图片或 HTML 封面，按顺序每 2 秒切换；HTML 在沙箱里运行，不可交互')}>
                                    <div className="export-thumbs">
                                        {settings.loadingScreen.placeholders.map((item, index) => (
                                            <div className="export-thumb" key={`${index}`}>
                                                {typeof item === 'string' ? <img src={item} alt="" /> : <span>HTML</span>}
                                                <button
                                                    type="button" aria-label={t('移除')}
                                                    onClick={() => setLoading({placeholders: settings.loadingScreen.placeholders.filter((_, i) => i !== index)})}
                                                ><LuX size={11} /></button>
                                            </div>
                                        ))}
                                        <label className="export-thumb is-add" title={t('选择多张图片')}>
                                            <LuPlus size={18} />
                                            <input
                                                type="file" multiple accept="image/*,.html,.htm,text/html" hidden
                                                onChange={e => { void addCovers(Array.from(e.target.files ?? [])); e.target.value = ''; }}
                                            />
                                        </label>
                                    </div>
                                </Row>
                                <Row label={t('加载提示')} hint={t('每行一条')}>
                                    <textarea
                                        className="settings-input export-tips" rows={3} placeholder={t(PREVIEW_INTRO_TIPS)}
                                        value={settings.loadingScreen.tips.join('\n')}
                                        onChange={e => setLoading({tips: e.target.value.split('\n')})}
                                    />
                                </Row>
                                <Row label={t('提示展示方式')} hint={t('轮播和随机切换每 2 秒更新一条；随机后固定会在每次启动时抽取一条，并保持到加载结束。')}>
                                    <Select
                                        value={settings.loadingScreen.tipMode}
                                        options={[
                                            {value: 'cycle', label: t('轮播文案（顺序切换）')},
                                            {value: 'random', label: t('随机展示文案（随机切换）')},
                                            {value: 'random-fixed', label: t('展示随机文案（随机后固定）')}
                                        ]}
                                        onChange={tipMode => setLoading({tipMode})}
                                    />
                                </Row>
                            </>
                        ) : null}

                        {page === 'app' ? (
                            <>
                                <div className="settings-group">{t('应用设置')}</div>
                                <Row label={t('应用包名')}>
                                    <input
                                        className="settings-input export-wide" type="text" value={settings.app.packageName}
                                        onChange={e => setApp({packageName: normalizePackageName(e.target.value)})}
                                    />
                                </Row>
                                {hasDesktop ? (
                                    <>
                                        <Row label={t('初始窗口模式')}>
                                            <Select
                                                value={settings.app.windowMode}
                                                options={[
                                                    {value: 'window', label: t('窗口')},
                                                    {value: 'maximize', label: t('最大化')},
                                                    {value: 'fullscreen', label: t('全屏')}
                                                ]}
                                                onChange={windowMode => setApp({windowMode})}
                                            />
                                        </Row>
                                        <Row label={t('Esc 按键行为')}>
                                            <Select
                                                value={settings.app.escapeBehavior}
                                                options={[
                                                    {value: 'unfullscreen-only', label: t('仅退出全屏')},
                                                    {value: 'exit-only', label: t('仅退出应用')},
                                                    {value: 'unfullscreen-or-exit', label: t('全屏时退出全屏，否则退出应用')},
                                                    {value: 'nothing', label: t('不执行任何操作')}
                                                ]}
                                                onChange={escapeBehavior => setApp({escapeBehavior})}
                                            />
                                        </Row>
                                        <Row label={t('窗口控件')}>
                                            <Select
                                                value={settings.app.windowControls}
                                                options={[
                                                    {value: 'default', label: t('默认控件')},
                                                    {value: 'frameless', label: t('无边框')}
                                                ]}
                                                onChange={windowControls => setApp({windowControls})}
                                            />
                                        </Row>
                                    </>
                                ) : null}
                                {hasWebview2 ? (
                                    <Row label={t('存档与浏览器缓存目录')}>
                                        <Select
                                            value={settings.webview2.dataDirectoryMode}
                                            options={[
                                                {value: 'beside-exe', label: t('EXE 旁的数据文件夹')},
                                                {value: 'choose', label: t('首次启动时选择')}
                                            ]}
                                            onChange={dataDirectoryMode => set({webview2: {dataDirectoryMode}})}
                                        />
                                    </Row>
                                ) : null}
                                {hasAndroid ? (
                                    <>
                                        <Row label={t('Android 屏幕方向')}>
                                            <Select
                                                value={settings.android.orientation}
                                                options={[
                                                    {value: 'unspecified', label: t('自动旋转')},
                                                    {value: 'landscape', label: t('横屏')},
                                                    {value: 'portrait', label: t('竖屏')}
                                                ]}
                                                onChange={orientation => set({android: {...settings.android, orientation}})}
                                            />
                                        </Row>
                                        <Row label={t('Android 沉浸式全屏')}>
                                            <Toggle
                                                on={settings.android.fullscreen}
                                                onChange={fullscreen => set({android: {...settings.android, fullscreen}})}
                                            />
                                        </Row>
                                    </>
                                ) : null}
                            </>
                        ) : null}

                        {page === 'advanced' ? (
                            <>
                                <div className="settings-group">{t('音频与造型')}</div>
                                <Row label={t('音频预烘焙')} hint={t('提前转换长音乐，减少启动时的解码等待；关闭后保留原始音频')}>
                                    <Toggle on={settings.bakeAudio} onChange={bakeAudio => set({bakeAudio})} />
                                </Row>
                                <Row label={t('播放采样率')}>
                                    <Select
                                        value={String(settings.audioSampleRate)}
                                        options={[
                                            {value: '0', label: t('跟随设备')},
                                            {value: '44100', label: '44.1 kHz'},
                                            {value: '48000', label: t('48 kHz（推荐）')},
                                            {value: '96000', label: '96 kHz'},
                                            {value: '192000', label: '192 kHz'}
                                        ]}
                                        onChange={value => set({audioSampleRate: Number(value)})}
                                    />
                                </Row>
                                <Row label={t('造型预烘焙')} hint={t('将静态 SVG 转为 PNG，缩短首次显示的等待时间')}>
                                    <Toggle on={settings.bakeCostumes} onChange={bakeCostumes => set({bakeCostumes})} />
                                </Row>
                                <Line label={t('造型烘焙清晰度')} off={!settings.bakeCostumes}>
                                    <Select
                                        value={String(settings.costumeBakeScale)}
                                        options={[{value: '2', label: '2×'}, {value: '4', label: '4×'}]}
                                        onChange={value => set({costumeBakeScale: value === '4' ? 4 : 2})}
                                    />
                                </Line>
                                <Row label={t('开始前预热全部造型')}>
                                    <Toggle on={settings.preloadCostumes} onChange={preloadCostumes => set({preloadCostumes})} />
                                </Row>
                                <div className="settings-group">{t('运行时')}</div>
                                {!isHidden('includeCCWAPI') ? (
                                    <Line label={t('包含 ccwAPI 支持')} hint={t('加载播放器内置的 ccwAPI 兼容层；关闭后 ccwAPI 为空对象')} off={off('includeCCWAPI')}>
                                        <Toggle on={settings.includeCCWAPI} onChange={includeCCWAPI => set({includeCCWAPI})} />
                                    </Line>
                                ) : null}
                                <Line label={t('启用编译器')} hint={t('将积木编译为 JavaScript 运行；关闭后使用解释器，速度较慢但行为最保守')} off={off('compiler.enabled')}>
                                    <Toggle
                                        on={settings.compiler.enabled}
                                        onChange={enabled => set({compiler: {...settings.compiler, enabled, precompile: enabled ? settings.compiler.precompile : false}})}
                                    />
                                </Line>
                                <Line label={t('无刷新运行计时器')} hint={t('循环内不进行耗时检查，单帧耗时过长时也不会被中断')} off={off('compiler.warpTimer')} locked={!settings.compiler.enabled}>
                                    <Toggle on={settings.compiler.warpTimer} onChange={warpTimer => set({compiler: {...settings.compiler, warpTimer}})} />
                                </Line>
                                <Line label={t('内置打包运行时')} hint={t('按打包后的运行方式装载作品（资源预解码、精简编辑器功能）')} off={off('packagedRuntime')} locked={settings.preserveOriginalVM}>
                                    <Toggle on={settings.packagedRuntime} onChange={packagedRuntime => set({packagedRuntime})} />
                                </Line>
                                <Line label={t('保留原始 VM')} hint={t('不优化作品数据，保留编辑器里的原始结构；会同时关闭内置打包运行时')} off={off('preserveOriginalVM')}>
                                    <Toggle
                                        on={settings.preserveOriginalVM}
                                        onChange={preserveOriginalVM => set({preserveOriginalVM, packagedRuntime: preserveOriginalVM ? false : settings.packagedRuntime})}
                                    />
                                </Line>
                                {!off('compiler.precompile') && !isHidden('compiler.precompile') ? (
                                    <Line
                                        label={t('预编译发布（实验性，不包含原始积木）')}
                                        hint={t('打包时先把积木编译好，发布包里只放编译结果、不带原始积木；需要启用编译器')}
                                        locked={!settings.compiler.enabled}
                                    >
                                        <Toggle
                                            on={settings.compiler.precompile}
                                            onChange={precompile => set({compiler: {...settings.compiler, precompile, enabled: precompile ? true : settings.compiler.enabled}})}
                                        />
                                    </Line>
                                ) : null}
                                <Line label={t('兼容 Player 舞台 DOM')} hint={t('舞台外层使用与社区播放器一致的元素结构，供依赖该结构的扩展使用')} off={off('playerStageCompatibility')}>
                                    <Toggle on={settings.playerStageCompatibility} onChange={playerStageCompatibility => set({playerStageCompatibility})} />
                                </Line>
                                <Line label={t('最大纹理尺寸')} hint={t('造型预解码的最大边长（像素）')} off={off('maxTextureDimension')}>
                                    {number(settings.maxTextureDimension, maxTextureDimension => set({maxTextureDimension}), 1, 16384)}
                                </Line>
                                {([
                                    ['compiler.precompile', t('预编译发布（实验性，不包含原始积木）')],
                                    ['protectSource', t('保护源码')]
                                ] as const).filter(([key]) => off(key) && !isHidden(key)).length > 0 ? (
                                    <div className="settings-group">{t('Gandi 3 暂不支持的选项')}</div>
                                ) : null}
                                {([
                                    ['compiler.precompile', t('预编译发布（实验性，不包含原始积木）')],
                                    ['protectSource', t('保护源码')]
                                ] as const).filter(([key]) => off(key) && !isHidden(key)).map(([key, label]) => (
                                    <Line key={key} label={label} off>
                                        <Toggle on={false} onChange={() => undefined} />
                                    </Line>
                                ))}
                            </>
                        ) : null}
                    </div>
                    </>
                    )}
                </div>
                <div className="export-foot">
                    <span className="export-status" role="status">
                        {!build && error ? <span className="is-error" role="alert">{error}</span> : (!build ? status : '')}
                    </span>
                    <input
                        ref={fileInput} type="file" accept=".json,application/json" hidden
                        onChange={e => { const file = e.target.files?.[0]; if (file) void importJson(file); e.target.value = ''; }}
                    />
                    {build ? (
                        <>
                            {buildFailed ? (
                                <button
                                    type="button"
                                    className="settings-button is-quiet"
                                    onClick={() => { setBuild(null); setBuildFailed(''); setError(''); }}
                                >{t('返回修改设置')}</button>
                            ) : null}
                            <button type="button" className="settings-button is-quiet" onClick={close}>
                                {busy ? t('取消打包') : t('关闭')}
                            </button>
                        </>
                    ) : (
                        <>
                            <button type="button" className="settings-button is-quiet" disabled={busy} onClick={() => fileInput.current?.click()}>{t('导入设置')}</button>
                            <button type="button" className="settings-button is-quiet" disabled={busy} onClick={() => void exportJson()}>{t('导出设置')}</button>
                            <button type="button" className="settings-button is-quiet" onClick={close}>{t('取消')}</button>
                            <button type="button" className="export-go" disabled={busy} onClick={() => void start()}>
                                {busy ? t('正在打包…') : t('开始打包')}
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

/** 把图标文件变成可预览的地址，换掉时释放。 */
const useIcon = (icon: Blob | null): string | null => {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!icon) {
            setUrl(null);
            return undefined;
        }
        const next = URL.createObjectURL(icon);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [icon]);
    return url;
};

export default ExportDialog;
