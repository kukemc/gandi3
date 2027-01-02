/**
 * One VM, one renderer, one storage, for the whole editor.
 *
 * Everything that talks to the engine goes through here, so the rest of the
 * GUI never imports scratch-vm directly.  That matters more than it sounds:
 * the engine packages are consumed as source from sibling checkouts, and
 * keeping the surface small is what makes it possible to change them.
 */

import {useEffect, useState} from 'react';
import {inferStageSize} from './projectStage';
import {installQuestionCarrier} from './question';
import {installTurboWarpCompat} from './twCompat';
import {installOwnEngineBundles} from './engineBundles';
import {installCompileProfiles} from './compileProfiles';
import {installDynamicAssetCompat} from './dynamicAssetCompat';
import {installMouseCursorCompat} from './mouseCursorCompat';
import {installVideoProvider} from './videoProvider';
import type {VideoInstallation} from './videoProvider';
import {LEGACY_FRAMERATE, NEW_PROJECT_FRAMERATE} from './projectSettings';
import {syncCanvasExtensionsToStage, watchHqForCanvasExtensions} from './canvasExtensionHq';
import VM from 'scratch-vm';
import Renderer from 'scratch-render';
import ScratchStorage from 'scratch-storage';
import {installDataUriCache} from './dataUriCache';
import AudioEngine from 'scratch-audio';
/*
 * 这个包是 CommonJS，Vite 预打包之后只留一个 default（`export default
 * require_src()`），具名导入一律拿不到 —— 写 `import {BitmapAdapter}` 编译得过，
 * 运行时是 undefined。所以整包收下，用到什么从里面取。
 */
import svgRenderer from 'scratch-svg-renderer';
import {attachKeyboardInput, attachStageInput} from '@/stage/stageInput';
import {isPlayerOnly, isStageFullscreen} from '@/stage/fullscreen';
import {attachOverlays} from '@/stage/stageOverlays';
import {getSettings} from '@/settings';
import {bindExecutionGlowRuntime} from '@/blocks/executionGlow';
import {clientBridge} from '@/client/mode';
import {toast} from '@/ui/toast';
import {playThemeSound} from '@/themes/sounds';
import {installGandiAssetTypes} from './gandiAssets';
import {GANDI_ASSET_HOST, gandiAssetUrl, md5ext, scratchAssetUrl} from './assetHosts';
import {useNativeFetch} from './fetchTool';
import {prefetchProjectAssets} from './prefetch';
import {cacheBuiltinAssets, DEFAULT_BACKDROP, DEFAULT_SPRITE} from './builtin';
import {hostUsername, makeCcwAPI} from './ccwApi';
import {loadExtensionServices} from '@/extensions/services';
import {installTranslateNotice} from '@/extensions/translateNotice';
// 造型编辑器画舞台框要知道舞台多大，见 applyStageSize。
import {setStageSize as setPaintStageSize} from '@/paint2/model/snap';
import {flushEditors} from '@/paint2/ui/editorSync';
import {flushCodeDocs} from '@/codemode/editorState';
import {t as i18nT} from '@/i18n';
import {allowTakeOut} from '@/client/sourcePolicy';


/** 单个预装扩展最多等多久：官方扩展要先拉服务表，网络差时别让新建一直转圈。 */
const PREINSTALL_TIMEOUT_MS = 12000;

/** What a web store's url function is handed. */
interface AssetName {
    assetId: string;
    dataFormat: string;
}

export interface SpriteInfo {
    id: string;
    name: string;
    isStage: boolean;
    x: number;
    y: number;
    direction: number;
    size: number;
    visible: boolean;
    costumeIndex: number;
    costumeCount: number;
    order: number;
}

export interface CostumeInfo {
    index: number;
    name: string;
    /** A url the img tag can show; built from the asset already in memory. */
    url: string | null;
    width: number;
    height: number;
}

export interface SoundInfo {
    index: number;
    name: string;
    sampleCount: number;
    rate: number;
}

export interface TargetsState {
    sprites: SpriteInfo[];
    stage: SpriteInfo | null;
    editingTargetId: string | null;
}

/**
 * Scratch's stage, and the size a project has unless it says otherwise.
 *
 * Gandi allows a wide stage as well, so this is a starting point rather than a
 * constant: ask the engine (or useStageSize) for the size in force.
 */
export const STAGE_WIDTH = 480;
export const STAGE_HEIGHT = 360;

/** 显示尺寸连续变化时，绘制缓冲最多隔这么久跟一次；见 Engine.setStageDisplaySize。 */
const BUFFER_SETTLE_MS = 150;

/** 绘制缓冲一条边最多这么多设备像素（帧缓冲和画布都是这个尺寸）。 */
const STAGE_BUFFER_MAX_PX = 8192;

/**
 * 玩的时候（全屏、嵌入的播放器）舞台缓冲的像素预算，见渲染器的 setPixelBudget。
 *
 * 编辑态不设，和原来一样按 devicePixelRatio 画。全屏 / 播放器的舞台铺满整个屏幕，手机 DPR 3、
 * 4K 屏全屏时缓冲上千万像素，填充率先到顶；倍数封顶 2（DPR 2 以上肉眼几乎分不出），总数封顶 4K 那么多。
 * 定得保守：普通显示器（DPR 1～2、2K 以下）全屏一个像素都不少。
 */
const PLAY_PIXEL_BUDGET = {maxRatio: 2, maxPixels: 3840 * 2160};

/**
 * 点绿旗时最多等造型转图这么久（见 Engine.flagSkins）。一般作品开头要用的几张一两帧就好；
 * 几百张矢量造型的大作品等不完，到点照样开始，剩下的由渲染器照常排队转。
 */
const FLAG_WAIT_MS = 400;

/** 点绿旗时每个看得见的角色往后先转几张造型：逐帧动画一开始就往下翻。 */
const FLAG_AHEAD = 3;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * 给渲染器兜底用的 GIF 解码：整张解成帧。只有没有 ImageDecoder 的浏览器才走到这里；
 * 解码器用到才加载。循环次数换成渲染器的说法（不给 = 一直循环，0 = 只放一遍）。
 */
const decodeGifForStage = async (bytes: Uint8Array): Promise<unknown> => {
    const {decodeGif} = await import('@/files/gifFrames');
    const doc = decodeGif(bytes);
    return {
        width: doc.width,
        height: doc.height,
        repeat: doc.repeat === 0 ? undefined : Math.max(0, doc.repeat),
        frames: doc.frames
    };
};

/** 显卡此刻能不能用：lost 是被浏览器收走、还没恢复，missing 是这台设备用不了。 */
export type GraphicsState = 'ready' | 'lost' | 'missing';

class Engine {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readonly vm: any;
    /** Where uploaded costumes and sounds are put before the VM is told. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readonly storage: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private renderer: any = null;
    private canvas: HTMLCanvasElement | null = null;
    /**
     * 舞台面板第一次挂上之前，画布待在这个不在文档里的盒子里。
     *
     * 扩展常在构造时拿 `runtime.renderer.canvas.parentElement` 挂事件、塞文字层，拿到 null
     * 就当「这个页面不支持」整个跳过 —— 白猫的高级鼠标就是这样：鼠标移动量、滚轮、
     * 手指全部失效（反馈 #344）。2.0 的画布一建出来就在舞台容器里，所以给它一个父节点。
     * 舞台挂上时，扩展塞进来的东西跟着画布一起搬过去，见 mountStage。
     */
    private canvasParking: HTMLElement | null = null;
    /** 抓缩略图的时候临时放行：舞台不在屏幕上也得画得出来。见 skipDrawWhenOffScreen。 */
    private video: VideoInstallation | null = null;
    private drawOffScreen = false;
    private stagePreviews = 0;
    private previewBuffer: [number, number] | null = null;
    /** Where a sprite being dragged on the stage is drawn; see stageInput. */
    private dragCanvas: HTMLCanvasElement | null = null;
    private detachInput: (() => void) | null = null;
    private started = false;
    /** 第几次点绿旗 / 停止：等造型转图期间又点了，旧的那一下作废。 */
    private flagRun = 0;
    /*
     * 编译模式默认开着。
     *
     * VM 带着 TurboWarp 那套编译器，但出厂是关的。这里默认打开：大作品上它是数量级
     * 的差别，而「编译后行为略有不同」的那几处（报错的形式、二十万项以上的列表退回
     * 解释执行）都是边角。要调试、要断点就在舞台栏上关掉它。
     */
    private compiled = true;
    private turbo = false;
    /** The stage in project units; see setStageSize. */
    stageWidth = STAGE_WIDTH;
    stageHeight = STAGE_HEIGHT;
    /** What the drawing buffer was last asked for; see setStageDisplaySize. */
    private bufferWidth = STAGE_WIDTH;
    private bufferHeight = STAGE_HEIGHT;
    /** 交给渲染器的像素预算（null = 不限）；见 PLAY_PIXEL_BUDGET。 */
    private pixelBudget: typeof PLAY_PIXEL_BUDGET | null = null;
    /** The size the stage was last shown at, in CSS pixels; 0 before it has been shown. */
    private displayWidth = 0;
    private displayHeight = 0;
    /** 节流着的那次缓冲改动，和上一次真改的时刻；见 setStageDisplaySize。 */
    private bufferTimer = 0;
    private bufferAppliedAt = -Infinity;
    private readonly stageSizeListeners = new Set<(width: number, height: number) => void>();
    private graphics: GraphicsState = 'ready';
    private readonly graphicsListeners = new Set<(state: GraphicsState) => void>();
    private readonly modeListeners = new Set<() => void>();

