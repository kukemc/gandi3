/**
 * 形状碰撞索引：宽相（谁可能碰谁）+ 位姿缓存（形状现在在舞台的哪儿）。
 *
 * 为什么要有它：像素版 `touching sprite?` 是 O(n²) 的 —— 每个克隆体每帧问一次，每次
 * 都把「那个角色的全部克隆体」摊成一个数组交给渲染器，再逐个过包围盒。800 只克隆体
 * 时一次问句 104.6 µs，整帧 97.4% 花在这一块积木上。这里做两件事：
 *
 *   1. **不再摊数组。** 快路径直接问格子要邻居，候选表从来不存在。
 *   2. **格子跨帧维护。** 每个角色自己一份均匀格，只有位姿变过的那几只重新入格
 *      （`markMoved` 在 RenderedTarget 的几个位姿出口上打记号）。按查询重建格子的话
 *      省下来的全会还回去。
 *
 * 格子是**按角色（sprite）分的**：一次问句只关心一个角色的克隆体，分开建格子的话
 * 扫到的全是有用的候选，不用在格子里跳过别的角色。
 *
 * 语义上要和像素版对齐的地方（不对齐就是玩法 bug）：
 *   - 自己不可见 → 一律 false；
 *   - 候选不可见 / 正在被拖 → 跳过；
 *   - 自己不算自己。
 *
 * 语义上**故意**和像素版不同的地方：判定的是作者画的形状，不是造型的不透明像素。
 * 这是这条路的全部意义。所以只有**两边都有形状**的一对才走这里，有一边没有就整对
 * 退回像素 —— 绝不能出现「A 碰到 B 但 B 没碰到 A」。
 */

const {CIRCLE, CAPSULE, POLY, localShapesOf, scaleOf, isIsotropic, degenerateAniso, hostVersion} =
    require('./collision-shapes');
const {shapesTouch, shapeHasPoint} = require('./collision-narrow');

/** 格子边长（舞台单位）。480×360 的舞台是 10×8 格。 */
const CELL = 48;
/** 一个形状占超过这么多格就不入格，改放「大件」表，每次查询都过一遍。 */
const MAX_CELLS = 64;

/** 查询结果：这一对（或这一问）走不了快路径，交回像素判定。 */
const FALLBACK = -1;
/** 查询结果：快路径这一半已经判完（没碰到），剩下混着来的那几只要交给像素判定。 */
const PIXEL_SUBSET = -2;

class Entry {
    /**
     * @param {object} target RenderedTarget。
     */
    constructor (target) {
        this.target = target;
        this.sprite = target.sprite;
        /** 有没有可用的形状。false = 这只角色走像素判定。 */
        this.fast = false;
        /** 本地形状表（collision-shapes 的缓存对象，只读）。 */
        this.local = null;
        /** 非等比缩放下退化出来的本地形状表，键是 (来源表, sx, sy)。 */
        this.aniso = null;
        this.anisoFrom = null;
        this.anisoSx = NaN;
        this.anisoSy = NaN;
        /** 舞台坐标下的形状，原地复用，不每帧新建。 */
        this.world = [];
        this.n = 0;
        this.left = 0;
        this.right = 0;
        this.bottom = 0;
        this.top = 0;
        /** 上次入格的格子范围；cx0 < 0 表示不在格子里。 */
        this.cx0 = -1;
        this.cy0 = 0;
        this.cx1 = 0;
        this.cy1 = 0;
        /**
         * 反向索引：入格时第 k 个格子里，自己在那个桶的第几位。离开格子时按它直接定位，不用 indexOf。
         * @type {Array<number>}
         */
        this.pos = [];
        this.inLarge = false;
        /** 在「大件」表里的下标；不在是 -1。 */
        this.largeAt = -1;
        this.dirty = true;
        this.queued = true;
        this.stamp = 0;
        this.rec = null;
    }
}

