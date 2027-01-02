/*
 * 图块集、地图，以及一个角色名下的全部地图（TilemapStore，挂在 sprite.tilemap 上）。
 *
 * 都是纯数据，不碰渲染器；把它们画出来、挂到角色的 drawable 上是 manager.js 的事。
 */
const uid = require('../../util/uid');
const StringUtil = require('../../util/string-util');
const {TileLayer, makeCell, INDEX_MASK, SLOT_SHIFT, SLOT_MASK} = require('./tile-layer');
const {makeRuleset, rulesetJson} = require('./rules');
const {encodeLayer, decodeLayer} = require('./codec');
const shapes = require('./shapes');
const {makeTerrain} = require('./terrain');
const grid = require('./grid');
const frames = require('./frames');

/**
 * 标签在运行时是一个 32 位的掩码（碰撞、寻路、积木都按位问，每格每帧要问很多次）：
 * 位 0 实心（挡路、挡视线），位 1 平台（只挡从上面落下来的），再往上是作者自己加的。
 *
 * 存档里**不存位**：瓦片上写的是 collide（'solid' / 'platform'）和它带的标签的 id，标签名单是
 * [{id, name}]。位是读进来以后照名单的次序现编的（Tileset.tagsOf）—— 所以删一枚标签别的不用挪，
 * 协作里两个人同时各加一枚也不会撞到同一位上。
 */
/** 两枚内置标签在积木下拉里的键。引擎认得它们，没有名字可改，也不在标签名单里。 */
const BUILTIN_TAGS = ['_solid_', '_platform_'];
/** 瓦片的 collide 可以填的两个值，对应内置的两位。 */
const COLLIDES = ['solid', 'platform'];
/** 自己加的标签不许叫这些：内置两枚的键，和它们在界面上显示的字（各语言的）。 */
const RESERVED_TAG_NAMES = ['_solid_', '_platform_', 'solid', 'platform', '实心', '平台'];
/** 自己加的标签从第几位起。 */
const TAG_BASE = BUILTIN_TAGS.length;
/** 自己加的标签最多几枚。 */
const MAX_TAGS = 32 - TAG_BASE;
/** 新建地图角色时先给的几枚，之后和作者自己加的一样能改名、能删。 */
const DEFAULT_TAGS = ['梯子', '水', '危险'];
/** 存档格式的版本。1 是上线前的那一版（flags / objects / props.代价 / 0–1 的不透明度），读进来自动转。 */
const VERSION = 2;
/** 旧存档里寻路代价借用的自定义属性名。 */
const LEGACY_COST_PROP = '代价';
const MAX_SLOTS = SLOT_MASK + 1;
const MAX_TINTS = 127;

const finite = (value, fallback) => (typeof value === 'number' && isFinite(value) ? value : fallback);
const clamp01 = value => Math.max(0, Math.min(1, value));

/**
 * 颜色 → 存档里的写法 '#rrggbb'（带不透明度而且不是全不透明时 '#rrggbbaa'）。
 * @param {Array<number>} rgba [r, g, b]（或者再带一个 a），各 0–1。
 * @returns {string} 十六进制的颜色。
 */
const hexOf = rgba => {
    const part = value => Math.round(clamp01(finite(value, 1)) * 255).toString(16).padStart(2, '0');
    const alpha = typeof rgba[3] === 'number' && rgba[3] < 1 ? part(rgba[3]) : '';
    return `#${part(rgba[0])}${part(rgba[1])}${part(rgba[2])}${alpha}`;
};

/**
 * 存档里的颜色 → [r, g, b, a]，各 0–1。'#rgb'、'#rrggbb'、'#rrggbbaa' 都认；旧存档里的数组原样收。
 * @param {string|Array<number>} value 颜色。
 * @returns {?Array<number>} 读不懂是 null。
 */
const rgbaOf = value => {
    if (Array.isArray(value)) {
        if (value.length < 3) return null;
        return [clamp01(finite(value[0], 1)), clamp01(finite(value[1], 1)), clamp01(finite(value[2], 1)),
            clamp01(finite(value[3], 1))];
    }
    if (typeof value !== 'string') return null;
    let text = value.trim().replace(/^#/, '');
    if (text.length === 3 || text.length === 4) text = text.split('').map(ch => ch + ch).join('');
    if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(text)) return null;
    const at = i => parseInt(text.slice(i * 2, (i * 2) + 2), 16) / 255;
    return [at(0), at(1), at(2), text.length === 8 ? at(3) : 1];
};

/**
 * 掩码 → 瓦片上存的写法（collide + 标签 id）。就地改。
 * @param {object} tile 瓦片的信息。
 * @param {number} bits 掩码。
 * @param {?Array<string>} tagIds 自己加的标签的 id，按位的次序（下标 i 是第 i + TAG_BASE 位）。
 */
const applyBits = (tile, bits, tagIds) => {
    bits >>>= 0;
    // 两位都有时算实心（碰撞本来就先认实心）
    // 清掉的写成 null / 空数组而不是删键：这个对象可能是一份要合并进去的改动，删了键就成了「这一项不改」
    if (bits & 1) tile.collide = 'solid';
    else if (bits & 2) tile.collide = 'platform';
    else tile.collide = null;
    const ids = [];
    for (let i = 0; i < MAX_TAGS; i++) {
        if (((bits >>> (i + TAG_BASE)) & 1) === 1 && tagIds && tagIds[i]) ids.push(tagIds[i]);
    }
    tile.tags = ids;
};

/**
 * 把一块瓦片的信息里别的写法换成存档的写法。旧存档、导入器、还按位改的调用方都从这里进门。就地改。
 *   - 数字的 flags / tags（位掩码）→ collide + 标签 id；
 *   - 自定义属性里的「代价」→ cost；
 *   - cast: 'auto' 就是没写。
 * @param {object} tile 一块瓦片的信息（或者一份要合并进去的改动）。
 * @param {?Array<string>} tagIds 按位的次序排的标签 id（转掩码用）；不给时掩码里自己加的那几位丢掉。
 * @returns {object} 同一个对象。
 */
