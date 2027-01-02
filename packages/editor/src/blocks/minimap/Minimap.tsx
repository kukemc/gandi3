import React, {useEffect, useRef, useState} from 'react';
import {
    approach, approachBox, boxOf, boxSettled, centreWithin, clamp, fitInto, reachOf, unionOf,
    worldAt, worldOf, type Box, type Fit
} from './geometry';
import {MINIMAP_SIZE_MAX, MINIMAP_SIZE_MIN, type MinimapCorner} from '@/settings';
import {insetOf} from '@/blocks/visibleArea';
import {landmarkBox} from './landmarkBox';
import {rasterBox, rasterMarker} from './raster';
import {pointerHeld} from '@/blocks/dragState';
import './minimap.css';
import {t} from '@/i18n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 地图四周的留白，像素。框贴着边时还看得见它。 */
const INSET = 6;
/**
 * 两个时间常数，毫秒。
 *
 * 取景（world）慢一点，它改的是整张图的比例，快了会晃；跟着手指走的平移快得多，
 * 那只是把指针采样磨圆，慢了就成了工作区在追手指。
 */
const WORLD_RESPONSE = 130;
const PAN_RESPONSE = 55;

/** 一次平移最多追多久（毫秒）。点一下本该几百毫秒到位，超了就是出事了。 */
const PAN_DEADLINE = 1200;
/** 积木层比屏幕上多画一点，缩放动画期间不至于糊。 */
const OVERSAMPLE = 1.4;
/** 积木层的像素上限。超大的作品宁可画糙一点，也不要为一张缩略图开几十兆显存。 */
const MAX_LAYER_PIXELS = 2.4e6;

/**
 * 一块积木在地图上的样子。
 *
 * `path` 只有带 C 口的积木才有：那种积木的 width/height 把整个嵌套的肚子都算了
 * 进去，照矩形涂出来是一大块实心，看不出里面还嵌着东西。用渲染器自己的轮廓路径
 * 涂，凹口就留出来了，里面的积木各画各的。
 */
interface Landmark {
    x: number;
    y: number;
    w: number;
    h: number;
    colour: string;
    path: Path2D | null;
}

/** 画好的积木层：一张离屏画布，盖住 box 这一片工作区。 */
interface Layer {
    canvas: HTMLCanvasElement;
    box: Box;
    /** 绘制留白只为容纳像素标记，导航仍按 box。 */
    raster: Box;
    count: number;
}

const outlines = new WeakMap<object, {d: string; path: Path2D}>();

/**
 * 带 C 口的积木的轮廓路径，按积木缓存。
 *
 * 渲染器每次重画都会重写 `d`，所以缓存拿 `d` 本身当键 —— 形状没变就不重新解析，
 * 变了就换一条。Path2D 解析一次几微秒，几千块积木攒起来就不是了。
 */
const outlineOf = (block: Any): Path2D | null => {
    const inputs = block.inputList;
    if (!inputs || !inputs.some((input: Any) => input && input.type === 3)) {
        return null;
    }
    const d: string | null = block.svgPath_ ? block.svgPath_.getAttribute('d') : null;
    if (!d) {
        return null;
    }
    const cached = outlines.get(block);
    if (cached && cached.d === d) {
        return cached.path;
    }
    const path = new Path2D(d);
    outlines.set(block, {d, path});
    return path;
};

/**
 * 正被拖着的那串积木的头，没有就是 null。
 *
 * 拖动期间积木库不发任何变更事件（松手才发 move），积木多半还被搬进了拖动层，
 * 工作区画布上什么都没变 —— 不单独认它，地图上那块积木就停在原处，直到松手。
 * 从积木栏拖出来的那块，手势挂在积木栏的工作区上，所以还要看选中的积木是不是
 * 已经离开了画布。
 */
const draggedOf = (ws: Any): Any => {
    const gesture = ws.currentGesture_;
    if (gesture?.isDraggingBlock_ && gesture.targetBlock_?.rendered) {
        return gesture.targetBlock_;
    }
    const selected = (window as Any).Blockly?.selected;
    if (!selected || selected.workspace !== ws || !selected.rendered) {
        return null;
    }
    const svg = selected.getSvgRoot?.();
    const canvas = ws.getCanvas?.();
    return svg && canvas && !canvas.contains(svg) && svg.isConnected ? selected : null;
};

/** 被拖的那串积木此刻在工作区里的矩形。 */
const dragBoxOf = (block: Any): Landmark | null => {
    const xy = block.getRelativeToSurfaceXY?.();
    const size = block.getHeightWidth?.();
    const w = Number(size?.width);
    const h = Number(size?.height);
    const box = landmarkBox(xy, w, h, Boolean(block.RTL));
    if (!box) {
        return null;
    }
    const colour = typeof block.getColour === 'function' ? block.getColour() : '#4c97ff';
    return {x: box.left, y: box.top, w, h, colour, path: null};
};

