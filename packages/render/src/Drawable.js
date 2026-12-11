const twgl = require('twgl.js');

const Rectangle = require('./Rectangle');
const RenderConstants = require('./RenderConstants');
const ShaderManager = require('./ShaderManager');
const Skin = require('./Skin');
const EffectTransform = require('./EffectTransform');
const log = require('./util/log');

/**
 * An internal workspace for calculating texture locations from world vectors
 * this is REUSED for memory conservation reasons
 * @type {twgl.v3}
 */
const __isTouchingPosition = twgl.v3.create();
const FLOATING_POINT_ERROR_ALLOWANCE = 1e-6;

/**
 * Convert a scratch space location into a texture space float.  Uses the
 * internal __isTouchingPosition as a return value, so this should be copied
 * if you ever need to get two local positions and store both.  Requires that
 * the drawable inverseMatrix is up to date.
 *
 * @param {Drawable} drawable The drawable to get the inverse matrix and uniforms from
 * @param {twgl.v3} vec [x,y] scratch space vector
 * @return {twgl.v3} [x,y] texture space float vector - transformed by effects and matrix
 */
/*
 * 变换数据的槽。
 *
 * 每个 drawable 的矩阵、位置、缩放、旋转中心偏移、皮肤缩放、旋转的正余弦放在一块共用的 Float32Array
 * 里，一个 drawable 占 SLOT 个数（两条缓存行）。原来它们是六七个各自分配的小数组，散在堆里：一万个
 * 克隆体每帧走一步、转一下、画一次，时间几乎都花在把这些小数组一个个从内存里捞出来上，算术本身不值钱。
 * 放进连续的槽以后，按 drawable 的先后挨个访问就是顺着内存往下读。
 *
 * - `_position`、`_scale`、`_uniforms.u_modelMatrix` 是指向槽的视图，外面的代码照旧读写它们；
 *   热路径直接按下标读写 `_t[_b + O_…]`，省掉视图对象那一次访问。
 * - 内存按 CHUNK_SLOTS 个槽一块地加，**已经分出去的块永远不搬**：物理引擎之类会长期拿着
 *   `u_modelMatrix` 的引用，搬了它们就读到一份不再更新的矩阵。
 * - 都是 32 位浮点，和原来那些 twgl 数组（Float32Array）取整完全一样。
 * - drawable 销毁时槽还回去，下一个新建的 drawable 接着用；销毁的 drawable 自己换到「墓地」那一个槽上
 *   （所有销毁了的 drawable 共用，见 __grave），还拿着它的地方往里写也不会写到新主人头上。
 */
const SLOT = 32;
const CHUNK_SLOTS = 1024;
const O_MATRIX = 0; // 16 个：模型矩阵（u_modelMatrix）
const O_POSITION = 16; // 3 个：位置（_position）
const O_SCALE = 19; // 3 个：缩放百分比（_scale）
const O_ADJUSTED = 22; // 2 个：旋转中心相对皮肤中心的偏移，已乘缩放
const O_SKIN_SCALE = 24; // 2 个：皮肤尺寸 × 缩放
const O_ROTATION = 26; // 2 个：旋转的 cos、sin
/*
 * 同一个槽号在另一块 Float64Array 里还有 SLOT64 个双精度数：方向、两个半径和算半径用的缩放 / 偏移。
 * 它们原来是 drawable 上的小数字段，V8 把这种字段各自装在一个小盒子里，读一次就多一次散着的内存访问；
 * 方向不能降成 32 位（比较和旋转都按原值算），所以单放一块。
 */
const SLOT64 = 8;
const D_DIRECTION = 0;
const D_QUAD_RADIUS = 1;
const D_HULL_RADIUS = 2;
const D_RADIUS_S0 = 3;
const D_RADIUS_S1 = 4;
const D_RADIUS_A0 = 5;
const D_RADIUS_A1 = 6;
const __slotChunks64 = [];
const __slotChunks = [];
const __freeSlots = [];
let __nextSlot = 0;

/*
 * 墓地：销毁了的 drawable 都换到这一个槽上，连同指向它的三个视图，一次分好、大家共用。
 * 原来是每销毁一个就 slice 出两块私有拷贝、再切三个视图 —— 五个类型数组，粒子特效每帧删几十个克隆体，
 * 光这一步一个就要好几微秒，还都是要回收的垃圾。销毁时把自己最后的值抄进墓地，所以销毁之后马上读
 * 还是自己的值；再销毁一个就被盖掉 —— 销毁以后本来就不该再用（见 dispose 的说明）。
 */
const __grave = new Float32Array(SLOT);
const __grave64 = new Float64Array(SLOT64);
const __graveMatrix = __grave.subarray(O_MATRIX, O_MATRIX + 16);
const __gravePosition = __grave.subarray(O_POSITION, O_POSITION + 3);
const __graveScale = __grave.subarray(O_SCALE, O_SCALE + 3);

/**
 * 分一个槽，填好初始值（单位矩阵、位置 0、缩放 100）。
 * @returns {{slot: number, chunk: Float32Array, base: number, chunk64: Float64Array, base64: number}}
 *     槽号、所在的块、块内起点，以及双精度那一块和起点。
 */
const allocTransformSlot = () => {
    const slot = __freeSlots.length > 0 ? __freeSlots.pop() : __nextSlot++;
    const chunkIndex = Math.floor(slot / CHUNK_SLOTS);
    while (__slotChunks.length <= chunkIndex) {
        __slotChunks.push(new Float32Array(SLOT * CHUNK_SLOTS));
        __slotChunks64.push(new Float64Array(SLOT64 * CHUNK_SLOTS));
    }
    const chunk = __slotChunks[chunkIndex];
    const chunk64 = __slotChunks64[chunkIndex];
    const base64 = (slot % CHUNK_SLOTS) * SLOT64;
    chunk64.fill(0, base64, base64 + SLOT64);
    chunk64[base64 + D_DIRECTION] = 90;
    chunk64[base64 + D_QUAD_RADIUS] = -1;
    chunk64[base64 + D_HULL_RADIUS] = -1;
    const base = (slot % CHUNK_SLOTS) * SLOT;
    chunk.fill(0, base, base + SLOT);
    chunk[base + O_MATRIX] = 1;
    chunk[base + O_MATRIX + 5] = 1;
    chunk[base + O_MATRIX + 10] = 1;
    chunk[base + O_MATRIX + 15] = 1;
    chunk[base + O_SCALE] = 100;
    chunk[base + O_SCALE + 1] = 100;
    chunk[base + O_ROTATION] = 1;
    return {slot, chunk, base, chunk64, base64};
};

/**
 * 凸包点换算到纹理坐标（和 _getTransformedHullPoints 第一步同一个算式、同样 fround），扁平存放。
 * 同一张造型的克隆体共用同一个凸包数组（RenderWebGL._getConvexHullPointsForDrawable），这里按
 * 凸包数组和皮肤尺寸记住结果，一万个克隆体读的是同一块小内存。
 * @type {WeakMap<Array, {w: number, h: number, norm: Float64Array}>}
 */
