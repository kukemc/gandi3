import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {STAGE_BUFFER_MAX_PX, engine, useStageSize} from '@/vm/engine';
import {toast} from '@/ui/toast';
import {
    getSettings, ratioFor, setSetting, stageSizeFrom, useSettings
} from '@/settings';
import {setStageFullscreen} from '@/stage/fullscreen';
import {isActive as pipActive, onChanged as onPipChanged, exit as exitPip} from '@/stage/pictureInPicture';
import {isLeased, onLeaseChanged} from '@/stage/stageLease';
import {
    deviceRatio, getStageScale, getStageZoom, isPixelAligned, onStageZoomChanged, reportStageScale,
    resolveScale, setStageZoom, stepScale, type StageZoom as StageZoomChoice
} from '@/stage/stageZoom';
import {t} from '@/i18n';
import StageControls from '@/ui/StageControls';
import {registerCommand} from '@/ui/keymap';
import MonitorLayer from '@/stage/MonitorLayer';
import Question from '@/stage/Question';
import TouchControls from '@/input/TouchControls';
import KeySettings from '@/input/KeySettings';
import TargetHighlight from '@/stage/TargetHighlight';
import {StageOverlay} from '@/engine/StageOverlay';
import {useFloatMode} from '@/dock/floatMode';
import {useDock} from '@/dock/DockContext';
import {
    getDetachedSessionForPanel, setDetachedFullscreen, shouldPreserveFloatSize, useTearOffVersion
} from '@/dock/tearOff';
import {pointerHeld} from '@/blocks/dragState';
import {createSpriteFrom} from '@/library/library';
import {hasLibraryType, libEntryIdsOf, newSpriteHint, readLibraryDrop} from '@/library/dnd';
import './panels.css';

/**
 * 切场景时盖在舞台上的那张旧画面。
 *
 * 切换本身是一帧完成的：旧场景的 drawable 全部销毁、新场景的建起来，画布上就是
 * 硬切。编辑器里点卡片切过去，硬切看着像闪了一下 —— 所以在切之前把舞台抓成一张
 * 图盖住画布，等新场景画出第一帧再把图淡掉。只对编辑器发起的切换这么做：脚本切
 * 场景是作品自己的节奏，作者要的就是那一帧硬切。
 */
interface Crossfade {
    src: string;
    fading: boolean;
}

/** 淡出过渡的长度（和 panels.css 里 `.stage-crossfade` 一致）加一点余量。 */
const CROSSFADE_FALLBACK_MS = 600;

/**
 * 等新场景第一帧的上限。
 *
 * 正常路径是等运行时的 `AFTER_EXECUTE`（那一步之后画布才画新场景），但暂停时
 * `_step` 直接返回、不发这个事件 —— 暂停着切场景不该把旧画面永远糊在舞台上。
 */
const FIRST_FRAME_TIMEOUT_MS = 250;

/**
 * The stage keeps its 4:3 shape inside whatever the panel gives it.
 *
 * The canvas' backing store stays at the project's own resolution and CSS
 * scales it, rather than resizing the drawing buffer to match the panel.
 * Resizing a WebGL buffer on every divider drag would rebuild the renderer's
 * textures each frame; scaling costs nothing and looks the same.
 */
/**
 * 上一次量到的「第几次换内置布局 + 舞台比例」，null 是刚打开编辑器。见 fitHeight。
 *
 * 放在模块里：舞台从浮窗换到停靠是重新挂载，记在组件里就分不出刚才发生过什么。
 */
let fitSnap: string | null = null;

/** 缩成小窗时只有画面：不看倍率，照旧铺满（见 fit 里 mini 那一行）。 */
const FIT_ONLY: StageZoomChoice = {mode: 'fit', scale: 1, pixelAlign: false};

/** 滚轮攒够这么多才走一格：鼠标一格是 100，触控板捏合是一串小数字。 */
const WHEEL_STEP = 50;

/** 缩放时让指针底下那一点留在原处（见 fit 的末尾）。 */
interface ZoomAnchor {
    clientX: number;
    clientY: number;
    /** 那一点在画面上的比例位置（0 到 1）。 */
    u: number;
    v: number;
}

/**
 * 滚轮 / 快捷键的一步：停在整数倍，开了像素对齐就停在整数个屏幕像素。
 * 画中画和借出去的舞台不归这块面板管（见 fit 开头）。
 * @param direction 1 放大，-1 缩小
 */
const stepZoom = (direction: 1 | -1): void => {
    if (pipActive() || isLeased()) {
        return;
    }
    const zoom = getStageZoom();
    setStageZoom({
        mode: 'manual',
        scale: stepScale(
            getStageScale(), direction, deviceRatio(),
            {width: engine.stageWidth, height: engine.stageHeight},
            zoom.pixelAlign, STAGE_BUFFER_MAX_PX
        )
    });
};