    constructor() {
        this.vm = new VM();
        bindExecutionGlowRuntime(this.vm.runtime);
        // 作品打开、扩展装上之后，把「高清画布」再说给画布类扩展听一遍：作品自己带着这个
        // 开关时渲染器在加载时就开了，而扩展是之后才装上的，它并不知道。
        watchHqForCanvasExtensions(this.vm);
        // 默认开着的编译模式得真的传给 VM —— 光把字段设成 true 只是让按钮亮着。
        this.vm.setCompilerOptions({enabled: this.compiled, warpTimer: true});
        // 作品自己的配置注释在载入时会直接改 VM 的编译/加速状态，同步回引擎的按钮状态，
        // 免得舞台条显示的和实际跑的不一致（后续从注释恢复设置时尤其要紧）。
        this.vm.on('COMPILER_OPTIONS_CHANGED', (options: {enabled?: boolean}) => {
            this.compiled = Boolean(options.enabled);
            this.announceModes();
        });
        this.vm.on('TURBO_MODE_ON', () => {
            this.turbo = true;
            this.announceModes();
        });
        this.vm.on('TURBO_MODE_OFF', () => {
            this.turbo = false;
            this.announceModes();
        });
        // 社区扩展装载时从 QUESTION 监听器上偷 VM，见 vm/question：得在任何扩展
        // 装之前就挂好，而且不能跟着舞台面板走。
        installQuestionCarrier(this.vm);
        // TurboWarp 作品里的扩展换成扩展库里的同一个，见 vm/twCompat。
        installTurboWarpCompat(this.vm);
        // 引擎三件套一律装这份编辑器自己带的包，不照作品里记的别处的地址，见 vm/engineBundles。
        installOwnEngineBundles(this.vm);
        // 替停更的库扩展补上编译字段，见 vm/compileProfiles；要在装任何扩展之前。
        installCompileProfiles(this.vm);
        const storage = new ScratchStorage();
        this.storage = storage;
        // base64 串有上限地记，别像 scratch-storage 那样永久钉着（见 vm/dataUriCache）
        installDataUriCache(storage);
        // 大文件用 storage 自带的 XHR 取会失败，换成原生 fetch，见 vm/fetchTool
        useNativeFetch(storage);
        /*
         * The two assets every new project and every new sprite is made of,
         * carried rather than fetched: neither action should wait on a network
         * at all.  This has to come before the web stores, not because storage
         * orders them that way -- the builtin helper is always asked first --
         * but because a project can be loaded the moment the engine exists.
         */
        cacheBuiltinAssets(storage);
        /*
         * Everything else a project references but does not carry: Gandi's
         * host first, Scratch's behind it for whatever the mirror lacks.
         * Registration order is what makes that a fallback; see assetHosts.
         */
        const imageAndSound = [
            storage.AssetType.ImageVector, storage.AssetType.ImageBitmap, storage.AssetType.Sound
        ];
        if (GANDI_ASSET_HOST) {
            storage.addWebStore(imageAndSound, (asset: AssetName) => gandiAssetUrl(md5ext(asset)));
        }
        storage.addWebStore(imageAndSound, (asset: AssetName) => scratchAssetUrl(md5ext(asset)));
        /*
         * Gandi projects carry loose data files -- JSON, GLSL, scripted
         * extensions -- which the public scratch-storage has no types for, and
         * which scratch-vm's loader dereferences without checking.  See
         * gandiAssets: without this, a project with one of them does not open.
         */
        const gandiTypes = installGandiAssetTypes(storage);
        this.vm.attachStorage(storage);
        // Legacy dynamic-asset extensions register later and need this host/path protocol already available.
        installDynamicAssetCompat(this.vm, storage, {assetHost: GANDI_ASSET_HOST});
        installMouseCursorCompat(this.vm);
        // The VM has no camera access of its own; the browser provider requests it only when video is enabled.
        if (typeof document !== 'undefined') {
            let lastCameraError = -Infinity;
            this.video = installVideoProvider(this.vm, error => {
                console.warn('Cannot open camera:', error);
                const now = Date.now();
                if (now - lastCameraError < 5000) return;
                lastCameraError = now;
                const name = (error as {name?: string} | null)?.name;
                toast.warn(name === 'NotAllowedError' || name === 'SecurityError' ?
                    i18nT('未获得摄像头权限，请允许访问摄像头后重试') :
                    i18nT('无法打开摄像头，请检查摄像头是否已连接'));
            });
        }
        // The VM refuses to load an asset whose type is not on this list, and
        // it starts out empty.
        this.vm.runtime.gandi.supportedAssetTypes = gandiTypes;
        // Loading a bitmap costume -- from a project or from a file the user
        // picked -- needs this, and the failure without it is a rejection deep
        // inside loadCostume reading "No V2 Bitmap adapter present."
        this.vm.attachV2BitmapAdapter(new svgRenderer.BitmapAdapter());
        // Without this the sound blocks do nothing at all: the VM has no way
        // to play anything, and pausing has no audio to suspend.
        this.vm.attachAudioEngine(new AudioEngine());
        // What extensions ask the editor for; see ccwApi.  The VM leaves this
        // an empty object, so without it every such question is a TypeError in
        // the middle of a running project.
        this.vm.setCCWAPI(makeCcwAPI(this.vm));
        installTranslateNotice(this.vm.runtime);
        this.installIdleCompiler();
        // Whoever changes the stage's size -- a setting, or a project bringing
        // its own -- the runtime is where it lands; see takeStageSize.
        /*
         * 主题的「切换角色」音效：编辑目标换了才响。targetsUpdate 一秒能来好几次
         * （改名、加造型都发），所以比一下上一次的 id。
         */
        let lastEditing: string | null = null;
        this.vm.on('targetsUpdate', (data: {editingTarget?: string | null}) => {
            const next = data?.editingTarget ?? null;
            if (next !== lastEditing) {
                if (lastEditing !== null && next !== null) {
                    playThemeSound('switchTarget');
                }
                lastEditing = next;
            }
        });
        this.vm.on('STAGE_SIZE_CHANGED', (width: number, height: number) => {
            this.takeStageSize(width, height);
        });
        /*
         * 先把当前尺寸告诉造型编辑器一次。
         *
         * applyStageSize 只在尺寸「变了」的时候才跑（takeStageSize 开头就比对，
         * 一样就直接 return），所以默认那份 480×360 一次都不会同步过去。刚好默认值
         * 两边一致看不出问题，可一旦以后改了默认值就是个哑雷。
         */
        setPaintStageSize(this.stageWidth, this.stageHeight);
        /*
         * 渲染器**现在就建**，不等舞台面板挂载。
         *
         * 以前是舞台面板第一次挂载才建。布局里舞台被收起来（浮窗跟着声音/资源
         * 这类页签自动隐藏，或者用户干脆把面板关了）时，作品load完了 runtime 上
         * 还没有渲染器：造型报「No rendering module present」，而那些一进来就
         * 摸 `Scratch.vm.renderer` 的扩展（B 站视频扩展取 `renderer.exports.Skin`）
         * 直接炸 —— 用户看到的是「这个扩展在别人设备上装不上，我这儿好好的」，
         * 差别只是别人上次关掉编辑器时停在哪个页签。
         *
         * WebGL 不要求画布在文档里，建好挂在内存里就行；挂载时再搬进容器。
         */
        this.ensureRenderer();
    }

    /** 渲染器建一次，切换图形接口时只换画布。测试环境没有文档时等到挂载再试。 */
    private ensureRenderer(): void {
        if (this.canvas || typeof document === 'undefined') {
            return;
        }
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'stage-canvas';
        this.canvas.width = this.stageWidth;
        this.canvas.height = this.stageHeight;
        this.canvasParking = document.createElement('div');
        this.canvasParking.className = 'stage-parking';
        this.canvasParking.appendChild(this.canvas);
        this.renderer = Renderer.forProject(this.canvas);
        this.renderer.on('CanvasChanged', (canvas: HTMLCanvasElement) => {
            this.canvas = canvas;
            const parent = canvas.parentElement;
            if (parent && parent !== this.canvasParking && this.dragCanvas) {
                this.detachInput?.();
                this.detachInput = attachStageInput(canvas, this.dragCanvas);
                this.mountStage(parent);
            } else {
                this.redraw();
            }
        });
        this.renderer.setLayerGroupOrdering(['background', 'video', 'pen', 'sprite']);
        // 没有 ImageDecoder 的浏览器里，舞台上的 GIF 造型用帧编辑同一个解码器解开（见渲染器的 MediaSkin）
        const decoders = (this.renderer as unknown as {mediaDecoders?: {gif: unknown}}).mediaDecoders;
        if (decoders) {
            decoders.gif = decodeGifForStage;
        }
        this.vm.attachRenderer(this.renderer);
        // 显卡断开由渲染器自己恢复；几秒没回来，舞台面板会说一声
        this.renderer.on('Graphics', (state: GraphicsState) => this.setGraphics(state));
        this.skipDrawWhenOffScreen(this.renderer);
        /*
         * 渲染器刚出生，只知道 480x360。
         *
         * 舞台尺寸可能在它存在之前就定下来了 —— 记住的 16:9 设置在面板挂
         * 载之前就写进运行时了，而运行时那时也没有渲染器可通知
         * （runtime.setStageSize 里那段 `if (this.renderer)`）。
         * Renderer 的构造函数还会把画布重置成自己的默认大小，把之前设好的
         * 覆盖掉。所以这里补一次。
         */
        this.applyStageSize();
        /*
         * 渲染器来晚了的话，把作品里已有的东西补交给它。现在构造时就建，
         * 正常情况下这里是空转；留着是为了 ensureRenderer 在挂载时兜底的那条路。
         */
        this.repopulateRenderer();
    }

