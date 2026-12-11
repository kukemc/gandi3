/**
 * @fileoverview
 * 渲染器全局的空间网格：「谁可能和这块地方挨着」。
 *
 * 为什么要有它：`touching sprite?`、`pick`、`touching color?` 的候选筛选原来都是线性扫——
 * 每颗子弹（克隆体）问一次「碰到敌人?」，就把敌人的全部克隆体逐个过一遍包围盒。弹幕 / 射击 /
 * 塔防这类作品是 N 颗子弹 × M 个敌人，每帧 O(N·M)。网格让每次问句只看自己周围那几格里的东西。
 *
 * 结构：均匀格子 + 哈希（格子坐标哈希到一张定长的桶表里）。用哈希而不是「舞台那么大的一块格子」，
 * 是因为镜头类扩展会把角色放到离舞台几千上万的地方，夹到边上那一圈会让边格挤满；哈希没有边界。
 * 量过松散四叉树：这里的东西绝大多数同样大小、每帧都动，四叉树每次重新落位要从根走下来，
 * 而均匀格子只在跨格时才动，一帧动一万个也只是比较几个整数。
 *
 * 桶里存的是条目的整数句柄（`Int32Array`），每个条目记着自己在每个所占格子里的下标（反向索引），
 * 所以离开一个格子是 O(1) 的「拿最后一个补上」。
 *
 * ---------------------------------------------------------------------------
 * 正确性只靠一条：**条目记下的包围盒 ⊇ 碰撞代码此刻会量出来的包围盒**（`getFastBounds` 取整之后）。
 *
 * - 记的是造型方框（`getAABB`，模型矩阵的外接框），再往外放 PAD 个单位。凸包包围盒的点都在
 *   造型方框里面（凸包点是皮肤像素坐标，换算后落在 ±0.5 之内），`snapToInt` 最多往外扩 1，
 *   PAD 盖住这两样再加上 32 位浮点的取整。
 * - 这个包围盒什么时候会变：位置 / 方向 / 缩放 / 旋转中心 / 皮肤 / 凸包 / 可见性 / 特效——
 *   全都经过 `drawable._collisionGen` 那个代次（见 Drawable），而代次的写入口挂了钩子
 *   （`_collisionGen` 是个设值器），一写就把这个 drawable 记进「脏表」，下一次问句之前重新落格。
 * - 下面几种不进格子，放进「总是检查」表，每次问句都原样过一遍：
 *     - 方法被扩展换过的（物理软体、点粒子表面换掉了 `getFastBounds` / `updateCPURenderAttributes`
 *       这一串，包围盒跟着网格形变走，不经过任何代次）；
 *     - 开了改变形状的特效（鱼眼、漩涡、像素化、马赛克）或额外特效（九宫格、平铺……）的；
 *     - 有 `customizedProjection` 的（固定在屏幕上的角色，画面坐标和碰撞坐标不是一套）；
 *     - 包围盒太大（占的格子超过 MAX_SPAN）或者不是有限数的。
 * - 离屏组（被当造型看着的后台场景）的 drawable 不进主网格，也不进「总是检查」表：主画面的
 *   pick 和「碰到颜色」看不见它们。调用方自己给了候选表的问句（VM 的「碰到角色」）里它们原样通过。
 * - 每一帧第一次问句时把登记过的全部对一遍（代次、方法有没有被换、还在不在），兜住「扩展在两次
 *   问句之间换了方法、没碰任何代次」这种情况。
 *
 * 网格是**懒建**的：没有人问碰撞的作品里它是 null，`_collisionGen` 的设值器只多一次属性读取。
 * 脏表攒得太长（建了网格之后很久没人问）就整个扔掉，下次有人问再重建。
 * ---------------------------------------------------------------------------
 */
const Drawable = require('./Drawable');
const Rectangle = require('./Rectangle');

/** 格子边长（舞台单位）。子弹 / 敌人一般 15–60，64 时一个角色多半只占 1–4 格。 */
const CELL = 64;
/** 桶表大小（2 的幂）。哈希冲突只会多看几个条目，不会漏。 */
const TABLE_BITS = 12;
const TABLE_SIZE = 1 << TABLE_BITS;
/** 一个条目最多占几格；再大就放进「总是检查」表。 */
const MAX_SPAN = 64;
/** 一次问句最多走几格；再大就直接把所有格子里的条目过一遍。 */
const QUERY_MAX_SPAN = 256;
/** 包围盒往外放的余量（舞台单位），见文件开头。 */
const PAD = 2;