/** 工作区里所有画得出来的积木，连坐标带颜色。影子块（输入槽里那些）不算。 */
const collect = (ws: Any, skip: Set<Any> | null): Landmark[] => {
    const all: Any[] = ws.getAllBlocks ? ws.getAllBlocks(false) : [];
    const out: Landmark[] = [];
    for (const block of all) {
        if (!block || !block.rendered || skip?.has(block)) {
            continue;
        }
        if (block.isShadow?.() || block.isInsertionMarker?.()) {
            continue;
        }
        // 折叠起来的代码框把成员积木摘出了文档，工作区上看不见它们，地图上也不画。
        if (block.getTopFrame?.()?.isCollapsed) {
            continue;
        }
        const xy = block.getRelativeToSurfaceXY?.();
        const w = Number(block.width);
        const h = Number(block.height);
        const box = landmarkBox(xy, w, h, Boolean(block.RTL));
        if (!box) {
            continue;
        }
        out.push({
            x: box.left,
            y: box.top,
            w,
            h,
            colour: typeof block.getColour === 'function' ? block.getColour() : '#4c97ff',
            path: block.RTL ? null : outlineOf(block)
        });
    }
    return out;
};

/** 一条注释在工作区里占的那一块。 */
interface Note {
    x: number;
    y: number;
    w: number;
    h: number;
}

/**
 * 注释的矩形，工作区坐标。
 *
 * 位置取库给的包围盒；大小优先取画出来的那块底（`svgRect_` 的宽高）—— 以收起状态载入
 * 的工作区注释，库记的宽高还是展开时的，画出来的只是顶栏那一条。积木上的注释用气泡
 * 的当前大小，收起时库已经改过了。
 */
const noteOf = (comment: Any): Note | null => {
    try {
        const rect = comment?.getBoundingRectangle?.();
        let x = Number(rect?.topLeft?.x);
        const y = Number(rect?.topLeft?.y);
        let w = Number(rect?.bottomRight?.x) - x;
        let h = Number(rect?.bottomRight?.y) - y;
        const drawn = comment?.svgRect_ as SVGRectElement | undefined;
        const dw = Number(drawn?.getAttribute?.('width'));
        const dh = Number(drawn?.getAttribute?.('height'));
        if (dw > 0 && dh > 0) {
            if (comment.RTL) {
                x += w - dw;
            }
            w = dw;
            h = dh;
        }
        return Number.isFinite(x) && Number.isFinite(y) && w > 0 && h > 0 ? {x, y, w, h} : null;
    } catch {
        return null;
    }
};

/**
 * 工作区里的注释：空白处的和积木上的都在库的顶层注释表里（积木注释也登记在那儿，
 * 好让工作区的内容范围算上它）。藏起来的不画。
 */
const collectNotes = (ws: Any): Note[] => {
    const out: Note[] = [];
    const tops: Any[] = ws.getTopComments ? ws.getTopComments(false) : [];
    for (const comment of tops) {
        if (comment?.isVisible && !comment.isVisible()) {
            continue;
        }
        const note = noteOf(comment);
        if (note) {
            out.push(note);
        }
    }
    return out;
};

/** 注释的底色跟着主题（自定义 CSS 可以改 `.scratchCommentRect`），读一块现成的。 */
const noteColourOf = (ws: Any): string => {
    const rect = ws.getParentSvg?.()?.querySelector?.('.scratchCommentRect');
    const fill = rect ? getComputedStyle(rect).fill : '';
    return fill && fill !== 'none' ? fill : '#fef49c';
};

/** 一个代码框在地图上的样子。 */
interface FrameMark {
    x: number;
    y: number;
    w: number;
    h: number;
    /** 框自己的颜色，CSS 颜色串。 */
    colour: string;
}

/** 折叠起来的代码框画成的那一条有多高，库没给时的兜底（Blockly.Frame.COLLAPSED_HEIGHT）。 */
const COLLAPSED_FRAME_HEIGHT = 32;

/** 代码框的颜色在库里存成 "r, g, b"。 */
const frameColour = (colour: unknown): string => {
    const text = typeof colour === 'string' ? colour.trim() : '';
    if (/^\d+\s*,\s*\d+\s*,\s*\d+$/.test(text)) {
        return 'rgb(' + text + ')';
    }
    return text || 'rgb(45, 140, 255)';
};

/**
 * 工作区里的代码框。
 *
 * 矩形就是库保存的那个（rect_）：左上角和工作区里画出来的填色一致，折叠起来时高度
 * 只剩那一条（COLLAPSED_HEIGHT），矩形本身不变。用户正在画、还没松手的框也算，
 * 画到多大地图上就跟到多大。
 */
