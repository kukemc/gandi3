/*
 * 导出（打包）设置：键、默认值、取值范围和 Gandi 2 打包器弹窗里的那一份一致，
 * 这样「导出设置」存出来的 JSON 能直接导进 Gandi 2，Gandi 2 导出的也能导进来。
 *
 * 编辑器只管设置本身（模型、规整、导入导出、哪些选项 Gandi 3 用不了）；
 * 怎么打包、打成什么格式、存到哪里，都是宿主的事（见 GandiClientBridge.exportProject）。
 */

export const ALMOST_INFINITY = 9999999999;
export const BLOB_IDENTIFIER = '__isBlob';

export type ResizeMode = 'preserve-ratio' | 'stretch' | 'dynamic-resize' | 'dynamic-fit-width' | 'dynamic-fit-height';
export type TipMode = 'cycle' | 'random' | 'random-fixed';
export type LoadingPlaceholder = string | {type: 'html'; content: string; name?: string};

export interface ExportSettings {
    target: string;
    framerate: number;
    stageWidth: number;
    stageHeight: number;
    resizeMode: ResizeMode;
    turbo: boolean;
    interpolation: boolean;
    highQualityPen: boolean;
    maxClones: number;
    fencing: boolean;
    miscLimits: boolean;
    closeWhenStopped: boolean;
    autoplay: boolean;
    showPauseButton: boolean;
    includeCCWAPI: boolean;
    loadingScreen: {
        intro: 'classic' | 'unity';
        showProgress: boolean;
        tips: string[];
        tipMode: TipMode;
        placeholders: LoadingPlaceholder[];
    };
    app: {
        windowTitle: string;
        packageName: string;
        version: string;
        icon: Blob | null;
        windowMode: 'window' | 'maximize' | 'fullscreen';
        escapeBehavior: 'unfullscreen-only' | 'exit-only' | 'unfullscreen-or-exit' | 'nothing';
        windowControls: 'default' | 'frameless';
    };
    android: {orientation: 'unspecified' | 'landscape' | 'portrait'; fullscreen: boolean};
    webview2: {dataDirectoryMode: 'beside-exe' | 'choose'};
    compiler: {enabled: boolean; warpTimer: boolean; precompile: boolean};
    packagedRuntime: boolean;
    preserveOriginalVM: boolean;
    playerStageCompatibility: boolean;
    bakeAudio: boolean;
    audioSampleRate: number;
    bakeCostumes: boolean;
    costumeBakeScale: 2 | 4;
    preloadCostumes: boolean;
    protectSource: boolean;
    protectionLevel: 1 | 2 | 3;
    maxTextureDimension: number;
}

/**
 * 编辑器自己不认哪个选项做不到：Gandi 3 的宿主（独立播放器）决定。宿主在 HostExport.unsupported 里声明做不到的
 * 点路径（对应 ExportSettings），界面把它们置灰并提示「仅支持 Gandi 2」，其余选项都可以调。
 * 预编译发布（compiler.precompile）以前写死在这里一律置灰；@gandi-packager 1.0.1 起运行时带了预编译工具，
 * 改由宿主声明：做不到的宿主把它放进 unsupported 即可。
 */
export const GANDI2_ONLY_KEYS = [] as const;

export const isGandi2Only = (key: string): boolean => (GANDI2_ONLY_KEYS as readonly string[]).includes(key);

/** Gandi 2 的 normalizePackageName：去扩展名，非字母数字下划线连字符换成 -，小写。 */
export const normalizePackageName = (title: string): string => {
    const normalized = String(title || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w\- ]+/g, '-')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase();
    return normalized || 'gandi-project';
};

export interface DefaultExportSettingsInit {
    title?: string;
    stageWidth?: number;
    stageHeight?: number;
    framerate?: number;
    turbo?: boolean;
    interpolation?: boolean;
    highQualityPen?: boolean;
    maxClones?: number;
    fencing?: boolean;
    compiled?: boolean;
    warpTimer?: boolean;
}

