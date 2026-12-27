/*
 * 瓦片地图的管理器，`runtime.tilemaps`。
 *
 * 地图是角色的一部分（`sprite.tilemap`，见 tilemap.js），这里负责三件事：
 *
 * 1. **把地图挂到角色的 drawable 上。** 地图的每个瓦片层是角色那张绘制表里的一个 drawable ——
 *    和角色、克隆体排在同一个序列里，所以原版的图层积木对它直接生效。第一层用角色本体的
 *    drawable（地图角色显示的是地图，不是造型），其余各层各建一个、跟着本体走。
 * 2. **运行时那一份。** 积木改格子改的是写时复制出来的一份，停止时丢掉，回到编辑器里画的样子。
 * 3. **给编辑器和积木用的读写、查询。**
 *
 * 没有地图的作品只多付：每个角色刷新 drawable 时一次 `sprite.tilemap` 的读取。
 */
const StageLayering = require('../stage-layering');
const log = require('../../util/log');
const {
    TileLayer, makeCell, INDEX_MASK, SLOT_SHIFT, SLOT_MASK, FLIP_H, FLIP_V, TRANSPOSE, TAG_SHIFT, TAG_MASK
} = require('./tile-layer');
const {Tileset, Tilemap, TilemapStore, makeMarker, receiveOf, hexOf, rgbaOf} = require('./tilemap');
const shapes = require('./shapes');
const frames = require('./frames');
const {moveBox, raycast} = require('./collide');
const terrainLib = require('./terrain');
const {flowField, stepFrom, pathFrom, MAX_CELLS} = require('./pathfind');
const side = require('./platform-path');
const rulesLib = require('./rules');
const {CHUNK_SIZE: LAYER_CHUNK} = require('./tile-layer');
const collab = require('./collab');
const {encodeLayer, decodeLayer} = require('./codec');
const grid = require('./grid');
const {fieldOfView} = require('./vision');

/** 迷雾里一格的三种状态，直接就是遮罩纹理里的值：没去过（全黑）、去过（半暗）、看得见。 */
const FOG_UNSEEN = 0;
const FOG_SEEN = 140;
const FOG_VISIBLE = 255;
const {hasStore: hasColliders} = require('../collision-shapes');

const SPRITE = StageLayering.SPRITE_LAYER;
const EXTENSION_ID = 'gandiTilemap';
/** 「当换成地图」那顶帽子。积木换了地图由这里发，扩展没装时 startHats 对没注册的 opcode 直接返回。 */
const MAP_SWITCHED_HAT = `${EXTENSION_ID}_whenMapSwitched`;
/** 地图存档（积木「地图存档」给出来的那串字）的版本。 */
const SNAPSHOT_VERSION = 1;
/** 要排在某个角色前面、而那个角色还没上场时，往后再试几帧。 */
const ANCHOR_TRIES = 5;
const WHITE = [1, 1, 1];
const SHADOW_LAYERS = layer => layer.cast;
/**
 * 立着的瓦片：挡光算「物体」，或者比一格高（大瓦片）。开着光照的斜俯视里它整块按脚下的亮度算。
 * @param {?object} info 瓦片的信息。
 * @returns {number} 0 不是；1 立着的东西；3 立着的墙（实心、挡光算墙体的大瓦片：脚下在墙体里面是黑的，
 *     光要取墙根前面的地面）。
 */
const standingTile = info => {
    if (!info) return 0;
    if (info.cast === 'object') return 1;
    if (!(Array.isArray(info.span) && info.span[1] > 1)) return 0;
    return info.collide === 'solid' && info.cast !== 'none' ? 3 : 1;
};
/** 「物体」的底座占一格里的哪一块（格内 0–1）：靠下的正中间，树干、柱脚那么大。 */
const FOOTPRINT = [0.38, 0.76, 0.62, 0.94];
/**
 * 瓦片挡不挡光（tile.cast）：不写 / 'auto' 实心的按墙体挡、不是实心的不挡；'wall' 一定按墙体挡（不是实心也挡）；
 * 'object' 按脚下一小块底座挡（树、柱子）；'none' 不挡。和光照那边角色的四个选项是同一组词。
 */
/** 挡光算墙体的瓦片：没有另设成「物体」「不挡」的。 */
const WALL_TILES = info => !info || (info.cast !== 'object' && info.cast !== 'none');
/** 不是实心也按墙体挡光的：作者明说了「墙体」。 */
const FORCED_WALLS = info => Boolean(info && info.cast === 'wall');

/**
 * 相连的瓦片合成了好几块多边形，块和块贴着的那段边在地形里面，不是外轮廓。光照只该用外轮廓：
 * 里面的边也算的话，每条接缝都会画出一道受光的边。
 * @param {Array<Array<number>>} polygons 多边形，[x, y, x, y, …]。
 * @returns {Array<Array<number>>} 每个多边形露在外面的线段，[ax, ay, bx, by, …]。
 */
const outerSpans = polygons => {
    const lines = new Map();
    const edges = polygons.map((p, index) => {
        const n = p.length / 2;
        const own = [];
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const ax = p[i * 2], ay = p[(i * 2) + 1], bx = p[j * 2], by = p[(j * 2) + 1];
            const len = Math.hypot(bx - ax, by - ay) || 1;
            // 同一条直线上的边才可能贴着：方向不分正反
            let ux = (bx - ax) / len, uy = (by - ay) / len;
            if (ux < -1e-6 || (Math.abs(ux) <= 1e-6 && uy < 0)) {
                ux = -ux;
                uy = -uy;
            }
            const key = `${ux.toFixed(3)},${uy.toFixed(3)},${((ax * uy) - (ay * ux)).toFixed(1)}`;
            const edge = {poly: index, ax, ay, bx, by, len, ux, uy, covers: []};
            own.push(edge);
            if (!lines.has(key)) lines.set(key, []);
            lines.get(key).push(edge);
        }
        return own;
    });
    for (const group of lines.values()) {
        if (group.length < 2) continue;
        for (const edge of group) {
            for (const other of group) {
                if (other.poly === edge.poly) continue;
                // 换算到这条边上的 0–1
                const dx = (edge.bx - edge.ax) / edge.len, dy = (edge.by - edge.ay) / edge.len;
                const s = (((other.ax - edge.ax) * dx) + ((other.ay - edge.ay) * dy)) / edge.len;
                const e = (((other.bx - edge.ax) * dx) + ((other.by - edge.ay) * dy)) / edge.len;
                const lo = Math.max(0, Math.min(s, e)), hi = Math.min(1, Math.max(s, e));
                if (hi - lo > 1e-4) edge.covers.push([lo, hi]);
            }
        }
    }
    return edges.map(own => {
        const out = [];
        for (const edge of own) {
            edge.covers.sort((x, y) => x[0] - y[0]);
            let at = 0;
            const piece = (t0, t1) => out.push(
                edge.ax + ((edge.bx - edge.ax) * t0), edge.ay + ((edge.by - edge.ay) * t0),
                edge.ax + ((edge.bx - edge.ax) * t1), edge.ay + ((edge.by - edge.ay) * t1));
            for (const [lo, hi] of edge.covers) {
                if (lo > at + 1e-3) piece(at, lo);
                at = Math.max(at, hi);
            }
            if (at < 1 - 1e-3) piece(at, 1);
        }
        return out;
    });
};

/**
 * 一个层给渲染器看的样子（约定见渲染器的 stage/tilemap/TileSkin.js）。
 * 一只角色（或克隆体）的一个层一份。属性都是现读的，改了层上的值下一帧就生效。
 */
class LayerView {
    constructor (map, layer, store, sprite) {
        this.map = map;
        this.layer = layer;
        this.sprite = sprite || null;
        this.store = store || null;
        this.solidMask = 1;
        this.snap = true;
        this._bounds = {c0: 0, r0: 0, c1: 1, r1: 1};
        // 上一次同步给皮肤时看到的版本
        this._seenData = null;
        this._seenVersion = -1;
        this._seenBounds = -1;
        this._seenLook = '';
    }

    get tileWidth () {
        return this.map.tileWidth;
    }

    get tileHeight () {
        return this.map.tileHeight;
    }

    get origin () {
        return this.map.originScreen();
    }

    get iso () {
        return this.map.iso;
    }

    /** 格子的摆法和行距：渲染器照着摆。 */
    get orientation () {
        return this.map.orientation;
    }

    get rowPitch () {
        return grid.rowPitch(this.map);
    }

    get atlases () {
        return this.map.atlases;
    }

    get visible () {
        const live = this.layer.live;
        return live && typeof live.visible === 'boolean' ? live.visible : this.layer.visible;
    }

    get opacity () {
        const live = this.layer.live;
        return live && typeof live.opacity === 'number' ? live.opacity : this.layer.opacity;
    }

    get tint () {
        const live = this.layer.live;
        return (live && live.tint) || this.layer.tint || WHITE;
    }

    get parallax () {
        const live = this.layer.live;
        return (live && live.parallax) || this.layer.parallax;
    }

    get height () {
        const live = this.layer.live;
        return live && typeof live.height === 'number' ? live.height : this.layer.height;
    }

    get side () {
        return this.layer.side;
    }

    /** 侧面用的造型，没指定（或者已经删了）是 null。 */
    get sideSkin () {
        const {side} = this.layer;
        const costume = side && this.sprite && this.sprite.costumes.find(item => item.name === side);
        return costume && typeof costume.skinId === 'number' ? costume.skinId : null;
    }

    get reflect () {
        return this.layer.reflect / 100;
    }

    /** 格子变没变。 */
    get stamp () {
        const data = this.layer.data();
        return `${data === this.layer ? 0 : 1}.${data.version}`;
    }

    cellAt (c, r) {
        return this.layer.data().get(c, r);
    }

    get transforms () {
        return this.layer.live && this.layer.live.transforms;
    }

    /** 逐格染色的调色板，128 个 rgba。 */
    get palette () {
        return this.store ? this.store.palette() : null;
    }

    get collide () {
        return this.layer.collide;
    }

    get sort () {
        return this.layer.sort;
    }

    get receive () {
        // 存的是 0–100（和光照那边同一把尺子），渲染器要 0–1
        return Math.max(0, Math.min(100, Number(this.layer.receive) || 0)) / 100;
    }

    /** 这一层在皮肤上占的范围：地图的名义大小，加上画到外面去的格子。 */
    get bounds () {
        const map = this.map;
        const b = this._bounds;
        const used = this.layer.data().bounds();
        b.c0 = used ? Math.min(0, used.c0) : 0;
        b.r0 = used ? Math.min(0, used.r0) : 0;
        b.c1 = used ? Math.max(map.cols, used.c1) : map.cols;
        b.r1 = used ? Math.max(map.rows, used.r1) : map.rows;
        return b;
    }

    // Large visual offsets can put a very sparse region inside the culling bounds.
    occupiedChunks () {
        return this.layer.data().chunks.values();
    }

    getChunk (cx, cy) {
        return this.layer.data().getChunk(cx, cy);
    }
}

/**
 * 一张地图给碰撞求解器看的样子（collide.js 的 world）：这一格是空的、实心的还是单向平台，
 * 形状是什么，带哪些标签。所有参与碰撞的层叠在一起看。
 */
class World {
    constructor () {
        this.map = null;
        this.tw = 16;
        this.th = 16;
        this.flags = 0;
        this.shape = {kind: 0, a: 0, b: 0, c: 1, d: 1};
        this._tilesets = [];
    }

    bind (map, store) {
        this.map = map;
        this.tw = map.tileWidth;
        this.th = map.tileHeight;
        const slots = this._tilesets;
        slots.length = map.tilesets.length;
        for (let i = 0; i < slots.length; i++) slots[i] = map.tilesets[i] ? store.getTileset(map.tilesets[i]) : null;
        return this;
    }

    probe (c, r) {
        const layers = this.map.layers;
        let flags = 0;
        let kind = 0;
        // 从上往下：形状听最上面那块实心的
        for (let i = layers.length - 1; i >= 0; i--) {
            const layer = layers[i];
            if (!layer.collide) continue;
            const cell = layer.data().get(c, r);
            if (cell === 0) continue;
            const tileset = this._tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK];
            if (!tileset) continue;
            const index = cell & INDEX_MASK;
            const f = tileset.tagsOf(index);
            if (f === 0) continue;
            if ((f & 1) !== 0 && kind !== 1) {
                kind = 1;
                shapes.resolve(tileset.shapeOf(index), (cell >>> 22) & 7, this.shape, tileset.polyOf(index));
            } else if ((f & 2) !== 0 && kind === 0) {
                kind = 2;
                shapes.resolve(tileset.shapeOf(index), (cell >>> 22) & 7, this.shape, tileset.polyOf(index));
            }
            flags |= f;
        }
        this.flags = flags >>> 0;
        return kind;
    }
}

/**
 * 迷雾给渲染器看的样子（带 fog）。它不是瓦片层：没有格子，只有一张
 * 每格一个像素的遮罩，画成盖在地图上的一层黑。
 */
class FogView {
    constructor (map, fog, store) {
        this.map = map;
        this.fog = fog;
        this.store = store || null;
        this.atlases = [];
        this.visible = true;
        this.opacity = 1;
        this.tint = WHITE;
        this.parallax = [1, 1];
        this.collide = false;
        this.solidMask = 0;
        this.snap = true;
        this.receive = 0;
        this.sort = 'layer';
        this._bounds = {c0: 0, r0: 0, c1: 1, r1: 1};
    }

    get tileWidth () {
        return this.map.tileWidth;
    }

    get tileHeight () {
        return this.map.tileHeight;
    }

    get origin () {
        return this.map.originScreen();
    }

    get iso () {
        return this.map.iso;
    }

    get orientation () {
        return this.map.orientation;
    }

    get rowPitch () {
        return grid.rowPitch(this.map);
    }

    /** 等距：立着的东西（墙、树）高出菱形多少单位，迷雾往上多盖这么多。 */
    get overhang () {
        const map = this.map;
        let most = 0;
        if (this.store && map.iso) {
            for (const id of map.tilesets) {
                const tileset = id ? this.store.getTileset(id) : null;
                if (!tileset) continue;
                most = Math.max(most, (tileset.tileHeight / tileset.tileWidth * map.tileWidth) - map.tileHeight);
            }
        }
        return most;
    }

    get bounds () {
        const b = this._bounds;
        b.c1 = this.fog.cols;
        b.r1 = this.fog.rows;
        return b;
    }

    getChunk () {
        return;
    }
}

class TilemapManager {
    constructor (runtime) {
        this.runtime = runtime;
        /** 挂着地图层的角色 / 克隆体。 */
        this._attached = new Set();
        this._defaultTarget = null;
        this._defaultTargetValid = false;
        this._blocksTried = false;
        this._corner = [0, 0];
        this._stepA = [0, 0];
        this._cellB = [0, 0];
        this._probe = [0, 0, 0];
        this._stageBox = [0, 0, 0, 0];
        this._box = {l: 0, t: 0, r: 0, b: 0};
        this._world = null;
        /** 距离场的缓存：最近用过的几张（一群角色追同一个目标时只算一次）。 */
        this._fields = [];
        /** 横版寻路的图，最近用过的几张（地图没改、跳跃本事一样就接着用）。 */
        this._sideGraphs = [];
        this._sideBox = [0, 0, 0, 0];
        this._sideOut = {dir: 0, jump: false};
        /** 每过一帧加一。迷雾靠它知道「这一帧第一次揭开」。 */
        this._frame = 0;
        /** 最近一次「碰到某种瓦片」或射线碰到的是哪一格。 */
        this.lastHit = {c: 0, r: 0};
        this._step = this._step.bind(this);
        this._reset = this.resetRuntime.bind(this);
        /** 等这一帧的脚本跑完要（重新）摆角色的地图角色。 */
        this._placeQueue = new Set();
        runtime.on('AFTER_EXECUTE', this._step);
        runtime.on('PROJECT_STOP_ALL', this._reset);
    }

    dispose () {
        this.runtime.removeListener('AFTER_EXECUTE', this._step);
        this.runtime.removeListener('PROJECT_STOP_ALL', this._reset);
        this._attached.clear();
    }

    // ------------------------------------------------------------------ 数据

    /**
     * @param {RenderedTarget} target 角色或克隆体。
     * @returns {?TilemapStore} 它名下的地图；没有是 null。
     */
    storeOf (target) {
        return (target && target.sprite && target.sprite.tilemap) || null;
    }

    /**
     * @param {RenderedTarget} target 角色。
     * @returns {TilemapStore} 它名下的地图，没有就建一份空的。
     */
    ensureStore (target) {
        if (!target.sprite.tilemap) target.sprite.tilemap = new TilemapStore();
        return target.sprite.tilemap;
    }

    /**
     * @param {RenderedTarget} target 角色或克隆体。
     * @returns {?Tilemap} 它现在显示的那张地图。
     */
    mapOf (target) {
        const store = this.storeOf(target);
        if (!store || store.maps.length === 0) return null;
        const index = Math.max(0, Math.min(store.maps.length - 1, target.currentTilemap || 0));
        return store.maps[index];
    }

    /**
     * 存档：这只角色名下的全部地图。没有地图时是 undefined（不往作品里写任何东西）。
     * @param {RenderedTarget} target 角色。
     * @returns {object|undefined} 写进 project.json 的那一段。
     */
    serializeTarget (target) {
        this._followSpriteNames();
        const store = this.storeOf(target);
        if (!store || (store.maps.length === 0 && store.tilesets.length === 0)) return;
        // 各层现在排在哪个角色前面，记到层上，重开时照着摆回去。
        // 积木在运行中挪过层的前后时不记：那是运行时的样子，停止就还原（见 moveLayer）
        const state = target.tilemapState;
        if (!(state && state.orderHome)) this.captureAnchors(target);
        const json = store.toJSON();
        // 积木换过地图的：存的是换之前（编辑器里停着的）那一张
        const current = typeof target.tilemapHome === 'number' ? target.tilemapHome : (target.currentTilemap || 0);
        json.current = Math.max(0, Math.min(store.maps.length - 1, current));
        return json;
    }

    /**
     * 读档：把存档里的那一段装回角色上。
     * @param {RenderedTarget} target 角色。
     * @param {object} json serializeTarget 写的那一段。
     */
    deserializeTarget (target, json) {
        target.sprite.tilemap = TilemapStore.fromJSON(json);
        target.currentTilemap = Math.max(0, Math.round(Number(json.current) || 0));
    }

    /**
     * 多人协作：这只角色的地图拆成一张「键 → 字符串」的表（见 collab.js）。
     * @param {RenderedTarget} target 角色。
     * @returns {Map<string, string>} 表；没有地图时是空的。
     */
    collabRecord (target) {
        const store = this.storeOf(target);
        const state = target.tilemapState;
        if (store && store.maps.length && !(state && state.orderHome)) this.captureAnchors(target);
        return collab.toRecord(store);
    }

    /**
     * 多人协作：把别人那边的表落到这只角色上。
     * @param {RenderedTarget} target 角色。
     * @param {Map<string, string>} record 表。
     * @returns {boolean} 改了东西没有。
     */
    collabApply (target, record) {
        return collab.applyRecord(this, target, record);
    }

    /**
     * 角色没了：它的图块集在渲染器里的图集也释放掉。
     * @param {TilemapStore} store 那个角色的地图。
     */
    disposeStore (store) {
        const renderer = this.runtime.renderer;
        for (const tileset of store.tilesets) {
            if (tileset.atlas && renderer && renderer.tilemap) renderer.tilemap.destroyAtlas(tileset.atlas);
            tileset.atlas = null;
            tileset.image = null;
        }
        this._defaultTargetValid = false;
    }

    // ------------------------------------------------------------------ 挂到 drawable 上

    /**
     * 保证这只角色的地图层都挂好了。幂等：没变就什么都不做。
     * @param {RenderedTarget} target 角色或克隆体。
     * @returns {?object} 挂接状态；没有地图、没有 drawable 时是 null。
     */
    ensure (target) {
        const renderer = target.renderer;
        if (!renderer || target.drawableID === null || !renderer.tilemap) {
            if (target.tilemapState) this._forget(target);
            return null;
        }
        const map = this.mapOf(target);
        const hasLayers = map && map.layers.length > 0;
        const state = target.tilemapState;
        if (!hasLayers) {
            if (state) this.release(target);
            return null;
        }
        if (state && state.map === map && state.revision === map.revision && state.body === target.drawableID) {
            return state;
        }
        return this._rebuild(target, map, state);
    }

    /**
     * 角色本体的 drawable 该显示哪张皮肤：有地图就是地图的第一层，否则 null（照常显示造型）。
     * @param {RenderedTarget} target 角色或克隆体。
     * @returns {?number} 皮肤 id。
     */
    bodySkinId (target) {
        const state = this.ensure(target);
        return state ? state.entries[0].skinId : null;
    }

    _rebuild (target, map, old) {
        const renderer = target.renderer;
        const tm = renderer.tilemap;
        const body = target.drawableID;
        const sameBody = old && old.body === body;
        const reuse = new Map();
        if (old) {
            for (const entry of old.entries) reuse.set(entry.layer, entry);
        }
        this._syncAtlases(target.sprite);

        const entries = [];
        const keptDrawables = new Set();
        // 有层要排在某个角色前面、而那个角色此刻还没上场（读档时角色是一个个装上来的）
        let pending = false;
        map.layers.forEach((layer, i) => {
            const prev = reuse.get(layer);
            reuse.delete(layer);
            let view;
            let skinId;
            if (prev && prev.view.map === map) {
                view = prev.view;
                skinId = prev.skinId;
            } else {
                if (prev) renderer.destroySkin(prev.skinId);
                view = new LayerView(map, layer, target.sprite.tilemap, target.sprite);
                skinId = tm.createSkin(view);
            }
            let drawableID;
            if (i === 0) {
                drawableID = body;
            } else if (prev && sameBody && prev.drawableID !== body) {
                // 这一层原来就有自己的 drawable：留着。底下挨着的那一层没变就不动它的位置；变了（层被挪过、
                // 底下那层删了）要重新贴到新的下一层上面，不然图层列表和舞台上的前后对不上：
                // 复制图层是先加在最上面再挪下来，不重摆的话副本一直盖在所有层上面
                drawableID = prev.drawableID;
                const oldIndex = old.entries.indexOf(prev);
                const oldBelow = oldIndex > 0 ? old.entries[oldIndex - 1].layer : null;
                if (oldBelow !== map.layers[i - 1] && !this._place(target, layer, drawableID, entries[i - 1].drawableID)) {
                    pending = true;
                }
            } else {
                drawableID = renderer.createDrawable(SPRITE);
                if (!this._place(target, layer, drawableID, entries[i - 1].drawableID)) pending = true;
                tm.follow(drawableID, body);
            }
            if (i > 0) keptDrawables.add(drawableID);
            renderer.updateDrawableSkinId(drawableID, skinId);
            entries.push({layer, view, skinId, drawableID});
        });
        if (old) {
            // 层没了的：皮肤销毁；它们的 drawable、以及挪到本体上去的那一层原来的 drawable 也销毁
            for (const entry of reuse.values()) renderer.destroySkin(entry.skinId);
            if (sameBody) {
                for (const entry of old.entries) {
                    if (entry.drawableID !== body && !keptDrawables.has(entry.drawableID)) {
                        renderer.destroyDrawable(entry.drawableID, SPRITE);
                    }
                }
            }
        }
        if (old) this._dropFog(renderer, old);
        // 保留旧状态的 occluderKey：切到无挡光层的新地图时，_syncOccluders 才能识别并清掉旧地图残留的挡光体
        const occluderKey = old && old.occluderKey ? old.occluderKey : '';
        target.tilemapState = {
            map,
            revision: map.revision,
            body,
            entries,
            anchorTries: pending ? ANCHOR_TRIES : 0,
            fog: null,
            occluderKey
        };
        this._attached.add(target);
        this._defaultTargetValid = false;
        for (const entry of entries) this._syncView(renderer, entry, true);
        renderer.dirty = true;
        this.runtime.requestRedraw();
        return target.tilemapState;
    }