/** 一个角色的记录：它的格子、它的克隆体、以及里面有几只走不了快路径。 */
class SpriteRec {
    /**
     * @param {object} sprite Sprite。
     */
    constructor (sprite) {
        this.sprite = sprite;
        this.entries = new Map();
        /** 克隆体表变过没有；变过就重新登记一遍。 */
        this.stale = true;
        this.buckets = null;
        /** 和 buckets 一一对应：桶里每个条目是它自己的第几个格子（反向索引的另一半）。 */
        this.bucketK = null;
        this.large = [];
        /** 走不了快路径的克隆体数；为 0 时连数组都不用建。 */
        this.slowCount = 0;
        this.slowIds = [];
        this.slowStale = true;
    }
}

class CollisionIndex {
    /**
     * @param {object} runtime Runtime。
     */
    constructor (runtime) {
        this.runtime = runtime;
        this.entries = new WeakMap();
        this.recs = new Map();
        this.dirtyList = [];
        this.stamp = 0;
        this.cols = 0;
        this.rows = 0;
        this.stageW = 0;
        this.stageH = 0;
        this.minX = 0;
        this.minY = 0;
        /** PIXEL_SUBSET 时要交给像素判定的那几个 drawableID。 */
        this.pendingIds = null;
        /** 上次对过的编辑器装配版本号；见 flush。 */
        this.hostStamp = 0;
        /** 探针读这几个数判断这一层值不值，产品代码不读。 */
        this.stats = {queries: 0, fastQueries: 0, fallbacks: 0, narrow: 0, cellVisits: 0, refreshes: 0};
    }

    /* -------------------------------------------------------------- 登记 */

    /**
     * 取（或建）一只角色的条目。
     * @param {object} target RenderedTarget。
     * @returns {Entry} 条目。
     */
    entryOf (target) {
        let e = this.entries.get(target);
        if (e === undefined) {
            e = new Entry(target);
            this.entries.set(target, e);
            e.rec = this.recOf(target.sprite);
            e.rec.entries.set(target, e);
            // 新条目按「走不了快路径」记账，refresh() 判出有形状时再减回去
            e.rec.slowCount++;
            e.rec.slowStale = true;
            this.dirtyList.push(e);
        }
        return e;
    }

    /**
     * 取（或建）一个角色的记录。
     * @param {object} sprite Sprite。
     * @returns {SpriteRec} 记录。
     */
    recOf (sprite) {
        let rec = this.recs.get(sprite);
        if (rec === undefined) {
            rec = new SpriteRec(sprite);
            this.recs.set(sprite, rec);
        }
        return rec;
    }

    /** 位姿变了。RenderedTarget 的几个位姿出口调这里。
     * @param {object} target RenderedTarget。
     */
    markMoved (target) {
        // Every move, turn and costume switch of every sprite lands here; most projects index nobody.
        if (this.entries.size === 0) return;
        const e = this.entries.get(target);
        if (e === undefined || e.queued) return;
        e.dirty = true;
        e.queued = true;
        this.dirtyList.push(e);
    }

    /** 登记过的全部标脏，下次 flush 重算。 */
    markAllDirty () {
        for (const rec of this.recs.values()) {
            for (const e of rec.entries.values()) {
                if (e.queued) continue;
                e.dirty = true;
                e.queued = true;
                this.dirtyList.push(e);
            }
        }
    }

    /** 新克隆体进来了。
     * @param {object} sprite Sprite。
     */
    onCloneAdded (sprite) {
        const rec = this.recs.get(sprite);
        if (rec !== undefined) rec.stale = true;
    }

    /** 角色没了：从格子里摘掉，别让它继续参与判定。
     * @param {object} target RenderedTarget。
     */
    onTargetRemoved (target) {
        const e = this.entries.get(target);
        if (e === undefined) return;
        this.unbucket(e);
        e.rec.entries.delete(target);
        if (!e.fast) e.rec.slowCount--;
        e.rec.stale = true;
        e.rec.slowStale = true;
        this.entries.delete(target);
    }

    /* ------------------------------------------------------ 位姿 → 舞台形状 */