const modernTile = (tile, tagIds) => {
    if (!tile || typeof tile !== 'object') return tile;
    if (typeof tile.flags === 'number') applyBits(tile, tile.flags, tagIds);
    delete tile.flags;
    if (typeof tile.tags === 'number') {
        applyBits(tile, tile.tags, tagIds);
    } else if (Array.isArray(tile.tags)) {
        tile.tags = tile.tags.filter((id, i) => typeof id === 'string' && id && tile.tags.indexOf(id) === i);
    } else if ('tags' in tile && tile.tags !== null && typeof tile.tags !== 'undefined') {
        tile.tags = [];
    }
    if ('collide' in tile && !COLLIDES.includes(tile.collide)) tile.collide = null;
    if (tile.cast === 'auto') tile.cast = null;
    if (tile.props && typeof tile.props === 'object' && LEGACY_COST_PROP in tile.props) {
        const cost = Number(tile.props[LEGACY_COST_PROP]);
        if (!('cost' in tile) && cost > 0) tile.cost = cost;
        const props = Object.assign({}, tile.props);
        delete props[LEGACY_COST_PROP];
        tile.props = Object.keys(props).length ? props : null;
    }
    return tile;
};

/** 值是空的键从对象上拿掉（null、undefined、空串、0、空数组）。 */
const prune = object => {
    for (const key of Object.keys(object)) {
        const value = object[key];
        if (typeof value === 'undefined' || value === null || value === '' || value === 0 ||
            (Array.isArray(value) && value.length === 0 && key === 'tags')) delete object[key];
    }
    return object;
};

/**
 * 一套瓦片集：角色的一张造型切成格子，每块可以有名字、标签、动画、自定义属性。
 *
 * 图就是那张造型 —— 所以它随作品保存、能在画板里改、导出角色时跟着走，都不用另外管。
 * 瓦片号从 1 起，按行数；0 是空。
 */
class Tileset {
    constructor (options = {}) {
        this.id = options.id || uid();
        this.name = options.name || '瓦片集';
        /** 用哪张造型。按 id 找，找不到再按名字。 */
        this.costumeId = options.costumeId || null;
        this.costumeName = options.costumeName || null;
        /** 一格多大，舞台单位（位图造型一个单位是两个像素）。 */
        this.tileWidth = Math.max(1, finite(options.tileWidth, 16));
        this.tileHeight = Math.max(1, finite(options.tileHeight, 16));
        this.margin = Math.max(0, finite(options.margin, 0));
        this.spacing = Math.max(0, finite(options.spacing, 0));
        /** 线性过滤（高清图块）；默认最近邻，像素画不糊。 */
        this.smooth = Boolean(options.smooth);
        /**
         * 逐块的信息，稀疏：{[瓦片号]: {name, collide, tags, shape, poly, cost, cast, castHeight, frames, duration,
         * step, animColumns, animGap, phase, span, origin, props}}。没写的块就是没有名字、不挡路、没有标签、不动。
         *   frames / duration / step / animColumns / animGap / phase  动画，帧怎么排见 frames.js
         *     （phase: 'random' 每格错开起始帧；不写是同步）
         *   collide  'solid' 实心 / 'platform' 平台；不写是不挡
         *   tags     它带的标签的 id（[字符串]）；标签名单在 TilemapStore.tags
         *   cast     挡光：'wall' / 'object' / 'none'；不写是自动（实心的算墙体）
         *
         * 这是一张开放的表：别的功能要往瓦片上挂东西（光照的 light、粒子的 effect……）直接加键，
         * 存档、协作、复制都原样带着走，这里不认识的键不动它。
         */
        this.tiles = options.tiles ? JSON.parse(JSON.stringify(options.tiles)) : {};
        for (const key of Object.keys(this.tiles)) {
            prune(modernTile(this.tiles[key], options.tagIds));
            if (Object.keys(this.tiles[key]).length === 0) delete this.tiles[key];
        }
        /** 地形（自动拼接），见 terrain.js。 */
        this.terrains = Array.isArray(options.terrains) ? options.terrains.map(makeTerrain) : [];
        /** 地形的定义每改一次加一，查表的缓存靠它作废。 */
        this.terrainRevision = 0;

        // ---- 运行时，不存 ----
        /** 渲染器里的图集；没有渲染器、或者图还没解出来时是 null。 */
        this.atlas = null;
        /** 图集是照哪一份造型资源建的。造型被画板改过，资源 id 就变了。 */
        this.loadedAssetId = null;
        this.loading = false;
        /** 图切出来几列几行、一共几块；图没解出来之前是 0。 */
        this.columns = 0;
        this.rows = 0;
        this.count = 0;
        this._names = null;
        /** 它在谁名下（TilemapStore.adopt 填）：标签的 id 要问它才知道是第几位。 */
        this.store = null;
        /** 编好的掩码，瓦片号 → 位。瓦片或标签名单一改就清（见 tagsOf）。 */
        this._bits = new Map();
    }

    /**
     * 这一块的标签，编成位掩码：位 0 实心、位 1 平台、再往上是自己加的（按名单的次序）。
     * 碰撞和寻路每格都要问，所以编一次记着；改了瓦片（setTile）或标签名单（store.touchTags）才重编。
     * @param {number} index 瓦片号。
     * @returns {number} 掩码。
     */
    tagsOf (index) {
        index = Number(index);
        let bits = this._bits.get(index);
        if (typeof bits !== 'undefined') return bits;
        bits = 0;
        const tile = this.tiles[index];
        if (tile) {
            if (tile.collide === 'solid') bits = 1;
            else if (tile.collide === 'platform') bits = 2;
            if (tile.tags && this.store) {
                for (let i = 0; i < tile.tags.length; i++) {
                    const bit = this.store.tagBitOfId(tile.tags[i]);
                    if (bit >= 0) bits |= (1 << bit);
                }
            }
        }
        bits >>>= 0;
        this._bits.set(index, bits);
        return bits;
    }