const MODE_NONE = 0;
/** 在格子里。 */
const MODE_GRID = 1;
/** 「总是检查」：每次问句都原样过一遍。 */
const MODE_ALWAYS = 2;
/** 离屏组里的：主画面的问句看不见它；调用方给了候选表时原样通过。 */
const MODE_OFF = 3;

// 模块装载那一刻的原装方法。连原型一起被换掉（扩展改 Drawable.prototype）也认得出来。
const P = Drawable.prototype;
const STOCK_FAST_BOUNDS = P.getFastBounds;
const STOCK_AABB = P.getAABB;
const STOCK_BOUNDS = P.getBounds;
const STOCK_NEEDS_HULL = P.needsConvexHullPoints;
const STOCK_CPU = P.updateCPURenderAttributes;
const STOCK_TRANSFORM = P._calculateTransform;
const STOCK_FROM_HULL = P._boundsFromHull;

/**
 * 包围盒相关的方法是不是原装的。物理软体 / 点粒子表面会在实例上换掉它们，换掉之后包围盒跟着
 * 外部数据走，网格记不住。
 * @param {Drawable} d drawable。
 * @returns {boolean} 都是原装的。
 */
const isStock = d => d.getFastBounds === STOCK_FAST_BOUNDS &&
    d.getAABB === STOCK_AABB &&
    d.getBounds === STOCK_BOUNDS &&
    d.needsConvexHullPoints === STOCK_NEEDS_HULL &&
    d.updateCPURenderAttributes === STOCK_CPU &&
    d._calculateTransform === STOCK_TRANSFORM &&
    d._boundsFromHull === STOCK_FROM_HULL;

/**
 * 格子坐标 → 桶号。格子坐标可以是任意整数（负的、很大的），两边算法一样就不会漏。
 * @param {number} cx 格子列。
 * @param {number} cy 格子行。
 * @returns {number} 桶号。
 */
const bucketOf = (cx, cy) => (Math.imul(cx, 0x9E3779B1) ^ Math.imul(cy, 0x85EBCA77)) >>> (32 - TABLE_BITS);

class Entry {
    /**
     * @param {Drawable} d drawable。
     * @param {number} handle 句柄。
     */
    constructor (d, handle) {
        this.d = d;
        this.id = d._id;
        this.handle = handle;
        this.mode = MODE_NONE;
        /** 落格时的代次；每帧对一遍，对不上就重新落格。 */
        this.gen = 0;
        this.stock = true;
        this.custom = false;
        /** 落格时的投影凸包数组：扩展整个换掉它（不经过代次）时，这个条目不能再拿来跳过。 */
        this.hull = null;
        /** 最近一次被哪次问句判为「挨着」。 */
        this.stamp = 0;
        // 放宽过的包围盒
        this.l = 0;
        this.r = 0;
        this.b = 0;
        this.t = 0;
        // 占的格子范围
        this.cx0 = 0;
        this.cy0 = 0;
        this.cx1 = -1;
        this.cy1 = -1;
        /** 反向索引：第 k 个所占格子里，自己在那个桶的第几位。 */
        this.pos = null;
        /** 在「总是检查」表里的下标。 */
        this.alwaysAt = -1;
    }
}

class SpatialGrid {
    /**
     * @param {RenderWebGL} renderer 渲染器。
     */
    constructor (renderer) {
        this.renderer = renderer;
        /** 句柄 → 条目；空出来的句柄是 null，之后复用。 @type {Array<?Entry>} */
        this.entries = [];
        this.freeHandles = [];
        this.live = 0;
        /** 在主绘制表里的条目数（格子 + 总是检查）。和 `_drawList.length` 对账用。 */
        this.onCount = 0;
        this.disposed = false;
        /** 脏表。 @type {Array<Drawable>} */
        this.queue = [];
        /** 每次有 drawable 记脏就 +1：问句中途有东西变了，调用方据此改走线性路径。 */
        this.version = 0;
        this.stamp = 0;
        /** 每个桶：句柄、以及它是那个条目的第几个所占格子。 @type {Array<?Int32Array>} */
        this.items = new Array(TABLE_SIZE).fill(null);
        this.kidx = new Array(TABLE_SIZE).fill(null);
        this.counts = new Int32Array(TABLE_SIZE);
        /** 「总是检查」表。 @type {Array<Entry>} */
        this.always = [];
        this.sweptFrame = NaN;
        this._rect = new Rectangle();
        /** 探针读这几个数判断这一层值不值，产品代码不读。 */
        this.stats = {queries: 0, visited: 0, near: 0, flushed: 0, sweeps: 0, rebuilds: 0};
    }