    /**
     * 新建的层 drawable 放到图层序列里的哪儿：紧贴着这张地图的上一层；这一层说了「排在某个角色
     * 前面」而且那个角色在上一层之上，就放到那个角色前面。
     * @param {RenderedTarget} target 地图角色。
     * @param {TileLayer} layer 层。
     * @param {number} drawableID 新建的 drawable。
     * @param {number} below 这张地图的上一层的 drawable。
     * @returns {boolean} false 表示它要排在一个还没上场的角色前面，先贴着上一层放了，回头再摆。
     * @private
     */
    _place (target, layer, drawableID, below) {
        const renderer = target.renderer;
        let index = renderer.getDrawableOrder(below) + 1;
        let resolved = true;
        if (layer.above) {
            const anchor = this.runtime.getSpriteTargetByName(layer.above);
            if (!anchor || anchor.drawableID === null) {
                resolved = false;
            } else if (anchor.sprite !== target.sprite) {
                const at = renderer.getDrawableOrder(anchor.drawableID) + 1;
                if (at > index) index = at;
            }
        }
        // 自己现在的位置在目标之下时，拿掉自己以后目标位置会往下掉一格
        const from = renderer.getDrawableOrder(drawableID);
        renderer.setDrawableOrder(drawableID, from < index ? index - 1 : index, SPRITE);
        return resolved;
    }

    /**
     * 把各层按「贴着上一层 / 排在某个角色前面」重新摆一遍。读档、切场景之后角色都上场了再调。
     * @param {RenderedTarget} target 地图角色。
     * @returns {boolean} 是不是都摆到位了。
     * @private
     */
    _applyAnchors (target) {
        const state = target.tilemapState;
        let resolved = true;
        for (let i = 1; i < state.entries.length; i++) {
            const entry = state.entries[i];
            if (!this._place(target, entry.layer, entry.drawableID, state.entries[i - 1].drawableID)) resolved = false;
        }
        target.renderer.dirty = true;
        return resolved;
    }

    /**
     * 拆掉这只角色的地图层：多出来的 drawable 和皮肤都销毁，本体换回造型。
     * @param {RenderedTarget} target 角色或克隆体。
     */
    release (target) {
        const state = target.tilemapState;
        if (!state) return;
        const renderer = target.renderer;
        target.tilemapState = null;
        this._attached.delete(target);
        this._defaultTargetValid = false;
        if (!renderer) return;
        if (state.occluderKey && renderer.lighting && typeof renderer.lighting.setExtraOccluders === 'function') {
            renderer.lighting.setExtraOccluders(`tilemap:${target.id}`, null);
        }
        if (target.drawableID !== null && target.drawableID === state.body) {
            // 一张造型都没有的地图角色换回空皮肤：留着地图层那张的话，下面一销毁它本体就穿着一张死皮肤
            const skinId = typeof target._costumeSkinId === 'function' ? target._costumeSkinId() : null;
            if (typeof skinId === 'number') renderer.updateDrawableSkinId(target.drawableID, skinId);
        }
        for (const entry of state.entries) {
            if (entry.drawableID !== state.body) renderer.destroyDrawable(entry.drawableID, SPRITE);
            renderer.destroySkin(entry.skinId);
        }
        this._dropFog(renderer, state);
        renderer.dirty = true;
    }

    /** drawable 已经没了（渲染器换了）：只忘掉状态。 */
    _forget (target) {
        target.tilemapState = null;
        this._attached.delete(target);
        this._defaultTargetValid = false;
    }

    /**
     * 地图的结构变了（加减层、换地图、改大小）：这个角色和它的克隆体都重新挂一遍。
     * @param {Sprite} sprite 角色。
     */
    refreshSprite (sprite) {
        this._defaultTargetValid = false;
        for (const clone of sprite.clones) {
            if (!clone.renderer || clone.drawableID === null) continue;
            if (this.ensure(clone) === null && typeof clone.updateAllDrawableProperties === 'function') {
                // 地图没了：本体换回造型
                const skinId = typeof clone._costumeSkinId === 'function' ? clone._costumeSkinId() : null;
                if (typeof skinId === 'number') clone.renderer.updateDrawableSkinId(clone.drawableID, skinId);
            }
        }
        this.runtime.requestRedraw();
    }

    /**
     * 这只角色在绘制表里占的全部 drawable（本体加各层），从下到上。
     * @param {RenderedTarget} target 角色或克隆体。
     * @returns {Array<number>} drawable id。
     */
    drawableIdsOf (target) {
        const state = target.tilemapState;
        if (!state || !target.renderer) return target.drawableID === null ? [] : [target.drawableID];
        const renderer = target.renderer;
        const ids = state.entries.map(entry => entry.drawableID);
        if (state.fog) ids.push(state.fog.drawableID);
        return ids.sort((a, b) => renderer.getDrawableOrder(a) - renderer.getDrawableOrder(b));
    }

    /**
     * 地图角色自己执行图层积木：它的各层一起动，相对顺序不变。只动渲染器那一半，
     * 执行顺序由调用方照常处理。
     * @param {RenderedTarget} target 地图角色。
     * @param {string} op 'front' | 'back' | 'forward' | 'backward' | 'behind'
     * @param {number|RenderedTarget} [arg] 层数，或者「移到谁后面」的那个角色。
     * @returns {boolean} 处理了没有；false 表示它没有多出来的层，调用方照老办法做。
     */
    moveGroup (target, op, arg) {
        const state = target.tilemapState;
        const renderer = target.renderer;
        if (!state || !renderer || (state.entries.length < 2 && !state.fog)) return false;
        const ids = this.drawableIdsOf(target);
        if (op === 'front') {
            for (const id of ids) renderer.setDrawableOrder(id, Infinity, SPRITE);
        } else if (op === 'back') {
            for (let i = ids.length - 1; i >= 0; i--) renderer.setDrawableOrder(ids[i], -Infinity, SPRITE, false);
        } else if (op === 'forward' || op === 'backward') {
            const n = op === 'forward' ? arg : -arg;
            // 往前走时上面的先走，往后走时下面的先走，自己人不互相越过
            if (n > 0) {
                for (let i = ids.length - 1; i >= 0; i--) renderer.setDrawableOrder(ids[i], n, SPRITE, true);
            } else if (n < 0) {
                for (const id of ids) renderer.setDrawableOrder(id, n, SPRITE, true);
            }
        } else if (op === 'behind') {
            const other = arg;
            if (!other || other.drawableID === null) return true;
            // 最下面那层放到它后面，其余依次贴在上一层上面（都还在它后面）
            let at = renderer.setDrawableOrder(other.drawableID, 0, SPRITE, true);
            if (typeof at !== 'number') return true;
            for (const id of ids) {
                if (renderer.getDrawableOrder(id) < at) at--;
                renderer.setDrawableOrder(id, at, SPRITE);
                at++;
            }
        }
        return true;
    }

    /**
     * 把一个层单独挪到某个角色的前面或后面，或者最前、最后。
     * @param {RenderedTarget} target 地图角色。
     * @param {TileLayer} layer 层。
     * @param {string} where 'front' | 'back' | 'above' | 'below'
     * @param {RenderedTarget} [other] 参照的角色（above / below）。
     * @param {boolean} [byScript=false] 是不是积木挪的：是的话停止时摆回原处，也不进存档。
     *     （地图的第一层用的是角色本体的 drawable，挪它就是挪角色自己，和原版「移到最前面」一样不还原。）
     */
    moveLayer (target, layer, where, other, byScript = false) {
        const state = this.ensure(target);
        const renderer = target.renderer;
        if (!state || !renderer) return;
        const entry = state.entries.find(e => e.layer === layer);
        if (!entry) return;
        if (byScript && !state.orderHome) {
            // 头一回挪：先把现在的摆法记到层上，停止时照着摆回来
            this.captureAnchors(target);
            state.orderHome = true;
        }
        const id = entry.drawableID;
        if (where === 'front') {
            renderer.setDrawableOrder(id, Infinity, SPRITE);
        } else if (where === 'back') {
            renderer.setDrawableOrder(id, -Infinity, SPRITE, false);
        } else if (other && other.renderer === renderer && other.drawableID !== null) {
            // 参照的角色自己也可能带着几层地图：前面就是它最上面那层的上面，后面是最下面那层的下面
            const ids = this.drawableIdsOf(other).filter(x => x !== id);
            if (ids.length === 0) return;
            const from = renderer.getDrawableOrder(id);
            if (where === 'above') {
                const top = renderer.getDrawableOrder(ids[ids.length - 1]);
                renderer.setDrawableOrder(id, from < top ? top : top + 1, SPRITE);
            } else {
                const bottom = renderer.getDrawableOrder(ids[0]);
                renderer.setDrawableOrder(id, from < bottom ? bottom - 1 : bottom, SPRITE);
            }
        }
        this.runtime.requestRedraw();
    }

    /**
     * 舞台上的前后顺序里，这张地图的层和别的角色是怎么排的：从上到下。编辑器的层列表画的就是它。
     * 只列本体角色（克隆体、对话气泡、别的地图的层不列）。
     * @param {RenderedTarget} target 地图角色。
     * @returns {Array<{kind: string, layer: ?TileLayer, target: ?RenderedTarget}>} 每行是一个层或一个角色。
     */
    stackOf (target) {
        const state = this.ensure(target);
        const map = this.mapOf(target);
        const renderer = target.renderer;
        if (!state || !renderer) {
            return map ? map.layers.slice().reverse().map(layer => ({kind: 'layer', layer, target: null})) : [];
        }
        const rows = new Map();
        for (const entry of state.entries) rows.set(entry.drawableID, {kind: 'layer', layer: entry.layer, target: null});
        for (const other of this.runtime.targets) {
            if (other.isOriginal && !other.isStage && other.sprite !== target.sprite && other.drawableID !== null) {
                rows.set(other.drawableID, {kind: 'sprite', layer: null, target: other});
            }
        }
        const list = renderer._drawList;
        const out = [];
        for (let i = list.length - 1; i >= 0; i--) {
            const row = rows.get(list[i]);
            if (row) out.push(row);
        }
        return out;
    }