    /**
     * Put the stage into a container.
     *
     * The canvas belongs to the engine, not to the panel: a renderer is bound
     * to the canvas it was built with, and every costume's skin lives inside
     * that renderer.  Building a second renderer -- which is what happens if
     * the panel makes its own canvas and the dock remounts it, as it does
     * whenever the layout changes -- leaves every costume pointing at a skin
     * that no longer exists.  The stage goes blank, and editing a costume
     * fails inside the renderer.
     *
     * Move the current canvas between containers. Only a backend change replaces it.
     */
    mountStage(container: HTMLElement): void {
        this.ensureRenderer();
        if (!this.canvas) {
            return;
        }
        if (!this.dragCanvas) {
            this.dragCanvas = document.createElement('canvas');
            this.dragCanvas.className = 'stage-drag-canvas';
            this.dragCanvas.style.display = 'none';
        }
        /*
         * 扩展加的那些层跟着画布走。
         *
         * 每次挂载都接一遍，而不是只在建画布时接一次：画布会被搬家（换布局、
         * 进出全屏、用户把舞台面板关了又开），搬完之后那些层还留在旧容器里就
         * 跟着旧容器一起消失了。见 stage/stageOverlays.ts。
         */
        attachOverlays(container, this.canvas, () =>
            (this.renderer?.getNativeSize?.() as [number, number] | undefined)
            ?? [this.stageWidth, this.stageHeight]);
        if (this.canvas.parentElement !== container) {
            const parking = this.canvas.parentElement === this.canvasParking ? this.canvasParking : null;
            container.appendChild(this.canvas);
            // 挂载之前扩展往画布父节点里塞的层，跟着画布一起进舞台；只有第一次挂载会有。
            if (parking) {
                while (parking.firstChild) {
                    container.appendChild(parking.firstChild);
                }
                this.canvasParking = null;
            }
            container.appendChild(this.dragCanvas);
            // The pointer is the stage's, wherever the stage happens to be:
            // re-attached with the canvas so a layout change does not leave
            // the VM hearing nothing.
            this.detachInput?.();
            this.detachInput = attachStageInput(this.canvas, this.dragCanvas);
        }
        // The VM only draws while it is stepping; after a move the stage would
        // stay blank until the next green flag without this.
        this.redraw();
    }

    /**
     * 舞台不在屏幕上的时候别画。
     *
     * 运行时每走一步就叫一次 `renderer.draw()`，不管画布还在不在文档里。3.0 的
     * 面板是**真的从文档里拿掉**的（不是藏起来）—— 用户把舞台那扇浮窗关掉，画布
     * 就跟着容器一起离开了文档树。这时候再画，浏览器根本不会去合成它：一整帧的
     * GPU 活、一整套 WebGL 命令，全是白扔的，而作品还在按三十帧往下跑。
     *
     * 不清 `dirty`，所以舞台挂回来的时候 `mountStage` 里那一次 `draw()` 会把
     * 最新的画面补上，不会留着一张过期的图。
     *
     * `captureStage` 要的正是「不在屏幕上也给我画一张」（场景缩略图），所以给它
     * 留了 `drawOffScreen` 这个口子。
     *
     * @param renderer 刚建好的渲染器
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private skipDrawWhenOffScreen(renderer: any): void {
        const draw = renderer.draw.bind(renderer);
        renderer.draw = (): void => {
            // isConnected 是节点上的一个标志位，比 document.contains 便宜。
            if (!this.drawOffScreen && !this.stagePreviews && !this.canvas?.isConnected) {
                return;
            }
            draw();
        };
    }

    /** 催渲染器把显卡要回来。 */
    restoreRenderer(): void {
        this.renderer?.engine.askBack();
    }

    private setGraphics(state: GraphicsState): void {
        if (this.graphics === state) return;
        this.graphics = state;
        for (const fn of this.graphicsListeners) fn(state);
        if (state === 'ready') this.vm.runtime.requestRedraw?.();
    }

    /** 舞台画面停了 / 又好了。显卡断开通常一两秒就回来，期间作品照常在跑。 */
    onGraphicsChanged(fn: (state: GraphicsState) => void): () => void {
        this.graphicsListeners.add(fn);
        fn(this.graphics);
        return () => {
            this.graphicsListeners.delete(fn);
        };
    }