    /**
     * 重算一只角色的舞台形状和包围盒，并重新入格。
     * @param {Entry} e 条目。
     * @returns {void}
     */
    refresh (e) {
        this.stats.refreshes++;
        const t = e.target;
        // 换造型、编辑器改了装配数据，形状表都会变 —— localShapesOf 自己带缓存，
        // 这里每次问一遍，省掉在 VM 里到处埋失效钩子。
        const local = localShapesOf(t);
        const wasFast = e.fast;
        const fast = local !== null;
        if (fast !== wasFast) {
            if (fast) e.rec.slowCount--;
            else e.rec.slowCount++;
            e.rec.slowStale = true;
        }
        e.fast = fast;
        if (!fast) {
            e.local = null;
            e.n = 0;
            this.unbucket(e);
            return;
        }
        // 角色可以被两个轴各缩各的（size2d）。等比时 sx === sy，下面的式子退回原样。
        const sc = scaleOf(t);
        const sx = sc[0];
        const sy = sc[1];
        if (sx === 0 || sy === 0) {
            // 缩到零的角色没有面积。留着算会让「所有顶点重合」的多边形对任何点都返回
            // 命中（叉积全是 0），那是假命中，直接当作没有形状。
            e.n = 0;
            this.unbucket(e);
            return;
        }
        // 不等比时圆不再是圆、胶囊不再是胶囊，换成多边形再走仿射（和物理一致）。
        // 退化结果按 (来源表, sx, sy) 记在条目上：缩放一变就重算，不变就一直用。
        let shapes = local;
        if (!isIsotropic(sx, sy)) {
            if (e.anisoFrom !== local || e.anisoSx !== sx || e.anisoSy !== sy) {
                e.aniso = degenerateAniso(local, sx, sy);
                e.anisoFrom = local;
                e.anisoSx = sx;
                e.anisoSy = sy;
            }
            shapes = e.aniso;
        }
        if (e.local !== shapes) {
            e.local = shapes;
            this.allocWorld(e, shapes);
        }
        e.n = e.world.length;

        const dir = typeof t.direction === 'number' ? t.direction : 90;
        const style = t.rotationStyle;
        let a;
        let b;
        let c;
        let d;
        if (style === 'all around' || style === undefined || style === null) {
            const rad = (90 - dir) * Math.PI / 180;
            const cs = Math.cos(rad);
            const sn = Math.sin(rad);
            // (a, b) 是第一行、(c, d) 是第二行：x 那一列吃 sx，y 那一列吃 sy
            a = sx * cs;
            b = sy * sn;
            c = sx * sn;
            d = -sy * cs;
        } else {
            const flip = style === 'left-right' && dir < 0 ? -1 : 1;
            a = sx * flip;
            b = 0;
            c = 0;
            d = -sy;
        }
        let tx = t.x || 0;
        let ty = t.y || 0;
        /*
         * 旋转中心偏移（「将旋转中心偏移设为 x y」）：形状是相对造型原来的旋转中心量的
         * （y 向下），现在转轴挪到了 (ox, -oy)，等于每个点先减掉它再变换 —— 线性部分
         * 不变，平移里扣掉 M·o 就行。和渲染器 Drawable 里的算法对得上。
         */
        const offset = t.rotationCenterOffset;
        if (offset && (offset[0] || offset[1])) {
            const ox = offset[0];
            const oy = -offset[1];
            tx -= (a * ox) + (b * oy);
            ty -= (c * ox) + (d * oy);
        }
        // 半径只在等比时还有意义（不等比的圆和胶囊上面已经换成多边形了，
        // 留下来的都是半径为零的那种点 / 线段）
        const rs = Math.abs(sx);

        let left = Infinity;
        let right = -Infinity;
        let bottom = Infinity;
        let top = -Infinity;
        for (let i = 0; i < e.n; i++) {
            const s = shapes[i];
            const w = e.world[i];
            if (s.t === CIRCLE) {
                const x = tx + (a * s.x) + (b * s.y);
                const y = ty + (c * s.x) + (d * s.y);
                const r = s.r * rs;
                w.x = x;
                w.y = y;
                w.r = r;
                if (x - r < left) left = x - r;
                if (x + r > right) right = x + r;
                if (y - r < bottom) bottom = y - r;
                if (y + r > top) top = y + r;
            } else if (s.t === CAPSULE) {
                const x0 = tx + (a * s.x0) + (b * s.y0);
                const y0 = ty + (c * s.x0) + (d * s.y0);
                const x1 = tx + (a * s.x1) + (b * s.y1);
                const y1 = ty + (c * s.x1) + (d * s.y1);
                const r = s.r * rs;
                w.x0 = x0;
                w.y0 = y0;
                w.x1 = x1;
                w.y1 = y1;
                w.r = r;
                const lo = (x0 < x1 ? x0 : x1) - r;
                const hi = (x0 > x1 ? x0 : x1) + r;
                const bo = (y0 < y1 ? y0 : y1) - r;
                const to = (y0 > y1 ? y0 : y1) + r;
                if (lo < left) left = lo;
                if (hi > right) right = hi;
                if (bo < bottom) bottom = bo;
                if (to > top) top = to;
            } else {
                const src = s.pts;
                const dst = w.pts;
                for (let k = 0; k < src.length; k += 2) {
                    const x = tx + (a * src[k]) + (b * src[k + 1]);
                    const y = ty + (c * src[k]) + (d * src[k + 1]);
                    dst[k] = x;
                    dst[k + 1] = y;
                    if (x < left) left = x;
                    if (x > right) right = x;
                    if (y < bottom) bottom = y;
                    if (y > top) top = y;
                }
            }
        }
        e.left = left;
        e.right = right;
        e.bottom = bottom;
        e.top = top;
        // 叠加层画凹多边形的外圈要用同一个变换（shapesOnStage），判定路径不读它
        e.m = [a, b, c, d, tx, ty];
        this.rebucket(e);
    }