export const defaultExportSettings = (init: DefaultExportSettingsInit = {}): ExportSettings => {
    const stageWidth = Number(init.stageWidth) || 640;
    const stageHeight = Number(init.stageHeight) || 360;
    const title = init.title || 'Gandi Project';
    const framerate = typeof init.framerate === 'number' && Number.isFinite(init.framerate) ? init.framerate : 30;
    const maxClones = typeof init.maxClones === 'number' && Number.isFinite(init.maxClones)
        ? (init.maxClones === Infinity ? ALMOST_INFINITY : init.maxClones)
        : 300;
    return {
        target: 'zip',
        framerate,
        stageWidth,
        stageHeight,
        resizeMode: 'preserve-ratio',
        turbo: Boolean(init.turbo),
        interpolation: Boolean(init.interpolation),
        highQualityPen: Boolean(init.highQualityPen),
        maxClones,
        fencing: init.fencing ?? true,
        miscLimits: true,
        closeWhenStopped: false,
        autoplay: false,
        showPauseButton: true,
        includeCCWAPI: false,
        // 默认提示和 Gandi 2 的一样，是写进设置里的数据，不随界面语言变。
        loadingScreen: {intro: 'classic', showProgress: true, tips: ['友善的发言 Welcome'], tipMode: 'cycle', placeholders: []}, // @i18n-ignore
        app: {
            windowTitle: title, packageName: normalizePackageName(title), version: '1.0.0', icon: null,
            windowMode: 'window', escapeBehavior: 'unfullscreen-only', windowControls: 'default'
        },
        android: {orientation: stageWidth >= stageHeight ? 'landscape' : 'portrait', fullscreen: true},
        webview2: {dataDirectoryMode: 'beside-exe'},
        compiler: {enabled: init.compiled ?? true, warpTimer: Boolean(init.warpTimer), precompile: false},
        packagedRuntime: true,
        preserveOriginalVM: false,
        playerStageCompatibility: false,
        bakeAudio: true,
        audioSampleRate: 48000,
        bakeCostumes: false,
        costumeBakeScale: 2,
        preloadCostumes: false,
        protectSource: false,
        protectionLevel: 2,
        maxTextureDimension: 2048
    };
};

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Blob);

/** Gandi 2 的 mergeKnownSettings：只认默认值里有的键，数组整个换，Blob 原样带。 */
const mergeKnown = (defaults: unknown, incoming: unknown): unknown => {
    if (typeof incoming === 'undefined') return clone(defaults);
    if (defaults instanceof Blob || incoming instanceof Blob) return incoming;
    if (Array.isArray(defaults)) return Array.isArray(incoming) ? clone(incoming) : clone(defaults);
    if (isObject(defaults)) {
        const source = isObject(incoming) ? incoming : {};
        return Object.keys(defaults).reduce<Record<string, unknown>>((result, key) => {
            result[key] = mergeKnown(defaults[key], source[key]);
            return result;
        }, {});
    }
    return incoming;
};

const clone = (value: unknown): unknown => {
    if (value instanceof Blob) return value;
    if (Array.isArray(value)) return value.map(clone);
    if (isObject(value)) {
        return Object.keys(value).reduce<Record<string, unknown>>((result, key) => {
            result[key] = clone(value[key]);
            return result;
        }, {});
    }
    return value;
};

const inRange = (value: unknown, fallback: number, min: number, max: number): number => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;

/**
 * 规整（范围、枚举、占位图合法性，和 Gandi 2 一致）。allowedTargets 是宿主能出的格式；
 * 不在里面的退回第一个。Gandi 3 用不了的选项不在这里改值，由宿主在打包前按自己的运行方式定。
 */