    /**
     * 把作品里已有的东西重新交代给当前这个渲染器。
     *
     * 换了渲染器之后，VM 这边的记录全指着上一个：造型的 skinId 是旧槽位，角色的
     * drawableID 是旧编号，两边对不上，画出来就是一片空白。所以造型要照原始数据
     * 重做皮肤，角色要重新登记再把自己的样子说一遍。
     *
     * 页面初次加载时没有舞台面板的话，渲染器还没造出来，作品却可能已经装完了：等渲染器建好，角色手里
     * 还攥着「没有渲染器」时期的空账，不补交就是白屏。
     */
    private repopulateRenderer(): void {
        if (!this.renderer) {
            return;
        }
        /*
         * 造型的皮肤要重做。
         *
         * costume.skinId 指的是旧渲染器里的槽位，新渲染器里那个号码要么不存在、
         * 要么是别人的。VM 没有「重新加载全部造型」的入口，这里照它加载造型时的
         * 做法，从造型自己的 asset 重新生成。
         *
         * 所有场景的都要做，不只是舞台上这个：休眠场景的角色不在 runtime.targets
         * 里，可它们的 skinId 一样指着死掉的渲染器，不重做的话切过去就是白屏。
         * drawable 则只给舞台上的：休眠的 renderer 本来就是 null，切回来时
         * attachToStage 自己会登记。
         */
        const runtime = this.vm.runtime;
        const everyTarget: unknown[] =
            runtime.scenes?.allOriginalTargets?.() ?? runtime.targets;
        const seen = new Set<unknown>();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const target of everyTarget as any[]) {
            const costumes = target?.sprite?.costumes ?? [];
            for (const costume of costumes) {
                if (seen.has(costume)) {
                    continue;
                }
                seen.add(costume);
                this.remakeSkin(costume, target?.sprite ?? null);
            }
        }
        /*
         * 角色要重新登记，并且把自己的样子重新告诉渲染器。
         *
         * initDrawable 只是拿一个新的 drawableID —— 它不会顺带把位置、造型、特效
         * 交代过去，所以后面那一步不能省，否则角色是有了，但都堆在原点、没有造型。
         */
        for (const target of this.vm.runtime.targets) {
            if (!target || typeof target.initDrawable !== 'function') {
                continue;
            }
            /*
             * 先把角色手里的渲染器换掉。
             *
             * RenderedTarget 在构造时就把 runtime.renderer 拷了一份存成
             * this.renderer，之后一直用这一份 —— attachRenderer 换的是 runtime 上
             * 的那个，够不着角色手里的。不换，initDrawable 会把 drawable 建到旧的
             * （或者根本不存在的）渲染器里：新渲染器 _allDrawables 一个都没有，舞台
             * 照旧空白，而角色自己还记着一个 drawableID（实测可绘制数=0，extract 时
             * 报 "Could not extract drawable with ID 3"）。
             */
            (target as {renderer?: unknown}).renderer = this.renderer;
            // 图层名就是 setLayerGroupOrdering 里那几个字符串。
            target.initDrawable(target.isStage ? 'background' : 'sprite');
            target.updateAllDrawableProperties?.();
        }
        this.vm.runtime.requestRedraw?.();
        this.redraw();
    }

    /**
     * 照一张造型的原始数据重新生成皮肤。
     *
     * 矢量和位图两条路，跟 VM 加载造型时走的是同一套渲染器接口。拿不到 asset 的
     * （比如从别处塞进来的临时造型）就跳过 —— 少一张造型总好过整个恢复过程崩掉。
     */
    private remakeSkin(costume: {
        skinId?: number | null;
        name?: string;
        dataFormat?: string;
        bitmapResolution?: number;
        rotationCenterX?: number;
        rotationCenterY?: number;
        asset?: {assetType?: {runtimeFormat?: string}; decodeText?: () => string};
        image?: unknown;
    } | null, sprite: unknown): void {
        const renderer = this.renderer as unknown as {
            createSVGSkin: (svg: string, centre: [number, number] | null) => number;
            createBitmapSkin: (
                image: unknown, resolution: number, centre: [number, number] | null
            ) => number;
        } | null;
        if (!renderer || !costume) {
            return;
        }
        try {
            const centre: [number, number] | null =
                typeof costume.rotationCenterX === 'number' &&
                typeof costume.rotationCenterY === 'number'
                    ? [costume.rotationCenterX, costume.rotationCenterY]
                    : null;
            if (costume.asset?.assetType?.runtimeFormat === 'svg' ||
                costume.dataFormat === 'svg') {
                const svg = costume.asset?.decodeText?.();
                if (typeof svg === 'string') {
                    costume.skinId = renderer.createSVGSkin(svg, centre);
                }
                return;
            }
            /*
             * 位图：交给 VM 的 reloadCostumeSkin，从 asset 重新解码。
             *
             * 原来这里读 `costume.image`（以为是 VM 解码后留下的那张图），可 VM 从
             * 不留它，这个字段永远是 undefined —— 位图造型在渲染器重建后一律白板。
             * reloadCostumeSkin 按 bitmapResolution 建皮肤，克隆体一并重指。
             *
             * 先把旧 skinId 清掉：它是**旧渲染器**的槽位号，在新渲染器里可能正好是
             * 别的造型的皮肤，不清的话它会「原地更新」到别人头上。
             */
            if (typeof this.vm.reloadCostumeSkin === 'function') {
                costume.skinId = null;
                Promise.resolve(this.vm.reloadCostumeSkin(costume, sprite)).catch((err: unknown) => {
                    console.warn('[engine] 这张位图造型没能重建皮肤', costume?.name, err);
                });
                return;
            }
            // 老引擎没有 reloadCostumeSkin：退回原来的路，能救一张是一张。
            if (costume.image) {
                costume.skinId = renderer.createBitmapSkin(
                    costume.image, costume.bitmapResolution ?? 1, centre
                );
            }
        } catch (err) {
            console.warn('[engine] 这张造型没能重建皮肤', costume?.name, err);
        }
    }

    /**
     * Change the stage's size in project units.
     *
     * This is not the size on screen: it is how much stage there is.  The
     * runtime moves the monitors to keep their place, tells the renderer where
     * the edges now are, and the drawing buffer is resized to match so nothing
     * is drawn at the wrong resolution.
     */
    setStageSize(width: number, height: number): void {
        if (width === this.stageWidth && height === this.stageHeight) {
            return;
        }
        // Through the runtime, which is the one that knows: it moves the
        // monitors to keep their place and tells the renderer where the edges
        // are now.  It then says so, and takeStageSize does the rest -- so a
        // project that brings its own stage size arrives by the same road.
        this.vm.setStageSize(width, height);
    }

    /**
     * The runtime's stage size, whoever changed it.
     *
     * A project carries the size of the stage it was built for, and loading
     * one sets it straight on the runtime.  Nothing here asked for that, so
     * without listening the editor would go on believing the stage was still
     * 480 across -- drawing it at the wrong shape, and showing the wrong ratio
     * in the settings.
     */
    private takeStageSize(width: number, height: number): void {
        if (width === this.stageWidth && height === this.stageHeight) {
            return;
        }
        this.stageWidth = width;
        this.stageHeight = height;
        this.applyStageSize();
        for (const listener of this.stageSizeListeners) {
            listener(width, height);
        }
    }

    /**
     * 把当前的舞台尺寸落到画布和渲染器上。
     *
     * 分出来是因为这件事有两个时机：尺寸变了（takeStageSize），和渲染器刚建
     * 好（mountStage）。后者会发生在尺寸已经定下来之后 —— 上次记住的是 16:9
     * 时，设置在面板挂载之前就写进运行时了，那会儿既没有画布也没有渲染器。
     *
     * 边界要连着一起设：resize 只管画布有多少像素，「舞台从 -320 到 320」是
     * 另一回事，而运行时改尺寸时如果还没有渲染器，那一步是直接跳过的
     * （runtime.setStageSize 里的 `if (this.renderer)`）。
     */
    private applyStageSize(): void {
        const width = this.stageWidth;
        const height = this.stageHeight;
        /*
         * 造型编辑器也要知道舞台多大。
         *
         * 它画的那个舞台框和框外的压暗以前写死 480×360，把比例改成 16:9 之后框还是
         * 4:3 —— 照着框摆的东西到了舞台上就不在该在的地方。
         *
         * 放在下面那个 `if (!this.canvas)` 之前：造型编辑器跟舞台画布是两回事，
         * 没有画布（布局里没放舞台面板）时它照样开着，照样要画对那个框。
         */
        setPaintStageSize(width, height);
        /*
         * 画布还没建就什么都不做，尤其不能动 bufferWidth。
         *
         * 记成「已经是这个尺寸」的话，之后 setStageDisplaySize 会以为缓冲早
         * 就对了而跳过真正的 resize —— 画布停在 480 宽，却被 CSS 拉进一个
         * 16:9 的框里，舞台上的东西就全被横向拉伸了。
         */
        if (!this.canvas) {
            return;
        }
        this.canvas.width = width;
        this.canvas.height = height;
        this.bufferWidth = width;
        this.bufferHeight = height;
        this.redraw(() => {
            this.renderer?.setStageSize?.(-width / 2, width / 2, -height / 2, height / 2);
            this.renderer?.resize?.(width, height);
            syncCanvasExtensionsToStage(this.vm);
        });
    }

    onStageSizeChanged(fn: (width: number, height: number) => void): () => void {
        this.stageSizeListeners.add(fn);
        return () => {
            this.stageSizeListeners.delete(fn);
        };
    }

    /**
     * Size the stage on screen.
     *
     * The drawing buffer normally keeps the project's own resolution and CSS
     * scales it: a stage in a panel is shown at about its own size, resizing
     * the buffer rebuilds the renderer's framebuffers, and a divider being
     * dragged would do that every frame for no visible gain.
     *
     * `sharp` gives the buffer the size it is being shown at instead, which is
     * what full screen needs: blown up from 480 across to a whole monitor, a
     * scaled buffer is exactly as soft as it sounds.  2.0 draws the same
     * distinction -- renderWidth follows the display only in full screen or
     * the player (lib/screen-utils.js:76).
     */
    setStageDisplaySize(width: number, height: number, immediate = false): void {
        this.displayWidth = width;
        this.displayHeight = height;
        if (this.canvas) {
            this.canvas.style.width = `${width}px`;
            this.canvas.style.height = `${height}px`;
        }
        /*
         * 缓冲跟着显示尺寸走，画面才清晰。
         *
         * 以前只有全屏才按显示尺寸绘制，平时一律按舞台格数（480×360）画完再由 CSS 拉
         * 到面板那么大 —— 舞台面板一放大就是一片糊。理由是拖分隔条时不想每帧重建缓冲，
         * 那用节流解决：连续变化时最多每 BUFFER_SETTLE_MS 跟一次，中间那几帧先用 CSS
         * 拉着，停手后最后再跟一次。
         *
         * 上限：高分屏乘上 devicePixelRatio 之后一条边别超过 8192 像素，超过就按比例
         * 缩一点，画布和帧缓冲都是这个尺寸，再大显存和 GPU 上限都吃不消。
         */
        const ratio = window.devicePixelRatio || 1;
        const fit = Math.min(1, STAGE_BUFFER_MAX_PX / (Math.max(width, height) * ratio));
        const bufferWidth = Math.max(1, Math.round(width * fit));
        const bufferHeight = Math.max(1, Math.round(height * fit));
        window.clearTimeout(this.bufferTimer);
        this.bufferTimer = 0;
        const since = performance.now() - this.bufferAppliedAt;
        if (immediate || since >= BUFFER_SETTLE_MS) {
            this.applyBufferSize(bufferWidth, bufferHeight);
            return;
        }
        this.bufferTimer = window.setTimeout(
            () => this.applyBufferSize(bufferWidth, bufferHeight),
            BUFFER_SETTLE_MS - since
        );
    }

    /** 真的去改绘制缓冲；尺寸没变就什么都不做。见 setStageDisplaySize。 */
    private applyBufferSize(bufferWidth: number, bufferHeight: number): void {
        // 浮动舞台在代码页可能折叠到几像素。只提升镜像所需的绘制精度，保留原来的布局和输入坐标。
        if (this.stagePreviews) {
            this.previewBuffer = [bufferWidth, bufferHeight];
            if (Math.max(bufferWidth, bufferHeight) < 540) {
                const ratio = 540 / Math.max(this.stageWidth, this.stageHeight);
                bufferWidth = Math.max(1, Math.round(this.stageWidth * ratio));
                bufferHeight = Math.max(1, Math.round(this.stageHeight * ratio));
            }
        }
        this.bufferTimer = 0;
        this.bufferAppliedAt = performance.now();
        // 进出全屏时显示尺寸可能不变（播放器一直是同一个尺寸），预算变了也要重算缓冲
        const budget = isStageFullscreen() || isPlayerOnly() ? PLAY_PIXEL_BUDGET : null;
        if (bufferWidth === this.bufferWidth && bufferHeight === this.bufferHeight) {
            if (budget !== this.pixelBudget) {
                this.pixelBudget = budget;
                this.redraw(() => {
                    this.renderer?.setPixelBudget?.(budget);
                    syncCanvasExtensionsToStage(this.vm);
                });
            }
            return;
        }
        this.bufferWidth = bufferWidth;
        this.bufferHeight = bufferHeight;
        this.pixelBudget = budget;
        this.redraw(() => {
            // 只记下预算，紧接着的 resize 按它算，省一次重建帧缓冲
            this.renderer?.setPixelBudget?.(budget, false);
            // resize takes CSS pixels and applies the device ratio (capped by the budget) itself.
            this.renderer?.resize?.(bufferWidth, bufferHeight);
            // 画笔层的倍数由渲染器自己跟；画布类扩展得我们推一把，见 canvasExtensionHq
            syncCanvasExtensionsToStage(this.vm);
        });
    }

    /**
     * 编辑器自己同步叫的那一下重画（挂上画布、改尺寸之后），连同它前面改尺寸那几步：
     * 出错只记下来，不往外抛。
     *
     * 这几处常常是在 React 的 layout effect 里同步调到的（舞台面板量尺寸、进全屏）。
     * 渲染器在这一下抛出来的错会一路冒到面板的错误边界，整个舞台面板换成「出错了」，
     * 全屏也进不去 —— 而这一帧画不出来，下一帧 VM 照样会再画。
     * @param before 重画之前要做的（改缓冲、改舞台尺寸：它们自己也会顺手画一帧）
     */
    private redraw(before?: () => void): void {
        try {
            before?.();
            this.renderer?.draw();
        } catch (error) {
            console.error('Redrawing the stage failed:', error);
        }
    }

    // 装载或编辑结束后分片准备下一次运行。绿旗、切作品、再次编辑都放弃旧游标。
    private installIdleCompiler(): void {
        if (typeof window.requestIdleCallback !== 'function') return;
        const runtime = this.vm.runtime;
        let timer: number | undefined;
        let idle: number | undefined;
        const cancel = () => {
            if (timer !== undefined) window.clearTimeout(timer);
            if (idle !== undefined) window.cancelIdleCallback(idle);
            timer = idle = undefined;
        };
        const schedule = () => {
            cancel();
            if (!runtime.compilerOptions.enabled || runtime.isPlayerOnly || runtime.threads.length) return;
            timer = window.setTimeout(() => {
                timer = undefined;
                const jobs = runtime.idleCompile();
                const step = (deadline: IdleDeadline) => {
                    idle = undefined;
                    const end = performance.now() + 3;
                    while (deadline.timeRemaining() >= 2 && performance.now() < end) {
                        if (jobs.next().done) return;
                    }
                    idle = window.requestIdleCallback(step);
                };
                idle = window.requestIdleCallback(step);
            }, 400);
        };
        this.vm.on('PROJECT_LOADING', cancel);
        runtime.on('PROJECT_START', cancel);
        runtime.on('PROJECT_LOADED', schedule);
        runtime.on('PROJECT_CHANGED', schedule);
        runtime.on('COMPILER_OPTIONS_CHANGED', schedule);
    }

    /**
     * Start stepping.  Idempotent: the panels do not coordinate.
     *
     * **不是舞台面板的事。** 以前只有 StagePanel 调它，于是关掉舞台就没人开始
     * stepping —— 而 `TARGETS_UPDATE` 是在 `_step()` 里发的（runtime 那边
     * `requestTargetsUpdate` 只置一个标志位，等下一次 step 才真的 emit）。
     * 结果是：舞台没开时，加造型、传素材、删素材，界面全都不刷新，看上去像是
     * 「上传没成功」。舞台只是众多面板里的一个，引擎的心跳不该由它决定。
     */
    start(): void {
        if (this.started) {
            return;
        }
        this.started = true;
        // Keys are the editor's, not any one panel's: a project reads them
        // whichever panel has focus.
        attachKeyboardInput();
        this.vm.start();
        this.vm.setCompatibilityMode(true);
    }

    /**
     * 运行作品。默认先切到入口场景（作品的「第一幕」）；`fromEntry: false`
     * 就从当前场景开始 —— 改到第三关时不必每次都从主菜单打过去。
     */
    greenFlag(options?: {fromEntry?: boolean}): void {
        // 主题的「点击绿旗」音效：这是用户按的那一下，作品自己跑完不算。
        playThemeSound('greenFlag');
        const run = ++this.flagRun;
        const skinIds = this.flagSkins(options?.fromEntry !== false);
        const load = skinIds.length ? this.renderer?.loadPictures?.(skinIds, {timeoutMs: FLAG_WAIT_MS}) : null;
        if (!load) {
            this.vm.greenFlag(options);
            return;
        }
        // 等的这一会儿里又按了绿旗或停止：以后来的那一下为准
        void load.catch(() => 0).then(() => {
            if (run === this.flagRun) this.vm.greenFlag(options);
        });
    }

    stopAll(): void {
        this.flagRun++;
        playThemeSound('stop');
        this.vm.stopAll();
        this.video?.suspend();
    }

    /**
     * 点绿旗时先转好的造型，按先后：看得见的角色现在穿的（含舞台背景）→ 它们往后几张 → 场上所有角色的其余造型。
     *
     * 编辑器里矢量造型用到才转成图片（打开快），作品一开始就换上的造型第一帧还是空的，开头闪一下（#563 的
     * 编辑器那一半）。播放器是开始前全部转好；编辑器只等 FLAG_WAIT_MS，大作品也不会点了没反应。
     */
    private flagSkins(fromEntry: boolean): number[] {
        const runtime = this.vm.runtime;
        const scenes = runtime.scenes;
        let targets: Any[] = runtime.targets.filter((t: Any) => t.isOriginal);
        if (fromEntry && scenes && scenes.entryId !== null && scenes.entryId !== scenes.currentId) {
            const entry = (scenes.scenes as Any[]).find(s => s.id === scenes.entryId);
            const entryTargets = entry ? scenes.targetsOfScene(entry) : [];
            if (entryTargets.length) targets = entryTargets;
        }
        const shown = targets.filter(t => t.isStage || t.visible);
        // 其余的造型也排上：开局的脚本常直接换到别的造型（马里奥只排前两档时开头还闪 6 帧，全排上 2 帧）。
        // 只在打开作品后的头几秒会等满时限，后台预加载转完之后已经没什么可等的。
        const now: number[] = [];
        const soon: number[] = [];
        const rest: number[] = [];
        const push = (list: number[], costume: Any) => {
            if (costume && typeof costume.skinId === 'number') list.push(costume.skinId);
        };
        for (const target of shown) {
            const costumes: Any[] = target.sprite?.costumes ?? [];
            const at = target.currentCostume ?? 0;
            push(now, costumes[at]);
            for (let k = 1; k <= FLAG_AHEAD && k < costumes.length; k++) push(soon, costumes[(at + k) % costumes.length]);
        }
        for (const target of targets) {
            for (const costume of target.sprite?.costumes ?? []) push(rest, costume);
        }
        return now.concat(soon, rest);
    }

    /**
     * 把舞台此刻的画面缩成一张小图（data URL），给场景缩略图和切换过渡用。
     *
     * WebGL 画布没开 preserveDrawingBuffer，所以必须在同一个任务里先画再读：
     * `draw()` 在不 dirty 时会直接返回，先把它标脏。舞台面板从没挂载过就没有
     * 渲染器，返回 null，调用方自己画占位。
     */
    /**
     * 作品封面：按舞台的比例拍，长边 480。写死 480×360 的话横屏、竖屏的作品封面会被压扁。
     */
    captureCover(): string | null {
        const w = this.stageWidth || STAGE_WIDTH;
        const h = this.stageHeight || STAGE_HEIGHT;
        const scale = 480 / Math.max(w, h);
        return this.captureStage(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), 'png', false, true);
    }

    /** 只读舞台镜像。沿用原画布、脚本和时钟；最后一个预览关闭后恢复离屏跳绘。 */
    previewStage(): {stream: MediaStream | null; release: () => void} | null {
        if (!this.canvas || !this.renderer) return null;
        if (++this.stagePreviews === 1) {
            if (this.bufferTimer) this.setStageDisplaySize(this.displayWidth, this.displayHeight, true);
            else this.applyBufferSize(this.bufferWidth, this.bufferHeight);
        }
        let stream: MediaStream | null = null;
        try {
            stream = this.canvas.captureStream?.(20) ?? null;
        } catch {
            // 宿主不支持捕获流时，保留快照所需的分辨率。
        }
        const first = requestAnimationFrame(() => {
            if (this.renderer) this.renderer.dirty = true;
            this.redraw();
        });
        let closed = false;
        return {stream, release: () => {
            if (closed) return;
            closed = true;
            cancelAnimationFrame(first);
            for (const track of stream?.getTracks() ?? []) track.stop();
            if (--this.stagePreviews === 0 && this.previewBuffer) {
                if (this.bufferTimer) this.setStageDisplaySize(this.displayWidth, this.displayHeight, true);
                else this.applyBufferSize(...this.previewBuffer);
                this.previewBuffer = null;
            }
        }};
    }

    /**
     * 舞台截图。
     *
     * @param layers 真：把扩展在舞台上另加的画布（Vapor 3D 一类与舞台画布并排的 `<canvas>`）
     *   按它们在屏幕上的位置叠到截图上。默认只拍舞台自己的画布（缩略图、版本历史等用）。
     *   只合成能同步读到像素的层：没开 preserveDrawingBuffer 的 WebGL 画布在渲染帧之外读到的
     *   可能是空的，这时那一层是空白，而不是报错。要截这种画布用 captureStageNextFrame。
     */
    captureStage(width: number, height: number, format: 'png' | 'jpeg' = 'jpeg', layers = false, hideCamera = false): string | null {
        if (!this.renderer || !this.canvas) {
            return null;
        }
        const camera = hideCamera ? this.vm.runtime.ioDevices?.video : null;
        const previousCameraVisibility = camera?._forceTransparentPreview;
        this.drawOffScreen = true;
        try {
            camera?.postData?.({forceTransparentPreview: true});
            this.renderer.dirty = true;
            this.renderer.draw();
            const off = document.createElement('canvas');
            off.width = width;
            off.height = height;
            const ctx = off.getContext('2d');
            if (!ctx) {
                return null;
            }
            if (!layers || !this.drawExtensionCanvases(ctx, width, height)) {
                ctx.drawImage(this.canvas, 0, 0, width, height);
            }
            return off.toDataURL(`image/${format}`, 0.8);
        } catch {
            return null;
        } finally {
            if (camera?.postData) {
                camera.postData({forceTransparentPreview: Boolean(previousCameraVisibility)});
                this.renderer.dirty = true;
                this.renderer.draw();
            }
            this.drawOffScreen = false;
        }
    }

    /**
     * 等到下一帧动画回调里再截（扩展画布一起）。
     *
     * 没开 preserveDrawingBuffer 的 WebGL 画布，渲染帧一结束内容就清掉了，帧外读到的是空的。
     * 扩展的绘制循环一般是 requestAnimationFrame：这里现在登记的回调排在它们下一帧那次之后，
     * 那时它们刚画完、还没交给屏幕，读得到。不走动画帧画的扩展（在积木执行里直接画）照旧读不到。
     */
    captureStageNextFrame(width: number, height: number, format: 'png' | 'jpeg' = 'jpeg'): Promise<string | null> {
        return new Promise(resolve => {
            let done = false;
            const shoot = (): void => {
                if (done) return;
                done = true;
                resolve(this.captureStage(width, height, format, true));
            };
            requestAnimationFrame(shoot);
            // 标签页在后台时动画帧不来，别让调用方一直等
            window.setTimeout(shoot, 500);
        });
    }

    /**
     * captureStage 的 layers：把舞台容器里可见的画布（连舞台自己）按层叠顺序画到 ctx 上。
     *
     * 位置：每张画布到「舞台」的变换，沿 offsetParent 链逐级累加偏移和 CSS 变换（transform 及单独的
     * translate / rotate / scale 属性，按 transform-origin），一直算到同时包住它和舞台的那个祖先为止。
     * 那个祖先以上的变换（手机播放器强制横屏的 rotate(90deg)）两边都有，相互抵消；画布自己、它和舞台
     * 之间那几层的缩放（addOverlay({scale: true}) 的 transform: scale(k)）都算进去。不用
     * getBoundingClientRect：转过的框是外接矩形，丢了方向。
     *
     * 顺序：按 CSS 的层叠上下文排。只有建立层叠上下文的祖先（定位且 z-index 不是 auto、透明度 < 1、
     * 有变换 / 滤镜、isolation 等）才自成一组，组内整体按它自己的 z 排；不建立的普通父元素透明，
     * 里面的画布直接拿自己的 z 跟外面比。同层同 z 按 DOM 先后。扩展画布可能压在舞台上，也可能垫在
     * 透明舞台下面（Vapor 3D 这类 3D 画布，反馈 #560）。
     *
     * 透明度沿祖先链相乘；为 0 的、display: none / visibility: hidden 的、量不出大小的都不画。
     * 舞台没摆进页面（量不出大小）时返回 false，由调用方只画舞台。
     */
    private drawExtensionCanvases(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
        const stage = this.canvas;
        const parent = stage?.parentElement;
        if (!stage || !parent || stage.offsetWidth < 1 || stage.offsetHeight < 1) {
            return false;
        }
        type Styled = CSSStyleDeclaration & {translate?: string; rotate?: string; scale?: string};
        /** 元素自身的 CSS 变换（含 transform-origin），作用在它的边框盒坐标上。 */
        const ownTransform = (style: Styled): DOMMatrix | null => {
            const parts: string[] = [];
            if (style.translate && style.translate !== 'none') parts.push(`translate(${style.translate.split(' ').join(', ')})`);
            if (style.rotate && style.rotate !== 'none') parts.push(`rotate(${style.rotate})`);
            if (style.scale && style.scale !== 'none') parts.push(`scale(${style.scale.split(' ').join(', ')})`);
            if (style.transform && style.transform !== 'none') parts.push(style.transform);
            if (!parts.length) return null;
            let m: DOMMatrix;
            try {
                m = new DOMMatrix(parts.join(' '));
            } catch {
                return null;
            }
            const [ox, oy] = style.transformOrigin.split(' ').map(v => Number.parseFloat(v) || 0);
            return new DOMMatrix().translate(ox, oy).multiply(m).translate(-ox, -oy);
        };
        /** el 的边框盒坐标 → stop 的坐标（stop 为 null 时是文档）。 */
        const toAncestor = (el: HTMLElement, stop: Element | null): DOMMatrix => {
            let m = new DOMMatrix();
            for (let node: HTMLElement | null = el; node && node !== stop;) {
                const own = ownTransform(window.getComputedStyle(node));
                if (own) m = own.multiply(m);
                const next = node.offsetParent as HTMLElement | null;
                const bx = next && next !== stop ? next.clientLeft : 0;
                const by = next && next !== stop ? next.clientTop : 0;
                m = new DOMMatrix().translate(node.offsetLeft + bx, node.offsetTop + by).multiply(m);
                node = next;
            }
            return m;
        };
        /** 沿 offsetParent 往上，第一个同时包住舞台的祖先。 */
        const commonStop = (el: HTMLElement): Element | null => {
            for (let node = el.offsetParent; node; node = (node as HTMLElement).offsetParent) {
                if (node.contains(stage)) return node;
            }
            return null;
        };
        /** 画布边框盒坐标 → 输出画布坐标。 */
        const toOutput = (el: HTMLElement): DOMMatrix => {
            const stop = commonStop(el);
            return new DOMMatrix().scale(width / stage.offsetWidth, height / stage.offsetHeight)
                .multiply(toAncestor(stage, stop).inverse()).multiply(toAncestor(el, stop));
        };

        const startsContext = (style: Styled, node: Element): boolean => {
            const positioned = style.position !== 'static';
            const zSet = style.zIndex !== 'auto';
            const parentDisplay = node.parentElement ? window.getComputedStyle(node.parentElement).display : '';
            return (positioned && zSet) || style.position === 'fixed' || style.position === 'sticky' ||
                (zSet && /flex|grid/.test(parentDisplay)) || Number.parseFloat(style.opacity) < 1 ||
                style.transform !== 'none' || (style.translate ?? 'none') !== 'none' ||
                (style.rotate ?? 'none') !== 'none' || (style.scale ?? 'none') !== 'none' ||
                style.filter !== 'none' || style.isolation === 'isolate' || style.mixBlendMode !== 'normal';
        };
        /** 在所属层叠上下文里的层级：负 z → 不定位的 → 定位 / z 为 0 的 → 正 z。 */
        const levelOf = (style: CSSStyleDeclaration, context: boolean): number => {
            const z = Number.parseInt(style.zIndex, 10);
            const lifted = style.position !== 'static' || context;
            if (Number.isFinite(z) && lifted) return z;
            return lifted ? 0 : -0.5;
        };
        interface Step { node: Element; z: number }
        interface Layer { el: HTMLCanvasElement; i: number; path: Step[]; alpha: number }
        const layers: Layer[] = [];
        const all = Array.from(parent.querySelectorAll('canvas'));
        if (!all.includes(stage)) {
            all.unshift(stage);
        }
        all.forEach((el, i) => {
            // 从画布往上走到舞台容器，记下途经的层叠上下文（外层在前）、透明度、是否藏起来
            const path: Step[] = [];
            let alpha = 1;
            let hidden = false;
            for (let node: Element | null = el; node && node !== parent; node = node.parentElement) {
                const style = window.getComputedStyle(node);
                if (style.display === 'none') hidden = true;
                const opacity = Number.parseFloat(style.opacity);
                alpha *= Number.isFinite(opacity) ? opacity : 1;
                const context = startsContext(style, node);
                if (node === el || context) path.unshift({node, z: levelOf(style, context)});
            }
            if (el !== stage && (hidden || alpha <= 0 || window.getComputedStyle(el).visibility === 'hidden')) return;
            layers.push({el, i, path, alpha});
        });
        /** 走到两条路径分开的那一层（同一个层叠上下文里），比各自代表的层级，再比 DOM 先后。 */
        const compare = (a: Layer, b: Layer): number => {
            let k = 0;
            while (k < a.path.length - 1 && k < b.path.length - 1 && a.path[k].node === b.path[k].node) k++;
            return (a.path[k].z - b.path[k].z) || (a.i - b.i);
        };
        for (const {el, alpha} of layers.sort(compare)) {
            if (el === stage) {
                ctx.drawImage(stage, 0, 0, width, height);
                continue;
            }
            if (el === this.dragCanvas || el.width < 1 || el.height < 1 || el.offsetWidth < 1 || el.offsetHeight < 1) {
                continue;
            }
            try {
                const m = toOutput(el);
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
                ctx.drawImage(el, 0, 0, el.offsetWidth, el.offsetHeight);
                ctx.restore();
            } catch {
                ctx.restore();
            }
        }
        return true;
    }

    /** Suspend the project where it stands.  Omit to toggle. */
    setPaused(paused?: boolean): boolean {
        return this.vm.setPaused(paused);
    }

    isPaused(): boolean {
        return this.vm.isPaused();
    }

    /**
     * Turn the compiler on or off.
     *
     * The VM carries TurboWarp's compiler -- scripts become JavaScript instead
     * of being walked block by block -- but ships with it switched off, so
     * nothing uses it unless the editor asks.  Off is the safer default while
     * the editor is young: a compiled script reports errors differently and
     * a few blocks behave subtly differently under it.
     */
    setCompiled(enabled: boolean): void {
        this.compiled = enabled;
        // warpTimer：编译产物里的「不刷新屏幕」循环也每 500ms 让一次（关着的话死循环会把
        // 整个页面挂死，连停止都点不了）；失控后 sequencer 会把它压到每帧 40ms。
        this.vm.setCompilerOptions({enabled, warpTimer: true});
        this.announceModes();
    }

    isCompiled(): boolean {
        return this.compiled;
    }

    /** Turbo mode: keep stepping without waiting for the screen to refresh. */
    setTurbo(enabled: boolean): void {
        this.turbo = enabled;
        this.vm.setTurboMode(enabled);
        this.announceModes();
    }

    isTurbo(): boolean {
        return this.turbo;
    }

    /**
     * Told when turbo or the compiler is switched.
     *
     * Two things show them -- the stage's bar and the settings -- and either
     * can switch them, so neither can hold its own copy: turning turbo on in
     * the settings would leave the bar saying it was off while the project ran
     * in turbo.
     */
    onModesChanged(fn: () => void): () => void {
        this.modeListeners.add(fn);
        return () => {
            this.modeListeners.delete(fn);
        };
    }

    private announceModes(): void {
        for (const listener of this.modeListeners) {
            listener();
        }
    }

    /**
     * Start fetching Gandi's official extension table, without waiting for it.
     *
     * A project that names an official extension by bare id needs the table
     * before that id can be resolved; the VM asks for it itself at install time
     * (installTargets -> needsGandiExtensionServices) and shares this download
     * if it is still in flight.  A project that uses no such extension never
     * waits on it, and a table that cannot be fetched no longer stops any
     * project from opening -- the extensions that needed it are reported as
     * missing instead.  See extensions/services.
     *
     * Synchronously, so that the service URLs are on the manager before the
     * project reaches deserialisation: needsGandiExtensionServices answers
     * "no" while the list is empty, and a host that checks extensions there
     * (CCW's player) then sees every official extension as unknown.  It used
     * to be a dynamic import, which lost that race once the load got faster.
     */
    private warmExtensionServices(): void {
        void loadExtensionServices(this.vm.extensionManager);
    }

    /**
     * 打开已有作品之前先回到 30 帧、关掉高清画布。
     *
     * 3.0 的新作品跑 60，但那是**新作品**的默认，不是编辑器的默认：原版 Scratch 和
     * Gandi 2 的作品是按 30 帧写的（「重复执行」里走十步就是每秒三百步），拿 60 跑
     * 它们所有速度都翻倍。旧的 3.0 作品把帧率设成 30 时也可能没有写 framerate。
     * 高清画布同理：新作品默认开着，别漏给没写这一项的老作品。
     *
     * VM 校验通过后才发出 PROJECT_LOADING 并清除当前作品，之后才解析新作品自己的
     * 配置。等到那时再复位：校验失败不会改动当前作品，被取代的加载也不会改动新作品。
     */
    private async loadWithDefaultSettings(
        input: ArrayBuffer | string,
        jsonFormatter?: (json: unknown) => void,
        options?: unknown,
    ): Promise<void> {
        const vm = this.vm;
        let loadId: unknown;
        const cleanup = (): void => {
            vm.off('PROJECT_LOADING', reset);
        };
        const reset = (): void => {
            cleanup();
            if (vm._projectProcessingUniqueId !== loadId) return;
            vm.setFramerate(LEGACY_FRAMERATE);
            this.renderer?.setUseHighQualityRender(false);
        };
        vm.on('PROJECT_LOADING', reset);
        try {
            const loading = vm.loadProject(input, jsonFormatter, options);
            loadId = vm._projectProcessingUniqueId;
            await loading;
        } finally {
            cleanup();
        }
    }

    async loadProject(data: ArrayBuffer | string, options?: {
        signal: AbortSignal;
        confirmExtensionsCallBack: (entries: Array<{id: string; url?: string}>) => Promise<void>;
        checkProject: (json: unknown) => void;
    }): Promise<void> {
        this.warmExtensionServices();
        // 素材先要起来，VM 校验、反序列化的那一秒多网络不闲着，见 vm/prefetch
        const prefetch = await prefetchProjectAssets(data, this.storage);
        try {
            options?.signal.throwIfAborted();
            const loading = this.loadWithDefaultSettings(prefetch.input, options?.checkProject, options);
            const loadId = this.vm._projectProcessingUniqueId;
            await loading;
            options?.signal.throwIfAborted();
            if (this.vm._projectProcessingUniqueId !== loadId) throw new Error('Project load was superseded');
        } finally {
            prefetch.release();
        }
        this.adoptProjectStageSize();
        this.noticeAutoRenamed();
        this.noticeRepairs();
        this.start();
    }

    /**
     * 作品里有修得好的坏数据（变量值存成了空、注释超长、坐标不是数…），VM 读的时候已经修了
     * （packages/vm/src/serialization/repair-project.js）。说一声：用户该知道作品动过，存一次就好了。
     */
    private noticeRepairs(): void {
        const repairs = this.vm.takeProjectRepairs?.() ?? [];
        if (repairs.length > 0) {
            console.warn('[gandi3] 打开作品时自动修复了这些地方', repairs);
            toast.warn(i18nT('作品里有 {n} 处数据损坏，已自动修复，保存一次即可', {n: repairs.length}), {life: 8000});
        }
    }

    /**
     * 打开作品时有素材因为重名被 VM 自动改了名，就说一声。
     *
     * 2.0 允许不同文件夹里有同名素材，3.0 运行时按名字查找（「切换造型为 X」），名字必须在角色内唯一，
     * 所以不放开重名；但静悄悄改名会让用户以为素材坏了（#186）。
     */
    private noticeAutoRenamed(): void {
        const n = this.vm.runtime.takeAutoRenamedAssets?.() ?? 0;
        if (n > 0) {
            toast.warn(i18nT('{n} 个素材因重名已自动改名', {n}));
        }
    }

    /**
     * 2.0 的屏幕比例存在平台的作品信息里，不在 sb3 里；打开这种作品只能从内容猜：
     * 背景造型的宽高比（16:9 的作品背景多半画成 640×360 或更宽），实在没有背景就看
     * 角色一开始是不是摆在 x 240 之外。作品自己带尺寸（gandi.stage，或 TurboWarp 的
     * 配置注释）就不猜。3.0 存出去的作品都带 gandi.stage，见 sb3.js。
     */
    private adoptProjectStageSize(): void {
        const rt = this.vm.runtime;
        const want = inferStageSize(rt);
        if (!want) return;
        if (want.width !== this.stageWidth || want.height !== this.stageHeight) {
            this.setStageSize(want.width, want.height);
        }
    }

    /** An empty project, so the editor has something to show on first run. */
    async loadEmpty(options: {preinstall?: boolean} = {}): Promise<void> {
        await this.vm.loadProject(emptyProject());
        this.vm.setFramerate(NEW_PROJECT_FRAMERATE);
        this.applyNewProjectDefaults();
        if (options.preinstall !== false) {
            await this.installPreinstalledExtensions();
        }
        this.start();
    }

    /**
     * 装设置里选的「新作品预装扩展」（#231）。
     *
     * 只在新建 / 首次空作品里调，打开已有作品不会走到这里。装不上不能挡住新建：每个扩展各自
     * 带超时，失败的汇总成一条提示，作品照常建好。
     */
    private async installPreinstalledExtensions(): Promise<void> {
        const ids = getSettings().newProjectExtensions;
        if (!ids.length) {
            return;
        }
        const failed: string[] = [];
        try {
            // 扩展库模块反过来依赖 engine，只能用到时再 import
            const {getExtensionLibraryState, install} = await import('@/extensions/library');
            const withTimeout = <T>(work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
                const timer = window.setTimeout(() => reject(new Error('timeout')), PREINSTALL_TIMEOUT_MS);
                work.then(v => { window.clearTimeout(timer); resolve(v); },
                    e => { window.clearTimeout(timer); reject(e); });
            });
            const {entries} = await withTimeout(getExtensionLibraryState()).catch(() => ({entries: []}));
            await Promise.all(ids.map(async id => {
                const entry = entries.find(e => e.id === id);
                try {
                    if (!entry) {
                        throw new Error('missing');
                    }
                    await withTimeout(install(entry));
                } catch {
                    failed.push(entry ? i18nT(entry.name) : id);
                }
            }));
        } catch {
            failed.splice(0, failed.length, ...ids);
        }
        if (failed.length) {
            toast.warn(i18nT('{n} 个预装扩展安装失败：{names}', {n: failed.length, names: failed.join('、')}));
        }
    }

    /**
     * 新作品的初值里跟着编辑器偏好走的那几项。现在只有「原版增强」：用户在设置里选了
     * 新作品默认开启，就开；存档时写进作品，换台机器打开还是开着。
     */
    private applyNewProjectDefaults(): void {
        if (getSettings().enhancedBlocksByDefault) {
            this.vm.runtime.setEnhancedBlocks?.(true);
        }
        this.renderer?.setUseHighQualityRender(true);
    }

    /**
     * Tell the VM what language the editor is in.
     *
     * An extension writes its blocks through format-message, and until the VM
     * is told otherwise format-message answers in English -- so an editor in
     * Chinese grew an English category the moment an extension was added.
     * Two things depend on this: the built-in extensions, whose translations
     * are the ones handed over here, and the extensions loaded from a URL,
     * which translate themselves through Scratch.translate and only need to
     * know which language to pick.
     *
     * The translations are fetched when they are wanted rather than imported:
     * the bundle carries all eighty languages, and English needs none of it.
     */
    async setLocale(locale: string): Promise<void> {
        let messages = {};
        if (locale !== 'en') {
            try {
                const bundle = await import('scratch-l10n/locales/extensions-msgs.js');
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const all = ((bundle as any).default ?? bundle) as Record<string, object>;
                messages = all[locale] ?? {};
            } catch {
                // Without them the extensions read in English, which is what
                // they did before; nothing else depends on this.
            }
            /*
             * VM 自己写的那几句界面文案（扩展声明了 docsURI 时积木栏顶上的「查看文档」按钮，
             * 见 runtime.js 的 gui.extensionLibrary.button.openDocs）。它们在 scratch-gui
             * 的语言包里，scratch-l10n 的扩展包里没有，所以不补就永远是英文
             * 「Open Documentation」。2.0 里是中文。
             */
            messages = {...messages, 'gui.extensionLibrary.button.openDocs': i18nT('查看文档')};
        }
        // Blocks already loaded are rebuilt with the new text.
        await this.vm.setLocale(locale, messages);
    }

    /**
     * Open a .sb3.  The VM reads the archive itself; the only thing that has
     * to happen here is stopping whatever the last project was doing.
     */
    async openFile(file: File): Promise<void> {
        this.vm.stopAll();
        this.warmExtensionServices();
        const buffer = await file.arrayBuffer();
        // A project with a thousand costumes takes half a minute to decode.
        // The VM can install the project first and fetch the artwork behind it,
        // which is what makes a big one open at once instead of appearing to
        // hang; 2.0 offers the same thing as a setting.
        this.vm.asyncLoadingProjectAssetsSupported = getSettings().asyncAssets;
        await this.loadWithDefaultSettings(buffer);
        this.noticeAutoRenamed();
        this.noticeRepairs();
        this.start();
    }

    /**
     * How far along the assets of a project being opened are.
     *
     * Two events, because the VM counts in two different places: the ordinary
     * path announces LOAD_ASSETS_PROGRESS with a running {loaded, total} as
     * each costume and sound is read, and the non-blocking path announces
     * ASSET_PROGRESS with a pair of numbers while it fills them in afterwards.
     */
    onAssetProgress(fn: (loaded: number, total: number) => void): () => void {
        const onLoad = (data: {loaded?: number; total?: number}): void =>
            fn(data?.loaded ?? 0, data?.total ?? 0);
        const onAsset = (loaded: number, total: number): void => fn(loaded, total);
        this.vm.on('LOAD_ASSETS_PROGRESS', onLoad);
        this.vm.on('ASSET_PROGRESS', onAsset);
        return () => {
            this.vm.off('LOAD_ASSETS_PROGRESS', onLoad);
            this.vm.off('ASSET_PROGRESS', onAsset);
        };
    }

    /** Throw the project away and start again with an empty stage. */
    async newProject(options: {preinstall?: boolean} = {}): Promise<void> {
        this.vm.stopAll();
        await this.vm.loadProject(emptyProject());
        // 新作品 60 帧。存出去时会写进作品自己的配置里，换台机器打开还是 60。
        this.vm.setFramerate(NEW_PROJECT_FRAMERATE);
        this.applyNewProjectDefaults();
        // 协作进房间也走这里，但内容由文档来建，不能先塞扩展（preinstall: false）
        if (options.preinstall !== false) {
            await this.installPreinstalledExtensions();
        }
        this.start();
    }

    /**
     * The project as an .sb3, ready to be written to disk.
     *
     * saveProjectSb3 gives a Blob; naming it and handing it to the browser is
     * the editor's part.
     */
    async snapshotProject(beforeSerialize?: () => void): Promise<Blob> {
        // Applies only valid segments; the lazy bridge rechecks permissions and preserves drafts.
        flushCodeDocs();
        if (this.vm.runtime.getTargetForStage()) {
            this.vm.storeProjectOptions();
        }
        // 写舞台配置注释本身会发 PROJECT_CHANGED；按「存过没有」记账的人在这之后取版本。
        beforeSerialize?.();
        return this.vm.saveProjectSb3();
    }

    /**
     * 和 snapshotProject 同一份内容，但不打 zip：文件名 → 字节（project.json 加各个素材）。
     * 版本历史按文件存，素材在各版本之间共用（history/local.ts）。返回的素材字节是 VM 内部那一份，别改。
     */
    async snapshotFiles(beforeSerialize?: () => void): Promise<Record<string, Uint8Array>> {
        flushCodeDocs();
        if (this.vm.runtime.getTargetForStage()) {
            this.vm.storeProjectOptions();
        }
        beforeSerialize?.();
        await this.vm.runtime.scenes?.prepareCollaborativeAssets?.();
        return this.vm.saveProjectSb3DontZip();
    }

    async saveToFile(name: string, beforeSerialize?: () => void): Promise<void> {
        if (!allowTakeOut()) {
            return;
        }
        // Do not export the previous costume during the editor's debounce window.
        flushEditors();
        // How big the stage is belongs to the project, not to this editor: a
        // project drawn for a wide stage is the wrong shape on any other, and
        // whoever opens it next -- another machine, another editor -- has no
        // other way to know.  The VM keeps it in a comment on the stage and
        // reads it back on load; it just has to be asked to write it.  It puts
        // that comment on the stage, so there has to be one.
        const blob = await this.snapshotProject(beforeSerialize);
        const filename = `${name || i18nT('作品')}.sb3`;
        const hostSaveFile = clientBridge()?.saveFile;
        if (hostSaveFile) {
            const saved = await hostSaveFile({
                name: filename,
                bytes: await blob.arrayBuffer(),
                mime: 'application/x.scratch.sb3'
            });
            if (saved) playThemeSound('save');
            return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        playThemeSound('save');
        // Both the link and the blob url are kept for a moment: Chrome cancels
        // a blob download whose anchor is taken out from under it before the
        // download has actually started.
        window.setTimeout(() => {
            link.remove();
            URL.revokeObjectURL(url);
        }, 10000);
    }

    /** 宿主的账号、作品变了：重新设一次 ccwAPI，扩展收到 CCWAPI_CHANGED 会重新读用户和作品编号。 */
    refreshHostContext(): void {
        this.vm.setCCWAPI(makeCcwAPI(this.vm));
        // 「用户名」积木：登录、切号后宿主会再通知一次，只认最后一次问到的
        const asked = ++this.usernameEpoch;
        void hostUsername().then(username => {
            if (asked === this.usernameEpoch) this.vm.postIOData('userData', {username});
        });
    }
    private usernameEpoch = 0;

    setEditingTarget(id: string): void {
        this.vm.setEditingTarget(id);
    }

    dispose(): void {
        this.vm.stopAll();
        this.video?.dispose();
        this.video = null;
    }
}

