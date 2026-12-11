/**
 * @fileoverview
 * 像素级碰撞检测的加速结构：一张 1 bit/px 的位图 + 一座占用金字塔。
 *
 * 为什么不挂在 Silhouette 上：gandi-engine 的光照 / 粒子 / 物理三个扩展把
 * Silhouette 和 Drawable 的内部字段当公开 API 在用（读 `_colorData`、读写
 * `_width` / `_height`、整个替换 `_getColor` / `isTouching*`）。所以这里是一份
 * **平行新增**的数据，Silhouette 一个字节都没动，扩展碰不到我们，我们也不用为
 * 它们写适配。详见 `CollisionReference.js` 顶部那四条红线。
 *
 * 为什么是位图：剪影是 RGBA，碰撞只读每第 4 个字节。500×500 的剪影是 1 MB，
 * 在 L2 里来回冲刷；同一张图的位图是 31 KB，装得进 L1。
 *
 * 为什么有「膨胀位图」：`Silhouette.isTouchingLinear` 名字叫线性插值，做的其实是
 * 4 邻域 OR（(x,y) / (x+1,y) / (x,y+1) / (x+1,y+1) 任意一个不透明就算碰上），
 * 也就是一次 1 texel 的膨胀。把膨胀预先算进另一张位图，线性那条路就从 4 次
 * `getPoint` 变成 1 次取位。
 *
 * 为什么有金字塔：稀疏 / 空心造型今天只能省掉一半时间——扫描仍然遍历包围盒里的
 * 每一个像素，形状信息一点没用上。金字塔的第 k 层每 2^k × 2^k 个像素一个 bit，
 * 「这一块里有没有实心像素」的 OR 归约，于是可以整块整块地跳过**可证明为空**的
 * 区域。它只跳空的，所以答案不变。
 */

const Skin = require('./Skin');
const Silhouette = require('./Silhouette');

/** 金字塔最多归约到 2^5 = 32 像素一格；再粗下去粒度太糙，剪不动东西。 */
const MAX_LEVEL = 5;

/**
 * 缓存：剪影实例 -> 它的位图。键是实例，值里再带上 `_width` / `_height` /
 * `_colorData` 三个当时的快照，每次取用都校验一遍。
 *
 * 为什么键必须带尺寸：扩展会直接写 `_width` / `_height`，而剪影是**按皮肤共享**的
 * （800 个克隆体共用一张），所以一个 drawable 上的改动绝不能污染别人的位图。
 * @type {WeakMap<Silhouette, object>}
 */
const __cache = new WeakMap();

/**
 * 内容变了但数组还是同一个的情况下，只靠身份比较发现不了：`PenSkin` 每次
 * `updateSilhouette` 都往**同一个** ImageData 里 `set()` 再 `update()`，
 * `Skin.setEmptyImageData` 也复用同一份 `_emptyImageData`。所以在
 * `Silhouette.prototype.update` 上挂一道，更新即作废。
 *
 * 包在这里而不是写进 `Silhouette.js`：那个文件是扩展直接读写的地面，
 * 红线要求它保持原样；而且反过来 require 会成环。
 */
let __epoch = 1;
/**
 * 每张剪影自己的版本号，`update` / `updateRegion` 一次加一。层 1 的结果备忘录把「参与扫描的那几张
 * 剪影各自的版本」记进键里：原来是一个全局代次，画笔层每帧画一笔就让**所有**角色的备忘录一起作废。
 * 挂在实例上（`_maskVersion`）而不是 WeakMap 里：备忘录每次核对都要读，一次属性读比一次哈希查找便宜。
 */
let __nextVersion = 1;
const __silhouetteUpdate = Silhouette.prototype.update;
const update = function update (bitmapData, isPremultiplied) {
    __cache.delete(this);
    // 全局代次留着给外面读（silhouetteEpoch），备忘录已经不用它了。
    __epoch++;
    this._maskVersion = __nextVersion++;
    return __silhouetteUpdate.call(this, bitmapData, isPremultiplied);
};
Silhouette.prototype.update = update;