    /**
     * 按本地形状表给舞台形状开好位置（只在形状表换了的时候做）。
     * @param {Entry} e 条目。
     * @param {Array<object>} local 本地形状表。
     * @returns {void}
     */
    allocWorld (e, local) {
        const w = [];
        for (let i = 0; i < local.length; i++) {
            const s = local[i];
            if (s.t === CIRCLE) w.push({t: CIRCLE, x: 0, y: 0, r: 0});
            else if (s.t === CAPSULE) w.push({t: CAPSULE, x0: 0, y0: 0, x1: 0, y1: 0, r: 0});
            else w.push({t: POLY, pts: new Float64Array(s.pts.length)});
        }
        e.world = w;
    }

    /* ------------------------------------------------------------ 格子 */

    /**
     * 舞台尺寸变了就重排格子；变了的话所有条目都要重新入格。
     * @returns {void}
     */
    syncGrid () {
        const w = this.runtime.stageWidth || 480;
        const h = this.runtime.stageHeight || 360;
        // 按宽高比，不按格数：470 和 480 的格数一样多，但原点差 5，两边都用同一个原点
        // 虽然不会漏配对，格子却会偏出舞台一整条。
        if (w === this.stageW && h === this.stageH) return;
        this.stageW = w;
        this.stageH = h;
        this.cols = Math.max(1, Math.ceil(w / CELL));
        this.rows = Math.max(1, Math.ceil(h / CELL));
        this.minX = -w / 2;
        this.minY = -h / 2;
        for (const rec of this.recs.values()) {
            rec.buckets = null;
            rec.bucketK = null;
            rec.large.length = 0;
            for (const e of rec.entries.values()) {
                e.cx0 = -1;
                e.inLarge = false;
                e.largeAt = -1;
                if (!e.queued) {
                    e.dirty = true;
                    e.queued = true;
                    this.dirtyList.push(e);
                }
            }
        }
    }