/**
 * What a new project is: one stage and one sprite.  Written out rather than
 * fetched, so the editor opens with no network at all -- which is only true
 * because both their costumes are carried too; see vm/builtin.
 *
 * 是个函数不是常量：里面的名字（「角色1」「造型1」）要按**新建那一刻**的语言取，
 * 写成模块级常量的话它在 import 时就定死了，换成英文界面再新建，角色还叫「角色1」。
 * 名字定下来之后就是作品里的数据，换语言不会再动它 —— 那是用户的东西。
 */
/** 和 vm/tree 的 DEFAULT_FOLDERS 同一个约定；不从那里引，它反过来引这个文件。 */
const DEFAULT_FOLDERS = ['造型', '声音']; // @i18n-ignore
/** 舞台的那两个，同 vm/tree 的 STAGE_DEFAULT_FOLDERS（同样不能从那里引）。 */
const STAGE_FOLDERS = ['背景', '声音']; // @i18n-ignore

/** 新作品的舞台尺寸：16:9。 */
const NEW_PROJECT_STAGE = {width: 640, height: 360};

const emptyProject = (): string => JSON.stringify({
    targets: [
        {
            isStage: true,
            name: 'Stage',
            variables: {},
            lists: {},
            broadcasts: {},
            blocks: {},
            comments: {},
            currentCostume: 0,
            // 和角色对称：默认背景放在「背景」文件夹里，不散在舞台根下。还没有声音，所以「声音」先不建，
            // 记成「等第一次加声音时再建」（autoFolders，见 scratch-vm 的 util/folder-tree）。
            gandi: {folders: [STAGE_FOLDERS[0]], autoFolders: ['sound']},
            costumes: [{...DEFAULT_BACKDROP, name: i18nT(DEFAULT_BACKDROP.name), folder: STAGE_FOLDERS[0]}],
            sounds: [],
            volume: 100,
            layerOrder: 0,
            tempo: 60,
            videoTransparency: 50,
            videoState: 'on',
            textToSpeechLanguage: null
        },
        {
            ...DEFAULT_SPRITE,
            name: i18nT(DEFAULT_SPRITE.name),
            // 和新建角色一样：造型放在「造型」文件夹里；没有声音，「声音」等第一次加声音时再建。
            gandi: {folders: [DEFAULT_FOLDERS[0]], autoFolders: ['sound']},
            costumes: DEFAULT_SPRITE.costumes.map(
                c => ({...c, name: i18nT(c.name), folder: DEFAULT_FOLDERS[0]})
            )
        }
    ],
    // 已经是新的文件夹格式，载入时不走旧作品迁移。
    // 新作品默认 16:9：写成作品自带的尺寸（同 sb3 存出去的 gandi.stage），装载时 VM 照它设舞台，
    // 不会沿用上一个作品留下的尺寸，也不会被 adoptProjectStageSize 按空白背景猜成 4:3。
    gandi: {treeVersion: 2, stage: {width: NEW_PROJECT_STAGE.width, height: NEW_PROJECT_STAGE.height}},
    monitors: [],
    extensions: [],
    meta: {semver: '3.0.0', vm: '1.0.0', agent: 'Gandi 3.0'}
});

export const engine = new Engine();

/**
 * 按 id 找一个角色，**在场的和休眠的都找得到**。
 *
 * `runtime.getTargetById` 只翻 `runtime.targets`，也就是「在场上的」。编辑场景可以是
 * 休眠的（积木把舞台切走了、它一直没跑过），它的角色一个都不在那张表里，可积木、造型、
 * 声音都在 target 上 —— 编辑器要的是这一个。
 *
 * 只给编辑器用。运行期的查找（监视器、克隆、扩展）问的是「在场上的」，那条路不能改。
 * @param targetId 角色 id
 * @returns 角色；找不到是 null
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const targetById = (targetId: string | null | undefined): any => {
    if (!targetId) {
        return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const runtime = engine.vm.runtime as any;
    return runtime?.scenes?.getTargetInAnyScene?.(targetId) ??
        runtime?.getTargetById?.(targetId) ??
        null;
};

/** The stage's size in project units, kept current as it changes. */
export const useStageSize = (): {width: number; height: number} => {
    const [size, setSize] = useState({width: engine.stageWidth, height: engine.stageHeight});
    useEffect(() => engine.onStageSizeChanged(
        (width, height) => setSize({width, height})
    ), []);
    return size;
};

export type {Engine};