    /**
     * @param {number} index 瓦片号。
     * @param {string} id 标签的 id。
     * @returns {boolean} 这一块带不带这枚标签。
     */
    hasTag (index, id) {
        const tile = this.tiles[index];
        return Boolean(tile && tile.tags && tile.tags.includes(id));
    }

    /**
     * @param {number} index 瓦片号。
     * @returns {number} 寻路时走进这一格算几步；没填是 1。
     */
    costOf (index) {
        const tile = this.tiles[index];
        const cost = tile ? Number(tile.cost) : NaN;
        return cost > 0 ? cost : 1;
    }

    /**
     * @param {number} index 瓦片号。
     * @returns {number} 这一块碰撞形状的编号（shapes.js）；0 是没有单独的形状，实心就是整格。
     */
    shapeOf (index) {
        const tile = this.tiles[index];
        return tile && tile.shape ? shapes.codeOf(tile.shape) : 0;
    }

    /**
     * @param {number} index 瓦片号。
     * @returns {?Array<number>} 这一块自己画的碰撞多边形 [x, y, …]（格内 0–1）；没有是 null。
     */
    polyOf (index) {
        const tile = this.tiles[index];
        return tile && tile.shape === 'poly' && Array.isArray(tile.poly) ? tile.poly : null;
    }

    /**
     * @param {number} index 瓦片号。
     * @returns {string} 这一块的名字；没起名字就是它的号。
     */
    nameOf (index) {
        const tile = this.tiles[index];
        return tile && tile.name ? tile.name : String(index);
    }

    /**
     * 按名字或号找瓦片。
     * @param {string|number} name 名字，或者瓦片号。
     * @returns {number} 瓦片号；找不到是 0。
     */
    indexOf (name) {
        if (!this._names) {
            this._names = new Map();
            for (const key of Object.keys(this.tiles)) {
                const tile = this.tiles[key];
                if (tile && tile.name && !this._names.has(tile.name)) this._names.set(tile.name, Number(key));
            }
        }
        const text = String(name);
        const found = this._names.get(text);
        if (found) return found;
        const index = Number(text);
        return Number.isInteger(index) && index >= 1 && index <= INDEX_MASK ? index : 0;
    }

    /**
     * 改一块的信息（合并）。值是 undefined 的键删掉。
     * @param {number} index 瓦片号。
     * @param {object} patch 要改的那几项。
     */
    setTile (index, patch) {
        if (!(index >= 1 && index <= INDEX_MASK)) return;
        // 还按位改的调用方（patch.tags 是个数）：照现在名单的次序换成 collide + 标签 id
        const tagIds = this.store ? this.store.tags.map(tag => tag.id) : null;
        const tile = Object.assign({}, this.tiles[index], modernTile(Object.assign({}, patch), tagIds));
        // 代价是 1 就是没填
        if ('cost' in tile && (!(Number(tile.cost) > 0) || Number(tile.cost) === 1)) delete tile.cost;
        prune(tile);
        if (Object.keys(tile).length) this.tiles[index] = tile;
        else delete this.tiles[index];
        this._names = null;
        this._bits.delete(Number(index));
    }

    /**
     * 一块会动的瓦片的每一帧（每帧左上角那一格的瓦片号），第 0 帧是它自己。排列规则见 frames.js。
     * @param {number} index 首块的瓦片号。
     * @param {?object} [info] 瓦片信息（可以是还没存进去的）；不给就是它现在的。
     * @returns {Array<number>} 瓦片号；不动的只有它自己。
     */
    frameTilesOf (index, info) {
        return frames.frameTiles(typeof info === 'undefined' ? this.tiles[index] : info, Number(index), this.columns, this.rows, this.count);
    }

    /**
     * 按这样的信息（可以是还没存进去的）这一块最多能有几帧。
     * @param {number} index 首块的瓦片号。
     * @param {?object} info 瓦片信息；不给就是它现在的。
     * @returns {number} 至少 1。
     */
    frameRoomOf (index, info) {
        return frames.frameRoom(typeof info === 'undefined' ? this.tiles[index] : info, Number(index), this.columns, this.rows, this.count);
    }

    /** @returns {Array<{index: number, name: string}>} 起了名字的块，按号排。 */
    namedTiles () {
        const list = [];
        for (const key of Object.keys(this.tiles)) {
            const tile = this.tiles[key];
            if (tile && tile.name) list.push({index: Number(key), name: tile.name});
        }
        return list.sort((a, b) => a.index - b.index);
    }

    toJSON () {
        const json = {
            id: this.id,
            name: this.name,
            costumeId: this.costumeId,
            costumeName: this.costumeName,
            tileWidth: this.tileWidth,
            tileHeight: this.tileHeight
        };
        if (this.margin) json.margin = this.margin;
        if (this.spacing) json.spacing = this.spacing;
        if (this.smooth) json.smooth = true;
        if (Object.keys(this.tiles).length) json.tiles = this.tiles;
        if (this.terrains.length) {
            json.terrains = this.terrains.map(terrain => ({
                id: terrain.id, name: terrain.name, mode: terrain.mode, at: terrain.at, outside: terrain.outside,
                ...(terrain.joins && terrain.joins.length ? {joins: terrain.joins} : {}),
                ...(terrain.joinWith && terrain.joinWith.length ? {joinWith: terrain.joinWith} : {}),
                // 逐块的连接；没有就是老作品，按 at 推（at 照写，没更新的播放器读它）
                ...(terrain.tiles ? {tiles: terrain.tiles} : {})
            }));
        }
        return json;
    }

    static fromJSON (json) {
        return new Tileset(json || {});
    }
}

/**
 * 整理一个标记：地图上摆的不是瓦片的东西。一个点（宽高是 0）或者一块矩形区域，有种类、名字和自己加的属性。
 * 位置是地图坐标（单位，y 向下，从第 0 列第 0 行的左上角量）。
 *
 * 可省的几个键：sprite 摆的是哪个角色（运行时在这里出现它的一个克隆体）；shape / points
 * 留给路线和不规则区域，现在只带着走、没人读；effect 留给粒子，同样只带着走。
 * @param {object} raw 存档里的，或者编辑器给的。
 * @returns {object} 标记。
 */
