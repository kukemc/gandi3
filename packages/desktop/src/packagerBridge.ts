/**
 * 桌面端独立打包器桥接（直接对接 @gandi-packager/core，不依赖任何 CCW 外壳）。
 *
 *  - Web 目标（html / zip / zip-one-asset）：在桌面 WebView 内直接打包，零外部依赖；
 *  - Electron 跨平台目标：由 Tauri Rust 后端带缓存与 SHA-256 校验下载官方 Electron 运行时后组装；
 *  - Gandi 3 运行时：由本仓库构建并随桌面端静态资源离线分发（/packager-runtime/）。
 */
import {writeFileAtomic} from './writeFileAtomic';
import {saveNativeOutput} from './saveNativeOutput';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {open, save as saveDialog} from '@tauri-apps/plugin-dialog';
import {readFile} from '@tauri-apps/plugin-fs';
import type {HostBuildEvent, HostExport, HostExportFormat} from '@/client/mode';
import type {NativeBuildRequest} from '@gandi-packager/core';
import type {ExportSettings} from '@/client/exportSettings';
import {extensionServiceURLs} from '@/config/site';
import {createOfficialExtensionServicePlugin} from './packagerRuntime/officialExtensionServicePlugin';
import {packagedLoudnessHostScript} from './packagerRuntime/loudness';
import {installOfficialExtensionServiceResponder} from './packagerRuntime/officialExtensionServiceServer';
import {t, tm} from '@/i18n';

const FORMATS: HostExportFormat[] = [
    {value: 'html', label: tm('独立 HTML 单文件'), hint: tm('所有资源内嵌为单个 .html，浏览器直接打开即可运行')},
    {value: 'zip', label: tm('网页压缩包 (ZIP)'), hint: tm('适合上传到静态网站或本地服务器运行')},
    {value: 'zip-one-asset', label: tm('单资源包网页 (ZIP)'), hint: tm('站点结构更紧凑，适合离线分发与嵌入')},
    {value: 'webview2-win64', label: tm('Windows 应用 (WebView2)'), hint: tm('单个 .exe，用系统自带的 WebView2 运行，比 Electron 小得多'), pages: ['desktop']},
    {value: 'wkwebview-mac', label: tm('macOS 应用 (WKWebView)'), hint: tm('导出时选择可信的 Gandi Packager 通用壳 ZIP，适用于 macOS 13 及以上'), pages: ['desktop']},
    {value: 'ios-ipa', label: tm('iOS 应用 (未签名 IPA)'), hint: tm('适用于 iOS 15 及以上，安装前需自行签名'), pages: ['ios']},
    {value: 'android-apk', label: tm('安卓应用 (APK)'), hint: tm('每次使用新签名，更新前需卸载旧版，可能丢失本地存档'), pages: ['android']},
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

/*
 * WebView2 / 安卓要调本机的 csc.exe、Gradle，由 Rust 后端完成（src-tauri/src/native_build.rs，不需要 Node）。
 * 打包器在网页侧准备好站点，通过 createWebView2Target / createAndroidTarget 的 build 回调交给后端。
 * 工具链在不在由后端检测；不在就把格式卡片置灰并写明缺什么。
 */
const NATIVE_TARGETS = new Set(['webview2-win64', 'android-apk']);
const TOOLCHAIN_MESSAGES: Record<string, string> = {
    jdk: tm('请安装 JDK 17 或以上，并设置 JAVA_HOME'),
    sdk: tm('请安装 Android SDK，并设置 ANDROID_HOME'),
    android35: tm('请安装 Android SDK 35 平台'),
    apksigner: tm('缺少 apksigner，请安装 Android Build Tools 35.0.1'),
    gradle: tm('请安装 Gradle 8.8，并将 GANDI_GRADLE 指向可执行文件'),
    windows: tm('WebView2 程序只能在 Windows 上打包'),
    csc: tm('缺少 .NET Framework 4 的 C# 编译器（csc.exe）')
};
let nativeUnavailable: Record<string, string> = {};
const refreshNativeAvailability = async (): Promise<void> => {
    try {
        const list = await invoke<Array<{target: string; available: boolean; reason?: string | null}>>('packager_native_availability');
        nativeUnavailable = Object.fromEntries(list.filter(i => !i.available).map(i =>
            [i.target, TOOLCHAIN_MESSAGES[i.reason ?? ''] ?? tm('这台电脑不能打包这个格式')]));
    } catch {
        nativeUnavailable = {};
    }
};
void refreshNativeAvailability();

const toBase64 = (bytes: Uint8Array): string => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
    }
    return btoa(binary);
};