    /**
     * 把一个 drawable 记脏。`Drawable` 的 `_collisionGen` 设值器调这里。
     * @param {Drawable} d drawable。
     */
    markDirty (d) {
        d._sgQueued = true;
        this.queue.push(d);
        this.version++;
        // 建了网格却很久没人问（或者一帧里建删了极多的克隆体）：脏表无限长下去就是内存泄漏
        // （删掉的 drawable 被它拽着）。整个扔掉，下次有人问再重建，重建是 O(活着的个数)。
        if (this.queue.length > 8192 && this.queue.length > (this.live + 1024) * 4 && !this.disposed) {
            this.renderer._dropSpatialGrid();
        }
    }

    /** 拆掉：把挂在 drawable 上的东西都摘干净。 */
    dispose () {
        for (const e of this.entries) {
            if (e !== null && e.d._sgEntry === e) e.d._sgEntry = null;
        }
        for (const d of this.queue) d._sgQueued = false;
        this.entries.length = 0;
        this.freeHandles.length = 0;
        this.queue.length = 0;
        this.always.length = 0;
        this.counts.fill(0);
        this.live = 0;
        this.onCount = 0;
        this.disposed = true;
    }

    /**
     * 从头建：主绘制表和每个离屏组里的 drawable 全部登记。
     */
    rebuild () {
        this.stats.rebuilds++;
        const r = this.renderer;
        const all = r._allDrawables;
        // 直接进脏表，不走 markDirty：那里「脏表太长就整个扔掉」的保护在从头建的时候不该生效
        const add = id => {
            const d = all[id];
            if (d && !d._sgQueued) {
                d._sgQueued = true;
                this.queue.push(d);
            }
        };
        const list = r._drawList;
        for (let i = 0; i < list.length; i++) add(list[i]);
        if (r._offstage) {
            for (const group of r._offstage.values()) {
                for (let i = 0; i < group.list.length; i++) add(group.list[i]);
            }
        }
        this.flush();
    }

    /**
     * 问句之前调：每帧第一次时对一遍账，然后把脏表落格。
     */
    sync () {
        const frame = this.renderer._collisionFrame;
        if (frame !== this.sweptFrame) {
            this.sweptFrame = frame;
            this.sweep();
        }
        if (this.queue.length !== 0) this.flush();
    }