const makeMarker = raw => {
    const props = {};
    if (raw && raw.props && typeof raw.props === 'object') {
        for (const key of Object.keys(raw.props)) {
            const value = raw.props[key];
            if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') props[key] = value;
        }
    }
    const marker = {
        id: (raw && raw.id) || uid(),
        type: String((raw && raw.type) || '标记'),
        name: String((raw && raw.name) || ''),
        x: finite(raw && raw.x, 0),
        y: finite(raw && raw.y, 0),
        // 内存里是 w / h，存档里写 width / height（和图案、积木下拉的键同一个词），两种都收
        w: Math.max(0, finite(raw && (typeof raw.w === 'number' ? raw.w : raw.width), 0)),
        h: Math.max(0, finite(raw && (typeof raw.h === 'number' ? raw.h : raw.height), 0)),
        props
    };
    if (raw && typeof raw.sprite === 'string' && raw.sprite) marker.sprite = raw.sprite;
    if (raw && typeof raw.shape === 'string' && raw.shape && raw.shape !== 'rect') marker.shape = raw.shape;
    if (raw && Array.isArray(raw.points) && raw.points.length) {
        marker.points = raw.points.map(Number).filter(n => isFinite(n));
    }
    if (raw && typeof raw.effect !== 'undefined' && raw.effect !== null && raw.effect !== '') {
        marker.effect = JSON.parse(JSON.stringify(raw.effect));
    }
    return marker;
};

/**
 * 标记写进存档的样子：缺省的键不写。
 * @param {object} marker 标记。
 * @returns {object} 存档里的那一段。
 */
const markerJson = marker => {
    const out = {id: marker.id, type: marker.type, x: marker.x, y: marker.y};
    if (marker.name) out.name = marker.name;
    if (marker.w || marker.h) {
        out.width = marker.w;
        out.height = marker.h;
    }
    if (Object.keys(marker.props).length) out.props = marker.props;
    if (marker.sprite) out.sprite = marker.sprite;
    if (marker.shape) out.shape = marker.shape;
    if (marker.points) out.points = marker.points;
    if (typeof marker.effect !== 'undefined') out.effect = marker.effect;
    return out;
};

/** 倍数 → 百分比，留两位小数（1 → 100）。 */
const percent = value => Math.round(value * 10000) / 100;

/**
 * 图层「受光」的写法：0–100（100 是照常受光，0 是不受光）。旧的真假也收。
 * @param {*} value 存档里的，或者编辑器给的。
 * @returns {number} 0–100。
 */
const receiveOf = value => {
    if (value === false) return 0;
    if (typeof value === 'number' && isFinite(value)) return Math.max(0, Math.min(100, value));
    return 100;
};

/**
 * 一张地图：格子多大、名义上多大、用到哪几套瓦片集、有哪些层。
 *
 * 名义大小（列 × 行）只是编辑器画的边框和默认的原点；格子可以画到外面去，地图没有硬边界。
 */
class Tilemap {
    constructor (options = {}) {
        this.id = options.id || uid();
        this.name = options.name || '地图';
        this.tileWidth = Math.max(1, finite(options.tileWidth, 16));
        this.tileHeight = Math.max(1, finite(options.tileHeight, 16));
        this.cols = Math.max(1, Math.round(finite(options.cols, 30)));
        this.rows = Math.max(1, Math.round(finite(options.rows, 22)));
        /**
         * 格子怎么摆到画面上：'ortho' 正交（横平竖直）；'iso' 等距（菱形，第 0 列第 0 行在最上面，
         * 列往右下、行往左下）；'stagger' 交错等距、'hex' 六边形（行横着排，奇数行右错半格，见 grid.js）。
         *
         * 等距只是换了一种画法：格子还是那张方格表，地图坐标（积木、碰撞、寻路、物件用的那套）
         * 还是「列 × 格宽、行 × 格高」的平面，叫它格子平面。画的时候、和舞台坐标互相换算的时候
         * 才把格子平面压成菱形（project / unproject）。所以除了画和换算，别处都不用知道地图是不是等距。
         */
        this.orientation = grid.ORIENTATIONS.includes(options.orientation) ? options.orientation : 'ortho';
        /**
         * 地图上哪一点落在角色的位置上，[x, y]，单位，从第 0 列第 0 行的左上角量、y 向下。
         * null 是地图正中 —— 新地图放在 (0, 0) 就铺在舞台中间。
         */
        this.origin = Array.isArray(options.origin) ? [finite(options.origin[0], 0), finite(options.origin[1], 0)] : null;
        /** 用到的图块集的 id，下标就是格子里的「槽」。删掉的留 null，后面的槽号不动。 */
        this.tilesets = Array.isArray(options.tilesets) ? options.tilesets.slice(0, MAX_SLOTS) : [];
        /** @type {Array<TileLayer>} 从下到上。 */
        this.layers = [];
        /**
         * 标记：出生点、宝箱、触发区域，或者直接摆的角色。游戏里不画出来，给积木查。
         * 一张地图一份，不分层。（旧存档里叫 objects。）
         */
        this.markers = (Array.isArray(options.markers) ? options.markers :
            (Array.isArray(options.objects) ? options.objects : [])).map(makeMarker);
        /** 寻路和按格走能不能斜着走。跟着地图走，不跟着角色。 */
        this.diagonal = Boolean(options.diagonal);
        /** 这张地图自己的属性（名字 → 数 / 字 / 真假）。留着，现在没有界面也没有积木读它。 */
        this.props = {};
        if (options.props && typeof options.props === 'object') {
            for (const key of Object.keys(options.props)) {
                const value = options.props[key];
                if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') this.props[key] = value;
            }
        }
        /** 结构（层的增删、顺序、大小、原点、图块集）每变一次加一，渲染那边靠它知道要重新挂。 */
        this.revision = 0;
        /** 按槽排的渲染器图集，manager 维护。 */
        this.atlases = [];
    }