const __silhouetteUpdateRegion = Silhouette.prototype.updateRegion;
const updateRegion = function updateRegion (x, y, w, h) {
    __epoch++;
    this._maskVersion = __nextVersion++;
    const entry = __cache.get(this);
    // 位图还对得上这张剪影（同一个数组、同样尺寸）才能局部修；对不上的下次取用时会整张重建，
    // 这里删掉它也一样。
    if (entry) {
        if (entry.data === this._colorData && entry.w === this._width && entry.h === this._height) {
            patchEntry(entry, x, y, w, h); // eslint-disable-line no-use-before-define
        } else {
            __cache.delete(this);
        }
    }
    return __silhouetteUpdateRegion.call(this, x, y, w, h);
};
Silhouette.prototype.updateRegion = updateRegion;

/**
 * 这张剪影上的 `update` / `updateRegion` 还是不是这里装上的那两个。画笔层、场景层想局部更新之前问一句：
 * 被扩展换掉了（实例上或原型上）就老老实实整张 `update`，扩展的包装照样被调到。
 * @param {Silhouette} sil 剪影。
 * @returns {boolean} 可以走 `updateRegion`。
 */
const regionUpdatable = sil => sil.update === update && sil.updateRegion === updateRegion &&
    // 整张 update 每次都会把 _getColor 指回原装的预乘取色、删掉实例上的 colorAt* 覆盖。扩展换过
    // 这几样的话，局部路径不做这一步，行为就和原来不一样了，所以也退回整张。
    sil._getColor === __stockGetColorPremultiplied && __stockGetColorPremultiplied !== null &&
    !Object.prototype.hasOwnProperty.call(sil, 'colorAtNearest') &&
    !Object.prototype.hasOwnProperty.call(sil, 'colorAtLinear');

/**
 * 原装的两个 `_getColor`（非预乘 / 预乘）。它们是 `Silhouette.js` 的模块私有函数，
 * 外面拿不到引用，所以在这里各造一次、把值抄下来。
 *
 * 严格说 `isTouchingNearest` / `isTouchingLinear` 走的是另一个模块私有的
 * `getPoint`，根本不经过 `_getColor`，换掉它本来就不改变碰撞结果。但红线要求
 * 「任何相关字段被猴补丁换过就退回参考路径」，而且一个换了 `_getColor` 的扩展
 * 将来很可能也指望碰撞跟着走——一次比较换一个「绝不会静默绕过扩展」的保证，划算。
 */
const __stockGetColor = new Silhouette()._getColor;
let __stockGetColorPremultiplied = null;
try {
    const probe = new Silhouette();
    probe.update(new ImageData(1, 1), true);
    __stockGetColorPremultiplied = probe._getColor;
} catch (e) {
    // 没有 ImageData 的环境（某些测试 runner）认不出预乘那一个，预乘剪影就一律走
    // 逐点路径：慢，但答案不变。
}

/**
 * 建一个空的位平面。
 * @param {number} w - 宽，单位 bit。
 * @param {number} h - 高。
 * @param {number} offX - 平面原点相对纹理坐标的偏移（膨胀平面是 -1）。
 * @param {number} offY - 同上。
 * @returns {object} 位平面。
 */
const makePlane = (w, h, offX, offY) => {
    const stride = (w + 31) >> 5;
    return {
        w,
        h,
        offX,
        offY,
        stride,
        words: new Uint32Array(stride * h),
        // 金字塔：下标即层号，0 层就是 words 自己。惰性建。
        lw: null,
        lh: null,
        lstride: null,
        lwords: null
    };
};

/**
 * 从剪影的 alpha 通道建 0 层位图。
 * @param {Uint8ClampedArray} data - 剪影的 `_colorData`。
 * @param {number} w - 宽。
 * @param {number} h - 高。
 * @returns {object} 位平面。
 */