    /**
     * 从格子里摘掉。
     * @param {Entry} e 条目。
     * @returns {void}
     */
    unbucket (e) {
        const rec = e.rec;
        if (e.inLarge) this.unlarge(e);
        if (e.cx0 < 0 || rec.buckets === null) {
            e.cx0 = -1;
            return;
        }
        // 交换删除：拿桶里最后一个补到自己的位置，并改它的反向索引。桶里的顺序对答案没有影响。
        // 原来每个格子一次 indexOf，克隆体挤在同一格里时是 O(桶长)。
        const pos = e.pos;
        let k = 0;
        for (let cy = e.cy0; cy <= e.cy1; cy++) {
            const row = cy * this.cols;
            for (let cx = e.cx0; cx <= e.cx1; cx++) {
                const bucket = rec.buckets[row + cx];
                const ks = rec.bucketK[row + cx];
                const at = pos[k];
                const last = bucket.length - 1;
                if (at !== last) {
                    const moved = bucket[last];
                    const movedK = ks[last];
                    bucket[at] = moved;
                    ks[at] = movedK;
                    moved.pos[movedK] = at;
                }
                bucket.pop();
                ks.pop();
                k++;
            }
        }
        e.cx0 = -1;
    }

    /**
     * 从「大件」表里摘掉（交换删除，同上）。
     * @param {Entry} e 条目。
     * @returns {void}
     */
    unlarge (e) {
        const large = e.rec.large;
        const at = e.largeAt;
        const last = large.pop();
        if (last !== e) {
            large[at] = last;
            last.largeAt = at;
        }
        e.largeAt = -1;
        e.inLarge = false;
    }

    /**
     * 按当前包围盒重新入格。格子范围没变就什么都不做（慢慢挪的角色绝大多数是这样）。
     * @param {Entry} e 条目。
     * @returns {void}
     */
    rebucket (e) {
        const cols = this.cols;
        const rows = this.rows;
        let cx0 = Math.floor((e.left - this.minX) / CELL);
        let cx1 = Math.floor((e.right - this.minX) / CELL);
        let cy0 = Math.floor((e.bottom - this.minY) / CELL);
        let cy1 = Math.floor((e.top - this.minY) / CELL);
        // 舞台外的东西夹到边上那一圈：格子只是加速结构，夹住不会漏配对
        if (cx0 < 0) cx0 = 0;
        if (cy0 < 0) cy0 = 0;
        if (cx1 > cols - 1) cx1 = cols - 1;
        if (cy1 > rows - 1) cy1 = rows - 1;
        if (cx1 < cx0 || cy1 < cy0) {
            // 包围盒整个在舞台外的同一侧，夹完是空的：夹到最近的那一格
            if (cx1 < cx0) cx1 = cx0 = Math.min(cols - 1, Math.max(0, cx0));
            if (cy1 < cy0) cy1 = cy0 = Math.min(rows - 1, Math.max(0, cy0));
        }
        const span = (cx1 - cx0 + 1) * (cy1 - cy0 + 1);
        const rec = e.rec;
        if (span > MAX_CELLS) {
            if (e.cx0 >= 0) this.unbucket(e);
            if (!e.inLarge) {
                e.largeAt = rec.large.length;
                rec.large.push(e);
                e.inLarge = true;
            }
            return;
        }
        if (e.inLarge) this.unlarge(e);
        if (e.cx0 === cx0 && e.cy0 === cy0 && e.cx1 === cx1 && e.cy1 === cy1) return;
        if (e.cx0 >= 0) this.unbucket(e);
        if (rec.buckets === null) {
            rec.buckets = new Array(cols * rows);
            rec.bucketK = new Array(cols * rows);
        }
        const pos = e.pos;
        let k = 0;
        for (let cy = cy0; cy <= cy1; cy++) {
            const row = cy * cols;
            for (let cx = cx0; cx <= cx1; cx++) {
                const at = row + cx;
                const bucket = rec.buckets[at] || (rec.buckets[at] = []);
                const ks = rec.bucketK[at] || (rec.bucketK[at] = []);
                pos[k] = bucket.length;
                bucket.push(e);
                ks.push(k);
                k++;
            }
        }
        pos.length = k;
        e.cx0 = cx0;
        e.cy0 = cy0;
        e.cx1 = cx1;
        e.cy1 = cy1;
    }