    /** @returns {Array<number>} 原点，单位。 */
    originPoint () {
        if (this.origin) return this.origin;
        const size = grid.sizeOf(this);
        return [size[0] / 2, size[1] / 2];
    }

    /** @returns {boolean} 是不是等距。 */
    get iso () {
        return this.orientation === 'iso';
    }

    /**
     * 格子平面上的一点 → 画面上的一点（都是单位，y 向下）。正交地图两者是同一个点。
     * 等距：一格在画面上是宽 tileWidth、高 tileHeight 的菱形，(列, 行) 的上顶点在
     * ((列 - 行) × 半宽, (列 + 行) × 半高)。
     * @param {number} x 格子平面 x。
     * @param {number} y 格子平面 y。
     * @param {Array<number>} out 写到这里。
     * @returns {Array<number>} out。
     */
    project (x, y, out) {
        if (this.orientation === 'iso') {
            const c = x / this.tileWidth;
            const r = y / this.tileHeight;
            out[0] = (c - r) * this.tileWidth / 2;
            out[1] = (c + r) * this.tileHeight / 2;
        } else {
            out[0] = x;
            out[1] = y;
        }
        return out;
    }

    /**
     * 画面上的一点 → 格子平面上的一点。project 的逆。
     * @param {number} x 画面 x。
     * @param {number} y 画面 y。
     * @param {Array<number>} out 写到这里。
     * @returns {Array<number>} out。
     */
    unproject (x, y, out) {
        if (this.orientation === 'iso') {
            const a = x / this.tileWidth;
            const b = y / this.tileHeight;
            out[0] = (a + b) * this.tileWidth;
            out[1] = (b - a) * this.tileHeight;
        } else {
            out[0] = x;
            out[1] = y;
        }
        return out;
    }

    /** @returns {Array<number>} 原点在画面上的位置，单位。 */
    originScreen () {
        const o = this.originPoint();
        return this.project(o[0], o[1], [0, 0]);
    }

    /**
     * 这套图块集在这张地图里是第几个槽；还没用过就占一个。
     * @param {string} tilesetId 图块集 id。
     * @returns {number} 槽号；满了是 -1。
     */
    slotOf (tilesetId) {
        let slot = this.tilesets.indexOf(tilesetId);
        if (slot >= 0) return slot;
        slot = this.tilesets.indexOf(null);
        if (slot < 0) slot = this.tilesets.length;
        if (slot >= MAX_SLOTS) return -1;
        this.tilesets[slot] = tilesetId;
        this.revision++;
        return slot;
    }

    /**
     * @param {string} idOrName 层的 id 或名字。
     * @returns {?TileLayer} 层。
     */
    getLayer (idOrName) {
        const key = String(idOrName);
        return this.layers.find(layer => layer.id === key) || this.layers.find(layer => layer.name === key) || null;
    }

    /**
     * 加一个瓦片层，放在最上面。
     * @param {object} [options] {name, id, collide, …}。
     * @returns {TileLayer} 新的层。
     */
    addLayer (options = {}) {
        const used = this.layers.map(layer => layer.name);
        const layer = new TileLayer(options.id || uid(), StringUtil.unusedName(options.name || '图层', used));
        for (const key of ['visible', 'opacity', 'collide', 'above', 'locked', 'sort']) {
            if (key in options) layer[key] = options[key];
        }
        if ('receive' in options) layer.receive = receiveOf(options.receive);
        if ('cast' in options || 'shadow' in options) layer.cast = Boolean('cast' in options ? options.cast : options.shadow);
        if (Array.isArray(options.parallax)) layer.parallax = [finite(options.parallax[0], 1), finite(options.parallax[1], 1)];
        if (Array.isArray(options.tint)) layer.tint = options.tint.slice(0, 3);
        layer.setRelief(options);
        const at = typeof options.index === 'number' ? Math.max(0, Math.min(this.layers.length, options.index)) : this.layers.length;
        this.layers.splice(at, 0, layer);
        this.revision++;
        return layer;
    }

    toJSON () {
        const json = {
            id: this.id,
            name: this.name,
            tileWidth: this.tileWidth,
            tileHeight: this.tileHeight,
            cols: this.cols,
            rows: this.rows,
            tilesets: this.tilesets,
            layers: this.layers.map(layer => {
                const out = {id: layer.id, name: layer.name, kind: layer.kind};
                // 存档里的单位和界面、积木一样：不透明度、视差、受光都是百分比，颜色是 #rrggbb
                if (!layer.visible) out.visible = false;
                if (layer.opacity !== 1) out.opacity = percent(layer.opacity);
                if (layer.tint) out.tint = hexOf(layer.tint);
                if (!layer.collide) out.collide = false;
                if (layer.parallax[0] !== 1 || layer.parallax[1] !== 1) {
                    out.parallax = [percent(layer.parallax[0]), percent(layer.parallax[1])];
                }
                if (layer.height) out.height = layer.height;
                if (layer.side) out.side = layer.side;
                if (layer.reflect) out.reflect = layer.reflect;
                if (layer.above) out.above = layer.above;
                if (layer.locked) out.locked = true;
                if (layer.sort === 'row') out.sort = 'row';
                if (layer.receive !== 100) out.receive = layer.receive;
                if (layer.cast) out.cast = true;
                if (layer.auto) out.auto = {source: layer.auto.source, rules: layer.auto.rules};
                // 存的是编辑器里画的那一份；积木在运行时改的不写回作品
                const data = encodeLayer(layer);
                if (data) out.data = data;
                return out;
            })
        };
        if (this.origin) json.origin = this.origin;
        if (this.orientation !== 'ortho') json.orientation = this.orientation;
        if (this.diagonal) json.diagonal = true;
        if (Object.keys(this.props).length) json.props = this.props;
        if (this.markers.length) json.markers = this.markers.map(markerJson);
        return json;
    }