const buildBase = (data, w, h) => {
    const plane = makePlane(w, h, 0, 0);
    const words = plane.words;
    const stride = plane.stride;
    for (let y = 0; y < h; y++) {
        const row = y * stride;
        const src = y * w * 4;
        for (let x = 0; x < w; x++) {
            // getPoint 的判据是 `alpha > 0`，一个字节都不能差。
            if (data[src + (x * 4) + 3] > 0) {
                words[row + (x >>> 5)] |= 1 << (x & 31);
            }
        }
    }
    return plane;
};

/**
 * 从 0 层位图建膨胀位图：`dil(tx, ty) = base(tx,ty) | base(tx+1,ty) |
 * base(tx,ty+1) | base(tx+1,ty+1)`，界外当 0。
 *
 * tx 的有效范围是 [-1, w-1]（tx = -1 时右邻居还在图里），所以平面比原图各宽一格，
 * 原点在 (-1, -1)。
 * @param {object} base - 0 层位图。
 * @returns {object} 膨胀位平面。
 */
const buildDilated = base => {
    const w = base.w;
    const h = base.h;
    const src = base.words;
    const sStride = base.stride;
    const plane = makePlane(w + 1, h + 1, -1, -1);
    const dst = plane.words;
    const dStride = plane.stride;
    // 先把上下两行 OR 起来，再把结果和「自己左移一位」OR 起来，就是 2×2 的膨胀。
    const rowOr = new Uint32Array(sStride);
    for (let iy = 0; iy <= h; iy++) {
        const yA = iy - 1;
        const yB = iy;
        for (let j = 0; j < sStride; j++) {
            const a = yA >= 0 ? src[(yA * sStride) + j] : 0;
            const b = yB < h ? src[(yB * sStride) + j] : 0;
            rowOr[j] = a | b;
        }
        const out = iy * dStride;
        for (let j = 0; j < dStride; j++) {
            const cur = j < sStride ? rowOr[j] : 0;
            const prev = j > 0 && j - 1 < sStride ? rowOr[j - 1] : 0;
            dst[out + j] = cur | (cur << 1) | (prev >>> 31);
        }
    }
    return plane;
};

/**
 * 给一个位平面建占用金字塔：第 k 层每格 2^k × 2^k 个像素，格内任意一位为 1 就置 1。
 * @param {object} plane - 位平面，就地补上 `lw` / `lh` / `lstride` / `lwords`。
 * @returns {void}
 */
const buildPyramid = plane => {
    const lw = [plane.w];
    const lh = [plane.h];
    const lstride = [plane.stride];
    const lwords = [plane.words];
    for (let k = 1; k <= MAX_LEVEL; k++) {
        const pw = lw[k - 1];
        const ph = lh[k - 1];
        if (pw <= 1 && ph <= 1) break;
        const cw = (pw + 1) >> 1;
        const ch = (ph + 1) >> 1;
        const cStride = (cw + 31) >> 5;
        const cWords = new Uint32Array(cStride * ch);
        const pStride = lstride[k - 1];
        const pWords = lwords[k - 1];
        for (let y = 0; y < ph; y++) {
            const pRow = y * pStride;
            const cRow = (y >> 1) * cStride;
            for (let x = 0; x < pw; x++) {
                if ((pWords[pRow + (x >>> 5)] >>> (x & 31)) & 1) {
                    const cx = x >> 1;
                    cWords[cRow + (cx >>> 5)] |= 1 << (cx & 31);
                }
            }
        }
        lw.push(cw);
        lh.push(ch);
        lstride.push(cStride);
        lwords.push(cWords);
    }
    plane.lw = lw;
    plane.lh = lh;
    plane.lstride = lstride;
    plane.lwords = lwords;
};