const collectFrames = (ws: Any): FrameMark[] => {
    const frames: Any[] = ws.getTopFrames ? ws.getTopFrames(false) : [];
    const out: FrameMark[] = [];
    const short = Number((window as Any).Blockly?.Frame?.COLLAPSED_HEIGHT) || COLLAPSED_FRAME_HEIGHT;
    for (const frame of frames) {
        if (!frame || frame.workspace !== ws) {
            continue;
        }
        let rect: Any;
        try {
            rect = frame.getBoundingFrameRect?.();
        } catch {
            continue;
        }
        let x = Number(rect?.x);
        let y = Number(rect?.y);
        const w = Number(rect?.width);
        let h = Number(rect?.height);
        if (frame.isCollapsed) {
            h = Math.min(h, short);
        }
        // 拖框期间矩形还停在起点，画面上的框跟着拖动层走，这里补上那段位移。
        if (frame.isDragging_ && frame.dragBundle_) {
            const shift = frameDragShift(ws, frame);
            x += shift.x;
            y += shift.y;
        }
        if (!Number.isFinite(x) || !Number.isFinite(y) || !(w > 0) || !(h > 0) ||
            !Number.isFinite(w) || !Number.isFinite(h)) {
            continue;
        }
        out.push({x, y, w, h, colour: frameColour(frame.color)});
    }
    return out;
};