    /**
     * @param {object} json 存档里的一张地图。
     * @param {number} [version] 这份存档的版本；旧版（1）里不透明度、视差是倍数，染色是数组，挡光叫 shadow。
     * @returns {Tilemap} 地图。
     */
    static fromJSON (json, version = VERSION) {
        const map = new Tilemap(json || {});
        const old = version < 2;
        for (const item of (json && Array.isArray(json.layers) ? json.layers : [])) {
            if (!item || (item.kind && item.kind !== 'tiles')) continue;
            const layer = new TileLayer(item.id || uid(), item.name || '图层');
            if (item.visible === false) layer.visible = false;
            layer.opacity = clamp01(old ? finite(item.opacity, 1) : finite(item.opacity, 100) / 100);
            const tint = rgbaOf(item.tint);
            if (tint) layer.tint = tint.slice(0, 3);
            layer.collide = item.collide !== false;
            if (Array.isArray(item.parallax)) {
                const k = old ? 1 : 100;
                layer.parallax = [finite(item.parallax[0], k) / k, finite(item.parallax[1], k) / k];
            }
            layer.setRelief(item);
            if (typeof item.above === 'string') layer.above = item.above;
            layer.locked = Boolean(item.locked);
            if (item.sort === 'row') layer.sort = 'row';
            layer.receive = receiveOf(item.receive);
            layer.cast = Boolean(old ? item.shadow : item.cast);
            if (item.auto && item.auto.source && item.auto.rules) {
                layer.auto = {source: String(item.auto.source), rules: String(item.auto.rules)};
            }
            decodeLayer(layer, item.data);
            map.layers.push(layer);
        }
        return map;
    }
}

/**
 * 存档里的标签名单 → [{id, name}]。
 *   现在的写法  tags: [{id, name}]
 *   旧存档      flags: ['实心', '平台', '梯子', …]（头两个是内置的，位没变；后面的才是自己加的）
 * 旧的没有 id：按位置起一个定死的（old0、old1…），这样协作的两边、同一份旧档读两次，转出来的 id 一样。
 * @param {object} json 存档，或者协作里的 meta。
 * @returns {Array<{id: string, name: string}>} 名单。
 */
const tagsFromJson = json => {
    const out = [];
    const seen = new Set();
    const push = (id, name) => {
        id = String(id);
        name = String(name).trim();
        if (!name || seen.has(id) || out.length >= MAX_TAGS) return;
        seen.add(id);
        out.push({id, name});
    };
    if (Array.isArray(json.tags)) {
        json.tags.forEach((item, i) => {
            if (item && typeof item === 'object') push(item.id || `old${i}`, item.name);
            else if (typeof item === 'string') push(`old${i}`, item);
        });
    } else if (Array.isArray(json.flags)) {
        json.flags.slice(TAG_BASE).forEach((name, i) => push(`old${i}`, name));
    }
    return out;
};

/**
 * 一个角色名下的地图：几套瓦片集、几张地图、一份标签名单。挂在 `sprite.tilemap` 上，
 * 克隆体共用；每个克隆体各自记着自己现在显示哪一张（`target.currentTilemap`）。
 */
class TilemapStore {
    constructor () {
        /** @type {Array<Tileset>} */
        this.tilesets = [];
        /** @type {Array<Tilemap>} */
        this.maps = [];
        /**
         * 自己加的标签：[{id, name}]。瓦片上存的是 id；实心、平台两枚内置的不在这里。
         * 增删改名走 manager 的 addTag / renameTag / removeTag（它们会通知编辑器和协作）。
         * 直接改了这个数组要调 touchTags()：编好的掩码靠它作废。
         */
        this.tags = DEFAULT_TAGS.map(name => ({id: uid(), name}));
        /** 标签名单每变一次加一。 */
        this.tagRevision = 0;
        this._tagBits = null;
        /**
         * 图案：存下来的印章，{id, name, width, height, tiles, tilesetId}。tiles 是按行排的瓦片号，
         * 0 是这一格不画。
         */
        this.patterns = [];
        /** 规则集（规则式地形，见 rules.js）：[{id, name, tilesetId, rules}]。 */
        this.rulesets = [];
        /**
         * 逐格染色的调色板：[[r, g, b, a], …]，各 0–1。格子里的染色号 n 指的是第 n - 1 个（0 是不染），
         * 所以最多 127 种。只加不删 —— 删了后面的号就全错位了。
         */
        this.tints = [];
        /** 运行时积木临时加的颜色，接在 tints 后面，停止时丢掉。 */
        this.tintsRuntime = [];
        /** 调色板每改一次加一。 */
        this.tintRevision = 0;
        this._palette = null;
        this._paletteKey = '';
    }

    /**
     * 调色板给渲染器看的样子：128 个 rgba，第 0 个是白（不染）。
     * @returns {Float32Array} 512 个数。
     */
    palette () {
        const key = `${this.tintRevision}|${this.tints.length}|${this.tintsRuntime.length}`;
        if (this._palette && this._paletteKey === key) return this._palette;
        const out = this._palette || (this._palette = new Float32Array(MAX_TINTS * 4 + 4));
        out.fill(1);
        let at = 4;
        for (const list of [this.tints, this.tintsRuntime]) {
            for (const tint of list) {
                if (at >= out.length) break;
                out[at] = tint[0];
                out[at + 1] = tint[1];
                out[at + 2] = tint[2];
                out[at + 3] = typeof tint[3] === 'number' ? tint[3] : 1;
                at += 4;
            }
        }
        this._paletteKey = key;
        return out;
    }