export const normalizeExportSettings = (settings: ExportSettings, allowedTargets: readonly string[] = ['zip']): ExportSettings => {
    const next = clone(settings) as ExportSettings;
    next.loadingScreen = isObject(next.loadingScreen) ? next.loadingScreen : defaultExportSettings().loadingScreen;
    next.app = isObject(next.app) ? next.app : defaultExportSettings().app;
    next.compiler = isObject(next.compiler) ? next.compiler : defaultExportSettings().compiler;
    next.target = typeof next.target === 'string' && allowedTargets.includes(next.target) ? next.target : allowedTargets[0] ?? 'zip';
    next.framerate = inRange(next.framerate, 30, 0, 240);
    next.maxClones = inRange(next.maxClones, 300, 0, ALMOST_INFINITY);
    next.stageWidth = inRange(next.stageWidth, 640, 1, 4096);
    next.stageHeight = inRange(next.stageHeight, 360, 1, 4096);
    next.maxTextureDimension = inRange(next.maxTextureDimension, 2048, 1, 16384);
    next.bakeAudio = Boolean(next.bakeAudio);
    next.compiler.precompile = next.compiler.precompile === true;
    if (next.compiler.precompile) next.compiler.enabled = true;
    next.audioSampleRate = [0, 44100, 48000, 96000, 192000].includes(Number(next.audioSampleRate)) ? Number(next.audioSampleRate) : 48000;
    next.playerStageCompatibility = Boolean(next.playerStageCompatibility);
    next.protectSource = Boolean(next.protectSource);
    next.protectionLevel = ([1, 2, 3].includes(Number(next.protectionLevel)) ? Number(next.protectionLevel) : 2) as 1 | 2 | 3;
    next.bakeCostumes = Boolean(next.bakeCostumes);
    next.preloadCostumes = Boolean(next.preloadCostumes);
    next.costumeBakeScale = Number(next.costumeBakeScale) === 4 ? 4 : 2;
    if ((next.resizeMode as string) === 'witcat-dynamic-test') next.resizeMode = 'dynamic-fit-width';
    next.resizeMode = oneOf(next.resizeMode, ['preserve-ratio', 'stretch', 'dynamic-resize', 'dynamic-fit-width', 'dynamic-fit-height'], 'preserve-ratio');
    next.app.packageName = normalizePackageName(next.app.packageName);
    next.app.windowTitle = String(next.app.windowTitle || 'Gandi Project');
    next.app.version = /^\d+\.\d+\.\d+$/.test(next.app.version) ? next.app.version : '1.0.0';
    next.app.windowMode = oneOf(next.app.windowMode, ['window', 'maximize', 'fullscreen'], 'window');
    next.app.escapeBehavior = oneOf(next.app.escapeBehavior, ['unfullscreen-only', 'exit-only', 'unfullscreen-or-exit', 'nothing'], 'unfullscreen-only');
    next.app.windowControls = oneOf(next.app.windowControls, ['default', 'frameless'], 'default');
    next.loadingScreen.tips = Array.isArray(next.loadingScreen.tips) ? next.loadingScreen.tips.map(String).filter(Boolean) : [];
    next.loadingScreen.tipMode = oneOf(next.loadingScreen.tipMode, ['cycle', 'random', 'random-fixed'], 'cycle');
    next.loadingScreen.intro = next.loadingScreen.intro === 'unity' ? 'unity' : 'classic';
    next.loadingScreen.showProgress = next.loadingScreen.showProgress !== false;
    next.loadingScreen.placeholders = (Array.isArray(next.loadingScreen.placeholders) ? next.loadingScreen.placeholders : []).filter(value =>
        (typeof value === 'string' && value.startsWith('data:image/')) ||
        (isObject(value) && value.type === 'html' && typeof value.content === 'string')
    );
    next.android = {
        fullscreen: next.android?.fullscreen !== false,
        orientation: oneOf(next.android?.orientation, ['landscape', 'portrait', 'unspecified'], 'unspecified')
    };
    next.webview2 = {dataDirectoryMode: next.webview2?.dataDirectoryMode === 'choose' ? 'choose' : 'beside-exe'};
    next.includeCCWAPI = Boolean(next.includeCCWAPI);
    // 导入的文件可能把类型写错：布尔、数字、图标一律归一，别让坏值一路带进对话框和宿主。
    for (const key of ['turbo', 'interpolation', 'highQualityPen', 'closeWhenStopped', 'autoplay'] as const) next[key] = next[key] === true;
    next.fencing = next.fencing !== false;
    next.miscLimits = next.miscLimits !== false;
    next.showPauseButton = next.showPauseButton !== false;
    next.preserveOriginalVM = next.preserveOriginalVM === true;
    next.packagedRuntime = next.packagedRuntime !== false;
    next.compiler.enabled = next.compiler.enabled !== false;
    next.compiler.warpTimer = next.compiler.warpTimer === true;
    next.app.icon = next.app.icon instanceof Blob && /^image\//.test(next.app.icon.type) ? next.app.icon : null;
    next.loadingScreen.tips = next.loadingScreen.tips.slice(0, 50).map(tip => tip.slice(0, 200));
    next.loadingScreen.placeholders = next.loadingScreen.placeholders.slice(0, 20);
    return next;
};