const __normalizedHulls = new WeakMap();
const normalizedHull = (points, sw, sh) => {
    const known = __normalizedHulls.get(points);
    if (known && known.w === sw && known.h === sh) return known.norm;
    const halfXPixel = 1 / sw / 2;
    const halfYPixel = 1 / sh / 2;
    const norm = new Float64Array(points.length * 2);
    for (let i = 0; i < points.length; i++) {
        const point = points[i];
        norm[2 * i] = Math.fround(0.5 + (-point[0] / sw) - halfXPixel);
        norm[(2 * i) + 1] = Math.fround((point[1] / sh) - 0.5 + halfYPixel);
    }
    __normalizedHulls.set(points, {w: sw, h: sh, norm});
    return norm;
};

/**
 * 凸包按方向分档的伸展表：旋转角每 1° 一档，每档四个数——凸包相对位置往左、右、下、上最远伸到哪，
 * 已经放宽到这一档里任何角度都不会超出（一个离旋转中心 R 远的点，角度变 Δ 时坐标最多变 R·Δ）。
 * 只和凸包、缩放、旋转中心有关，同一张造型、同样大小的克隆体共用一张：按凸包换算后的那份数组记，
 * 里面再按缩放和旋转中心分。
 * @type {WeakMap<Float64Array, Map<string, Float64Array>>}
 */
const __hullExtents = new WeakMap();
const EXTENT_BUCKETS = 360;
const hullExtentsOf = (norm, s0, s1, a0, a1, radius) => {
    let byKey = __hullExtents.get(norm);
    if (!byKey) {
        byKey = new Map();
        __hullExtents.set(norm, byKey);
    }
    const key = `${s0},${s1},${a0},${a1}`;
    let table = byKey.get(key);
    if (table) return table;
    table = new Float64Array(EXTENT_BUCKETS * 4);
    // 这一档里角度变化带来的最大偏移，再加 1 个单位盖住 32 位浮点的取整
    const margin = (radius * Math.PI / 180) + 1;
    const n = norm.length / 2;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        xs[i] = (s0 * norm[2 * i]) + a0;
        ys[i] = (s1 * norm[(2 * i) + 1]) + a1;
    }
    for (let b = 0; b < EXTENT_BUCKETS; b++) {
        const rot = b * Math.PI / 180;
        const c = Math.cos(rot);
        const sn = Math.sin(rot);
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        // 和 _calculateTransform 一样：x = c·X − s·Y，y = s·X + c·Y
        for (let i = 0; i < n; i++) {
            const x = (c * xs[i]) - (sn * ys[i]);
            const y = (sn * xs[i]) + (c * ys[i]);
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
        table[b * 4] = minX - margin;
        table[(b * 4) + 1] = maxX + margin;
        table[(b * 4) + 2] = minY - margin;
        table[(b * 4) + 3] = maxY + margin;
    }
    byKey.set(key, table);
    return table;
};

const getLocalPosition = (drawable, vec) => {
    // Transfrom from world coordinates to Drawable coordinates.
    const localPosition = __isTouchingPosition;
    const v0 = vec[0];
    const v1 = vec[1];
    const m = drawable._inverseMatrix;
    // var v2 = v[2];
    const d = (v0 * m[3]) + (v1 * m[7]) + m[15];
    // The RenderWebGL quad flips the texture's X axis. So rendered bottom
    // left is 1, 0 and the top right is 0, 1. Flip the X axis so
    // localPosition matches that transformation.
    localPosition[0] = 0.5 - (((v0 * m[0]) + (v1 * m[4]) + m[12]) / d);
    localPosition[1] = (((v0 * m[1]) + (v1 * m[5]) + m[13]) / d) + 0.5;
    // Fix floating point issues near 0. Filed https://github.com/LLK/scratch-render/issues/688 that
    // they're happening in the first place.
    // TODO: Check if this can be removed after render pull 479 is merged
    if (Math.abs(localPosition[0]) < FLOATING_POINT_ERROR_ALLOWANCE) localPosition[0] = 0;
    if (Math.abs(localPosition[1]) < FLOATING_POINT_ERROR_ALLOWANCE) localPosition[1] = 0;
    // Apply texture effect transform if the localPosition is within the drawable's space,
    // and any effects are currently active.
    // 只有 mosaic / pixelate / whirl / fisheye 会真的把像素挪位置；ghost / color / brightness
    // 在几何上是恒等变换。原来这里看的是 enabledEffects，于是一个开了 ghost 的角色
    // （作品里极其常见）每个采样点都要白付一次 transformPoint：函数调用 + v3.copy +
    // getUniforms()，而它算出来的坐标和输入一模一样。改看 enabledShapeEffects。
    if (drawable.enabledShapeEffects !== 0 &&
        (localPosition[0] >= 0 && localPosition[0] < 1) &&
        (localPosition[1] >= 0 && localPosition[1] < 1)) {

        EffectTransform.transformPoint(drawable, localPosition, localPosition);
    }
    return localPosition;
};

const capitalizeFirstLetter = string => {
    if (!string) return string;
    return string.charAt(0).toUpperCase() + string.slice(1);
};