    /**
     * 这种颜色是几号；没有就加一个。满了给最接近的那个。
     * @param {Array<number>} rgba 颜色，各 0–1。
     * @param {boolean} runtime 是不是运行时积木要的（停止后丢掉）。
     * @returns {number} 染色号；白色不透明是 0。
     */
    tintIndex (rgba, runtime) {
        const r = Math.max(0, Math.min(1, finite(rgba[0], 1)));
        const g = Math.max(0, Math.min(1, finite(rgba[1], 1)));
        const b = Math.max(0, Math.min(1, finite(rgba[2], 1)));
        const a = Math.max(0, Math.min(1, finite(rgba[3], 1)));
        if (r === 1 && g === 1 && b === 1 && a === 1) return 0;
        const eps = 1 / 510;
        let best = 0;
        let bestGap = Infinity;
        let index = 0;
        for (const list of [this.tints, this.tintsRuntime]) {
            for (const tint of list) {
                index++;
                const gap = Math.abs(tint[0] - r) + Math.abs(tint[1] - g) + Math.abs(tint[2] - b) +
                    Math.abs((typeof tint[3] === 'number' ? tint[3] : 1) - a);
                if (gap < eps * 4) return index;
                if (gap < bestGap) {
                    bestGap = gap;
                    best = index;
                }
            }
        }
        if (index >= MAX_TINTS) return best;
        (runtime ? this.tintsRuntime : this.tints).push([r, g, b, a]);
        this.tintRevision++;
        // 编辑器加的排在运行时的前面：运行着的时候加，运行时那些的号会往后挪，停止后就没有了
        return runtime ? index + 1 : this.tints.length;
    }

    getTileset (id) {
        const found = this.tilesets.find(tileset => tileset.id === id) || null;
        return found ? this.adopt(found) : null;
    }

    /**
     * @param {string|number} key 地图的 id、名字，或者第几张（从 1 起）。
     * @returns {number} 下标；找不到是 -1。
     */
    mapIndexOf (key) {
        const text = String(key);
        let index = this.maps.findIndex(map => map.id === text);
        if (index < 0) index = this.maps.findIndex(map => map.name === text);
        if (index < 0) {
            const n = Number(text);
            if (Number.isInteger(n) && n >= 1 && n <= this.maps.length) index = n - 1;
        }
        return index;
    }

    /**
     * 把一套瓦片集认到自己名下（标签的 id 要问名单才知道是第几位）。往 tilesets 里放的地方都要调。
     * @param {Tileset} tileset 瓦片集。
     * @returns {Tileset} 同一个。
     */
    adopt (tileset) {
        if (tileset && tileset.store !== this) {
            tileset.store = this;
            tileset._bits.clear();
        }
        return tileset;
    }

    /** 标签名单改过了（加、删、换次序）：编好的掩码全部作废。 */
    touchTags () {
        this._tagBits = null;
        this.tagRevision++;
        for (const tileset of this.tilesets) this.adopt(tileset)._bits.clear();
    }

    /**
     * @param {string} id 标签的 id。
     * @returns {number} 它在掩码里是第几位；没有这枚标签是 -1。
     */
    tagBitOfId (id) {
        if (!this._tagBits) {
            this._tagBits = new Map();
            this.tags.forEach((tag, index) => {
                if (index < MAX_TAGS) this._tagBits.set(tag.id, index + TAG_BASE);
            });
        }
        const bit = this._tagBits.get(id);
        return typeof bit === 'number' ? bit : -1;
    }

    /**
     * 按 id 或名字找一枚自己加的标签。
     * @param {string} key id 或名字。
     * @returns {?{id: string, name: string}} 没有是 null。
     */
    tagOf (key) {
        const text = String(key);
        return this.tags.find(tag => tag.id === text) || this.tags.find(tag => tag.name === text) || null;
    }

    /**
     * 标签 → 第几位。
     * @param {string} key 内置的键（'_solid_' / '_platform_'），或者自己加的标签的 id / 名字。
     * @returns {number} 位号；没有这个标签是 -1。
     */
    tagBit (key) {
        const builtin = BUILTIN_TAGS.indexOf(String(key));
        if (builtin >= 0) return builtin;
        const tag = this.tagOf(key);
        return tag ? this.tagBitOfId(tag.id) : -1;
    }

    /**
     * 标签 → 位掩码。
     * @param {string} key 内置的键，或者自己加的标签的 id / 名字。
     * @returns {number} 掩码；没有这个标签是 0。
     */
    tagMask (key) {
        const bit = this.tagBit(key);
        return bit >= 0 ? (1 << bit) >>> 0 : 0;
    }

    /**
     * 全部标签，内置的两枚在前。
     * @returns {Array<{key: string, id: ?string, name: ?string, bit: number, builtin: boolean}>}
     *     key 是积木下拉里的值：内置的是 '_solid_' / '_platform_'，自己加的是名字。
     */
    tagList () {
        const list = BUILTIN_TAGS.map((key, bit) => ({key, id: null, name: null, bit, builtin: true}));
        this.tags.forEach((tag, index) => {
            list.push({key: tag.name, id: tag.id, name: tag.name, bit: index + TAG_BASE, builtin: false});
        });
        return list;
    }

    /**
     * 这个名字能不能当一枚自己的标签。
     * @param {string} name 名字。
     * @param {string} [exceptId] 改名时自己那一枚的 id（和自己重名不算）。
     * @returns {boolean} 空的、和内置的键或它们显示的字撞了、已经有了都不行。
     */
    tagNameFree (name, exceptId) {
        const text = String(name).trim();
        // 下拉里不能出现两个「实心」：积木认的是内置那个
        if (!text || RESERVED_TAG_NAMES.includes(text.toLowerCase())) return false;
        const taken = this.tags.find(tag => tag.name === text);
        return !taken || taken.id === exceptId;
    }

    /**
     * 加一枚自己的标签。
     * @param {string} name 名字。
     * @param {string} [id] 指定 id（协作落别人加的、撤销删除时用）；不给就新起一个。
     * @returns {?{id: string, name: string}} 新标签；满了、重名、名字不能用是 null。
     */
    addTag (name, id) {
        name = String(name).trim();
        if (!this.tagNameFree(name) || this.tags.length >= MAX_TAGS) return null;
        if (id && this.tags.some(tag => tag.id === id)) return null;
        const tag = {id: id || uid(), name};
        this.tags.push(tag);
        this.touchTags();
        return tag;
    }

    /**
     * 一个格子的值对应哪套图块集的哪一块。
     * @param {Tilemap} map 地图。
     * @param {number} cell 格子的值。
     * @returns {?{tileset: Tileset, index: number}} 没有（空格子、图块集没了）是 null。
     */
    tileOf (map, cell) {
        if (!cell) return null;
        const tileset = this.getTileset(map.tilesets[(cell >>> SLOT_SHIFT) & SLOT_MASK]);
        return tileset ? {tileset, index: cell & INDEX_MASK} : null;
    }