    /**
     * 按编辑器里拖出来的新顺序重排：地图自己的层谁在谁上面，以及每个层夹在哪些角色之间。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {Array<{kind: string, layer: ?TileLayer, target: ?RenderedTarget}>} rows 新顺序，从上到下
     *     （stackOf 给出来的那种行）。
     */
    arrange (target, map, rows) {
        const order = rows.slice().reverse();
        const layers = order.filter(row => row.kind === 'layer').map(row => row.layer);
        if (layers.length !== map.layers.length || layers.some(layer => !map.layers.includes(layer))) return;
        // 每个层下面紧挨着的是不是别的角色：是就记成「排在它前面」
        let below = null;
        let bodyBelow = null;
        let seen = 0;
        for (const row of order) {
            if (row.kind === 'sprite') {
                below = row.target;
                continue;
            }
            if (seen === 0) bodyBelow = below;
            else row.layer.above = below ? below.getName() : null;
            below = null;
            seen++;
        }
        layers[0].above = null;
        if (layers.some((layer, i) => map.layers[i] !== layer)) {
            map.layers = layers;
        }
        map.revision++;
        this.refreshSprite(target.sprite);
        const state = target.tilemapState;
        const renderer = target.renderer;
        if (state && renderer) {
            // 最下面那层就是角色本体：它排在哪个角色前面，本体就挪到哪儿
            const body = target.drawableID;
            const from = renderer.getDrawableOrder(body);
            if (bodyBelow && bodyBelow.drawableID !== null) {
                const at = renderer.getDrawableOrder(bodyBelow.drawableID) + 1;
                renderer.setDrawableOrder(body, from < at ? at - 1 : at, SPRITE);
            } else {
                renderer.setDrawableOrder(body, -Infinity, SPRITE, false);
            }
            this._applyAnchors(target);
        }
        this.runtime.requestRedraw();
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'layers', map});
        this.runtime.emitProjectChanged();
    }

    /**
     * 存档前把各层在图层序列里的位置记成「排在哪个角色前面」，写回层上。
     * 重开作品时层就按这个摆回去（见 _place）。只看本体角色，不看克隆体。
     * @param {RenderedTarget} target 地图角色。
     */
    captureAnchors (target) {
        const state = target.tilemapState;
        const renderer = target.renderer;
        if (!state || !renderer || !target.isOriginal) return;
        const list = renderer._drawList;
        const owner = new Map();
        for (const other of this.runtime.targets) {
            if (other.isOriginal && !other.isStage && other.sprite !== target.sprite && other.drawableID !== null) {
                owner.set(other.drawableID, other.getName());
            }
        }
        const mine = new Set(state.entries.map(entry => entry.drawableID));
        for (let i = 1; i < state.entries.length; i++) {
            const entry = state.entries[i];
            let above = null;
            // 往下找：先碰到自己的另一层就是「紧贴上一层」，先碰到别的角色就是「在它前面」
            for (let at = renderer.getDrawableOrder(entry.drawableID) - 1; at >= 0; at--) {
                const id = list[at];
                if (mine.has(id)) break;
                if (owner.has(id)) {
                    above = owner.get(id);
                    break;
                }
            }
            entry.layer.above = above;
        }
    }

    // ------------------------------------------------------------------ 图块集的图

    /**
     * 按槽把渲染器的图集摆到每张地图上，顺便把还没解图、或者造型被改过的图块集（重新）装载。
     * @param {Sprite} sprite 角色。
     * @private
     */
    _syncAtlases (sprite) {
        const store = sprite.tilemap;
        if (!store) return;
        for (const tileset of store.tilesets) this._loadTileset(sprite, tileset);
        for (const map of store.maps) {
            const atlases = map.atlases;
            atlases.length = map.tilesets.length;
            for (let slot = 0; slot < map.tilesets.length; slot++) {
                const tileset = map.tilesets[slot] ? store.getTileset(map.tilesets[slot]) : null;
                atlases[slot] = tileset ? tileset.atlas : null;
            }
        }
    }

    _costumeOf (sprite, tileset) {
        const costumes = sprite.costumes;
        return costumes.find(costume => costume.id && costume.id === tileset.costumeId) ||
            costumes.find(costume => costume.name === tileset.costumeName) || null;
    }

    _loadTileset (sprite, tileset) {
        const renderer = this.runtime.renderer;
        if (!renderer || !renderer.tilemap || tileset.loading) return;
        const costume = this._costumeOf(sprite, tileset);
        if (!costume || !costume.asset || !costume.asset.data) return;
        // 光照的法线贴图是按造型的皮肤存的：告诉图集这张图块集用的是哪张皮肤
        if (tileset.atlas) tileset.atlas.skinId = typeof costume.skinId === 'number' ? costume.skinId : -1;
        if (tileset.atlas && tileset.loadedAssetId === costume.assetId) return;
        if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
        tileset.loading = true;
        const assetId = costume.assetId;
        const isSvg = String(costume.dataFormat).toLowerCase() === 'svg';
        const resolution = isSvg ? 2 : (costume.bitmapResolution || 1);
        const type = (costume.asset.assetType && costume.asset.assetType.contentType) ||
            (isSvg ? 'image/svg+xml' : 'image/png');
        const blob = new Blob([costume.asset.data], {type});
        const done = image => {
            tileset.loading = false;
            // 等图的工夫作品被换掉了、图块集被删了：不要了
            if (!sprite.tilemap || !sprite.tilemap.tilesets.includes(tileset) || !image) return;
            if (!tileset.atlas) tileset.atlas = renderer.tilemap.createAtlas();
            tileset.atlas.skinId = typeof costume.skinId === 'number' ? costume.skinId : -1;
            this._fillAtlas(tileset, image, resolution);
            tileset.loadedAssetId = assetId;
            this._syncAtlases(sprite);
            renderer.dirty = true;
            this.runtime.requestRedraw();
            this.runtime.emit('TILEMAP_CHANGED', {sprite, what: 'tileset', tileset});
        };
        const fail = error => {
            log.warn('图块集的图解不出来', error);
            done(null);
        };
        if (isSvg || typeof createImageBitmap !== 'function') {
            const url = URL.createObjectURL(blob);
            const image = new Image();
            image.onload = () => {
                URL.revokeObjectURL(url);
                if (!isSvg) {
                    done(image);
                    return;
                }
                // 矢量造型按两倍栅格化：和位图造型同一个密度
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.ceil(image.naturalWidth * resolution));
                canvas.height = Math.max(1, Math.ceil(image.naturalHeight * resolution));
                canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
                done(canvas);
            };
            image.onerror = () => {
                URL.revokeObjectURL(url);
                fail(new Error('image'));
            };
            image.src = url;
        } else {
            createImageBitmap(blob).then(done, fail);
        }
    }

    _fillAtlas (tileset, image, resolution) {
        const tiles = {};
        for (const key of Object.keys(tileset.tiles)) {
            const tile = tileset.tiles[key];
            tiles[key] = {
                flags: tileset.tagsOf(Number(key)),
                shape: shapes.codeOf(tile.shape),
                poly: tile.shape === 'poly' ? tile.poly : null,
                frames: tile.frames || 1,
                step: tile.step || 1,
                standing: standingTile(tile),
                duration: tile.duration || 0,
                span: tile.span || null,
                origin: tile.origin || null,
                grid: frames.isGridLayout(tile),
                phase: tile.phase === 'random' ? 'random' : null
            };
        }
        tileset.atlas.set({
            // 二维排列的动画的帧由 VM 展开（规则只有 frames.js 这一份），渲染器只管按帧切图
            frameTiles: (index, columns, rows, count) => frames.frameTiles(tileset.tiles[index], index, columns, rows, count),
            image,
            resolution,
            tileWidth: tileset.tileWidth,
            tileHeight: tileset.tileHeight,
            margin: tileset.margin,
            spacing: tileset.spacing,
            smooth: tileset.smooth,
            tiles
        });
        tileset.image = image;
        tileset.resolution = resolution;
        tileset.columns = tileset.atlas.columns;
        tileset.rows = tileset.atlas.rows;
        tileset.count = tileset.atlas.count;
    }

    /**
     * 图块集的切法或逐块信息改了：照着重拼图集（图不用重新解）。
     * @param {Sprite} sprite 角色。
     * @param {Tileset} tileset 图块集。
     */
    tilesetChanged (sprite, tileset) {
        if (tileset.atlas && tileset.image) {
            this._fillAtlas(tileset, tileset.image, tileset.resolution);
            this._syncAtlases(sprite);
            this._touchSprite(sprite);
        } else {
            tileset.loadedAssetId = null;
            this._syncAtlases(sprite);
        }
        this.runtime.emit('TILEMAP_CHANGED', {sprite, what: 'tileset', tileset});
    }

    // ------------------------------------------------------------------ 每帧

    _syncView (renderer, entry, force) {
        const view = entry.view;
        const layer = view.layer;
        const data = layer.data();
        const skin = renderer.tilemap.getSkin(entry.skinId);
        if (!skin) return;
        // 地图与造型共用角色本体。扩展换回普通造型后，在同步时恢复地图层。
        // 只恢复仍属于这个视图的皮肤，避免编号复用后挂上别的地图。
        if (skin.source === view && skin.wearers.size === 0) {
            renderer.updateDrawableSkinId(entry.drawableID, entry.skinId);
        }
        // 先问范围：擦掉边上的格子后要重算，重算了版本才变
        view.bounds; // eslint-disable-line no-unused-expressions
        const boundsKey = data.boundsVersion;
        const look = `${view.visible}|${view.opacity}|${view.tint.join(',')}|${layer.collide}|${view.parallax.join(',')}|${layer.sort}|${layer.receive}|${view.height}|${layer.side}|${layer.reflect}|${view.map.orientation}`;
        if (force || view._seenData !== data || view._seenBounds !== boundsKey) {
            skin.refresh();
        }
        if (force || view._seenData !== data || view._seenVersion !== data.version || view._seenLook !== look) {
            skin.touch();
        }
        view._seenData = data;
        view._seenVersion = data.version;
        view._seenBounds = boundsKey;
        view._seenLook = look;
    }

    /**
     * 作品里有地图，积木栏里就该有「地图」那一类：还没装就装上。只试一次，装不上
     * （无头环境没有扩展管理器）就算了，地图照样能画、能碰。
     * @private
     */
    _ensureBlocks () {
        if (this._blocksTried) return;
        this._blocksTried = true;
        const manager = this.runtime.extensionManager;
        if (!manager || typeof manager.loadExtensionIdSync !== 'function') return;
        try {
            if (!manager.isExtensionLoaded(EXTENSION_ID)) manager.loadExtensionIdSync(EXTENSION_ID);
        } catch (error) {
            log.warn('地图积木没装上', error);
        }
    }

    /**
     * 瓦片动画看的时钟（毫秒）：作品暂停时不走，前台场景被暂停的那段时间也不算。
     * 交给渲染器当动画时间（renderer.tilemap.clock）；渲染器自己拿真实时间的话，暂停菜单后面的水面还在流。
     * @returns {number} 毫秒。
     */
    animationNow () {
        const runtime = this.runtime;
        // 作品的钟：作品暂停时它自己就不走
        const base = typeof runtime.projectMSecsNow === 'function' ? runtime.projectMSecsNow() : Date.now();
        const scenes = runtime.scenes;
        const scene = scenes && typeof scenes.current === 'function' ? scenes.current() : null;
        if (!scene) return base;
        // 前台场景自己的钟 = 作品的钟 − 它暂停过的总时长；正暂停着的这一段还没记进总数，停在暂停那一刻
        let now = base - (scene.pausedTotal || 0);
        if (scene.pausedAt) now -= Math.max(0, base - scene.pausedAt);
        return now;
    }

    // ------------------------------------------------------------------ 摆角色

    /**
     * 一个场景开始了（绿旗、切换进来、后台起来）：这个场景里的地图把标记上带的角色摆出来。
     * 不当场摆：记下来，这一帧的脚本跑完再摆（_step）—— 被摆出来的角色自己执行「换成地图」时，
     * 那条脚本能把这一帧跑完，不会在积木中间被删掉。
     * @param {?string} [sceneId] 场景 id；不给就是在场的全部。
     */
    placeScene (sceneId) {
        for (const target of this.runtime.targets) {
            if (!target.isOriginal || target.isStage || !target.sprite || !target.sprite.tilemap) continue;
            if (sceneId && target.sceneId && target.sceneId !== sceneId && target.sceneId !== '*') continue;
            this._placeQueue.add(target);
        }
    }

    /**
     * 一个地图角色摆出来的角色全部收走（克隆体删掉）。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @private
     */
    _clearPlaced (mapTarget) {
        const placed = mapTarget.tilemapPlaced;
        if (!placed) return;
        mapTarget.tilemapPlaced = null;
        for (const clone of placed) {
            // 自己把自己删了的、停止时已经被收走的：不用管
            if (!clone || clone.isOriginal || !clone.sprite || clone.sprite.clones.indexOf(clone) < 0) continue;
            this.runtime.disposeTarget(clone);
            this.runtime.stopForTarget(clone);
        }
    }

    /**
     * 标记上写的角色名 → 那个角色的本体。先在地图角色自己的场景里找，再找跨场景的。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {string} name 角色名。
     * @returns {?RenderedTarget} 本体；没有（被删了、名字不对）是 null。
     * @private
     */
    _spriteFor (mapTarget, name) {
        const scene = mapTarget.sceneId;
        let shared = null;
        for (const target of this.runtime.targets) {
            if (!target.isOriginal || target.isStage || target === mapTarget || target.getName() !== name) continue;
            if (!scene || !target.sceneId || target.sceneId === scene) return target;
            if (target.sceneId === '*') shared = shared || target;
        }
        return shared;
    }

    /**
     * 照现在显示的那张地图，把标记上带的角色摆出来：每个带角色的标记出那个角色的一个克隆体，
     * 位置在标记上（区域取正中间），出生就显示，照常触发「当作为克隆体启动时」，
     * 用「我的标记的 [ ]」读自己那个标记。本体不动。克隆体满了，后面的不出。
     * 只有地图角色的本体摆；它的克隆体不重复摆。
     * @param {RenderedTarget} mapTarget 地图角色（本体）。
     * @returns {number} 摆出来几个。
     * @private
     */
    _placeMarkers (mapTarget) {
        this._clearPlaced(mapTarget);
        const map = this.mapOf(mapTarget);
        if (!map || this.runtime.targets.indexOf(mapTarget) < 0) return 0;
        const placed = [];
        for (const marker of map.markers) {
            if (!marker.sprite) continue;
            const source = this._spriteFor(mapTarget, marker.sprite);
            if (!source) continue;
            const clone = this.cloneAtMarker(source, mapTarget, map, marker);
            if (!clone) break;
            clone.setVisible(true);
            placed.push(clone);
        }
        if (placed.length) mapTarget.tilemapPlaced = placed;
        return placed.length;
    }

    /**
     * 标记上的角色名跟着角色改名走：第一次见到时按名字认下那个角色，以后它改了名，标记上的名字跟着改。
     * 角色被删了，标记留着，名字不动（当成普通标记）。
     * @returns {boolean} 有没有标记的名字被改了。
     * @private
     */
    _followSpriteNames () {
        let alive = null;
        let renamed = false;
        const scenes = this.runtime.scenes;
        const everyone = scenes && typeof scenes.allOriginalTargets === 'function' ?
            scenes.allOriginalTargets() : this.runtime.targets;
        for (const target of everyone) {
            const store = target && target.isOriginal && target.sprite ? target.sprite.tilemap : null;
            if (!store) continue;
            let touched = false;
            for (const map of store.maps) {
                for (const marker of map.markers) {
                    if (!marker.sprite) continue;
                    if (!alive) {
                        alive = new Map();
                        for (const other of everyone) {
                            if (other && other.isOriginal && !other.isStage && other.sprite) alive.set(other.sprite, other);
                        }
                    }
                    const known = marker.spriteRef;
                    if (known && alive.has(known)) {
                        if (known.name !== marker.sprite) {
                            marker.sprite = known.name;
                            touched = true;
                        }
                        continue;
                    }
                    let found = null;
                    for (const sprite of alive.keys()) {
                        if (sprite.name === marker.sprite && sprite !== target.sprite) {
                            found = sprite;
                            break;
                        }
                    }
                    // 不可枚举：不进存档、不被展开复制带走
                    Object.defineProperty(marker, 'spriteRef', {value: found, writable: true, configurable: true, enumerable: false});
                }
            }
            if (touched) {
                renamed = true;
                this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'markers'});
            }
        }
        return renamed;
    }

    _step () {
        this._frame++;
        // 半秒对一次名字：改名是编辑器里的事，不用每帧看
        if (this._frame % 30 === 0) this._followSpriteNames();
        if (this._placeQueue.size) {
            const queue = Array.from(this._placeQueue);
            this._placeQueue.clear();
            this._followSpriteNames();
            for (const target of queue) this._placeMarkers(target);
        }
        const tilemap = this.runtime.renderer && this.runtime.renderer.tilemap;
        if (tilemap && tilemap.clock !== this._clock) {
            this._clock = this._clock || (() => this.animationNow());
            tilemap.clock = this._clock;
        }
        if (this._attached.size === 0) return;
        this._ensureBlocks();
        const seen = new Set();
        for (const target of Array.from(this._attached)) {
            const state = this.ensure(target);
            if (!state) continue;
            if (state.anchorTries > 0) {
                state.anchorTries = this._applyAnchors(target) ? 0 : state.anchorTries - 1;
            }
            if (!seen.has(target.sprite)) {
                seen.add(target.sprite);
                this._syncAtlases(target.sprite);
            }
            for (const entry of state.entries) this._syncView(target.renderer, entry, false);
            this._syncOccluders(target, state);
            this._syncFog(target, state);
        }
    }

    /**
     * 挡光：开了「挡光」的层，实心瓦片当墙体交给光照管线。只在层的内容、形状或者地图角色的
     * 位置大小变了的时候重算；没有哪一层开着就什么都不做。
     * @param {RenderedTarget} target 地图角色或克隆体。
     * @param {object} state 它的挂接状态。
     * @private
     */
    _syncOccluders (target, state) {
        const lighting = target.renderer && target.renderer.lighting;
        if (!lighting || typeof lighting.setExtraOccluders !== 'function') return;
        const map = state.map;
        let key = this.solidKey(target, map, SHADOW_LAYERS);
        if (key === '') {
            if (state.occluderKey) {
                state.occluderKey = '';
                lighting.setExtraOccluders(`tilemap:${target.id}`, null);
            }
            return;
        }
        key += `${target.x},${target.y},${target.visible}`;
        if (key === state.occluderKey) return;
        state.occluderKey = key;
        const list = [];
        if (target.visible) {
            // 实心的瓦片默认算墙体；瓦片上另设了「物体」「不挡」的不在里面
            const walls = this.solidPolygons(target, map, SHADOW_LAYERS, WALL_TILES, FORCED_WALLS);
            const open = outerSpans(walls);
            walls.forEach((points, index) => {
                list.push({owner: target.id, points, kind: 'wall', outline: open[index]});
            });
            for (const item of this.castObjects(target, map)) list.push(item);
        }
        lighting.setExtraOccluders(`tilemap:${target.id}`, list);
    }

    /**
     * 挡光设成「物体」的瓦片：一格一个有高度的东西，影子落在地上（树、柱子、箱子）。不要求实心。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @returns {Array<object>} 给光照的挡光体 {owner, points, kind: 'object', z0, z1}。
     */
    castObjects (target, map) {
        const store = this.storeOf(target);
        const list = [];
        const tilesets = map.tilesets.map(id => (id ? store.getTileset(id) : null));
        // 没有一块瓦片设成物体：不用扫格子
        if (!tilesets.some(tileset => tileset && Object.keys(tileset.tiles).some(key => tileset.tiles[key].cast === 'object'))) {
            return list;
        }
        const p = this._corner;
        for (const layer of map.layers) {
            if (!layer.cast) continue;
            layer.data().forEach((c, r, cell) => {
                const tileset = tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK];
                const info = tileset ? tileset.tiles[cell & INDEX_MASK] : null;
                if (!info || info.cast !== 'object') return;
                /*
                 * 底座：不是整格。整格当底座，影子从格子的四条边往外投、格子里面又不算影子，地上会留下
                 * 一块方的亮斑。取格子靠下正中的一小块（树干、柱脚那么大）；交错、六边形把格子的轮廓
                 * 朝中心缩一半。
                 */
                let outline;
                if (grid.flat(map)) {
                    const x0 = (c + FOOTPRINT[0]) * map.tileWidth;
                    const y0 = (r + FOOTPRINT[1]) * map.tileHeight;
                    const x1 = (c + FOOTPRINT[2]) * map.tileWidth;
                    const y1 = (r + FOOTPRINT[3]) * map.tileHeight;
                    outline = [x0, y0, x1, y0, x1, y1, x0, y1];
                } else {
                    const whole = grid.polygonOf(map, c, r);
                    const centre = grid.centreOf(map, c, r, [0, 0]);
                    outline = whole.map((v, i) => centre[i & 1] + ((v - centre[i & 1]) * 0.5));
                }
                const points = new Array(outline.length);
                for (let i = 0; i < outline.length; i += 2) {
                    this.toStage(target, map, outline[i], outline[i + 1], p);
                    points[i] = p[0];
                    points[i + 1] = p[1];
                }
                // 多高：填了就用填的；没填按它的图有多高算（大瓦片按它占几格）
                const tall = info.castHeight > 0 ? info.castHeight :
                    (info.span ? info.span[1] : 1) * tileset.tileHeight;
                list.push({owner: target.id, points, kind: 'object', z0: 0, z1: tall});
            });
        }
        return list;
    }

    /**
     * 挂着地图层的角色和克隆体（物理扩展拿它们的实心瓦片建地形）。
     * @returns {Array<RenderedTarget>} 角色。
     */
    attachedTargets () {
        return Array.from(this._attached);
    }

    /**
     * 实心瓦片的形状什么时候变：这串东西变了就是变了。不含地图角色的位置（位置变了形状只是
     * 平移，调用方自己看），含大小和方向。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {function(TileLayer): boolean} [wanted] 要哪些层；不给就是所有参与碰撞的层。
     * @returns {string} 键；没有一层符合时是空串。
     */
    solidKey (target, map, wanted) {
        let key = '';
        for (let i = 0; i < map.layers.length; i++) {
            const layer = map.layers[i];
            if (!layer.collide || (wanted && !wanted(layer))) continue;
            const data = layer.data();
            key += `${layer.id}:${data === layer ? 'e' : 'r'}${data.version};`;
        }
        if (key === '') return key;
        const store = this.storeOf(target);
        for (let i = 0; i < map.tilesets.length; i++) {
            const tileset = map.tilesets[i] ? store.getTileset(map.tilesets[i]) : null;
            // 形状和标志改了图集不重拼，另看图块集自己的修订号
            if (tileset) key += `a${tileset.atlas ? tileset.atlas.version : 0}.${tileset.shapeRevision || 0};`;
        }
        const rendered = target._getRenderedDirectionAndScale();
        return `${key}${map.id},${rendered.direction},${rendered.scale[0]},${rendered.scale[1]},`;
    }

    /**
     * 实心瓦片 → 舞台坐标里的多边形。整格的先按行连成条、上下一样宽的条再并成矩形（一面墙是
     * 一个多边形，不是一排方块）；半格、斜坡各自一个。光照（挡光）和物理（地形）都从这里拿。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {function(TileLayer): boolean} [wanted] 要哪些层；不给就是所有参与碰撞的层。
     * @param {function(object): boolean} [pick] 要哪些瓦片（给的是瓦片的那条信息，可能是 undefined）；不给就是全要。
     * @param {function(object): boolean} [also] 不是实心也要算上的瓦片（挡光设成「墙体」的）；不给就只要实心的。
     * @returns {Array<Array<number>>} 每个多边形一个 [x, y, x, y, …]，舞台坐标。
     */
    solidPolygons (target, map, wanted, pick, also) {
        const store = this.storeOf(target);
        const list = [];
        const tw = map.tileWidth;
        const th = map.tileHeight;
        const p = this._corner;
        const shape = {kind: 0, a: 0, b: 0, c: 1, d: 1};
        const polygon = points => {
            const flat = new Array(points.length);
            for (let i = 0; i < points.length; i += 2) {
                this.toStage(target, map, points[i], points[i + 1], p);
                flat[i] = p[0];
                flat[i + 1] = p[1];
            }
            list.push(flat);
        };
        const tilesets = map.tilesets.map(id => (id ? store.getTileset(id) : null));
        for (const layer of map.layers) {
            if (!layer.collide || (wanted && !wanted(layer))) continue;
            const data = layer.data();
            const bounds = data.bounds();
            if (!bounds) continue;
            if (!grid.flat(map)) {
                // 交错等距、六边形：一格一个多边形，不合并，不看碰撞形状
                data.forEach((c, r, cell) => {
                    const tileset = tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK];
                    const info = tileset ? tileset.tiles[cell & INDEX_MASK] : null;
                    if (tileset && ((tileset.tagsOf(cell & INDEX_MASK) & 1) !== 0 || (also && also(info))) &&
                        (!pick || pick(info))) polygon(grid.polygonOf(map, c, r));
                });
                continue;
            }
            // 上一行还开着口的矩形：列范围 → 起始行
            let open = new Map();
            for (let r = bounds.r0; r <= bounds.r1; r++) {
                const next = new Map();
                let start = -1;
                for (let c = bounds.c0; c <= bounds.c1; c++) {
                    let full = false;
                    const cell = r < bounds.r1 && c < bounds.c1 ? data.get(c, r) : 0;
                    if (cell !== 0) {
                        const tileset = tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK];
                        const index = cell & INDEX_MASK;
                        const info = tileset ? tileset.tiles[index] : null;
                        if (tileset && ((tileset.tagsOf(index) & 1) !== 0 || (also && also(info))) && (!pick || pick(info))) {
                            const code = tileset.shapeOf(index);
                            if (code <= 1) {
                                full = true;
                            } else {
                                shapes.resolve(code, (cell >>> 22) & 7, shape, tileset.polyOf(index));
                                const x = c * tw;
                                const y = r * th;
                                if (shape.kind === shapes.POLY) {
                                    const flat = [];
                                    for (let i = 0; i < shape.points.length; i += 2) {
                                        flat.push(x + (shape.points[i] * tw), y + (shape.points[i + 1] * th));
                                    }
                                    polygon(flat);
                                } else if (shape.kind === shapes.BOX) {
                                    polygon([x + (shape.a * tw), y + (shape.b * th), x + (shape.c * tw), y + (shape.b * th),
                                        x + (shape.c * tw), y + (shape.d * th), x + (shape.a * tw), y + (shape.d * th)]);
                                } else if (shape.kind === shapes.FLOOR) {
                                    polygon([x, y + ((1 - shape.a) * th), x + tw, y + ((1 - shape.b) * th), x + tw, y + th, x, y + th]);
                                } else {
                                    polygon([x, y, x + tw, y, x + tw, y + (shape.b * th), x, y + (shape.a * th)]);
                                }
                            }
                        }
                    }
                    if (full && start < 0) start = c;
                    if (!full && start >= 0) {
                        const span = (start * 65536) + (c - start);
                        next.set(span, open.has(span) ? open.get(span) : r);
                        open.delete(span);
                        start = -1;
                    }
                }
                // 这一行没接上的：封口
                for (const [span, from] of open) {
                    const c0 = Math.floor(span / 65536);
                    const c1 = c0 + (span % 65536);
                    polygon([c0 * tw, from * th, c1 * tw, from * th, c1 * tw, r * th, c0 * tw, r * th]);
                }
                open = next;
            }
        }
        return list;
    }

    _touchSprite (sprite) {
        for (const clone of sprite.clones) {
            const state = clone.tilemapState;
            if (!state || !clone.renderer) continue;
            for (const entry of state.entries) this._syncView(clone.renderer, entry, true);
        }
    }

    /**
     * 一层的内容或显示属性刚改过：让挂着它的皮肤马上知道（同一帧里接着问「碰到」要是新的答案）。
     * @param {Sprite} sprite 角色。
     * @param {TileLayer} layer 层。
     */
    layerChanged (sprite, layer) {
        this._syncAutoFrom(sprite, layer);
        for (const clone of sprite.clones) {
            const state = clone.tilemapState;
            if (!state || !clone.renderer) continue;
            for (const entry of state.entries) {
                if (entry.layer === layer) this._syncView(clone.renderer, entry, false);
            }
        }
    }

    // ------------------------------------------------------------------ 运行时那一份

    /**
     * 停止：丢掉积木改过的格子和临时的显示属性，回到编辑器里画的样子。
     */
    resetRuntime () {
        const sprites = new Set();
        const targets = this.runtime.scenes && typeof this.runtime.scenes.allOriginalTargets === 'function' ?
            this.runtime.scenes.allOriginalTargets() : this.runtime.targets;
        for (const target of targets) {
            if (target.sprite && target.sprite.tilemap) sprites.add(target.sprite);
        }
        for (const target of this.runtime.targets) {
            if (target.sprite && target.sprite.tilemap) sprites.add(target.sprite);
        }
        for (const sprite of sprites) this.resetSprite(sprite);
        for (const target of targets) this._resetTarget(target);
        for (const target of this.runtime.targets) this._resetTarget(target);
        this._fields.length = 0;
        this._placeQueue.clear();
    }

    /**
     * 一个场景停止 / 重新开始：只还原这个场景里的地图和角色身上记的那几样（「重新开始本场景」之后
     * 挖掉的格子要回来，别的场景的地图不动）。
     * @param {Array<RenderedTarget>} targets 这个场景的角色（本体就行）。
     */
    resetScene (targets) {
        const sprites = new Set();
        for (const target of targets) {
            if (target && target.sprite && target.sprite.tilemap) sprites.add(target.sprite);
        }
        for (const sprite of sprites) this.resetSprite(sprite);
        for (const target of targets) {
            if (!target || !target.sprite) continue;
            for (const clone of target.sprite.clones) this._resetTarget(clone);
        }
    }

    /**
     * 一只角色（或克隆体）身上运行时记的东西清掉：用谁的地图、能跳多高、贴着什么、碰到了哪一格；
     * 积木换过的地图换回去，积木挪过的层摆回去。
     * @param {RenderedTarget} target 角色或克隆体。
     * @private
     */
    _resetTarget (target) {
        if (!target) return;
        if (target.tilemapPlaced) this._clearPlaced(target);
        this._placeQueue.delete(target);
        if (target.tilemapUse) target.tilemapUse = null;
        if (target.tilemapJump) target.tilemapJump = null;
        if (target.tilemapContact) target.tilemapContact = null;
        if (target.tilemapHit) target.tilemapHit = null;
        if (target.tilemapSide) target.tilemapSide = null;
        if (typeof target.tilemapHome === 'number') {
            const home = target.tilemapHome;
            target.tilemapHome = null;
            const store = this.storeOf(target);
            if (store && home !== (target.currentTilemap || 0) && home < store.maps.length) {
                target.currentTilemap = home;
                this._defaultTargetValid = false;
                if (target.renderer && target.drawableID !== null) this.ensure(target);
                this.runtime.requestRedraw();
                if (typeof this.runtime.requestTargetsUpdate === 'function') this.runtime.requestTargetsUpdate(target);
            }
        }
        const state = target.tilemapState;
        if (state && state.orderHome) {
            state.orderHome = false;
            if (target.renderer) {
                this._applyAnchors(target);
                this.runtime.requestRedraw();
            }
        }
    }

    /**
     * @param {Sprite} sprite 要恢复原样的角色。
     */
    resetSprite (sprite) {
        const store = sprite.tilemap;
        if (!store) return;
        let changed = false;
        for (const map of store.maps) {
            for (const layer of map.layers) {
                if (layer.runtime || layer.live) changed = true;
                layer.runtime = null;
                layer.live = null;
            }
            // 迷雾是运行时的东西：停止就撤掉
            map.fog = null;
        }
        if (store.tintsRuntime.length) {
            store.tintsRuntime.length = 0;
            store.tintRevision++;
            changed = true;
        }
        if (changed) this._touchSprite(sprite);
    }

    /**
     * 「把地图恢复原样」：这只地图角色的地图回到画好的样子 —— 格子、染色、图层设置、迷雾，
     * 还有积木挪过的层的前后。显示哪一张不变。
     * @param {RenderedTarget} mapTarget 地图角色或克隆体。
     */
    resetMapOf (mapTarget) {
        if (!mapTarget || !mapTarget.sprite) return;
        this.resetSprite(mapTarget.sprite);
        // 摆在地图上的角色也回到开局的样子：收走再摆一遍
        const original = mapTarget.sprite.clones[0];
        if (original && original.isOriginal) this._placeQueue.add(original);
        for (const clone of mapTarget.sprite.clones) {
            const state = clone.tilemapState;
            if (state && state.orderHome) {
                state.orderHome = false;
                if (clone.renderer) this._applyAnchors(clone);
            }
        }
        this.runtime.requestRedraw();
    }

    /**
     * 积木要改这一层：给出运行时那一份（第一次改时从原件分出来）。
     * @param {TileLayer} layer 层。
     * @returns {TileLayer} 可以写的那一份。
     */
    writable (layer) {
        if (!layer.runtime) layer.runtime = layer.fork();
        return layer.runtime;
    }

    // ------------------------------------------------------------------ 编辑器用：改结构

    _changed (target, what, detail) {
        this.refreshSprite(target.sprite);
        this.runtime.emit('TILEMAP_CHANGED', Object.assign({sprite: target.sprite, what}, detail));
        this.runtime.emitProjectChanged();
    }

    /**
     * 用一张造型建一套图块集。
     * @param {RenderedTarget} target 角色。
     * @param {object} options {name, costumeId | costumeName, tileWidth, tileHeight, margin, spacing, smooth}。
     * @returns {Tileset} 新的图块集。
     */
    addTileset (target, options) {
        const store = this.ensureStore(target);
        // 带进来的瓦片信息可能还是按位写的（示例、导入器）：照这只角色的标签名单换成 id
        const tileset = store.adopt(new Tileset(Object.assign({}, options, {tagIds: store.tags.map(tag => tag.id)})));
        const costume = this._costumeOf(target.sprite, tileset);
        if (costume) {
            tileset.costumeId = costume.id || null;
            tileset.costumeName = costume.name;
        }
        store.tilesets.push(tileset);
        this._syncAtlases(target.sprite);
        this._changed(target, 'tileset', {tileset});
        return tileset;
    }

    /**
     * @param {RenderedTarget} target 角色。
     * @param {Tileset} tileset 图块集。
     * @param {object} patch 要改的属性。
     */
    updateTileset (target, tileset, patch) {
        for (const key of ['name', 'costumeId', 'costumeName', 'tileWidth', 'tileHeight', 'margin', 'spacing', 'smooth']) {
            if (key in patch) tileset[key] = patch[key];
        }
        if ('costumeId' in patch || 'costumeName' in patch) {
            tileset.loadedAssetId = null;
            const costume = this._costumeOf(target.sprite, tileset);
            if (costume) {
                tileset.costumeId = costume.id || null;
                tileset.costumeName = costume.name;
            }
            this._syncAtlases(target.sprite);
        } else {
            this.tilesetChanged(target.sprite, tileset);
        }
        this._changed(target, 'tileset', {tileset});
    }

    /** 一批大瓦片共用脚底与偏移，整批只重建一次图集。 */
    setTileOrigins (target, tileset, edits) {
        if (!edits.length) return;
        for (const [index, origin] of edits) {
            tileset.setTile(index, {origin: origin && origin.slice()});
        }
        this.tilesetChanged(target.sprite, tileset);
        this.runtime.emitProjectChanged();
    }

    /**
     * 改一块瓦片的信息（名字、标签、寻路代价、动画……）。
     * @param {RenderedTarget} target 角色。
     * @param {Tileset} tileset 图块集。
     * @param {number} index 瓦片号。
     * @param {object} patch 要改的那几项。
     */
    setTile (target, tileset, index, patch) {
        tileset.setTile(index, patch);
        const keys = Object.keys(patch);
        if (keys.includes('poly') && tileset.tiles[index] && tileset.tiles[index].poly) {
            // 自己画的多边形：收进格子、取凸包；不成形就退回整格
            const hull = shapes.hullOf(tileset.tiles[index].poly);
            if (hull) tileset.tiles[index].poly = hull;
            else delete tileset.tiles[index].poly;
        }
        if (tileset.atlas && keys.every(key => key === 'tags' || key === 'collide' || key === 'flags' || key === 'cost' ||
            key === 'name' || key === 'props' || key === 'shape' || key === 'poly' || key === 'cast' || key === 'castHeight')) {
            // 只动了标签、形状、代价和名字：图集不用重拼
            tileset.atlas.setFlags(index, tileset.tagsOf(index), tileset.shapeOf(index), tileset.polyOf(index));
            if (typeof tileset.atlas.setStanding === 'function') {
                tileset.atlas.setStanding(index, standingTile(tileset.tiles[index]));
            }
            tileset.shapeRevision = (tileset.shapeRevision || 0) + 1;
            this._touchSprite(target.sprite);
        } else {
            this.tilesetChanged(target.sprite, tileset);
        }
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'tile', tileset, index});
        this.runtime.emitProjectChanged();
    }

    /**
     * 这套瓦片集在这只角色的各张地图里一共占着多少格（删之前给人看一眼）。
     * @param {RenderedTarget} target 角色。
     * @param {Tileset} tileset 瓦片集。
     * @returns {number} 格数。
     */
    tilesetUsage (target, tileset) {
        const store = this.storeOf(target);
        if (!store) return 0;
        let count = 0;
        for (const map of store.maps) {
            const slot = map.tilesets.indexOf(tileset.id);
            if (slot < 0) continue;
            for (const layer of map.layers) {
                for (const chunk of layer.chunks.values()) {
                    if (chunk.n === 0) continue;
                    const ids = chunk.ids;
                    for (let i = 0; i < ids.length; i++) {
                        if (ids[i] !== 0 && ((ids[i] >>> SLOT_SHIFT) & SLOT_MASK) === slot) count++;
                    }
                }
            }
        }
        return count;
    }

    /**
     * 删一套瓦片集：用着它的格子一起清掉，属于它的图案、规则集一起删。
     *
     * 只把槽置空、格子留着的话，那些格子就悬在那儿（画不出来、不算实心），以后新加的瓦片集会占同一个
     * 槽，它们就突然变成新瓦片集里同号的瓦片 —— 所以删就删干净。
     * @param {RenderedTarget} target 角色。
     * @param {Tileset} tileset 瓦片集。
     * @returns {?object} 一份记录，交给 restoreTileset 能原样放回（编辑器做一步撤销用）；没删成是 null。
     */
    removeTileset (target, tileset) {
        const store = this.storeOf(target);
        if (!store) return null;
        const index = store.tilesets.indexOf(tileset);
        if (index < 0) return null;
        const record = {tileset, index, maps: [], patterns: [], rulesets: [], autos: []};
        const touched = [];
        for (const map of store.maps) {
            const slot = map.tilesets.indexOf(tileset.id);
            if (slot < 0) continue;
            const layers = [];
            for (const layer of map.layers) {
                const cells = [];
                layer.forEach((c, r, value) => {
                    if (((value >>> SLOT_SHIFT) & SLOT_MASK) === slot) cells.push(c, r, value);
                });
                if (cells.length === 0) continue;
                for (let i = 0; i < cells.length; i += 3) layer.set(cells[i], cells[i + 1], 0);
                // 运行时那一份是照原件分出来的：原件变了就不要了
                layer.runtime = null;
                layers.push({layer, cells});
                touched.push(layer);
            }
            map.tilesets[slot] = null;
            map.revision++;
            record.maps.push({map, slot, layers});
        }
        const mine = item => item.tilesetId === tileset.id;
        store.patterns.forEach((pattern, i) => {
            if (mine(pattern)) record.patterns.push({item: pattern, index: i});
        });
        store.patterns = store.patterns.filter(pattern => !mine(pattern));
        store.rulesets.forEach((ruleset, i) => {
            if (mine(ruleset)) record.rulesets.push({item: ruleset, index: i});
        });
        if (record.rulesets.length) {
            const gone = new Set(record.rulesets.map(entry => entry.item.id));
            store.rulesets = store.rulesets.filter(ruleset => !gone.has(ruleset.id));
            // 照着被删的规则集铺的层：变回手画的层（格子刚才已经清了）
            for (const map of store.maps) {
                for (const layer of map.layers) {
                    if (layer.auto && gone.has(layer.auto.rules)) {
                        record.autos.push({layer, auto: layer.auto});
                        layer.auto = null;
                    }
                }
            }
        }
        store.tilesets.splice(index, 1);
        if (tileset.atlas && this.runtime.renderer && this.runtime.renderer.tilemap) {
            this.runtime.renderer.tilemap.destroyAtlas(tileset.atlas);
        }
        tileset.atlas = null;
        tileset.loadedAssetId = null;
        this._syncAtlases(target.sprite);
        for (const layer of touched) this.layerChanged(target.sprite, layer);
        this._changed(target, 'tileset', {tileset: null});
        return record;
    }

    /**
     * 把 removeTileset 删掉的放回来：瓦片集、格子、图案、规则集，都回原位。
     * 原来的槽要是已经被后来加的瓦片集占了，就换一个槽，格子里的槽号跟着改。
     * @param {RenderedTarget} target 角色。
     * @param {object} record removeTileset 给的记录。
     * @returns {boolean} 放回去了没有。
     */
    restoreTileset (target, record) {
        const store = this.storeOf(target);
        if (!store || !record || !record.tileset || store.tilesets.includes(record.tileset)) return false;
        const tileset = record.tileset;
        store.tilesets.splice(Math.min(record.index, store.tilesets.length), 0, store.adopt(tileset));
        tileset.loadedAssetId = null;
        const touched = [];
        for (const entry of record.maps) {
            const map = entry.map;
            if (!store.maps.includes(map)) continue;
            let slot = entry.slot;
            if (map.tilesets[slot] === null || typeof map.tilesets[slot] === 'undefined') {
                map.tilesets[slot] = tileset.id;
            } else {
                slot = map.slotOf(tileset.id);
                if (slot < 0) continue;
            }
            map.revision++;
            for (const item of entry.layers) {
                if (!map.layers.includes(item.layer)) continue;
                const cells = item.cells;
                for (let i = 0; i < cells.length; i += 3) {
                    const value = ((cells[i + 2] & ~(SLOT_MASK << SLOT_SHIFT)) | (slot << SLOT_SHIFT)) >>> 0;
                    item.layer.set(cells[i], cells[i + 1], value);
                }
                item.layer.runtime = null;
                touched.push(item.layer);
            }
        }
        for (const entry of record.patterns) store.patterns.splice(Math.min(entry.index, store.patterns.length), 0, entry.item);
        for (const entry of record.rulesets) store.rulesets.splice(Math.min(entry.index, store.rulesets.length), 0, entry.item);
        for (const entry of record.autos) entry.layer.auto = entry.auto;
        this._syncAtlases(target.sprite);
        for (const layer of touched) this.layerChanged(target.sprite, layer);
        if (record.rulesets.length) this.rulesChanged(target.sprite);
        this._changed(target, 'tileset', {tileset});
        return true;
    }

    // ------------------------------------------------------------------ 标签

    /**
     * 标签名单改了：告诉编辑器和协作。
     * @param {RenderedTarget} target 角色。
     * @private
     */
    _tagsChanged (target) {
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'tags'});
        this.runtime.emitProjectChanged();
    }

    /**
     * 按 id 找一枚自己加的标签。也收名字，和它在名单里的下标（过渡期的调用方还在用下标）。
     * @param {TilemapStore} store 角色的地图。
     * @param {string|number} key id、名字，或者下标。
     * @returns {?{id: string, name: string}} 没有是 null。
     * @private
     */
    _tag (store, key) {
        if (!store) return null;
        if (typeof key === 'number') return store.tags[key] || null;
        return store.tagOf(key);
    }

    /**
     * 加一枚自己的标签。
     * @param {RenderedTarget} target 角色。
     * @param {string} name 名字。
     * @returns {?{id: string, name: string}} 新标签；满了、重名、名字不能用（内置两枚的键和字）是 null。
     */
    addTag (target, name) {
        const tag = this.ensureStore(target).addTag(name);
        if (tag) this._tagsChanged(target);
        return tag;
    }

    /**
     * 给一枚自己的标签改名。瓦片上存的是 id，不用动；积木下拉里存的是名字，用旧名字的积木要自己改。
     * @param {RenderedTarget} target 角色。
     * @param {string} id 标签的 id。
     * @param {string} name 新名字。
     * @returns {boolean} 改成了没有。
     */
    renameTag (target, id, name) {
        const store = this.storeOf(target);
        const tag = this._tag(store, id);
        if (!tag || !store.tagNameFree(name, tag.id)) return false;
        const text = String(name).trim();
        if (tag.name === text) return true;
        tag.name = text;
        this._tagsChanged(target);
        return true;
    }

    /**
     * 有多少块瓦片带着这枚标签。
     * @param {RenderedTarget} target 角色。
     * @param {string} id 标签的 id。
     * @returns {number} 瓦片数。
     */
    tagUsage (target, id) {
        const store = this.storeOf(target);
        const tag = this._tag(store, id);
        if (!tag) return 0;
        let count = 0;
        for (const tileset of store.tilesets) {
            for (const key of Object.keys(tileset.tiles)) {
                if (tileset.hasTag(key, tag.id)) count++;
            }
        }
        return count;
    }

    /**
     * 往一块瓦片上贴 / 撕一枚标签。
     * @param {RenderedTarget} target 角色。
     * @param {Tileset} tileset 瓦片集。
     * @param {number} index 瓦片号。
     * @param {string} id 标签的 id。
     * @param {boolean} [on] 贴上还是撕掉；不给就是反过来。
     * @returns {boolean} 现在带不带。
     */
    setTileTag (target, tileset, index, id, on) {
        const store = this.storeOf(target);
        const tag = this._tag(store, id);
        if (!tag) return false;
        const has = tileset.hasTag(index, tag.id);
        const want = typeof on === 'boolean' ? on : !has;
        if (want === has) return has;
        const info = tileset.tiles[index];
        const list = info && info.tags ? info.tags.filter(item => item !== tag.id) : [];
        if (want) list.push(tag.id);
        this.setTile(target, tileset, index, {tags: list});
        return want;
    }

    /**
     * 删一枚自己的标签：名单里拿掉，带着它的瓦片上也拿掉。
     * 瓦片上存的是标签的 id，所以别的标签一个都不用动（位是读的时候现编的）。
     * @param {RenderedTarget} target 角色。
     * @param {string} id 标签的 id。
     * @returns {?object} 一份记录，交给 restoreTag 能原样放回（编辑器做撤销用）；没有这枚标签是 null。
     */
    removeTag (target, id) {
        const store = this.storeOf(target);
        const tag = this._tag(store, id);
        if (!tag) return null;
        const record = {tag: {id: tag.id, name: tag.name}, index: store.tags.indexOf(tag), tiles: []};
        for (const tileset of store.tilesets) {
            for (const key of Object.keys(tileset.tiles)) {
                if (!tileset.hasTag(key, tag.id)) continue;
                tileset.setTile(Number(key), {tags: tileset.tiles[key].tags.filter(item => item !== tag.id)});
                record.tiles.push({tileset, index: Number(key)});
            }
        }
        store.tags.splice(record.index, 1);
        store.touchTags();
        for (const tileset of store.tilesets) {
            tileset.shapeRevision = (tileset.shapeRevision || 0) + 1;
            this.tilesetChanged(target.sprite, tileset);
        }
        this._tagsChanged(target);
        return record;
    }

    /**
     * 把 removeTag 删掉的标签放回来（回到名单里原来的位置，原来带着它的瓦片重新带上）。
     * @param {RenderedTarget} target 角色。
     * @param {object} record removeTag 给的记录。
     * @returns {boolean} 放回去了没有。
     */
    restoreTag (target, record) {
        const store = this.storeOf(target);
        if (!store || !record || !record.tag || store.tags.some(tag => tag.id === record.tag.id)) return false;
        if (!store.tagNameFree(record.tag.name)) return false;
        store.tags.splice(Math.min(record.index, store.tags.length), 0, {id: record.tag.id, name: record.tag.name});
        store.touchTags();
        for (const item of record.tiles) {
            if (!store.tilesets.includes(item.tileset)) continue;
            const info = item.tileset.tiles[item.index];
            const list = info && info.tags ? info.tags.slice() : [];
            if (!list.includes(record.tag.id)) list.push(record.tag.id);
            item.tileset.setTile(item.index, {tags: list});
        }
        for (const tileset of store.tilesets) {
            tileset.shapeRevision = (tileset.shapeRevision || 0) + 1;
            this.tilesetChanged(target.sprite, tileset);
        }
        this._tagsChanged(target);
        return true;
    }

    /**
     * 加一张地图（带一个空的瓦片层）。
     * @param {RenderedTarget} target 角色。
     * @param {object} options {name, tileWidth, tileHeight, cols, rows, layers: [名字]}。
     * @returns {Tilemap} 新地图。
     */
    addMap (target, options = {}) {
        const store = this.ensureStore(target);
        const used = store.maps.map(map => map.name);
        let name = options.name || '地图';
        if (used.includes(name)) {
            let n = 2;
            while (used.includes(`${name} ${n}`)) n++;
            name = `${name} ${n}`;
        }
        const map = new Tilemap(Object.assign({}, options, {name}));
        if (store.tilesets.length && map.tilesets.length === 0) map.tilesets = [store.tilesets[0].id];
        const names = Array.isArray(options.layers) && options.layers.length ? options.layers : ['图层 1'];
        for (const layerName of names) map.addLayer({name: layerName});
        store.maps.push(map);
        if (store.maps.length === 1) target.currentTilemap = 0;
        this._syncAtlases(target.sprite);
        this._changed(target, 'map', {map});
        return map;
    }

    removeMap (target, map) {
        const store = this.storeOf(target);
        if (!store) return;
        const index = store.maps.indexOf(map);
        if (index < 0) return;
        store.maps.splice(index, 1);
        for (const clone of target.sprite.clones) {
            if ((clone.currentTilemap || 0) >= index && clone.currentTilemap > 0) clone.currentTilemap--;
        }
        this._changed(target, 'map', {map: null});
    }

    /**
     * 改地图的属性（名字、名义大小、格子大小、原点、能不能斜着走、自己的属性表）。
     * @param {RenderedTarget} target 角色。
     * @param {Tilemap} map 地图。
     * @param {object} patch 要改的属性。
     */
    updateMap (target, map, patch) {
        if (grid.ORIENTATIONS.includes(patch.orientation)) map.orientation = patch.orientation;
        for (const key of ['name', 'tileWidth', 'tileHeight', 'cols', 'rows', 'origin']) {
            if (key in patch) map[key] = patch[key];
        }
        if ('diagonal' in patch) {
            map.diagonal = Boolean(patch.diagonal);
            // 路是照「能不能斜走」算的：算好的都作废
            this._fields.length = 0;
        }
        if (patch.props && typeof patch.props === 'object') {
            map.props = {};
            for (const key of Object.keys(patch.props)) {
                const value = patch.props[key];
                if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') map.props[key] = value;
            }
        }
        map.revision++;
        this._changed(target, 'map', {map});
    }

    /**
     * 换一张地图显示（像换造型）。每只克隆体各换各的。
     * @param {RenderedTarget} target 角色或克隆体。
     * @param {string|number} key 地图的名字、id、第几张，或者 '_next_' / '_previous_'（到头接着从另一头来）。
     * @param {boolean} [byScript=false] 是不是积木换的。积木换的：停止时换回去，并且发「当换成地图」；
     *     编辑器换的：这就是新的「画好的样子」。
     * @returns {boolean} 换成了没有（已经是那一张也算成）。
     */
    switchMap (target, key, byScript = false) {
        const store = this.storeOf(target);
        if (!store || store.maps.length === 0) return false;
        const now = Math.max(0, Math.min(store.maps.length - 1, target.currentTilemap || 0));
        let index;
        if (key === '_next_') index = (now + 1) % store.maps.length;
        else if (key === '_previous_') index = (now + store.maps.length - 1) % store.maps.length;
        else index = store.mapIndexOf(key);
        if (index < 0) return false;
        if (now === index) return true;
        if (byScript) {
            if (typeof target.tilemapHome !== 'number') target.tilemapHome = now;
        } else {
            target.tilemapHome = null;
        }
        target.currentTilemap = index;
        this._defaultTargetValid = false;
        if (target.renderer && target.drawableID !== null) {
            this.ensure(target);
            this.runtime.requestRedraw();
        }
        this.runtime.requestTargetsUpdate(target);
        if (byScript) {
            if (target.isOriginal) this._placeQueue.add(target);
            this._mapSwitched(target, store.maps[index]);
        }
        return true;
    }

    /**
     * 积木把地图换了：发「当换成地图」，同一个场景里的角色、克隆体都收得到。
     * @param {RenderedTarget} target 换了地图的那个地图角色（或克隆体）。
     * @param {Tilemap} map 换成的那一张。
     * @private
     */
    _mapSwitched (target, map) {
        const runtime = this.runtime;
        if (typeof runtime.startHats !== 'function') return;
        const scenes = runtime.scenes;
        const sceneId = scenes && typeof scenes.sceneIdOf === 'function' ? scenes.sceneIdOf(target) : null;
        runtime.startHats(MAP_SWITCHED_HAT, null, null,
            {tilemap: {map: map.name, id: map.id, sprite: target.getName()}}, sceneId || void 0);
    }

    addLayer (target, map, options) {
        const layer = map.addLayer(options);
        this._changed(target, 'layers', {map, layer});
        return layer;
    }

    removeLayer (target, map, layer) {
        const index = map.layers.indexOf(layer);
        if (index < 0) return;
        map.layers.splice(index, 1);
        // 照着它生成的层没有源了：变回手画的层，格子留着
        for (const other of map.layers) {
            if (other.auto && other.auto.source === layer.id) other.auto = null;
        }
        map.revision++;
        this._changed(target, 'layers', {map, layer: null});
    }

    /**
     * 把一个删掉的层原样放回去（撤销用）：还是同一个对象，格子都在。
     * @param {RenderedTarget} target 角色。
     * @param {Tilemap} map 地图。
     * @param {TileLayer} layer 之前从这张地图删掉的层。
     * @param {number} index 放回第几个（从下到上）。
     */
    restoreLayer (target, map, layer, index) {
        if (map.layers.includes(layer)) return;
        map.layers.splice(Math.max(0, Math.min(map.layers.length, index)), 0, layer);
        map.revision++;
        this._changed(target, 'layers', {map, layer});
    }

    /**
     * 把一张删掉的地图原样放回去（撤销用）。
     * @param {RenderedTarget} target 角色。
     * @param {Tilemap} map 之前删掉的地图。
     * @param {number} index 放回第几张。
     */
    restoreMap (target, map, index) {
        const store = this.ensureStore(target);
        if (store.maps.includes(map)) return;
        const at = Math.max(0, Math.min(store.maps.length, index));
        store.maps.splice(at, 0, map);
        for (const clone of target.sprite.clones) {
            if ((clone.currentTilemap || 0) >= at && store.maps.length > 1) clone.currentTilemap = (clone.currentTilemap || 0) + 1;
        }
        map.revision++;
        this._syncAtlases(target.sprite);
        this._changed(target, 'map', {map});
    }

    /**
     * 调色板里加一种颜色（已经有了就是那一个）。
     * @param {RenderedTarget} target 角色。
     * @param {Array<number>} rgba 颜色，各 0–1。
     * @param {boolean} [runtime] 运行时积木要的，停止后丢掉。
     * @returns {number} 染色号，白色是 0。
     */
    tintIndex (target, rgba, runtime = false) {
        const store = this.ensureStore(target);
        const before = store.tintRevision;
        const index = store.tintIndex(rgba, runtime);
        if (store.tintRevision !== before) {
            this.runtime.requestRedraw();
            if (!runtime) {
                this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'tints'});
                this.runtime.emitProjectChanged();
            }
        }
        return index;
    }

    /**
     * 改调色板里的一种颜色：用着它的格子一起变。
     * @param {RenderedTarget} target 角色。
     * @param {number} index 染色号（1 起）。
     * @param {Array<number>} rgba 新的颜色。
     */
    setTint (target, index, rgba) {
        const store = this.storeOf(target);
        if (!store || !(index >= 1 && index <= store.tints.length)) return;
        const at = i => Math.max(0, Math.min(1, typeof rgba[i] === 'number' ? rgba[i] : 1));
        store.tints[index - 1] = [at(0), at(1), at(2), at(3)];
        store.tintRevision++;
        this.runtime.requestRedraw();
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'tints'});
        this.runtime.emitProjectChanged();
    }

    /**
     * 有多少格在用调色板里的这种颜色（只数编辑器里画的那一份）。
     * @param {RenderedTarget} target 角色。
     * @param {number} index 染色号（1 起）。
     * @returns {number} 格数。
     */
    tintUsage (target, index) {
        const store = this.storeOf(target);
        let count = 0;
        if (!store) return 0;
        for (const map of store.maps) {
            for (const layer of map.layers) {
                for (const chunk of layer.chunks.values()) {
                    if (chunk.n === 0) continue;
                    const ids = chunk.ids;
                    for (let i = 0; i < ids.length; i++) if ((ids[i] >>> TAG_SHIFT) === index) count++;
                }
            }
        }
        return count;
    }

    /**
     * 从调色板里删一种颜色：用着它的格子变回不染，排在它后面的颜色各往前挪一号，格子里记的号跟着改。
     * @param {RenderedTarget} target 角色。
     * @param {number} index 染色号（1 起）。
     */
    removeTint (target, index) {
        const store = this.storeOf(target);
        if (!store || !(index >= 1 && index <= store.tints.length)) return;
        for (const map of store.maps) {
            for (const layer of map.layers) {
                let touched = false;
                for (const chunk of layer.chunks.values()) {
                    if (chunk.n === 0) continue;
                    const ids = chunk.ids;
                    let changed = false;
                    for (let i = 0; i < ids.length; i++) {
                        const tag = ids[i] >>> TAG_SHIFT;
                        if (tag < index) continue;
                        const next = tag === index ? 0 : tag - 1;
                        ids[i] = ((ids[i] & ((1 << TAG_SHIFT) - 1)) | (next << TAG_SHIFT)) >>> 0;
                        changed = true;
                    }
                    if (changed) {
                        chunk.version++;
                        touched = true;
                    }
                }
                if (touched) {
                    layer.version++;
                    layer.runtime = null;
                    this.layerChanged(target.sprite, layer);
                }
            }
        }
        store.tints.splice(index - 1, 1);
        store.tintsRuntime.length = 0;
        store.tintRevision++;
        this.runtime.requestRedraw();
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'tints'});
        this.runtime.emitProjectChanged();
    }

    /**
     * 存一枚图案。
     * @param {RenderedTarget} target 角色。
     * @param {object} options {name, width, height, tiles, tilesetId}。
     * @returns {object} 新图案。
     */
    addPattern (target, options) {
        const store = this.ensureStore(target);
        const used = store.patterns.map(p => p.name);
        let name = String(options.name || '图案');
        if (used.includes(name)) {
            let n = 2;
            while (used.includes(`${name} ${n}`)) n++;
            name = `${name} ${n}`;
        }
        const pattern = {
            id: options.id || require('../../util/uid')(), name, width: Math.round(options.width), height: Math.round(options.height),
            tiles: options.tiles.slice(), tilesetId: options.tilesetId || null
        };
        store.patterns.push(pattern);
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'patterns'});
        this.runtime.emitProjectChanged();
        return pattern;
    }

    // ------------------------------------------------------------------ 规则式地形

    /**
     * 加一套规则。
     * @param {RenderedTarget} target 角色。
     * @param {object} options {name, tilesetId, rules}。
     * @returns {object} 新的规则集。
     */
    addRuleset (target, options = {}) {
        const store = this.ensureStore(target);
        const used = store.rulesets.map(x => x.name);
        let name = String(options.name || '规则');
        if (used.includes(name)) {
            let n = 2;
            while (used.includes(`${name} ${n}`)) n++;
            name = `${name} ${n}`;
        }
        const ruleset = rulesLib.makeRuleset(Object.assign({}, options, {name}));
        store.rulesets.push(ruleset);
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'rules'});
        this.runtime.emitProjectChanged();
        return ruleset;
    }

    /**
     * 改一套规则（名字、图块集、整张规则表），用到它的生成层跟着重算。
     * @param {RenderedTarget} target 角色。
     * @param {object} ruleset 规则集。
     * @param {object} patch {name, tilesetId, rules}。
     */
    updateRuleset (target, ruleset, patch) {
        if (typeof patch.name === 'string' && patch.name.trim()) ruleset.name = patch.name.trim();
        if ('tilesetId' in patch) ruleset.tilesetId = patch.tilesetId || null;
        if (Array.isArray(patch.rules)) ruleset.rules = patch.rules.slice(0, rulesLib.MAX_RULES).map(rulesLib.makeRule);
        ruleset.revision++;
        this.rulesChanged(target.sprite);
        this.runtime.requestRedraw();
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'rules'});
        this.runtime.emitProjectChanged();
    }

    /**
     * 删一套规则。用着它的生成层变回手画的层，格子留着。
     * @param {RenderedTarget} target 角色。
     * @param {object} ruleset 规则集。
     */
    removeRuleset (target, ruleset) {
        const store = this.storeOf(target);
        const index = store ? store.rulesets.indexOf(ruleset) : -1;
        if (index < 0) return;
        store.rulesets.splice(index, 1);
        for (const map of store.maps) {
            for (const layer of map.layers) {
                if (layer.auto && layer.auto.rules === ruleset.id) layer.auto = null;
            }
        }
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'rules'});
        this.runtime.emitProjectChanged();
    }

    /**
     * 规则改过了（或者从协作那边换了一整套）：这只角色所有的生成层都对一遍。
     * @param {Sprite} sprite 角色。
     */
    rulesChanged (sprite) {
        const store = sprite.tilemap;
        if (!store) return;
        for (const map of store.maps) {
            for (const layer of map.layers) {
                if (layer.auto && this._syncAuto(store, map, layer)) this.layerChanged(sprite, layer);
            }
        }
    }

    /**
     * 把一个生成层整个重算一遍。
     * @param {RenderedTarget} target 角色。
     * @param {Tilemap} map 地图。
     * @param {TileLayer} layer 生成层。
     */
    regenerate (target, map, layer) {
        const store = this.storeOf(target);
        if (!store || !layer.auto) return;
        layer._autoState = null;
        if (layer.runtime) layer.runtime._autoState = null;
        if (this._syncAuto(store, map, layer)) this.layerChanged(target.sprite, layer);
    }

    /**
     * 一层刚改过：照着它生成的层跟着重算。
     * @param {Sprite} sprite 角色。
     * @param {TileLayer} layer 刚改过的层。
     * @private
     */
    _syncAutoFrom (sprite, layer) {
        const store = sprite.tilemap;
        if (!store || store.rulesets.length === 0) return;
        for (const map of store.maps) {
            if (!map.layers.includes(layer)) continue;
            for (const other of map.layers) {
                if (other.auto && other.auto.source === layer.id && this._syncAuto(store, map, other)) {
                    this.layerChanged(sprite, other);
                }
            }
        }
    }

    /**
     * 重算一个生成层里该变的格子。
     *
     * 源层一块一块（32×32 格）地记着版本：哪几块变了，就只重算那几块和它们周围一圈（规则最远
     * 看到几格，这一圈就多宽）。源层是运行时那一份（积木改过）时，生成的也写进运行时那一份，
     * 停止以后一起丢掉；不然写进原件，跟着作品存。
     * @param {TilemapStore} store 角色的地图。
     * @param {Tilemap} map 地图。
     * @param {TileLayer} layer 生成层。
     * @returns {boolean} 改了格子没有。
     * @private
     */
    _syncAuto (store, map, layer) {
        const auto = layer.auto;
        const source = auto ? map.getLayer(auto.source) : null;
        const ruleset = auto ? store.rulesets.find(x => x.id === auto.rules) : null;
        if (!source || !ruleset || source === layer) return false;
        const slot = ruleset.tilesetId ? map.slotOf(ruleset.tilesetId) : -1;
        if (slot < 0) return false;
        const from = source.data();
        // 源层是运行时那一份（积木改过）：生成的也写运行时的。不然是编辑器在画原件：和画笔一样，
        // 把生成层运行时那一份丢掉，写原件
        const live = from !== source;
        if (!live) layer.runtime = null;
        const into = live ? this.writable(layer) : layer;
        const radius = rulesLib.radiusOf(ruleset);
        const stamp = `${ruleset.id}:${ruleset.revision}:${slot}:${source.id}`;
        let state = into._autoState;
        const full = !state || state.stamp !== stamp || state.from !== from;
        if (full) state = into._autoState = {stamp, from, seen: new Map()};
        // 哪几块变了
        const dirty = [];
        for (const [key, chunk] of from.chunks) {
            // 同一笔里擦空再画会创建新块。即使版本号相同也必须重算周边规则。
            const seen = state.seen.get(key);
            if (!seen || seen.chunk !== chunk || seen.version !== chunk.version) {
                state.seen.set(key, {chunk, version: chunk.version});
                dirty.push(chunk);
            }
        }
        for (const key of state.seen.keys()) {
            if (!from.chunks.has(key)) {
                state.seen.delete(key);
                dirty.push({cx: Math.floor(key / 65536) - 32768, cy: (key % 65536) - 32768});
            }
        }
        let changed = false;
        if (full) {
            // 规则、源层换了：以前生成的、现在源层够不着的格子先清掉
            const stale = [];
            into.forEach((c, r) => stale.push(c, r));
            const read = (c, r) => from.get(c, r);
            for (let i = 0; i < stale.length; i += 2) {
                if (into.set(stale[i], stale[i + 1], rulesLib.cellAt(ruleset, read, slot, stale[i], stale[i + 1]))) changed = true;
            }
        }
        if (dirty.length === 0) return changed;
        const read = (c, r) => from.get(c, r);
        const done = new Set();
        for (const chunk of dirty) {
            const c0 = (chunk.cx * LAYER_CHUNK) - radius;
            const r0 = (chunk.cy * LAYER_CHUNK) - radius;
            const c1 = ((chunk.cx + 1) * LAYER_CHUNK) + radius;
            const r1 = ((chunk.cy + 1) * LAYER_CHUNK) + radius;
            for (let r = r0; r < r1; r++) {
                for (let c = c0; c < c1; c++) {
                    // 两块挨着时中间那一圈算过一次就够了
                    if (radius > 0 && (c < c0 + (2 * radius) || c >= c1 - (2 * radius) || r < r0 + (2 * radius) || r >= r1 - (2 * radius))) {
                        const id = ((c + 1048576) * 2097152) + (r + 1048576);
                        if (done.has(id)) continue;
                        done.add(id);
                    }
                    if (into.set(c, r, rulesLib.cellAt(ruleset, read, slot, c, r))) changed = true;
                }
            }
        }
        if (changed) this.runtime.requestRedraw();
        return changed;
    }

    updatePattern (target, pattern, patch) {
        if (typeof patch.name === 'string' && patch.name.trim()) pattern.name = patch.name.trim();
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'patterns'});
        this.runtime.emitProjectChanged();
    }

    removePattern (target, pattern) {
        const store = this.storeOf(target);
        const index = store ? store.patterns.indexOf(pattern) : -1;
        if (index < 0) return;
        store.patterns.splice(index, 1);
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'patterns'});
        this.runtime.emitProjectChanged();
    }

    /**
     * 层在地图里的先后（从下到上）。只改地图自己的列表；它在全舞台图层序列里的位置另算。
     * @param {RenderedTarget} target 角色。
     * @param {Tilemap} map 地图。
     * @param {number} from 原来第几个。
     * @param {number} to 挪到第几个。
     */
    /**
     * 调换同一角色内多张地图的先后顺序（#662）。
     * @param {RenderedTarget} target 角色。
     * @param {number} from 原来第几张。
     * @param {number} to 挪到第几张。
     */
    reorderMap (target, from, to) {
        const store = this.storeOf(target);
        if (!store || from === to || !(from >= 0 && from < store.maps.length)) return;
        to = Math.max(0, Math.min(store.maps.length - 1, to));
        if (from === to) return;
        const [item] = store.maps.splice(from, 1);
        store.maps.splice(to, 0, item);
        this._changed(target, 'maps', {map: item});
    }

    reorderLayer (target, map, from, to) {
        if (from === to || !(from >= 0 && from < map.layers.length)) return;
        to = Math.max(0, Math.min(map.layers.length - 1, to));
        const [layer] = map.layers.splice(from, 1);
        map.layers.splice(to, 0, layer);
        map.revision++;
        this._changed(target, 'layers', {map, layer});
    }

    /**
     * 改层的属性（名字、显示、透明度、染色、碰撞、视差、锁、排在谁前面）。
     * @param {RenderedTarget} target 角色。
     * @param {Tilemap} map 地图。
     * @param {TileLayer} layer 层。
     * @param {object} patch 要改的属性。
     */
    updateLayer (target, map, layer, patch) {
        for (const key of ['name', 'visible', 'opacity', 'tint', 'collide', 'parallax', 'locked', 'above', 'sort']) {
            if (key in patch) layer[key] = patch[key];
        }
        layer.setRelief(patch);
        // 受光是 0–100（真假也收）；挡光叫 cast（旧名 shadow 也收）
        if ('receive' in patch) layer.receive = receiveOf(patch.receive);
        if ('cast' in patch || 'shadow' in patch) layer.cast = Boolean('cast' in patch ? patch.cast : patch.shadow);
        if ('auto' in patch) {
            const auto = patch.auto;
            // 源层不能是自己，也不能绕一圈回到自己
            let ok = Boolean(auto && auto.source && auto.rules && auto.source !== layer.id);
            for (let at = ok ? map.getLayer(auto.source) : null, n = 0; ok && at; at = at.auto ? map.getLayer(at.auto.source) : null) {
                if (at === layer || ++n > 32) ok = false;
            }
            layer.auto = ok ? {source: String(auto.source), rules: String(auto.rules)} : null;
            if (layer.auto) this.regenerate(target, map, layer);
        }
        this.layerChanged(target.sprite, layer);
        this.runtime.requestRedraw();
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'layer', map, layer});
        this.runtime.emitProjectChanged();
    }

    // ------------------------------------------------------------------ 标记

    /**
     * 往地图上放一个标记。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {object} options {type, name, x, y, w, h, props, sprite}，位置是地图坐标。
     * @param {number} [index] 放在第几个（撤销删除时放回原位）；不给就是最后。
     * @returns {object} 新的标记。
     */
    addMarker (target, map, options, index) {
        const marker = makeMarker(options);
        if (typeof index === 'number' && index >= 0 && index < map.markers.length) map.markers.splice(index, 0, marker);
        else map.markers.push(marker);
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'markers', map, marker});
        this.runtime.emitProjectChanged();
        return marker;
    }

    /**
     * 改一个标记。可省的那几个键（sprite、shape、points、effect）改成空就是拿掉。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {object} marker 标记。
     * @param {object} patch 要改的那几项。
     */
    updateMarker (target, map, marker, patch) {
        const fresh = makeMarker(Object.assign({}, marker, patch));
        for (const key of ['sprite', 'shape', 'points', 'effect']) {
            if (!(key in fresh)) delete marker[key];
        }
        Object.assign(marker, fresh);
        // 换了角色：以前认下的那个不作数了，下一次对名字时按新名字重新认（见 _followSpriteNames）
        if ('sprite' in patch && 'spriteRef' in marker) marker.spriteRef = null;
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'markers', map, marker});
        this.runtime.emitProjectChanged();
    }

    removeMarker (target, map, marker) {
        const index = map.markers.indexOf(marker);
        if (index < 0) return;
        map.markers.splice(index, 1);
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'markers', map, marker: null});
        this.runtime.emitProjectChanged();
    }

    /**
     * 标记在舞台上的位置：点就是那个点，区域取正中。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {object} marker 标记。
     * @param {Array<number>} [out] 写到这里。
     * @returns {Array<number>} [x, y]。
     */
    markerOnStage (mapTarget, map, marker, out = [0, 0]) {
        return this.toStage(mapTarget, map, marker.x + (marker.w / 2), marker.y + (marker.h / 2), out);
    }

    /**
     * 在一个标记上克隆一个角色：克隆体出生在标记的位置，记着自己是从哪个标记来的
     * （积木「我的标记的 [ ]」读它）。
     * @param {RenderedTarget} source 要克隆的角色（或它的一个克隆体）。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 标记所在的地图。
     * @param {object} marker 标记。
     * @returns {?RenderedTarget} 克隆体；克隆体满了是 null。
     */
    cloneAtMarker (source, mapTarget, map, marker) {
        const clone = source.makeClone();
        if (!clone) return null;
        this.runtime.addTarget(clone);
        clone.goBehindOther(source);
        const p = this.markerOnStage(mapTarget, map, marker, this._corner);
        clone.setXY(p[0], p[1]);
        // 「当作为克隆体启动」在 makeClone 里已经排上了，还没开始跑：这里记下的标记它读得到
        clone.tilemapMarker = marker;
        clone.tilemapMarkerMap = mapTarget;
        return clone;
    }

    /**
     * 舞台上一点在不在某种区域里。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {string} type 标记的种类。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @returns {?object} 第一个包住这一点的区域；没有是 null。
     */
    regionAt (mapTarget, type, x, y) {
        const map = this.mapOf(mapTarget);
        if (!map || map.markers.length === 0) return null;
        const p = this.toMap(mapTarget, map, x, y, this._corner);
        for (let i = 0; i < map.markers.length; i++) {
            const marker = map.markers[i];
            if (marker.type !== type || !(marker.w > 0 && marker.h > 0)) continue;
            if (p[0] >= marker.x && p[0] <= marker.x + marker.w && p[1] >= marker.y && p[1] <= marker.y + marker.h) {
                return marker;
            }
        }
        return null;
    }

    // ------------------------------------------------------------------ 地形

    /**
     * 给图块集加一种地形。
     * @param {RenderedTarget} target 角色。
     * @param {Tileset} tileset 图块集。
     * @param {object} options {name, mode, at, outside}。
     * @returns {object} 新的地形。
     */
    addTerrain (target, tileset, options) {
        const used = tileset.terrains.map(terrain => terrain.name);
        let name = String((options && options.name) || '地形');
        if (used.includes(name)) {
            let n = 2;
            while (used.includes(`${name} ${n}`)) n++;
            name = `${name} ${n}`;
        }
        const terrain = terrainLib.makeTerrain(Object.assign({}, options, {name}));
        tileset.terrains.push(terrain);
        tileset.terrainRevision++;
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'terrain', tileset, terrain});
        this.runtime.emitProjectChanged();
        return terrain;
    }

    updateTerrain (target, tileset, terrain, patch) {
        for (const key of ['name', 'mode', 'at', 'outside', 'joins', 'joinWith', 'tiles']) {
            if (key in patch) terrain[key] = patch[key];
        }
        Object.assign(terrain, terrainLib.makeTerrain(terrain));
        tileset.terrainRevision++;
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'terrain', tileset, terrain});
        this.runtime.emitProjectChanged();
    }

    removeTerrain (target, tileset, terrain) {
        const index = tileset.terrains.indexOf(terrain);
        if (index < 0) return;
        tileset.terrains.splice(index, 1);
        tileset.terrainRevision++;
        this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'terrain', tileset, terrain: null});
        this.runtime.emitProjectChanged();
    }

    /**
     * 按名字找地形：先找地图在用的图块集，再找这个角色别的图块集。
     * @param {TilemapStore} store 角色的地图。
     * @param {Tilemap} map 地图。
     * @param {string} name 地形的名字或 id。
     * @returns {?{tileset: Tileset, terrain: object}} 找不到是 null。
     */
    findTerrain (store, map, name) {
        const text = String(name);
        const ordered = map.tilesets.map(id => store.getTileset(id)).filter(Boolean);
        for (const tileset of store.tilesets) {
            if (!ordered.includes(tileset)) ordered.push(tileset);
        }
        for (const tileset of ordered) {
            const terrain = tileset.terrains.find(t => t.id === text) || tileset.terrains.find(t => t.name === text);
            if (terrain) return {tileset, terrain};
        }
        return null;
    }

    /**
     * 一个格子现在放的瓦片属于哪种地形。
     * @param {TilemapStore} store 角色的地图。
     * @param {Tilemap} map 地图。
     * @param {number} cell 格子的值。
     * @returns {?{tileset: Tileset, terrain: object, mask: number}} 不属于任何地形是 null。
     */
    terrainOfCell (store, map, cell) {
        const tile = store.tileOf(map, cell);
        if (!tile) return null;
        const found = terrainLib.tableOf(tile.tileset).byIndex.get(tile.index);
        return found ? {tileset: tile.tileset, terrain: found.terrain, mask: found.mask} : null;
    }

    /**
     * 把一批格子设成（或擦掉）一种地形要改哪些格子。只算不写，拿去交给 paint（编辑器）或者
     * 写进运行时那一份（积木）。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {TileLayer} layer 层。
     * @param {Tileset} tileset 地形所在的图块集。
     * @param {object} terrain 地形。
     * @param {Array<Array<number>>} points [[列, 行], …]，格子或者角（见 terrain.js）。
     * @param {boolean} on 设上还是擦掉。
     * @param {boolean} [vertices=false] points 是不是角。
     * @returns {Array<Array<number>>} [[列, 行, 新值], …]。
     */
    terrainEdits (target, map, layer, tileset, terrain, points, on, vertices = false) {
        // 地形模板是按方格的邻居排的：交错等距、六边形用不了
        if (!grid.flat(map)) return [];
        const before = map.revision;
        const slot = map.slotOf(tileset.id);
        if (map.revision !== before) this.refreshSprite(target.sprite);
        if (slot < 0) return [];
        const data = layer.data();
        const owner = this._cellOwner(target, map);
        const edits = terrainLib.terrainEdits((c, r) => data.get(c, r), tileset, terrain, slot, points, on, map, vertices, owner);
        if (!edits.length) return edits;
        // 地形笔还没落到地图上。按本笔结果重算其他地形，一起交给调用方写入和撤销。
        const pending = new Map(edits.map(([c, r, value]) => [`${c},${r}`, value]));
        const read = (c, r) => pending.get(`${c},${r}`) ?? data.get(c, r);
        return edits.concat(this._refreshNeighbours(target, map, edits, read, owner, terrain));
    }

    /**
     * 地形认「另一张图上的也算同一种」（`terrain.joinWith`）要问：一个格子是哪套瓦片集的、属于哪种地形。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @returns {?function(number): ?{tilesetId: string, terrainId: ?string}} 没有地形写了 joinWith 时是 null（零开销）。
     * @private
     */
    _cellOwner (target, map) {
        const store = this.storeOf(target);
        if (!store) return null;
        const tilesets = map.tilesets.map(id => (id ? store.getTileset(id) : null));
        if (!tilesets.some(tileset => tileset && tileset.terrains.some(terrain => terrain.joinWith && terrain.joinWith.length))) {
            return null;
        }
        return cell => {
            const tileset = tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK];
            if (!tileset) return null;
            const found = terrainLib.tableOf(tileset).byIndex.get(cell & INDEX_MASK);
            return {tilesetId: tileset.id, terrainId: found ? found.terrain.id : null};
        };
    }

    /**
     * 这些格子刚被画笔、橡皮改过：旁边属于四边 / 整套地形的格子照着重拼（在地面旁边摆一块斜坡，
     * 地面朝斜坡的那一侧就不该再有边）。只算不写。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @param {TileLayer} layer 层。
     * @param {Array<Array<number>>} points 改过的格子 [[列, 行], …]。
     * @returns {Array<Array<number>>} [[列, 行, 新值], …]。
     */
    terrainRefresh (target, map, layer, points) {
        if (!grid.flat(map)) return [];
        const data = layer.data();
        return this._refreshNeighbours(target, map, points, (c, r) => data.get(c, r), this._cellOwner(target, map));
    }

    _refreshNeighbours (target, map, points, read, owner, painted) {
        const store = this.storeOf(target);
        let edits = [];
        for (let slot = 0; slot < map.tilesets.length; slot++) {
            const tileset = map.tilesets[slot] ? store.getTileset(map.tilesets[slot]) : null;
            if (!tileset) continue;
            for (const terrain of tileset.terrains) {
                if (terrain === painted || terrain.mode === 'corner') continue;
                edits = edits.concat(terrainLib.terrainEdits(read, tileset, terrain, slot, points, null, map, false, owner));
            }
        }
        return edits;
    }

    // ------------------------------------------------------------------ 编辑器用：画格子

    /**
     * 编辑器画一笔：改的是原件（会存进作品），顺手把这一层运行时那一份丢掉，不然画的看不见。
     * @param {RenderedTarget} target 角色。
     * @param {TileLayer} layer 层。
     * @param {Array<Array<number>>} cells [[列, 行, 值], …]。
     * @returns {Array<Array<number>>} 真正变了的格子原来的值 [[列, 行, 旧值], …]，撤销时原样喂回来。
     */
    paint (target, layer, cells) {
        layer.runtime = null;
        const undo = [];
        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];
            const old = layer.get(cell[0], cell[1]);
            if (layer.set(cell[0], cell[1], cell[2])) undo.push([cell[0], cell[1], old]);
        }
        if (undo.length) {
            this.layerChanged(target.sprite, layer);
            this.runtime.requestRedraw();
            this.runtime.emit('TILEMAP_CHANGED', {sprite: target.sprite, what: 'cells', layer});
            this.runtime.emitProjectChanged();
        }
        return undo;
    }

    // ------------------------------------------------------------------ 积木用

    /**
     * 这只角色的地图积木说的是哪张地图：自己有地图就是自己的；用积木指定过就是指定的那个；
     * 否则是场上第一个带地图的角色。大多数作品只有一张地图，什么都不用配。
     * @param {RenderedTarget} target 执行积木的角色。
     * @returns {?RenderedTarget} 地图角色；场上没有地图时是 null。
     */
    targetFor (target) {
        if (target && this.mapOf(target)) return target;
        const chosen = target && target.tilemapUse;
        if (chosen && chosen.sprite && !chosen.DollyPro?.isDeleting && chosen.sprite.clones.includes(chosen) &&
            (!target.sceneId || !chosen.sceneId || target.sceneId === '*' || chosen.sceneId === '*' || chosen.sceneId === target.sceneId) &&
            this.mapOf(chosen)) return chosen;
        // 几个场景同时在场时各找各的：不然后台场景的角色会问到别的场景的地图上去。
        // 跨场景角色（'*'）哪个场景的都认；它自己问时照老办法取最靠前的。
        const scenes = this.runtime.scenes;
        const sceneId = target && scenes && scenes.liveCount > 1 ? target.sceneId : null;
        if (sceneId && sceneId !== '*') {
            const all = this.runtime.targets;
            for (let i = 0; i < all.length; i++) {
                const other = all[i];
                if (other.isOriginal && !other.isStage && (other.sceneId === sceneId || other.sceneId === '*') &&
                    this.mapOf(other)) return other;
            }
            return null;
        }
        if (!this._defaultTargetValid) {
            this._defaultTargetValid = true;
            this._defaultTarget = null;
            for (const other of this.runtime.targets) {
                if (other.isOriginal && !other.isStage && this.mapOf(other)) {
                    this._defaultTarget = other;
                    break;
                }
            }
        }
        const fallback = this._defaultTarget;
        if (fallback && this.runtime.targets.indexOf(fallback) < 0) {
            this._defaultTargetValid = false;
            return this.targetFor(target);
        }
        return fallback;
    }

    /**
     * 舞台坐标 → 地图坐标（单位，y 向下，从第 0 列第 0 行的左上角量）。算进地图角色的位置、
     * 方向和大小。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @param {Array<number>} [out] 写到这里。
     * @returns {Array<number>} [地图 x, 地图 y]。
     */
    toMap (mapTarget, map, x, y, out = [0, 0]) {
        const rendered = mapTarget._getRenderedDirectionAndScale();
        const direction = rendered.direction;
        const sx = rendered.scale[0] / 100;
        const sy = rendered.scale[1] / 100;
        let dx = x - mapTarget.x;
        let dy = y - mapTarget.y;
        if (direction !== 90) {
            const angle = (90 - direction) * Math.PI / 180;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            const rx = (dx * cos) + (dy * sin);
            dy = (dy * cos) - (dx * sin);
            dx = rx;
        }
        const origin = map.iso ? map.originScreen() : map.originPoint();
        const offset = mapTarget.rotationCenterOffset;
        out[0] = origin[0] + offset[0] + (sx === 0 ? 0 : dx / sx);
        out[1] = origin[1] - offset[1] - (sy === 0 ? 0 : dy / sy);
        // 等距：上面算出来的是画面上的点，再换回格子平面
        if (map.iso) map.unproject(out[0], out[1], out);
        return out;
    }

    /**
     * 地图坐标 → 舞台坐标。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {number} mx 地图 x。
     * @param {number} my 地图 y。
     * @param {Array<number>} [out] 写到这里。
     * @returns {Array<number>} [舞台 x, 舞台 y]。
     */
    toStage (mapTarget, map, mx, my, out = [0, 0]) {
        const rendered = mapTarget._getRenderedDirectionAndScale();
        const direction = rendered.direction;
        const sx = rendered.scale[0] / 100;
        const sy = rendered.scale[1] / 100;
        const origin = map.iso ? map.originScreen() : map.originPoint();
        const offset = mapTarget.rotationCenterOffset;
        if (map.iso) {
            // 等距：格子平面上的点先压到画面上
            map.project(mx, my, out);
            mx = out[0];
            my = out[1];
        }
        let dx = (mx - origin[0] - offset[0]) * sx;
        let dy = -(my - origin[1] + offset[1]) * sy;
        if (direction !== 90) {
            const angle = (90 - direction) * Math.PI / 180;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            const rx = (dx * cos) - (dy * sin);
            dy = (dx * sin) + (dy * cos);
            dx = rx;
        }
        out[0] = mapTarget.x + dx;
        out[1] = mapTarget.y + dy;
        return out;
    }

    /**
     * 舞台上一点落在地图的哪一格。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @param {Array<number>} [out] 写到这里。
     * @returns {Array<number>} [列, 行]。
     */
    cellAtStage (mapTarget, map, x, y, out = [0, 0]) {
        this.toMap(mapTarget, map, x, y, out);
        return grid.cellAt(map, out[0], out[1], out);
    }

    /**
     * 一格的中心（或格内一点）在舞台上的位置。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {number} c 列。
     * @param {number} r 行。
     * @param {Array<number>} [out] 写到这里。
     * @param {number} [fx=0.5] 格内横向 0–1。
     * @param {number} [fy=0.5] 格内纵向 0–1。
     * @returns {Array<number>} [舞台 x, 舞台 y]。
     */
    cellToStage (mapTarget, map, c, r, out = [0, 0], fx = 0.5, fy = 0.5) {
        grid.centreOf(map, c, r, out, fx, fy);
        return this.toStage(mapTarget, map, out[0], out[1], out);
    }

    // 用舞台半径画圆，先逆变换四角确定候选，再在舞台上检查中心。这样等距、旋转、
    // 镜像、非等比缩放都共用一个落点规则。小圆至少覆盖命中的那格。
    paintCircle (target, map, layer, x, y, radius, value) {
        if (![x, y, radius].every(Number.isFinite) || radius < 0 || value < 0) return 0;
        if (target._getRenderedDirectionAndScale().scale.some(n => !Number.isFinite(n) || n === 0)) return 0;
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        const p = [0, 0];
        for (const dx of [-radius, radius]) {
            for (const dy of [-radius, radius]) {
                this.cellAtStage(target, map, x + dx, y + dy, p);
                left = Math.min(left, p[0] - 2);
                right = Math.max(right, p[0] + 2);
                top = Math.min(top, p[1] - 2);
                bottom = Math.max(bottom, p[1] + 2);
            }
        }
        // 在分配副本前拒绝过大的笔画和超出坐标精度的循环。
        if (![left, top, right, bottom].every(Number.isSafeInteger) ||
            (right - left + 1) * (bottom - top + 1) > MAX_CELLS) return 0;
        const [hitC, hitR] = this.cellAtStage(target, map, x, y);
        let data = layer.data();
        let changed = 0;
        for (let r = top; r <= bottom; r++) {
            for (let c = left; c <= right; c++) {
                if (data.get(c, r) === value) continue;
                if (c !== hitC || r !== hitR) {
                    this.cellToStage(target, map, c, r, p);
                    if (((p[0] - x) ** 2) + ((p[1] - y) ** 2) > radius * radius) continue;
                }
                if (data === layer) data = this.writable(layer);
                if (data.set(c, r, value)) changed++;
            }
        }
        if (changed) this.layerChanged(target.sprite, layer);
        return changed;
    }

    /**
     * 站在一格上往一个方向走一步，到的是哪一格。
     *
     * 正交和等距按格子的方向算（「上」是行数减一；斜着的方向取最近的那一格，可以是斜对角）。
     * 交错等距和六边形没有「正上方那一格」，按画面上的方向挑最接近的邻居。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {number} c 现在的列。
     * @param {number} r 现在的行。
     * @param {number} dirX 方向 x（舞台，向右为正）。
     * @param {number} dirY 方向 y（舞台，向上为正）。
     * @param {Array<number>} [out] 写到这里。
     * @returns {?Array<number>} [列, 行]；没有方向是 null。
     */
    cellToward (mapTarget, map, c, r, dirX, dirY, out = [0, 0]) {
        if (grid.flat(map)) {
            const dc = Math.round(dirX);
            const dr = -Math.round(dirY);
            if (dc === 0 && dr === 0) return null;
            out[0] = c + dc;
            out[1] = r + dr;
            return out;
        }
        const length = Math.sqrt((dirX * dirX) + (dirY * dirY));
        if (!(length > 0)) return null;
        const here = this.cellToStage(mapTarget, map, c, r, this._stepA);
        const hx = here[0];
        const hy = here[1];
        let best = -Infinity;
        const list = grid.neighboursOf(map)(c, r);
        for (let k = 0; k < list.length; k++) {
            const there = this.cellToStage(mapTarget, map, c + list[k][0], r + list[k][1], this._stepA);
            const vx = there[0] - hx;
            const vy = there[1] - hy;
            const dot = ((vx * dirX) + (vy * dirY)) / (Math.sqrt((vx * vx) + (vy * vy)) * length);
            // 一样近时取先出现的（靠右的那个）
            if (dot > best + 1e-9) {
                best = dot;
                out[0] = c + list[k][0];
                out[1] = r + list[k][1];
            }
        }
        return best > 0.2 ? out : null;
    }

    /**
     * 一个格子上所有参与碰撞的层的瓦片标签，或在一起。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} c 列。
     * @param {number} r 行。
     * @returns {number} 标签的位掩码（位 0 实心、位 1 平台、再往上是自己加的）。
     */
    tagsAtCell (mapTarget, c, r) {
        const store = this.storeOf(mapTarget);
        const map = this.mapOf(mapTarget);
        if (!map) return 0;
        let flags = 0;
        for (let i = 0; i < map.layers.length; i++) {
            const layer = map.layers[i];
            if (!layer.collide) continue;
            const cell = layer.data().get(c, r);
            if (cell === 0) continue;
            const tileset = store.getTileset(map.tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK]);
            if (tileset) flags |= tileset.tagsOf(cell & INDEX_MASK);
        }
        return flags >>> 0;
    }

    /**
     * 地图角色画在舞台上的缩放，横竖取小的那个（大小乘拉伸）。按它定步长：被压扁的那一边也不会一步跨过一格。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @returns {number} 缩放倍数，不会是 0。
     * @private
     */
    _minScale (mapTarget) {
        const scale = mapTarget._getRenderedDirectionAndScale().scale;
        return Math.min(Math.abs(scale[0]), Math.abs(scale[1])) / 100 || 1;
    }

    /**
     * 一只角色的碰撞盒换到地图坐标里（格子平面：单位，y 向下）。和「沿地图移动」用的是同一个盒子：
     * 装配里画的碰撞体的外框，没画就是造型看得见部分的外框；等距地图上是脚下的一块方地。
     * @param {RenderedTarget} target 角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图（方格或等距）。
     * @param {{l: number, t: number, r: number, b: number, ux: number, uy: number}} out 写到这里；
     *     `ux` `uy` 是舞台上的 1 个单位横着、竖着在地图上各多长（地图被拉伸过时两个不一样）。
     * @returns {number} 舞台上的 1 个单位横着在地图上是多长（同 `out.ux`）。
     * @private
     */
    _mapBox (target, mapTarget, map, out) {
        const stage = this.boxOf(target, this._stageBox);
        const p = this._corner;
        const rendered = mapTarget._getRenderedDirectionAndScale().scale;
        const scale = Math.abs(rendered[0]) / 100 || 1;
        out.ux = 1 / scale;
        out.uy = 1 / (Math.abs(rendered[1]) / 100 || 1);
        if (map.iso) {
            // 等距：脚下的方地按画面上的宽算，竖着的单位也按横着的（格子平面上分不出哪边是「竖」）
            out.uy = out.ux;
            this.toMap(mapTarget, map, target.x, target.y, p);
            const ox = p[0];
            const oy = p[1];
            const cells = Math.max(0.05, (stage[2] - stage[0]) / scale / map.tileWidth);
            out.l = ox - (cells * map.tileWidth / 2);
            out.r = ox + (cells * map.tileWidth / 2);
            out.t = oy - (cells * map.tileHeight / 2);
            out.b = oy + (cells * map.tileHeight / 2);
            return 1 / scale;
        }
        this.toMap(mapTarget, map, stage[0], stage[3], p);
        let l = p[0];
        let top = p[1];
        this.toMap(mapTarget, map, stage[2], stage[1], p);
        let r = p[0];
        let b = p[1];
        if (l > r) {
            const swap = l;
            l = r;
            r = swap;
        }
        if (top > b) {
            const swap = top;
            top = b;
            b = swap;
        }
        out.l = l;
        out.t = top;
        out.r = r;
        out.b = b;
        return 1 / scale;
    }

    /**
     * 一个矩形（地图坐标）压到的格子里，找带某个标签的；有好几格时取离矩形正中最近的那一格，记到 lastHit 上。
     * 实心、平台的瓦片有自己的碰撞形状时（半格这些方块形的）按形状算，别的按整格。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {World} world worldOf(mapTarget)。
     * @param {number} l 左。
     * @param {number} top 上。
     * @param {number} r 右。
     * @param {number} b 下。
     * @param {number} mask 标签的位掩码。
     * @returns {boolean} 找到了没有。
     * @private
     */
    _tagInRect (mapTarget, world, l, top, r, b, mask) {
        const tw = world.tw;
        const th = world.th;
        const c0 = Math.floor(l / tw);
        const c1 = Math.floor((r - 1e-6) / tw);
        const r0 = Math.floor(top / th);
        const r1 = Math.floor((b - 1e-6) / th);
        if (!isFinite(c0 + c1 + r0 + r1) || (c1 - c0 + 1) * (r1 - r0 + 1) > 250000) return false;
        const mx = (l + r) / 2;
        const my = (top + b) / 2;
        let best = Infinity;
        for (let row = r0; row <= r1; row++) {
            for (let col = c0; col <= c1; col++) {
                const kind = world.probe(col, row);
                if ((world.flags & mask) === 0) continue;
                if (kind !== 0 && world.shape.kind === shapes.BOX) {
                    // 半格这类：矩形要真的压到那半块上
                    const s = world.shape;
                    if ((col + s.a) * tw >= r || (col + s.c) * tw <= l || (row + s.b) * th >= b || (row + s.d) * th <= top) continue;
                }
                const dx = ((col + 0.5) * tw) - mx;
                const dy = ((row + 0.5) * th) - my;
                const gap = (dx * dx) + (dy * dy);
                if (gap < best) {
                    best = gap;
                    this.lastHit.c = col;
                    this.lastHit.r = row;
                }
            }
        }
        return best !== Infinity;
    }

    /**
     * 一只角色有没有碰到带某个标签的瓦片。
     *
     * 一条规矩：**把它的碰撞盒四周各放大 1 个单位，压到的格子里有带这个标签的，就算碰到。**
     * 盒子就是「沿地图移动」用的那一个。不看像素、不看上一次怎么走的：站着不动问一百次是同一个
     * 答案，被墙挡在外面（贴着）也算碰到，几百个克隆体每帧各问一次也不贵。
     * 交错、六边形的地图没有横平竖直的格子：看盒子的四个角和正中落在哪几格。
     * @param {RenderedTarget} target 问的那只角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} mask 标签的位掩码。
     * @returns {boolean} 碰到了没有；碰到的那一格在 lastHit 上。
     */
    touchingTag (target, mapTarget, mask) {
        const world = this.worldOf(mapTarget);
        if (!world || mapTarget === target) return false;
        const map = world.map;
        if (!grid.flat(map)) {
            const stage = this.boxOf(target, this._stageBox);
            const cell = this._cellB;
            for (let i = 0; i < 5; i++) {
                const x = i === 4 ? (stage[0] + stage[2]) / 2 : (i & 1 ? stage[2] + 1 : stage[0] - 1);
                const y = i === 4 ? (stage[1] + stage[3]) / 2 : (i & 2 ? stage[3] + 1 : stage[1] - 1);
                this.cellAtStage(mapTarget, map, x, y, cell);
                if ((this.tagsAtCell(mapTarget, cell[0], cell[1]) & mask) !== 0) {
                    this.lastHit.c = cell[0];
                    this.lastHit.r = cell[1];
                    return true;
                }
            }
            return false;
        }
        const box = this._box;
        this._mapBox(target, mapTarget, map, box);
        const gx = box.ux;
        const gy = box.uy;
        return this._tagInRect(mapTarget, world, box.l - gx, box.t - gy, box.r + gx, box.b + gy, mask);
    }

    /**
     * 一只角色的某一侧此刻贴着什么：**把它的碰撞盒朝那一侧试着推 1 个单位**（不真的挪），挡住它的、
     * 路上压到的格子带哪些标签。问的时候现算，所以用运动积木、物理、「沿地图移动」哪种办法走过来的都对。
     *
     * 挡不挡用的是「沿地图移动」同一套规矩（斜坡、半格、单向平台只挡从上面来的）：站在平台上，
     * 脚下贴着的算实心。不挡路的瓦片（水、梯子）只要在那 1 个单位里压到了也算贴着。
     * @param {RenderedTarget} target 角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {string} side 'down' / 'up' / 'left' / 'right'。
     * @param {number} mask 标签的位掩码。
     * @returns {boolean} 贴着带这个标签的瓦片没有；贴着的那一格在 lastHit 上。
     */
    againstTag (target, mapTarget, side, mask) {
        const world = this.worldOf(mapTarget);
        if (!world || mapTarget === target) return false;
        const map = world.map;
        const dx = side === 'right' ? 1 : (side === 'left' ? -1 : 0);
        // 地图坐标 y 向下
        const dy = side === 'down' ? 1 : (side === 'up' ? -1 : 0);
        if (dx === 0 && dy === 0) return false;
        if (!grid.flat(map)) {
            // 没有横平竖直的格子：朝那一侧走小半格，看落在哪一格
            const scale = this._minScale(mapTarget);
            const reach = Math.max(1, Math.min(map.tileWidth, map.tileHeight) * scale / 4);
            const cell = this._cellB;
            this.cellAtStage(mapTarget, map, target.x + (dx * reach), target.y - (dy * reach), cell);
            const here = this.cellAtStage(mapTarget, map, target.x, target.y, this._corner);
            if (cell[0] === here[0] && cell[1] === here[1]) return false;
            if ((this.tagsAtCell(mapTarget, cell[0], cell[1]) & mask) === 0) return false;
            this.lastHit.c = cell[0];
            this.lastHit.r = cell[1];
            return true;
        }
        const box = this._box;
        this._mapBox(target, mapTarget, map, box);
        // 横着、竖着各 1 个舞台单位（地图被拉伸过时在地图上不一样长）
        const ux = box.ux;
        const uy = box.uy;
        const l = box.l;
        const top = box.t;
        const r = box.r;
        const b = box.b;
        /*
         * 先照原样推 1 个单位：用「沿地图移动」走过来的角色正好贴在瓦片边上，这一下和它下一次移动
         * 会不会被挡是同一个答案（站在台子边上只搭着一点也算站着）。
         * 没挡住再放宽一次：用物理、运动积木走过来的角色会陷进瓦片里一点，所以往回收一点（最多
         * 2 个单位，盒子很小时是它的四分之一）再推，另一个方向两头各收半个单位 —— 脚陷在地里一点的
         * 时候，地面不能被算成左右两边的墙。放宽的这一次只认实心：单向平台要脚底在它上面才算站住。
         */
        const inX = Math.min(2 * ux, (r - l) / 4);
        const inY = Math.min(2 * uy, (b - top) / 4);
        const skinX = Math.min(ux / 2, (r - l) / 8);
        const skinY = Math.min(uy / 2, (b - top) / 8);
        const ground = this._probeGround || (this._probeGround = {left: 0, right: 0, up: 0, down: 0, slope: false, slopeTop: 0, slopeDir: 0});
        const probe = this._probeSide || (this._probeSide = {left: 0, right: 0, up: 0, down: 0, slope: false, slopeTop: 0, slopeDir: 0});
        const place = (bl, bt, br, bb) => {
            box.l = bl;
            box.t = bt;
            box.r = br;
            box.b = bb;
        };
        // 脚下总要先看：往上坡走的时候，坡顶以下的东西不算挡在前面
        place(l, top, r, b);
        moveBox(world, box, 0, uy, null, ground);
        if (ground.down === 0) {
            place(l + skinX, top - inY, r - skinX, b - inY);
            moveBox(world, box, 0, inY + uy, null, ground);
            let solid = false;
            for (let i = 2; i < ground.cells.down.length; i += 3) solid = solid || (ground.cells.down[i] & 1) !== 0;
            if (!solid) {
                ground.down = 0;
                ground.slope = false;
                ground.cells.down.length = 0;
            }
        }
        let result = ground;
        if (dx !== 0) {
            place(l - (dx * inX), top + skinY, r - (dx * inX), b - skinY);
            moveBox(world, box, dx * (inX + ux), 0, ground.slope ? ground : null, probe);
            result = probe;
        } else if (dy < 0) {
            place(l, top, r, b);
            moveBox(world, box, 0, -uy, null, probe);
            if (probe.up === 0) {
                place(l + skinX, top + inY, r - skinX, b + inY);
                moveBox(world, box, 0, -(inY + uy), null, probe);
            }
            result = probe;
        }
        if ((result[side] & mask) !== 0) {
            const list = result.cells[side];
            let at = 0;
            for (let i = 0; i < list.length; i += 3) {
                if ((list[i + 2] & mask) !== 0) {
                    at = i;
                    break;
                }
            }
            if (list.length) {
                this.lastHit.c = list[at];
                this.lastHit.r = list[at + 1];
            }
            return true;
        }
        // 不挡路的（水、梯子）：那一侧里外这一条压到了就算
        const soft = mask & ~3;
        if (soft === 0) return false;
        if (dx !== 0) {
            return this._tagInRect(mapTarget, world, dx > 0 ? r - inX : l - ux, top + skinY, dx > 0 ? r + ux : l + inX, b - skinY, soft);
        }
        return this._tagInRect(mapTarget, world, l + skinX, dy > 0 ? b - inY : top - uy, r - skinX, dy > 0 ? b + uy : top + inY, soft);
    }

    /**
     * 找路走向：沿着去 (x, y) 最短的路走 steps 这么远，路上照「沿地图移动」的规矩碰撞。
     *
     * 不在目标那一格时朝路上下一格的**正中间**走，不是只朝一个方向走 —— 这样会自己对准过道，
     * 身子偏在格子一边时不会顶在墙角上。走到了下一格中间还有余量就接着往再下一格走。
     * @param {RenderedTarget} target 要走的角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 目标，舞台 x。
     * @param {number} y 目标，舞台 y。
     * @param {number} steps 这一次走多远，舞台单位。
     * @returns {boolean} 动了没有（走不到、已经到了都是 false）。
     */
    walkToward (target, mapTarget, x, y, steps) {
        const map = this.mapOf(mapTarget);
        if (!map || mapTarget === target || !(steps > 0)) return false;
        let left = Math.min(steps, 4096);
        let moved = false;
        /*
         * 路是按格子找的（当角色是一个点）。站在格子正中间时碰撞盒还伸到格子外面的角色（比过道宽，
         * 或者人比一格高、造型中心在脚下），照盒子碰撞会顶在过道口上一步也走不了 —— 这种就只按位置
         * 沿着路走，不拿盒子去碰（路本身不进实心的格子、不擦墙角）。想让大个子也被墙挡住，
         * 去装配里给它画一个脚下的小碰撞体。
         */
        let byPosition = false;
        if (grid.flat(map)) {
            const box = this.boxOf(target, this._stageBox);
            const scale = mapTarget._getRenderedDirectionAndScale().scale;
            const halfW = map.tileWidth * (Math.abs(scale[0]) / 100 || 1) / 2;
            const halfH = map.tileHeight * (Math.abs(scale[1]) / 100 || 1) / 2;
            byPosition = map.iso ? (box[2] - box[0]) > halfW * 2 :
                (target.x - box[0] > halfW || box[2] - target.x > halfW || target.y - box[1] > halfH || box[3] - target.y > halfH);
        }
        for (let i = 0; i < 8 && left > 1e-6; i++) {
            const here = this.cellAtStage(mapTarget, map, target.x, target.y, this._corner);
            const c = here[0];
            const r = here[1];
            const there = this.cellAtStage(mapTarget, map, x, y, this._corner);
            let ax = x;
            let ay = y;
            if (there[0] !== c || there[1] !== r) {
                const field = this.fieldTo(mapTarget, x, y, c, r, map.diagonal);
                const step = field ? stepFrom(field, c, r) : null;
                // 没有路；或者目标在实心里、我已经站在离它最近的那一格上了
                if (!step) return moved;
                const next = this.cellToStage(mapTarget, map, c + step[0], r + step[1], this._stepA);
                ax = next[0];
                ay = next[1];
            }
            const dx = ax - target.x;
            const dy = ay - target.y;
            const distance = Math.sqrt((dx * dx) + (dy * dy));
            if (distance < 1e-6) break;
            const go = Math.min(left, distance);
            const fromX = target.x;
            const fromY = target.y;
            if (byPosition) target.setXY(fromX + (dx / distance * go), fromY + (dy / distance * go));
            else this.moveAlong(target, mapTarget, dx / distance * go, dy / distance * go);
            const done = Math.sqrt(((target.x - fromX) ** 2) + ((target.y - fromY) ** 2));
            if (done > 1e-6) moved = true;
            left -= go;
            // 被挡住了：这一次就到这儿
            if (done < go * 0.5) break;
        }
        return moved;
    }

    /**
     * 地图存档：这张地图此刻每个手画的层的格子（运行中改过的取改过的那一份），编成一串字。
     * 规则层不存（读回来以后照源层重算）。存进变量、云变量或者本地存储，下次用 restore 读回来。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @returns {string} 存档；没有地图是空串。
     */
    snapshot (mapTarget) {
        const map = this.mapOf(mapTarget);
        const store = this.storeOf(mapTarget);
        if (!map || !store) return '';
        const layers = {};
        for (const layer of map.layers) {
            if (layer.auto) continue;
            layers[layer.id] = encodeLayer(layer.data());
        }
        // 格子里的染色号指的是此刻的染色板（编辑器的 + 运行中加的），一起带上
        return JSON.stringify({
            v: SNAPSHOT_VERSION, map: map.id, layers, tints: store.tints.concat(store.tintsRuntime).map(hexOf)
        });
    }

    /**
     * 读地图存档：把存档里的格子写进运行时那一份（所以停止后还是还原）。
     * 不是这张地图的存档、读不懂的字，什么都不做。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {string} text snapshot 给的那串字。
     * @returns {boolean} 读进去了没有。
     */
    restore (mapTarget, text) {
        const map = this.mapOf(mapTarget);
        const store = this.storeOf(mapTarget);
        if (!map || !store || typeof text !== 'string' || text.length < 2) return false;
        let data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            return false;
        }
        if (!data || data.map !== map.id || !data.layers || typeof data.layers !== 'object') return false;
        // 存档里的染色号 → 现在的染色号（染色板可能已经不是存的时候那一张了）
        const remap = [0];
        let sameTints = true;
        const saved = Array.isArray(data.tints) ? data.tints : [];
        for (let i = 0; i < saved.length && i < TAG_MASK; i++) {
            const rgba = rgbaOf(saved[i]);
            const index = rgba ? store.tintIndex(rgba, true) : 0;
            remap.push(index);
            if (index !== i + 1) sameTints = false;
        }
        let any = false;
        for (const layer of map.layers) {
            if (layer.auto || typeof data.layers[layer.id] !== 'string') continue;
            const fresh = new TileLayer(layer.id, layer.name);
            decodeLayer(fresh, data.layers[layer.id]);
            const into = this.writable(layer);
            into.clear();
            fresh.forEach((c, r, value) => {
                if (!sameTints) {
                    const tint = (value >>> TAG_SHIFT) & TAG_MASK;
                    const next = tint < remap.length ? remap[tint] : 0;
                    value = ((value & ~(TAG_MASK << TAG_SHIFT)) | (next << TAG_SHIFT)) >>> 0;
                }
                into.set(c, r, value);
            });
            this.layerChanged(mapTarget.sprite, layer);
            any = true;
        }
        if (any) {
            this._touchSprite(mapTarget.sprite);
            this.runtime.requestRedraw();
        }
        return any;
    }

    /**
     * 地图名义范围（列数 × 行数）在舞台上的外接方框。算进地图角色的位置、大小、方向和格子的摆法。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Array<number>} [out] 写到这里。
     * @returns {?Array<number>} [左边 x, 右边 x, 顶边 y, 底边 y]；没有地图是 null。
     */
    mapEdges (mapTarget, out = [0, 0, 0, 0]) {
        const map = this.mapOf(mapTarget);
        if (!map) return null;
        let w;
        let h;
        if (grid.flat(map)) {
            // 方格、等距：四个角在格子平面上，toStage 会把等距的压成菱形
            w = map.cols * map.tileWidth;
            h = map.rows * map.tileHeight;
        } else {
            const size = grid.sizeOf(map);
            w = size[0];
            h = size[1];
        }
        let left = Infinity;
        let right = -Infinity;
        let top = -Infinity;
        let bottom = Infinity;
        const p = this._corner;
        for (let i = 0; i < 4; i++) {
            this.toStage(mapTarget, map, i & 1 ? w : 0, i & 2 ? h : 0, p);
            if (p[0] < left) left = p[0];
            if (p[0] > right) right = p[0];
            if (p[1] > top) top = p[1];
            if (p[1] < bottom) bottom = p[1];
        }
        out[0] = left;
        out[1] = right;
        out[2] = top;
        out[3] = bottom;
        return out;
    }

    /**
     * 单向平台的顶边（给物理建单向平台用）：每一行里连着的平台格并成一段。
     * 只有方格、等距的地图有；实心的格子不在里面（它们走 solidPolygons）。
     * 什么时候要重拿：solidKey 变了的时候（层的内容、瓦片的标签和形状都在那个键里）。
     * @param {RenderedTarget} target 地图角色。
     * @param {Tilemap} map 地图。
     * @returns {Array<Array<number>>} 每段 [x0, y0, x1, y1]，舞台坐标。
     */
    platformRuns (target, map) {
        const list = [];
        const world = this.worldOf(target);
        if (!world || world.map !== map || !grid.flat(map)) return list;
        let c0 = 0;
        let r0 = 0;
        let c1 = map.cols;
        let r1 = map.rows;
        for (const layer of map.layers) {
            if (!layer.collide) continue;
            const used = layer.data().bounds();
            if (used) {
                c0 = Math.min(c0, used.c0);
                r0 = Math.min(r0, used.r0);
                c1 = Math.max(c1, used.c1);
                r1 = Math.max(r1, used.r1);
            }
        }
        if ((c1 - c0) * (r1 - r0) > 4000000) return list;
        const tw = map.tileWidth;
        const th = map.tileHeight;
        const a = [0, 0];
        const b = [0, 0];
        const flush = (from, to, r, lift) => {
            this.toStage(target, map, from * tw, (r + lift) * th, a);
            this.toStage(target, map, to * tw, (r + lift) * th, b);
            list.push([a[0], a[1], b[0], b[1]]);
        };
        for (let r = r0; r < r1; r++) {
            let start = null;
            let lift = 0;
            for (let c = c0; c <= c1; c++) {
                let here = -1;
                if (c < c1 && world.probe(c, r) === 2) here = world.shape.kind === shapes.BOX ? world.shape.b : 0;
                if (start !== null && here !== lift) {
                    flush(start, c, r, lift);
                    start = null;
                }
                if (here >= 0 && start === null) {
                    start = c;
                    lift = here;
                }
            }
        }
        return list;
    }

    /**
     * 舞台上一点落在地图的哪个格子上的标签。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @returns {number} 标签的位掩码。
     */
    tagsAt (mapTarget, x, y) {
        const map = this.mapOf(mapTarget);
        if (!map) return 0;
        const p = this.cellAtStage(mapTarget, map, x, y, this._corner);
        return this.tagsAtCell(mapTarget, p[0], p[1]);
    }

    // ------------------------------------------------------------------ 形状、移动、射线

    /**
     * @param {RenderedTarget} mapTarget 地图角色。
     * @returns {?World} 这张地图给碰撞求解器看的样子；没有地图是 null。
     */
    worldOf (mapTarget) {
        const map = this.mapOf(mapTarget);
        if (!map) return null;
        if (!this._world) this._world = new World();
        return this._world.bind(map, this.storeOf(mapTarget));
    }

    /**
     * 一只角色拿什么盒子去和地图碰，舞台坐标 [左, 下, 右, 上]。
     *
     * 在装配编辑器的「碰撞」页里画过碰撞体就用碰撞体的外框；没画就用造型看得见的那部分的外框。
     * 后一种会随造型变，走路动画的每一帧宽窄不一样时去装配里画一个。（原来还有一块积木能设，
     * 那是设置不是动作，删了。）
     * @param {RenderedTarget} target 角色。
     * @param {Array<number>} [out] 写到这里。
     * @returns {Array<number>} [左, 下, 右, 上]。
     */
    boxOf (target, out = [0, 0, 0, 0]) {
        if (hasColliders(target)) {
            const index = this.runtime.getCollisionIndex();
            const entry = index.entryOf(target);
            index.flush();
            if (entry.fast && entry.n > 0) {
                out[0] = entry.left;
                out[1] = entry.bottom;
                out[2] = entry.right;
                out[3] = entry.top;
                return out;
            }
        }
        const renderer = target.renderer;
        if (renderer && target.drawableID !== null) {
            const b = renderer.getBounds(target.drawableID);
            if (b && isFinite(b.left + b.right + b.top + b.bottom) && b.right > b.left && b.top > b.bottom) {
                /*
                 * 包围盒是渲染器用单精度矩阵算的，同一个姿势每帧能差出千分之一。先换成相对角色位置的
                 * 偏移、对齐到 1/64，再加回去：站着不动的角色每帧拿到的是同一个盒子。
                 */
                out[0] = target.x + (Math.round((b.left - target.x) * 64) / 64);
                out[1] = target.y + (Math.round((b.bottom - target.y) * 64) / 64);
                out[2] = target.x + (Math.round((b.right - target.x) * 64) / 64);
                out[3] = target.y + (Math.round((b.top - target.y) * 64) / 64);
                return out;
            }
        }
        out[0] = target.x - 0.5;
        out[1] = target.y - 0.5;
        out[2] = target.x + 0.5;
        out[3] = target.y + 0.5;
        return out;
    }

    /**
     * 沿地图移动：想走 (dx, dy)，被实心的瓦片挡住就停在它跟前；认斜坡和单向平台（collide.js）。
     * @param {RenderedTarget} target 要动的角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} dx 舞台 x 上想走多少。
     * @param {number} dy 舞台 y 上想走多少（向上为正）。
     * @returns {?object} 接触结果 {left, right, up, down, slope}，也记在 target.tilemapContact 上；
     *     没有地图是 null。
     */
    moveAlong (target, mapTarget, dx, dy) {
        const world = mapTarget ? this.worldOf(mapTarget) : null;
        if (!world || mapTarget === target) {
            target.setXY(target.x + dx, target.y + dy);
            return null;
        }
        const map = world.map;
        if (!grid.flat(map)) return this._moveByCell(target, mapTarget, map, dx, dy);
        const stage = this.boxOf(target, this._stageBox);
        const p = this._corner;
        this.toMap(mapTarget, map, stage[0], stage[3], p);
        let l = p[0];
        let t = p[1];
        this.toMap(mapTarget, map, stage[2], stage[1], p);
        let r = p[0];
        let b = p[1];
        if (l > r) {
            const swap = l;
            l = r;
            r = swap;
        }
        if (t > b) {
            const swap = t;
            t = b;
            b = swap;
        }
        this.toMap(mapTarget, map, target.x, target.y, p);
        const ox = p[0];
        const oy = p[1];
        if (map.iso) {
            /*
             * 等距：舞台上横平竖直的盒子在格子平面上是斜的。换成角色脚下的一块方地 ——
             * 盒子有多宽，这块地在画面上就有多宽（占几分之几格）。
             */
            const scale = Math.abs(mapTarget._getRenderedDirectionAndScale().scale[0]) / 100 || 1;
            const cells = Math.max(0.05, (stage[2] - stage[0]) / scale / map.tileWidth);
            l = ox - (cells * map.tileWidth / 2);
            r = ox + (cells * map.tileWidth / 2);
            t = oy - (cells * map.tileHeight / 2);
            b = oy + (cells * map.tileHeight / 2);
        }
        this.toMap(mapTarget, map, target.x + dx, target.y + dy, p);
        const box = this._box;
        box.l = l;
        box.t = t;
        box.r = r;
        box.b = b;
        let contact = target.tilemapContact;
        if (!contact) {
            contact = target.tilemapContact = {left: 0, right: 0, up: 0, down: 0, slope: false, slopeTop: 0, slopeDir: 0};
        }
        // 上一次的结果既是输入也是输出：moveBox 先把要用的读走才往里写
        moveBox(world, box, p[0] - ox, p[1] - oy, contact, contact);
        this.toStage(mapTarget, map, ox + (box.l - l), oy + (box.b - b), p);
        target.setXY(p[0], p[1]);
        return contact;
    }

    /**
     * 交错等距、六边形地图上的「沿地图移动」：这两种格子没有横平竖直的边，不按盒子扫，只看角色
     * 的位置落在哪一格。一小步一小步走，前面那一格是实心就只走能走的那个方向，贴着边滑过去。
     * @param {RenderedTarget} target 要动的角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {Tilemap} map 地图。
     * @param {number} dx 舞台 x 上想走多少。
     * @param {number} dy 舞台 y 上想走多少。
     * @returns {object} 接触结果。
     */
    _moveByCell (target, mapTarget, map, dx, dy) {
        let contact = target.tilemapContact;
        if (!contact) {
            contact = target.tilemapContact = {left: 0, right: 0, up: 0, down: 0, slope: false, slopeTop: 0, slopeDir: 0};
        }
        contact.left = contact.right = contact.up = contact.down = 0;
        contact.slope = false;
        const cells = contact.cells || (contact.cells = {left: [], right: [], up: [], down: []});
        cells.left.length = cells.right.length = cells.up.length = cells.down.length = 0;
        const cell = this._cellB;
        let tags = 0;
        const solid = (x, y) => {
            this.cellAtStage(mapTarget, map, x, y, cell);
            tags = this.tagsAtCell(mapTarget, cell[0], cell[1]);
            return (tags & 1) !== 0;
        };
        const note = name => {
            contact[name] = tags | 1;
            cells[name].length = 0;
            cells[name].push(cell[0], cell[1], tags | 1);
        };
        const scale = this._minScale(mapTarget);
        const stride = Math.max(0.5, Math.min(map.tileWidth, map.tileHeight) * scale / 4);
        const steps = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt((dx * dx) + (dy * dy)) / stride)));
        let x = target.x;
        let y = target.y;
        const sx = dx / steps;
        const sy = dy / steps;
        for (let i = 0; i < steps; i++) {
            if (!solid(x + sx, y + sy)) {
                x += sx;
                y += sy;
                continue;
            }
            const freeX = sx !== 0 && !solid(x + sx, y);
            if (!freeX && sx !== 0) note(sx > 0 ? 'right' : 'left');
            const freeY = sy !== 0 && !solid(x, y + sy);
            if (!freeY && sy !== 0) note(sy > 0 ? 'up' : 'down');
            if (freeX) x += sx;
            else if (freeY) y += sy;
            else break;
        }
        target.setXY(x, y);
        return contact;
    }

    /**
     * 交错等距、六边形地图上的射线：沿着线一小段一小段取点，看落在哪一格。
     * @returns {number} 距离，舞台单位；没有是 Infinity。
     */
    _raySampled (mapTarget, map, x, y, dirX, dirY, mask, limit) {
        const length = Math.sqrt((dirX * dirX) + (dirY * dirY));
        const scale = this._minScale(mapTarget);
        const stride = Math.max(0.5, Math.min(map.tileWidth, map.tileHeight) * scale / 6);
        const ux = dirX / length;
        const uy = dirY / length;
        const cell = this._cellB;
        const count = Math.min(8192, Math.ceil(limit / stride));
        for (let i = 0; i <= count; i++) {
            const d = Math.min(limit, i * stride);
            this.cellAtStage(mapTarget, map, x + (ux * d), y + (uy * d), cell);
            if ((this.tagsAtCell(mapTarget, cell[0], cell[1]) & mask) !== 0) {
                this.lastHit.c = cell[0];
                this.lastHit.r = cell[1];
                return d;
            }
        }
        return Infinity;
    }

    /**
     * 从角色的盒子边上往一个方向看，到第一块带指定标志的瓦片有多远。
     * @param {RenderedTarget} target 角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} dirX 方向（舞台，x 向右）。
     * @param {number} dirY 方向（舞台，y 向上）。
     * @param {number} mask 标志的位掩码。
     * @param {number} [limit=2000] 最远看多远，舞台单位。
     * @returns {number} 距离，舞台单位；没有是 Infinity。
     */
    rayDistance (target, mapTarget, dirX, dirY, mask, limit = 2000) {
        const world = this.worldOf(mapTarget);
        if (!world || (dirX === 0 && dirY === 0)) return Infinity;
        const stage = this.boxOf(target, this._stageBox);
        // 正着朝上下左右：从盒子那条边的中点出发；斜着的从盒子中心出发
        // 不是正交的地图上盒子的边和格子不平行：一律从角色的位置出发
        if (world.map.orientation !== 'ortho') return this.rayFrom(mapTarget, world, target.x, target.y, dirX, dirY, mask, limit);
        const axis = dirX === 0 || dirY === 0;
        const x = axis && dirX !== 0 ? (dirX > 0 ? stage[2] : stage[0]) : (stage[0] + stage[2]) / 2;
        const y = axis && dirY !== 0 ? (dirY > 0 ? stage[3] : stage[1]) : (stage[1] + stage[3]) / 2;
        return this.rayFrom(mapTarget, world, x, y, dirX, dirY, mask, limit);
    }

    /**
     * 从舞台上一点沿一个方向的射线。命中的格子记在 lastHit 上。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {World} world worldOf(mapTarget)。
     * @param {number} x 起点，舞台。
     * @param {number} y 起点，舞台。
     * @param {number} dirX 方向。
     * @param {number} dirY 方向（向上为正）。
     * @param {number} mask 标志的位掩码。
     * @param {number} limit 最远看多远，舞台单位。
     * @returns {number} 距离，舞台单位；没有是 Infinity。
     */
    rayFrom (mapTarget, world, x, y, dirX, dirY, mask, limit) {
        const map = world.map;
        if (!grid.flat(map)) return this._raySampled(mapTarget, map, x, y, dirX, dirY, mask, limit);
        const p = this._corner;
        this.toMap(mapTarget, map, x, y, p);
        const mx = p[0];
        const my = p[1];
        const length = Math.sqrt((dirX * dirX) + (dirY * dirY));
        this.toMap(mapTarget, map, x + (dirX / length), y + (dirY / length), p);
        const vx = p[0] - mx;
        const vy = p[1] - my;
        // 舞台上走 1 在地图上是多长（地图角色放大了，这个数就小）
        const scale = Math.sqrt((vx * vx) + (vy * vy));
        if (!(scale > 0)) return Infinity;
        const distance = raycast(world, mx, my, vx, vy, limit * scale, mask, this.lastHit);
        return distance === Infinity ? Infinity : distance / scale;
    }

    /**
     * 两点之间有没有带指定标志的瓦片挡着。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x0 起点，舞台。
     * @param {number} y0 起点，舞台。
     * @param {number} x1 终点，舞台。
     * @param {number} y1 终点，舞台。
     * @param {number} mask 标志的位掩码。
     * @returns {boolean} true 是没有挡着。
     */
    lineClear (mapTarget, x0, y0, x1, y1, mask) {
        const world = this.worldOf(mapTarget);
        if (!world) return true;
        const dx = x1 - x0;
        const dy = y1 - y0;
        const length = Math.sqrt((dx * dx) + (dy * dy));
        if (!(length > 0)) return (this.tagsAt(mapTarget, x0, y0) & mask) === 0;
        return this.rayFrom(mapTarget, world, x0, y0, dx, dy, mask, length) === Infinity;
    }

    // ------------------------------------------------------------------ 寻路

    /**
     * 走进一格的代价：实心的不能走（0）；别的至少是 1，瓦片的「寻路代价」可以写得更贵。
     * @param {World} world worldOf(mapTarget)。
     * @param {TilemapStore} store 角色的地图。
     * @param {number} c 列。
     * @param {number} r 行。
     * @returns {number} 代价。
     */
    _stepCost (world, store, c, r) {
        if (world.probe(c, r) === 1) return 0;
        const map = world.map;
        let cost = 1;
        for (let i = 0; i < map.layers.length; i++) {
            const layer = map.layers[i];
            if (!layer.collide) continue;
            const tile = store.tileOf(map, layer.data().get(c, r));
            if (!tile) continue;
            const value = tile.tileset.costOf(tile.index);
            if (value > cost) cost = value;
        }
        return cost;
    }

    /**
     * 去舞台上某一点的距离场。同一个目标格、地图没变，就用上次算好的。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 目标，舞台 x。
     * @param {number} y 目标，舞台 y。
     * @param {number} fromC 问路的人在哪一列（地图太大时围着它和目标框一块来算）。
     * @param {number} fromR 问路的人在哪一行。
     * @param {boolean} [diagonal] 正交、等距的地图上能不能走斜线。
     * @returns {?object} 距离场（pathfind.js）；没有地图、目标在范围外是 null。
     */
    fieldTo (mapTarget, x, y, fromC, fromR, diagonal = false) {
        const world = this.worldOf(mapTarget);
        if (!world) return null;
        const map = world.map;
        const p = this.cellAtStage(mapTarget, map, x, y, this._corner);
        const gc = p[0];
        const gr = p[1];
        // 算哪一块：地图的名义范围加上画出去的部分；太大就只围着起点和目标框一块
        let c0 = 0;
        let r0 = 0;
        let c1 = map.cols;
        let r1 = map.rows;
        for (const layer of map.layers) {
            if (!layer.collide) continue;
            const used = layer.data().bounds();
            if (used) {
                c0 = Math.min(c0, used.c0);
                r0 = Math.min(r0, used.r0);
                c1 = Math.max(c1, used.c1);
                r1 = Math.max(r1, used.r1);
            }
        }
        if ((c1 - c0) * (r1 - r0) > MAX_CELLS) {
            const pad = 96;
            c0 = Math.max(c0, Math.min(gc, fromC) - pad);
            r0 = Math.max(r0, Math.min(gr, fromR) - pad);
            c1 = Math.min(c1, Math.max(gc, fromC) + pad + 1);
            r1 = Math.min(r1, Math.max(gr, fromR) + pad + 1);
            if ((c1 - c0) * (r1 - r0) > MAX_CELLS) return null;
        }
        const key = `${this.solidKey(mapTarget, map)}|${gc},${gr}|${c0},${r0},${c1},${r1}|${map.orientation}|${diagonal ? 8 : 4}`;
        const cache = this._fields;
        for (let i = 0; i < cache.length; i++) {
            if (cache[i].key === key) {
                const hit = cache[i];
                if (i > 0) {
                    cache.splice(i, 1);
                    cache.unshift(hit);
                }
                return hit.field;
            }
        }
        const store = this.storeOf(mapTarget);
        const field = flowField({c0, r0, w: c1 - c0, h: r1 - r0}, (c, r) => this._stepCost(world, store, c, r), gc, gr,
            grid.neighboursOf(map, diagonal));
        cache.unshift({key, field});
        if (cache.length > 6) cache.length = 6;
        return field;
    }

    /**
     * 一只角色去舞台上某一点，下一步往哪个方向走。
     * @param {RenderedTarget} target 问路的角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 目标 x。
     * @param {number} y 目标 y。
     * @returns {?number} Scratch 的方向：0 上、90 右、180 下、-90 左，斜着走是 45、135 这些；
     *     交错等距、六边形地图上是画面上朝那一格的方向。到了、走不到是 null。
     */
    nextStep (target, mapTarget, x, y) {
        const map = this.mapOf(mapTarget);
        if (!map) return null;
        const p = this.cellAtStage(mapTarget, map, target.x, target.y, this._corner);
        const c = p[0];
        const r = p[1];
        const field = this.fieldTo(mapTarget, x, y, c, r, map.diagonal);
        if (!field) return null;
        const step = stepFrom(field, c, r);
        if (!step) return null;
        if (grid.flat(map)) return Math.round(Math.atan2(step[0], -step[1]) * 180 / Math.PI);
        const a = this.cellToStage(mapTarget, map, c, r, this._stepA);
        const ax = a[0];
        const ay = a[1];
        const b = this.cellToStage(mapTarget, map, c + step[0], r + step[1], this._stepA);
        return Math.round(Math.atan2(b[0] - ax, b[1] - ay) * 18000 / Math.PI) / 100;
    }

    /**
     * 一只角色去舞台上某一点的整条路。
     * @param {RenderedTarget} target 问路的角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 目标 x。
     * @param {number} y 目标 y。
     * @returns {Array<Array<number>>} 路上每一格的中心 [[舞台 x, 舞台 y], …]，不含起点；走不到是空的。
     */
    pathTo (target, mapTarget, x, y) {
        const map = this.mapOf(mapTarget);
        if (!map) return [];
        const p = this.cellAtStage(mapTarget, map, target.x, target.y, this._corner);
        const c = p[0];
        const r = p[1];
        const field = this.fieldTo(mapTarget, x, y, c, r, map.diagonal);
        if (!field) return [];
        return pathFrom(field, c, r).map(([pc, pr]) => {
            const s = this.cellToStage(mapTarget, map, pc, pr);
            return [s[0], s[1]];
        });
    }

    /**
     * 横版寻路用的图：哪些格子能站、从哪儿能走、落、跳到哪儿（platform-path.js）。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} up 能跳几格高。
     * @param {number} across 能跳几格远。
     * @param {number} tall 身子几格高（可以不是整数）。
     * @returns {?object} 图；没有地图、地图不是横平竖直的方格是 null。
     */
    sideGraph (mapTarget, up, across, tall) {
        const world = this.worldOf(mapTarget);
        if (!world || world.map.orientation !== 'ortho') return null;
        const map = world.map;
        const key = `${this.solidKey(mapTarget, map)}|${up},${across},${tall}`;
        const cache = this._sideGraphs;
        for (let i = 0; i < cache.length; i++) {
            if (cache[i].key === key) {
                const hit = cache[i];
                if (i > 0) {
                    cache.splice(i, 1);
                    cache.unshift(hit);
                }
                return hit;
            }
        }
        let c0 = 0;
        let r0 = 0;
        let c1 = map.cols;
        let r1 = map.rows;
        for (const layer of map.layers) {
            if (!layer.collide) continue;
            const used = layer.data().bounds();
            if (used) {
                c0 = Math.min(c0, used.c0);
                r0 = Math.min(r0, used.r0);
                c1 = Math.max(c1, used.c1);
                r1 = Math.max(r1, used.r1);
            }
        }
        // 每一格是什么：实心的整格进不去；斜坡、顶面不在格子上沿的（下半格的半砖）脚踩在格子里面
        const kind = (c, r) => {
            const found = this.worldOf(mapTarget).probe(c, r);
            if (found === 2) return side.LEDGE;
            if (found !== 1) return side.EMPTY;
            const shape = this._world.shape;
            if (shape.kind === shapes.FLOOR) return side.RAMP;
            if (shape.kind === shapes.BOX || shape.kind === shapes.POLY) return shape.b > 0.01 ? side.RAMP : side.BLOCK;
            return side.BLOCK;
        };
        const graph = side.makeGraph(kind, {c0, r0, w: c1 - c0, h: r1 - r0}, {up, across, tall});
        graph.key = key;
        cache.unshift(graph);
        if (cache.length > 4) cache.length = 4;
        return graph;
    }

    /**
     * 横版（带重力）找路：一只角色去舞台上某一点，现在该往哪边走、该不该跳。
     *
     * 角色站在地上时照着路上的下一段答：走、从边上掉下去是往那边走；跳是往那边走，走到这一格
     * 中间就该跳了。
     * 在半空中（刚跳起来、正在掉）不重新找路，接着往上一段要落的那一格靠。
     * 能跳多高多远听 `target.tilemapJump`（{up, across}，格），没设是 3 格高 4 格远。
     * @param {RenderedTarget} target 问路的角色。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 目标 x。
     * @param {number} y 目标 y。
     * @returns {?{dir: number, jump: boolean}} dir：1 右、-1 左、0 不用动；走不到是 null。
     *     返回的是同一个对象，下次调用会改它。
     */
    sideStep (target, mapTarget, x, y) {
        const map = this.mapOf(mapTarget);
        if (!map) return null;
        const box = this.boxOf(target, this._sideBox);
        const left = box[0];
        const right = box[2];
        const bottom = box[1];
        const top = box[3];
        const cx = (left + right) / 2;
        const p = this.cellAtStage(mapTarget, map, cx, bottom + 1, this._corner);
        let c = p[0];
        const r = p[1];
        // 身子几格高：照盒子在地图上的真实高度算，四舍五入到八分之一格（差一点点不用另建一张图）
        // 竖着的缩放：大小乘拉伸，地图被压扁过也算得对
        const scale = Math.abs(mapTarget._getRenderedDirectionAndScale().scale[1]) / 100 || 1;
        const tall = Math.max(0.125, Math.round(((top - bottom) / (map.tileHeight * scale)) * 8) / 8);
        const can = target.tilemapJump;
        const graph = this.sideGraph(mapTarget, can ? can.up : 3, can ? can.across : 4, tall);
        if (!graph) return null;
        const out = this._sideOut;
        out.dir = 0;
        out.jump = false;
        const plan = target.tilemapSide;
        if (!side.standable(graph, c, r)) {
            // 身子中间悬在台子外面、脚还踩着边：照踩着的那一格算
            const lc = this.cellAtStage(mapTarget, map, left + 1, bottom + 1, this._corner)[0];
            const rc = this.cellAtStage(mapTarget, map, right - 1, bottom + 1, this._corner)[0];
            if (side.standable(graph, lc, r)) c = lc;
            else if (side.standable(graph, rc, r)) c = rc;
            else {
                // 在半空：接着往上一段要落的地方靠
                if (plan && plan.key === graph.key) {
                    const gap = plan.x - cx;
                    out.dir = Math.abs(gap) > 1 ? Math.sign(gap) : 0;
                }
                return out;
            }
        }
        // 目标悬在半空（追的人正跳着）：算它正下方的落脚处
        const goal = this.cellAtStage(mapTarget, map, x, y, this._corner);
        const gc = goal[0];
        let gr = goal[1];
        for (let n = 0; n < 64 && !side.standable(graph, gc, gr); n++) gr++;
        if (!side.standable(graph, gc, gr)) return null;
        let edge;
        if (plan && plan.key === graph.key && plan.c === c && plan.r === r && plan.gc === gc && plan.gr === gr) {
            edge = plan.edge;
        } else {
            const path = side.route(graph, c, r, gc, gr);
            if (!path) {
                target.tilemapSide = null;
                return null;
            }
            edge = path.length ? path[0] : null;
            const to = edge ? this.cellToStage(mapTarget, map, edge[0], edge[1], this._stepA)[0] : x;
            target.tilemapSide = {key: graph.key, c, r, gc, gr, edge, x: to};
        }
        if (!edge) {
            // 已经在那一格上：对准
            const gap = x - cx;
            out.dir = Math.abs(gap) > 2 ? Math.sign(gap) : 0;
            return out;
        }
        out.dir = edge[3];
        if (edge[4] === 1) {
            // 弧线是从格子中间起算的：往旁边跳先走到这一格的中间，早跳会够不着
            const mid = this.cellToStage(mapTarget, map, c, r, this._stepA)[0];
            out.jump = edge[3] === 0 || (cx - mid) * edge[3] >= -1;
        }
        return out;
    }

    // ------------------------------------------------------------------ 视野与迷雾

    /**
     * 这张地图的迷雾，没有就盖一张全黑的。迷雾只盖地图的名义范围。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @returns {?object} 迷雾 {cols, rows, data, version}；没有地图是 null。
     */
    fogOf (mapTarget) {
        const map = this.mapOf(mapTarget);
        if (!map) return null;
        if (!map.fog || map.fog.cols !== map.cols || map.fog.rows !== map.rows) {
            map.fog = {cols: map.cols, rows: map.rows, data: new Uint8Array(map.cols * map.rows), version: 0, frame: -1, lit: []};
            this.runtime.requestRedraw();
        }
        return map.fog;
    }

    /** 整张地图重新盖上迷雾。 */
    fogCover (mapTarget) {
        const fog = this.fogOf(mapTarget);
        if (!fog) return;
        fog.data.fill(FOG_UNSEEN);
        fog.lit.length = 0;
        fog.version++;
    }

    /** 撤掉迷雾。 */
    fogClear (mapTarget) {
        const map = this.mapOf(mapTarget);
        if (map && map.fog) {
            map.fog = null;
            this.runtime.requestRedraw();
        }
    }

    /**
     * 揭开舞台上一点周围的迷雾：站在那儿看得见的格子（实心的瓦片挡视线）变亮。
     *
     * 一帧里揭开的地方合起来是「现在看得见的」；下一帧再揭开时，上一帧看得见而这一帧不再看得见
     * 的地方变成「去过」（半暗）。所以每帧都揭开，亮的那一块就跟着人走。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @param {number} radius 看多远，格。
     */
    fogReveal (mapTarget, x, y, radius) {
        const fog = this.fogOf(mapTarget);
        const world = this.worldOf(mapTarget);
        if (!fog || !world) return;
        const map = world.map;
        const data = fog.data;
        if (fog.frame !== this._frame) {
            fog.frame = this._frame;
            const lit = fog.lit;
            for (let i = 0; i < lit.length; i++) data[lit[i]] = FOG_SEEN;
            lit.length = 0;
        }
        const p = this.cellAtStage(mapTarget, map, x, y, this._corner);
        const cx = p[0];
        const cy = p[1];
        const cols = fog.cols;
        const rows = fog.rows;
        const blocks = (c, r) => c < 0 || r < 0 || c >= cols || r >= rows || world.probe(c, r) === 1;
        const mark = (c, r) => {
            if (c < 0 || r < 0 || c >= cols || r >= rows) return;
            const i = (r * cols) + c;
            if (data[i] !== FOG_VISIBLE) {
                data[i] = FOG_VISIBLE;
                fog.lit.push(i);
            }
        };
        const reach = Math.max(0, Math.min(64, radius));
        if (grid.flat(map)) {
            fieldOfView(cx, cy, reach, blocks, mark);
        } else {
            this._viewByLine(map, cx, cy, reach, blocks, mark);
        }
        fog.version++;
    }

    /**
     * 交错等距、六边形地图上的视野：周围每一格，从站的那一格的中心连一条线到它的中心，线上有
     * 实心的格子挡着就看不见。墙本身看得见。
     * @param {Tilemap} map 地图。
     * @param {number} cx 站在哪一列。
     * @param {number} cy 站在哪一行。
     * @param {number} radius 看多远，格（按格宽算）。
     * @param {function(number, number): boolean} blocks 这一格挡不挡视线。
     * @param {function(number, number): void} mark 这一格看得见。
     */
    _viewByLine (map, cx, cy, radius, blocks, mark) {
        mark(cx, cy);
        const from = grid.centreOf(map, cx, cy, [0, 0]);
        const reach = (radius + 0.5) * map.tileWidth;
        const pitch = grid.rowPitch(map);
        const rowSpan = Math.ceil(reach / pitch);
        const colSpan = Math.ceil(reach / map.tileWidth) + 1;
        const stride = Math.min(map.tileWidth, pitch) / 3;
        const to = [0, 0];
        const at = this._cellB;
        for (let r = cy - rowSpan; r <= cy + rowSpan; r++) {
            for (let c = cx - colSpan; c <= cx + colSpan; c++) {
                if (c === cx && r === cy) continue;
                grid.centreOf(map, c, r, to);
                const dx = to[0] - from[0];
                const dy = to[1] - from[1];
                const distance = Math.sqrt((dx * dx) + (dy * dy));
                if (distance > reach) continue;
                let clear = true;
                const count = Math.ceil(distance / stride);
                for (let i = 1; i < count && clear; i++) {
                    grid.cellAt(map, from[0] + (dx * i / count), from[1] + (dy * i / count), at);
                    if ((at[0] !== c || at[1] !== r) && (at[0] !== cx || at[1] !== cy) && blocks(at[0], at[1])) clear = false;
                }
                if (clear) mark(c, r);
            }
        }
    }

    /**
     * 舞台上一点在迷雾里是什么状态。
     * @param {RenderedTarget} mapTarget 地图角色。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @returns {number} 0 没去过、1 去过、2 现在看得见。没有迷雾时一律 2。
     */
    fogState (mapTarget, x, y) {
        const map = this.mapOf(mapTarget);
        if (!map || !map.fog) return 2;
        const fog = map.fog;
        const p = this.cellAtStage(mapTarget, map, x, y, this._corner);
        const c = p[0];
        const r = p[1];
        if (c < 0 || r < 0 || c >= fog.cols || r >= fog.rows) return 0;
        const value = fog.data[(r * fog.cols) + c];
        return value === FOG_VISIBLE ? 2 : (value === FOG_SEEN ? 1 : 0);
    }

    /** 迷雾那一层 drawable：有迷雾就建、没了就拆，遮罩变了就让画面重画。 */
    _syncFog (target, state) {
        const renderer = target.renderer;
        const fog = state.map.fog;
        if (!fog) {
            if (state.fog) {
                this._dropFog(renderer, state);
                renderer.dirty = true;
            }
            return;
        }
        if (state.fog && state.fog.view.fog !== fog) this._dropFog(renderer, state);
        if (!state.fog) {
            const view = new FogView(state.map, fog, target.sprite.tilemap);
            const skinId = renderer.tilemap.createSkin(view);
            const drawableID = renderer.createDrawable(SPRITE);
            renderer.updateDrawableSkinId(drawableID, skinId);
            renderer.tilemap.follow(drawableID, state.body);
            // 迷雾盖在所有东西上面；之后再「移到最前面」的角色会在它上面
            renderer.setDrawableOrder(drawableID, Infinity, SPRITE);
            state.fog = {view, skinId, drawableID, seen: -1};
        }
        if (state.fog.seen !== fog.version) {
            state.fog.seen = fog.version;
            const skin = renderer.tilemap.getSkin(state.fog.skinId);
            if (skin) skin.touch();
        }
    }

    _dropFog (renderer, state) {
        if (!state.fog || !renderer) return;
        renderer.destroyDrawable(state.fog.drawableID, SPRITE);
        renderer.destroySkin(state.fog.skinId);
        state.fog = null;
    }
}

/** 标记上带角色（marker.sprite）运行时会摆出来。编辑器看到这个才露出「摆角色」的入口。 */
TilemapManager.MARKER_SPRITES = true;
TilemapManager.makeCell = makeCell;
TilemapManager.platformPath = side;
TilemapManager.rules = rulesLib;
TilemapManager.TileLayer = TileLayer;
TilemapManager.Tileset = Tileset;
TilemapManager.Tilemap = Tilemap;
TilemapManager.TilemapStore = TilemapStore;
TilemapManager.shapes = shapes;
TilemapManager.terrain = terrainLib;
TilemapManager.collab = collab;
TilemapManager.grid = grid;
TilemapManager.CELL = {INDEX_MASK, SLOT_SHIFT, SLOT_MASK, FLIP_H, FLIP_V, TRANSPOSE, TAG_SHIFT, TAG_MASK};

module.exports = TilemapManager;