class Drawable {
    /**
     * An object which can be drawn by the renderer.
     * @todo double-buffer all rendering state (position, skin, effects, etc.)
     * @param {!int} id - This Drawable's unique ID.
     * @param {!RenderWebGL} renderer - The renderer that created this Drawable
     * @constructor
     */
    constructor (id, renderer) {
        /** @type {!int} */
        this._id = id;
        this._renderer = renderer;
        // 在这里先占好位置：构造之后才加上的字段 V8 放在对象外另一块存储里，读一次多一次内存访问，
        // 而皮肤是每画一次、每碰一次都要读的（皮肤由 skin 的 setter 设，见下面）。
        this._skin = null;

        // 变换数据的槽，见文件开头 allocTransformSlot 上面的说明。
        const {slot, chunk, base, chunk64, base64} = allocTransformSlot();
        this._slot = slot;
        this._t = chunk;
        this._b = base;
        this._d = chunk64;
        this._db = base64;

        /**
         * The uniforms to be used by the vertex and pixel shaders.
         * Some of these are used by other parts of the renderer as well.
         * @type {Object.<string,*>}
         * @private
         */
        this._uniforms = {
            /**
             * The model matrix, to concat with projection at draw time.
             * @type {module:twgl/m4.Mat4}
             */
            u_modelMatrix: chunk.subarray(base + O_MATRIX, base + O_MATRIX + 16),

            /**
             * The color to use in the silhouette draw mode.
             * @type {Array<number>}
             */
            u_silhouetteColor: Drawable.color4fFromID(this._id)
        };

        // Effect values are uniforms too
        const numEffects = ShaderManager.EFFECTS.length;
        for (let index = 0; index < numEffects; ++index) {
            const effectName = ShaderManager.EFFECTS[index];
            const effectInfo = ShaderManager.EFFECT_INFO[effectName];
            const converter = effectInfo.converter;
            this._uniforms[effectInfo.uniformName] = converter(0);
        }

        this._position = chunk.subarray(base + O_POSITION, base + O_POSITION + 3);
        this._scale = chunk.subarray(base + O_SCALE, base + O_SCALE + 3);
        this._transformDirty = true;
        this._rotationTransformDirty = true;
        this._rotationCenterDirty = true;
        /**
         * 旋转中心相对造型自身旋转中心的偏移（「将旋转中心偏移设为 x y」）。
         * 舞台单位、100% 大小下，x 向右 y 向上。换造型、换皮肤都不清零 —— 它属于角色，
         * 不属于造型。
         * @type {Array<number>}
         */
        this._rotationCenterOffset = [0, 0];
        this._skinScaleDirty = true;
        this._inverseMatrix = twgl.m4.identity();
        this._inverseTransformDirty = true;
        this._visible = true;

        /** A bitmask identifying which effects are currently in use.
         * @readonly
         * @type {int} */
        this.enabledEffects = 0;

        /** `enabledEffects` 里会改变形状的那几位（ShaderManager.EFFECT_SHAPE_CHANGES_MASK）。
         * 预先算好，省得碰撞检测的每个像素都去与一次。
         * @readonly
         * @type {int} */
        this.enabledShapeEffects = 0;

        /** @todo move convex hull functionality, maybe bounds functionality overall, to Skin classes */
        this._convexHullPoints = null;
        this._convexHullDirty = true;

        // The precise bounding box will be from the transformed convex hull points,
        // so initialize the array of transformed hull points in setConvexHullPoints.
        // Initializing it once per convex hull recalculation avoids unnecessary creation of twgl.v3 objects.
        this._transformedHullPoints = null;
        this._transformedHullDirty = true;

        // getBounds 的结果，和变换后的凸包点同进同退（凸包点脏了它就脏）。
        this._boundsLeft = 0;
        this._boundsRight = 0;
        this._boundsTop = 0;
        this._boundsBottom = 0;
        this._boundsDirty = true;
        // 凸包点换算到纹理坐标之后的样子（扁平的 x, y, x, y…），按凸包和皮肤尺寸共用，见 normalizedHull。
        this._hullNorm = null;
        this._hullNormSource = null;
        this._hullNormW = 0;
        this._hullNormH = 0;
        // 离自己的位置最远伸出去多远（造型方框 / 凸包两种），和方向无关，见 _radiusKeyValid。
        // _radiusStale：_calculateTransform 重算过缩放或旋转中心，两个半径要跟着重算。
        this._radiusStale = true;
        this._hullRadiusPoints = null;
        /** 这个凸包的按方向分档伸展表（见 hullExtentsOf），和 _hullRadiusPoints 同进同退 */
        this._hullExtents = null;

        // ---------------------------------------------------------- 碰撞检测的代次与缓存
        //
        // 碰撞查询里有两样东西值得记住：这个 drawable 取整后的包围盒（候选预筛每次
        // 都要重算一遍），以及整条 `isTouchingDrawables` 查询的答案。两样都只有在这个
        // drawable **真的变了**之后才作废，所以给它一个单调递增的代次；一切会改变
        // 「它占哪块地方 / 哪些像素算实心」的入口都 `_collisionGen++`。
        //
        // 代次必须是每个 drawable 各一份：剪影是按皮肤共享的（800 个克隆体一张），
        // 把状态挂在共享对象上，一个克隆体动一下就会污染其余 799 个。
        //
        // 代次本身存在 `_cgen`，`_collisionGen` 是取值器 / 设值器：每一次 `++` 顺手告诉渲染器的空间网格
        // 「这个 drawable 的包围盒可能变了」（见 SpatialGrid）。网格没建时只多一次属性读取。
        this._cgen = 1;
        /** 在空间网格里的条目；不在网格里是 null。见 SpatialGrid。 */
        this._sgEntry = null;
        /** 已经在空间网格的脏表里了，同一轮不用再记。 */
        this._sgQueued = false;
        /** 上一次算出来的取整包围盒，以及算它时的代次。@type {?Rectangle} */
        this._collisionBounds = null;
        this._collisionBoundsGen = 0;
        /** 算那个包围盒时用的投影凸包数组。扩展会把它整个换掉，换了就不能再信缓存。 */
        this._collisionBoundsHull = null;
        /** `isTouchingDrawables` 的结果备忘录，结构见 RenderWebGL 的 `__memoValid`。 */
        this._touchMemo = null;

        this._skinWasAltered = this._skinWasAltered.bind(this);

        this.isTouching = this._isTouchingNever;

        // tw: implement high quality render

        // gandi: use for layer management
        this._layerIndex = 0;
        /**
         * 所属图层文件夹
         * @type {LayerFolder}
         */
        this._layerFolder = null;

        this.enabledExtraEffect = 0;
        // key: effectName, value: uniforms
        this.extraEffectUniforms = {};

        /**
         * 跟着这个 drawable 走的那些（地图第二层起的各层跟着角色本体）：位置、方向、大小、
         * 显示隐藏、特效照抄。没有就是 null，渲染器的 updateDrawable* 只多一次比较。
         * 见 tilemap/TilemapRenderer.js 的 follow。
         * @type {?Array<Drawable>}
         */
        this._followers = null;
        /** 它在跟谁。 @type {?Drawable} */
        this._leader = null;
        /**
         * 在哪个离屏组（被当造型看着的后台场景，见 RenderWebGL.createOffstageGroup）；null 是在主绘制表里。
         * @type {?string}
         */
        this._offstageKey = null;
    }

    /**
     * 舞台坐标的一点落在这个 drawable 的皮肤上哪里（0..1，左上是 0, 0），按当前矩阵和改形状的特效算。
     * 调用方先 updateMatrix()。
     * @param {Array<number>} vec 舞台坐标 [x, y, ...]。
     * @param {Array<number>} dst 放结果。
     * @returns {Array<number>} dst。
     */
    localPositionOf (vec, dst) {
        const local = getLocalPosition(this, vec);
        dst[0] = local[0];
        dst[1] = local[1];
        return dst;
    }

    /**
     * Dispose of this Drawable. Do not use it after calling this method.
     */
    dispose () {
        // Use the setter: disconnect events
        this.skin = null;
        if (this._slot >= 0) {
            // 槽还回去之前换到墓地上：销毁以后还有人拿着这个 drawable 写位置的话，
            // 不能写进下一个接手这个槽的 drawable 里。
            const t = this._t;
            const b = this._b;
            for (let i = 0; i < SLOT; i++) __grave[i] = t[b + i];
            const d = this._d;
            const db = this._db;
            for (let i = 0; i < SLOT64; i++) __grave64[i] = d[db + i];
            __freeSlots.push(this._slot);
            this._slot = -1;
            this._t = __grave;
            this._b = 0;
            this._d = __grave64;
            this._db = 0;
            this._uniforms.u_modelMatrix = __graveMatrix;
            this._position = __gravePosition;
            this._scale = __graveScale;
        }
        // 从所属folder移除
        if (this._layerFolder) {
            this._layerFolder.remove(this._id);
        }
    }