/**
 * 0 层的一块矩形变了，把金字塔各层对应的格子重算一遍（每格是下一层 2×2 个子格的 OR）。
 * 只碰受影响的格子：画笔每帧新添的笔迹只占画布一小块，整座金字塔重建要扫全部像素。
 * @param {object} plane 建好了金字塔的位平面。
 * @param {number} x0 0 层左（含）。
 * @param {number} y0 0 层上（含）。
 * @param {number} x1 0 层右（含）。
 * @param {number} y1 0 层下（含）。
 */
const patchPyramid = (plane, x0, y0, x1, y1) => {
    const lw = plane.lw;
    for (let k = 1; k < lw.length; k++) {
        const pw = lw[k - 1];
        const ph = plane.lh[k - 1];
        const pStride = plane.lstride[k - 1];
        const pWords = plane.lwords[k - 1];
        const cStride = plane.lstride[k];
        const cWords = plane.lwords[k];
        x0 >>= 1; y0 >>= 1; x1 >>= 1; y1 >>= 1;
        for (let cy = y0; cy <= y1; cy++) {
            const r0 = (cy << 1) * pStride;
            const hasR1 = (cy << 1) + 1 < ph;
            const r1 = r0 + pStride;
            const cRow = cy * cStride;
            for (let cx = x0; cx <= x1; cx++) {
                const px = cx << 1;
                let bit = (pWords[r0 + (px >>> 5)] >>> (px & 31)) & 1;
                if (px + 1 < pw) bit |= (pWords[r0 + ((px + 1) >>> 5)] >>> ((px + 1) & 31)) & 1;
                if (hasR1) {
                    bit |= (pWords[r1 + (px >>> 5)] >>> (px & 31)) & 1;
                    if (px + 1 < pw) bit |= (pWords[r1 + ((px + 1) >>> 5)] >>> ((px + 1) & 31)) & 1;
                }
                const w = cRow + (cx >>> 5);
                if (bit) cWords[w] |= 1 << (cx & 31);
                else cWords[w] &= ~(1 << (cx & 31));
            }
        }
    }
};

/**
 * 剪影的一块矩形内容变了（`Silhouette#updateRegion`）：只重建这一块对应的位图字、膨胀位图的行和
 * 两座金字塔上受影响的格子。结果和整张重建逐位相同（单测 gandi_perf_silhouette_region 比的就是这个）。
 * @param {object} entry 缓存条目。
 * @param {number} x 左。
 * @param {number} y 上（数组行号）。
 * @param {number} w 宽。
 * @param {number} h 高。
 */
const patchEntry = (entry, x, y, w, h) => {
    const W = entry.w;
    const H = entry.h;
    let x0 = Math.max(0, Math.floor(x));
    let y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(W - 1, Math.ceil(x + w) - 1);
    const y1 = Math.min(H - 1, Math.ceil(y + h) - 1);
    if (!(x0 <= x1) || !(y0 <= y1)) return;
    const base = entry.base;
    if (!base) return;
    const data = entry.data;
    const stride = base.stride;
    const words = base.words;
    // 0 层：按整字重算（一个字 32 列），字里落在矩形外的列也照数据重算一遍，结果不变。
    const j0 = x0 >>> 5;
    const j1 = x1 >>> 5;
    for (let row = y0; row <= y1; row++) {
        const rowWords = row * stride;
        const src = row * W * 4;
        for (let j = j0; j <= j1; j++) {
            let word = 0;
            const cEnd = Math.min(W, (j + 1) << 5);
            for (let col = j << 5; col < cEnd; col++) {
                if (data[src + (col * 4) + 3] > 0) word |= 1 << (col & 31);
            }
            words[rowWords + j] = word;
        }
    }
    x0 = j0 << 5;
    const wx1 = Math.min(W - 1, ((j1 + 1) << 5) - 1);
    patchPyramid(base, x0, y0, wx1, y1);

    const dil = entry.dilated;
    if (!dil) return;
    // 膨胀平面原点在 (-1, -1)：dil 的第 iy 行由 0 层第 iy-1、iy 两行决定，于是受影响的是 [y0, y1+1] 行。
    // 整行按字重算（和 buildDilated 同一个式子），一行只有 stride 个字。
    const dStride = dil.stride;
    const dst = dil.words;
    const dy1 = Math.min(dil.h - 1, y1 + 1);
    for (let iy = y0; iy <= dy1; iy++) {
        const yA = iy - 1;
        const yB = iy;
        const out = iy * dStride;
        let prevOr = 0;
        for (let j = 0; j < dStride; j++) {
            let cur = 0;
            if (j < stride) {
                cur = (yA >= 0 ? words[(yA * stride) + j] : 0) | (yB < H ? words[(yB * stride) + j] : 0);
            }
            dst[out + j] = cur | (cur << 1) | (prevOr >>> 31);
            prevOr = cur;
        }
    }
    patchPyramid(dil, 0, y0, dil.w - 1, dy1);
};