/* ---- 导入 / 导出（Gandi 2 的 JSON 格式：Blob 写成 {__isBlob, type, name, data(base64)}） ---- */

const blobToBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
        const bytes = new Uint8Array(reader.result as ArrayBuffer);
        let binary = '';
        bytes.forEach(byte => { binary += String.fromCharCode(byte); });
        resolve(btoa(binary));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read file.'));
    reader.readAsArrayBuffer(blob);
});

const serialize = async (value: unknown): Promise<unknown> => {
    if (value instanceof Blob) {
        return {[BLOB_IDENTIFIER]: true, type: value.type, name: (value as File).name || '', data: await blobToBase64(value)};
    }
    if (Array.isArray(value)) return Promise.all(value.map(serialize));
    if (isObject(value)) {
        const result: Record<string, unknown> = {};
        for (const key of Object.keys(value)) {
            if (key === BLOB_IDENTIFIER) throw new Error(`Can't serialize special key: ${BLOB_IDENTIFIER}`);
            result[key] = await serialize(value[key]);
        }
        return result;
    }
    return value;
};

const deserialize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(deserialize);
    if (isObject(value)) {
        if (value[BLOB_IDENTIFIER]) {
            const binary = atob(String(value.data ?? ''));
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
            const blob = new Blob([bytes], {type: String(value.type ?? '')}) as Blob & {name?: string};
            blob.name = String(value.name ?? '');
            return blob;
        }
        return Object.keys(value).reduce<Record<string, unknown>>((result, key) => {
            result[key] = deserialize(value[key]);
            return result;
        }, {});
    }
    return value;
};

/** 导出成 JSON 文本（Gandi 2 能直接导入）。 */
export const serializeExportSettings = async (settings: ExportSettings): Promise<string> =>
    JSON.stringify(await serialize(settings), null, 2);

/** 读 JSON 文本（Gandi 2 导出的或这里导出的），合并进当前设置：只认已知的键，缺的用当前值。 */
export const parseExportSettings = (text: string, current: ExportSettings): ExportSettings => {
    const parsed = JSON.parse(text) as unknown;
    if (!isObject(parsed)) throw new Error('Invalid settings file');
    const merged = mergeKnown(current, deserialize(parsed)) as ExportSettings;
    // 作品相关的字段（标题、尺寸）以本作品为准，不被别的作品的设置覆盖成另一个作品的样子
    return merged;
};

/** 按作品存取：存什么、存在哪由宿主定，编辑器只给键。 */
export interface ExportSettingsStore {
    load: () => Promise<unknown | null>;
    save: (value: unknown) => Promise<void>;
}

export const settingsToStorable = async (settings: ExportSettings): Promise<unknown> => serialize(settings);
export const settingsFromStorable = (value: unknown, current: ExportSettings): ExportSettings =>
    mergeKnown(current, deserialize(value)) as ExportSettings;
