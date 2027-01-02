import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {engine} from '@/vm/engine';
import {leaseStage} from '@/stage/stageLease';
import {holdProjection, projectionAt, releaseProjection} from '@/stage/heldProjection';
import {setHandedBack} from '@/stage/leaseState';
import {t} from '@/i18n';
import {onThemeApplied} from '@/themes/apply';
import {
    INDEX_MASK, SLOT_MASK, SLOT_SHIFT, makeCell, manager, terrainFullTile,
    type MapObject, type Terrain, type Tilemap, type TileLayer, type TilemapStore, type Tileset
} from './api';
import {polygonOf, tracePolygon} from './shapes';
import {isPanGesture, mapCursor, panCamera} from './pan';
import {drawTileImage, markColour} from './editor/thumbs';
import {
    Stroke, brushFor, floodCells, lineCells, stampCell, stampFromCells, type Brush
} from './edit';
import {sessionOf, update, type Selection, type Session} from './session';
import {isFlat, markersOf, updateMarker} from './api';
import {addObjectOp, objectChangedOp, snapshotObject} from './ops';
import {Finder, PixelStroke, cancelStroke, colourAt, layerShift, pixelStep, settleStroke, tipOf, type Pen, type Problem} from './pixels';

/**
 * 地图页中间那块：真实的舞台（借来的，见 stage/stageLease.ts）加一层画格线和工具预览的画布。
 *
 * 看到的就是作品里的样子 —— 地图、角色、光照都是渲染器真画出来的。和「光与粒子」页不同的是
 * 这里要能把整张地图挪来挪去、放大缩小着看，而地图通常比舞台大：所以借来舞台之后，把渲染器
 * 的投影换成编辑器自己的镜头（和相机扩展是同一个办法），离开时换回去。作品里的东西一样没动。
 *
 * 坐标有三套：
 *   视图坐标  这块区域里的 CSS 像素，左上角是原点
 *   舞台坐标  Scratch 的 x / y，y 向上
 *   格子      第几列第几行（经 VM 的 toMap，算进了地图角色的位置、大小、方向）
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface HoverInfo {
    c: number;
    r: number;
    x: number;
    y: number;
    tile: string;
}

export interface MapViewProps {
    /** 只能看不能改：工具都不生效，拖动是挪画布。 */
    readOnly?: boolean;
    spriteId: string;
    target: Any;
    store: TilemapStore;
    map: Tilemap;
    layer: TileLayer | null;
    session: Session;
    revision: number;
    /** 地形工具手上拿着的那一种。 */
    terrain: {tileset: Tileset; terrain: Terrain} | null;
    onHover: (info: HoverInfo | null) => void;
    /**
     * 画布四边被浮着的卡片挡住多少（CSS 像素）。「看整张地图」把地图放进没被挡住的那一块的正中，
     * 不然它会落到左卡片底下。不给就是整块都能用。
     */
    insets?: {left: number; top: number; right: number; bottom: number};
    /** 外壳替工具定好的几样选项；不给时这些全靠 Shift 之类的修饰键（老行为）。 */
    options?: MapViewOptions;
    /** 吸管取到了瓦片（外壳要跟着把工具换回画笔、页签换回瓦片）。 */
    onPick?: () => void;
}

export interface MapViewOptions {
    /** 矩形只画边。按住 Shift 临时反过来。 */
    rectOutline?: boolean;
    /** 油漆桶填整层同一种的。按住 Shift 临时反过来。 */
    bucketAll?: boolean;
    /** 矩形、油漆桶往下画的是什么：瓦片（默认）、手上的地形、手上的染色。 */
    content?: 'tiles' | 'terrain' | 'tint';
    /** 物件工具只选和挪（'pick'），还是点空地就放一个（'place'，默认）。 */
    markTool?: 'pick' | 'place' | 'pan';
    /** 放下去的标记带着这个角色（「摆角色」）。 */
    markSprite?: string | null;
    /** 不画标记，也点不中它们。 */
    hideMarkers?: boolean;
    /** 画像素工具手上的笔；不能画像素时不给。 */
    pixel?: {pen: Pen; onColour: (colour: string) => void; say: (problem: Problem) => void};
}

// 一千格见方的地图也要能整张看全（实测 136 万格一帧 1.2 毫秒，不用另做缩略图）
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 24;
/** 一格在屏幕上小于这么多像素就不画格线：挤成一片灰，什么也看不出。 */
const GRID_MIN_PX = 5;
/** 瓦片图的一个像素在屏幕上到这么大，才画像素网格。 */
const PIXEL_GRID_MIN_PX = 6;
/** 工具预览一次最多画这么多格的瓦片影子，再多只画外框。 */
const GHOST_LIMIT = 600;

/** 「摆角色」的标记上画的那个角色：造型的图按资源 id 记着，解出来之前是 null。 */
const spriteImages = new Map<string, HTMLImageElement>();

type Quad = Array<[number, number]>;

interface Drag {
    kind: 'pan' | 'paint' | 'erase' | 'line' | 'rect' | 'pick' | 'select' | 'move' | 'terrain' | 'objmove' | 'objnew' | 'tint' | 'pixel' | 'ink';
    /** 染色工具：这一笔染成几号（0 是去掉）。 */
    tintIndex?: number;
    /** 矩形、直线、油漆桶这一笔画的不是瓦片：是手上的地形，或者手上的染色。 */
    fill?: 'terrain' | 'tint';
    startView: {x: number; y: number};
    startCam: {x: number; y: number};
    c0: number;
    r0: number;
    c: number;
    r: number;
    stroke: Stroke | null;
    pixels?: PixelStroke;
    brush: Brush | null;
    shift: boolean;
    selection?: Selection;
    /** 地形工具：这一笔是在擦。 */
    erase?: boolean;
    /** 物件工具：拖着的那个物件、按下时它在哪儿、按下和现在的地图坐标。 */
    object?: MapObject;
    ox?: number;
    oy?: number;
    /** 拖物件：拖之前它的样子，松手时拿来记撤销。 */
    before?: MapObject;
    mx?: number;
    my?: number;
    nx?: number;
    ny?: number;
}

const cssVar = (name: string, fallback: string): string =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