const SAVE_FILTERS: Record<string, {name: string; extensions: string[]}> = {
    html: {name: 'HTML Application', extensions: ['html']},
    zip: {name: 'ZIP Archive', extensions: ['zip']},
    exe: {name: 'Windows Application', extensions: ['exe']},
    ipa: {name: 'Unsigned iOS Application', extensions: ['ipa']},
    apk: {name: 'Android Package', extensions: ['apk']}
};

interface NativeOutput {filename: string; outputToken: string; bytes: number; warnings: string[]}

export const createDesktopPackager = (getProjectKey: () => string): HostExport => ({
    // 每次打开导出对话框都读一次：工具链状态在启动时和每次原生打包后检测。
    get formats() {
        return FORMATS.map(f => (nativeUnavailable[f.value] ? {...f, unavailable: t(nativeUnavailable[f.value])} : f));
    },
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
        const isNative = NATIVE_TARGETS.has(target);
        if (isNative && nativeUnavailable[target]) {
            throw new Error(t(nativeUnavailable[target]));
        }
        const nativeLabel = target === 'android-apk' ? t('编译安卓应用') : t('编译 WebView2 程序');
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
                ...(isNative ? [{step: 'native', label: nativeLabel, weight: target === 'android-apk' ? 12 : 4}] : []),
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
            createElectronTarget,
            createWKWebViewTarget,
            wkwebviewShellFromZIP,
            createWebView2Target,
            createAndroidTarget,
            defaultAndroidPackageName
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

        const precompileExtensionServices = precompile ? extensionServiceURLs() : [];
        const unlistenExtensionServiceProxy = precompileExtensionServices.length > 0
            ? installOfficialExtensionServiceResponder(precompileExtensionServices)
            : () => {};

        const buildId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        let unlistenNative: (() => void) | undefined;
        const cancelNative = (): void => {
            void invoke('packager_native_cancel', {buildId});
        };
        const native: {output: NativeOutput | null} = {output: null};

        try {
            const targets = [];
            const desktop = {
                packageName: settings.app.packageName,
                version: settings.app.version,
                windowMode: settings.app.windowMode,
                windowControls: settings.app.windowControls,
                escapeBehavior: settings.app.escapeBehavior
            };
            // The ASCII download name collapses unrelated non-Latin titles. Use the
            // same stable, unmodified key as the per-project settings instead.
            const projectKey = getProjectKey();
            const mobileId = () => defaultAndroidPackageName(projectKey === 'untitled' ? title : projectKey);
            if (target === 'ios-ipa') {
                const {createIOSTarget} = await import('./ios/target');
                targets.push(createIOSTarget(desktop, {...settings.ios,
                    bundleIdentifier: settings.ios.bundleIdentifier || await mobileId()}));
            }
            if (target === 'wkwebview-mac') {
                const path = await open({title: t('选择可信的 WKWebView 通用壳 ZIP'), filters: [SAVE_FILTERS.zip]});
                if (!path) return {canceled: true};
                const shell = await wkwebviewShellFromZIP(await readFile(path), {signal});
                targets.push(createWKWebViewTarget({settings: desktop, loadShell: async () => shell}));
            }
            if (isElectron) {
                const distribution = electronDistributions.find(d => d.id === target);
                if (!distribution) {
                    throw new Error(`不支持的打包目标：${target}`);
                }
                targets.push(createElectronTarget({
                    distribution,
                    settings: desktop,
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
                        const rawBytes = await invoke<ArrayBuffer>('packager_ensure_component', {
                            id: dist.id,
                            url: dist.url,
                            filename,
                            sha256: dist.sha256
                        });
                        checkAbort(ctx.signal ?? signal);
                        emit({
                            step: 'desktop-download',
                            completed: rawBytes.byteLength,
                            total: rawBytes.byteLength,
                            done: true,
                            log: `${filename} ${t('校验通过')}（${formatMB(rawBytes.byteLength)}）`
                        });
                        return new Uint8Array(rawBytes);
                    }
                }));
            }

            if (isNative) {
                unlistenNative = await listen<{buildId: string; line: string}>('gandi://packager-native-log', event => {
                    if (event.payload?.buildId === buildId) emit({log: event.payload.line});
                });
                signal.addEventListener('abort', cancelNative);
                const nativeOptions = {
                    desktop,
                    android: target === 'android-apk' ? {...settings.android,
                        packageName: settings.android.packageName || await mobileId()} : undefined,
                    // 后端把产物留在临时目录，这里只回一个占位字节给打包器做格式检查；保存时再把真文件移过去。
                    build: async (request: NativeBuildRequest) => {
                        checkAbort(signal);
                        emit({
                            step: 'native',
                            label: nativeLabel,
                            completed: 0,
                            total: 1,
                            log: `${t('站点已准备：')}${formatMB(request.site.byteLength)}`
                        });
                        const output = await invoke<NativeOutput>('packager_native_build', {
                            buildId,
                            request: {
                                ...request,
                                site: toBase64(request.site),
                                ...(request.icon ? {icon: {data: toBase64(request.icon.data), mediaType: request.icon.mediaType}} : {})
                            }
                        });
                        native.output = output;
                        emit({step: 'native', completed: 1, total: 1, done: true, log: `${output.filename}（${formatMB(output.bytes)}）`});
                        return {filename: output.filename, data: new Uint8Array([0]), warnings: output.warnings};
                    }
                };
                targets.push(target === 'android-apk' ? createAndroidTarget(nativeOptions) : createWebView2Target(nativeOptions));
            }

            const runtimeBase = new URL('/packager-runtime/', window.location.origin).href;
            // 预编译沙箱不允许连外网：配置了官方扩展服务时，把服务脚本收集为包内资源，
            // 让 compiler-tool 在隔离环境里也能解析/加载 moreDataTypes 这类官方扩展；
            // 拆包服务按需加载的同源脚本块由上面装的宿主代取（见 officialExtensionServiceServer）。
            // 普通导出不用插件，运行时直接用构建时编进去的服务地址联网加载。
            const packager = createPackager({
                runtimes: [runtimeFromURL(runtimeBase, 'gandi3')],
                targets,
                ...(precompileExtensionServices.length > 0
                    ? {plugins: [createOfficialExtensionServicePlugin({urls: precompileExtensionServices})]}
                    : {})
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
                inject: {scripts: [packagedLoudnessHostScript]},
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
                log: `${t('打包产物已生成：')}${artifact.filename}（${formatMB(native.output?.bytes ?? artifact.data.byteLength)}）`
            });

            checkAbort(signal);
            const output = native.output;
            const ext = target === 'html' ? 'html' : target === 'ios-ipa' ? 'ipa' : target === 'webview2-win64' ? 'exe' : target === 'android-apk' ? 'apk' : 'zip';
            const defaultFilename = output?.filename ?? (ext === 'ipa' ? artifact.filename : `${safeBaseName(settings.app.windowTitle || title)}.${ext}`);
            emit({step: 'save', label: t('保存到本地'), completed: 0, total: 1, log: t('请选择保存位置…')});

            const options = {defaultPath: defaultFilename, filters: [SAVE_FILTERS[ext]]};
            let chosen: string | null;
            if (output) {
                chosen = await saveNativeOutput(output.outputToken, options, signal);
                native.output = null;
            } else {
                chosen = await saveDialog(options);
                checkAbort(signal);
                if (chosen) await writeFileAtomic(chosen, artifact.data);
            }
            if (!chosen) {
                return {canceled: true};
            }
            emit({
                step: 'save',
                completed: 1,
                total: 1,
                done: true,
                log: `${t('已保存到：')}${chosen}`
            });
            return {canceled: false};
        } catch (cause) {
            if (typeof cause === 'string' && Object.prototype.hasOwnProperty.call(TOOLCHAIN_MESSAGES, cause)) {
                throw new Error(t(TOOLCHAIN_MESSAGES[cause]));
            }
            throw cause;
        } finally {
            unlistenExtensionServiceProxy();
            unlistenDownload();
            unlistenNative?.();
            signal.removeEventListener('abort', cancelNative);
            if (native.output && signal.aborted) {
                await invoke('packager_native_take', {token: native.output.outputToken, dest: null}).catch(() => undefined);
            }
            if (isNative) void refreshNativeAvailability();
        }
    }
});