/**
 * 这个平面上，给定的整数矩形里**有没有可能**存在实心像素。
 *
 * 保守：返回 true 只代表「不能证明为空」。返回 false 一定是真空，所以跳过它
 * 不改变答案。
 * @param {object} plane - 位平面。
 * @param {number} ix0 - 平面坐标左（含）。
 * @param {number} iy0 - 下（含）。
 * @param {number} ix1 - 右（含）。
 * @param {number} iy1 - 上（含）。
 * @returns {boolean} 可能有实心像素。
 */
const anyInRect = (plane, ix0, iy0, ix1, iy1) => {
    if (ix0 < 0) ix0 = 0;
    if (iy0 < 0) iy0 = 0;
    if (ix1 > plane.w - 1) ix1 = plane.w - 1;
    if (iy1 > plane.h - 1) iy1 = plane.h - 1;
    if (!(ix0 <= ix1) || !(iy0 <= iy1)) return false;
    ix0 |= 0; iy0 |= 0; ix1 |= 0; iy1 |= 0;

    // 挑一层：让要逐格看的格子数落在 16 个以内，粗筛自己才不会比它省下的还贵。
    const top = plane.lw.length - 1;
    let L = 0;
    while (L < top &&
        (((ix1 >> L) - (ix0 >> L) + 1) * ((iy1 >> L) - (iy0 >> L) + 1)) > 16) {
        L++;
    }
    const stride = plane.lstride[L];
    const words = plane.lwords[L];
    const cx0 = ix0 >> L;
    const cx1 = ix1 >> L;
    const cy1 = iy1 >> L;
    for (let cy = iy0 >> L; cy <= cy1; cy++) {
        const row = cy * stride;
        for (let cx = cx0; cx <= cx1; cx++) {
            if ((words[row + (cx >>> 5)] >>> (cx & 31)) & 1) return true;
        }
    }
    return false;
};

/**
 * 取（必要时建）某个剪影的位平面。
 * @param {Silhouette} sil - 剪影。
 * @param {boolean} linear - 要膨胀版（`isTouchingLinear` 的那条路）还是原版。
 * @returns {?object} 位平面；剪影没数据时返回 null。
 */
const planeFor = (sil, linear) => {
    const data = sil._colorData;
    if (!data) return null;
    const w = sil._width;
    const h = sil._height;
    if (!(w > 0) || !(h > 0) || (w | 0) !== w || (h | 0) !== h) return null;
    // 扩展把 `_width` / `_height` 改大过，数据不够读——退回逐点路径，别读越界。
    if (data.length < w * h * 4) return null;

    let entry = __cache.get(sil);
    if (!entry || entry.w !== w || entry.h !== h || entry.data !== data) {
        entry = {w, h, data, base: null, dilated: null};
        __cache.set(sil, entry);
    }
    // 0 层位图是两条路的共同底座：膨胀版从它推。建出来就立刻配好金字塔，
    // 免得「先走了 linear、后来才走 nearest」时 base 手里没有金字塔。
    if (!entry.base) {
        entry.base = buildBase(data, w, h);
        buildPyramid(entry.base);
    }
    if (!linear) return entry.base;
    if (!entry.dilated) {
        entry.dilated = buildDilated(entry.base);
        buildPyramid(entry.dilated);
    }
    return entry.dilated;
};

