/**
 * 桌面端独立打包器桥接（直接对接 @gandi-packager/core，不依赖任何 CCW 外壳）。
 *
 *  - Web 目标（html / zip / zip-one-asset）：在桌面 WebView 内直接打包，零外部依赖；
 *  - Electron 跨平台目标：由 Tauri Rust 后端带缓存与 SHA-256 校验下载官方 Electron 运行时后组装；
 *  - Gandi 3 运行时：由本仓库构建并随桌面端静态资源离线分发（/packager-runtime/）。
 */
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {save as saveDialog} from '@tauri-apps/plugin-dialog';
import type {HostBuildEvent, HostExport, HostExportFormat} from '@/client/mode';
import type {ExportSettings} from '@/client/exportSettings';
import {t, tm} from '@/i18n';

const FORMATS: HostExportFormat[] = [
    {value: 'html', label: tm('独立 HTML 单文件'), hint: tm('所有资源内嵌为单个 .html，浏览器直接打开即可运行')},
    {value: 'zip', label: tm('网页压缩包 (ZIP)'), hint: tm('适合上传到静态网站或本地服务器运行')},
    {value: 'zip-one-asset', label: tm('单资源包网页 (ZIP)'), hint: tm('站点结构更紧凑，适合离线分发与嵌入')},
    {value: 'electron-win64', label: tm('Windows 64 位应用 (Electron)'), hint: tm('适用于 64 位 Windows（x64）的独立桌面包'), pages: ['desktop']},
    {value: 'electron-win32', label: tm('Windows 32 位应用 (Electron)'), hint: tm('适用于 32 位 Windows（ia32）的独立桌面包'), pages: ['desktop']},
    {value: 'electron-win-arm', label: tm('Windows ARM64 应用 (Electron)'), hint: tm('适用于 Windows ARM64 的独立桌面包'), pages: ['desktop']},
    {value: 'electron-mac', label: tm('macOS 通用应用 (Electron)'), hint: tm('同时支持 Apple Silicon 与 Intel Mac'), pages: ['desktop']},
    {value: 'electron-mac-arm64', label: tm('macOS Apple Silicon (Electron)'), hint: tm('适用于 M 系列芯片 Mac'), pages: ['desktop']},
    {value: 'electron-mac-x64', label: tm('macOS Intel (Electron)'), hint: tm('适用于 Intel 芯片 Mac'), pages: ['desktop']},
    {value: 'electron-linux64', label: tm('Linux 64 位应用 (Electron)'), hint: tm('适用于 x64 Linux 桌面系统'), pages: ['desktop']},
    {value: 'electron-linux-arm64', label: tm('Linux ARM64 应用 (Electron)'), hint: tm('适用于 ARM64 Linux 设备'), pages: ['desktop']},
    {value: 'electron-linux-arm32', label: tm('Linux ARM32 应用 (Electron)'), hint: tm('适用于 32 位 ARM Linux 设备'), pages: ['desktop']}
];

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const safeBaseName = (title: string): string => {
    const clean = String(title || '')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/[. ]+$/g, '')
        .trim()
        .slice(0, 120);
    if (clean && !WINDOWS_RESERVED.test(clean)) return clean;
    return 'gandi-project';
};

const isPngOrIco = (bytes: Uint8Array): boolean => {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        bytes.length >= 8 &&
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    ) {
        return true;
    }
    // ICO: 00 00 01 00
    if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
        return true;
    }
    return false;
};

/** 把用户选择的任意图片 Blob 规整成 PNG/ICO 字节（@gandi-packager/core 只接受 PNG 或 ICO）。 */
const iconBlobToBytes = async (blob: Blob): Promise<Uint8Array> => {
    const raw = new Uint8Array(await blob.arrayBuffer());
    if (isPngOrIco(raw)) return raw;
    const url = URL.createObjectURL(blob);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error(t('无法解码应用图标，请选择 PNG 或 ICO 图片')));
            el.src = url;
        });
        const size = Math.min(512, Math.max(img.naturalWidth || 256, img.naturalHeight || 256));
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error(t('无法转换应用图标'));
        ctx.drawImage(img, 0, 0, size, size);
        const pngBlob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(b => (b ? resolve(b) : reject(new Error(t('无法编码 PNG 图标')))), 'image/png');
        });
        return new Uint8Array(await pngBlob.arrayBuffer());
    } finally {
        URL.revokeObjectURL(url);
    }
};

const checkAbort = (signal: AbortSignal): void => {
    if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
    }
};

const formatMB = (bytes: number): string => `${(bytes / 1048576).toFixed(1)} MB`;