    /**
     * Mark this Drawable's transform as dirty.
     * It will be recalculated next time it's needed.
     */
    setTransformDirty () {
        this._transformDirty = true;
        this._inverseTransformDirty = true;
        this._transformedHullDirty = true;
        this._boundsDirty = true;
        // 位置 / 方向 / 缩放 / 皮肤内容一变，包围盒和碰撞答案都不作数了。
        this._collisionGen++;
    }

    /**
     * 碰撞代次（见构造函数里「碰撞检测的代次与缓存」）。读写照旧，`_collisionGen++` 照旧可用。
     * @type {number}
     */
    get _collisionGen () {
        return this._cgen;
    }

    set _collisionGen (gen) {
        this._cgen = gen;
        // 包围盒可能变了：记进空间网格的脏表，下一次问句之前重新落格。同一轮只记一次。
        if (this._sgQueued) return;
        const grid = this._renderer._spatialGrid;
        if (grid) grid.markDirty(this);
    }

    /**
     * 方向住在双精度槽里（见文件开头），外面读写 `_direction` 的代码照旧可用。
     * @type {number}
     */
    get _direction () {
        return this._d[this._db + D_DIRECTION];
    }

    set _direction (direction) {
        this._d[this._db + D_DIRECTION] = direction;
    }

    /**
     * @returns {number} The ID for this Drawable.
     */
    get id () {
        return this._id;
    }

    /**
     * @returns {Skin} the current skin for this Drawable.
     */
    get skin () {
        return this._skin;
    }

    /**
     * @param {Skin} newSkin - A new Skin for this Drawable.
     */
    set skin (newSkin) {
        if (this._skin !== newSkin) {
            if (this._skin) {
                // A skin keeps the drawables showing it in a set (see Skin._alteredDrawables); one that does not
                // is listened to as before.
                if (this._skin._alteredDrawables) {
                    this._skin._alteredDrawables.delete(this);
                } else {
                    this._skin.removeListener(Skin.Events.WasAltered, this._skinWasAltered);
                }
            }
            this._skin = newSkin;
            if (this._skin) {
                if (this._skin._alteredDrawables) {
                    this._skin._alteredDrawables.add(this);
                } else {
                    this._skin.addListener(Skin.Events.WasAltered, this._skinWasAltered);
                }
                // Something is about to be drawn with it, so whatever the skin
                // was putting off can start now; see Skin.prepare.
                this._skin.prepare();
            }
            this._skinWasAltered();
        }
    }

    /**
     * @returns {Array<number>} the current scaling percentages applied to this Drawable. [100,100] is normal size.
     */
    get scale () {
        const t = this._t;
        const i = this._b + O_SCALE;
        return [t[i], t[i + 1]];
    }

    /**
     * @returns {object.<string, *>} the shader uniforms to be used when rendering this Drawable.
     */
    getUniforms () {
        if (this._transformDirty) {
            this._calculateTransform();
        }
        return this._uniforms;
    }

    /**
     * @returns {boolean} whether this Drawable is visible.
     */
    getVisible () {
        return this._visible;
    }

    /**
     * Update the position if it is different. Marks the transform as dirty.
     *
     * 坐标原样用，不取整。原版 Scratch（以及 TurboWarp 关掉「高清」时）会把它四舍五入
     * 到整数舞台单位再画，于是每帧走 0.4 步的角色是一格一格跳的。取整省下的那点开销在
     * 今天没有意义，跳动却一眼看得见，所以这里不再提供「取整」这一档。
     * @param {Array.<number>} position A new position.
     */
    updatePosition (position) {
        const t = this._t;
        const i = this._b + O_POSITION;
        if (t[i] !== position[0] ||
            t[i + 1] !== position[1]) {
            t[i] = position[0];
            t[i + 1] = position[1];
            this._renderer.dirty = true;
            this.setTransformDirty();
        }
    }

    /**
     * Update the direction if it is different. Marks the transform as dirty.
     * @param {number} direction A new direction.
     */
    updateDirection (direction) {
        const d = this._d;
        const i = this._db + D_DIRECTION;
        if (d[i] !== direction) {
            d[i] = direction;
            this._renderer.dirty = true;
            this._rotationTransformDirty = true;
            this.setTransformDirty();
        }
    }

    /**
     * Update the scale if it is different. Marks the transform as dirty.
     * @param {Array.<number>} scale A new scale.
     */
    updateScale (scale) {
        const t = this._t;
        const i = this._b + O_SCALE;
        if (t[i] !== scale[0] ||
            t[i + 1] !== scale[1]) {
            t[i] = scale[0];
            t[i + 1] = scale[1];
            this._renderer.dirty = true;
            this._rotationCenterDirty = true;
            this._skinScaleDirty = true;
            this.setTransformDirty();
        }
    }

    /**
     * Update the rotation center offset if it is different. Marks the transform as dirty.
     *
     * 碰撞、边界、凸包都从同一个变换推出来，所以只要中心算对，别处不用管。
     * @param {Array.<number>} offset [x, y]，舞台单位，y 向上。
     */
    updateRotationCenterOffset (offset) {
        if (this._rotationCenterOffset[0] !== offset[0] ||
            this._rotationCenterOffset[1] !== offset[1]) {
            this._rotationCenterOffset[0] = offset[0];
            this._rotationCenterOffset[1] = offset[1];
            this._renderer.dirty = true;
            this._rotationCenterDirty = true;
            this.setTransformDirty();
        }
    }

    /**
     * Update visibility if it is different. Marks the convex hull as dirty.
     * @param {boolean} visible A new visibility state.
     */
    updateVisible (visible) {
        if (this._visible !== visible) {
            this._visible = visible;
            this._renderer.dirty = true;
            this.setConvexHullDirty();
        }
    }

    /**
     * Update an effect. Marks the convex hull as dirty if the effect changes shape.
     * @param {string} effectName The name of the effect.
     * @param {number} rawValue A new effect value.
     */
    updateEffect (effectName, rawValue) {
        this._renderer.dirty = true;
        const effectInfo = ShaderManager.EFFECT_INFO[effectName];
        if (rawValue) {
            this.enabledEffects |= effectInfo.mask;
        } else {
            this.enabledEffects &= ~effectInfo.mask;
        }
        this.enabledShapeEffects = this.enabledEffects & ShaderManager.EFFECT_SHAPE_CHANGES_MASK;
        // 不改变形状的特效也要作废备忘录：`useNearest` 按 enabledEffects 在
        // nearest / linear 两种取样之间切，那是两套语义，答案会变。
        this._collisionGen++;
        const converter = effectInfo.converter;
        this._uniforms[effectInfo.uniformName] = converter(rawValue);
        if (effectInfo.shapeChanges) {
            this.setConvexHullDirty();
        }
    }