const StagePanel: React.FC = () => {
    const holder = useRef<HTMLDivElement>(null);
    const stack = useRef<HTMLDivElement>(null);
    // Full screen covers the whole panel, controls and all: a stage with no way
    // to stop it and no way back out is not a stage anyone wants to be in.
    const panel = useRef<HTMLDivElement>(null);
    const [turbo, setTurbo] = useState(() => engine.isTurbo());
    // Monitors are drawn in stage coordinates and scaled with the stage, so the
    // layer over the canvas needs to know how big the canvas is being shown.
    const [scale, setScale] = useState(1);
    /** 缩放怎么定（适应窗口 / 整数倍 / 手动倍率、像素对齐），存在 stage/stageZoom 里。 */
    const [zoom, setZoom] = useState(getStageZoom);
    useEffect(() => onStageZoomChanged(() => setZoom(getStageZoom())), []);
    /*
     * fit 读的是这份最新的选择，而不是把 zoom 写进量尺寸那段的依赖里：
     * 那样每改一次倍率都要把观察器、浮窗高度那套防抖状态重新起一遍。
     * 改了选择面板会重渲，「每次重画完都再量一次」那段自然会带着新的倍率再量。
     */
    const zoomNow = useRef(zoom);
    zoomNow.current = zoom;
    /** 滚轮 / 快捷键刚按下去时指针底下那一点，等画面重画完把它挪回原处。 */
    const anchor = useRef<ZoomAnchor | null>(null);
    const stage = useStageSize();
    const settings = useSettings();
    const [fullscreen, setFullscreen] = useState(false);
    useTearOffVersion();
    const detachedStage = getDetachedSessionForPanel('stage');
    const isFullscreen = detachedStage ? detachedStage.fullscreen : fullscreen;
    const wasFullscreen = useRef(false);
    /*
     * 缩成小窗时只留画面，那排按钮不画（见 dock/floatMode.ts）。
     *
     * 全屏时不管外面是什么都得画：退出全屏的按钮就在那排里，藏了就出不来了。
     *
     * 算在这儿而不是渲染的地方：下面量尺寸那段要拿它当依赖 —— 少了这排 47px
     * 高的按钮，画面能占的地方就变了，而这件事是 React 在这次提交里就知道的。
     */
    const mini = useFloatMode() === 'mini' && !isFullscreen;
    const [crossfade, setCrossfade] = useState<Crossfade | null>(null);
    /** 资源库的一张图正拖在舞台上：浮标「用「X」新建角色」亮着（存的是浮标文案）。 */
    const [libOver, setLibOver] = useState<string | null>(null);

    /*
     * 资源库的图片拖到舞台上 = 在落点新建一个角色。
     *
     * 挂在 `.stage-stack` 上而不是画布上：画布是引擎的，会被 mountStage 搬来搬去，
     * 挂在它身上的监听会丢。坐标换算照 stageInput.ts 的 toScratch：画布像素 →
     * 舞台坐标，中心是原点，y 向上为正（所以要取反）。
     */
    const dropAt = (e: React.DragEvent, entryIds: string[]): void => {
        const box = e.currentTarget.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) {
            for (const id of entryIds) {
                void createSpriteFrom(id);
            }
            return;
        }
        const native: [number, number] = engine.vm.renderer?.getNativeSize?.()
            ?? [engine.stageWidth, engine.stageHeight];
        const x = (native[0] / box.width) * (e.clientX - box.left - (box.width / 2));
        const y = -((native[1] / box.height) * (e.clientY - box.top - (box.height / 2)));
        // 多选时一张图一个角色，各自错开一点 —— 全落在同一点上会叠成一坨，看不出
        // 建了几个，也拖不开。
        entryIds.forEach((id, i) => {
            void createSpriteFrom(id, {x: Math.round(x) + (i * 16), y: Math.round(y) - (i * 16)});
        });
    };
    /*
     * 画布缓冲此刻有多少像素。
     *
     * 抓帧要按缓冲的尺寸抓，而不是按舞台的逻辑尺寸：平时两者相等，全屏时缓冲
     * 跟着显示尺寸走（见 Engine.setStageDisplaySize 的 sharp），按 480 抓一张
     * 再拉到整个屏幕就糊了。引擎没有公开这个数，但它正是这里 fit() 里算出来
     * 交给引擎的那个，所以自己记一份。
     */
    const bufferSize = useRef({width: stage.width, height: stage.height});
    /** 重新量一次舞台该画多大；装好之后每次重渲染都会被叫一遍，见下面。 */
    const refit = useRef<(() => void) | null>(null);
    const dock = useDock();
    const dockNow = useRef(dock);
    dockNow.current = dock;
    /** 上一次按「宽度 + 舞台比例」收过高度的那个签名，见 fit 里的 fitHeight。 */
    const fitSig = useRef('');
    const fitTimer = useRef(0);

    /*
     * Full screen covers the window from inside the page, as 2.0 does, rather
     * than asking the browser for it.
     *
     * The browser's full screen leaves the page laid out for a window it no
     * longer fills: the panel keeps the few hundred pixels the layout gave it,
     * and the stage inside it is scaled up from there -- which is why it came
     * out soft.  Covering the window instead means the stage is measured at the
     * size it is actually shown, and can be drawn at it.
     *
     * The cost is that Escape is ours to handle; the browser only offers it for
     * its own full screen.
     *
     * 布局副作用，而且要排在下面量尺寸那段之前：根元素上的标记（data-stage-full）把浮窗的
     * 毛玻璃摘掉，全屏层才铺得满窗口（见 theme.css）。放在普通副作用里，量尺寸那段先跑，
     * 量到的还是被浮窗关住的那块，画布按浮窗大小定下来，要等 ResizeObserver 再量一次才对。
     */
    useLayoutEffect(() => {
        setStageFullscreen(isFullscreen);
        if (!isFullscreen) {
            return;
        }
        /*
         * 全屏是在玩作品，键盘归作品：进来时把焦点放回页面本身。焦点留在别处（刚点过
         * 的按钮、角色列表、搜索框）的话，按键落在那个元素上，舞台的键盘收不到。
         */
        const targetWin = detachedStage && !detachedStage.popup.closed ? detachedStage.popup : window;
        (targetWin.document.activeElement as HTMLElement | null)?.blur?.();
        /*
         * 积木上正开着的输入框、下拉和旁边的推荐浮层挂在 document 上，会盖在全屏舞台
         * 上面。按正常路径提交并收掉。
         */
        const blockly = (window as unknown as {Blockly?: {
            WidgetDiv?: {hide?: () => void};
            DropDownDiv?: {hideWithoutAnimation?: () => void};
        }}).Blockly;
        blockly?.WidgetDiv?.hide?.();
        blockly?.DropDownDiv?.hideWithoutAnimation?.();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                if (detachedStage) {
                    setDetachedFullscreen(detachedStage.windowId, false);
                } else {
                    setFullscreen(false);
                }
            }
        };
        targetWin.addEventListener('keydown', onKey);
        return () => targetWin.removeEventListener('keydown', onKey);
    }, [isFullscreen, detachedStage]);

    // Leaving the mode behind on the way out matters: the stage's input asks it
    // whether a sprite may be dragged.
    useEffect(() => () => setStageFullscreen(false), []);

    const toggleFullscreen = (): void => {
        if (detachedStage) {
            setDetachedFullscreen(detachedStage.windowId, !detachedStage.fullscreen);
            return;
        }
        setFullscreen(on => !on);
    };

    /*
     * The stage's shape follows the project, and the setting follows the stage.
     *
     * A project records how big its stage is, and opening one is being handed a
     * stage that size -- 2.0 switches to it, and a project drawn for a wide
     * stage looks wrong on any other.  So the engine is told the setting only
     * when the setting is what changed; when the project changes it, the
     * setting is brought into line instead, and the ratio buttons show what is
     * really on screen.
     */
    const wantedRatio = useRef<string | null>(null);
    useEffect(() => {
        /*
         * 固定尺寸才由设置直接说了算。
         *
         * 动态的三种要等面板量出来，交给下面那个 ResizeObserver —— 在这儿按基准
         * 尺寸先设一次的话，面板一量完又改一次，开局会闪一下。
         */
        if (settings.stageSizing !== 'fixed') {
            return;
        }
        const key = `${settings.stageWidth}x${settings.stageHeight}`;
        // Except on the first pass: a setting kept from last time is a stage
        // shape the engine has not been told about yet.
        if (wantedRatio.current === key) {
            return;
        }
        wantedRatio.current = key;
        engine.setStageSize(settings.stageWidth, settings.stageHeight);
    }, [settings.stageSizing, settings.stageWidth, settings.stageHeight]);
    useEffect(() => engine.onStageSizeChanged((width, height) => {
        wantedRatio.current = `${width}x${height}`;
        /*
         * 作品自带的舞台尺寸要落回设置里，按钮才跟屏幕上一致。
         *
         * 动态模式下不回写：那时候尺寸是跟着面板算出来的，写回去等于把基准也改了，
         * 面板一拖就越滚越偏。
         */
        if (getSettings().stageSizing !== 'fixed') {
            return;
        }
        setSetting('stageWidth', width);
        setSetting('stageHeight', height);
        const ratio = ratioFor(width, height);
        if (ratio) {
            setSetting('stageRatio', ratio);
        }
    }), []);
    const [compiled, setCompiled] = useState(() => engine.isCompiled());

    // Both modes can also be switched from the settings, so the bar follows
    // the engine rather than remembering what it last did itself.
    useEffect(() => engine.onModesChanged(() => {
        setTurbo(engine.isTurbo());
        setCompiled(engine.isCompiled());
    }), []);

    /*
      * 舞台在画中画里的时候，这块面板不要去抢画布。
      *
      * 抢了就等于把它从画中画窗口里搬回来 —— 画中画窗口会剩一个空壳，而这边又多了
      * 一块本来说好让出去的画面。
      */
    const [inPip, setInPip] = useState(pipActive());
    useEffect(() => onPipChanged(setInPip), []);
    // 舞台借给了装配编辑器（在真实舞台上摆灯、摆粒子），和画中画一样这里只留一句话
    const [leased, setLeased] = useState(isLeased());
    useEffect(() => onLeaseChanged(setLeased), []);

    /*
     * 舞台画面停了（浏览器收走了 WebGL 上下文）。一般一两秒就恢复，那种不必惊动人；
     * 过了几秒还没回来，就说清楚：画面停了，作品还在跑。
     */
    const [renderLost, setRenderLost] = useState(false);
    useEffect(() => {
        let timer = 0;
        const off = engine.onRenderLostChanged(lost => {
            window.clearTimeout(timer);
            if (lost) {
                timer = window.setTimeout(() => setRenderLost(true), 3000);
            } else {
                setRenderLost(false);
            }
        });
        return () => {
            window.clearTimeout(timer);
            off();
        };
    }, []);

    // The canvas is the engine's, and is moved here rather than made here;
    // see Engine.mountStage.
    useEffect(() => {
        if (stack.current && !inPip && !leased) {
            engine.mountStage(stack.current);
            engine.start();
        }
    });

    // 舞台在主窗口与独立子窗口之间跨文档迁移时，canvas.parentNode 未变，mountStage 不会重绘，
    // 但 WebView2 跨文档合成器会清空 WebGL 帧缓冲（preserveDrawingBuffer: false）。
    // 切换后立即补画一帧，并在目标窗口下一帧再补画一次，避免暂停状态下画面消失。
    const detachedToken = detachedStage?.token ?? null;
    useEffect(() => {
        if (!stack.current || inPip || leased) {
            return undefined;
        }
        const redraw = (): void => {
            try {
                const r = engine.vm.renderer as {dirty?: boolean; draw?: () => void} | undefined;
                if (r) {
                    // RenderWebGL.draw() 在 dirty 为 false 时会直接早退；跨文档迁移清空了
                    // WebGL swapchain，必须显式标脏才会真正重画这一帧。
                    r.dirty = true;
                    r.draw?.();
                }
            } catch {
                // ignore
            }
        };
        redraw();
        const targetWin = stack.current.ownerDocument?.defaultView ?? window;
        let raf2 = 0;
        const raf1 = targetWin.requestAnimationFrame(() => {
            redraw();
            raf2 = targetWin.requestAnimationFrame(redraw);
        });
        return () => {
            targetWin.cancelAnimationFrame(raf1);
            if (raf2) targetWin.cancelAnimationFrame(raf2);
        };
    }, [detachedToken, inPip, leased]);

    /*
     * 画面的大小和窗口的大小要在**同一帧**里定下来。
     *
     * 用 useLayoutEffect 而不是 useEffect：浮窗换形态（小窗 ↔ 普通窗口 ↔ 最大化）
     * 是 React 的一次提交，窗口的新位置、新尺寸，以及这块面板要不要画那排按钮，
     * 全写在这一次提交里。布局副作用跑在 DOM 改完、浏览器画出来之前，这时候量到
     * 的已经是新盒子，画布也就在这一帧里跟着变大。
     *
     * ResizeObserver 留着，但它只该负责 React 不知道的那些变化：拖分隔条、改浏览器
     * 窗口、面板自己的避让区动了。**它按规范是在这一帧的布局之后才派发的**，也就是
     * 最快也慢一帧；作品正在跑（每帧都有 VM 的活）或者正在做过渡的时候还会被一推
     * 再推。以前尺寸只有它一个来源，于是「点了放大，窗口大了、画面还是原来那么小」
     * 是必然会被看见的 —— 而且画面停在旧尺寸的那几帧里，它是按最大化时算出来的，
     * 比缩回来的窗口大得多，顶得绿旗那排按钮像是叠在画面上。
     */
    useLayoutEffect(() => {
        const el = holder.current;
        if (!el) {
            return;
        }
        const fit = (): void => {
            /*
             * 舞台在画中画里的时候，这块面板不碰画面的大小。
             *
             * 画布此刻在小窗里，大小由小窗按自己的窗口算（stage/pictureInPicture 的 fit）。
             * 这里量到的是占位面板，照它改 —— 拖一下布局、面板重渲染一次 —— 小窗里的
             * 画面就被缩成占位面板那么小，拉一下小窗才又变回来。
             */
            if (pipActive() || isLeased()) {
                return;
            }
            /*
             * 量内容框，不是边框框。
             *
             * getBoundingClientRect 给的是含内边距的盒子，`.stage-holder` 一旦带了
             * 内边距，照它算画面每边都比真正放得下的地方多出那一截、四边各被裁掉
             * 一条；窗口越小这一截占的比例越大。内边距是 CSS 说了算的（现在各种
             * 形态都是 0，画面贴着面板），所以读计算值而不是假定它是几。
             */
            const cs = getComputedStyle(el);
            const box = el.getBoundingClientRect();
            const px = (value: string): number => parseFloat(value) || 0;
            const width = box.width - px(cs.paddingLeft) - px(cs.paddingRight);
            const height = box.height - px(cs.paddingTop) - px(cs.paddingBottom);
            /*
             * 面板被藏起来的时候什么都不做。
             *
             * 舞台是 keepMounted 的面板，切到别的页签是 `display: none` 而不是
             * 卸载，这时量到的是 0。按 0 算会把画布缩成 1×1，切回来又得等观察器
             * 把它撑回去 —— 每次切页签都先闪一个小方块。
             */
            if (width < 1 || height < 1) {
                return;
            }
            /*
             * 动态模式：先按面板的形状定舞台有多少格，再算显示尺寸。
             *
             * 顺序不能反 —— 舞台格数变了，下面那个「铺满面板」的缩放才有意义。
             * setStageSize 内部会比对，尺寸没变时不会真去 resize 渲染器。
             */
            const want = getSettings();
            if (want.stageSizing !== 'fixed') {
                const size = stageSizeFrom(want, {width, height});
                engine.setStageSize(size.width, size.height);
            }
            const now = {width: engine.stageWidth, height: engine.stageHeight};
            /*
             * 倍率：铺满面板是原来那套；选了整数倍 / 手动倍率，或者开了像素对齐，就照
             * stage/stageZoom 算。缩成小窗时只有画面，不看倍率。
             */
            const dpr = deviceRatio();
            const choice = mini ? FIT_ONLY : zoomNow.current;
            const next = resolveScale(
                choice, Math.min(width / now.width, height / now.height), dpr, now, STAGE_BUFFER_MAX_PX
            );
            /*
             * 对齐时显示尺寸不能取整：1.5 倍屏上 1 个舞台像素是 1 个屏幕像素，640 格的舞台
             * 是 426.67 个 CSS 像素 —— 正好 640 个屏幕像素，取整就差出半个像素，又被浏览器拉一次。
             */
            const aligned = isPixelAligned(next, dpr);
            const shownWidth = aligned ? now.width * next : Math.max(1, Math.floor(now.width * next));
            const shownHeight = aligned ? now.height * next : Math.max(1, Math.floor(now.height * next));
            engine.setStageDisplaySize(
                shownWidth,
                shownHeight,
                // 进出全屏、换一档倍率都是一次跳变，缓冲立刻跟上；拖分隔条、拖窗口边
                // 是连续的，引擎自己节流。见 Engine.setStageDisplaySize。
                fullscreen || aligned || choice.mode !== 'fit'
            );
            bufferSize.current = {width: shownWidth, height: shownHeight};
            /*
             * 画面实际多宽，写给 CSS。
             *
             * 全屏时那一排绿旗按钮要跟画面一样宽、一起居中，而不是顶着窗口的左边缘
             * —— 宽屏上画面两侧是黑边，按钮却在黑边的最左边，跟画面差出几百像素。
             * 2.0 就是跟着画面走的。写在 panel 上而不是走 state：这个值每次量都会
             * 变，走 state 等于每次拖窗口都重渲一遍舞台面板。
             */
            panel.current?.style.setProperty('--stage-shown-w', `${shownWidth}px`);
            // 画面比面板大（手动放大、整数倍放不下）就让面板自己滚，不然只能看见正中那一块
            el.classList.toggle('is-scrollable', shownWidth > width + 0.5 || shownHeight > height + 0.5);
            setScale(next);
            reportStageScale(next);
            const held = anchor.current;
            if (held && stack.current) {
                anchor.current = null;
                const at = stack.current.getBoundingClientRect();
                el.scrollLeft += (at.left + (held.u * at.width)) - held.clientX;
                el.scrollTop += (at.top + (held.v * at.height)) - held.clientY;
            }
            fitHeight(width);
        };
        /*
         * 停靠的舞台面板比舞台高的时候，把多出来的高度收掉。
         *
         * 舞台按宽度铺满、贴着面板顶放，面板要是高出一截，下面就是一大块面板色的空地
         * （「舞台下面有很大的黑边」）。这里让这一格的高度跟着舞台比例走：把竖向分栏里这一格
         * 的份额还一部分给隔壁（角色栏）。
         *
         * 换了内置布局、改了舞台比例：**当场**按舞台比例对齐，又收又放，和布局换过去
         * 是同一帧，看不到先空一截再收的过程。这些都是一次性的跳变，没有手在拖，不用等。
         * 用户存的布局不在此列：里面的高度是他自己定的。
         *
         * 除此之外等**宽度停稳** 300ms 才收一次（防抖）：拖分隔条的过程中不动。按「宽度 +
         * 舞台比例」的签名记着收过没有：用户自己把面板拖高之后，宽度没动就不再替他收回去；
         * 只收不放，面板比舞台矮就是画面按高度缩。
         *
         * 浮窗另走 fitFloat：窗口的高度按舞台比例**又收又放**（换成 16:9 要变矮，换回 4:3
         * 要变高；默认布局里写死的是 4:3 的高度）。但只在**手松开、窗口停稳之后**改一次：
         * 拖窗口边、切到造型页那段形态过渡里宽度每一帧都在变，跟着去改高度就是和用户的手、
         * 和过渡动画抢同一个值 —— 窗口来回抖、背景闪（有一版就是这么翻车的）。
         */
        let floatFitted = false;
        // 刚从全屏退回时不要借机重新收缩停靠或浮窗的舞台高度（#764）。
        const exitingFullscreen = wasFullscreen.current && !fullscreen;
        wasFullscreen.current = fullscreen;
        let skipExitFit = exitingFullscreen;
        const fitHeight = (width: number): void => {
            if (fullscreen) {
                return;
            }
            if (skipExitFit) {
                skipExitFit = false;
                fitSig.current = `${Math.round(width / 4)}|${engine.stageWidth}x${engine.stageHeight}`;
                fitSnap = `${dockNow.current.layoutEpoch}|${engine.stageWidth}x${engine.stageHeight}`;
                floatFitted = true;
                return;
            }
            const snap = `${dockNow.current.layoutEpoch}|${engine.stageWidth}x${engine.stageHeight}`;
            const was = fitSnap;
            fitSnap = snap;
            if (el.closest('.dock-float')) {
                window.clearTimeout(fitTimer.current);
                // 窗口刚摆出来（切布局、重新打开）的第一次不等防抖：预设里写死的是 4:3 的
                // 高度，等 300ms 再收，画面周围就先空出一圈、过一会儿才消失。
                if (!floatFitted) {
                    floatFitted = true;
                    fitFloat();
                    return;
                }
                fitTimer.current = window.setTimeout(fitFloat, 300);
                return;
            }
            const sig = `${Math.round(width / 4)}|${engine.stageWidth}x${engine.stageHeight}`;
            // 刚打开编辑器不算换布局：存档里的高度可能是用户自己拖的，只走下面的防抖
            if (was !== null && was !== snap) {
                window.clearTimeout(fitTimer.current);
                fitSig.current = sig;
                alignDocked(width, true);
                return;
            }
            if (fitSig.current === sig) {
                return;
            }
            window.clearTimeout(fitTimer.current);
            fitTimer.current = window.setTimeout(() => {
                fitSig.current = sig;
                alignDocked(width, false);
            }, 300);
        };
        let observing = false;
        const alignDocked = (width: number, both: boolean): void => {
            const group = el.closest<HTMLElement>('.dock-group');
            const cell = group?.parentElement;
            const splitEl = cell?.parentElement;
            const groupId = group?.dataset.groupId;
            // 只有「上下叠着」的分栏里这一格才有高度可调；左右并排的调不了
            if (!cell || !splitEl || !groupId || getComputedStyle(splitEl).flexDirection !== 'column') {
                return;
            }
            /*
             * 权重分的是**格子**的总高，不含格子之间的分隔条。拿整个分栏的高度当分母，算出来
             * 的面板就比舞台矮几个像素，画面只好按高度缩，左右各露一条缝。向上取整是同一个道理：
             * 底下多不到一像素看不出来，少一点两边就有缝。
             */
            const cells = Array.from(splitEl.children).filter(c => c.classList.contains('dock-cell'));
            const total = cells.reduce((sum, c) => sum + c.getBoundingClientRect().height, 0);
            const cs = getComputedStyle(el);
            const inner = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
            const want = Math.ceil((width * engine.stageHeight / engine.stageWidth) + 0.02);
            const delta = want - inner;
            // 防抖那条路只收不放，差几个像素也不动；当场对齐的要贴合，差一像素也算
            if (total < 1 || (both ? Math.abs(delta) < 1 : delta > -8)) {
                return;
            }
            const fraction = (cell.getBoundingClientRect().height + delta) / total;
            const resize = (): void => dockNow.current.resizeGroup(groupId, fraction);
            // 观察器回调不是 React 的批处理：不同步提交就要等下一帧，又看得到一帧空白。
            // 从 layout effect 过来时 React 本来就会在绘制前提交，那里也不许调 flushSync。
            if (observing) {
                flushSync(resize);
            } else {
                resize();
            }
        };
        const fitFloat = (): void => {
            const frame = el.closest<HTMLElement>('.dock-float');
            const windowId = frame?.dataset.windowId;
            const win = dockNow.current.layout.floating.find(w => w.id === windowId);
            if (!frame || !win) {
                return;
            }
            // 小窗、收起、贴边（几何归 CSS 管）、独立子窗口、和别的面板合成页签的窗口：都不动；
            // 在独立子窗口里手动改过尺寸的窗口合并回主窗口后也保留原尺寸，不自动裁掉留白。
            if (
                frame.matches('.is-mini, .is-snapped, .is-leaving, .is-carried, .has-tabs, .is-tearoff') ||
                shouldPreserveFloatSize(win.id)
            ) {
                return;
            }
            // 手还按着（正在拖窗口边、拖标题栏），或者形态过渡还没走完（从小窗回来）：等一会儿再看
            if (pointerHeld() || frame.matches('.is-morphing')) {
                window.clearTimeout(fitTimer.current);
                fitTimer.current = window.setTimeout(fitFloat, 300);
                return;
            }
            const cs = getComputedStyle(el);
            const px = (value: string): number => parseFloat(value) || 0;
            // 淡入的那 220ms 窗口带着 scale(0.96)，getBoundingClientRect 量出来偏小；
            // 要的是布局尺寸，所以读 client 宽高，淡入期间也能立刻定下高度。
            const width = el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
            const height = el.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
            if (width < 1 || height < 1) {
                return;
            }
            const delta = Math.round(width * engine.stageHeight / engine.stageWidth) - height;
            // 差几个像素是取整，不值得动窗口
            if (Math.abs(delta) < 4) {
                return;
            }
            dockNow.current.moveFloating(win.id, {height: Math.round(win.height + delta)});
        };
        refit.current = fit;
        fit();
        const ro = new ResizeObserver(() => {
            observing = true;
            fit();
            observing = false;
        });
        ro.observe(el);
        return () => {
            ro.disconnect();
            window.clearTimeout(fitTimer.current);
            refit.current = null;
        };
    }, [stage.width, stage.height, fullscreen, mini,
        settings.stageSizing, settings.stageWidth, settings.stageHeight]);

    /*
     * 每次重画完都再量一次。
     *
     * 上面那段只在「舞台自己的事」变了的时候重跑（尺寸、全屏、小窗）。可把窗口
     * 撑大的动作不止这些：最大化、还原、贴边、拖窗口边框 —— 这些改的是**外面那扇
     * 浮窗**的几何，舞台面板的 props 一个都没变，上面那段不会重跑，就只剩
     * ResizeObserver 一条路，而它是布局之后才派发的，慢一帧。慢的这一帧里画布还
     * 是最大化时那么大，缩回来的窗口装不下，画面就压在绿旗那排按钮上。
     *
     * 浮窗重渲染的时候面板跟着重渲染（窗口是用 `def.render()` 把它画进去的），
     * 所以「每次重渲染都量一遍」正好覆盖这些动作，而且是在同一次提交里 —— 窗口
     * 变大和画面变大是同一帧的事，中间没有半帧对不上。
     *
     * 没有依赖数组：这就是要每次都跑。代价是一次 getBoundingClientRect，量的还是
     * 浏览器这一帧本来就要算的那份布局；fit 里所有的写入都先比对再动手，量到的
     * 尺寸没变就什么都不会发生。
     */
    useLayoutEffect(() => {
        refit.current?.();
    });

    /*
     * Ctrl / Cmd + 滚轮缩放舞台。不带修饰键的滚轮是作品的输入，照旧交给引擎。
     *
     * 挂在 holder 上、捕获阶段：画布上那个监听器会把滚轮发给作品（见 stage/stageInput），
     * 缩放这一下不该也算进去。passive: false 是必须的 —— 不 preventDefault，浏览器就
     * 拿去缩放整个页面了。
     */
    useEffect(() => {
        const el = holder.current;
        if (!el) {
            return undefined;
        }
        let travel = 0;
        const onWheel = (e: WheelEvent): void => {
            if (!e.ctrlKey && !e.metaKey) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            travel += e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1);
            if (Math.abs(travel) < WHEEL_STEP) {
                return;
            }
            const direction = travel > 0 ? -1 : 1;
            travel = 0;
            const at = stack.current?.getBoundingClientRect();
            if (at && at.width > 0 && at.height > 0) {
                anchor.current = {
                    clientX: e.clientX,
                    clientY: e.clientY,
                    u: (e.clientX - at.left) / at.width,
                    v: (e.clientY - at.top) / at.height
                };
            }
            stepZoom(direction);
        };
        el.addEventListener('wheel', onWheel, {passive: false, capture: true});
        return () => el.removeEventListener('wheel', onWheel, {capture: true});
    }, []);

    /*
     * 快捷键缩放（见 ui/keymap 的 stage.zoomIn / stage.zoomOut）。
     * 键盘没有指针可跟，就让面板正中那一点留在正中。
     */
    useEffect(() => {
        const step = (direction: 1 | -1): void => {
            const box = holder.current?.getBoundingClientRect();
            const at = stack.current?.getBoundingClientRect();
            if (box && at && at.width > 0 && at.height > 0) {
                const clientX = box.left + (box.width / 2);
                const clientY = box.top + (box.height / 2);
                anchor.current = {
                    clientX,
                    clientY,
                    u: (clientX - at.left) / at.width,
                    v: (clientY - at.top) / at.height
                };
            }
            stepZoom(direction);
        };
        const undo = [
            registerCommand('stage.zoomIn', () => step(1)),
            registerCommand('stage.zoomOut', () => step(-1))
        ];
        return () => {
            for (const fn of undo) {
                fn();
            }
        };
    }, []);

    /*
     * 旧画面盖上去、新画面到了再淡掉。
     *
     * 抓帧必须在 SCENE_WILL_SWITCH 里做：这时旧场景还在 runtime.targets 里，画布
     * 上还是它。WebGL 画布没开 preserveDrawingBuffer，所以 captureStage 自己先
     * 画一遍再读，同一个任务里完成（见 Engine.captureStage）。
     *
     * 淡出不能在 SCENE_SWITCHED 里立刻开始：新场景的 drawable 刚建好，还没画过
     * —— 要等运行时走完下一步（AFTER_EXECUTE 之后才 draw），再等两帧让浏览器把
     * 新画面真的合成出来，这时候把旧图淡掉才是「过渡」而不是「先闪一下再淡」。
     */
    useEffect(() => {
        const vm = engine.vm;
        const runtime = vm.runtime;
        let afterExecute: (() => void) | null = null;
        let frame = 0;
        let timer = 0;
        let fallback = 0;

        const forget = (): void => {
            if (afterExecute) {
                runtime.off('AFTER_EXECUTE', afterExecute);
                afterExecute = null;
            }
            cancelAnimationFrame(frame);
            window.clearTimeout(timer);
            window.clearTimeout(fallback);
            frame = 0;
            timer = 0;
            fallback = 0;
        };

        const onWillSwitch = (event: {source?: string}): void => {
            if (event?.source !== 'editor') {
                return;
            }
            // 上一次的淡出还没走完就又切了：重新抓一张，旧的等待全作废。
            forget();
            const {width, height} = bufferSize.current;
            const src = engine.captureStage(width, height);
            setCrossfade(src ? {src, fading: false} : null);
        };

        const startFade = (): void => {
            forget();
            frame = requestAnimationFrame(() => {
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    setCrossfade(now => (now ? {...now, fading: true} : null));
                    // transitionend 兜底：标签页在后台时过渡事件可能不来。
                    fallback = window.setTimeout(() => setCrossfade(null), CROSSFADE_FALLBACK_MS);
                });
            });
        };

        const onSwitched = (event: {source?: string}): void => {
            if (event?.source !== 'editor') {
                return;
            }
            forget();
            afterExecute = (): void => {
                afterExecute = null;
                startFade();
            };
            runtime.once('AFTER_EXECUTE', afterExecute);
            timer = window.setTimeout(() => {
                if (afterExecute) {
                    runtime.off('AFTER_EXECUTE', afterExecute);
                    afterExecute = null;
                    startFade();
                }
            }, FIRST_FRAME_TIMEOUT_MS);
        };

        vm.on('SCENE_WILL_SWITCH', onWillSwitch);
        vm.on('SCENE_SWITCHED', onSwitched);
        return () => {
            forget();
            vm.off('SCENE_WILL_SWITCH', onWillSwitch);
            vm.off('SCENE_SWITCHED', onSwitched);
        };
    }, []);

    return (
        <div
            className={`stage-panel${!detachedStage && fullscreen ? ' is-fullscreen' : ''}${mini ? ' is-mini' : ''}`}
            ref={panel}
        >
            {mini ? null : <div className="stage-toolbar">
                <StageControls
                    turbo={turbo}
                    onTurbo={() => {
                        const next = !turbo;
                        engine.setTurbo(next);
                        setTurbo(next);
                    }}
                    compiled={compiled}
                    onCompile={() => {
                        const next = !compiled;
                        engine.setCompiled(next);
                        setCompiled(next);
                    }}
                    fullscreen={isFullscreen}
                    onFullscreen={toggleFullscreen}
                    mouse={settings.mousePosition}
                    /*
                     * 独立子窗口里不画倍率读数：它弹出来的浮层是挂在主窗口的 body 上的
                     * （见 ui/AnchorPop），开在那扇窗里会落在别处。滚轮缩放照常。
                     */
                    showZoom={!detachedStage}
                />
            </div>}
            <div className={`stage-holder${inPip ? ' is-in-pip' : ''}`} ref={holder}>
                {leased && !inPip ? (
                    <div className="stage-pip-note">
                        <b>{t('舞台位于编辑器中')}</b>
                    </div>
                ) : null}
                {inPip ? (
                    <div className="stage-pip-note">
                        <b>{t('舞台位于画中画窗口')}</b>
                        <span>{t('该窗口可拖到任意位置，包括副屏')}</span>
                        <button type="button" onClick={() => exitPip()}>{t('退出画中画')}</button>
                    </div>
                ) : null}
                {/* The canvas and the monitors stack, so the monitors line up
                    with the stage rather than with the panel around it. */}
                <div
                    className="stage-stack"
                    ref={stack}
                    onDragOver={e => {
                        // 只接资源库的图片；别的不 preventDefault，浏览器自己画禁止标记。
                        if (!hasLibraryType(e, 'image')) {
                            return;
                        }
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        const hint = newSpriteHint();
                        if (libOver !== hint) {
                            setLibOver(hint);
                        }
                    }}
                    onDragLeave={e => {
                        // 真的离开舞台才清，掠过监视器那些子元素不算。
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                            setLibOver(null);
                        }
                    }}
                    onDrop={e => {
                        setLibOver(null);
                        const lib = readLibraryDrop(e);
                        const ids = lib ? libEntryIdsOf(lib, 'image') : [];
                        if (!ids.length) {
                            return;
                        }
                        e.preventDefault();
                        dropAt(e, ids);
                    }}
                >
                    {/* 全屏是在玩作品，监视器跟原版一样不能拖、不能改列表、没有右键菜单（滑杆照样能拖）。 */}
                    <MonitorLayer scale={scale} readOnly={isFullscreen} />
                    {/* 引擎扩展的辅助线（碰撞体、光照半径、挂点），运行时自动不画。 */}
                    <StageOverlay scale={scale} />
                    {/* 角色栏点选角色时，舞台上它的位置闪一下框。 */}
                    <TargetHighlight />
                    {/* 资源库的图片拖过来时的浮标：说清楚松手会发生什么。 */}
                    {libOver ? <div className="stage-drop-hint">{libOver}</div> : null}
                    {renderLost ? (
                        <div className="stage-render-lost">
                            <b>{t('画面停止更新')}</b>
                            <span>{t('浏览器回收了显卡资源，作品仍在运行。')}</span>
                            <button
                                type="button"
                                className="settings-button"
                                onClick={() => {
                                    if (!engine.restoreRenderer()) {
                                        toast.warn(t('浏览器暂时不让恢复，请保存后刷新页面'));
                                    }
                                }}
                            >{t('重新载入画面')}</button>
                        </div>
                    ) : null}
                    {/* 切场景时的旧画面：盖住画布和监视器，压在提问框之下。 */}
                    {crossfade ? (
                        <img
                            // 换了张图就换个元素：一张淡到一半的图被复用会先反向
                            // 过渡回不透明，新抓的那帧就不是「立刻盖上」了。
                            key={crossfade.src}
                            className={`stage-crossfade${crossfade.fading ? ' is-fading' : ''}`}
                            src={crossfade.src}
                            alt=""
                            draggable={false}
                            onTransitionEnd={() => setCrossfade(null)}
                        />
                    ) : null}
                    {/* "Ask and wait" belongs to the stage, and is drawn over
                        it rather than beside it; see stage/Question. */}
                    <Question />
                    {/* 输入系统：触屏控件和键位设置页，见 input/。 */}
                    <TouchControls />
                    <KeySettings />
                </div>
            </div>
        </div>
    );
};

export default StagePanel;