/** 正被拖着的代码框此刻离开起点多远，工作区单位。 */
const frameDragShift = (ws: Any, frame: Any): {x: number; y: number} => {
    try {
        const surface = ws.blockDragSurface_;
        const bundle = frame.dragBundle_;
        if (surface && bundle.parentNode === surface.getGroup?.()) {
            const t = surface.getSurfaceTranslation();
            return {x: Number(t.x) || 0, y: Number(t.y) || 0};
        }
        const m = /translate\(\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/.exec(bundle.getAttribute?.('transform') || '');
        return m ? {x: Number(m[1]) || 0, y: Number(m[2]) || 0} : {x: 0, y: 0};
    } catch {
        return {x: 0, y: 0};
    }
};

/**
 * 有没有代码框正被拖着、拉着边改大小，或者正在画。
 *
 * 这几种时候库不发事件：拖框只挪拖动层，改大小和画框只改矩形，都要等松手才发。
 * 拖框时成员积木的坐标倒是跟着拖动层走（getRelativeToSurfaceXY 会加上拖动层的位移），
 * 所以只要在按着的时候每帧重画积木层，框和里面的积木就一起跟着走。
 */
const framesInHand = (ws: Any): boolean => {
    const frames: Any[] = ws.getTopFrames ? ws.getTopFrames(false) : [];
    return frames.some(frame => frame && (frame.isDragging_ || frame.resizing_ || frame.rendered === false));
};

const boundsOf = (marks: Landmark[], notes: Note[], frames: FrameMark[] = []): Box | null => {
    let box: Box | null = null;
    for (const frame of frames) {
        box = unionOf(box, boxOf({left: frame.x, top: frame.y, width: frame.w, height: frame.h}));
    }
    for (const mark of marks) {
        box = unionOf(box, boxOf({left: mark.x, top: mark.y, width: mark.w, height: mark.h}));
    }
    for (const note of notes) {
        box = unionOf(box, boxOf({left: note.x, top: note.y, width: note.w, height: note.h}));
    }
    return box;
};

/**
 * 代码区的小地图。
 *
 * 一张画布，两层内容，两种更新频率 —— 这是它能不掉帧的全部原因：
 *
 * - **积木层**画在一张离屏画布上，用工作区自己的坐标，只有积木**真的变了**才重
 *   画。平移、缩放、切页都不碰它。
 * - **每一帧**只做两件事：把那张离屏画布按当前取景 `drawImage` 一次，再描一个
 *   框。代价与积木数量无关。
 *
 * 而且平时根本不跑帧循环：工作区没动静就停着，有事（改积木、滚动、缩放、换主题、
 * 拖地图）才唤醒，动画走完自己停。
 */
const Minimap: React.FC<{
    workspace: React.MutableRefObject<Any>;
    size: number;
    corner: MinimapCorner;
    onSize: (size: number) => void;
}> = ({workspace, size, corner, onSize}) => {
    const root = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    /** 拖手柄期间的尺寸：松手才写回设置，不然每动一下都要写一次 localStorage。 */
    const [dragSize, setDragSize] = useState<number | null>(null);
    const side = clamp(dragSize ?? size, MINIMAP_SIZE_MIN, MINIMAP_SIZE_MAX);
    const sideRef = useRef(side);
    /** 唤醒帧循环。挂载之后才是真的，给 React 这一侧的事件用。 */
    const wake = useRef<() => void>(() => undefined);

    useEffect(() => {
        sideRef.current = side;
        wake.current();
    }, [side]);

    /*
     * 面板每次重画都去看一眼工作区换了没有。
     *
     * 切角色换的是**整个工作区实例**（一个角色一个，见 blocks/workspacePool），而
     * 帧循环只有被唤醒时才会去读那个 ref —— 唤醒的人又全挂在旧工作区上，于是没人
     * 叫醒它，地图就一直画着上一个角色的脚本，直到你随手动点什么。切角色时这个面板
     * 一定会重画，所以挂在这里最准；下面那个定时器是兜底。
     */
    useEffect(() => {
        wake.current();
    });

    useEffect(() => {
        let stopped = false;
        let frame = 0;
        let last = 0;
        let ws: Any = null;
        let drop: (() => void) | null = null;

        let layer: Layer | null = null;
        let marksDirty = true;
        let builtAt = 0;
        /** 正在画的取景，跟着目标缓缓走。 */
        let world: Box | null = null;
        /** 手指按在地图上时，视野要去的中心。到位就清空。 */
        let goal: {x: number; y: number} | null = null;
        /**
         * 往目标挪却一动没动的帧数。
         *
         * 目标是按「可达范围」夹过的，而真正滚得到哪由工作区的滚动条说了算，两边不是
         * 同一套算法算出来的。差一点点，中心就永远到不了目标：每一帧都算出还差一截、
         * 每一帧都重设一次滚动，而滚动条把它夹回原处 —— 工作区和地图就一起抽起来，
         * 点一下小地图之后停不下来。
         *
         * 所以连着几帧没挪动就当作到头了，把目标放掉。
         */
        let stalled = 0;
        let wasX: number | null = null;
        let wasY: number | null = null;
        /**
         * 上一帧平移把视野中心摆到了哪儿。这一帧不在那儿、还差得不少，就是别人挪的
         * （滚轮、拖动、跳转到积木……），平移让开 —— 见 tick 里 yielded 那一段。
         */
        let setX: number | null = null;
        let setY: number | null = null;
        /**
         * 这次平移是什么时候开始的；超过 {@link PAN_DEADLINE} 还没到就放手。
         *
         * 停不下来的另一种成因：作品里有**没加载成功的扩展积木**。那些占位积木的尺寸
         * 会反复变，内容边界跟着变，可达范围和目标点也跟着变 —— 每一帧都在往一个正在
         * 挪的目标挪，视野确实在动，所以「原地不动」那道判断抓不住它，工作区和地图就
         * 一直互相带着抖。点一下小地图的平移本该几百毫秒就到，超时就是出事了。
         */
        let goalAt = 0;
        /**
         * 最近一帧的取景，指针事件拿它把地图坐标换回工作区坐标。`reach` 是能去的
         * 范围，见 geometry.centreWithin。
         */
        let shown: {world: Box; fit: Fit; view: Box; reach: Box} | null = null;
        let ink = {accent: '#2d8cff', text: '#ffffff'};
        /** 正被拖着的那串积木（见 draggedOf）。换了人要重画积木层，把它从层里摘掉。 */
        let dragged: Any = null;

        const nudge = (): void => {
            if (!frame && !stopped) {
                frame = window.requestAnimationFrame(tick);
            }
        };
        wake.current = nudge;

        const readInk = (): void => {
            const el = root.current;
            if (!el) {
                return;
            }
            const style = getComputedStyle(el);
            ink = {
                accent: style.getPropertyValue('--g-accent').trim() || ink.accent,
                text: style.getPropertyValue('--g-text').trim() || ink.text
            };
        };

        /*
         * 改积木要重画积木层，代价跟积木数量成正比。作品大的时候一次拖动会连着发
         * 几十个事件，每个都重画就把主线程占满了 —— 所以按块数给一个最小间隔：小
         * 作品下一帧就重画，大作品攒一下再画。地图糊一瞬间没人会注意，工作区掉帧
         * 一定会。
         */
        const rebuildGap = (count: number): number => {
            if (count > 4000) {
                return 320;
            }
            return count > 1200 ? 160 : 0;
        };

        const rebuild = (now: number): void => {
            marksDirty = false;
            builtAt = now;
            // 被拖的那串不进积木层（它每帧都在动），由 draw 另画一块矩形
            const marks = collect(ws, dragged ? new Set(dragged.getDescendants?.(false) ?? [dragged]) : null);
            const notes = collectNotes(ws);
            const frames = collectFrames(ws);
            const box = boundsOf(marks, notes, frames);
            if (!box) {
                layer = null;
                return;
            }
            const ratio = clamp(window.devicePixelRatio || 1, 1, 3);
            const want = sideRef.current * ratio * OVERSAMPLE;
            let scale = Math.min(1, want / Math.max(1, Math.max(box.width, box.height)));
            const pixels = box.width * scale * box.height * scale;
            if (pixels > MAX_LAYER_PIXELS) {
                scale *= Math.sqrt(MAX_LAYER_PIXELS / pixels);
            }
            const minimum = ratio * OVERSAMPLE;
            const raster = rasterBox(box, scale, minimum);
            const target = layer?.canvas ?? document.createElement('canvas');
            const width = Math.max(1, Math.ceil(raster.width * scale));
            const height = Math.max(1, Math.ceil(raster.height * scale));
            if (target.width !== width || target.height !== height) {
                target.width = width;
                target.height = height;
            }
            const ctx = target.getContext('2d');
            if (!ctx) {
                layer = null;
                return;
            }
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, width, height);
            /*
             * 代码框画在最底下，和工作区里一样：一层淡淡的框色加一圈框色的边，框里的
             * 积木照样看得清，框本身又是一块认得出颜色的区域。不画标题。
             */
            if (frames.length) {
                const line = Math.max(1, minimum * 0.8);
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.lineWidth = line;
                for (const frame of frames) {
                    const pixel = rasterMarker({left: frame.x, top: frame.y, width: frame.w, height: frame.h},
                        raster, scale, minimum);
                    ctx.fillStyle = frame.colour;
                    ctx.strokeStyle = frame.colour;
                    ctx.globalAlpha = 0.24;
                    ctx.fillRect(pixel.left, pixel.top, pixel.width, pixel.height);
                    ctx.globalAlpha = 0.95;
                    ctx.strokeRect(pixel.left + (line / 2), pixel.top + (line / 2),
                        Math.max(0, pixel.width - line), Math.max(0, pixel.height - line));
                }
                ctx.globalAlpha = 1;
            }
            for (const mark of marks) {
                ctx.fillStyle = mark.colour;
                // 小于一像素时路径会被抗锯齿抹掉，改画最小位置标记；仍只在积木变化时重建。
                if (mark.w * scale < minimum || mark.h * scale < minimum) {
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    const pixel = rasterMarker({left: mark.x, top: mark.y, width: mark.w, height: mark.h}, raster, scale, minimum);
                    ctx.fillRect(pixel.left, pixel.top, pixel.width, pixel.height);
                    continue;
                }
                ctx.setTransform(scale, 0, 0, scale, -raster.left * scale, -raster.top * scale);
                if (mark.path) {
                    // 路径是积木自己那套坐标，原点在积木左上角。
                    ctx.save();
                    ctx.translate(mark.x, mark.y);
                    ctx.fill(mark.path);
                    ctx.restore();
                } else {
                    ctx.fillRect(mark.x, mark.y, mark.w, mark.h);
                }
            }
            /*
             * 注释画在积木上面，但只是一层淡底加一圈细边：看得出它在哪、有多大，底下的
             * 积木照样看得清。不画文字，缩到这么小也读不了。
             */
            if (notes.length) {
                const colour = noteColourOf(ws);
                const line = Math.max(1, minimum * 0.7);
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.fillStyle = colour;
                ctx.strokeStyle = colour;
                ctx.lineWidth = line;
                for (const note of notes) {
                    const pixel = rasterMarker({left: note.x, top: note.y, width: note.w, height: note.h},
                        raster, scale, minimum);
                    ctx.globalAlpha = 0.32;
                    ctx.fillRect(pixel.left, pixel.top, pixel.width, pixel.height);
                    ctx.globalAlpha = 0.9;
                    ctx.strokeRect(pixel.left + (line / 2), pixel.top + (line / 2),
                        Math.max(0, pixel.width - line), Math.max(0, pixel.height - line));
                }
                ctx.globalAlpha = 1;
            }
            layer = {canvas: target, box, raster, count: marks.length + notes.length + frames.length};
        };

        /**
         * 看得见的那一块视野的中心挪到 (x, y)，工作区跟着滚。
         *
         * `view` 已经是刨掉积木栏之后的那一块，所以它的左上角比工作区自己的滚动位置
         * 靠里 `inset.left` 那么多 —— 换算回滚动量时要再减回去，不然拖到最左端时最左
         * 边的积木正好停在积木栏底下。
         */
        const scrollTo = (view: Box, x: number, y: number): void => {
            const metrics = ws.getMetrics?.();
            const scale = ws.scale || 1;
            if (!metrics || !ws.scrollbar) {
                return;
            }
            const hidden = insetOf(ws);
            ws.scrollbar.set(
                ((x - (view.width / 2)) * scale) - hidden.left - metrics.contentLeft,
                ((y - (view.height / 2)) * scale) - hidden.top - metrics.contentTop
            );
        };

        const draw = (view: Box, frameWorld: Box, drag: Landmark | null): Fit | null => {
            const el = canvas.current;
            if (!el) {
                return null;
            }
            const ratio = clamp(window.devicePixelRatio || 1, 1, 3);
            const px = Math.max(1, Math.round(sideRef.current * ratio));
            if (el.width !== px || el.height !== px) {
                el.width = px;
                el.height = px;
            }
            const ctx = el.getContext('2d');
            if (!ctx) {
                return null;
            }
            const box = sideRef.current;
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            ctx.clearRect(0, 0, box, box);
            const fit = fitInto(frameWorld, box, box, INSET);
            if (layer) {
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.globalAlpha = 0.92;
                ctx.drawImage(
                    layer.canvas,
                    fit.x + ((layer.raster.left - frameWorld.left) * fit.scale),
                    fit.y + ((layer.raster.top - frameWorld.top) * fit.scale),
                    layer.raster.width * fit.scale,
                    layer.raster.height * fit.scale
                );
                ctx.globalAlpha = 1;
            }
            if (drag) {
                // 只画一块矩形：每帧都要画，形状细节在这么小的图上看不出来
                ctx.fillStyle = drag.colour;
                ctx.globalAlpha = 0.92;
                ctx.fillRect(
                    fit.x + ((drag.x - frameWorld.left) * fit.scale),
                    fit.y + ((drag.y - frameWorld.top) * fit.scale),
                    Math.max(1.5, drag.w * fit.scale),
                    Math.max(1.5, drag.h * fit.scale)
                );
                ctx.globalAlpha = 1;
            }
            /*
             * 框：一层薄底加一条描边。底色让「看得见的这一块」在密集的脚本里还认
             * 得出来，描边负责边界。
             */
            const x = fit.x + ((view.left - frameWorld.left) * fit.scale);
            const y = fit.y + ((view.top - frameWorld.top) * fit.scale);
            const w = Math.max(2, view.width * fit.scale);
            const h = Math.max(2, view.height * fit.scale);
            ctx.fillStyle = ink.text;
            ctx.globalAlpha = 0.08;
            ctx.fillRect(x, y, w, h);
            ctx.globalAlpha = 1;
            ctx.strokeStyle = ink.accent;
            const line = Math.max(1, Math.round(1.5 * ratio) / ratio);
            ctx.lineWidth = line;
            ctx.strokeRect(x + (line / 2), y + (line / 2),
                Math.max(0, w - line), Math.max(0, h - line));
            return fit;
        };

        const tick = (now: number): void => {
            frame = 0;
            if (stopped) {
                return;
            }
            attach();
            const el = canvas.current;
            if (!ws || !el || sideRef.current <= 0) {
                return;
            }
            const metrics = ws.getMetrics?.();
            const scale = ws.scale || 1;
            if (!metrics || !(scale > 0)) {
                return;
            }
            const dt = last ? clamp(now - last, 1, 64) : 16;
            last = now;

            /*
             * 框画的是**看得见**的那一块，不是整块面板。
             *
             * 内置积木栏半透明盖在工作区一侧，工作区自己的宽度还是满的，所以
             * `metrics.viewWidth` 里有一条是被挡住的。按整块画，框就比实际看得见的大
             * 一圈，而且拖到头时最左（或最右）的积木会停在积木栏底下。见
             * blocks/visibleArea。
             */
            const hidden = insetOf(ws);
            const seenW = Math.max(1, metrics.viewWidth - hidden.left - hidden.right);
            const seenH = Math.max(1, metrics.viewHeight - hidden.top - hidden.bottom);
            let view = boxOf({
                left: (metrics.viewLeft + hidden.left) / scale,
                top: (metrics.viewTop + hidden.top) / scale,
                width: seenW / scale,
                height: seenH / scale
            });

            /*
             * 拖动期间（拖工作区、拖积木）积木库既不发事件、也不改画布的 transform：
             * 拖工作区挪的是拖动层，拖积木挪的是积木自己。听不到就只能按着的时候每帧看。
             */
            const nowDragged = pointerHeld() ? draggedOf(ws) : null;
            if (nowDragged !== dragged) {
                dragged = nowDragged;
                // 按下 / 松手那一刻各重画一次积木层：拿掉被拖的那串，或者把它放回落点
                marksDirty = true;
                builtAt = 0;
            }
            const live = pointerHeld() && Boolean(dragged || ws.isDragging?.());
            // 拖框、拉框、画框期间库不发事件，按着的时候每帧重画，见 framesInHand。
            if (pointerHeld() && framesInHand(ws)) {
                marksDirty = true;
            }

            if (marksDirty && now - builtAt >= rebuildGap(layer ? layer.count : 0)) {
                rebuild(now);
            }

            // 平移在取景之前算：这一帧就用挪过之后的视野，框不会慢一帧。
            let panning = false;
            if (goal && setX !== null && setY !== null) {
                /*
                 * 平移途中视野被别人挪了：让开，不再往回拉。
                 *
                 * 以前每一帧都把视野重新摆回自己的路线上，用户滚滚轮、拖工作区都被顶回去，
                 * 要等走完才松手。工作区上的滚轮和按下在 attach 里直接叫停；这里兜的是
                 * 别的路（拖滚动条、跳转到积木、代码里直接滚），差三个像素以上才算，
                 * 滚动条换算那点零头不算。
                 */
                const cx = view.left + (view.width / 2);
                const cy = view.top + (view.height / 2);
                if (Math.hypot(cx - setX, cy - setY) * scale > 3) {
                    goal = null;
                }
            }
            if (!goal) {
                setX = null;
                setY = null;
            }
            if (goal) {
                const cx = view.left + (view.width / 2);
                const cy = view.top + (view.height / 2);
                // 上一帧让它挪了，这一帧却还在原地：滚动条把我们夹住了，见 stalled
                if (wasX !== null && wasY !== null &&
                    Math.abs(cx - wasX) < 0.05 && Math.abs(cy - wasY) < 0.05) {
                    stalled += 1;
                } else {
                    stalled = 0;
                }
                wasX = cx;
                wasY = cy;
                let nx = approach(cx, goal.x, dt, PAN_RESPONSE);
                let ny = approach(cy, goal.y, dt, PAN_RESPONSE);
                if (Math.abs(goal.x - nx) < 0.5 && Math.abs(goal.y - ny) < 0.5) {
                    nx = goal.x;
                    ny = goal.y;
                    goal = null;
                } else if (stalled >= 3 || now - goalAt > PAN_DEADLINE) {
                    // 滚不过去了，或者追了太久还没到：停在这儿，别再每帧重设一次
                    goal = null;
                    nx = cx;
                    ny = cy;
                } else {
                    panning = true;
                }
                scrollTo(view, nx, ny);
                setX = goal ? nx : null;
                setY = goal ? ny : null;
                view = boxOf({
                    left: nx - (view.width / 2),
                    top: ny - (view.height / 2),
                    width: view.width,
                    height: view.height
                });
            }

            const target = worldOf(layer ? layer.box : null, view);
            world = world ? approachBox(world, target, dt, WORLD_RESPONSE) : target;
            const fit = draw(view, world, dragged ? dragBoxOf(dragged) : null);
            if (fit) {
                shown = {world, fit, view, reach: reachOf(layer ? layer.box : null) ?? world};
            }

            // 该不该再来一帧：取景还在路上、手指还按着、积木层还欠着、有东西正被拖着。
            const epsilon = fit ? (1 / Math.max(1e-6, fit.scale)) : 1;
            if (live || panning || marksDirty || !boxSettled(world, target, epsilon)) {
                nudge();
            } else {
                last = 0;
            }
        };

        /* ---- 接到工作区上 ------------------------------------------------- */

        const onChange = (event: Any): void => {
            // ui 事件是选中、开菜单这一类，积木本身没动。
            if (event && event.type === 'ui') {
                return;
            }
            marksDirty = true;
            nudge();
        };

        const attach = (): void => {
            const next = workspace.current;
            if (next === ws) {
                return;
            }
            drop?.();
            drop = null;
            ws = next;
            if (!ws) {
                return;
            }
            marksDirty = true;
            world = null;
            ws.addChangeListener(onChange);
            /*
             * 盯画布这一个元素就够，两件事：
             *
             * - `transform` 就是滚动和缩放，改了重画那个框。比听工作区的事件准：双指
             *   缩放、滚轮、代码里直接滚，走的不是同一条路。
             * - 子节点增删意味着整批积木换了。**切角色、切积木页都不发变更事件** ——
             *   那几条路径是在 `Blockly.Events.disable()` 里装载的（见 BlocksPanel
             *   的 loadPage），只听 addChangeListener 的话地图会停在上一个角色的脚本
             *   上，直到你随手改点什么才醒。
             */
            const changed = new MutationObserver(records => {
                if (records.some(record => record.type === 'childList')) {
                    marksDirty = true;
                }
                nudge();
            });
            const canvasEl = ws.getCanvas?.();
            if (canvasEl) {
                changed.observe(canvasEl,
                    {attributes: true, attributeFilter: ['transform'], childList: true});
            }
            /*
             * 平移途中用户自己动手：滚轮、按下（拖工作区、拖滚动条、点积木都从这里开始）、
             * 触摸，平移立刻让开。捕获阶段听，积木库自己处理之前就放手；落在小地图上的
             * 不算，那是在给平移换目标。
             */
            const host = ws.getInjectionDiv?.() as HTMLElement | undefined;
            const giveWay = (event: Event): void => {
                if (goal && !root.current?.contains(event.target as Node)) {
                    goal = null;
                    setX = null;
                    setY = null;
                }
            };
            host?.addEventListener('wheel', giveWay, {capture: true, passive: true});
            host?.addEventListener('pointerdown', giveWay, {capture: true});
            host?.addEventListener('touchstart', giveWay, {capture: true, passive: true});
            drop = () => {
                ws.removeChangeListener(onChange);
                changed.disconnect();
                host?.removeEventListener('wheel', giveWay, {capture: true});
                host?.removeEventListener('pointerdown', giveWay, {capture: true});
                host?.removeEventListener('touchstart', giveWay, {capture: true});
            };
        };

        readInk();
        const themed = new MutationObserver(() => {
            readInk();
            nudge();
        });
        themed.observe(document.documentElement,
            {attributes: true, attributeFilter: ['class', 'style', 'data-theme']});
        /*
         * 兜底：工作区是异步注入的，注入之前这里什么都没有；换角色时换的是另一个
         * 实例，也得有人来看一眼。比较一次引用而已，空转的代价可以忽略。
         */
        const waiting = window.setInterval(() => {
            if (workspace.current !== ws) {
                nudge();
            }
        }, 200);
        const onResize = (): void => nudge();
        window.addEventListener('resize', onResize);
        /*
         * 拖动开始时积木库不发事件，帧循环要有人叫醒；之后由 tick 自己每帧续上，松手
         * 那一帧看见没人在拖了就停。只在按着时叫，平时指针晃不起帧循环。
         */
        const onPointerMove = (): void => {
            if (ws && pointerHeld()) {
                nudge();
            }
        };
        window.addEventListener('pointermove', onPointerMove, {capture: true, passive: true});
        const host = root.current?.parentElement;
        const sized = host && typeof ResizeObserver === 'function' ?
            new ResizeObserver(() => nudge()) : null;
        sized?.observe(host as Element);
        nudge();

        /* ---- 手指落在地图上 ----------------------------------------------- */

        const el = root.current;
        const aim = (event: PointerEvent): void => {
            const map = canvas.current;
            if (!map || !shown) {
                return;
            }
            const box = map.getBoundingClientRect();
            const point = worldAt(shown.world, shown.fit,
                event.clientX - box.left, event.clientY - box.top);
            goal = centreWithin(shown.reach, shown.view, point);
            // 新目标，重新开始数「挪没挪动」，也重新开始计时
            stalled = 0;
            wasX = null;
            wasY = null;
            setX = null;
            setY = null;
            goalAt = performance.now();
            nudge();
        };
        const onDown = (event: PointerEvent): void => {
            if (event.button !== 0 || (event.target as HTMLElement)?.dataset?.grip) {
                return;
            }
            event.preventDefault();
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            aim(event);
        };
        const onMove = (event: PointerEvent): void => {
            const target = event.currentTarget as HTMLElement;
            if (target.hasPointerCapture?.(event.pointerId)) {
                aim(event);
            }
        };
        const onUp = (event: PointerEvent): void => {
            (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
        };
        el?.addEventListener('pointerdown', onDown);
        el?.addEventListener('pointermove', onMove);
        el?.addEventListener('pointerup', onUp);
        el?.addEventListener('pointercancel', onUp);

        return () => {
            stopped = true;
            wake.current = () => undefined;
            if (frame) {
                window.cancelAnimationFrame(frame);
            }
            window.clearInterval(waiting);
            window.removeEventListener('resize', onResize);
            window.removeEventListener('pointermove', onPointerMove, {capture: true});
            themed.disconnect();
            sized?.disconnect();
            drop?.();
            el?.removeEventListener('pointerdown', onDown);
            el?.removeEventListener('pointermove', onMove);
            el?.removeEventListener('pointerup', onUp);
            el?.removeEventListener('pointercancel', onUp);
        };
    }, [workspace]);

    /* ---- 拖左上角改大小 ---------------------------------------------------- */

    const grip = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (event.button !== 0) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        const start = {x: event.clientX, y: event.clientY, side};
        const target = event.currentTarget;
        target.setPointerCapture(event.pointerId);
        let now = side;
        /*
         * 把手在靠工作区里侧的那个角，往远离地图那个角的方向拖是变大 —— 地图钉在
         * 哪个角，哪个方向就反过来。
         */
        const sx = corner.endsWith('right') ? -1 : 1;
        const sy = corner.startsWith('bottom') ? -1 : 1;
        const move = (e: PointerEvent): void => {
            // 两个方向取动得多的那个，斜着拖不会跳。
            const dx = (e.clientX - start.x) * sx;
            const dy = (e.clientY - start.y) * sy;
            now = clamp(start.side + (Math.abs(dx) >= Math.abs(dy) ? dx : dy),
                MINIMAP_SIZE_MIN, MINIMAP_SIZE_MAX);
            setDragSize(now);
        };
        const done = (): void => {
            target.releasePointerCapture?.(event.pointerId);
            target.removeEventListener('pointermove', move);
            target.removeEventListener('pointerup', done);
            target.removeEventListener('pointercancel', done);
            setDragSize(null);
            onSize(Math.round(now));
        };
        target.addEventListener('pointermove', move);
        target.addEventListener('pointerup', done);
        target.addEventListener('pointercancel', done);
    };

    return (
        <div
            ref={root}
            className={`blocks-minimap is-${corner}${dragSize === null ? '' : ' is-resizing'}`}
            style={{width: side, height: side}}
            role="navigation"
            aria-label={t('代码小地图')}
            title={t('点击或拖动以将工作区移至此处')}
        >
            <canvas ref={canvas} className="blocks-minimap-canvas" aria-hidden="true" />
            <div
                className="blocks-minimap-grip"
                data-grip="true"
                title={t('拖动改大小')}
                onPointerDown={grip}
            />
        </div>
    );
};

export default Minimap;