    /**
     * 按名字（或号）在地图用到的图块集里找一块瓦片，拼成格子的值。
     * 没占过槽的图块集也找：用到时再给它一个槽。
     * @param {Tilemap} map 地图。
     * @param {string|number} name 瓦片的名字或号；空、'空'、0 是擦掉。
     * @returns {number} 格子的值；找不到是 -1。
     */
    cellFor (map, name) {
        const text = String(name).trim();
        if (text === '' || text === '0' || text === '_empty_' || text === '空') return 0;
        // 起了名字的优先；先找地图已经在用的图块集
        const ordered = map.tilesets.map(id => this.getTileset(id)).filter(Boolean);
        for (const tileset of this.tilesets) {
            if (!ordered.includes(tileset)) ordered.push(tileset);
        }
        for (const tileset of ordered) {
            if (!tileset._names) tileset.indexOf('');
            const index = tileset._names.get(text);
            if (index) {
                const slot = map.slotOf(tileset.id);
                return slot < 0 ? -1 : makeCell(index, slot);
            }
        }
        const number = Number(text);
        if (Number.isInteger(number) && number >= 1 && number <= INDEX_MASK && ordered.length) {
            const slot = map.slotOf(ordered[0].id);
            return slot < 0 ? -1 : makeCell(number, slot);
        }
        return -1;
    }

    toJSON () {
        const json = {
            v: VERSION,
            tags: this.tags.map(tag => ({id: tag.id, name: tag.name})),
            tilesets: this.tilesets.map(tileset => tileset.toJSON()),
            maps: this.maps.map(map => map.toJSON())
        };
        if (this.patterns.length) json.patterns = this.patterns;
        if (this.tints.length) json.tints = this.tints.map(hexOf);
        if (this.rulesets.length) json.rulesets = this.rulesets.map(rulesetJson);
        return json;
    }

    static fromJSON (json) {
        const store = new TilemapStore();
        if (!json || typeof json !== 'object') return store;
        const version = Number(json.v) >= 2 ? Number(json.v) : 1;
        store.tags = tagsFromJson(json);
        store._tagBits = null;
        // 旧存档的瓦片上是位掩码：照名单的次序换成标签 id
        const tagIds = store.tags.map(tag => tag.id);
        store.tilesets = (Array.isArray(json.tilesets) ? json.tilesets : [])
            .map(item => store.adopt(new Tileset(Object.assign({}, item, {tagIds}))));
        store.maps = (Array.isArray(json.maps) ? json.maps : []).map(item => Tilemap.fromJSON(item, version));
        for (const item of (Array.isArray(json.tints) ? json.tints.slice(0, MAX_TINTS) : [])) {
            // 读不懂的颜色也要占一个号：格子里的染色号是按位置数的
            store.tints.push(rgbaOf(item) || [1, 1, 1, 1]);
        }
        store.rulesets = (Array.isArray(json.rulesets) ? json.rulesets : []).filter(Boolean).map(makeRuleset);
        for (const item of (Array.isArray(json.patterns) ? json.patterns : [])) {
            if (!item || !Array.isArray(item.tiles) || !(item.width > 0 && item.height > 0)) continue;
            store.patterns.push({
                id: item.id || uid(), name: String(item.name || '图案'), width: Math.round(item.width),
                height: Math.round(item.height), tiles: item.tiles.map(n => Math.max(0, Math.round(Number(n) || 0))),
                tilesetId: item.tilesetId || null
            });
        }
        return store;
    }

    /**
     * 完整复制（复制角色用）：id 都换新的，引用跟着换。
     * @returns {TilemapStore} 副本。
     */
    clone () {
        const copy = TilemapStore.fromJSON(JSON.parse(JSON.stringify(this.toJSON())));
        // 标签的 id 不用换：两只角色各有各的名单，id 只在自己的名单里认
        const renamed = new Map();
        for (const tileset of copy.tilesets) {
            const id = uid();
            renamed.set(tileset.id, id);
            tileset.id = id;
        }
        // 地形连着的别的瓦片集也换成副本里的；地形自己的 id 不变
        const tilesetIds = new Map(renamed);
        for (const tileset of copy.tilesets) {
            for (const terrain of tileset.terrains) {
                if (terrain.joinWith && terrain.joinWith.length) {
                    terrain.joinWith = terrain.joinWith.map(id => tilesetIds.get(id) || id);
                }
            }
        }
        for (const pattern of copy.patterns) {
            pattern.id = uid();
            pattern.tilesetId = pattern.tilesetId ? renamed.get(pattern.tilesetId) || null : null;
        }
        for (const ruleset of copy.rulesets) {
            const id = uid();
            renamed.set(ruleset.id, id);
            ruleset.id = id;
            ruleset.tilesetId = ruleset.tilesetId ? renamed.get(ruleset.tilesetId) || null : null;
        }
        for (const map of copy.maps) {
            map.id = uid();
            map.tilesets = map.tilesets.map(id => (id ? renamed.get(id) || null : null));
            const layers = new Map();
            for (const layer of map.layers) {
                const id = uid();
                layers.set(layer.id, id);
                layer.id = id;
            }
            // 生成层指着的源层、规则集跟着换
            for (const layer of map.layers) {
                if (!layer.auto) continue;
                const source = layers.get(layer.auto.source);
                const rules = renamed.get(layer.auto.rules);
                layer.auto = source && rules ? {source, rules} : null;
            }
        }
        return copy;
    }
}

module.exports = {
    Tileset, Tilemap, TilemapStore, makeMarker, modernTile, tagsFromJson, hexOf, rgbaOf, receiveOf,
    BUILTIN_TAGS, COLLIDES, RESERVED_TAG_NAMES, TAG_BASE, MAX_TAGS, DEFAULT_TAGS, VERSION, MAX_SLOTS, MAX_TINTS
};