    /**
     * Update an extra effect.
     * @param {string} effectName The name of the effect.
     * @param {object.<string,*>|undefined} uniforms A new effect value. if undefined, the effect will be disabled.
     */
    updateExtraEffect (effectName, uniforms) {
        const effectInfo = ShaderManager.EXTRA_EFFECT_INFO[effectName];
        if (!effectInfo) {
            log.warn(`Unknown extra effect: ${effectName}`);
            return;
        }
        this._renderer.dirty = true;
        this._collisionGen++;
        if (uniforms) {
            this.enabledExtraEffect |= effectInfo.mask;
            this.extraEffectUniforms[effectName] = uniforms;
        } else {
            this.enabledExtraEffect &= ~effectInfo.mask;
            delete this.extraEffectUniforms[effectName];
        }
        if (effectInfo.shapeChanges) {
            this.setConvexHullDirty();
        }
    }

    clearExtraEffects () {
        this._renderer.dirty = true;
        this._collisionGen++;
        this.enabledExtraEffect = 0;
        this.extraEffectUniforms = {};
    }

    hasExtraEffect (effectName) {
        const effectInfo = ShaderManager.EXTRA_EFFECT_INFO[effectName];
        if (!effectInfo) {
            log.warn(`Unknown extra effect: ${effectName}`);
            return false;
        }
        return (this.enabledExtraEffect & effectInfo.mask) !== 0;
    }

    injectExtraEffectUniforms (uniforms) {
        for (const effectName in this.extraEffectUniforms) {
            const uniform = this.extraEffectUniforms[effectName] || {};
            for (const key in uniform) {
                // Convert the uniforms to the format expected by the shader
                const newKey = `u_${effectName}${capitalizeFirstLetter(key)}`;
                uniforms[newKey] = uniform[key];
            }
        }
    }

    /**
     * Update the position, direction, scale, or effect properties of this Drawable.
     * @deprecated Use specific update* methods instead.
     * @param {object.<string,*>} properties The new property values to set.
     */
    updateProperties (properties) {
        if ('position' in properties) {
            this.updatePosition(properties.position);
        }
        if ('direction' in properties) {
            this.updateDirection(properties.direction);
        }
        if ('scale' in properties) {
            this.updateScale(properties.scale);
        }
        if ('visible' in properties) {
            this.updateVisible(properties.visible);
        }
        const numEffects = ShaderManager.EFFECTS.length;
        for (let index = 0; index < numEffects; ++index) {
            const effectName = ShaderManager.EFFECTS[index];
            if (effectName in properties) {
                this.updateEffect(effectName, properties[effectName]);
            }
        }
    }

    /**
     * Calculate the transform to use when rendering this Drawable.
     * @private
     */
    _calculateTransform () {
        // 槽里的数都是 32 位浮点：先写进去、再从槽里读回来用，取整和原来那几个 Float32Array 一模一样。
        const t = this._t;
        const b = this._b;
        if (this._rotationTransformDirty) {
            const rotation = (270 - this._d[this._db + D_DIRECTION]) * Math.PI / 180;
            // 原来是一个 4×4 的旋转矩阵，真正会变的只有 [0] [1] [4] [5]，也就是 cos、sin、-sin、cos。
            t[b + O_ROTATION] = Math.cos(rotation);
            t[b + O_ROTATION + 1] = Math.sin(rotation);
            this._rotationTransformDirty = false;
        }

        // Adjust rotation center relative to the skin.
        if (this._rotationCenterDirty && this.skin !== null) {
            // Locally assign rotationCenter and skinSize to keep from having
            // the Skin getter properties called twice while locally assigning
            // their components for readability.
            const rotationCenter = this.skin.rotationCenter;
            const skinSize = this.skin.size;
            // 皮肤坐标 y 向下，偏移按舞台的 y 向上给，所以 y 是减
            const center0 = rotationCenter[0] + this._rotationCenterOffset[0];
            const center1 = rotationCenter[1] - this._rotationCenterOffset[1];
            const skinSize0 = skinSize[0];
            const skinSize1 = skinSize[1];
            const scale0 = t[b + O_SCALE];
            const scale1 = t[b + O_SCALE + 1];

            t[b + O_ADJUSTED] = (center0 - (skinSize0 / 2)) * scale0 / 100;
            t[b + O_ADJUSTED + 1] = ((center1 - (skinSize1 / 2)) * scale1 / 100) * -1;
            this._radiusStale = true;

            this._rotationCenterDirty = false;
        }

        if (this._skinScaleDirty && this.skin !== null) {
            // Locally assign skinSize to keep from having the Skin getter
            // properties called twice.
            const skinSize = this.skin.size;
            t[b + O_SKIN_SCALE] = skinSize[0] * t[b + O_SCALE] / 100;
            t[b + O_SKIN_SCALE + 1] = skinSize[1] * t[b + O_SCALE + 1] / 100;
            this._radiusStale = true;

            this._skinScaleDirty = false;
        }

        // twgl version of the following in function work.
        // twgl.m4.identity(modelMatrix);
        // twgl.m4.translate(modelMatrix, this._position, modelMatrix);
        // twgl.m4.multiply(modelMatrix, rotationMatrix, modelMatrix);
        // twgl.m4.translate(modelMatrix, rotationAdjusted, modelMatrix);
        // twgl.m4.scale(modelMatrix, scaledSize, modelMatrix);

        // Drawable configures a 3D matrix for drawing in WebGL, but most values
        // will never be set because the inputs are on the X and Y position axis
        // and the Z rotation axis. Drawable can bring the work inside
        // _calculateTransform and greatly reduce the ammount of math and array
        // assignments needed.

        const scale0 = t[b + O_SKIN_SCALE];
        const scale1 = t[b + O_SKIN_SCALE + 1];
        const rotation00 = t[b + O_ROTATION];
        const rotation01 = t[b + O_ROTATION + 1];
        const rotation10 = -rotation01;
        const rotation11 = rotation00;
        const adjusted0 = t[b + O_ADJUSTED];
        const adjusted1 = t[b + O_ADJUSTED + 1];
        const position0 = t[b + O_POSITION];
        const position1 = t[b + O_POSITION + 1];

        // Commented assignments show what the values are when the matrix was
        // instantiated. Those values will never change so they do not need to
        // be reassigned.
        const m = b + O_MATRIX;
        t[m] = scale0 * rotation00;
        t[m + 1] = scale0 * rotation01;
        // [2] [3] = 0
        t[m + 4] = scale1 * rotation10;
        t[m + 5] = scale1 * rotation11;
        // [6] [7] [8] [9] = 0, [10] = 1, [11] = 0
        t[m + 12] = (rotation00 * adjusted0) + (rotation10 * adjusted1) + position0;
        t[m + 13] = (rotation01 * adjusted0) + (rotation11 * adjusted1) + position1;
        // [14] = 0, [15] = 1

        this._transformDirty = false;
    }