    /** 把位姿变过的那几只重新算一遍。每帧总共 O(动过的只数)，和问句数无关。
     * @returns {void}
     */
    flush () {
        this.syncGrid();
        /*
         * 编辑器里改了装配数据（加、删、改碰撞体）：角色一步没动，条目就不会被标脏，形状
         * 一直停在上次算的那份 —— 舞台上照旧画着删掉的框，新画的框也不参与判定、还按像素走，
         * 要等角色动一下才对。版本号一变就把登记过的全部重算；这只在编辑时发生，播放器里
         * 版本恒 0，永远不进去。
         */
        const stamp = hostVersion();
        if (stamp !== this.hostStamp) {
            this.hostStamp = stamp;
            this.markAllDirty();
        }
        const list = this.dirtyList;
        for (let i = 0; i < list.length; i++) {
            const e = list[i];
            e.queued = false;
            e.dirty = false;
            // 已经被摘掉的条目（克隆体删了）不要再入格
            if (this.entries.get(e.target) !== e) continue;
            this.refresh(e);
        }
        list.length = 0;
    }

    /**
     * 这个角色的克隆体全都登记过了吗。
     * @param {SpriteRec} rec 记录。
     * @returns {void}
     */
    ensure (rec) {
        if (!rec.stale) return;
        rec.stale = false;
        const clones = rec.sprite.clones;
        for (let i = 0; i < clones.length; i++) this.entryOf(clones[i]);
        rec.slowStale = true;
    }

    /* ------------------------------------------------------------ 查询 */

    /**
     * 自己有没有碰到这个角色的任何一只克隆体。
     * @param {object} self 提问方。
     * @param {object} sprite 被问的角色。
     * @returns {number|boolean} true/false，或 FALLBACK（这一问交回像素判定）。
     */
    touchingSprite (self, sprite) {
        this.stats.queries++;
        const se = this.entryOf(self);
        const rec = this.recOf(sprite);
        this.ensure(rec);
        this.flush();
        if (!se.fast) {
            this.stats.fallbacks++;
            return FALLBACK;
        }
        // 自己不可见就碰不到任何东西 —— 和像素版一致
        if (self.visible === false) return false;
        if (se.n === 0 && rec.slowCount === 0) return false;
        this.stats.fastQueries++;

        const stamp = ++this.stamp;
        const cols = this.cols;
        const rows = this.rows;
        let cx0 = Math.floor((se.left - this.minX) / CELL);
        let cx1 = Math.floor((se.right - this.minX) / CELL);
        let cy0 = Math.floor((se.bottom - this.minY) / CELL);
        let cy1 = Math.floor((se.top - this.minY) / CELL);
        if (cx0 < 0) cx0 = 0;
        if (cy0 < 0) cy0 = 0;
        if (cx1 > cols - 1) cx1 = cols - 1;
        if (cy1 > rows - 1) cy1 = rows - 1;
        const buckets = rec.buckets;
        if (buckets !== null && se.n !== 0) {
            for (let cy = cy0; cy <= cy1; cy++) {
                const row = cy * cols;
                for (let cx = cx0; cx <= cx1; cx++) {
                    const bucket = buckets[row + cx];
                    if (bucket === undefined || bucket.length === 0) continue;
                    this.stats.cellVisits++;
                    for (let i = 0; i < bucket.length; i++) {
                        const e = bucket[i];
                        if (e.stamp === stamp) continue;
                        e.stamp = stamp;
                        if (this.pairTouches(se, e)) return true;
                    }
                }
            }
        }
        const large = rec.large;
        if (se.n !== 0) {
            for (let i = 0; i < large.length; i++) {
                const e = large[i];
                if (e.stamp === stamp) continue;
                e.stamp = stamp;
                if (this.pairTouches(se, e)) return true;
            }
        }
        // 混着来的一对（一边有形状一边没有）不能用形状判 —— 那几只交回像素路径
        if (rec.slowCount > 0) {
            const ids = this.slowIdsOf(rec);
            if (ids.length !== 0) {
                this.pendingIds = ids;
                return PIXEL_SUBSET;
            }
        }
        return false;
    }