/**
 * 两种计划共用的后半截：验逆矩阵、取位平面、把数字抄进计划。
 * 前半截（哪些方法必须是原装的）两边不一样，各自验各自的。
 * @param {object} plan - 计划对象，就地填。
 * @param {Drawable} drawable - drawable。
 * @param {Silhouette} sil - 它的剪影。
 * @param {boolean} linear - 要膨胀平面还是 0 层平面。
 * @returns {boolean} 能不能走快路径。
 */
const __fillGeometry = (plan, drawable, sil, linear) => {
    // 逆矩阵必须是纯仿射：m[3] = m[7] = 0、m[15] = 1，透视除数 d 于是恒等于 1，
    // 除法可以整个去掉，世界矩形到纹理矩形的推断也才成立。
    const m = drawable._inverseMatrix;
    if (m[3] !== 0 || m[7] !== 0 || m[15] !== 1) return false;
    // 缩放为 0 的角色逆矩阵里会出现 Infinity / NaN。逐点路径上它们照样答 false，
    // 但块粗筛里 NaN 会把比较全变成 false、从而**跳过**本该扫的块，所以直接不走快路径。
    const m0 = m[0];
    const m1 = m[1];
    const m4 = m[4];
    const m5 = m[5];
    const m12 = m[12];
    const m13 = m[13];
    if (!(isFinite(m0) && isFinite(m1) && isFinite(m4) &&
        isFinite(m5) && isFinite(m12) && isFinite(m13))) return false;

    const plane = planeFor(sil, linear);
    if (!plane) return false;

    plan.m0 = m0;
    plan.m1 = m1;
    plan.m4 = m4;
    plan.m5 = m5;
    plan.m12 = m12;
    plan.m13 = m13;
    // 纹理坐标的缩放用的是剪影尺寸 - 1（`colorAtNearest` 的约定），
    // 而位平面的边界用的是平面自己的尺寸——膨胀平面比剪影宽一格，两者不能混。
    plan.wm1 = sil._width - 1;
    plan.hm1 = sil._height - 1;
    plan.pw = plane.w;
    plan.ph = plane.h;
    plan.offX = plane.offX;
    plan.offY = plane.offY;
    plan.stride = plane.stride;
    plan.words = plane.words;
    plan.plane = plane;
    return true;
};

/**
 * 给一个 drawable 填一份「快路径计划」。**每次查询一次**，不在像素热路径上。
 *
 * 任何一条不成立就返回 false，调用方退回逐点的参考等价路径：
 * - `isTouching` 不是原装的 nearest / linear 两个之一（被扩展换过，或者是
 *   `_isTouchingNever`）；
 * - 皮肤或剪影上的 `isTouching*` 被猴补丁换过——直接读位图会**静默绕过**它们，
 *   物理软体表面会不声不响地失效；
 * - 开了 mosaic / pixelate / whirl / fisheye 中任何一个：映射不再是仿射的，
 *   而且 mosaic 的 `% 1` 是多值的，「世界矩形 → 纹理矩形」的推断根本不成立；
 * - 逆矩阵不是纯仿射（理论上 2D 变换一定是，这里仍然验一次，不成立就不赌）；
 * - 剪影没有像素数据。
 *
 * 注意 `_getColor` 被换掉不在此列：原装的 `isTouchingNearest` / `isTouchingLinear`
 * 走的是模块私有的 `getPoint`，根本不经过 `_getColor`，换了它本来就不影响碰撞。
 *
 * @param {object} plan - 复用的计划对象，就地填。
 * @param {Drawable} drawable - 已经 `updateCPURenderAttributes()` 过的 drawable。
 * @returns {boolean} 能不能走快路径。
 */