    /**
     * Whether the Drawable needs convex hull points provided by the renderer.
     * @return {boolean} True when no convex hull known, or it's dirty.
     */
    needsConvexHullPoints () {
        return !this._convexHullPoints || this._convexHullDirty || this._convexHullPoints.length === 0;
    }

    /**
     * Set the convex hull to be dirty.
     * Do this whenever the Drawable's shape has possibly changed.
     */
    setConvexHullDirty () {
        this._convexHullDirty = true;
        // 可见性、改变形状的特效、皮肤换图都从这儿过；凸包一脏，getFastBounds 会从
        // 紧包围盒退回 AABB，包围盒本身就变了。
        this._collisionGen++;
    }

    /**
     * Set the convex hull points for the Drawable.
     * @param {Array<Array<number>>} points Convex hull points, as [[x, y], ...]
     */
    setConvexHullPoints (points) {
        this._convexHullPoints = points;
        this._convexHullDirty = false;

        // Re-create the "transformed hull points" array.
        // We only do this when the hull points change to avoid unnecessary allocations and GC.
        this._transformedHullPoints = [];
        for (let i = 0; i < points.length; i++) {
            this._transformedHullPoints.push(twgl.v3.create());
        }
        this._transformedHullDirty = true;
        this._boundsDirty = true;
        // 凸包刚算出来：getFastBounds 从此返回紧包围盒而不是 AABB，两者不一样。
        this._collisionGen++;
    }

    /**
     * @function
     * @name isTouching
     * Check if the world position touches the skin.
     * The caller is responsible for ensuring this drawable's inverse matrix & its skin's silhouette are up-to-date.
     * @see updateCPURenderAttributes
     * @param {twgl.v3} vec World coordinate vector.
     * @return {boolean} True if the world position touches the skin.
     */

    // `updateCPURenderAttributes` sets this Drawable instance's `isTouching` method
    // to one of the following three functions:
    // If this drawable has no skin, set it to `_isTouchingNever`.
    // Otherwise, if this drawable uses nearest-neighbor scaling at its current scale, set it to `_isTouchingNearest`.
    // Otherwise, set it to `_isTouchingLinear`.
    // This allows several checks to be moved from the `isTouching` function to `updateCPURenderAttributes`.

    // eslint-disable-next-line no-unused-vars
    _isTouchingNever (vec) {
        return false;
    }

    _isTouchingNearest (vec) {
        return this.skin.isTouchingNearest(getLocalPosition(this, vec));
    }

    _isTouchingLinear (vec) {
        return this.skin.isTouchingLinear(getLocalPosition(this, vec));
    }

    /**
     * Get the precise bounds for a Drawable.
     * This function applies the transform matrix to the known convex hull,
     * and then finds the minimum box along the axes.
     * Before calling this, ensure the renderer has updated convex hull points.
     * @param {?Rectangle} result optional destination for bounds calculation
     * @return {!Rectangle} Bounds for a tight box around the Drawable.
     */
    getBounds (result) {
        if (this.needsConvexHullPoints()) {
            throw new Error('Needs updated convex hull points before bounds calculation.');
        }
        if (this._transformDirty) {
            this._calculateTransform();
        }
        result = result || new Rectangle();
        if (!this._boundsDirty) {
            result.left = this._boundsLeft;
            result.right = this._boundsRight;
            result.top = this._boundsTop;
            result.bottom = this._boundsBottom;
            return result;
        }
        if (this._transformedHullDirty) {
            this._boundsFromHull(result);
        } else {
            result.initFromPointsAABB(this._transformedHullPoints);
        }
        this._boundsLeft = result.left;
        this._boundsRight = result.right;
        this._boundsTop = result.top;
        this._boundsBottom = result.bottom;
        this._boundsDirty = false;
        return result;
    }

    /**
     * 凸包点换算到纹理坐标之后的样子，按凸包和皮肤尺寸共用（normalizedHull）。调用前凸包必须是新的。
     * @returns {Float64Array} 扁平的 x, y, x, y…
     * @private
     */
    _currentHullNorm () {
        const skinSize = this.skin.size;
        const sw = skinSize[0];
        const sh = skinSize[1];
        const points = this._convexHullPoints;
        if (this._hullNormSource !== points || this._hullNormW !== sw || this._hullNormH !== sh) {
            this._hullNorm = normalizedHull(points, sw, sh);
            this._hullNormSource = points;
            this._hullNormW = sw;
            this._hullNormH = sh;
        }
        return this._hullNorm;
    }

    /**
     * 半径缓存还作不作数；不作数就按现在的缩放和旋转中心重算造型方框那个半径。
     *
     * 世界坐标 = 位置 + 旋转 ·（旋转中心偏移 + 缩放 · 纹理坐标），旋转不改长度，所以「离位置
     * 最远多远」只和缩放、旋转中心、形状有关，和方向、位置都无关。一万个克隆体每帧转一下
     * 方向、走一步的时候，靠它就能不算矩阵、不变换凸包，直接认定「离舞台边缘还远着」。
     * 缩放和旋转中心是 _calculateTransform 顺手算的，它们还脏着就答不上来；算过一次以后由它置
     * _radiusStale，这里平时只读 drawable 自己的几个字段（每帧问一万次，多碰两个数组都看得出来）。
     * @returns {boolean} 能不能用。
     * @private
     */
    _radiusKeyValid () {
        if (this._rotationCenterDirty || this._skinScaleDirty || this.skin === null) return false;
        if (this._radiusStale) this._updateQuadRadius();
        return true;
    }

    /**
     * 按槽里现在的缩放和旋转中心重算造型方框的半径（_radiusKeyValid 的冷路径，拆出来好让它被内联）。
     * @private
     */
    _updateQuadRadius () {
        this._radiusStale = false;
        const t = this._t;
        const b = this._b;
        const s0 = t[b + O_SKIN_SCALE];
        const s1 = t[b + O_SKIN_SCALE + 1];
        const a0 = t[b + O_ADJUSTED];
        const a1 = t[b + O_ADJUSTED + 1];
        const d = this._d;
        const db = this._db;
        d[db + D_RADIUS_S0] = s0;
        d[db + D_RADIUS_S1] = s1;
        d[db + D_RADIUS_A0] = a0;
        d[db + D_RADIUS_A1] = a1;
        // 方框四个角是纹理坐标 (±0.5, ±0.5)，两个轴各自挑和偏移同号的那个角最远。
        const dx = (Math.abs(s0) / 2) + Math.abs(a0);
        const dy = (Math.abs(s1) / 2) + Math.abs(a1);
        d[db + D_QUAD_RADIUS] = Math.sqrt((dx * dx) + (dy * dy));
        this._hullRadiusPoints = null;
        this._hullExtents = null;
    }

    /**
     * 造型方框（getAABB 量的那个）离位置最远多远；答不上来是 -1。
     * @returns {number} 舞台单位。
     */
    getQuadRadius () {
        return this._radiusKeyValid() ? this._d[this._db + D_QUAD_RADIUS] : -1;
    }