    /**
     * 这个角色里走不了快路径的那几只的 drawableID。
     * @param {SpriteRec} rec 记录。
     * @returns {Array<number>} drawableID 表。
     */
    slowIdsOf (rec) {
        if (rec.slowStale) {
            rec.slowStale = false;
            const ids = rec.slowIds;
            ids.length = 0;
            for (const e of rec.entries.values()) {
                if (e.fast) continue;
                const t = e.target;
                if (t.dragging || t.drawableID === null || t.drawableID === undefined) continue;
                ids.push(t.drawableID);
            }
        }
        return rec.slowIds;
    }

    /**
     * 一对：两边都有形状才在这里判。
     * @param {Entry} se 提问方条目。
     * @param {Entry} e 候选条目。
     * @returns {boolean} 碰到了。
     */
    pairTouches (se, e) {
        if (e === se || !e.fast || e.n === 0) return false;
        const t = e.target;
        if (t.dragging || t.visible === false) return false;
        // 包围盒先挡一道：绝大多数对在这里就没了
        if (e.left > se.right || e.right < se.left || e.bottom > se.top || e.top < se.bottom) return false;
        const a = se.world;
        const b = e.world;
        const na = se.n;
        const nb = e.n;
        for (let i = 0; i < na; i++) {
            for (let k = 0; k < nb; k++) {
                this.stats.narrow++;
                if (shapesTouch(a[i], b[k])) return true;
            }
        }
        return false;
    }

    /**
     * 自己有没有盖住这个点（`touching mouse-pointer?`）。
     * @param {object} self 提问方。
     * @param {number} x 舞台 x。
     * @param {number} y 舞台 y。
     * @returns {number|boolean} true/false，或 FALLBACK。
     */
    touchingPoint (self, x, y) {
        const se = this.entryOf(self);
        this.flush();
        if (!se.fast) return FALLBACK;
        if (self.visible === false) return false;
        if (x < se.left || x > se.right || y < se.bottom || y > se.top) return false;
        for (let i = 0; i < se.n; i++) {
            if (shapeHasPoint(se.world[i], x, y)) return true;
        }
        return false;
    }

    /**
     * 这只角色此刻在舞台上的碰撞形状，给编辑器画舞台叠加层用。
     *
     * 叠加层以前按「size + 方向」自己再算一遍，和判定不是同一份代码：两轴各自缩放、旋转中心
     * 偏移、造型自己加的那几件、克隆体，算漏一样画出来就和判定对不上。这里交出去的就是
     * `touchingPoint` / `touchingSprite` 用的那一份，看到的就是算的。
     * @param {object} target RenderedTarget。
     * @returns {?Array<object>} 形状表的拷贝（舞台坐标，y 向上）；null = 这只角色走像素判定。
     */
    shapesOnStage (target) {
        const e = this.entryOf(target);
        this.flush();
        if (!e.fast) return null;
        const out = [];
        for (let i = 0; i < e.n; i++) {
            const w = e.world[i];
            const s = e.local[i];
            if (w.t === POLY && s && s.outline && e.m) {
                // 凹多边形被切成了几个三角形：只交出作者画的那一圈，画一次
                if (s.part !== 0) continue;
                const [a, b, c, d, tx, ty] = e.m;
                const src = s.outline;
                const pts = new Array(src.length);
                for (let k = 0; k < src.length; k += 2) {
                    pts[k] = tx + (a * src[k]) + (b * src[k + 1]);
                    pts[k + 1] = ty + (c * src[k]) + (d * src[k + 1]);
                }
                out.push({t: POLY, pts});
                continue;
            }
            out.push(w.t === POLY ? {t: POLY, pts: Array.from(w.pts)} : Object.assign({}, w));
        }
        return out;
    }

    /** 这只角色走不走快路径（探针和测试用）。
     * @param {object} target RenderedTarget。
     * @returns {boolean} 走快路径。
     */
    isFast (target) {
        const e = this.entryOf(target);
        this.flush();
        return e.fast;
    }
}

module.exports = {CollisionIndex, FALLBACK, PIXEL_SUBSET, CELL, MAX_CELLS};