export const createDesktopPackager = (getProjectKey: () => string): HostExport => ({
    formats: FORMATS,
    // 预编译发布：@gandi-packager 1.0.1 起由本地构建的运行时自带的 compiler-tool.js 完成（见 scripts/build-packager-runtime.mjs）。
    unsupported: ['protectSource'],
    hidden: ['includeCCWAPI'],

    settings: {
        async load() {
            const text = await invoke<string | null>('packager_load_settings', {projectKey: getProjectKey()});
            if (!text) return null;
            return JSON.parse(text) as unknown;
        },
        async save(value) {
            await invoke('packager_save_settings', {
                projectKey: getProjectKey(),
                data: JSON.stringify(value)
            });
        }
    },

    async run({title, sb3, settings: rawSettings, onProgress, onEvent, signal}) {
        const settings = rawSettings as ExportSettings;
        const target = settings.target || 'html';
        const isElectron = target.startsWith('electron-');
        const precompile = settings.compiler.enabled && settings.compiler.precompile;
        const emit = (event: HostBuildEvent): void => {
            onEvent?.(event);
            if (event.label) {
                const ratio = event.total && event.total > 0 && typeof event.completed === 'number'
                    ? event.completed / event.total
                    : undefined;
                onProgress(event.label, ratio);
            }
        };

        emit({
            plan: [
                {step: 'snapshot', label: t('准备作品'), weight: 1},
                {step: 'inspect', label: t('解析作品结构'), weight: 1},
                {step: 'runtime', label: t('加载 Gandi 3 运行时'), weight: 2},
                ...(settings.bakeAudio ? [{step: 'audio', label: t('预烘焙音频'), weight: 3}] : []),
                ...(settings.bakeCostumes ? [{step: 'costumes', label: t('预烘焙造型'), weight: 3}] : []),
                ...(precompile ? [{step: 'precompile', label: t('预编译积木'), weight: 4}] : []),
                ...(isElectron ? [{step: 'desktop-download', label: t('准备 Electron 运行时'), weight: 5}] : []),
                {step: 'export', label: t('生成最终产物'), weight: 4},
                {step: 'save', label: t('保存到本地'), weight: 1}
            ]
        });

        checkAbort(signal);
        emit({step: 'inspect', label: t('解析作品结构'), completed: 0, total: 1, log: t('正在加载 Gandi Packager 打包引擎…')});

        const {
            createPackager,
            runtimeFromURL,
            electronDistributions,
            createElectronTarget
        } = await import('@gandi-packager/core');

        checkAbort(signal);

        const unlistenDownload = await listen<{
            id: string;
            received: number;
            total: number | null;
            cached: boolean;
        }>('gandi://packager-download-progress', event => {
            const p = event.payload;
            if (!p) return;
            const total = p.total ?? 0;
            emit({
                step: 'desktop-download',
                label: p.cached ? t('使用本地缓存的 Electron 运行时') : t('下载 Electron 运行时'),
                completed: p.received,
                total,
                ...(p.cached ? {done: true, log: `${p.id}（已缓存，${formatMB(p.received)}）`} : {})
            });
        });

        try {
            const targets = [];
            if (isElectron) {
                const distribution = electronDistributions.find(d => d.id === target);
                if (!distribution) {
                    throw new Error(`不支持的打包目标：${target}`);
                }
                targets.push(createElectronTarget({
                    distribution,
                    settings: {
                        packageName: settings.app.packageName,
                        version: settings.app.version,
                        windowMode: settings.app.windowMode,
                        windowControls: settings.app.windowControls,
                        escapeBehavior: settings.app.escapeBehavior
                    },
                    fetchBinary: async (dist, ctx) => {
                        checkAbort(ctx.signal ?? signal);
                        const filename = `electron-v${dist.version}-${dist.platform}-${dist.architecture}.zip`;
                        emit({
                            step: 'desktop-download',
                            label: t('准备 Electron 运行时'),
                            completed: 0,
                            total: 1,
                            log: `${t('检查组件：')}${filename}`
                        });
                        const rawBytes = await invoke<number[]>('packager_ensure_component', {
                            id: dist.id,
                            url: dist.url,
                            filename,
                            sha256: dist.sha256
                        });
                        checkAbort(ctx.signal ?? signal);
                        emit({
                            step: 'desktop-download',
                            completed: rawBytes.length,
                            total: rawBytes.length,
                            done: true,
                            log: `${filename} ${t('校验通过')}（${formatMB(rawBytes.length)}）`
                        });
                        return new Uint8Array(rawBytes);
                    }
                }));
            }

            const runtimeBase = new URL('/packager-runtime/', window.location.origin).href;
            const packager = createPackager({
                runtimes: [runtimeFromURL(runtimeBase, 'gandi3')],
                targets
            });

            const forwardProgress = (event: {
                phase: string;
                completed: number;
                total: number;
                message?: string;
                done?: boolean;
                conversion?: {kind: 'audio' | 'costumes'};
            }): void => {
                if (event.conversion?.kind === 'audio') {
                    emit({
                        step: 'audio',
                        label: t('预烘焙音频'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done
                    });
                    return;
                }
                if (event.conversion?.kind === 'costumes') {
                    emit({
                        step: 'costumes',
                        label: t('预烘焙造型'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done
                    });
                    return;
                }
                switch (event.phase) {
                case 'read':
                case 'analyze':
                    emit({
                        step: 'inspect',
                        label: t('解析作品结构'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done
                    });
                    break;
                case 'runtime':
                    emit({
                        step: 'runtime',
                        label: t('加载 Gandi 3 运行时'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done
                    });
                    break;
                case 'precompile':
                    emit({
                        step: 'precompile',
                        label: t('预编译积木'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done,
                        ...(event.message ? {log: event.message} : {})
                    });
                    break;
                case 'desktop-download':
                    emit({
                        step: 'desktop-download',
                        label: t('准备 Electron 运行时'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done
                    });
                    break;
                case 'export':
                    emit({
                        step: 'export',
                        label: t('生成最终产物'),
                        completed: event.completed,
                        total: event.total,
                        done: event.done
                    });
                    break;
                default:
                    break;
                }
            };

            const inspected = await packager.inspect(new Uint8Array(sb3), {signal, onProgress: forwardProgress});
            emit({
                step: 'inspect',
                completed: 1,
                total: 1,
                done: true,
                log: `${t('作品解析完成')}（${inspected.analysis.targets} 个角色，${inspected.analysis.scenes} 个场景，${inspected.analysis.extensions.length} 个扩展）`
            });

            let iconBytes: Uint8Array | undefined;
            if (settings.app.icon instanceof Blob) {
                iconBytes = await iconBlobToBytes(settings.app.icon);
            }

            checkAbort(signal);
            emit({step: 'runtime', label: t('加载 Gandi 3 运行时'), completed: 0, total: 1, log: t('正在准备运行时与资源…')});

            const prepared = await packager.prepare(inspected, {
                runtime: 'gandi3',
                ...(precompile ? {precompile: true} : {}),
                ...(iconBytes ? {icon: iconBytes} : {}),
                loadingScreen: {
                    intro: settings.loadingScreen.intro,
                    showProgress: settings.loadingScreen.showProgress,
                    tips: settings.loadingScreen.tips,
                    tipMode: settings.loadingScreen.tipMode,
                    placeholders: settings.loadingScreen.placeholders
                },
                audio: {
                    enabled: settings.bakeAudio,
                    sampleRate: settings.audioSampleRate as 0 | 44100 | 48000 | 96000 | 192000
                },
                costumes: {
                    bake: settings.bakeCostumes,
                    scale: settings.costumeBakeScale,
                    preload: settings.preloadCostumes
                },
                player: {
                    title: settings.app.windowTitle.trim() || title,
                    width: settings.stageWidth,
                    height: settings.stageHeight,
                    framerate: settings.framerate,
                    turbo: settings.turbo,
                    interpolation: settings.interpolation,
                    highQualityPen: settings.highQualityPen,
                    packagedRuntime: settings.packagedRuntime,
                    playerStageCompatibility: settings.playerStageCompatibility,
                    fencing: settings.fencing,
                    maxTextureDimension: settings.maxTextureDimension,
                    compiler: settings.compiler.enabled,
                    warpTimer: settings.compiler.warpTimer,
                    maxClones: settings.maxClones,
                    autoplay: settings.autoplay,
                    showPauseButton: settings.showPauseButton,
                    closeWhenStopped: settings.closeWhenStopped,
                    resizeMode: settings.resizeMode
                },
                signal,
                onProgress: forwardProgress
            });

            checkAbort(signal);
            if (prepared.compiledProgram) {
                emit({
                    step: 'precompile',
                    completed: 1,
                    total: 1,
                    done: true,
                    log: `${t('预编译完成，发布包不含原始积木')}（${prepared.compiledProgram.digest.slice(0, 12)}…）`
                });
            }
            emit({step: 'export', label: t('生成最终产物'), completed: 0, total: 1, log: `${t('开始构建目标：')}${target}`});

            const artifact = await packager.export(prepared, target, {signal, onProgress: forwardProgress});
            for (const warning of artifact.warnings || []) {
                emit({log: warning, level: 'warn'});
            }
            emit({
                step: 'export',
                completed: 1,
                total: 1,
                done: true,
                log: `${t('打包产物已生成：')}${artifact.filename}（${formatMB(artifact.data.byteLength)}）`
            });

            checkAbort(signal);
            const ext = target === 'html' ? 'html' : 'zip';
            const defaultFilename = `${safeBaseName(settings.app.windowTitle || title)}.${ext}`;
            emit({step: 'save', label: t('保存到本地'), completed: 0, total: 1, log: t('请选择保存位置…')});

            const chosen = await saveDialog({
                defaultPath: defaultFilename,
                filters: [
                    ext === 'html'
                        ? {name: 'HTML Application', extensions: ['html']}
                        : {name: 'ZIP Archive', extensions: ['zip']}
                ]
            });
            if (!chosen) {
                return {canceled: true};
            }

            await invoke('write_file_atomic', {
                path: chosen,
                bytes: Array.from(artifact.data)
            });
            emit({
                step: 'save',
                completed: 1,
                total: 1,
                done: true,
                log: `${t('已保存到：')}${chosen}`
            });
            return {canceled: false};
        } finally {
            unlistenDownload();
        }
    }
});