    /**
     * 能不能不算包围盒就断定：凸包（getBounds 量的那个）整个严格落在这个范围里面。
     * 只在有把握时答 true；凸包还没有、缩放刚变过这类答不上来的时候一律 false，调用方照旧量。
     * 留了 1 个单位的余量，盖住 getBounds 按 32 位浮点取整的误差。
     * @param {number} left 左边界。
     * @param {number} right 右边界。
     * @param {number} bottom 下边界。
     * @param {number} top 上边界。
     * @returns {boolean} 一定在里面。
     */
    isSurelyInside (left, right, bottom, top) {
        if (this._convexHullDirty || !this._radiusKeyValid()) return false;
        // 凸包换了、皮肤换了都会换一个点数组（或者置 _radiusStale），所以按数组本身记。
        const points = this._convexHullPoints;
        if (this._hullRadiusPoints !== points) {
            if (!points || points.length === 0) return false;
            this._updateHullRadius(points);
        }
        const r = this._d[this._db + D_HULL_RADIUS] + 1;
        const x = this._t[this._b + O_POSITION];
        const y = this._t[this._b + O_POSITION + 1];
        if (x - r > left && x + r < right && y - r > bottom && y + r < top) return true;
        // 离边近的：按此刻的方向查凸包最远伸到哪。一万个克隆体挤在舞台上时有三成走到这里，
        // 真正碰到边的只有其中两成，其余的不用再变换一遍凸包。
        const ext = this._hullExtents;
        if (ext === null) return false;
        let deg = (270 - this._d[this._db + D_DIRECTION]) % 360;
        if (deg < 0) deg += 360;
        let b = Math.floor(deg);
        if (b >= EXTENT_BUCKETS) b = 0;
        const i = b * 4;
        return x + ext[i] > left && x + ext[i + 1] < right && y + ext[i + 2] > bottom && y + ext[i + 3] < top;
    }

    /**
     * 重算凸包离位置最远多远（isSurelyInside 的冷路径，拆出来好让它被内联）。
     * @param {Array<Array<number>>} points 现在的凸包。
     * @private
     */
    _updateHullRadius (points) {
        const norm = this._currentHullNorm();
        const d = this._d;
        const db = this._db;
        const s0 = d[db + D_RADIUS_S0];
        const s1 = d[db + D_RADIUS_S1];
        const a0 = d[db + D_RADIUS_A0];
        const a1 = d[db + D_RADIUS_A1];
        let max = 0;
        for (let i = 0; i < norm.length; i += 2) {
            const x = (s0 * norm[i]) + a0;
            const y = (s1 * norm[i + 1]) + a1;
            const dist = (x * x) + (y * y);
            if (dist > max) max = dist;
        }
        d[db + D_HULL_RADIUS] = Math.sqrt(max);
        this._hullRadiusPoints = points;
        this._hullExtents = hullExtentsOf(norm, s0, s1, a0, a1, Math.sqrt(max));
    }

    /**
     * 直接边变换边取最大最小，不写回变换后的凸包点。「碰到边缘就反弹」让每个在动的角色每帧
     * 都走到这里，一万个克隆体时原来的写法（每次新建两个矩阵、逐点经 twgl 变换、每点四次除法）
     * 占了一帧将近一半。
     *
     * 算术和原来 _getTransformedHullPoints + initFromPointsAABB 逐位相同：
     * - 点换算到纹理坐标那一步只和凸包、皮肤尺寸有关，按凸包共用一份（normalizedHull），
     *   取值和原来存进 Float32Array 时一样 fround 过；
     * - 矩阵乘上的 ortho(-1, 1, -1, 1, -1, 1) 只翻转 z，点的 z 是 0；
     * - 原来要除以 w，而我们的模型矩阵最后一行恒为 (0, 0, 0, 1)，w 恒为 1，x / 1 就是 x，
     *   这时省掉除法；最后一行不是这样（有人换过矩阵）就照原样除。
     * 凸包点留着脏，要用的人（气泡定位、碰撞）照旧从 _getTransformedHullPoints 拿。
     * @param {!Rectangle} result 写到这里
     * @private
     */
    _boundsFromHull (result) {
        const norm = this._currentHullNorm();
        const fround = Math.fround;
        const m = this._t;
        const o = this._b + O_MATRIX;
        const m0 = m[o];
        const m1 = m[o + 1];
        const m3 = m[o + 3];
        const m4 = m[o + 4];
        const m5 = m[o + 5];
        const m7 = m[o + 7];
        const m12 = m[o + 12];
        const m13 = m[o + 13];
        const m15 = m[o + 15];
        let left = Infinity;
        let right = -Infinity;
        let top = -Infinity;
        let bottom = Infinity;
        if (m3 === 0 && m7 === 0 && m15 === 1) {
            for (let i = 0; i < norm.length; i += 2) {
                const v0 = norm[i];
                const v1 = norm[i + 1];
                const x = fround((v0 * m0) + (v1 * m4) + m12);
                const y = fround((v0 * m1) + (v1 * m5) + m13);
                if (x < left) left = x;
                if (x > right) right = x;
                if (y > top) top = y;
                if (y < bottom) bottom = y;
            }
        } else {
            for (let i = 0; i < norm.length; i += 2) {
                const v0 = norm[i];
                const v1 = norm[i + 1];
                const d = (v0 * m3) + (v1 * m7) + m15;
                const x = fround(((v0 * m0) + (v1 * m4) + m12) / d);
                const y = fround(((v0 * m1) + (v1 * m5) + m13) / d);
                if (x < left) left = x;
                if (x > right) right = x;
                if (y > top) top = y;
                if (y < bottom) bottom = y;
            }
        }
        result.left = left;
        result.right = right;
        result.top = top;
        result.bottom = bottom;
    }

    /**
     * Get the precise bounds for the upper 8px slice of the Drawable.
     * Used for calculating where to position a text bubble.
     * Before calling this, ensure the renderer has updated convex hull points.
     * @param {?Rectangle} result optional destination for bounds calculation
     * @return {!Rectangle} Bounds for a tight box around a slice of the Drawable.
     */
    getBoundsForBubble (result) {
        if (this.needsConvexHullPoints()) {
            throw new Error('Needs updated convex hull points before bubble bounds calculation.');
        }
        if (this._transformDirty) {
            this._calculateTransform();
        }
        const slice = 8; // px, how tall the top slice to measure should be.
        const transformedHullPoints = this._getTransformedHullPoints();
        const maxY = Math.max.apply(null, transformedHullPoints.map(p => p[1]));
        const filteredHullPoints = transformedHullPoints.filter(p => p[1] > maxY - slice);
        // Search through filtered points to generate box on axes.
        result = result || new Rectangle();
        result.initFromPointsAABB(filteredHullPoints);
        return result;
    }