    /**
     * 对账：代次、方法有没有被换、还在不在。不经过代次的变化（扩展直接换方法）最迟在这里被发现。
     */
    sweep () {
        this.stats.sweeps++;
        const all = this.renderer._allDrawables;
        const entries = this.entries;
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            if (e === null) continue;
            const d = e.d;
            if (d._sgQueued) continue;
            if (all[e.id] !== d || d._cgen !== e.gen || isStock(d) !== e.stock ||
                (d._offstageKey !== null) !== (e.mode === MODE_OFF) ||
                Boolean(d.customizedProjection) !== e.custom || d._transformedHullPoints !== e.hull) {
                this.markDirty(d);
            }
        }
    }

    /** 把脏表里的逐个重新落格。 */
    flush () {
        const queue = this.queue;
        // 落格本身可能让别的 drawable 记脏（getAABB 不会，但扩展换过的方法什么都可能做）：按下标走，
        // 中途加进来的也会被处理。
        for (let i = 0; i < queue.length; i++) {
            const d = queue[i];
            d._sgQueued = false;
            this._place(d);
        }
        this.stats.flushed += queue.length;
        queue.length = 0;
    }

    /**
     * 按 drawable 现在的样子决定它在哪（格子 / 总是检查 / 离屏 / 已删除），并落进去。
     * @param {Drawable} d drawable。
     * @private
     */
    _place (d) {
        const all = this.renderer._allDrawables;
        let e = d._sgEntry;
        if (all[d._id] !== d) {
            // 删掉了（或者根本不是渲染器里的，比如物理建的那个只用来采样的 drawable）
            if (e !== null && e !== undefined) this._remove(e);
            return;
        }
        if (e === null || e === undefined) e = this._add(d);
        e.gen = d._cgen;
        e.stock = isStock(d);
        e.custom = Boolean(d.customizedProjection);
        e.hull = d._transformedHullPoints;
        if (d._offstageKey !== null) {
            this._setMode(e, MODE_OFF);
            return;
        }
        // 文字气泡不参与「碰到」（_candidatesTouching 跳过它）、画笔层不参与点选；它们一般铺满或挂在角色
        // 头上，放进格子只会把格子塞满。不过它们照样可能出现在调用方给的候选表里，所以放「总是检查」。
        // 没有皮肤的（刚建、还没穿造型）也一样：包围盒还不作数。
        const skin = d._skin;
        if (skin === null || skin.isBubble || typeof skin.setView === 'function') {
            this._setMode(e, MODE_ALWAYS);
            return;
        }
        if (!e.stock || d.customizedProjection || d.enabledShapeEffects !== 0 || d.enabledExtraEffect !== 0) {
            this._setMode(e, MODE_ALWAYS);
            return;
        }
        const box = d.getAABB(this._rect);
        const l = box.left - PAD;
        const r = box.right + PAD;
        const b = box.bottom - PAD;
        const t = box.top + PAD;
        if (!(l <= r && b <= t && Number.isFinite(l) && Number.isFinite(r) && Number.isFinite(b) && Number.isFinite(t))) {
            this._setMode(e, MODE_ALWAYS);
            return;
        }
        const cx0 = Math.floor(l / CELL);
        const cx1 = Math.floor(r / CELL);
        const cy0 = Math.floor(b / CELL);
        const cy1 = Math.floor(t / CELL);
        if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > MAX_SPAN) {
            this._setMode(e, MODE_ALWAYS);
            return;
        }
        e.l = l;
        e.r = r;
        e.b = b;
        e.t = t;
        if (e.mode === MODE_GRID && e.cx0 === cx0 && e.cx1 === cx1 && e.cy0 === cy0 && e.cy1 === cy1) return;
        this._setMode(e, MODE_NONE);
        e.cx0 = cx0;
        e.cx1 = cx1;
        e.cy0 = cy0;
        e.cy1 = cy1;
        this._insertCells(e);
        e.mode = MODE_GRID;
        this.onCount++;
    }

    /**
     * @param {Drawable} d drawable。
     * @returns {Entry} 新条目。
     * @private
     */
    _add (d) {
        const handle = this.freeHandles.length > 0 ? this.freeHandles.pop() : this.entries.length;
        const e = new Entry(d, handle);
        this.entries[handle] = e;
        d._sgEntry = e;
        this.live++;
        return e;
    }

    /**
     * @param {Entry} e 条目。
     * @private
     */
    _remove (e) {
        this._setMode(e, MODE_NONE);
        if (e.d._sgEntry === e) e.d._sgEntry = null;
        this.entries[e.handle] = null;
        this.freeHandles.push(e.handle);
        this.live--;
    }

    /**
     * 换模式：先从原来那里摘下来。进格子的那一种由调用方自己插（要先定好格子范围）。
     * @param {Entry} e 条目。
     * @param {number} mode 新模式。
     * @private
     */
    _setMode (e, mode) {
        if (e.mode === mode && mode !== MODE_GRID) return;
        if (e.mode === MODE_GRID) this._removeCells(e);
        else if (e.mode === MODE_ALWAYS) this._removeAlways(e);
        if (e.mode === MODE_GRID || e.mode === MODE_ALWAYS) this.onCount--;
        if (mode === MODE_GRID || mode === MODE_ALWAYS) this.onCount++;
        e.mode = mode;
        if (mode === MODE_ALWAYS) {
            e.alwaysAt = this.always.length;
            this.always.push(e);
        }
    }

    /**
     * @param {Entry} e 条目。
     * @private
     */
    _removeAlways (e) {
        const list = this.always;
        const at = e.alwaysAt;
        const last = list.pop();
        if (last !== e) {
            list[at] = last;
            last.alwaysAt = at;
        }
        e.alwaysAt = -1;
    }

    /**
     * @param {Entry} e 条目，格子范围已经填好。
     * @private
     */
    _insertCells (e) {
        const w = e.cx1 - e.cx0 + 1;
        const span = w * (e.cy1 - e.cy0 + 1);
        if (e.pos === null || e.pos.length < span) e.pos = new Int32Array(span <= 4 ? 4 : MAX_SPAN);
        const pos = e.pos;
        const handle = e.handle;
        let k = 0;
        for (let cy = e.cy0; cy <= e.cy1; cy++) {
            for (let cx = e.cx0; cx <= e.cx1; cx++) {
                const h = bucketOf(cx, cy);
                const n = this.counts[h];
                let items = this.items[h];
                if (items === null || n === items.length) {
                    const size = items === null ? 8 : items.length * 2;
                    const grown = new Int32Array(size);
                    const grownK = new Int32Array(size);
                    if (items !== null) {
                        grown.set(items);
                        grownK.set(this.kidx[h]);
                    }
                    this.items[h] = items = grown;
                    this.kidx[h] = grownK;
                }
                items[n] = handle;
                this.kidx[h][n] = k;
                pos[k] = n;
                this.counts[h] = n + 1;
                k++;
            }
        }
    }

    /**
     * 从所占的每个格子里摘掉：拿桶里最后一个补到自己的位置，并改它的反向索引。
     * @param {Entry} e 条目。
     * @private
     */
    _removeCells (e) {
        const pos = e.pos;
        const entries = this.entries;
        let k = 0;
        for (let cy = e.cy0; cy <= e.cy1; cy++) {
            for (let cx = e.cx0; cx <= e.cx1; cx++) {
                const h = bucketOf(cx, cy);
                const items = this.items[h];
                const kidx = this.kidx[h];
                const last = this.counts[h] - 1;
                const at = pos[k];
                if (at !== last) {
                    const moved = items[last];
                    const movedK = kidx[last];
                    items[at] = moved;
                    kidx[at] = movedK;
                    entries[moved].pos[movedK] = at;
                }
                this.counts[h] = last;
                k++;
            }
        }
        e.cx1 = e.cx0 - 1;
    }

    /**
     * 一次问句：把放宽包围盒和 [l, r] × [b, t]（含边界）相交的格子条目打上这次的戳。
     * @param {number} l 左。
     * @param {number} r 右。
     * @param {number} b 下。
     * @param {number} t 上。
     * @param {?Array<Entry>} out 给了就把打上戳的条目依次放进去（不清空，调用方先清）。
     * @param {number} [cap] out 最多放多少个；放满就停下并返回 -1（调用方改走线性路径）。
     * @returns {number} 这次的戳；-1 表示 out 放满了。
     */
    mark (l, r, b, t, out, cap) {
        const stamp = ++this.stamp;
        this.stats.queries++;
        const limit = typeof cap === 'number' ? cap : Infinity;
        const cx0 = Math.floor(l / CELL);
        const cx1 = Math.floor(r / CELL);
        const cy0 = Math.floor(b / CELL);
        const cy1 = Math.floor(t / CELL);
        const entries = this.entries;
        let visited = 0;
        let near = 0;
        if (!((cx1 - cx0 + 1) * (cy1 - cy0 + 1) <= QUERY_MAX_SPAN)) {
            // 问的范围太大（或者不是有限数）：直接把每个格子里的条目都过一遍
            if (!(l <= r && b <= t)) return stamp;
            for (let i = 0; i < entries.length; i++) {
                const e = entries[i];
                if (e === null || e.mode !== MODE_GRID) continue;
                visited++;
                if (e.l > r || e.r < l || e.b > t || e.t < b) continue;
                e.stamp = stamp;
                near++;
                if (out !== null) {
                    if (out.length >= limit) return -1;
                    out.push(e);
                }
            }
        } else {
            for (let cy = cy0; cy <= cy1; cy++) {
                for (let cx = cx0; cx <= cx1; cx++) {
                    const h = bucketOf(cx, cy);
                    const n = this.counts[h];
                    if (n === 0) continue;
                    const items = this.items[h];
                    for (let i = 0; i < n; i++) {
                        const e = entries[items[i]];
                        if (e.stamp === stamp) continue;
                        visited++;
                        if (e.l > r || e.r < l || e.b > t || e.t < b) continue;
                        e.stamp = stamp;
                        near++;
                        if (out !== null) {
                            if (out.length >= limit) return -1;
                            out.push(e);
                        }
                    }
                }
            }
        }
        this.stats.visited += visited;
        this.stats.near += near;
        return stamp;
    }

    /**
     * 调试 / 测试用：这个 drawable 现在在哪一类。
     * @param {Drawable} d drawable。
     * @returns {string} 'none' | 'grid' | 'always' | 'off'。
     */
    modeOf (d) {
        const e = d._sgEntry;
        if (!e) return 'none';
        return ['none', 'grid', 'always', 'off'][e.mode];
    }
}

SpatialGrid.CELL = CELL;
SpatialGrid.PAD = PAD;
SpatialGrid.MAX_SPAN = MAX_SPAN;
SpatialGrid.MODE_GRID = MODE_GRID;
SpatialGrid.MODE_ALWAYS = MODE_ALWAYS;
SpatialGrid.MODE_OFF = MODE_OFF;
SpatialGrid.isStock = isStock;

module.exports = SpatialGrid;