const MapView: React.FC<MapViewProps> = props => {
    const P = useRef(props);
    P.current = props;
    const viewEl = useRef<HTMLDivElement>(null);
    const stageEl = useRef<HTMLDivElement>(null);
    const overlayEl = useRef<HTMLCanvasElement>(null);
    const [size, setSize] = useState({w: 0, h: 0});
    const [lost, setLost] = useState(false);
    const [cursor, setCursor] = useState('crosshair');
    const drag = useRef<Drag | null>(null);
    const hover = useRef<{c: number; r: number} | null>(null);
    /** 指针离哪个格子角最近（四角地形是按角刷的）。 */
    const hoverVertex = useRef<{c: number; r: number} | null>(null);
    /** 画像素：指针在当前图层的地图坐标里的哪里，和上次量到的一个像素多大。 */
    const hoverPoint = useRef<[number, number] | null>(null);
    const pixelSize = useRef<[number, number] | null>(null);
    const lastPainted = useRef<{c: number; r: number} | null>(null);
    const spaceHeld = useRef(false);
    const projection = useRef<Any>(null);
    const [, setThemeRevision] = useState(0);
    // 预览那层的颜色是读主题令牌画的，主题换了要重画
    useEffect(() => onThemeApplied(() => setThemeRevision(n => n + 1)), []);
    const {session, target, map, spriteId} = props;

    /*
     * ---- 点了绿旗：舞台还给舞台区 ----
     * 作品跑起来要的是它自己的镜头、全屏和输入，和这一页借着舞台画地图的镜头抢同一块画布
     * （镜头积木一动地图页就跟着歪，全屏只剩一句「舞台在编辑器里」）。停下来再借回来。
     */
    const [yielded, setYielded] = useState(false);
    useEffect(() => {
        const runtime = engine.vm.runtime;
        const onStart = (): void => {
            setYielded(true);
            setHandedBack(true);
        };
        const onStop = (): void => {
            setYielded(false);
            setHandedBack(false);
        };
        runtime.on('PROJECT_START', onStart);
        runtime.on('PROJECT_STOP_ALL', onStop);
        runtime.on('PROJECT_RUN_STOP', onStop);
        return () => {
            runtime.off('PROJECT_START', onStart);
            runtime.off('PROJECT_STOP_ALL', onStop);
            runtime.off('PROJECT_RUN_STOP', onStop);
            setHandedBack(false);
        };
    }, []);

    /* ---- 舞台借进来，离开时把投影还回去 ---- */
    useLayoutEffect(() => {
        const el = stageEl.current;
        if (!el || yielded) {
            return undefined;
        }
        setLost(false);
        const release = leaseStage(el, () => setLost(true));
        return () => {
            // 投影还回去：借用期间舞台尺寸变了、作品的镜头写过的，都在 releaseProjection 里放回
            const renderer = engine.vm.runtime.renderer;
            if (renderer) {
                releaseProjection(renderer, projection);
            }
            projection.current = null;
            release();
        };
    }, [yielded]);

    /* ---- 量这块地方多大 ---- */
    useLayoutEffect(() => {
        const el = viewEl.current;
        if (!el) {
            return undefined;
        }
        const measure = (): void => setSize({w: el.clientWidth, h: el.clientHeight});
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    /* ---- 第一次进来：镜头对到整张地图 ---- */
    const fit = (): void => {
        if (size.w <= 0 || size.h <= 0) {
            return;
        }
        const tm = manager();
        const full: number[] = tm.constructor.grid.sizeOf(map);
        const centre = tm.toStage(target, map, full[0] / 2, full[1] / 2);
        const scale = Math.abs(target.size || 100) / 100;
        const iso = map.orientation === 'iso';
        // 等距：菱形的外接框，宽高都是「列数 + 行数」个半格
        const w = (iso ? (map.cols + map.rows) * map.tileWidth / 2 : full[0]) * scale;
        const h = (iso ? (map.cols + map.rows) * map.tileHeight / 2 : full[1]) * scale;
        // 被卡片挡住的边让出来；窄到让完不剩什么的时候就不让了（不然地图缩成一个点）
        const inset = P.current.insets ?? {left: 0, top: 0, right: 0, bottom: 0};
        const tight = size.w - inset.left - inset.right < 160 || size.h - inset.top - inset.bottom < 120;
        const left = tight ? 0 : inset.left;
        const top = tight ? 0 : inset.top;
        const freeW = size.w - left - (tight ? 0 : inset.right);
        const freeH = size.h - top - (tight ? 0 : inset.bottom);
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min((freeW - 48) / w, (freeH - 48) / h)));
        // 地图的正中落在没被挡住那一块的正中
        const fx = left + (freeW / 2);
        const fy = top + (freeH / 2);
        update(spriteId, {
            camX: centre[0] - ((fx - (size.w / 2)) / zoom),
            camY: centre[1] + ((fy - (size.h / 2)) / zoom),
            zoom
        });
    };
    useEffect(() => {
        if (session.zoom === 0 && size.w > 0) {
            fit();
        }
        // 只在「还没定过镜头」时自动对一次
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.zoom, size.w, size.h, map.id]);

    const zoom = session.zoom || 1;

    /* ---- 把渲染器的投影换成编辑器的镜头 ---- */
    useLayoutEffect(() => {
        if (size.w <= 0 || lost || yielded) {
            // 舞台被别处借走了：投影也不再归这一页管（是别人的就不动）
            const renderer = engine.vm.runtime.renderer;
            if (lost && renderer) {
                releaseProjection(renderer, projection);
            }
            return undefined;
        }
        engine.setStageDisplaySize(size.w, size.h);
        const renderer = engine.vm.runtime.renderer;
        if (!renderer) {
            return undefined;
        }
        const apply = (): void => {
            projection.current = projectionAt(session.camX, session.camY, size.w / zoom, size.h / zoom);
            /*
             * 不能「每帧看一眼、被换掉就写回来」：作品里的镜头扩展每走一步都写投影，VM 一秒 60 步、
             * 显示器一秒 240 帧，两边轮流赢，画面一秒闪 240 次。改成由这一页说了算，见 heldProjection。
             */
            holdProjection(renderer, projection, projection.current);
        };
        apply();
        let frame = 0;
        const watch = (): void => {
            /*
             * 画布被舞台面板接回去了：换角色时这一页会重新挂一次，前一次归还舞台的通知晚到，
             * 舞台面板照着它把画布搬回自己那儿，而这时舞台其实已经又借给这一页了。搬回来。
             */
            const el = stageEl.current;
            if (el && renderer.canvas && !el.contains(renderer.canvas)) {
                engine.mountStage(el);
                engine.setStageDisplaySize(size.w, size.h);
                apply();
            }
            frame = requestAnimationFrame(watch);
        };
        frame = requestAnimationFrame(watch);
        return () => cancelAnimationFrame(frame);
    }, [size.w, size.h, session.camX, session.camY, zoom, lost, yielded]);

    /* ---- 坐标换算 ---- */
    const viewToStage = (vx: number, vy: number): [number, number] =>
        [session.camX + ((vx - (size.w / 2)) / zoom), session.camY - ((vy - (size.h / 2)) / zoom)];
    const stageToView = (x: number, y: number): [number, number] =>
        [(size.w / 2) + ((x - session.camX) * zoom), (size.h / 2) - ((y - session.camY) * zoom)];
    const geo = useRef({viewToStage, stageToView});
    geo.current = {viewToStage, stageToView};

    const cellAtView = (vx: number, vy: number): {c: number; r: number; x: number; y: number} => {
        const [x, y] = geo.current.viewToStage(vx, vy);
        const p = manager().cellAtStage(P.current.target, P.current.map, x, y);
        return {c: p[0], r: p[1], x, y};
    };
    /** 视图里一点的地图坐标（单位）。snap 为真时对齐到半格。 */
    const mapPointAtView = (vx: number, vy: number, snap: boolean): {x: number; y: number} => {
        const [x, y] = geo.current.viewToStage(vx, vy);
        const p = manager().toMap(P.current.target, P.current.map, x, y);
        if (!snap) {
            return {x: p[0], y: p[1]};
        }
        const hw = P.current.map.tileWidth / 2;
        const hh = P.current.map.tileHeight / 2;
        return {x: Math.round(p[0] / hw) * hw, y: Math.round(p[1] / hh) * hh};
    };
    /** 地图坐标 → 视图坐标。 */
    const mapToView = (mx: number, my: number): [number, number] => {
        const s = manager().toStage(P.current.target, P.current.map, mx, my);
        return geo.current.stageToView(s[0], s[1]);
    };
    /** 视图坐标 ↔ 当前图层的地图坐标：视差层画出来的位置和地图差一截。 */
    const layerPointAtView = (vx: number, vy: number): [number, number] => {
        const {target: owner, map: m, layer} = P.current;
        const [x, y] = geo.current.viewToStage(vx, vy);
        const [dx, dy] = layer ? layerShift(owner, m, layer) : [0, 0];
        const p = manager().toMap(owner, m, x - dx, y - dy);
        return [p[0], p[1]];
    };
    const layerToView = (mx: number, my: number): [number, number] => {
        const {target: owner, map: m, layer} = P.current;
        const s = manager().toStage(owner, m, mx, my);
        const [dx, dy] = layer ? layerShift(owner, m, layer) : [0, 0];
        return geo.current.stageToView(s[0] + dx, s[1] + dy);
    };
    /** 视图里这一点落在哪个物件上：点状的看离得近不近，区域看在不在框里；后放的在上面。 */
    const objectAtView = (vx: number, vy: number): MapObject | null => {
        const objects = P.current.options?.hideMarkers ? [] : markersOf(P.current.map);
        for (let i = objects.length - 1; i >= 0; i--) {
            const object = objects[i];
            const [ax, ay] = mapToView(object.x, object.y);
            if ((object.w > 0 || object.h > 0) && P.current.map.orientation === 'iso') {
                // 区域在画面上是斜的：换到格子平面上比
                const at = mapPointAtView(vx, vy, false);
                if (at.x >= object.x && at.x <= object.x + object.w && at.y >= object.y && at.y <= object.y + object.h) {
                    return object;
                }
            } else if (object.w > 0 || object.h > 0) {
                const [bx, by] = mapToView(object.x + object.w, object.y + object.h);
                if (vx >= Math.min(ax, bx) - 3 && vx <= Math.max(ax, bx) + 3 && vy >= Math.min(ay, by) - 3 &&
                    vy <= Math.max(ay, by) + 3) {
                    return object;
                }
            } else if (Math.hypot(vx - ax, vy - ay) <= 9) {
                return object;
            }
        }
        return null;
    };

    /** 视图里一点离哪个格子角最近：第几条竖线、第几条横线。 */
    const vertexAtView = (vx: number, vy: number): {c: number; r: number} => {
        const [x, y] = geo.current.viewToStage(vx, vy);
        const p = manager().toMap(P.current.target, P.current.map, x, y);
        return {c: Math.round(p[0] / P.current.map.tileWidth), r: Math.round(p[1] / P.current.map.tileHeight)};
    };
    /** 地形工具落在哪儿：四角地形落在角上，别的落在格子上。 */
    const terrainPoint = (vx: number, vy: number): {c: number; r: number} => {
        if (P.current.terrain?.terrain.mode === 'corner') {
            return vertexAtView(vx, vy);
        }
        const at = cellAtView(vx, vy);
        return {c: at.c, r: at.r};
    };
    const paintTerrain = (d: Drag, points: Array<[number, number]>): void => {
        const p = P.current;
        if (!d.stroke || !p.terrain || !p.layer) {
            return;
        }
        const edits = manager().terrainEdits(p.target, p.map, p.layer, p.terrain.tileset, p.terrain.terrain,
            points, !d.erase, p.terrain.terrain.mode === 'corner');
        d.stroke.overwrite(edits);
    };

    /** 地图坐标里的一个矩形在视图里的四个角（正交是矩形，等距是菱形）。 */
    const mapQuad = (x0: number, y0: number, x1: number, y1: number): Quad =>
        [mapToView(x0, y0), mapToView(x1, y0), mapToView(x1, y1), mapToView(x0, y1)];
    /** 一个格子范围（含两端）在视图里的轮廓。交错等距、六边形：单独一格是它的真轮廓，一片是外接的框。 */
    const cellsQuad = (c0: number, r0: number, c1: number, r1: number): Quad => {
        const m = P.current.map;
        if (!isFlat(m)) {
            const grid = manager().constructor.grid;
            if (c0 === c1 && r0 === r1) {
                const flat: number[] = grid.polygonOf(m, c0, r0);
                const out: Quad = [];
                for (let i = 0; i < flat.length; i += 2) {
                    out.push(mapToView(flat[i], flat[i + 1]));
                }
                return out;
            }
            let x0 = Infinity;
            let y0 = Infinity;
            let x1 = -Infinity;
            let y1 = -Infinity;
            // 两行就够定左右（一行奇一行偶），首尾两行定上下
            const rows = [Math.min(r0, r1), Math.min(r0, r1) + 1, Math.max(r0, r1)];
            for (const r of rows) {
                if (r > Math.max(r0, r1)) {
                    continue;
                }
                for (const col of [Math.min(c0, c1), Math.max(c0, c1)]) {
                    const flat: number[] = grid.polygonOf(m, col, r);
                    for (let i = 0; i < flat.length; i += 2) {
                        x0 = Math.min(x0, flat[i]);
                        x1 = Math.max(x1, flat[i]);
                        y0 = Math.min(y0, flat[i + 1]);
                        y1 = Math.max(y1, flat[i + 1]);
                    }
                }
            }
            return mapQuad(x0, y0, x1, y1);
        }
        return mapQuad(Math.min(c0, c1) * m.tileWidth, Math.min(r0, r1) * m.tileHeight,
            (Math.max(c0, c1) + 1) * m.tileWidth, (Math.max(r0, r1) + 1) * m.tileHeight);
    };
    /** 一个格子范围（含两端）在视图里的外接矩形。 */
    const cellsRect = (c0: number, r0: number, c1: number, r1: number): [number, number, number, number] => {
        const q = cellsQuad(c0, r0, c1, r1);
        const xs = q.map(point => point[0]);
        const ys = q.map(point => point[1]);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
    };
    /** 把四边形描成路径。正交地图对齐到半像素，线是实的。 */
    const traceQuad = (c: CanvasRenderingContext2D, q: Quad): void => {
        const crisp = P.current.map.orientation === 'ortho';
        c.beginPath();
        q.forEach(([x, y], i) => {
            const px = crisp ? Math.round(x) + 0.5 : x;
            const py = crisp ? Math.round(y) + 0.5 : y;
            if (i === 0) {
                c.moveTo(px, py);
            } else {
                c.lineTo(px, py);
            }
        });
        c.closePath();
    };
    const localPt = (e: {clientX: number; clientY: number}): {x: number; y: number} => {
        const rect = viewEl.current?.getBoundingClientRect();
        return {x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0)};
    };

    /* ---- 画那层预览 ---- */
    const tilesetOfCell = (cell: number): Tileset | null => {
        const id = P.current.map.tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK];
        return id ? P.current.store.getTileset(id) : null;
    };
    const drawTile = (
        c: CanvasRenderingContext2D, cell: number, x: number, y: number, w: number, h: number
    ): void => {
        const tileset = tilesetOfCell(cell);
        const index = cell & INDEX_MASK;
        const rects: Uint16Array | undefined = tileset?.atlas?.rects;
        if (!tileset || !tileset.image || !rects || index < 1 || index > tileset.count) {
            return;
        }
        const flip = (cell >>> 22) & 7;
        // 大瓦片比一格大，而且不从这一格的左上角画起：按它在图块集里的大小和原点摆
        const res = tileset.resolution || 1;
        const iso = P.current.map.orientation !== 'ortho';
        const kx = w / (tileset.tileWidth * res);
        // 等距：图不拉伸，比格子高的（立起来的东西）底边对齐
        const ky = iso ? kx : h / (tileset.tileHeight * res);
        const origin = tileset.tiles[index]?.origin;
        // 画多大按图集里的大小（不算格子之间的留空）
        const dw = rects[(index * 4) + 2] * kx;
        const dh = rects[(index * 4) + 3] * ky;
        const dx = x + ((origin ? origin[0] : 0) * res * kx);
        const dy = y + ((origin ? origin[1] : 0) * res * ky) + (iso ? h - (tileset.tileHeight * res * ky) : 0);
        c.save();
        c.translate(dx + (dw / 2), dy + (dh / 2));
        // 和着色器同一个顺序：先转置，再水平、垂直翻
        if (flip & 1) {
            c.scale(-1, 1);
        }
        if (flip & 2) {
            c.scale(1, -1);
        }
        if (flip & 4) {
            c.transform(0, 1, 1, 0, 0, 0);
        }
        drawTileImage(c, tileset, index, -dw / 2, -dh / 2, dw, dh);
        c.restore();
    };

    /**
     * 一个角色现在的样子（给带着角色的标记用）：图、在舞台上多大、造型中心在图里的哪儿（都是舞台单位）。
     * 图还没解出来时是 null，解出来以后自己再画一遍。
     */
    const spriteLook = (name: string): {image: HTMLImageElement; w: number; h: number; cx: number; cy: number} | null => {
        const sprite = engine.vm.runtime.getSpriteTargetByName(name);
        const costume = sprite?.sprite?.costumes?.[sprite.currentCostume];
        if (!sprite || !costume?.asset || !Array.isArray(costume.size)) {
            return null;
        }
        const key = String(costume.assetId ?? costume.md5);
        let image = spriteImages.get(key);
        if (!image) {
            image = new Image();
            image.onload = () => redraw.current();
            try {
                image.src = costume.asset.encodeDataURI();
            } catch {
                return null;
            }
            spriteImages.set(key, image);
        }
        if (!image.complete || !image.naturalWidth) {
            return null;
        }
        const k = Math.abs(sprite.size || 100) / 100;
        const res = costume.bitmapResolution || 1;
        return {
            image, w: costume.size[0] * k, h: costume.size[1] * k,
            cx: (costume.rotationCenterX / res) * k, cy: (costume.rotationCenterY / res) * k
        };
    };

    const draw = (): void => {
        const canvas = overlayEl.current;
        if (!canvas || size.w <= 0) {
            return;
        }
        const dpr = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
            canvas.width = Math.round(size.w * dpr);
            canvas.height = Math.round(size.h * dpr);
        }
        const c = canvas.getContext('2d');
        if (!c) {
            return;
        }
        const p = P.current;
        const m = p.map;
        const s = p.session;
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.clearRect(0, 0, size.w, size.h);
        c.imageSmoothingEnabled = false;
        const accent = cssVar('--g-accent', '#2d8cff');

        const [sx0, sy0] = stageToView(-engine.stageWidth / 2, engine.stageHeight / 2);
        // 舞台和地图以外的地方什么都没有（渲染器清成白的）：压暗，不然深色界面里是刺眼的一大块白
        {
            let c0 = 0;
            let r0 = 0;
            let c1 = m.cols;
            let r1 = m.rows;
            for (const layer of m.layers) {
                const used = layer.data().bounds();
                if (used) {
                    c0 = Math.min(c0, used.c0);
                    r0 = Math.min(r0, used.r0);
                    c1 = Math.max(c1, used.c1);
                    r1 = Math.max(r1, used.r1);
                }
            }
            const used = cellsQuad(c0, r0, c1 - 1, r1 - 1);
            c.save();
            c.globalAlpha = 0.9;
            // 用不透明版的 --g-opaque-page：背景图主题里 --g-page 带面板透明度，叠在白色舞台画布上会泛成一层浅灰
            c.fillStyle = cssVar('--g-opaque-page', cssVar('--g-page', '#1a1d24'));
            c.fillRect(0, 0, size.w, size.h);
            c.globalAlpha = 1;
            c.globalCompositeOperation = 'destination-out';
            c.fillRect(sx0, sy0, engine.stageWidth * zoom, engine.stageHeight * zoom);
            traceQuad(c, used);
            c.fill();
            c.restore();
        }
        // 舞台的范围：一条虚线，知道游戏开始时看得见的是哪一块
        c.save();
        c.setLineDash([6, 5]);
        c.strokeStyle = 'rgba(255,255,255,0.75)';
        c.lineWidth = 1;
        c.strokeRect(Math.round(sx0) + 0.5, Math.round(sy0) + 0.5, engine.stageWidth * zoom, engine.stageHeight * zoom);
        c.setLineDash([]);
        c.restore();

        // 地图的名义范围
        const iso = m.orientation === 'iso';
        const flat = isFlat(m);
        const nominal = cellsQuad(0, 0, m.cols - 1, m.rows - 1);
        const [bx, by, bw, bh] = cellsRect(0, 0, m.cols - 1, m.rows - 1);
        // 一格在屏幕上多大：等距时看菱形的宽
        const cellW = iso ? bw / ((m.cols + m.rows) / 2) : bw / m.cols;
        const cellH = iso ? bh / ((m.cols + m.rows) / 2) : bh / m.rows;

        // 看得见的格子范围：视图的四个角各落在哪一格
        const corners = [cellAtView(0, 0), cellAtView(size.w, 0), cellAtView(0, size.h), cellAtView(size.w, size.h)];
        // 行错开的摆法：四个角围住的范围再放一圈
        const slack = flat ? 0 : 1;
        const vc0 = Math.min(...corners.map(at => at.c)) - slack;
        const vc1 = Math.max(...corners.map(at => at.c)) + slack;
        const vr0 = Math.min(...corners.map(at => at.r)) - slack;
        const vr1 = Math.max(...corners.map(at => at.r)) + slack;

        // 实心的格子涂出来
        // 实心的格子按碰撞形状涂出来，单向平台在顶上画一道
        const world = s.showCollision && (vc1 - vc0 + 1) * (vr1 - vr0 + 1) < 40000 ? manager().worldOf(p.target) : null;
        if (world) {
            c.save();
            for (let r = vr0; r <= vr1; r++) {
                for (let col = vc0; col <= vc1; col++) {
                    const kind = world.probe(col, r);
                    if (kind === 0) {
                        continue;
                    }
                    if (!flat) {
                        // 交错等距、六边形不认碰撞形状：整格涂上
                        traceQuad(c, cellsQuad(col, r, col, r));
                        c.fillStyle = kind === 1 ? 'rgba(250, 89, 76, 0.38)' : 'rgba(255, 180, 84, 0.3)';
                        c.fill();
                        continue;
                    }
                    if (iso) {
                        // 等距：形状是格子平面上的，每个顶点各自压到菱形里
                        const points: Array<[number, number]> = kind === 1 ? polygonOf(world.shape) : (() => {
                            const top = world.shape.kind === 0 ? world.shape.b : 0;
                            return [[0, top], [1, top], [1, top + 0.25], [0, top + 0.25]] as Array<[number, number]>;
                        })();
                        traceQuad(c, points.map(([px, py]) => mapToView((col + px) * m.tileWidth, (r + py) * m.tileHeight)));
                        c.fillStyle = kind === 1 ? 'rgba(250, 89, 76, 0.38)' : 'rgba(255, 180, 84, 0.45)';
                        c.fill();
                        if (kind === 1 && cellW >= 10) {
                            c.strokeStyle = 'rgba(250, 89, 76, 0.9)';
                            c.lineWidth = 1;
                            c.stroke();
                        }
                        continue;
                    }
                    const [x, y, w, h] = cellsRect(col, r, col, r);
                    if (kind === 1) {
                        tracePolygon(c, polygonOf(world.shape), x, y, w, h);
                        c.fillStyle = 'rgba(250, 89, 76, 0.38)';
                        c.fill();
                        if (w >= 10) {
                            c.strokeStyle = 'rgba(250, 89, 76, 0.9)';
                            c.lineWidth = 1;
                            c.stroke();
                        }
                    } else {
                        const top = y + ((world.shape.kind === 0 ? world.shape.b : 0) * h);
                        c.fillStyle = 'rgba(255, 180, 84, 0.3)';
                        c.fillRect(x, top, w, Math.max(2, h * 0.25));
                        c.fillStyle = '#ffb454';
                        c.fillRect(x, top, w, Math.max(2, Math.min(3, h * 0.12)));
                    }
                }
            }
            c.restore();
        }

        // 格线：只画地图范围里的
        if (s.showGrid && cellW >= GRID_MIN_PX) {
            c.beginPath();
            const gc0 = Math.max(0, vc0);
            const gc1 = Math.min(m.cols, vc1 + 1);
            const gr0 = Math.max(0, vr0);
            const gr1 = Math.min(m.rows, vr1 + 1);
            if (!flat) {
                // 行错开的摆法：一格一格描轮廓；太多了就不描
                if ((gc1 - gc0) * (gr1 - gr0) <= 6000) {
                    for (let r = gr0; r < gr1; r++) {
                        for (let col = gc0; col < gc1; col++) {
                            const q = cellsQuad(col, r, col, r);
                            c.moveTo(q[0][0], q[0][1]);
                            for (let i = 1; i < q.length; i++) {
                                c.lineTo(q[i][0], q[i][1]);
                            }
                            c.closePath();
                        }
                    }
                }
            } else if (iso) {
                // 等距：每条线两头各算一次
                for (let col = gc0; col <= gc1; col++) {
                    c.moveTo(...mapToView(col * m.tileWidth, gr0 * m.tileHeight));
                    c.lineTo(...mapToView(col * m.tileWidth, gr1 * m.tileHeight));
                }
                for (let r = gr0; r <= gr1; r++) {
                    c.moveTo(...mapToView(gc0 * m.tileWidth, r * m.tileHeight));
                    c.lineTo(...mapToView(gc1 * m.tileWidth, r * m.tileHeight));
                }
            }
            for (let col = gc0; flat && !iso && col <= gc1; col++) {
                const x = Math.round(bx + (col * cellW)) + 0.5;
                c.moveTo(x, Math.max(0, by + (gr0 * cellH)));
                c.lineTo(x, Math.min(size.h, by + (gr1 * cellH)));
            }
            for (let r = gr0; flat && !iso && r <= gr1; r++) {
                const y = Math.round(by + (r * cellH)) + 0.5;
                c.moveTo(Math.max(0, bx + (gc0 * cellW)), y);
                c.lineTo(Math.min(size.w, bx + (gc1 * cellW)), y);
            }
            // 深浅两道叠着画：亮的瓦片和暗的瓦片上都看得见
            c.strokeStyle = 'rgba(0,0,0,0.22)';
            c.lineWidth = 1;
            c.stroke();
            c.strokeStyle = 'rgba(255,255,255,0.16)';
            c.stroke();
        }
        c.strokeStyle = accent;
        c.lineWidth = 1.5;
        traceQuad(c, nominal);
        c.stroke();

        // 选区
        const sel = drag.current?.selection ?? s.selection;
        if (sel) {
            c.save();
            if (!flat && (sel.c1 - sel.c0 + 1) * (sel.r1 - sel.r0 + 1) <= 3000) {
                // 行错开的摆法：选中的每一格各涂一下，看得出到底选了哪些
                c.fillStyle = 'rgba(45,140,255,0.2)';
                for (let r = sel.r0; r <= sel.r1; r++) {
                    for (let col = sel.c0; col <= sel.c1; col++) {
                        traceQuad(c, cellsQuad(col, r, col, r));
                        c.fill();
                    }
                }
            }
            traceQuad(c, cellsQuad(sel.c0, sel.r0, sel.c1, sel.r1));
            c.fillStyle = flat ? 'rgba(45,140,255,0.14)' : 'rgba(45,140,255,0.04)';
            c.fill();
            c.setLineDash([5, 4]);
            c.strokeStyle = '#fff';
            c.lineWidth = 1.5;
            c.stroke();
            c.restore();
        }

        // 工具预览
        const d = drag.current;
        const h = hover.current;
        const tool = s.tool;

        // 物件：点是一个菱形，区域是一个虚线框，旁边写种类（起了名字就写名字）
        const markers = p.options?.hideMarkers ? [] : markersOf(m);
        if (markers.length || (d && d.kind === 'objnew')) {
            c.save();
            c.font = '11px system-ui, sans-serif';
            c.textBaseline = 'middle';
            const label = (text: string, x: number, y: number, colour: string): void => {
                const w = c.measureText(text).width + 8;
                c.fillStyle = 'rgba(0,0,0,0.62)';
                c.fillRect(x, y - 8, w, 16);
                c.fillStyle = colour;
                c.fillText(text, x + 4, y + 0.5);
            };
            c.globalAlpha = tool === 'object' ? 1 : 0.6;
            for (const object of markers) {
                const colour = markColour(object.type);
                const picked = tool === 'object' && object.id === s.objectId;
                const [ax, ay] = mapToView(object.x, object.y);
                // 带着角色的：把那个角色淡淡地画在它会出现的地方（区域是正中间）
                const look = object.sprite ? spriteLook(object.sprite) : null;
                if (look) {
                    const [sx, sy] = mapToView(object.x + (object.w / 2), object.y + (object.h / 2));
                    c.save();
                    c.globalAlpha *= 0.62;
                    c.imageSmoothingEnabled = zoom < 2;
                    c.drawImage(look.image, sx - (look.cx * zoom), sy - (look.cy * zoom), look.w * zoom, look.h * zoom);
                    c.restore();
                }
                if (object.w > 0 || object.h > 0) {
                    const region = mapQuad(object.x, object.y, object.x + object.w, object.y + object.h);
                    traceQuad(c, region);
                    c.fillStyle = `${colour}2e`;
                    c.fill();
                    c.setLineDash(picked ? [] : [6, 4]);
                    c.strokeStyle = colour;
                    c.lineWidth = picked ? 2.5 : 1.5;
                    c.stroke();
                    c.setLineDash([]);
                    // 名字贴着最靠上的那个角
                    const topmost = region.reduce((best, point) => (point[1] < best[1] ? point : best));
                    label(object.name || object.type, (iso ? topmost[0] : Math.min(...region.map(point => point[0]))) + 2,
                        topmost[1] + 10, colour);
                } else {
                    const size = picked ? 8 : 6;
                    c.beginPath();
                    c.moveTo(ax, ay - size);
                    c.lineTo(ax + size, ay);
                    c.lineTo(ax, ay + size);
                    c.lineTo(ax - size, ay);
                    c.closePath();
                    c.fillStyle = colour;
                    c.fill();
                    c.strokeStyle = picked ? '#fff' : 'rgba(0,0,0,0.75)';
                    c.lineWidth = picked ? 2 : 1.5;
                    c.stroke();
                    label(object.name || object.type, ax + size + 4, ay, colour);
                }
            }
            if (d && d.kind === 'objnew' && typeof d.mx === 'number' && typeof d.nx === 'number') {
                c.globalAlpha = 1;
                c.setLineDash([6, 4]);
                c.strokeStyle = markColour(s.objectType);
                c.lineWidth = 1.5;
                traceQuad(c, mapQuad(Math.min(d.mx, d.nx), Math.min(d.my ?? 0, d.ny ?? 0),
                    Math.max(d.mx, d.nx), Math.max(d.my ?? 0, d.ny ?? 0)));
                c.stroke();
            }
            c.restore();
        }
        const ghost = (cells: Array<[number, number]>, c0: number, r0: number, brush: Brush | null): void => {
            if (!brush || cells.length > GHOST_LIMIT) {
                return;
            }
            c.save();
            c.globalAlpha = 0.72;
            for (const [col, r] of cells) {
                const value = stampCell(brush, col, r, c0, r0);
                if (value > 0) {
                    const [x, y, w, hh] = cellsRect(col, r, col, r);
                    drawTile(c, value, x, y, w, hh);
                }
            }
            c.restore();
        };
        const outline = (c0: number, r0: number, c1: number, r1: number, colour = '#fff'): void => {
            c.save();
            traceQuad(c, cellsQuad(c0, r0, c1, r1));
            c.strokeStyle = 'rgba(0,0,0,0.55)';
            c.lineWidth = 3;
            c.stroke();
            c.strokeStyle = colour;
            c.lineWidth = 1.5;
            c.stroke();
            c.restore();
        };
        if (tool === 'pan') {
            return;
        }
        if (tool === 'pixel') {
            drawPixels(c);
            return;
        }
        // 矩形、直线画的是地形或染色时，手上那块瓦片不会落下去，预览也不能画它
        const filling = d?.fill ?? null;
        const brush = !filling && (tool === 'brush' || tool === 'line' || tool === 'rect' || tool === 'bucket') && p.layer ?
            (d?.brush ?? brushFor(p.target, m, p.spriteId)) : null;
        /** 地形的预览：每格画这种地形四面连着的那一块。边上的会在落笔后拼成边角。 */
        const fillGhost = (cells: Array<[number, number]>): void => {
            const held = p.terrain;
            if (filling !== 'terrain' || !held || cells.length > GHOST_LIMIT) {
                return;
            }
            const slot = m.slotOf(held.tileset.id);
            if (slot < 0 || !terrainFullTile(held.tileset, held.terrain)) {
                return;
            }
            c.save();
            c.globalAlpha = 0.72;
            for (const [col, r] of cells) {
                const [x, y, w, hh] = cellsRect(col, r, col, r);
                drawTile(c, makeCell(terrainFullTile(held.tileset, held.terrain, col, r), slot), x, y, w, hh);
            }
            c.restore();
        };
        if (d && (d.kind === 'line')) {
            const cells = lineCells(d.c0, d.r0, d.c, d.r);
            ghost(cells, d.c0, d.r0, brush);
            fillGhost(cells);
            for (const [col, r] of cells.slice(0, GHOST_LIMIT)) {
                outline(col, r, col, r);
            }
        } else if (d && d.kind === 'rect') {
            const cells: Array<[number, number]> = [];
            const c0 = Math.min(d.c0, d.c);
            const c1 = Math.max(d.c0, d.c);
            const r0 = Math.min(d.r0, d.r);
            const r1 = Math.max(d.r0, d.r);
            if ((c1 - c0 + 1) * (r1 - r0 + 1) <= GHOST_LIMIT) {
                for (let r = r0; r <= r1; r++) {
                    for (let col = c0; col <= c1; col++) {
                        if (!d.shift || col === c0 || col === c1 || r === r0 || r === r1) {
                            cells.push([col, r]);
                        }
                    }
                }
                ghost(cells, d.c0, d.r0, brush);
                fillGhost(cells);
            }
            outline(c0, r0, c1, r1);
        } else if (d && d.kind === 'pick') {
            outline(d.c0, d.r0, d.c, d.r, accent);
        } else if (tool === 'terrain' && p.terrain && (h || d)) {
            if (p.terrain.terrain.mode === 'corner') {
                // 刷的是角：在角上画一个点，圈出它挨着的四格
                const v = d ? {c: d.c, r: d.r} : hoverVertex.current;
                if (v) {
                    const [x, y, w, hh] = cellsRect(v.c - 1, v.r - 1, v.c, v.r);
                    c.save();
                    c.strokeStyle = 'rgba(255,255,255,0.55)';
                    c.setLineDash([4, 3]);
                    traceQuad(c, cellsQuad(v.c - 1, v.r - 1, v.c, v.r));
                    c.stroke();
                    c.setLineDash([]);
                    c.beginPath();
                    c.arc(x + (w / 2), y + (hh / 2), Math.max(3, Math.min(8, w * 0.12)), 0, Math.PI * 2);
                    c.fillStyle = d?.erase ? cssVar('--g-danger', '#fa594c') : '#ffd34d';
                    c.fill();
                    c.strokeStyle = 'rgba(0,0,0,0.7)';
                    c.lineWidth = 1.5;
                    c.stroke();
                    c.restore();
                }
            } else if (d) {
                outline(d.c, d.r, d.c, d.r, d.erase ? cssVar('--g-danger', '#fa594c') : '#ffd34d');
            } else if (h) {
                outline(h.c, h.r, h.c, h.r, '#ffd34d');
            }
        } else if (h && !d) {
            if (tool === 'brush' && brush?.stamp) {
                const w = brush.flip & 4 ? brush.stamp.height : brush.stamp.width;
                const hh = brush.flip & 4 ? brush.stamp.width : brush.stamp.height;
                const cells: Array<[number, number]> = [];
                for (let r = 0; r < hh; r++) {
                    for (let col = 0; col < w; col++) {
                        cells.push([h.c + col, h.r + r]);
                    }
                }
                ghost(cells, h.c, h.r, brush);
                outline(h.c, h.r, h.c + w - 1, h.r + hh - 1);
            } else if (tool === 'eraser') {
                outline(h.c, h.r, h.c, h.r, cssVar('--g-danger', '#fa594c'));
            } else if (tool !== 'select') {
                outline(h.c, h.r, h.c, h.r, tool === 'picker' ? accent : '#fff');
            }
        }
    };

    /** 像素网格，和笔尖盖住的那几格。 */
    const drawPixels = (c: CanvasRenderingContext2D): void => {
        const {options, layer, target: owner, map: m} = P.current;
        const at = hoverPoint.current;
        if (!options?.pixel || !layer) {
            return;
        }
        const {pen} = options.pixel;
        const hit = at && new Finder(owner, m, layer).at(...at);
        pixelSize.current = (hit && pixelStep(owner, m, hit.tileset)) ?? pixelSize.current;
        if (!pixelSize.current) {
            return;
        }
        const [sx, sy] = pixelSize.current;
        const zero = layerToView(0, 0);
        const size1 = (x: number, y: number): number => {
            const p = layerToView(x, y);
            return Math.hypot(p[0] - zero[0], p[1] - zero[1]);
        };
        const used = layer.data().bounds();
        if (used && Math.min(size1(sx, 0), size1(0, sy)) >= PIXEL_GRID_MIN_PX) {
            const seen = [[0, 0], [size.w, 0], [0, size.h], [size.w, size.h]].map(([x, y]) => layerPointAtView(x, y));
            const x0 = Math.max(used.c0 * m.tileWidth, Math.min(...seen.map(p => p[0])));
            const x1 = Math.min(used.c1 * m.tileWidth, Math.max(...seen.map(p => p[0])));
            const y0 = Math.max(used.r0 * m.tileHeight, Math.min(...seen.map(p => p[1])));
            const y1 = Math.min(used.r1 * m.tileHeight, Math.max(...seen.map(p => p[1])));
            c.beginPath();
            for (let x = Math.ceil(x0 / sx) * sx; x <= x1 && y1 > y0; x += sx) {
                c.moveTo(...layerToView(x, y0));
                c.lineTo(...layerToView(x, y1));
            }
            for (let y = Math.ceil(y0 / sy) * sy; y <= y1 && x1 > x0; y += sy) {
                c.moveTo(...layerToView(x0, y));
                c.lineTo(...layerToView(x1, y));
            }
            c.lineWidth = 1;
            c.strokeStyle = 'rgba(0,0,0,0.16)';
            c.stroke();
            c.strokeStyle = 'rgba(255,255,255,0.12)';
            c.stroke();
        }
        if (!at || !hit) {
            return;
        }
        const [gx, gy] = [Math.floor(at[0] / sx), Math.floor(at[1] / sy)];
        const cells = tipOf(pen.size);
        const has = new Set(cells.map(cell => cell.join()));
        if (!pen.erase && !drag.current) {
            c.beginPath();
            for (const [x, y] of cells) {
                [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([dx, dy], i) => {
                    const p = layerToView((gx + x + dx) * sx, (gy + y + dy) * sy);
                    c[i ? 'lineTo' : 'moveTo'](...p);
                });
                c.closePath();
            }
            c.fillStyle = pen.colour;
            c.fill();
        }
        // 只描外沿
        c.beginPath();
        for (const [x, y] of cells) {
            for (const [nx, ny, ax, ay, bx, by] of [[0, -1, 0, 0, 1, 0], [1, 0, 1, 0, 1, 1], [0, 1, 1, 1, 0, 1], [-1, 0, 0, 1, 0, 0]]) {
                if (!has.has(`${x + nx},${y + ny}`)) {
                    c.moveTo(...layerToView((gx + x + ax) * sx, (gy + y + ay) * sy));
                    c.lineTo(...layerToView((gx + x + bx) * sx, (gy + y + by) * sy));
                }
            }
        }
        c.lineCap = 'square';
        c.strokeStyle = 'rgba(0,0,0,0.6)';
        c.lineWidth = 3;
        c.stroke();
        c.strokeStyle = pen.erase ? cssVar('--g-danger', '#fa594c') : '#fff';
        c.lineWidth = 1.25;
        c.stroke();
        c.lineCap = 'butt';
    };

    const redraw = useRef(draw);
    redraw.current = draw;
    useEffect(() => {
        draw();
    });

    /* ---- 工具 ---- */
    const canPaint = (): boolean => {
        const layer = P.current.layer;
        // 照着别的层生成的层不能手画：画了也会被规则盖掉
        return Boolean(layer && !layer.locked && !layer.auto);
    };
    /** 染色：只改格子的染色号，瓦片不动；空格子不染。 */
    const paintTint = (d: Drag, cells: Array<[number, number]>): void => {
        const layer = P.current.layer;
        if (!d.stroke || !layer) {
            return;
        }
        const out: Array<[number, number, number]> = [];
        for (const [c, r] of cells) {
            const cell = layer.get(c, r);
            if (cell !== 0) {
                out.push([c, r, ((cell & 0x01FFFFFF) | ((d.tintIndex ?? 0) << 25)) >>> 0]);
            }
        }
        d.stroke.apply(out);
    };
    /** 地形一次交给 VM 拼这么多点；再多就分批。 */
    const TERRAIN_BATCH = 4000;
    /** 一片超过这么多格就不拼边了，只铺「整块」那一种：拼几十万格的边会把页面卡住。 */
    const TERRAIN_FILL_LIMIT = 40000;
    /** 把一片格子刷成手上的地形或者染色（矩形、直线、油漆桶选了「地形」「染色」时）。 */
    const fillCells = (d: Drag, cells: Array<[number, number]>): void => {
        const p = P.current;
        if (!d.stroke || !p.layer || cells.length === 0) {
            return;
        }
        if (d.fill === 'tint') {
            paintTint(d, cells);
            return;
        }
        if (!p.terrain) {
            return;
        }
        const {tileset, terrain} = p.terrain;
        if (cells.length > TERRAIN_FILL_LIMIT) {
            const slot = p.map.slotOf(tileset.id);
            if (slot < 0 || !terrainFullTile(tileset, terrain)) {
                return;
            }
            // 几块同样四面连着的（草地的几种画法）按位置挑，和刷出来的一样
            d.stroke.apply(cells.map(([c, r]) => [c, r, makeCell(terrainFullTile(tileset, terrain, c, r), slot)] as [number, number, number]));
            return;
        }
        let points = cells;
        if (terrain.mode === 'corner') {
            // 四角地形是按角刷的：一格要整块都是这种地形，它的四个角都得刷上
            const seen = new Set<string>();
            points = [];
            for (const [c, r] of cells) {
                for (const [dc, dr] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                    const key = `${c + dc},${r + dr}`;
                    if (!seen.has(key)) {
                        seen.add(key);
                        points.push([c + dc, r + dr]);
                    }
                }
            }
        }
        for (let i = 0; i < points.length; i += TERRAIN_BATCH) {
            paintTerrain(d, points.slice(i, i + TERRAIN_BATCH));
        }
    };
    const paintCells = (d: Drag, cells: Array<[number, number]>, erase: boolean): void => {
        if (!d.stroke) {
            return;
        }
        const out: Array<[number, number, number]> = [];
        for (const [c, r] of cells) {
            if (erase) {
                out.push([c, r, 0]);
                continue;
            }
            const brush = d.brush;
            const stamp = brush?.stamp;
            if (!brush || !stamp) {
                continue;
            }
            // 画笔拖着走：印章按起笔那一格对齐平铺，多格的印章不会自己盖自己
            const w = brush.flip & 4 ? stamp.height : stamp.width;
            const h = brush.flip & 4 ? stamp.width : stamp.height;
            const ac = d.c0 + (Math.floor((c - d.c0) / w) * w);
            const ar = d.r0 + (Math.floor((r - d.r0) / h) * h);
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const value = stampCell(brush, ac + x, ar + y, d.c0, d.r0);
                    if (value >= 0) {
                        out.push([ac + x, ar + y, value]);
                    }
                }
            }
        }
        d.stroke.apply(out);
    };

    const pick = (c0: number, r0: number, c1: number, r1: number): void => {
        const p = P.current;
        // 从上往下找第一层在这儿有东西的；框了一片就只看当前层
        const single = c0 === c1 && r0 === r1;
        const candidates = single ? p.map.layers.slice().reverse() : (p.layer ? [p.layer] : []);
        for (const layer of candidates) {
            if (!layer.visible) {
                continue;
            }
            const got = stampFromCells(p.map, layer, Math.min(c0, c1), Math.min(r0, r1), Math.max(c0, c1), Math.max(r0, r1));
            if (got && got.stamp.tiles.some(x => x > 0)) {
                update(p.spriteId, {
                    stamp: got.stamp, flip: got.flip, tilesetId: got.stamp.tilesetId, tool: 'brush',
                    layerId: single ? layer.id : sessionOf(p.spriteId).layerId
                });
                p.onPick?.();
                return;
            }
        }
    };

    /** 取瓦片图上的颜色；点在透明处不变。 */
    const pickInk = (at: [number, number]): void => {
        const p = P.current;
        const hit = p.layer && new Finder(p.target, p.map, p.layer).at(...at);
        const colour = hit && colourAt(hit);
        if (colour) {
            p.options?.pixel?.onColour(colour);
        }
    };
    // 画到一半换了角色、关了面板：收不到松手了
    useEffect(() => settleStroke, []);

    const onPointerDown = (e: React.PointerEvent): void => {
        const p = P.current;
        const v = localPt(e);
        const at = cellAtView(v.x, v.y);
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        viewEl.current?.closest<HTMLElement>('.tme')?.focus({preventScroll: true});
        const base = {
            startView: v, startCam: {x: p.session.camX, y: p.session.camY},
            c0: at.c, r0: at.r, c: at.c, r: at.r, stroke: null, brush: null,
            shift: e.shiftKey !== Boolean(p.options?.rectOutline)
        };
        // 只能看的人（协作里没有编辑角色的权限）：拖动就是挪画布
        if (isPanGesture(e.button, p.session.tool, spaceHeld.current, Boolean(p.readOnly))) {
            drag.current = {...base, kind: 'pan'};
            setCursor('grabbing');
            return;
        }
        const tool = p.session.tool;
        // 抓手工具下右键也不擦除
        if (tool === 'pan') {
            return;
        }
        if (tool === 'object') {
            if (e.button !== 0) {
                return;
            }
            const hit = objectAtView(v.x, v.y);
            const raw = mapPointAtView(v.x, v.y, false);
            if (hit) {
                update(p.spriteId, {objectId: hit.id});
                drag.current = {
                    ...base, kind: 'objmove', object: hit, ox: hit.x, oy: hit.y, mx: raw.x, my: raw.y,
                    before: snapshotObject(hit)
                };
            } else if (p.options?.markTool === 'pick') {
                // 「选」：点空地只是取消选中，不放新的
                update(p.spriteId, {objectId: null});
            } else {
                const point = mapPointAtView(v.x, v.y, !e.altKey);
                update(p.spriteId, {objectId: null});
                drag.current = {...base, kind: 'objnew', mx: point.x, my: point.y, nx: point.x, ny: point.y};
            }
            return;
        }
        if (tool === 'pixel') {
            const held = p.options?.pixel;
            if (!held || !p.layer) {
                return;
            }
            const point = hoverPoint.current = layerPointAtView(v.x, v.y);
            const hit = new Finder(p.target, p.map, p.layer).at(...point);
            if (hit && hit.tileset.id !== p.session.tilesetId) {
                // 选项条上的颜色、左卡片的瓦片跟着换成正在画的这一套
                update(p.spriteId, {tilesetId: hit.tileset.id});
            }
            if (e.button === 2 || e.altKey) {
                drag.current = {...base, kind: 'ink'};
                pickInk(point);
                return;
            }
            const pixels = new PixelStroke(p.target, p.map, p.layer, held.pen,
                hit && pixelStep(p.target, p.map, hit.tileset), held.say);
            drag.current = {...base, kind: 'pixel', pixels};
            pixels.to(...point);
            redraw.current();
            return;
        }
        if (e.altKey && e.button === 0 && tool !== 'select') {
            drag.current = {...base, kind: 'pick'};
            return;
        }
        if (tool === 'picker') {
            drag.current = {...base, kind: 'pick'};
            return;
        }
        if (tool === 'select') {
            const sel = p.session.selection;
            const inside = sel && at.c >= sel.c0 && at.c <= sel.c1 && at.r >= sel.r0 && at.r <= sel.r1;
            if (inside && e.button === 0 && canPaint()) {
                drag.current = {...base, kind: 'move', selection: {...sel}};
            } else {
                drag.current = {...base, kind: 'select', selection: {c0: at.c, r0: at.r, c1: at.c, r1: at.r}};
                update(p.spriteId, {selection: null});
            }
            return;
        }
        if (!canPaint() || !p.layer) {
            return;
        }
        if (tool === 'terrain') {
            if (!p.terrain) {
                return;
            }
            const point = terrainPoint(v.x, v.y);
            const d: Drag = {
                ...base, kind: 'terrain', c0: point.c, r0: point.r, c: point.c, r: point.r,
                stroke: new Stroke(p.spriteId, p.target, p.map, p.layer), erase: e.button === 2
            };
            drag.current = d;
            paintTerrain(d, [[point.c, point.r]]);
            return;
        }
        const stroke = new Stroke(p.spriteId, p.target, p.map, p.layer);
        if (tool === 'tint') {
            const d: Drag = {...base, kind: 'tint', stroke, tintIndex: e.button === 2 ? 0 : p.session.tintIndex};
            drag.current = d;
            paintTint(d, [[at.c, at.r]]);
            return;
        }
        const erase = e.button === 2 || tool === 'eraser';
        if (erase) {
            const d: Drag = {...base, kind: 'erase', stroke};
            drag.current = d;
            paintCells(d, [[at.c, at.r]], true);
            return;
        }
        // 矩形、直线、油漆桶往下画的不是瓦片（外壳选的是「地形」或者「染色」）
        const content = p.options?.content ?? 'tiles';
        if (content !== 'tiles' && (tool === 'bucket' || tool === 'line' || tool === 'rect')) {
            if (content === 'terrain' && !p.terrain) {
                return;
            }
            const d: Drag = {...base, kind: tool === 'bucket' ? 'paint' : tool, stroke, fill: content, tintIndex: p.session.tintIndex};
            if (tool === 'bucket') {
                fillCells(d, floodCells(p.map, p.layer, at.c, at.r, e.shiftKey !== Boolean(p.options?.bucketAll)));
                stroke.commit();
                return;
            }
            drag.current = d;
            return;
        }
        const brush = brushFor(p.target, p.map, p.spriteId);
        if (!brush.stamp) {
            return;
        }
        if (tool === 'bucket') {
            const d: Drag = {...base, kind: 'paint', stroke, brush};
            const cells = floodCells(p.map, p.layer, at.c, at.r, e.shiftKey !== Boolean(p.options?.bucketAll));
            const out: Array<[number, number, number]> = [];
            for (const [c, r] of cells) {
                const value = stampCell(brush, c, r, at.c, at.r);
                if (value >= 0) {
                    out.push([c, r, value]);
                }
            }
            stroke.apply(out);
            stroke.refreshTerrain();
            stroke.commit();
            void d;
            return;
        }
        if (tool === 'line' || tool === 'rect') {
            drag.current = {...base, kind: tool, stroke, brush};
            return;
        }
        // 画笔
        const d: Drag = {...base, kind: 'paint', stroke, brush};
        drag.current = d;
        const last = lastPainted.current;
        if (e.shiftKey && last) {
            // Shift 点：从上一笔落下的地方连一条直线过来
            d.c0 = last.c;
            d.r0 = last.r;
            paintCells(d, lineCells(last.c, last.r, at.c, at.r), false);
        } else {
            paintCells(d, [[at.c, at.r]], false);
        }
        lastPainted.current = {c: at.c, r: at.r};
    };

    const reportHover = (c: number, r: number, x: number, y: number): void => {
        const p = P.current;
        let tile = '';
        for (let i = p.map.layers.length - 1; i >= 0 && !tile; i--) {
            const layer = p.map.layers[i];
            const cell = layer.visible ? layer.data().get(c, r) : 0;
            const tileset = cell ? tilesetOfCell(cell) : null;
            if (tileset) {
                tile = tileset.nameOf(cell & INDEX_MASK);
            }
        }
        p.onHover({c, r, x: Math.round(x), y: Math.round(y), tile});
    };

    const onPointerMove = (e: React.PointerEvent): void => {
        const p = P.current;
        const v = localPt(e);
        const at = cellAtView(v.x, v.y);
        const d = drag.current;
        if (p.session.tool === 'pixel' && d?.kind !== 'pan') {
            const point = hoverPoint.current = layerPointAtView(v.x, v.y);
            if (d?.kind === 'ink') {
                pickInk(point);
            } else {
                d?.pixels?.to(...point);
            }
            if (!hover.current || hover.current.c !== at.c || hover.current.r !== at.r) {
                hover.current = {c: at.c, r: at.r};
                reportHover(at.c, at.r, at.x, at.y);
            }
            setCursor(spaceHeld.current ? 'grab' : 'crosshair');
            redraw.current();
            return;
        }
        if (d && d.kind === 'objmove' && d.object) {
            const raw = mapPointAtView(v.x, v.y, false);
            let x = (d.ox ?? 0) + (raw.x - (d.mx ?? 0));
            let y = (d.oy ?? 0) + (raw.y - (d.my ?? 0));
            if (!e.altKey) {
                x = Math.round(x / (p.map.tileWidth / 2)) * (p.map.tileWidth / 2);
                y = Math.round(y / (p.map.tileHeight / 2)) * (p.map.tileHeight / 2);
            }
            if (x !== d.object.x || y !== d.object.y) {
                updateMarker(p.target, p.map, d.object, {x, y});
                // updateObject 换了一份新对象里的值，但对象还是同一个
                redraw.current();
            }
            return;
        }
        if (d && d.kind === 'objnew') {
            const point = mapPointAtView(v.x, v.y, !e.altKey);
            d.nx = point.x;
            d.ny = point.y;
            redraw.current();
            return;
        }
        const moved = !hover.current || hover.current.c !== at.c || hover.current.r !== at.r;
        hover.current = {c: at.c, r: at.r};
        if (p.session.tool === 'terrain') {
            const vertex = vertexAtView(v.x, v.y);
            if (!hoverVertex.current || hoverVertex.current.c !== vertex.c || hoverVertex.current.r !== vertex.r) {
                hoverVertex.current = vertex;
                if (!d) {
                    redraw.current();
                }
            }
            if (d && d.kind === 'terrain') {
                const point = terrainPoint(v.x, v.y);
                if (point.c !== d.c || point.r !== d.r) {
                    paintTerrain(d, lineCells(d.c, d.r, point.c, point.r));
                    d.c = point.c;
                    d.r = point.r;
                    redraw.current();
                }
                if (moved) {
                    reportHover(at.c, at.r, at.x, at.y);
                }
                return;
            }
        }
        if (moved) {
            reportHover(at.c, at.r, at.x, at.y);
        }
        if (!d) {
            setCursor(mapCursor(p.session.tool, spaceHeld.current, false, p.readOnly));
            if (moved) {
                redraw.current();
            }
            return;
        }
        if (d.kind === 'pan') {
            update(p.spriteId, panCamera(d.startCam, d.startView, v, zoom));
            return;
        }
        if (!moved) {
            return;
        }
        if (d.kind === 'tint') {
            paintTint(d, lineCells(d.c, d.r, at.c, at.r));
        } else if (d.kind === 'paint' || d.kind === 'erase') {
            paintCells(d, lineCells(d.c, d.r, at.c, at.r), d.kind === 'erase');
            if (d.kind === 'paint') {
                lastPainted.current = {c: at.c, r: at.r};
            }
        } else if (d.kind === 'select' && d.selection) {
            d.selection = {
                c0: Math.min(d.c0, at.c), r0: Math.min(d.r0, at.r),
                c1: Math.max(d.c0, at.c), r1: Math.max(d.r0, at.r)
            };
        } else if (d.kind === 'move' && d.selection) {
            const base = p.session.selection;
            if (base) {
                d.selection = {
                    c0: base.c0 + (at.c - d.c0), r0: base.r0 + (at.r - d.r0),
                    c1: base.c1 + (at.c - d.c0), r1: base.r1 + (at.r - d.r0)
                };
            }
        }
        d.c = at.c;
        d.r = at.r;
        d.shift = e.shiftKey !== Boolean(p.options?.rectOutline);
        redraw.current();
    };

    const onPointerUp = (e: React.PointerEvent): void => {
        const p = P.current;
        const d = drag.current;
        drag.current = null;
        if ((e.currentTarget as Element).hasPointerCapture(e.pointerId)) {
            (e.currentTarget as Element).releasePointerCapture(e.pointerId);
        }
        if (!d) {
            return;
        }
        if (d.kind === 'pan') {
            setCursor(mapCursor(p.session.tool, spaceHeld.current, false, p.readOnly));
            return;
        }
        if (d.kind === 'pixel' || d.kind === 'ink') {
            d.pixels?.end();
            redraw.current();
            return;
        }
        if (d.kind === 'objmove') {
            if (d.object && d.before) {
                objectChangedOp(p.spriteId, p.target, p.map, d.before, d.object);
            }
            redraw.current();
            return;
        }
        if (d.kind === 'objnew') {
            const here = localPt(e);
            const dragged = Math.hypot(here.x - d.startView.x, here.y - d.startView.y) >= 5;
            const x0 = Math.min(d.mx ?? 0, d.nx ?? 0);
            const y0 = Math.min(d.my ?? 0, d.ny ?? 0);
            const w = dragged ? Math.abs((d.nx ?? 0) - (d.mx ?? 0)) : 0;
            const hh = dragged ? Math.abs((d.ny ?? 0) - (d.my ?? 0)) : 0;
            const sprite = p.options?.markSprite || '';
            const made = addObjectOp(p.spriteId, p.target, p.map, {
                // 摆角色：种类没另选就用角色的名字
                type: p.session.objectType || sprite || t('标记'),
                x: dragged ? x0 : d.mx, y: dragged ? y0 : d.my, w, h: hh,
                ...(sprite ? {sprite} : {})
            });
            update(p.spriteId, {objectId: made.id, objectType: made.type});
            redraw.current();
            return;
        }
        if (d.kind === 'pick') {
            pick(d.c0, d.r0, d.c, d.r);
        } else if (d.kind === 'line' && d.stroke && d.fill) {
            fillCells(d, lineCells(d.c0, d.r0, d.c, d.r));
        } else if (d.kind === 'line' && d.stroke) {
            paintCells(d, lineCells(d.c0, d.r0, d.c, d.r), false);
            lastPainted.current = {c: d.c, r: d.r};
        } else if (d.kind === 'rect' && d.stroke && d.fill) {
            const c0 = Math.min(d.c0, d.c);
            const c1 = Math.max(d.c0, d.c);
            const r0 = Math.min(d.r0, d.r);
            const r1 = Math.max(d.r0, d.r);
            const cells: Array<[number, number]> = [];
            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    if (!d.shift || c === c0 || c === c1 || r === r0 || r === r1) {
                        cells.push([c, r]);
                    }
                }
            }
            fillCells(d, cells);
        } else if (d.kind === 'rect' && d.stroke && d.brush) {
            const c0 = Math.min(d.c0, d.c);
            const c1 = Math.max(d.c0, d.c);
            const r0 = Math.min(d.r0, d.r);
            const r1 = Math.max(d.r0, d.r);
            const out: Array<[number, number, number]> = [];
            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    if (d.shift && c !== c0 && c !== c1 && r !== r0 && r !== r1) {
                        continue;
                    }
                    const value = stampCell(d.brush, c, r, d.c0, d.r0);
                    if (value >= 0) {
                        out.push([c, r, value]);
                    }
                }
            }
            d.stroke.apply(out);
        } else if (d.kind === 'select' && d.selection) {
            const sel = d.selection;
            // 只点了一下没拖：取消选区
            update(p.spriteId, {selection: sel.c0 === sel.c1 && sel.r0 === sel.r1 && d.c === d.c0 && d.r === d.r0 &&
                Math.hypot(localPt(e).x - d.startView.x, localPt(e).y - d.startView.y) < 3 ? null : sel});
        } else if (d.kind === 'move' && d.selection && p.layer && p.session.selection) {
            const from = p.session.selection;
            const dc = d.selection.c0 - from.c0;
            const dr = d.selection.r0 - from.r0;
            if (dc !== 0 || dr !== 0) {
                // 搬：原地清空，落点盖上。先把值读出来再写，重叠的部分才不会读到自己刚写的
                const data = p.layer.data();
                const values: Array<[number, number, number]> = [];
                for (let r = from.r0; r <= from.r1; r++) {
                    for (let c = from.c0; c <= from.c1; c++) {
                        values.push([c, r, data.get(c, r)]);
                    }
                }
                const stroke = new Stroke(p.spriteId, p.target, p.map, p.layer);
                const moved = new Map<string, number>();
                for (const [c, r] of values) {
                    moved.set(`${c},${r}`, 0);
                }
                for (const [c, r, value] of values) {
                    if (value !== 0 || !e.altKey) {
                        moved.set(`${c + dc},${r + dr}`, value);
                    }
                }
                // Alt 拖是复制：原地不清
                if (e.altKey) {
                    for (const [c, r, value] of values) {
                        if (!moved.has(`${c},${r}`) || moved.get(`${c},${r}`) === 0) {
                            moved.set(`${c},${r}`, value);
                        }
                    }
                }
                stroke.apply([...moved.entries()].map(([key, value]) => {
                    const [c, r] = key.split(',').map(Number);
                    return [c, r, value] as [number, number, number];
                }));
                stroke.commit();
                update(p.spriteId, {selection: d.selection});
            }
        }
        if (d.stroke && d.kind !== 'move') {
            if (d.kind !== 'terrain' && d.kind !== 'tint' && !d.fill) {
                d.stroke.refreshTerrain();
            }
            d.stroke.commit();
        }
        redraw.current();
    };

    const onWheel = (e: React.WheelEvent): void => {
        const p = P.current;
        const v = localPt(e);
        const [x, y] = viewToStage(v.x, v.y);
        const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * Math.exp(-e.deltaY * 0.0015)));
        // 鼠标底下那一点不动
        update(p.spriteId, {
            zoom: next,
            camX: x - ((v.x - (size.w / 2)) / next),
            camY: y + ((v.y - (size.h / 2)) / next)
        });
    };

    /* ---- 空格按住是抓手 ---- */
    useEffect(() => {
        const down = (e: KeyboardEvent): void => {
            if (e.code === 'Space' && !e.repeat && viewEl.current?.closest('.tme')?.contains(document.activeElement)) {
                spaceHeld.current = true;
                setCursor('grab');
                e.preventDefault();
            }
        };
        const up = (e: KeyboardEvent): void => {
            if (e.code === 'Space') {
                spaceHeld.current = false;
                const p = P.current;
                setCursor(mapCursor(p.session.tool, false, drag.current?.kind === 'pan', p.readOnly));
            }
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
        };
    }, []);

    // 换工具时鼠标还没动，光标也要跟着换
    useEffect(() => {
        const p = P.current;
        setCursor(mapCursor(p.session.tool, spaceHeld.current, drag.current?.kind === 'pan', p.readOnly));
    }, [props.session.tool, props.readOnly]);

    return (
        <div className="tmx-view" ref={viewEl}>
            <div className="tmx-stage stage-stack" ref={stageEl} style={{width: size.w, height: size.h}} />
            <canvas
                ref={overlayEl}
                className="tmx-overlay"
                style={{cursor}}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => {
                    if (drag.current?.kind === 'pixel') {
                        drag.current = null;
                        cancelStroke();
                    } else if (drag.current?.kind === 'pan') {
                        drag.current = null;
                        setCursor(mapCursor(P.current.session.tool, spaceHeld.current, false, P.current.readOnly));
                    }
                }}
                onPointerLeave={() => {
                    if (!drag.current) {
                        hover.current = null;
                        hoverPoint.current = null;
                        P.current.onHover(null);
                        redraw.current();
                    }
                }}
                onWheel={onWheel}
                onDoubleClick={e => {
                    if (e.button === 0 && P.current.session.tool === 'select') {
                        fit();
                    }
                }}
                onContextMenu={e => e.preventDefault()}
            />
            {lost && !yielded ? <div className="tmx-lost">{t('舞台正在其他位置显示，返回此页面后将恢复')}</div> : null}
            {yielded ? (
                <div className="tmx-lost tmx-running">
                    <div>
                        <b>{t('作品正在运行')}</b>
                        <span>{t('舞台回到了舞台区。停下来以后接着编辑地图')}</span>
                        <button type="button" className="p2-text-button" onClick={() => engine.stopAll()}>{t('停止，回来编辑')}</button>
                    </div>
                </div>
            ) : null}
        </div>
    );
};

export default MapView;
export const fitRequest = (spriteId: string): void => update(spriteId, {zoom: 0});