    /**
     * Get the rough axis-aligned bounding box for the Drawable.
     * Calculated by transforming the skin's bounds.
     * Note that this is less precise than the box returned by `getBounds`,
     * which is tightly snapped to account for a Drawable's transparent regions.
     * `getAABB` returns a much less accurate bounding box, but will be much
     * faster to calculate so may be desired for quick checks/optimizations.
     * @param {?Rectangle} result optional destination for bounds calculation
     * @return {!Rectangle} Rough axis-aligned bounding box for Drawable.
     */
    getAABB (result) {
        if (this._transformDirty) {
            this._calculateTransform();
        }
        const tm = this._uniforms.u_modelMatrix;
        result = result || new Rectangle();
        result.initFromModelMatrix(tm);
        return result;
    }

    /**
     * Return the best Drawable bounds possible without performing graphics queries.
     * I.e., returns the tight bounding box when the convex hull points are already
     * known, but otherwise return the rough AABB of the Drawable.
     * @param {?Rectangle} result optional destination for bounds calculation
     * @return {!Rectangle} Bounds for the Drawable.
     */
    getFastBounds (result) {
        if (!this.needsConvexHullPoints()) {
            return this.getBounds(result);
        }
        return this.getAABB(result);
    }

    /**
     * Transform all the convex hull points by the current Drawable's
     * transform. This allows us to skip recalculating the convex hull
     * for many Drawable updates, including translation, rotation, scaling.
     * @return {!Array.<!Array.number>} Array of glPoints which are Array<x, y>
     * @private
     */
    _getTransformedHullPoints () {
        if (!this._transformedHullDirty) {
            return this._transformedHullPoints;
        }

        const projection = twgl.m4.ortho(-1, 1, -1, 1, -1, 1);
        const skinSize = this.skin.size;
        const halfXPixel = 1 / skinSize[0] / 2;
        const halfYPixel = 1 / skinSize[1] / 2;
        const tm = twgl.m4.multiply(this._uniforms.u_modelMatrix, projection);
        for (let i = 0; i < this._convexHullPoints.length; i++) {
            const point = this._convexHullPoints[i];
            const dstPoint = this._transformedHullPoints[i];

            dstPoint[0] = 0.5 + (-point[0] / skinSize[0]) - halfXPixel;
            dstPoint[1] = (point[1] / skinSize[1]) - 0.5 + halfYPixel;
            twgl.m4.transformPoint(tm, dstPoint, dstPoint);
        }

        this._transformedHullDirty = false;

        return this._transformedHullPoints;
    }

    /**
     * Update the transform matrix and calculate it's inverse for collision
     * and local texture position purposes.
     */
    updateMatrix () {
        if (this._transformDirty) {
            this._calculateTransform();
        }
        // Get the inverse of the model matrix or update it.
        if (this._inverseTransformDirty) {
            const inverse = this._inverseMatrix;
            twgl.m4.copy(this._uniforms.u_modelMatrix, inverse);
            // The normal matrix uses a z scaling of 0 causing model[10] to be
            // 0. Getting a 4x4 inverse is impossible without a scaling in x, y,
            // and z.
            inverse[10] = 1;
            twgl.m4.inverse(inverse, inverse);
            this._inverseTransformDirty = false;
        }
    }

    /**
     * Update everything necessary to render this drawable on the CPU.
     */
    updateCPURenderAttributes () {
        this.updateMatrix();
        // CPU rendering always occurs at the "native" size, so no need to scale up this._scale
        if (this.skin) {
            this.skin.updateSilhouette(this._scale);

            if (this.skin.useNearest(this._scale, this)) {
                this.isTouching = this._isTouchingNearest;
            } else {
                this.isTouching = this._isTouchingLinear;
            }
        } else {
            log.warn(`Could not find skin for drawable with id: ${this._id}`);

            this.isTouching = this._isTouchingNever;
        }
    }

    /**
     * Respond to an internal change in the current Skin.
     * @private
     */
    _skinWasAltered () {
        this._renderer.dirty = true;
        this._rotationCenterDirty = true;
        this._skinScaleDirty = true;
        this.setConvexHullDirty();
        this.setTransformDirty();
    }

    /**
     * Calculate a color to represent the given ID number. At least one component of
     * the resulting color will be non-zero if the ID is not RenderConstants.ID_NONE.
     * @param {int} id The ID to convert.
     * @returns {Array<number>} An array of [r,g,b,a], each component in the range [0,1].
     */
    static color4fFromID (id) {
        id -= RenderConstants.ID_NONE;
        const r = ((id >> 0) & 255) / 255.0;
        const g = ((id >> 8) & 255) / 255.0;
        const b = ((id >> 16) & 255) / 255.0;
        return [r, g, b, 1.0];
    }

    /**
     * Calculate the ID number represented by the given color. If all components of
     * the color are zero, the result will be RenderConstants.ID_NONE; otherwise the result
     * will be a valid ID.
     * @param {int} r The red value of the color, in the range [0,255].
     * @param {int} g The green value of the color, in the range [0,255].
     * @param {int} b The blue value of the color, in the range [0,255].
     * @returns {int} The ID represented by that color.
     */
    static color3bToID (r, g, b) {
        let id;
        id = (r & 255) << 0;
        id |= (g & 255) << 8;
        id |= (b & 255) << 16;
        return id + RenderConstants.ID_NONE;
    }

    /**
     * Sample a color from a drawable's texture.
     * The caller is responsible for ensuring this drawable's inverse matrix & its skin's silhouette are up-to-date.
     * @see updateCPURenderAttributes
     * @param {twgl.v3} vec The scratch space [x,y] vector
     * @param {Drawable} drawable The drawable to sample the texture from
     * @param {Uint8ClampedArray} dst The "color4b" representation of the texture at point.
     * @param {number} [effectMask] A bitmask for which effects to use. Optional.
     * @returns {Uint8ClampedArray} The dst object filled with the color4b
     */
    static sampleColor4b (vec, drawable, dst, effectMask) {
        const localPosition = getLocalPosition(drawable, vec);
        if (localPosition[0] < 0 || localPosition[1] < 0 ||
            localPosition[0] > 1 || localPosition[1] > 1) {
            dst[0] = 0;
            dst[1] = 0;
            dst[2] = 0;
            dst[3] = 0;
            return dst;
        }

        const textColor =
            // commenting out to only use nearest for now
            // drawable.skin.useNearest(drawable._scale, drawable) ?
            drawable.skin._silhouette.colorAtNearest(localPosition, dst);
        // : drawable.skin._silhouette.colorAtLinear(localPosition, dst);

        if (drawable.enabledEffects === 0) return textColor;
        return EffectTransform.transformColor(drawable, textColor, effectMask);
    }
}

/**
 * 变换槽里几样东西的下标（相对 drawable._b），给渲染器的批量绘制直接读，见文件开头的说明。
 * @type {{MATRIX: number, POSITION: number, SCALE: number}}
 */
Drawable.SLOT_OFFSETS = Object.freeze({MATRIX: O_MATRIX, POSITION: O_POSITION, SCALE: O_SCALE});

module.exports = Drawable;