const fillPlan = (plan, drawable) => {
    const fn = drawable.isTouching;
    let linear;
    if (fn === drawable._isTouchingNearest) linear = false;
    else if (fn === drawable._isTouchingLinear) linear = true;
    else return false;

    if (drawable.enabledShapeEffects !== 0) return false;

    const skin = drawable.skin;
    if (!skin ||
        skin.isTouchingNearest !== Skin.prototype.isTouchingNearest ||
        skin.isTouchingLinear !== Skin.prototype.isTouchingLinear) return false;

    const sil = skin._silhouette;
    if (!sil ||
        sil.isTouchingNearest !== Silhouette.prototype.isTouchingNearest ||
        sil.isTouchingLinear !== Silhouette.prototype.isTouchingLinear) return false;
    const getColor = sil._getColor;
    if (getColor !== __stockGetColor && getColor !== __stockGetColorPremultiplied) return false;

    return __fillGeometry(plan, drawable, sil, linear);
};

/**
 * 给一个 drawable 填一份「颜色采样快路径计划」。**每次查询一次**。
 *
 * 和 `fillPlan` 分开是因为 `isTouchingColor` 走的是另一套东西：
 * - 平面一律取 0 层（nearest）。`Drawable.sampleColor4b` 里那行 linear 分支被上游
 *   注释掉了，颜色采样**永远**走 `colorAtNearest`，膨胀平面在这里会多算一圈；
 * - 不看 `isTouching` 指向哪里：颜色采样根本不经过它；
 * - 反过来要多验两样。`colorAtNearest` 必须是原装的：physics 的 `point-surface` /
 *   `soft-image-sampling` 会把它整个换掉，直接读位图就会静默绕过它们。
 *   `_getColor` 必须是**非预乘**那一个：这份计划的用处是「位为 0 就整个跳过不采样」，
 *   而它要求「alpha 为 0 ⇒ 采出来的 RGB 也是 0」——非预乘那条路把 RGB 乘 alpha/255，
 *   这是**算出来的**；预乘剪影（画笔皮肤、readPixels 来的）理论上也满足，但那是对
 *   数据来源的假设，代码证明不了，所以不赌，照常采样。
 *
 * @param {object} plan - 复用的计划对象，就地填。
 * @param {Drawable} drawable - 已经 `updateCPURenderAttributes()` 过的 drawable。
 * @returns {boolean} 能不能走快路径。
 */
const fillColorPlan = (plan, drawable) => {
    if (drawable.enabledShapeEffects !== 0) return false;

    const skin = drawable.skin;
    if (!skin) return false;

    const sil = skin._silhouette;
    if (!sil || sil.colorAtNearest !== Silhouette.prototype.colorAtNearest) return false;
    if (sil._getColor !== __stockGetColor) return false;

    return __fillGeometry(plan, drawable, sil, false);
};

/**
 * 新建一个空的计划对象。字段一次写全，免得后面变成字典模式。
 * @returns {object} 计划对象。
 */
const makePlan = () => ({
    m0: 0,
    m1: 0,
    m4: 0,
    m5: 0,
    m12: 0,
    m13: 0,
    wm1: 0,
    hm1: 0,
    pw: 0,
    ph: 0,
    offX: 0,
    offY: 0,
    stride: 0,
    words: null,
    plane: null
});

/**
 * 全局剪影代次：任何一次 Silhouette#update / updateRegion 都会让它 +1。备忘录已改用每张剪影自己的
 * 版本号（`_maskVersion`），这个只留给外面读。
 * @returns {number} 当前代次。
 */
const silhouetteEpoch = () => __epoch;

module.exports = {
    MAX_LEVEL,
    silhouetteEpoch,
    regionUpdatable,
    makePlan,
    fillPlan,
    fillColorPlan,
    anyInRect,
    planeFor,
    // 只给测试 / 内存统计用。
    _cache: __cache
};
