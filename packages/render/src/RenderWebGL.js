/* eslint-disable camelcase */
const EventEmitter = require('events');

const hull = require('hull.js');
const twgl = require('twgl.js');

const BitmapSkin = require('./BitmapSkin');
const EmptySkin = require('./EmptySkin');
const MediaSkin = require('./MediaSkin');
const Drawable = require('./Drawable');
const Rectangle = require('./Rectangle');
const PenSkin = require('./PenSkin');
const RenderConstants = require('./RenderConstants');
const ShaderManager = require('./ShaderManager');
const SVGSkin = require('./SVGSkin');
const Skin = require('./Skin');
const TextBubbleSkin = require('./TextBubbleSkin');
const CanvasSkin = require('./CanvasSkin');
const SceneSkin = require('./SceneSkin');
const TextureBudget = require('./TextureBudget');
const TextureAtlas = require('./TextureAtlas');
const EffectTransform = require('./EffectTransform');
const log = require('./util/log');

const __isTouchingDrawablesPoint = twgl.v3.create();
const __candidatesBounds = new Rectangle();
const __fenceBounds = new Rectangle();
const __touchingColor = new Uint8ClampedArray(4);
const __blendColor = new Uint8ClampedArray(4);

const GandiShaderManager = require('./GandiShaderManager');
const LightingPipeline = require('./lighting/LightingPipeline');
const Compositor = require('./composite/Compositor');
const TilemapRenderer = require('./tilemap/TilemapRenderer');
// const GandiMultiPass = require('./shaders/GandiMultiPass');


const LayerManager = require('./LayerManager');
const SpatialGrid = require('./SpatialGrid');
// 只给测试用的参考实现，见该文件顶部的说明和四条红线。
const CollisionReference = require('./CollisionReference');
const CollisionMask = require('./CollisionMask');
const {indexOfFromEnds, removeAt} = require('./util/ordered-array');

// More pixels than this and we give up to the GPU and take the cost of readPixels
// Width * Height * Number of drawables at location
const __cpuTouchingColorPixelCount = 4e4;

/*
 * 换上的矢量造型最多等这么久（毫秒）还没画好，就照原来那样先换上空图。见 updateDrawableSkinId。
 * 原来是 500：作品刚开始、几个角色同时播逐帧动画时，排队的造型半秒内转不完，等过了就换成空图 —— 舞台上的
 * 停一下远没有一闪一空难受。图片总会到（坏图在 _startImage 里会当场标成空的，picturePending 随即为假），
 * 这个上限只防「永远不到」，所以放宽到两秒。
 */
const SKIN_HOLD_MS = 2000;

// ------------------------------------------------------------------ 融合碰撞扫描
//
// `isTouchingDrawables` 原来每个像素每个 drawable 要付：一次实例属性上的方法调用
// （`drawable.isTouching` 每次 `updateCPURenderAttributes` 重新赋值，调用点多态）、
// 一次投影变换（10 乘 2 除）、把结果写进一个共享 Float32Array、再经
// drawable → skin → silhouette 三层方法调用去读 RGBA 里的第 4 个字节。实测 66 ns，
// 同一份数学手写内联是 17.5 ns。
//
// 这里把整条链拍平成一个循环：
// - 逆矩阵是**纯仿射**的（m[3] = m[7] = 0、m[15] = 1，所以透视除数 d 恒等于 1，
//   `fillPlan` 每次查询验一遍，不成立就不走这条路），于是把 x 相关的项提到列循环
//   外面，内层只剩 2 乘 4 加，没有除法；
// - 剪影换成 1 bit/px 的位图（`CollisionMask`），一次取位代替一次字节读；
// - 先按 16×16 的世界块走一遍粗筛，两边都**可证明为空**的块整块跳过。
//
// 浮点必须逐位对齐参考实现，否则 floor 在边界上会翻面：`localPosition` 是
// Float32Array，所以变换结果要 `Math.fround`；加法的结合顺序也照抄
// `(v0*m0) + (v1*m4) + m12`，不能改写成增量累加（累加的舍入和它不同）。
const __FLOAT_EPS = 1e-6;
const __fround = Math.fround;
const __floor = Math.floor;

/** 世界空间粗筛的块边长。16 是「一次粗筛摊到 256 个像素上」和「块够小才剪得动」的折中。 */
const __COARSE_BLOCK = 16;

// ------------------------------------------------------------------ 每层扫描暂存
//
// 扫描要用的暂存件——查询方的计划、候选的计划表和它们的池、`_candidatesBounds` 写并集
// 用的矩形——原来都是模块级的单例。被扩展猴补丁过的 `isTouching` 在扫描内层完全可以
// 回头再调一次 `isTouchingDrawables`（物理的软体表面就是这么挂上去的），那一下会把
// 外层正在用的计划整个写花：答案变错，不报错，不留痕迹。
//
// 所以按**借用深度**分层，嵌套的那次拿下一层，谁也踩不到谁。深度在 `finally` 里还原，
// 扫描里抛异常也不会把层数漏掉。这一层不要钱：一次数组下标读 + 一次自增。
const __candLevels = [];
let __candDepth = 0;

/**
 * 借一层扫描暂存。
 * @returns {object} 这一层的暂存件。
 */
const __acquireCandLevel = () => {
    let lv = __candLevels[__candDepth];
    if (!lv) {
        lv = __candLevels[__candDepth] = {
            union: new Rectangle(),
            selfPlan: null,
            planPool: [],
            candPlans: [],
            colorPool: [],
            colorPlans: []
        };
    }
    __candDepth++;
    return lv;
};

/** 还一层。 */
const __releaseCandLevel = () => {
    __candDepth--;
};

/**
 * `candidates.map(__entryID)`，省掉每次查询新建一个解构箭头函数。
 * @param {object} e - 候选条目。
 * @returns {int} 它的 drawable id。
 */
const __entryID = e => e.id;

/**
 * `Drawable.sampleColor4b` / `RenderWebGL.sampleColor3b` 的原装引用。physics 的
 * `soft-sampling` 直接把 `Drawable.sampleColor4b` 换成自己的 wrapper，颜色快路径
 * 绕过它就会让变形角色的表面颜色静默失效。每次查询比一次。
 */
const __stockSampleColor4b = Drawable.sampleColor4b;
/** @type {?function} 在类定义之后赋值。 */
let __stockSampleColor3b = null;

/**
 * 世界坐标 (x, y) 是否落在这份计划所描述的皮肤的实心像素上。
 * 语义必须和 `Drawable._isTouchingNearest` / `_isTouchingLinear` 完全一致。
 * @param {object} p - `CollisionMask.fillPlan` 填好的计划。
 * @param {number} x - 世界 x（整数）。
 * @param {number} y - 世界 y（整数）。
 * @returns {boolean} 碰上了没有。
 */
const __hitAt = (p, x, y) => {
    let lx = __fround(0.5 - (((x * p.m0) + (y * p.m4)) + p.m12));
    if (lx < __FLOAT_EPS && lx > -__FLOAT_EPS) lx = 0;
    const ix = __floor(lx * p.wm1) - p.offX;
    if (!(ix >= 0) || ix >= p.pw) return false;
    let ly = __fround((((x * p.m1) + (y * p.m5)) + p.m13) + 0.5);
    if (ly < __FLOAT_EPS && ly > -__FLOAT_EPS) ly = 0;
    const iy = __floor(ly * p.hm1) - p.offY;
    if (!(iy >= 0) || iy >= p.ph) return false;
    return ((p.words[(iy * p.stride) + (ix >>> 5)] >>> (ix & 31)) & 1) !== 0;
};

/**
 * 这一整块世界矩形里，这张皮肤**有没有可能**有实心像素。
 *
 * 映射是仿射的，所以轴对齐世界矩形的纹理空间包围盒由四角决定、而且是精确的；
 * 再往外放一个纹理像素，把 `Math.fround` 和近零修正可能带来的半个像素偏差吃掉。
 * 返回 false 一定是真空，所以跳过不改变答案。
 * @param {object} p - 计划。
 * @param {number} x0 - 块左（含）。
 * @param {number} y0 - 块下（含）。
 * @param {number} x1 - 块右（含）。
 * @param {number} y1 - 块上（含）。
 * @returns {boolean} 不能证明为空。
 */
const __blockMaybe = (p, x0, y0, x1, y1) => {
    const ax0 = x0 * p.m0;
    const ax1 = x1 * p.m0;
    const by0 = y0 * p.m4;
    const by1 = y1 * p.m4;
    const tMin = (ax0 < ax1 ? ax0 : ax1) + (by0 < by1 ? by0 : by1) + p.m12;
    const tMax = (ax0 > ax1 ? ax0 : ax1) + (by0 > by1 ? by0 : by1) + p.m12;
    const wm1 = p.wm1;
    // lx = 0.5 - t，所以大小头对调。
    const ix0 = __floor((0.5 - tMax) * wm1) - p.offX - 1;
    const ix1 = __floor((0.5 - tMin) * wm1) - p.offX + 1;

    const cx0 = x0 * p.m1;
    const cx1 = x1 * p.m1;
    const dy0 = y0 * p.m5;
    const dy1 = y1 * p.m5;
    const uMin = (cx0 < cx1 ? cx0 : cx1) + (dy0 < dy1 ? dy0 : dy1) + p.m13;
    const uMax = (cx0 > cx1 ? cx0 : cx1) + (dy0 > dy1 ? dy0 : dy1) + p.m13;
    const hm1 = p.hm1;
    const iy0 = __floor((uMin + 0.5) * hm1) - p.offY - 1;
    const iy1 = __floor((uMax + 0.5) * hm1) - p.offY + 1;

    return CollisionMask.anyInRect(p.plane, ix0, iy0, ix1, iy1);
};

/**
 * 融合扫描：先按块粗筛，再逐像素细扫。
 *
 * 顺序和原实现不同（原来是整列整列地走），但返回的是「有没有任何一个像素两边都
 * 实心」这一个布尔值，和访问顺序无关。
 * @param {Rectangle} bounds - 候选交集的并集，坐标已经取整。
 * @param {object} selfPlan - 查询方的计划。
 * @param {Array<object>} candidates - `_candidatesTouching` 的结果。
 * @param {Array<?object>} plans - 与 candidates 同序的计划；null 表示这个候选走不了快路径。
 * @param {twgl.v3} point - 给走不了快路径的候选用的临时世界坐标。
 * @returns {boolean} 碰上了没有。
 */
const __scanFused = (bounds, selfPlan, candidates, plans, point) => {
    const left = bounds.left;
    const right = bounds.right;
    const bottom = bounds.bottom;
    const top = bounds.top;
    const n = candidates.length;

    for (let bx = left; bx <= right; bx += __COARSE_BLOCK) {
        const bxe = bx + __COARSE_BLOCK - 1 < right ? bx + __COARSE_BLOCK - 1 : right;
        for (let by = bottom; by <= top; by += __COARSE_BLOCK) {
            const bye = by + __COARSE_BLOCK - 1 < top ? by + __COARSE_BLOCK - 1 : top;

            // 查询方在这一块里可证明为空 —— 整块 256 个像素一次跳过。
            if (!__blockMaybe(selfPlan, bx, by, bxe, bye)) continue;
            // 所有候选在这一块里都可证明为空，同样整块跳过。走不了快路径的候选算「可能有」。
            let maybe = false;
            for (let i = 0; i < n; i++) {
                const cp = plans[i];
                if (cp === null || __blockMaybe(cp, bx, by, bxe, bye)) {
                    maybe = true;
                    break;
                }
            }
            if (!maybe) continue;

            for (let x = bx; x <= bxe; x++) {
                for (let y = by; y <= bye; y++) {
                    if (!__hitAt(selfPlan, x, y)) continue;
                    for (let i = 0; i < n; i++) {
                        const cp = plans[i];
                        if (cp === null) {
                            point[0] = x;
                            point[1] = y;
                            if (candidates[i].drawable.isTouching(point)) return true;
                        } else if (__hitAt(cp, x, y)) {
                            return true;
                        }
                    }
                }
            }
        }
    }
    return false;
};

/**
 * `RenderWebGL.sampleColor3b` 的位图加速版。
 *
 * 位图说某个候选在这一点上 alpha 是 0 的，整个跳过不采：`sampleColor4b` 对它只会返回
 * (0, 0, 0, 0)——alpha 为 0 时 `EffectTransform.transformColor` 原样返回，而非预乘那条
 * 取色路径把 RGB 乘了 alpha/255，所以 RGB 也一定是 0。对混色既不贡献颜色，也不改
 * blendAlpha，跳过它和采过它一模一样。`fillColorPlan` 正是按这个前提验的身份。
 *
 * 没有计划的候选（预乘剪影、被猴补丁换过、开了几何特效）照原样采。
 * @param {twgl.v3} vec - 世界坐标，已经填好。
 * @param {Array<object>} candidates - 候选表。
 * @param {Array<?object>} plans - 与 candidates 同序的颜色计划；null 表示照原样采。
 * @param {Uint8ClampedArray} dst - 输出的 color3b。
 * @param {number} x - 世界 x（整数）。
 * @param {number} y - 世界 y（整数）。
 * @returns {Uint8ClampedArray} dst。
 */
const __sampleColor3bMasked = (vec, candidates, plans, dst, x, y) => {
    dst.fill(0);
    let blendAlpha = 1;
    for (let index = 0; blendAlpha !== 0 && index < candidates.length; index++) {
        const cp = plans[index];
        if (cp !== null && !__hitAt(cp, x, y)) continue;
        Drawable.sampleColor4b(vec, candidates[index].drawable, __blendColor);
        // Equivalent to gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        dst[0] += __blendColor[0] * blendAlpha;
        dst[1] += __blendColor[1] * blendAlpha;
        dst[2] += __blendColor[2] * blendAlpha;
        blendAlpha *= (1 - (__blendColor[3] / 255));
    }
    dst[0] += blendAlpha * 255;
    dst[1] += blendAlpha * 255;
    dst[2] += blendAlpha * 255;
    return dst;
};

/**
 * 给候选表建一排颜色采样计划。
 * @param {Array<object>} candidates - 候选表。
 * @param {object} lv - 候选池的这一层。
 * @returns {Array<?object>} 与 candidates 同序的计划表。
 */
const __fillColorPlans = (candidates, lv) => {
    const n = candidates.length;
    const plans = lv.colorPlans;
    const pool = lv.colorPool;
    plans.length = n;
    for (let i = 0; i < n; i++) {
        const pooled = pool[i] || (pool[i] = CollisionMask.makePlan());
        plans[i] = CollisionMask.fillColorPlan(pooled, candidates[i].drawable) ? pooled : null;
    }
    return plans;
};

// ------------------------------------------------------------------ 碰撞结果备忘录（层 1）
//
// 今天一次 `touching sprite?` 的答案用完就扔。一个 `forever` 循环、一个 warp 里的
// `repeat`、同一段脚本里连问两次同一个角色，每次都从头重推一遍，哪怕这中间**什么
// 都没动**。这里把答案记在提问方的 drawable 上，下一次同样的提问直接答。
//
// 一个残留的 `true` 是极难查的玩法 bug，所以键取得很保守，宁可多作废：
//
//   1. 渲染帧代次 `_collisionFrame`（每次 `draw()` 一进来就 +1，不管脏不脏）。
//      备忘录活不过一帧，这是所有「我们没法用代次发现的变化」的兜底——尤其是
//      gandi-engine 那几个扩展在自己的每帧钩子里换掉 `isTouching` / `isTouchingNearest`
//      又换回来。warp 循环整个跑在一帧里，所以该命中的还是命中。
//   2. 参与扫描的每张剪影自己的版本号 `_maskVersion`（CollisionMask 在 `update` /
//      `updateRegion` 时推，记在第 5 条的指纹里）。画笔皮肤往同一个数组里重写，靠身份比较
//      发现不了。原来是一个全局代次：画笔层每帧画一笔，所有角色的备忘录跟着全部作废。
//   3. 提问方的 `_collisionGen`：位置 / 方向 / 缩放 / 可见性 / 特效 / 皮肤 / 凸包，
//      见 `Drawable` 里那一排 `_collisionGen++`。
//   4. 候选集合**逐个**比对：id、`_allDrawables[id]` 的对象身份（id 位上换了个新
//      drawable 也算变）、以及各自的 `_collisionGen`。候选表是调用方每次新建的数组，
//      身份比不了，只能比内容；这一趟 O(n) 的整数比较是这个 API 形状下的地板。
//   5. 真正参与过像素扫描的那几个 drawable（以及提问方自己）的「方法身份指纹」：
//      `isTouching` / `skin.isTouchingNearest|Linear` / `silhouette.isTouchingNearest|Linear`
//      / `silhouette._getColor` / `silhouette._width|_height|_colorData` / `_transformedHullPoints`。
//      扩展是直接往实例上赋值来猴补丁的，赋值不经过任何代次；指纹对不上就重算。
//      一个候选都没过包围盒预筛时这一趟省掉：那种情况答案只由包围盒决定，和取样无关。
//
// 这几条里任何一条不成立，就走全路径，全路径结束时再把备忘录重写一遍。

/**
 * 备忘录的命中统计。三个整数自增，量级在 1 ns 以下，留着是因为「命中率多少」是
 * 判断这一层值不值的唯一依据，而它从外面看不出来。探针读它，产品代码不读。
 * @type {{hits: number, misses: number, tooMany: number}}
 */
const __memoStats = {hits: 0, misses: 0, tooMany: 0};

/**
 * 过了预筛、真的参与了扫描的候选，最多给几个建指纹；再多就整个不记备忘录。
 *
 * 指纹是每个候选十来次属性读写，800 个克隆体挤成一堆时（每一个都过得了包围盒）
 * 光建指纹就比整次查询还贵，而这种场面里提问方各不相同、备忘录一次也命中不了。
 * 备忘录要服务的是「同一个问题反复问」，那种场面候选本来就少。
 */
const __MEMO_MAX_HOT = 16;

/** 指纹里每个 drawable 占几格。 */
const __FP_STRIDE = 13;

/**
 * 把一个 drawable 上「会改变碰撞语义、又不经过代次」的引用抄进指纹数组。
 * @param {Drawable} d - drawable。
 * @param {Array} fp - 指纹数组。
 * @param {number} base - 写入起点。
 * @returns {void}
 */
const __fingerprint = (d, fp, base) => {
    const skin = d.skin;
    const sil = skin ? skin._silhouette : null;
    fp[base] = d.isTouching;
    fp[base + 1] = skin;
    fp[base + 2] = skin ? skin.isTouchingNearest : null;
    fp[base + 3] = skin ? skin.isTouchingLinear : null;
    fp[base + 4] = sil ? sil.isTouchingNearest : null;
    fp[base + 5] = sil ? sil.isTouchingLinear : null;
    fp[base + 6] = d._transformedHullPoints;
    // physics/point-surface.js 直接写 _width / _height，光照那几个直接换 _colorData /
    // _getColor —— 全都不经过任何代次，只能靠身份比对。
    fp[base + 7] = sil ? sil._width : 0;
    fp[base + 8] = sil ? sil._height : 0;
    fp[base + 9] = sil ? sil._colorData : null;
    fp[base + 10] = sil ? sil._getColor : null;
    // 剪影本身和它的版本号（CollisionMask 在 update / updateRegion 时推）：画笔层往同一个数组里
    // 局部写，身份比不出来，只能看版本。原来这里靠一个全局代次，任何一张剪影变了所有备忘录都作废。
    fp[base + 11] = sil;
    fp[base + 12] = sil ? sil._maskVersion : 0;
};

/**
 * 指纹还对得上吗。
 * @param {Drawable} d - drawable。
 * @param {Array} fp - 指纹数组。
 * @param {number} base - 起点。
 * @returns {boolean} 对得上。
 */
const __fingerprintSame = (d, fp, base) => {
    const skin = d.skin;
    if (fp[base] !== d.isTouching || fp[base + 1] !== skin) return false;
    if (fp[base + 6] !== d._transformedHullPoints) return false;
    if (!skin) return true;
    if (fp[base + 2] !== skin.isTouchingNearest || fp[base + 3] !== skin.isTouchingLinear) return false;
    // 剪影是用到时才读回的（画笔层、场景层、画布类皮肤）：画过了还没读回，版本号还是旧的，
    // 但下一次查询一读回答案就变了。这种时候不认备忘录。
    if (skin._silhouetteDirty === true || skin._silhouetteStale === true) return false;
    const sil = skin._silhouette;
    if (fp[base + 11] !== sil) return false;
    if (!sil) return fp[base + 4] === null && fp[base + 5] === null;
    return fp[base + 12] === sil._maskVersion &&
        fp[base + 4] === sil.isTouchingNearest && fp[base + 5] === sil.isTouchingLinear &&
        fp[base + 7] === sil._width && fp[base + 8] === sil._height &&
        fp[base + 9] === sil._colorData && fp[base + 10] === sil._getColor;
};

/**
 * 备忘录还作数吗。
 * @param {RenderWebGL} renderer - 渲染器。
 * @param {Drawable} self - 提问方。
 * @param {object} memo - 备忘录。
 * @param {Array<int>} candidateIDs - 这次的候选表。
 * @returns {boolean} 可以直接用 `memo.result`。
 */
const __memoValid = (renderer, self, memo, candidateIDs) => {
    const n = candidateIDs.length;
    // 剪影动没动不再看全局代次，看参与扫描的那几张各自的版本号（指纹第 11、12 格）。没有候选过
    // 预筛时答案只由包围盒决定，和任何剪影的像素无关。
    if (memo.n !== n ||
        memo.frame !== renderer._collisionFrame ||
        memo.selfGen !== self._collisionGen ||
        memo.selfHull !== self._transformedHullPoints) return false;

    const ids = memo.ids;
    const ds = memo.drawables;
    const gens = memo.gens;
    const all = renderer._allDrawables;
    for (let i = 0; i < n; i++) {
        const id = candidateIDs[i];
        if (ids[i] !== id) return false;
        const d = ds[i];
        if (all[id] !== d) return false;
        if (d && d._collisionGen !== gens[i]) return false;
    }

    // 参与过扫描的那几个（第 0 位是提问方自己）的方法身份。一个候选都没过预筛时
    // 答案只由包围盒决定，和任何取样方法无关，那一趟指纹根本没建。
    const hot = memo.hot;
    if (hot.length === 0) return true;
    const fp = memo.fp;
    if (!__fingerprintSame(self, fp, 0)) return false;
    for (let i = 0; i < hot.length; i++) {
        if (!__fingerprintSame(hot[i], fp, (i + 1) * __FP_STRIDE)) return false;
    }
    return true;
};

/**
 * 把这次的查询和答案记下来。
 * @param {RenderWebGL} renderer - 渲染器。
 * @param {Drawable} self - 提问方。
 * @param {Array<int>} candidateIDs - 候选表。
 * @param {Array<object>} candidates - 过了预筛、真的参与了扫描的那几个。
 * @param {boolean} result - 答案。
 * @returns {boolean} 原样返回 `result`，方便写成一行。
 */
const __memoStore = (renderer, self, candidateIDs, candidates, result) => {
    if (candidates.length > __MEMO_MAX_HOT) {
        // 记不起就别记，留着的旧条目也要作废，免得它比现在还新。
        self._touchMemo = null;
        __memoStats.tooMany++;
        return result;
    }
    __memoStats.misses++;
    const n = candidateIDs.length;
    let memo = self._touchMemo;
    if (memo === null || memo.ids.length !== n) {
        memo = self._touchMemo = {
            frame: 0,
            selfGen: 0,
            selfHull: null,
            n: 0,
            result: false,
            ids: new Array(n),
            drawables: new Array(n),
            gens: new Array(n),
            hot: [],
            fp: []
        };
    }
    const all = renderer._allDrawables;
    const ids = memo.ids;
    const ds = memo.drawables;
    const gens = memo.gens;
    for (let i = 0; i < n; i++) {
        const id = candidateIDs[i];
        const d = all[id];
        ids[i] = id;
        ds[i] = d;
        gens[i] = d ? d._collisionGen : 0;
    }
    const hot = memo.hot;
    const nHot = candidates.length;
    if (hot.length !== nHot) hot.length = nHot;
    if (nHot !== 0) {
        const fp = memo.fp;
        const need = (nHot + 1) * __FP_STRIDE;
        if (fp.length !== need) fp.length = need;
        __fingerprint(self, fp, 0);
        for (let i = 0; i < nHot; i++) {
            const d = candidates[i].drawable;
            hot[i] = d;
            __fingerprint(d, fp, (i + 1) * __FP_STRIDE);
        }
    }
    memo.n = n;
    memo.frame = renderer._collisionFrame;
    memo.selfGen = self._collisionGen;
    memo.selfHull = self._transformedHullPoints;
    memo.result = result;
    return result;
};

/**
 * @callback RenderWebGL#idFilterFunc
 * @param {int} drawableID The ID to filter.
 * @return {bool} True if the ID passes the filter, otherwise false.
 */

/**
 * Maximum touch size for a picking check.
 * @todo Figure out a reasonable max size. Maybe this should be configurable?
 * @type {Array<int>}
 * @memberof RenderWebGL
 */
const MAX_TOUCH_SIZE = [3, 3];

/**
 * Passed to the uniforms for mask in touching color
 */
const MASK_TOUCHING_COLOR_TOLERANCE = 2;

/** The ghost effect's bit in a drawable's enabledEffects. */
const GHOST_MASK = ShaderManager.EFFECT_INFO.ghost.mask;

/** The corners of clip space, as x, y pairs; see _updateCullRects. */
const CLIP_CORNERS = [-1, -1, 1, -1, -1, 1, 1, 1];

/**
 * Maximum number of pixels in either dimension of "extracted drawable" data
 * @type {int}
 */
const MAX_EXTRACTED_DRAWABLE_DIMENSION = 2048;

/**
 * Determines if the mask color is "close enough" (only test the 6 top bits for
 * each color).  These bit masks are what scratch 2 used to use, so we do the same.
 * @param {Uint8Array} a A color3b or color4b value.
 * @param {Uint8Array} b A color3b or color4b value.
 * @returns {boolean} If the colors match within the parameters.
 */
const maskMatches = (a, b) => (
    // has some non-alpha component to test against
    a[3] > 0 &&
    (a[0] & 0b11111100) === (b[0] & 0b11111100) &&
    (a[1] & 0b11111100) === (b[1] & 0b11111100) &&
    (a[2] & 0b11111100) === (b[2] & 0b11111100)
);

/**
 * Determines if the given color is "close enough" (only test the 5 top bits for
 * red and green, 4 bits for blue).  These bit masks are what scratch 2 used to use,
 * so we do the same.
 * @param {Uint8Array} a A color3b or color4b value.
 * @param {Uint8Array} b A color3b or color4b value / or a larger array when used with offsets
 * @param {number} offset An offset into the `b` array, which lets you use a larger array to test
 *                  multiple values at the same time.
 * @returns {boolean} If the colors match within the parameters.
 */
const colorMatches = (a, b, offset) => (
    (a[0] & 0b11111000) === (b[offset + 0] & 0b11111000) &&
    (a[1] & 0b11111000) === (b[offset + 1] & 0b11111000) &&
    (a[2] & 0b11110000) === (b[offset + 2] & 0b11110000)
);

/**
 * Sprite Fencing - The number of pixels a sprite is required to leave remaining
 * onscreen around the edge of the staging area.
 * @type {number}
 */
const FENCE_WIDTH = 15;
const SLOT_MATRIX = Drawable.SLOT_OFFSETS.MATRIX;
const SLOT_SCALE = Drawable.SLOT_OFFSETS.SCALE;


/**
 * 一张正交投影（可以带旋转、缩放、平移）对着的舞台范围：裁剪空间的四个角反算回舞台坐标，取外接框。
 * @param {Array<number>} m 4×4 列主序矩阵。
 * @returns {?Array<number>} [中心 x, 中心 y, 宽, 高]；矩阵不可逆时是 null。
 */
const viewOfProjection = m => {
    if (!m) return null;
    const a = m[0];
    const b = m[1];
    const c = m[4];
    const d = m[5];
    const det = (a * d) - (b * c);
    if (!det || !Number.isFinite(det)) return null;
    const tx = m[12];
    const ty = m[13];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < 4; i++) {
        const px = (i & 1 ? 1 : -1) - tx;
        const py = (i & 2 ? 1 : -1) - ty;
        const x = ((d * px) - (c * py)) / det;
        const y = ((a * py) - (b * px)) / det;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    return [(minX + maxX) / 2, (minY + maxY) / 2, maxX - minX, maxY - minY];
};

class RenderWebGL extends EventEmitter {
    /**
     * Check if this environment appears to support this renderer before attempting to create an instance.
     * Catching an exception from the constructor is also a valid way to test for (lack of) support.
     * @param {canvas} [optCanvas] - An optional canvas to use for the test. Otherwise a temporary canvas will be used.
     * @returns {boolean} - True if this environment appears to support this renderer, false otherwise.
     */
    static isSupported (optCanvas) {
        try {
            optCanvas = optCanvas || document.createElement('canvas');
            const options = {alpha: false, stencil: true, antialias: false};
            return !!(
                optCanvas.getContext('webgl', options) ||
                optCanvas.getContext('experimental-webgl', options) ||
                optCanvas.getContext('webgl2')
            );
        } catch (e) {
            return false;
        }
    }

    /**
     * Ask TWGL to create a rendering context with the attributes used by this renderer.
     * @param {canvas} canvas - attach the context to this canvas.
     * @returns {WebGLRenderingContext} - a TWGL rendering context (backed by either WebGL 1.0 or 2.0).
     * @private
     */
    static _getContext (canvas) {
        const contextAttribs = {alpha: false, stencil: true, antialias: false};
        // twgl.getContext tries WebGL 2.0 first and falls back to WebGL 1.0.
        return twgl.getContext(canvas, contextAttribs);
    }

    /**
     * Create a renderer for drawing Scratch sprites to a canvas using WebGL.
     * Coordinates will default to Scratch 2.0 values if unspecified.
     * The stage's "native" size will be calculated from the these coordinates.
     * For example, the defaults result in a native size of 480x360.
     * Queries such as "touching color?" will always execute at the native size.
     * @see RenderWebGL#setStageSize
     * @see RenderWebGL#resize
     * @param {canvas} canvas The canvas to draw onto.
     * @param {int} [xLeft=-240] The x-coordinate of the left edge.
     * @param {int} [xRight=240] The x-coordinate of the right edge.
     * @param {int} [yBottom=-180] The y-coordinate of the bottom edge.
     * @param {int} [yTop=180] The y-coordinate of the top edge.
     * @constructor
     * @listens RenderWebGL#event:NativeSizeChanged
     */
    constructor (canvas, xLeft, xRight, yBottom, yTop) {
        super();

        /** @type {WebGLRenderingContext} */
        const gl = this._gl = RenderWebGL._getContext(canvas);
        if (!gl) {
            throw new Error('Could not get WebGL context: this browser or environment may not support WebGL.');
        }

        /*
         * Puts drawArraysInstanced and vertexAttribDivisor on the context: on WebGL 2 they are
         * already there, on WebGL 1 they come from ANGLE_instanced_arrays. Their presence is what
         * decides whether sprites can be batched; see _drawInstancedRun.
         */
        twgl.addExtensionsToContext(gl);
        /**
         * Whether sprites sharing a costume can be drawn in one call.
         * @type {boolean}
         * @private
         */
        this._instancingSupported = typeof gl.drawArraysInstanced === 'function' &&
            typeof gl.vertexAttribDivisor === 'function';

        /**
         * How much batching happened, for checking that it is working.
         * @type {{batches: number, sprites: number}}
         */
        this._batchStats = {batches: 0, sprites: 0};

        /** 成批画的遍数，给皮肤上一遍一份的记录作废用（见 _drawThese 的 resolveBatch） */
        this._batchPass = 0;

        /**
         * The largest texture edge this GPU takes; whole-costume textures are kept under it.
         * @type {number}
         */
        this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;

        /**
         * Bookkeeping for costumes drawn from tiles (see SVGSkin.tilesFor): how many tiles exist
         * across all skins, which frame this is (tiles remember the frame they were last drawn
         * in, for eviction), how many were rasterised this frame and until when more may be.
         */
        this._tileCount = 0;
        this._frameId = 0;

        /**
         * The account of costume texture memory, with a ceiling; see TextureBudget.
         * @type {TextureBudget}
         */
        this.textureBudget = new TextureBudget();
        this.textureBudget.setViewport(canvas.width, canvas.height);
        /*
         * The browser took the GPU context away: whatever this machine has room for, it is less
         * than the budget assumed. The editor makes a new renderer on the same canvas afterwards;
         * that one starts from the lowered limits (TextureBudget.sessionPressure). One listener
         * per canvas, however many renderers it has had.
         */
        if (canvas.addEventListener && !canvas.__textureBudgetWatch) {
            canvas.__textureBudgetWatch = true;
            canvas.addEventListener('webglcontextlost', () => {
                TextureBudget.sessionPressure = Math.max(TextureBudget.MIN_PRESSURE, TextureBudget.sessionPressure / 2);
            });
        }
        /** 碰撞结果备忘录的帧代次，见文件顶上那段说明。 */
        this._collisionFrame = 0;
        /**
         * 空间网格（见 SpatialGrid）：第一次有人问「谁挨着谁」时才建。
         * @type {?SpatialGrid}
         */
        this._spatialGrid = null;
        /** 网格问句的暂存：挨着的条目、候选下标。只在不调外部代码的那一段里用，嵌套问句碰不到。 */
        this._sgNear = [];
        this._sgIdx = [];
        /** pick 的票数，按候选下标。 */
        this._pickHits = new Int32Array(64);
        this._tilesThisFrame = 0;
        this._tileDeadline = 0;
        /** Set by _drawTiled when a tile had to be stood in for: the next frame must be drawn too. */
        this._tilesPending = false;

        /**
         * How many tile draws happened, for checking that tiling is working.
         * @type {{drawables: number, tiles: number, missing: number}}
         */
        this._tileStats = {drawables: 0, tiles: 0, missing: 0};

        /** Skins of sprites just off screen and the scales they are wanted at, three entries each; see _drawThese. */
        this._prefetchQueue = [];

        /** Scratch space for culling; see _updateCullRects. */
        this._cullScratch = {
            inverse: twgl.m4.identity(),
            point: twgl.v3.create(),
            view: [0, 0, 0, 0],
            near: [0, 0, 0, 0]
        };

        /** Scratch space for _drawTiled, so a tiled sprite allocates nothing per frame. */
        this._tileScratch = {
            inverse: twgl.m4.identity(),
            unproject: twgl.m4.identity(),
            point: twgl.v3.create(),
            scale: [0, 0],
            uniforms: {}
        };

        /** @type {RenderWebGL.UseGpuModes} */
        this._useGpuMode = RenderWebGL.UseGpuModes.Automatic;

        /** @type {Drawable[]} */
        /**
         * Filtering last applied to each texture, so it is not re-applied per drawable.
         * See _setTextureMinMag.
         * @type {WeakMap<WebGLTexture, number>}
         * @private
         */
        this._textureMinMag = new WeakMap();

        this._allDrawables = [];

        /**
         * 会动的皮肤（GIF、视频）：draw() 每次进来先问它们要不要换画面，见 MediaSkin。
         * @type {Set<MediaSkin>}
         */
        this._mediaSkins = new Set();

        /**
         * 场景画面（见 SceneSkin）：draw() 每次在主绘制之前把它们各画一遍。没有的时候 draw() 只多一次
         * size 比较。
         * @type {Set<SceneSkin>}
         */
        this._sceneSkins = new Set();

        /**
         * 离屏组：有 drawable、但不在主绘制表里的场景（被别的角色当造型看着的后台场景）。
         * key -> {list: drawableID[], groupOf: Map<drawableID, 图层组名>}。不在 _drawList 里，
         * 所以主绘制、点选、碰撞（默认候选都是 _drawList）天然看不见它们，只画进 SceneSkin。
         * @type {Map<string, {list: Array<int>, groupOf: Map<int, string>}>}
         */
        this._offstage = new Map();

        /**
         * 新建的 drawable 直接放进哪个离屏组；null 是平常的主绘制表。VM 给一个场景整批建 drawable 时
         * 打开、建完关掉（setDrawableTargetGroup）。
         * @type {?string}
         */
        this._createOffstage = null;

        /**
         * 换上了还没栅格化好的矢量造型、暂时还穿着旧造型的角色：drawable → {skin, until}。见 updateDrawableSkinId。
         * @type {Map<Drawable, {skin: Skin, until: number}>}
         */
        this._skinHolds = new Map();

        /**
         * 宿主可以给的解码器。gif：没有 ImageDecoder 的浏览器里用它把动图解成帧，
         * `bytes => {width, height, repeat, frames: [{image, delayMs}]}`，可以返回 Promise。
         * @type {{gif: ?function}}
         */
        this.mediaDecoders = {gif: null};

        /** @type {Skin[]} */
        this._allSkins = [];

        /** @type {Array<int>} */
        this._drawList = [];

        /**
         * drawableID -> 在 _drawList 里的下标，getDrawableOrder 的缓存，读时校验。
         * @type {Array<int>}
         */
        this._drawOrderIndex = [];

        // A list of layer group names in the order they should appear
        // from furthest back to furthest in front.
        /** @type {Array<String>} */
        this._groupOrdering = [];

        /**
         * @typedef LayerGroup
         * @property {int} groupIndex The relative position of this layer group in the group ordering
         * @property {int} drawListOffset The absolute position of this layer group in the draw list
         * This number gets updated as drawables get added to or deleted from the draw list.
         */

        // Map of group name to layer group
        /** @type {Object.<string, LayerGroup>} */
        this._layerGroups = {};

        /** @type {int} */
        this._nextDrawableId = RenderConstants.ID_NONE + 1;

        /** @type {int} */
        this._nextSkinId = RenderConstants.ID_NONE + 1;

        /** @type {module:twgl/m4.Mat4} */
        this._projection = twgl.m4.identity();

        /** @type {ShaderManager} */
        this._shaderManager = new ShaderManager(gl);

        /** @type {HTMLCanvasElement} */
        this._tempCanvas = document.createElement('canvas');

        /** @type {any} */
        this._regionId = null;

        /** @type {function} */
        this._exitRegion = null;

        /** @type {object} */
        this._backgroundDrawRegionId = {
            enter: () => this._enterDrawBackground(),
            exit: () => this._exitDrawBackground()
        };

        /** @type {Array.<snapshotCallback>} */
        this._snapshotCallbacks = [];

        /** @type {Array<number>} */
        // Don't set this directly-- use setBackgroundColor so it stays in sync with _backgroundColor3b
        this._backgroundColor4f = [0, 0, 0, 1];

        /** @type {Uint8ClampedArray} */
        // Don't set this directly-- use setBackgroundColor so it stays in sync with _backgroundColor4f
        this._backgroundColor3b = new Uint8ClampedArray(3);

        // tw: track id of pen skin
        this._penSkinId = null;

        /**
         * 所有活着的画笔层（PenSkin 建的时候自己登记、dispose 时注销，扩展经 exports 自己 new 的也算）。
         * syncPenViews 只看它们。
         * @type {Set<PenSkin>}
         */
        this._penSkins = new Set();

        this.useHighQualityRender = false;

        this.offscreenTouching = false;

        this.dirty = true;

        // post effects should be redrawn or not
        this.peDirty = true;

        /**
         * 场景帧缓冲（见 _createFBO）。对外的 `renderer.fbo` 是取值器，被读就记下这一帧（_fboReadFrame）：
         * 没有后处理、没有光照时场景直接画进默认帧缓冲（见 _canDrawDirect），不再「先画进 FBO、再整屏拷到屏幕」；
         * 有人读 `fbo`（老扩展拿它的颜色纹理）就退回老路径，让那张纹理里是这一帧的画面。
         * 渲染器自己用 `_fbo`，不经过取值器。
         * @type {?object}
         */
        this._fbo = null;
        /** 最近一次有人从外面读 `renderer.fbo` 时的帧号。 */
        this._fboReadFrame = -Infinity;
        /** 渲染器自己在读 fbo（同步、后处理、光照合成）时为真，这时的读不记帧号。 */
        this._fboInternal = false;
        /** requireSceneTexture 的引用计数：大于 0 时一律走 FBO 老路径。 */
        this._sceneTextureUsers = 0;
        /** 上一帧走的是不是直画路径；换路径的那一帧整帧重画（FBO 里可能是旧画面）。 */
        this._directDraw = false;
        /** 两条路径各画了几帧，给探针看；产品代码不读。 */
        this._drawPathStats = {direct: 0, fbo: 0};
        /** 默认帧缓冲有没有深度缓冲，见 _hasDepthBuffer。上下文重建时清掉重问。 */
        this._contextHasDepth = null;

        /**
         * 舞台缓冲的像素预算（见 setPixelBudget）。默认不限：缓冲 = CSS 尺寸 × devicePixelRatio，和原来一样。
         * @type {{maxRatio: number, maxPixels: number, minRatio: number}}
         */
        this._pixelBudget = {maxRatio: Infinity, maxPixels: Infinity, minRatio: 0.5};
        /** 最近一次 resize 要的 CSS 尺寸；改预算时照它重算缓冲。 */
        this._requestedSize = null;

        this._createGeometry();

        // init GandiShaderManager
        this._gandiShaderManager = new GandiShaderManager(gl, this._bufferInfo, this);
        this.layerManager = new LayerManager(this);

        /**
         * 2D lighting: off until an extension turns it on. See lighting/LightingPipeline.js.
         * @type {LightingPipeline}
         */
        this.lighting = new LightingPipeline(this);

        /**
         * 瓦片地图：地图的每个层是角色那张绘制表里的一个 drawable，画的时候交给它。
         * 见 tilemap/TilemapRenderer.js。
         * @type {TilemapRenderer}
         */
        this.tilemap = new TilemapRenderer(this);

        /**
         * 舞台合成（混合模式、背景模糊）的闸：场上有几张合成造型。SVGSkin 变成合成造型时 +1，
         * 换掉 / 销毁时 −1。是 0 的时候 _drawThese 一个角色都不多问。见 composite/Compositor.js。
         * @type {number}
         */
        this._compositeSkinCount = 0;

        /**
         * 画合成造型的那一套（草稿纹理、模糊），第一次用到时才建。
         * @type {?Compositor}
         */
        this._compositor = null;

        /**
         * 造型图集，一大群角色穿着很多种造型时用，第一次用到时才建。见 TextureAtlas.js。
         * @type {?TextureAtlas}
         */
        this._atlas = null;

        /**
         * draw() 三处主绘制交给 _drawThese 的 opts.composite：往哪个帧缓冲画、多大、什么格式
         * （拷背景的草稿纹理要和它一致）。每帧改字段，不新建对象。
         */
        this._compositeTargets = {
            scene: {framebuffer: null, width: 0, height: 0, format: 'rgba8'},
            screen: {framebuffer: null, width: 0, height: 0, format: 'rgb8'}
        };

        /**
         * 画了多少合成的东西，探针看路子走没走到；产品代码不读。
         * @type {{drawables: number, passes: number, fixed: number, shaded: number, blurred: number,
         *     copiedPixels: number}}
         */
        this._compositeStats = {drawables: 0, passes: 0, fixed: 0, shaded: 0, blurred: 0, copiedPixels: 0};

        this.on(RenderConstants.Events.NativeSizeChanged, this.onNativeSizeChanged);

        this.setBackgroundColor(1, 1, 1);
        this.setStageSize(xLeft || -240, xRight || 240, yBottom || -180, yTop || 180);

        this.resize(this._nativeSize[0], this._nativeSize[1]);


        gl.disable(gl.DEPTH_TEST);
        /** @todo disable when no partial transparency? */
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        /**
         * Export internals for third-party extensions.
         * Compatible with tw
         */
        this.exports = {
            twgl,
            Drawable,
            Skin,
            BitmapSkin,
            TextBubbleSkin,
            CanvasSkin,
            PenSkin,
            SceneSkin,
            SVGSkin,
            TextureBudget,
            Rectangle,
            TilemapSkin: TilemapRenderer.TilemapSkin,
            TileAtlas: TilemapRenderer.TileAtlas
        };
    }

    /**
     * Rebuild everything the GPU held, in this same renderer, after the context has come back.
     *
     * The browser can take a WebGL context away at any time (out of GPU memory, a driver reset,
     * the GPU process restarting) and give it back later, empty: every texture, buffer, program
     * and framebuffer is gone, while this object and everything that refers to it lives on. The
     * editor used to answer with a new renderer -- but extensions keep the renderer they were given
     * and patch it (a camera extension replaces its projection and wraps its methods), so the new
     * one drew the project without them: levels of a camera-driven game ended up off screen.
     * Rebuilt in place, every such reference and patch stays valid.
     *
     * Costume pictures are rasterised again as they are drawn; bitmaps are uploaded again from their
     * silhouettes, which hold them exactly as they were uploaded; the pen layer gets back what it had
     * as of its last read-back. Post-processing effects keep their settings. What is lost: normal
     * maps set on the lighting (extensions set them again), and anything an extension made on this
     * context itself -- it hears 'ContextRestored' and can make it again.
     * @returns {boolean} false if the context is not back yet.
     */
    restoreContext () {
        const gl = this._gl;
        if (gl.isContextLost()) return false;
        twgl.addExtensionsToContext(gl);
        this._instancingSupported = typeof gl.drawArraysInstanced === 'function' &&
            typeof gl.vertexAttribDivisor === 'function';
        this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
        this._textureMinMag = new WeakMap();
        // Everything the old budget counted is gone; a new account, at the pressure a loss leaves.
        this.textureBudget = new TextureBudget();
        this.textureBudget.setViewport(gl.canvas.width, gl.canvas.height);
        this._tileCount = 0;
        this._regionId = null;
        this._exitRegion = null;
        this._shaderManager = new ShaderManager(gl);
        this._createGeometry();
        this._pickBufferInfo = null;
        this._queryBufferInfo = null;
        // The old framebuffer went with the context; deleting it would be an error.
        this._fbo = null;
        this._contextHasDepth = null;
        this.onNativeSizeChanged({newSize: this._nativeSize});
        this._createFBO(gl, gl.canvas.width, gl.canvas.height);
        this._gandiShaderManager.restoreContext(this._bufferInfo);
        // Lighting makes its GL objects when first used; forgetting them is enough.
        this.lighting.forgetContext();
        // 舞台合成的草稿纹理、模糊目标也一样，用时再建。
        if (this._compositor) this._compositor.forgetContext();
        // 图集的页和上下文一起没了，用到时重建、重拷。
        this._atlas = null;
        // 地图的图集、瓦片表、实例缓冲也没了；格子和像素都在 CPU 上，用到时重建。
        this.tilemap.forgetContext();
        for (const skin of this._allSkins) {
            if (!skin) continue;
            if (typeof skin.restoreContext === 'function') {
                skin.restoreContext();
            } else if (skin._texture && typeof skin.getCanvas === 'function') {
                // A canvas skin from an extension that does not know about this: upload its canvas again.
                skin._texture = twgl.createTexture(gl, {auto: false, wrap: gl.CLAMP_TO_EDGE, src: skin.getCanvas()});
            }
        }
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.dirty = true;
        this.peDirty = true;
        this.emit(RenderConstants.Events.ContextRestored);
        return true;
    }

    resetBuiltinManager () {
        // RESET ALL MANAGERS TO DEFAULT
        this._gandiShaderManager = new GandiShaderManager(this._gl, this._bufferInfo, this);
        this.layerManager = new LayerManager(this);
    }

    /**
     * 场景帧缓冲。外面（扩展、后处理）读它时记下这一帧，接下来一段时间 draw() 走「先画进 FBO」的老路径，
     * 让它的颜色纹理里是当帧的画面。见 _canDrawDirect。
     * @type {?object}
     */
    get fbo () {
        // 渲染器自己的后处理 / 同步着色器读它不算（_fboInternal），不然走过一帧老路径就永远回不来
        if (!this._fboInternal) this._fboReadFrame = this._frameId;
        return this._fbo;
    }

    set fbo (value) {
        this._fbo = value;
    }

    /**
     * 要用场景纹理（`fbo.attachments[0]`）的人先登记，用完调返回的函数。登记着的时候 draw() 一律先画进 FBO。
     * 只读 `renderer.fbo` 不登记的老扩展也认（见 fbo 取值器），登记是给新代码的明确说法，第一帧就对。
     * @returns {function(): void} 撤销登记。
     */
    requireSceneTexture () {
        this._sceneTextureUsers++;
        this.dirty = true;
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this._sceneTextureUsers--;
            this.dirty = true;
        };
    }

    /**
     * 这一帧能不能直接画进默认帧缓冲（不经过 FBO、不做整屏拷贝）。
     *
     * 老路径是：场景画进 this.fbo → 绑默认帧缓冲、清屏 → GandiSync 把 fbo 的颜色纹理整屏画一遍 → 跑后处理 →
     * 画不受后处理影响的那段。没有后处理、没有光照的时候，中间那次整屏拷贝什么都没改变，却要多读写一整屏
     * （2400×1080 的手机一帧约 20 MB 带宽），在 tiler 架构的手机 GPU 上还会打断 tile 内合并。
     *
     * 只要下面任何一条不满足就退回老路径（和原来逐帧一样）：
     * - 没有在用的后处理效果（bypass 为真的不算），后处理管理器的方法没被换过；
     * - 光照没开（光照画进自己的浮点目标，再合成进 fbo）；
     * - 没人登记要场景纹理（requireSceneTexture），最近 FBO_READ_GRACE_FRAMES 帧里也没人从外面读过 `renderer.fbo`；
     * - `_drawThese` 还是渲染器自己的：包了它的扩展（fx 的绘制桥、裁剪与混合）可能在里面拷当前帧缓冲、
     *   认帧缓冲，保守起见照老路径画。
     * @returns {boolean} 能直画。
     * @private
     */
    _canDrawDirect () {
        if (!RenderWebGL.DIRECT_DRAW_ENABLED || this._sceneTextureUsers > 0) return false;
        if (this._frameId - this._fboReadFrame <= RenderWebGL.FBO_READ_GRACE_FRAMES) return false;
        if (this._drawThese !== OWN_DRAW_THESE) return false;
        if (this.lighting.active) return false;
        const manager = this._gandiShaderManager;
        if (manager.execPostProcessingRender !== OWN_EXEC_POST_PROCESSING || manager.sync !== OWN_SYNC) return false;
        const effects = manager.postProcessing;
        for (let i = 0; i < effects.length; i++) {
            // 和 GandiShader.render 的判断一样：bypass > 0 才是关着
            if (effects[i] && !(effects[i].bypass > 0)) return false;
        }
        return true;
    }

    _createFBO (gl, width, height) {
        if (this._fbo) {
            gl.deleteFramebuffer(this._fbo.framebuffer);
            // 深度缓冲是这里自己加的，跟着删；颜色纹理照旧（别处可能还拿着）
            for (const attachment of this._fbo.attachments || []) {
                if (typeof WebGLRenderbuffer !== 'undefined' && attachment instanceof WebGLRenderbuffer) {
                    gl.deleteRenderbuffer(attachment);
                }
            }
            this._fbo = null;
        }
        // 带一份深度（和模板）缓冲：成批画一大群角色时先画不透明像素要用，见 _drawInstancedRun。
        this._fbo = twgl.createFramebufferInfo(gl, [{
            width: width,
            height: height,
            min: gl.LINEAR,
            mag: gl.LINEAR,
            wrap: gl.CLAMP_TO_EDGE
        }, {format: gl.DEPTH_STENCIL}]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo.framebuffer);
        this._fbo.hasDepth = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    /**
     * 画布的默认帧缓冲有没有深度缓冲（建上下文时没关 depth 就有）。成批画一大群角色时用它先画
     * 不透明像素，见 _drawInstancedRun。上下文创建后属性不变，问一次记下；上下文重建时 restoreContext 清掉重问
     * （原来每帧调 getContextAttributes，每次都新建一个对象）。
     * @returns {boolean} 有。
     * @private
     */
    _hasDepthBuffer () {
        if (this._contextHasDepth === null) {
            const attrs = this._gl.getContextAttributes();
            if (!attrs) return false; // 上下文丢了：先不记
            this._contextHasDepth = Boolean(attrs.depth);
        }
        return this._contextHasDepth;
    }

    /**
     * @return {Skin} the Skin class, which is used for extensions.
     */
    getSkinClass () {
        return Skin;
    }

    /**
     * @param {int} skinId the ID for the skin.
     * @return {Skin} the skin instance
     */
    getSkin (skinId) {
        return this._allSkins[skinId];
    }

    // tw: implement high quality pen option
    setUseHighQualityRender (enabled) {
        this.dirty = true;
        this.useHighQualityRender = enabled;
        this.emit(RenderConstants.Events.UseHighQualityRenderChanged, enabled);
        this._updateRenderQuality();
    }

    /**
     * 画笔类的表面现在按几倍分辨率画。1 = 和舞台同尺寸（480×360 那种）。
     *
     * 画布类的扩展（自己开一张 canvas 画画的那种）拿它决定自己那张底图开多大：只有
     * 扩展自己按这个倍数画，画出来的东西才真的是高清的 —— 渲染器没法替一张 480×360
     * 的底图补出细节。开关一变会发 UseHighQualityRenderChanged。
     * @returns {number} 倍数。
     */
    getRenderQuality () {
        if (!this.useHighQualityRender) {
            return 1;
        }
        /*
         * 不低于 1 倍。
         *
         * 倍数是「画布有多宽 ÷ 舞台有多宽」，而舞台面板缩小时画布可以比 480 还窄 ——
         * 那样算出来是 0.86 这种数，于是「开了高清」反而把画笔画得比关着还糊。
         * 高清只该往上，不该往下。
         */
        return Math.max(1, this.canvas.width / this._nativeSize[0]);
    }

    /**
     * 把当前的倍数应用到**每一张**支持它的表面上。
     *
     * 以前只认 `_penSkinId`，而那是「最后一次 createPenSkin 的那一张」—— 画布类扩展
     * 自己建一张之后，内置画笔就再也收不到更新；反过来先建的那张也一样。凡是实现了
     * setRenderQuality 的表面都更新，才不挑谁先谁后。
     */
    _updateRenderQuality () {
        const quality = this.getRenderQuality();
        for (const skin of this._allSkins) {
            if (skin && typeof skin.setRenderQuality === 'function') {
                skin.setRenderQuality(quality);
            }
        }
    }

    /**
     * @returns {WebGLRenderingContext} the WebGL rendering context associated with this renderer.
     */
    get gl () {
        return this._gl;
    }

    /**
     * @returns {HTMLCanvasElement} the canvas of the WebGL rendering context associated with this renderer.
     */
    get canvas () {
        return this._gl && this._gl.canvas;
    }

    /**
     * Set the physical size of the stage in device-independent pixels.
     * This will be multiplied by the device's pixel ratio on high-DPI displays.
     * @param {int} pixelsWide The desired width in device-independent pixels.
     * @param {int} pixelsTall The desired height in device-independent pixels.
     */
    /**
     * Set a texture's filtering, doing nothing when it already has it.
     *
     * Filtering is stored on the texture object, so applying it once per drawable meant a bind and
     * two parameter calls for every sprite on every frame. With thousands of clones sharing one
     * costume that is thousands of redundant GL calls; with this it is one per texture per change.
     *
     * Every place that changes a texture's filtering must go through here, or the record goes stale
     * and a later change is skipped.
     * @param {WebGLTexture} texture The texture.
     * @param {number} minMag gl.NEAREST or gl.LINEAR.
     */
    _setTextureMinMag (texture, minMag) {
        if (this._textureMinMag.get(texture) === minMag) {
            return;
        }
        this._textureMinMag.set(texture, minMag);
        twgl.setTextureParameters(this._gl, texture, {minMag});
    }

    /**
     * 舞台缓冲的像素预算：缓冲 = CSS 尺寸 × min(devicePixelRatio, maxRatio, √(maxPixels ÷ CSS 面积))，
     * 但不低于 minRatio 倍（再低就糊得没法看了，宁可慢）。
     *
     * 为什么要：手机 DPR 3、4K 屏全屏时缓冲动辄八百万像素以上，每帧清屏、画背景、合成都按像素算，
     * 填充率先到顶；而 Scratch 作品的画面大多是放大的位图和矢量，DPR 2 以上肉眼几乎分不出来。
     * 默认不限（和原来一样）；编辑器只在播放器 / 全屏时设（见 editor 的 Engine.setStageDisplaySize）。
     * 改了立刻按上一次 resize 的尺寸重算缓冲。
     * @param {?{maxRatio?: number, maxPixels?: number, minRatio?: number}} budget 不给或给 null 就是不限。
     * @param {boolean} [apply] false 时只记下，等调用方紧接着自己 resize（省一次重建帧缓冲）。
     */
    setPixelBudget (budget, apply = true) {
        const next = {
            maxRatio: budget && budget.maxRatio > 0 ? budget.maxRatio : Infinity,
            maxPixels: budget && budget.maxPixels > 0 ? budget.maxPixels : Infinity,
            minRatio: budget && budget.minRatio > 0 ? budget.minRatio : 0.5
        };
        const old = this._pixelBudget;
        if (old.maxRatio === next.maxRatio && old.maxPixels === next.maxPixels && old.minRatio === next.minRatio) return;
        this._pixelBudget = next;
        if (apply && this._requestedSize) this.resize(this._requestedSize[0], this._requestedSize[1]);
    }

    /**
     * 按像素预算算出这个 CSS 尺寸实际用几倍（见 setPixelBudget）。没设预算就是 devicePixelRatio，和原来一样。
     * @param {number} cssWidth CSS 宽。
     * @param {number} cssHeight CSS 高。
     * @returns {number} 倍数。
     */
    effectivePixelRatio (cssWidth, cssHeight) {
        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        const {maxRatio, maxPixels, minRatio} = this._pixelBudget;
        let ratio = Math.min(dpr, maxRatio);
        const area = cssWidth * cssHeight;
        if (maxPixels !== Infinity && area > 0) ratio = Math.min(ratio, Math.sqrt(maxPixels / area));
        // 下限只拦预算压出来的低倍数，不把本来就低的 DPR 抬上去
        return ratio < dpr ? Math.max(ratio, Math.min(minRatio, dpr)) : dpr;
    }

    resize (pixelsWide, pixelsTall) {
        this.dirty = true;
        const {canvas} = this._gl;
        this._requestedSize = [pixelsWide, pixelsTall];
        const budget = this._pixelBudget;
        let newWidth;
        let newHeight;
        if (budget.maxRatio === Infinity && budget.maxPixels === Infinity) {
            // 没设预算：缓冲 = CSS 尺寸 × 设备像素比，四舍五入到整像素。
            // 以前是直接把小数赋给 canvas.width、让浏览器自己取整（向下）—— 整数倍缩放时
            // 1.5 倍屏上 640 格 × 1 倍算出来是 639.9999999999999，就少了一列屏幕像素。
            const pixelRatio = window.devicePixelRatio || 1;
            newWidth = Math.max(1, Math.round(pixelsWide * pixelRatio));
            newHeight = Math.max(1, Math.round(pixelsTall * pixelRatio));
        } else {
            const pixelRatio = this.effectivePixelRatio(pixelsWide, pixelsTall);
            newWidth = Math.max(1, Math.round(pixelsWide * pixelRatio));
            newHeight = Math.max(1, Math.round(pixelsTall * pixelRatio));
        }

        // Certain operations, such as moving the color picker, call `resize` once per frame, even though the canvas
        // size doesn't change. To avoid unnecessary canvas updates, check that we *really* need to resize the canvas.
        if (canvas.width !== newWidth || canvas.height !== newHeight) {
            canvas.width = newWidth;
            canvas.height = newHeight;
            this.textureBudget.setViewport(newWidth, newHeight);
            this._createFBO(this._gl, newWidth, newHeight);
            // Resizing the canvas causes it to be cleared, so redraw it.
            this.draw();

            this._updateRenderQuality();
        }

    }

    /**
     * Set the background color for the stage. The stage will be cleared with this
     * color each frame.
     * @param {number} red The red component for the background.
     * @param {number} green The green component for the background.
     * @param {number} blue The blue component for the background.
     */
    setBackgroundColor (red, green, blue) {
        this._backgroundColor4f[0] = red;
        this._backgroundColor4f[1] = green;
        this._backgroundColor4f[2] = blue;

        this._backgroundColor3b[0] = red * 255;
        this._backgroundColor3b[1] = green * 255;
        this._backgroundColor3b[2] = blue * 255;

    }

    /**
     * Tell the renderer to draw various debug information to the provided canvas
     * during certain operations.
     * @param {canvas} canvas The canvas to use for debug output.
     */
    setDebugCanvas (canvas) {
        this._debugCanvas = canvas;
    }

    /**
     * Control the use of the GPU or CPU paths in `isTouchingColor`.
     * @param {RenderWebGL.UseGpuModes} useGpuMode - automatically decide, force CPU, or force GPU.
     */
    setUseGpuMode (useGpuMode) {
        this._useGpuMode = useGpuMode;
    }

    /**
     * Set logical size of the stage in Scratch units.
     * @param {int} xLeft The left edge's x-coordinate. Scratch 2 uses -240.
     * @param {int} xRight The right edge's x-coordinate. Scratch 2 uses 240.
     * @param {int} yBottom The bottom edge's y-coordinate. Scratch 2 uses -180.
     * @param {int} yTop The top edge's y-coordinate. Scratch 2 uses 180.
     */
    setStageSize (xLeft, xRight, yBottom, yTop) {
        this._xLeft = xLeft;
        this._xRight = xRight;
        this._yBottom = yBottom;
        this._yTop = yTop;

        // swap yBottom & yTop to fit Scratch convention of +y=up
        this._projection = twgl.m4.ortho(xLeft, xRight, yBottom, yTop, -1, 1);

        this._setNativeSize(Math.abs(xRight - xLeft), Math.abs(yBottom - yTop));
    }

    /**
     * @return {Array<int>} the "native" size of the stage, which is used for pen, query renders, etc.
     */
    getNativeSize () {
        return [this._nativeSize[0], this._nativeSize[1]];
    }

    /**
     * Set the "native" size of the stage, which is used for pen, query renders, etc.
     * @param {int} width - the new width to set.
     * @param {int} height - the new height to set.
     * @private
     * @fires RenderWebGL#event:NativeSizeChanged
     */
    _setNativeSize (width, height) {
        this._nativeSize = [width, height];
        this.emit(RenderConstants.Events.NativeSizeChanged, {newSize: this._nativeSize});
    }

    /**
     * Create a new bitmap skin from a snapshot of the provided bitmap data.
     * @param {ImageData|HTMLImageElement|HTMLCanvasElement|HTMLVideoElement} bitmapData - new contents for this skin.
     * @param {!int} [costumeResolution=1] - The resolution to use for this bitmap.
     * @param {?Array<number>} [rotationCenter] Optional: rotation center of the skin. If not supplied, the center of
     * the skin will be used.
     * @returns {!int} the ID for the new skin.
     */
    createBitmapSkin (bitmapData, costumeResolution, rotationCenter) {
        const skinId = this._nextSkinId++;
        const newSkin = new BitmapSkin(skinId, this);
        newSkin.setBitmap(bitmapData, costumeResolution, rotationCenter);
        this._allSkins[skinId] = newSkin;
        return skinId;
    }

    /**
     * 新建一张会动的皮肤（GIF 动图或视频）。立刻返回；解码是异步的，尺寸见 mediaSkinReady。
     * @param {{kind: string, data: Uint8Array, mime: string}} source 文件字节，kind 是 'gif' 或 'video'
     *   （也可以是 'frames'：现成的帧，见 MediaSkin.setSource）。
     * @param {number} [costumeResolution=1] 一个舞台单位里有几个像素。
     * @param {?Array<number>} [rotationCenter] 旋转中心（舞台单位）；不给是画面中心。
     * @returns {!int} the ID for the new skin.
     */
    createMediaSkin (source, costumeResolution, rotationCenter) {
        const skinId = this._nextSkinId++;
        const newSkin = new MediaSkin(skinId, this);
        newSkin.setSource(source, costumeResolution, rotationCenter);
        this._allSkins[skinId] = newSkin;
        return skinId;
    }

    /**
     * 给一张皮肤换成会动的内容；原来是位图或矢量皮肤也行。
     * @param {!int} skinId the ID for the skin to change.
     * @param {{kind: string, data: Uint8Array, mime: string}} source 见 createMediaSkin。
     * @param {number} [costumeResolution=1] 一个舞台单位里有几个像素。
     * @param {?Array<number>} [rotationCenter] 旋转中心（舞台单位）；不给是画面中心。
     */
    updateMediaSkin (skinId, source, costumeResolution, rotationCenter) {
        if (this._allSkins[skinId] instanceof MediaSkin) {
            this._allSkins[skinId].setSource(source, costumeResolution, rotationCenter);
            this.dirty = true;
            return;
        }
        const newSkin = new MediaSkin(skinId, this);
        newSkin.setSource(source, costumeResolution, rotationCenter);
        this._reskin(skinId, newSkin);
    }

    /**
     * 视频皮肤的播放控制（积木用）。
     * @param {!int} skinId the ID for the skin.
     * @param {string} op 见 MediaSkin#control。
     * @param {number|boolean} [value] 见 MediaSkin#control。
     * @returns {boolean} 有没有生效；不是视频皮肤、还没加载好都是 false。
     */
    mediaSkinControl (skinId, op, value) {
        const skin = this._allSkins[skinId];
        return skin instanceof MediaSkin ? skin.control(op, value) : false;
    }

    /**
     * 所有共用的动图 / 视频皮肤回到开头（VM 在点绿旗时调）。
     */
    restartMediaSkins () {
        for (const skin of this._mediaSkins) skin.restartPlayback();
    }

    /**
     * 把所有还没转成图片的矢量造型现在就转好，全部到了才 resolve。播放器在作品开始前用：编辑器里造型是
     * 用到时才转（打开快），播放器宁可多等一会儿，保证运行时换造型不用等图片（反馈 #563）。
     * 只转图片，不建纹理。某一张转不出来（坏 SVG）等 timeoutMs 后不再等它。
     * @param {function(number, number)} [onProgress] (已完成, 总数)。
     * @param {{concurrency?: number, timeoutMs?: number}} [options] 同时几张；单张最多等多久。
     * @returns {Promise<void>} 全部转好（或放弃）后 resolve。
     */
    async loadAllPictures (onProgress, {concurrency = 4, timeoutMs = 10000} = {}) {
        const skins = this._allSkins.filter(skin => skin instanceof SVGSkin && skin.picturePending());
        const total = skins.length;
        let done = 0;
        if (onProgress) onProgress(0, total);
        let next = 0;
        const worker = async () => {
            while (next < skins.length) {
                const skin = skins[next++];
                let timer = null;
                await Promise.race([
                    skin.whenPictureReady(),
                    new Promise(resolve => {
                        timer = setTimeout(resolve, timeoutMs);
                    })
                ]);
                clearTimeout(timer);
                done++;
                if (onProgress) onProgress(done, total);
            }
        };
        const workers = [];
        for (let i = 0; i < Math.min(concurrency, total); i++) workers.push(worker());
        await Promise.all(workers);
    }

    /**
     * 按给的先后把这几张矢量造型转成图片，最多等 timeoutMs。编辑器点绿旗前用：作品一开始就要换上的造型
     * 先转好，开头几帧不闪空；和 loadAllPictures 不同，到点就放行，剩下的照常排队转。
     * @param {Array.<number>} skinIds 皮肤 id，排在前面的先转；重复的、不是矢量的、已经转好的跳过。
     * @param {{concurrency?: number, timeoutMs?: number}} [options] 同时几张；总共最多等多久。
     * @returns {Promise<number>} 放行时还有几张没转好（0 = 都好了）。
     */
    async loadPictures (skinIds, {concurrency = 8, timeoutMs = 400} = {}) {
        const seen = new Set();
        const skins = [];
        for (const id of skinIds) {
            const skin = this._allSkins[id];
            if (seen.has(skin) || !(skin instanceof SVGSkin) || !skin.picturePending()) continue;
            seen.add(skin);
            skins.push(skin);
        }
        if (skins.length === 0) return 0;
        const deadline = performance.now() + timeoutMs;
        let next = 0;
        const worker = async () => {
            // 过了时限就不再开新的：在飞的那几张转完自己会被画上，不用再等
            while (next < skins.length && performance.now() < deadline) {
                await skins[next++].whenPictureReady();
            }
        };
        const workers = [];
        for (let i = 0; i < Math.min(concurrency, skins.length); i++) workers.push(worker());
        let timer = null;
        await Promise.race([
            Promise.all(workers),
            new Promise(resolve => {
                timer = setTimeout(resolve, timeoutMs);
            })
        ]);
        clearTimeout(timer);
        return skins.filter(skin => skin.picturePending()).length;
    }

    /**
     * 视频皮肤此刻的状态（积木用）。
     * @param {!int} skinId the ID for the skin.
     * @returns {?object} 见 MediaSkin#info；不是视频皮肤返回 null。
     */
    mediaSkinInfo (skinId) {
        const skin = this._allSkins[skinId];
        return skin instanceof MediaSkin ? skin.info() : null;
    }

    /**
     * 给一张视频皮肤另开一份播放器，成为一张新皮肤：一个角色（或克隆体）自己放自己的，
     * 进度、暂停、速度、声音都不影响别人。用完要 destroySkin。
     * @param {!int} skinId 共用的那张视频皮肤。
     * @returns {?int} 新皮肤的 id；那张不是视频皮肤就是 null。
     */
    createMediaInstance (skinId) {
        const base = this._allSkins[skinId];
        if (!(base instanceof MediaSkin)) return null;
        const id = this._nextSkinId++;
        const skin = new MediaSkin(id, this);
        if (!skin.adoptVideo(base)) {
            skin.dispose();
            return null;
        }
        this._allSkins[id] = skin;
        return id;
    }

    /**
     * @param {!int} skinId the ID for the skin.
     * @returns {?HTMLVideoElement} 视频皮肤的 <video>（VM 拿它接声音）；不是视频皮肤是 null。
     */
    mediaSkinElement (skinId) {
        const skin = this._allSkins[skinId];
        return skin instanceof MediaSkin ? skin.videoElement : null;
    }

    /**
     * 会动的皮肤知道自己画面多大了（GIF 读文件头就知道，视频要等元数据）。
     * @param {!int} skinId the ID for the skin.
     * @returns {Promise<{width: number, height: number}>} 像素尺寸；放不了、或者不是这种皮肤就 reject。
     */
    mediaSkinReady (skinId) {
        const skin = this._allSkins[skinId];
        if (!(skin instanceof MediaSkin)) {
            return Promise.reject(new Error(`skin ${skinId} is not a media skin`));
        }
        return skin.ready;
    }

    /**
     * 会动的皮肤的一张海报帧（缩略图用：视频没法塞进 <img>）。
     * @param {!int} skinId the ID for the skin.
     * @param {number} [maxSize=320] 长边最多多少像素。
     * @returns {Promise<string>} PNG 的 data URI；放不了、或者不是这种皮肤就 reject。
     */
    mediaSkinPoster (skinId, maxSize) {
        const skin = this._allSkins[skinId];
        if (!(skin instanceof MediaSkin)) {
            return Promise.reject(new Error(`skin ${skinId} is not a media skin`));
        }
        return skin.poster(maxSize);
    }

    /**
     * Create a new SVG skin.
     * @param {!string} svgData - new SVG to use.
     * @param {?Array<number>} rotationCenter Optional: rotation center of the skin. If not supplied, the center of the
     * skin will be used
     * @returns {!int} the ID for the new skin.
     */
    createSVGSkin (svgData, rotationCenter) {
        // 造型里嵌着动图 / 视频：不是一张静止的图，交给会动的皮肤（它把图形和媒体每帧合在一起）
        if (MediaSkin.hasEmbeddedMedia(svgData)) {
            return this.createMediaSkin({kind: 'svg', svg: svgData}, 1, rotationCenter || void 0);
        }
        const skinId = this._nextSkinId++;
        const newSkin = new SVGSkin(skinId, this);
        newSkin.setSVG(svgData, rotationCenter);
        this._allSkins[skinId] = newSkin;
        return skinId;
    }

    /**
     * 空皮肤的 id：一张造型都没有的角色穿它（见 EmptySkin）。整个渲染器只有一张，第一次问的时候才建，
     * `destroySkin` 对它不生效。
     * @returns {!int} 空皮肤的 id。
     */
    getEmptySkinId () {
        if (typeof this._emptySkinId !== 'number' || !this._allSkins[this._emptySkinId]) {
            const skinId = this._nextSkinId++;
            this._allSkins[skinId] = new EmptySkin(skinId, this);
            this._emptySkinId = skinId;
        }
        return this._emptySkinId;
    }

    /**
     * 画笔层跟着镜头（#363）：按画笔层所在 drawable 实际用的投影（G 相机这类扩展改 `_projection`，
     * 「画笔不跟随相机」时给它一张 customizedProjection），反算出屏幕四个角在舞台坐标里落在哪，
     * 把画笔画布挪到那一块。画笔层只有屏幕那么大，不往外扩；镜头没动时什么都不做。
     */
    syncPenViews () {
        /*
         * 只看画笔层自己和穿着它的 drawable。以前这里从 0 扫到 _allDrawables.length：删掉的克隆体留下的
         * 空洞不会让数组变短，作品克隆过多少次这里就扫多少格，每帧一次、每次图章再一次，越跑越卡，
         * 只有刷新能恢复。
         */
        const skins = this._penSkins;
        if (!skins || skins.size === 0) return;
        for (const skin of skins) {
            for (const drawable of skin._alteredDrawables) {
                const m = drawable.customizedProjection || this._projection;
                const view = viewOfProjection(m);
                if (view) skin.setView(view[0], view[1], view[2], view[3]);
            }
        }
    }

    /**
     * Create a new PenSkin - a skin which implements a Scratch pen layer.
     * @returns {!int} the ID for the new skin.
     */
    createPenSkin () {
        const skinId = this._nextSkinId++;
        const newSkin = new PenSkin(skinId, this);
        this._allSkins[skinId] = newSkin;
        // tw: track id of pen skin
        this._penSkinId = skinId;
        // tw: high quality pen may have been enabled before the pen skin was created
        this._updateRenderQuality();
        return skinId;
    }

    /**
     * Create a new SVG skin using the text bubble svg creator. The rotation center
     * is always placed at the top left.
     * @param {!string} type - either "say" or "think".
     * @param {!string} text - the text for the bubble.
     * @param {!boolean} pointsLeft - which side the bubble is pointing.
     * @returns {!int} the ID for the new skin.
     */
    createTextSkin (type, text, pointsLeft) {
        const skinId = this._nextSkinId++;
        const newSkin = new TextBubbleSkin(skinId, this);
        newSkin.setTextBubble(type, text, pointsLeft);
        this._allSkins[skinId] = newSkin;
        return skinId;
    }

    /**
     * 画布类扩展（CCWCanvasV2 这一类）的表面。扩展发现渲染器有这三个方法就不再装它自己那份，
     * 为什么要接过来见 CanvasSkin.js。
     * @param {boolean} [highResolution=false] - 按舞台缓冲的分辨率画。
     * @returns {!int} 皮肤 id。
     */
    createCanvasSkin (highResolution = false) {
        const skinId = this._nextSkinId++;
        this._allSkins[skinId] = new CanvasSkin(skinId, this, highResolution);
        return skinId;
    }

    /**
     * @param {int} skinId - 皮肤 id。
     * @returns {?CanvasSkin} 是画布表面就返回它，否则 null。
     */
    getCanvasSkin (skinId) {
        const skin = this._allSkins[skinId];
        return skin instanceof CanvasSkin ? skin : null;
    }

    /**
     * 扩展画完一笔后调：内容真变了下一帧才上传。
     * @param {int} skinId - 皮肤 id。
     */
    updateCanvasSkin (skinId) {
        const skin = this._allSkins[skinId];
        if (skin instanceof CanvasSkin) skin.updateSkin();
    }

    /**
     * 所有画布表面按现在的舞台缓冲重开分辨率，原地改，id 和图层位置都不变；见 CanvasSkin.setResolution。
     * 舞台大小变了、高清开关变了的时候由编辑器调。
     * @param {boolean} [highResolution] - 要不要高清；不给就各自照建的时候的要求。
     * @returns {boolean} 有哪张真变了。
     */
    resizeCanvasSkins (highResolution) {
        let changed = false;
        for (const skin of this._allSkins) {
            if (skin instanceof CanvasSkin && skin.setResolution(highResolution)) changed = true;
        }
        if (changed) this.dirty = true;
        return changed;
    }

    /**
     * Update an existing SVG skin, or create an SVG skin if the previous skin was not SVG.
     * @param {!int} skinId the ID for the skin to change.
     * @param {!string} svgData - new SVG to use.
     * @param {?Array<number>} rotationCenter Optional: rotation center of the skin. If not supplied, the center of the
     * skin will be used
     */
    updateSVGSkin (skinId, svgData, rotationCenter) {
        if (MediaSkin.hasEmbeddedMedia(svgData)) {
            this.updateMediaSkin(skinId, {kind: 'svg', svg: svgData}, 1, rotationCenter || void 0);
            return;
        }
        if (this._allSkins[skinId] instanceof SVGSkin) {
            this._allSkins[skinId].setSVG(svgData, rotationCenter);
            return;
        }

        const newSkin = new SVGSkin(skinId, this);
        newSkin.setSVG(svgData, rotationCenter);
        this._reskin(skinId, newSkin);
    }

    /**
     * Update an existing bitmap skin, or create a bitmap skin if the previous skin was not bitmap.
     * @param {!int} skinId the ID for the skin to change.
     * @param {!ImageData|HTMLImageElement|HTMLCanvasElement|HTMLVideoElement} imgData - new contents for this skin.
     * @param {!number} bitmapResolution - the resolution scale for a bitmap costume.
     * @param {?Array<number>} rotationCenter Optional: rotation center of the skin. If not supplied, the center of the
     * skin will be used
     */
    updateBitmapSkin (skinId, imgData, bitmapResolution, rotationCenter) {
        if (this._allSkins[skinId] instanceof BitmapSkin) {
            this._allSkins[skinId].setBitmap(imgData, bitmapResolution, rotationCenter);
            return;
        }

        const newSkin = new BitmapSkin(skinId, this);
        newSkin.setBitmap(imgData, bitmapResolution, rotationCenter);
        this._reskin(skinId, newSkin);
    }

    _reskin (skinId, newSkin) {
        const oldSkin = this._allSkins[skinId];
        this._allSkins[skinId] = newSkin;

        // Tell drawables to update
        for (const drawable of this._allDrawables) {
            if (drawable && drawable.skin === oldSkin) {
                drawable.skin = newSkin;
            }
        }
        oldSkin.dispose();
    }

    /**
     * Update a skin using the text bubble svg creator.
     * @param {!int} skinId the ID for the skin to change.
     * @param {!string} type - either "say" or "think".
     * @param {!string} text - the text for the bubble.
     * @param {!boolean} pointsLeft - which side the bubble is pointing.
     */
    /**
     * 设置对话框皮肤的样式（预设和颜色）。
     * @param {!int} skinId the ID for the text bubble skin.
     * @param {?object} style {preset, fill, text, stroke}.
     */
    updateTextSkinStyle (skinId, style) {
        const skin = this._allSkins[skinId];
        if (skin instanceof TextBubbleSkin) {
            skin.setBubbleStyle(style);
        }
    }

    updateTextSkin (skinId, type, text, pointsLeft) {
        if (this._allSkins[skinId] instanceof TextBubbleSkin) {
            this._allSkins[skinId].setTextBubble(type, text, pointsLeft);
            return;
        }

        const newSkin = new TextBubbleSkin(skinId, this);
        newSkin.setTextBubble(type, text, pointsLeft);
        this._reskin(skinId, newSkin);
    }


    /**
     * Destroy an existing skin. Do not use the skin or its ID after calling this.
     * @param {!int} skinId - The ID of the skin to destroy.
     */
    destroySkin (skinId) {
        // 空皮肤是共用的：某个角色被销毁时顺手销毁「它穿着的那张」不能把别人的也带走
        if (skinId === this._emptySkinId) return;
        const oldSkin = this._allSkins[skinId];
        // 还穿着它、在等新造型画好的角色：现在就换过去，不能留在一张销毁了的皮肤上
        for (const [drawable, hold] of this._skinHolds) {
            if (drawable.skin === oldSkin || hold.skin === oldSkin) {
                this._skinHolds.delete(drawable);
                if (hold.skin !== oldSkin) drawable.skin = hold.skin;
            }
        }
        oldSkin.dispose();
        delete this._allSkins[skinId];
    }

    /**
     * Create a new Drawable and add it to the scene.
     * @param {string} group Layer group to add the drawable to
     * @returns {int} The ID of the new Drawable.
     */
    createDrawable (group) {
        if (!group || !Object.prototype.hasOwnProperty.call(this._layerGroups, group)) {
            log.warn('Cannot create a drawable without a known layer group');
            return;
        }
        const drawableID = this._nextDrawableId++;
        const drawable = new Drawable(drawableID, this);
        this._allDrawables[drawableID] = drawable;
        if (this._createOffstage !== null && this._offstage.has(this._createOffstage)) {
            this._addToOffstage(drawableID, group, this._createOffstage);
        } else {
            this._addToDrawList(drawableID, group);
        }
        // tw: implement high quality render

        drawable.skin = null;
        // 空间网格：新来的要登记（构造时代次是直接写的，没经过设值器）
        this._spatialNote(drawable);

        return drawableID;
    }

    /**
     * Set the layer group ordering for the renderer.
     * @param {Array<string>} groupOrdering The ordered array of layer group
     * names
     */
    setLayerGroupOrdering (groupOrdering) {
        this._groupOrdering = groupOrdering;
        for (let i = 0; i < this._groupOrdering.length; i++) {
            this._layerGroups[this._groupOrdering[i]] = {
                groupIndex: i,
                drawListOffset: 0
            };
        }
    }

    _addToDrawList (drawableID, group) {
        const currentLayerGroup = this._layerGroups[group];
        const currentGroupOrderingIndex = currentLayerGroup.groupIndex;

        const drawListOffset = this._endIndexForKnownLayerGroup(currentLayerGroup);
        this._drawList.splice(drawListOffset, 0, drawableID);

        // 如果是sprite，记录到layerManger的defaultFolder
        if (group === 'sprite') {
            this.layerManager.defaultFolderDrawableAddTo.add(drawableID);
        }

        this._updateOffsets('add', currentGroupOrderingIndex);
    }

    _updateOffsets (updateType, currentGroupOrderingIndex) {
        for (let i = currentGroupOrderingIndex + 1; i < this._groupOrdering.length; i++) {
            const laterGroupName = this._groupOrdering[i];
            if (updateType === 'add') {
                this._layerGroups[laterGroupName].drawListOffset++;
            } else if (updateType === 'delete') {
                this._layerGroups[laterGroupName].drawListOffset--;
            }
        }
    }

    get _visibleDrawList () {
        return this._drawList.filter(id => this._allDrawables[id]._visible);
    }

    // Given a layer group, return the index where it ends (non-inclusive),
    // e.g. the returned index does not have a drawable from this layer group in it)
    _endIndexForKnownLayerGroup (layerGroup) {
        const groupIndex = layerGroup.groupIndex;
        if (groupIndex === this._groupOrdering.length - 1) {
            return this._drawList.length;
        }
        return this._layerGroups[this._groupOrdering[groupIndex + 1]].drawListOffset;
    }

    /**
     * Destroy a Drawable, removing it from the scene.
     * @param {int} drawableID The ID of the Drawable to remove.
     * @param {string} group Group name that the drawable belongs to
     */
    destroyDrawable (drawableID, group) {
        if (!group || !Object.prototype.hasOwnProperty.call(this._layerGroups, group)) {
            log.warn('Cannot destroy drawable without known layer group.');
            return;
        }
        this.dirty = true;
        const drawable = this._allDrawables[drawableID];
        if (drawable._followers !== null || drawable._leader !== null) this.tilemap._drawableDestroyed(drawable);
        this._skinHolds.delete(drawable);
        const offstageKey = drawable._offstageKey;
        drawable.dispose();
        delete this._allDrawables[drawableID];
        // 空间网格：下次问句前把它摘掉
        this._spatialNote(drawable);

        if (offstageKey !== null) {
            this._removeFromOffstage(drawableID, offstageKey);
            return;
        }

        const currentLayerGroup = this._layerGroups[group];
        const endIndex = this._endIndexForKnownLayerGroup(currentLayerGroup);

        // 两头找、靠前就从前面挪：要删的多半是最早建的克隆体，在组的开头附近（见 util/ordered-array）
        const index = indexOfFromEnds(this._drawList, drawableID, currentLayerGroup.drawListOffset, endIndex);
        if (index === -1) {
            log.warn('Could not destroy drawable that could not be found in layer group.');
            return;
        }
        removeAt(this._drawList, index);
        this._updateOffsets('delete', currentLayerGroup.groupIndex);
    }

    /**
     * Returns the position of the given drawableID in the draw list. This is
     * the absolute position irrespective of layer group.
     * @param {number} drawableID The drawable ID to find.
     * @return {number} The postion of the given drawable ID.
     */
    getDrawableOrder (drawableID) {
        const offstage = this._offstageOf(drawableID);
        if (offstage !== null) return offstage.list.indexOf(drawableID);
        /*
         * 「图层」积木每帧都可能读，一万个克隆体时 indexOf 一次就是扫一万格。这里
         * 按 drawableID 记下标，读的时候先验一眼那一格是不是它：id 在表里唯一，
         * 所以验得过就一定是对的，验不过（顺序变过）才整张重建一次。这样不需要在
         * 每一处改 _drawList 的地方（增删、改顺序、图层管理器重排、扩展直接动它）
         * 都记得作废缓存。
         */
        const index = this._drawOrderIndex[drawableID];
        if (index !== undefined && this._drawList[index] === drawableID) {
            return index;
        }
        const list = this._drawList;
        const table = this._drawOrderIndex = [];
        for (let i = 0; i < list.length; i++) {
            table[list[i]] = i;
        }
        const found = table[drawableID];
        return found === undefined ? -1 : found;
    }

    /**
     * 一个 drawable 在它所在图层组里排第几（0 起，最底下是 0）。
     * 「图层」积木读的是角色组里的位置，不是整张绘制表的下标。
     * @param {number} drawableID The drawable's id.
     * @param {string} group Layer group name.
     * @return {number} 组内下标；不在这个组里返回 -1。
     */
    getDrawableOrderInGroup (drawableID, group) {
        const offstage = this._offstageOf(drawableID);
        if (offstage !== null) {
            const range = this._offstageRange(offstage, group);
            const at = offstage.list.indexOf(drawableID);
            return at < range[0] || at >= range[1] ? -1 : at - range[0];
        }
        const layerGroup = this._layerGroups[group];
        if (!layerGroup) return -1;
        const index = this.getDrawableOrder(drawableID);
        const start = layerGroup.drawListOffset;
        if (index < start || index >= this._endIndexForKnownLayerGroup(layerGroup)) return -1;
        return index - start;
    }

    /**
     * 图层组里一共有几个 drawable。
     * @param {string} group Layer group name.
     * @return {number} 个数。
     */
    getLayerGroupSize (group) {
        const layerGroup = this._layerGroups[group];
        if (!layerGroup) return 0;
        return this._endIndexForKnownLayerGroup(layerGroup) - layerGroup.drawListOffset;
    }

    /**
     * 图层组在绘制表里从哪一格开始。setDrawableOrder 的绝对下标要加上它。
     * @param {string} group Layer group name.
     * @return {number} 起始下标。
     */
    getLayerGroupOffset (group) {
        const layerGroup = this._layerGroups[group];
        return layerGroup ? layerGroup.drawListOffset : 0;
    }

    /**
     * Set a drawable's order in the drawable list (effectively, z/layer).
     * Can be used to move drawables to absolute positions in the list,
     * or relative to their current positions.
     * "go back N layers": setDrawableOrder(id, -N, true, 1); (assuming stage at 0).
     * "go to back": setDrawableOrder(id, 1); (assuming stage at 0).
     * "go to front": setDrawableOrder(id, Infinity);
     * @param {int} drawableID ID of Drawable to reorder.
     * @param {number} order New absolute order or relative order adjusment.
     * @param {string=} group Name of layer group drawable belongs to.
     * Reordering will not take place if drawable cannot be found within the bounds
     * of the layer group.
     * @param {boolean=} optIsRelative If set, `order` refers to a relative change.
     * @param {number=} optMin If set, order constrained to be at least `optMin`.
     * @return {?number} New order if changed, or null.
     */
    setDrawableOrder (drawableID, order, group, optIsRelative, optMin) {
        if (!group || !Object.prototype.hasOwnProperty.call(this._layerGroups, group)) {
            log.warn('Cannot set the order of a drawable without a known layer group.');
            return;
        }

        this.dirty = true;
        // 离屏组里的（被当造型看着的后台场景）：在组自己的表里挪，规则和下面原版那段一样
        const offstage = this._offstageOf(drawableID);
        if (offstage !== null) return this._setOffstageOrder(offstage, drawableID, order, group, optIsRelative, optMin);
        // 如果开启了图层管理器且是sprite层，则改变folder内顺序
        if (this.layerManager.layerSortingEnabled && group === 'sprite') {
            const folder = this.getDrawableLayerFolder(drawableID);
            // 只在文件夹内部移动
            if (folder) {
                const ascending = this.layerManager.order;
                folder.changeDrawableOrder(drawableID, ascending, order, optIsRelative);
            }
        } else {
            // 未开启图层管理器，使用原版的做法
            const currentLayerGroup = this._layerGroups[group];
            const startIndex = currentLayerGroup.drawListOffset;
            const endIndex = this._endIndexForKnownLayerGroup(currentLayerGroup);

            // 新克隆体刚加在组的末尾，「放到本体身后」先问本体在哪、再挪新克隆体：两头找，
            // 不用每建一个就把几千个克隆体从头扫两遍
            let oldIndex = indexOfFromEnds(this._drawList, drawableID, startIndex, endIndex);
            if (oldIndex === -1) oldIndex = endIndex;

            if (oldIndex < endIndex) {
                // Remove drawable from the list.
                if (order === 0) {
                    return oldIndex;
                }

                removeAt(this._drawList, oldIndex);
                // Determine new index.
                let newIndex = order;
                if (optIsRelative) {
                    newIndex += oldIndex;
                }

                const possibleMin = (optMin || 0) + startIndex;
                const min = (possibleMin >= startIndex && possibleMin < endIndex) ? possibleMin : startIndex;
                newIndex = Math.max(newIndex, min);

                newIndex = Math.min(newIndex, endIndex);

                // Insert at new index.
                this._drawList.splice(newIndex, 0, drawableID);
                return newIndex;
            }
        }
        return null;
    }

    // 读 drawable 的图层排序值
    getDrawableLayerIndex (drawableID) {
        const drawable = this._allDrawables[drawableID];
        return drawable._layerIndex;
    }

    // 更新 drawable 的图层排序值
    setDrawableLayerIndex (drawableID, idx) {
        const drawable = this._allDrawables[drawableID];
        if (drawable._layerIndex !== idx) {
            drawable._layerIndex = idx;
            // 标记所属的图层文件夹为dirty（需要排序）
            if (drawable._layerFolder) drawable._layerFolder.setOrderDirty(true);
        }
    }

    getDrawableLayerFolder (drawableID) {
        const drawable = this._allDrawables[drawableID];
        return drawable._layerFolder;
    }

    setDrawableLayerFolder (drawableID, folder) {
        const drawable = this._allDrawables[drawableID];
        drawable._layerFolder = folder;
    }

    // ------------------------------------------------------------------
    // 离屏组与场景画面（见 SceneSkin）
    // ------------------------------------------------------------------

    /**
     * 建一个离屏组（已经有就什么都不做）。
     * @param {string} key 组名（VM 用场景 id）。
     */
    createOffstageGroup (key) {
        if (!this._offstage.has(key)) this._offstage.set(key, {list: [], groupOf: new Map()});
    }

    /**
     * 收掉一个离屏组。还留在里面的 drawable（扩展建的画布这类）放回主绘制表，可见性不动——
     * 要藏的话由主人在这之前藏好。
     * @param {string} key 组名。
     */
    destroyOffstageGroup (key) {
        const offstage = this._offstage.get(key);
        if (!offstage) return;
        for (const id of offstage.list.slice()) this.moveDrawableOnstage(id);
        this._offstage.delete(key);
        if (this._createOffstage === key) this._createOffstage = null;
        this.dirty = true;
    }

    /**
     * @param {string} key 组名。
     * @returns {boolean} 有没有这个离屏组。
     */
    hasOffstageGroup (key) {
        return this._offstage.has(key);
    }

    /**
     * 之后新建的 drawable 放进哪个离屏组；null 回到主绘制表。
     * @param {?string} key 组名。
     */
    setDrawableTargetGroup (key) {
        this._createOffstage = typeof key === 'string' ? key : null;
    }

    /**
     * @param {int} drawableID drawable。
     * @returns {?string} 它在哪个离屏组；在主绘制表里（或不存在）是 null。
     */
    offstageKeyOf (drawableID) {
        const drawable = this._allDrawables[drawableID];
        return drawable ? drawable._offstageKey : null;
    }

    /**
     * 把一个 drawable 从主绘制表挪进离屏组（已经在别的离屏组就从那里挪过来），放在它那一层组的最上面。
     * @param {int} drawableID drawable。
     * @param {string} key 组名。
     */
    moveDrawableOffstage (drawableID, key) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable || !this._offstage.has(key) || drawable._offstageKey === key) return;
        let group = null;
        if (drawable._offstageKey === null) {
            const index = this._drawList.indexOf(drawableID);
            if (index === -1) return;
            group = this._groupAtIndex(index);
            removeAt(this._drawList, index);
            this._updateOffsets('delete', this._layerGroups[group].groupIndex);
        } else {
            const from = this._offstage.get(drawable._offstageKey);
            group = from ? from.groupOf.get(drawableID) : null;
            this._removeFromOffstage(drawableID, drawable._offstageKey);
        }
        if (drawable._layerFolder) drawable._layerFolder.remove(drawableID);
        this._addToOffstage(drawableID, group || 'sprite', key);
        this.dirty = true;
    }

    /**
     * @param {string} key 组名。
     * @returns {Array<int>} 这个离屏组里的 drawable，按绘制次序（底下的在前）；没有这个组是空数组。
     */
    offstageDrawablesOf (key) {
        const group = this._offstage.get(key);
        return group ? group.list.slice() : [];
    }

    /**
     * 离屏组里的 drawable 放回主绘制表（它那一层组的最上面）。
     * @param {int} drawableID drawable。
     */
    moveDrawableOnstage (drawableID) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable || drawable._offstageKey === null) return;
        const offstage = this._offstage.get(drawable._offstageKey);
        const group = (offstage && offstage.groupOf.get(drawableID)) || 'sprite';
        this._removeFromOffstage(drawableID, drawable._offstageKey);
        this._addToDrawList(drawableID, group);
        this.dirty = true;
    }

    /**
     * @param {int} index 主绘制表里的下标。
     * @returns {string} 那一格属于哪个图层组。
     * @private
     */
    _groupAtIndex (index) {
        let found = this._groupOrdering[0];
        for (const name of this._groupOrdering) {
            if (this._layerGroups[name].drawListOffset <= index) found = name;
        }
        return found;
    }

    /**
     * @param {int} drawableID drawable。
     * @returns {?object} 它所在的离屏组。
     * @private
     */
    _offstageOf (drawableID) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable || drawable._offstageKey === null) return null;
        return this._offstage.get(drawable._offstageKey) || null;
    }

    /**
     * 组内的图层序和主绘制表一样按图层组排：背景在下、角色在上，同一层组里新来的在最上面。
     * @param {int} drawableID drawable。
     * @param {string} group 图层组名。
     * @param {string} key 组名。
     * @private
     */
    _addToOffstage (drawableID, group, key) {
        const offstage = this._offstage.get(key);
        const end = this._offstageRange(offstage, group)[1];
        offstage.list.splice(end, 0, drawableID);
        offstage.groupOf.set(drawableID, group);
        this._allDrawables[drawableID]._offstageKey = key;
        this._spatialNote(this._allDrawables[drawableID]);
    }

    /**
     * @param {int} drawableID drawable。
     * @param {string} key 组名。
     * @private
     */
    _removeFromOffstage (drawableID, key) {
        const offstage = this._offstage.get(key);
        const drawable = this._allDrawables[drawableID];
        if (drawable) drawable._offstageKey = null;
        this._spatialNote(drawable);
        if (!offstage) return;
        const index = offstage.list.indexOf(drawableID);
        if (index !== -1) removeAt(offstage.list, index);
        offstage.groupOf.delete(drawableID);
    }

    /**
     * 一个图层组在离屏组的表里占哪一段。
     * @param {object} offstage 离屏组。
     * @param {string} group 图层组名。
     * @returns {Array<number>} [开始, 结束)。
     * @private
     */
    _offstageRange (offstage, group) {
        const rankOfGroup = g => (this._layerGroups[g] ? this._layerGroups[g].groupIndex : this._groupOrdering.length);
        const rank = rankOfGroup(group);
        const list = offstage.list;
        let start = 0;
        while (start < list.length && rankOfGroup(offstage.groupOf.get(list[start])) < rank) start++;
        let end = start;
        while (end < list.length && rankOfGroup(offstage.groupOf.get(list[end])) <= rank) end++;
        return [start, end];
    }

    /**
     * setDrawableOrder 的离屏版：同样「先摘出来再插」、同样夹在层组的范围里，下标是组内表的下标。
     * @param {object} offstage 离屏组。
     * @param {int} drawableID drawable。
     * @param {number} order 新位置或相对挪动。
     * @param {string} group 图层组名。
     * @param {boolean} optIsRelative 相对。
     * @param {number} optMin 下限。
     * @returns {?number} 新位置。
     * @private
     */
    _setOffstageOrder (offstage, drawableID, order, group, optIsRelative, optMin) {
        const list = offstage.list;
        const [startIndex, endIndex] = this._offstageRange(offstage, group);
        const oldIndex = list.indexOf(drawableID);
        if (oldIndex < startIndex || oldIndex >= endIndex) return null;
        if (order === 0) return oldIndex;
        removeAt(list, oldIndex);
        let newIndex = optIsRelative ? order + oldIndex : order;
        const possibleMin = (optMin || 0) + startIndex;
        const min = (possibleMin >= startIndex && possibleMin < endIndex) ? possibleMin : startIndex;
        newIndex = Math.max(newIndex, min);
        // 摘掉以后这一段少了一格
        newIndex = Math.min(newIndex, endIndex - 1);
        list.splice(newIndex, 0, drawableID);
        return newIndex;
    }

    /**
     * 建一张场景画面。
     * @param {?string} key 画哪个离屏组；null 是前台场景（主绘制表）；没有这个组时画出来是空的（透明）。
     * @param {object} [options] `{camera: {x, y, zoom}, source: 画面皮肤 id, maskSkinId}`；带 source 的是
     *     「按造型裁切」那种：画面从 source 拷过来，乘上 maskSkinId 那张造型的 alpha。
     * @returns {int} 皮肤 id。
     */
    createSceneSkin (key, options) {
        const opts = options || {};
        const skinId = this._nextSkinId++;
        const source = typeof opts.source === 'number' ? this._allSkins[opts.source] : null;
        const skin = new SceneSkin(skinId, this, typeof key === 'string' ? key : null,
            source instanceof SceneSkin ? source : null, opts.maskSkinId);
        this._allSkins[skinId] = skin;
        this._sceneSkins.add(skin);
        if (opts.camera) this.updateSceneSkin(skinId, {camera: opts.camera});
        this.dirty = true;
        return skinId;
    }

    /**
     * 改场景画面：看哪个组、镜头、裁切用的造型。只传要改的。
     * @param {int} skinId 皮肤 id。
     * @param {object} changes `{key, camera: {x, y, zoom}, source, maskSkinId}`；source 只对裁切的那种有用。
     */
    updateSceneSkin (skinId, changes) {
        const skin = this._allSkins[skinId];
        if (!(skin instanceof SceneSkin) || !changes) return;
        if (Object.prototype.hasOwnProperty.call(changes, 'key')) {
            skin.key = typeof changes.key === 'string' ? changes.key : null;
        }
        if (changes.camera) {
            const c = changes.camera;
            if (Number.isFinite(c.x)) skin.camera.x = c.x;
            if (Number.isFinite(c.y)) skin.camera.y = c.y;
            if (Number.isFinite(c.zoom) && c.zoom > 0) skin.camera.zoom = c.zoom;
        }
        if (typeof changes.source === 'number' && skin._source !== null) {
            const source = this._allSkins[changes.source];
            if (source instanceof SceneSkin && source._source === null) skin._source = source;
        }
        if (Object.prototype.hasOwnProperty.call(changes, 'maskSkinId')) {
            skin.maskSkinId = typeof changes.maskSkinId === 'number' ? changes.maskSkinId : null;
            skin._ensureSize();
        }
        this.dirty = true;
    }

    /**
     * 舞台上的一个点落在「穿着场景画面的角色」的哪里，换算成被看场景的舞台坐标。
     * 输入转发（鼠标坐标、点击）用它；角色的位置、大小、旋转、镜头都算进去。
     * @param {int} drawableID 穿着场景画面的角色。
     * @param {number} x 舞台坐标 x。
     * @param {number} y 舞台坐标 y。
     * @returns {?{x: number, y: number, inside: boolean}} 不是场景画面时 null。inside：点在角色上
     *     （看得见、在方框里、裁切的还要在造型不透明处）。
     */
    sceneSkinPoint (drawableID, x, y) {
        const drawable = this._allDrawables[drawableID];
        const skin = drawable && drawable.skin;
        if (!(skin instanceof SceneSkin)) return null;
        drawable.updateMatrix();
        const local = drawable.localPositionOf(twgl.v3.create(x, y, 0), [0, 0]);
        const base = skin._source || skin;
        const native = this._nativeSize;
        const zoom = base.camera.zoom || 1;
        const w = native[0] / zoom;
        const h = native[1] / zoom;
        let inside = drawable.getVisible() && local[0] >= 0 && local[0] <= 1 && local[1] >= 0 && local[1] <= 1;
        if (inside && skin._source) {
            const mask = skin.maskSkin;
            if (mask) {
                mask.updateSilhouette([100, 100]);
                inside = mask.isTouchingNearest(local);
            }
        }
        return {
            x: base.camera.x - (w / 2) + (local[0] * w),
            y: base.camera.y + (h / 2) - (local[1] * h),
            inside
        };
    }

    /**
     * 在一个离屏组里（被看着的后台场景）按舞台坐标点选：最上面那个看得见、不是全透明、
     * 这一点上有像素的 drawable。和 pick 一样不选画笔层。
     * @param {?string} key 组名；null 是主绘制表。
     * @param {number} x 舞台坐标 x。
     * @param {number} y 舞台坐标 y。
     * @returns {int} drawable id；没有是 RenderConstants.ID_NONE。
     */
    pickOffstage (key, x, y) {
        const offstage = key === null ? null : this._offstage.get(key);
        const list = key === null ? this._drawList : (offstage ? offstage.list : []);
        const point = twgl.v3.create(Math.round(x), Math.round(y), 0);
        this.tilemap.picking = true;
        try {
            for (let i = list.length - 1; i >= 0; i--) {
                const drawable = this._allDrawables[list[i]];
                if (!drawable || !drawable.skin || !drawable.getVisible()) continue;
                if (drawable.getUniforms().u_ghost === 0 || drawable.skin instanceof PenSkin) continue;
                drawable.updateCPURenderAttributes();
                if (drawable.isTouching(point)) return list[i];
            }
        } finally {
            this.tilemap.picking = false;
        }
        return RenderConstants.ID_NONE;
    }

    /**
     * 这张场景画面的画面里，有没有正穿着「同一张纹理」的角色：有的话画它时要把这些角色滤掉
     * （同一张纹理一边读一边写，WebGL 报错，画面是未定义的）。
     * @param {SceneSkin} skin 画面那一张。
     * @returns {boolean} 要滤。
     * @private
     */
    _sceneSkinSeesItself (skin) {
        for (const drawable of skin._alteredDrawables) {
            if (drawable._offstageKey === skin.key) return true;
        }
        for (const other of this._sceneSkins) {
            if (other._source !== skin) continue;
            for (const drawable of other._alteredDrawables) {
                if (drawable._offstageKey === skin.key) return true;
            }
        }
        return false;
    }

    /**
     * 把每张有人穿着的场景画面画一遍。draw() 在主绘制之前调。
     *
     * 先画「画面」（按镜头把那个场景的 drawable 画进它的帧缓冲），再做「按造型裁切」的那几张
     * （拷画面、乘造型 alpha）。光照、后处理、舞台合成都不做。
     * @private
     */
    _renderSceneSkins () {
        const gl = this._gl;
        const frame = this._frameId;
        this._doExitDrawRegion();
        // 裁切的那几张有人穿，它们的来源这一帧就要画
        for (const skin of this._sceneSkins) {
            if (skin._source !== null && skin._alteredDrawables.size !== 0) skin._source._wantedFrame = frame;
        }
        const native = this._nativeSize;
        let drew = false;
        for (const skin of this._sceneSkins) {
            if (skin._source !== null) continue;
            if (skin._alteredDrawables.size === 0 && skin._wantedFrame !== frame) continue;
            if (!skin._ensureSize()) continue;
            const pw = skin._pixelSize[0];
            const ph = skin._pixelSize[1];
            twgl.bindFramebufferInfo(gl, skin._framebuffer);
            gl.viewport(0, 0, pw, ph);
            const offstage = skin.key === null ? null : this._offstage.get(skin.key);
            const list = skin.key === null ? this._drawList : (offstage ? offstage.list : null);
            if (list === null) {
                // 没有 drawable 的场景（休眠、卸载、还没人建）：空的
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);
            } else {
                gl.clearColor(...this._backgroundColor4f);
                gl.clear(gl.COLOR_BUFFER_BIT);
                const zoom = skin.camera.zoom || 1;
                const halfW = native[0] / 2 / zoom;
                const halfH = native[1] / 2 / zoom;
                // 上下颠倒着画：帧缓冲第 0 行要是图的顶边（皮肤纹理 v = 0 是顶边，和图章一样）
                twgl.m4.ortho(skin.camera.x - halfW, skin.camera.x + halfW,
                    skin.camera.y + halfH, skin.camera.y - halfH, -1, 1, skin._projection);
                this._drawThese(list, ShaderManager.DRAW_MODE.default, skin._projection, {
                    framebufferWidth: pw,
                    framebufferHeight: ph,
                    allowTiles: true,
                    filter: this._sceneSkinSeesItself(skin) ? skin.filter : null
                });
                this._doExitDrawRegion();
                this._regionId = null;
            }
            skin._silhouetteDirty = true;
            drew = true;
        }
        for (const skin of this._sceneSkins) {
            if (skin._source === null || skin._alteredDrawables.size === 0) continue;
            if (!skin._ensureSize()) continue;
            this._maskSceneSkin(skin);
            skin._silhouetteDirty = true;
            drew = true;
        }
        if (drew) {
            twgl.bindFramebufferInfo(gl, null);
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }
    }

    /**
     * 按造型裁切：画面原样拷过来，再按造型的 alpha 乘一遍（blendFunc(ZERO, SRC_ALPHA)）。
     * 造型的图还没好时先空着，下一帧再来（有场景画面时每帧都画）。
     * @param {SceneSkin} skin 裁切的那一张。
     * @private
     */
    _maskSceneSkin (skin) {
        const gl = this._gl;
        const pw = skin._pixelSize[0];
        const ph = skin._pixelSize[1];
        twgl.bindFramebufferInfo(gl, skin._framebuffer);
        gl.viewport(0, 0, pw, ph);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const mask = skin.maskSkin;
        const sourceTexture = skin._source._texture;
        if (!mask || !sourceTexture) return;
        const lw = skin._logicalSize[0] || 1;
        const scale = 100 * pw / lw;
        const maskTexture = mask.getTexture([scale, scale]);
        if (!maskTexture) return;
        const shader = this._shaderManager.getShader(ShaderManager.DRAW_MODE.default, 0);
        if (!shader) return;
        if (!this._sceneMaskQuad) {
            // 铺满整个帧缓冲，纹理 v = 0 落在第 0 行（_createGeometry 的方块：位置 (-0.5, -0.5) 对 u = 1, v = 0，
            // x 取反以后 u 从左到右）
            this._sceneMaskQuad = {
                projection: twgl.m4.identity(),
                model: twgl.m4.scaling([-2, 2, 1])
            };
        }
        gl.useProgram(shader.program);
        twgl.setBuffersAndAttributes(gl, shader, this._bufferInfo);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ZERO);
        this._setTextureMinMag(sourceTexture, gl.LINEAR);
        twgl.setUniforms(shader, {
            u_projectionMatrix: this._sceneMaskQuad.projection,
            u_modelMatrix: this._sceneMaskQuad.model,
            u_skin: sourceTexture
        });
        twgl.drawBufferInfo(gl, this._bufferInfo, gl.TRIANGLES);
        gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
        this._setTextureMinMag(maskTexture, gl.LINEAR);
        twgl.setUniforms(shader, {u_skin: maskTexture});
        twgl.drawBufferInfo(gl, this._bufferInfo, gl.TRIANGLES);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }


    /**
     * Draw all current drawables and present the frame on the canvas.
     */
    draw () {
        // 放在早退之前：备忘录以「一帧」为寿命上限，舞台不脏的那些帧也得算一帧，
        // 否则静止画面上的备忘录会一直活着，扩展的猴补丁就有了可乘之机。
        this._collisionFrame++;
        // 也在早退之前：会动的皮肤到点换画面，换了这一帧就得画。渲染器自己没有时钟，
        // 不问这一句的话，静止的舞台上动图永远停在第一帧。
        if (this._mediaSkins.size !== 0) {
            const now = performance.now();
            for (const skin of this._mediaSkins) {
                if (skin.tick(now)) this.dirty = true;
            }
        }
        if (this._skinHolds.size !== 0) this._releaseSkinHolds(false);
        this.syncPenViews();
        // 场景画面里的那个场景每帧都可能在动，有人穿着就每帧都画（没有就只是这一次比较）
        if (this._sceneSkins.size !== 0) this.dirty = true;
        if (!this.dirty && !this.peDirty && !this.layerManager.needResort) {
            return;
        }
        // A new frame for the texture bookkeeping: what is drawn from here on is this frame's and
        // is not let go of, and the rasterising clock starts. See TextureBudget.
        this._frameId++;
        this.tilemap.beginFrame(this._frameId);
        this._tilesThisFrame = 0;
        this.textureBudget.beginFrame(this._frameId);
        this._tileDeadline = this.textureBudget.deadline;
        if (this._frameId % RenderWebGL.SILHOUETTE_SWEEP_FRAMES === 0) {
            SVGSkin.sweepSilhouettes(this);
        }
        // 如果开启了图层管理器，从layerManager读取排好序的drawLists
        if (this.layerManager.layerSortingEnabled) {

            // 获取spriteLayerGroup的开始、结束索引
            const spriteLayerGroup = this._layerGroups.sprite;
            if (spriteLayerGroup) {
                // 取max(offset, 1) 避免某些奇怪的情况下将 0（舞台） 包含进排序
                const startIndex = Math.max(spriteLayerGroup.drawListOffset, 1);
                const endIndex = this._endIndexForKnownLayerGroup(spriteLayerGroup);

                // 对 _drawList 进行排序（仅当需要重新排序时）
                // 同时会更新用于 shader 分层渲染的 separators 的信息
                this._drawList = this.layerManager.getSortedDrawListAndUpdateSeparators(
                    this._drawList,
                    startIndex,
                    endIndex
                );
            }
        } else {
            // 未开启图层管理，仅读取 shader 的分层渲染的 separators 的信息
            // 默认未设置分割位置的情况下，这个函数应该不会有性能消耗
            this.layerManager.refreshShaderSeparators(this._drawList);
        }
        // 读取不受雷神 shader 影响的列表临界idx
        const unshadedIdx = this.layerManager.shaderSeparators[0][2];

        // 场景画面先画：主绘制里穿着它们的角色要用这一帧的画面（主绘制表这时已经排好序）
        if (this._sceneSkins.size !== 0) this._renderSceneSkins();


        const gl = this._gl;
        // 直画：没有后处理、没有光照、没有分层、没人要场景纹理时，整张表一遍画进默认帧缓冲，省掉画进 fbo
        // 再整屏拷回屏幕的那一趟（见 _canDrawDirect）。像素和老路径一致：老路径的 GandiSync 只是原样拷贝。
        const direct = this._gandiShaderManager.isSupported &&
            !(unshadedIdx < this._drawList.length) && this._canDrawDirect();
        if (direct !== this._directDraw) {
            // 换路径的这一帧整帧重画：从直画切回来时 fbo 里还是很久以前的画面
            this._directDraw = direct;
            this.dirty = true;
        }
        if (direct) {
            this._drawPathStats.direct++;
            this.dirty = false;
            this.peDirty = false;
            this._doExitDrawRegion();
            twgl.bindFramebufferInfo(gl, null);
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            gl.clearColor(...this._backgroundColor4f);
            gl.clear(gl.COLOR_BUFFER_BIT);
            this._drawThese(this._drawList, ShaderManager.DRAW_MODE.default, this._projection, {
                framebufferWidth: gl.canvas.width,
                framebufferHeight: gl.canvas.height,
                allowTiles: true,
                // 默认帧缓冲是 alpha: false，拷背景要用 RGB
                composite: this._compositeTarget(this._compositeTargets.screen, null, 'rgb8'),
                earlyZ: this._hasDepthBuffer()
            });
        } else if (this._gandiShaderManager.isSupported) {
            this._drawPathStats.fbo++;
            // 绘制受 shader 影响的部分。下面渲染器自己读场景帧缓冲一律用 _fbo：读 `fbo` 取值器表示「外面有人要」。
            if (this.dirty) {
                // should redraw all elements
                this.peDirty = true; // if dirty, peDirty should be true (force to redraw post effects)
                this._doExitDrawRegion();

                // With lighting on, the lights are drawn first and the scene goes into the
                // pipeline's float target; it composites into this.fbo afterwards, so from there
                // on the frame is the same as an unlit one.
                const lit = this.lighting.beginFrame(this._projection, gl.canvas.width, gl.canvas.height);
                if (lit) {
                    // 裁剪与混合扩展钩住 gl.bindFramebuffer，只把 null 和 this.fbo.framebuffer 认成主画布；
                    // 光照开启时主场景画进 lighting._targets.sceneFramebuffer，重新绑定一次让扩展识别主画布，
                    // 否则受光一遍里所有角色的裁剪框和混合模式都会静默失效。
                    const savedFbo = this._fbo;
                    this._fbo = {framebuffer: this.lighting._targets.sceneFramebuffer};
                    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lighting._targets.sceneFramebuffer);
                    this._fbo = savedFbo;
                } else {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo.framebuffer);
                    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
                }
                gl.clearColor(...this._backgroundColor4f);
                gl.clear(gl.COLOR_BUFFER_BIT);
                // Lit, the background colour itself takes the light: an empty stage darkens with
                // the ambient light and shows the torches on it (see lighting/shaders.js)
                if (lit) this.lighting.drawBackground(this._backgroundColor4f);

                this._drawThese(this._drawList, ShaderManager.DRAW_MODE.default, this._projection, {
                    framebufferWidth: gl.canvas.width,
                    framebufferHeight: gl.canvas.height,
                    allowTiles: true,
                    lighting: lit,
                    // 只绘制 unshadedIdx 之前 (即绘制受shader影响的部分)
                    endIndex: unshadedIdx,
                    // 不开光照时画进 this.fbo，它带深度缓冲
                    earlyZ: !lit && Boolean(this._fbo && this._fbo.hasDepth),
                    // 舞台合成拷背景的地方：开光照是浮点场景目标，不开是 this.fbo。
                    composite: lit ?
                        this._compositeTarget(this._compositeTargets.scene,
                            this.lighting._targets.sceneFramebuffer, 'rgba16f') :
                        this._compositeTarget(this._compositeTargets.scene, this._fbo.framebuffer, 'rgba8')
                });
                if (lit) {
                    this._doExitDrawRegion();
                    this._regionId = null;
                    this.lighting.endFrame(this._fbo);
                }
            }

            // switch to default framebuffer
            twgl.bindFramebufferInfo(gl, null);
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            gl.clearColor(...this._backgroundColor4f);
            gl.clear(gl.COLOR_BUFFER_BIT);

            const peDirty = this.peDirty;
            // 同步和后处理着色器读 `this._render.fbo` 是渲染器自己的事，不算外面有人要场景纹理
            this._fboInternal = true;
            try {
                // draw the synced effects
                this._gandiShaderManager.sync();
                if (this.peDirty) {
                    // execute post effects
                    this.peDirty = this._gandiShaderManager.execPostProcessingRender();
                }
            } finally {
                this._fboInternal = false;
            }

            // 继续绘制不受 shader 影响的部分
            if (this.dirty || peDirty) {
                this.dirty = false;

                this._drawThese(this._drawList, ShaderManager.DRAW_MODE.default, this._projection, {
                    framebufferWidth: gl.canvas.width,
                    framebufferHeight: gl.canvas.height,
                    allowTiles: true,
                    // 只绘制 unshadedIdx 开始的drawable (即不受shader影响的部分)
                    startIndex: unshadedIdx,
                    // 直接画进默认帧缓冲（alpha: false，拷背景要用 RGB）。
                    composite: this._compositeTarget(this._compositeTargets.screen, null, 'rgb8'),
                    earlyZ: this._hasDepthBuffer()
                });
            }
        } else {
            // unsupported gandi shader use normal draw
            this.dirty = false;
            this.peDirty = false;
            this._doExitDrawRegion();
            twgl.bindFramebufferInfo(gl, null);
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            gl.clearColor(...this._backgroundColor4f);
            gl.clear(gl.COLOR_BUFFER_BIT);

            this._drawThese(this._drawList, ShaderManager.DRAW_MODE.default, this._projection, {
                framebufferWidth: gl.canvas.width,
                framebufferHeight: gl.canvas.height,
                allowTiles: true,
                composite: this._compositeTarget(this._compositeTargets.screen, null, 'rgb8'),
                earlyZ: this._hasDepthBuffer()
            });
        }

        /**
         * 旧版：CanvasRenderReady 之前是在scratch-gui 中触发，接收的是gl.canvas 但是会导致录屏闪屏
         * 新版：从render中直接触发 CanvasRenderReady 将canvas传递至 gui 进行录屏
         */
        // Tiles that were stood in for this frame get another go next frame; set here rather than
        // inside the passes above, which clear `dirty` part-way through.
        // The same for pictures drawn from a stand-in while theirs waited its turn.
        if (this._tilesPending || this.textureBudget.pending) {
            this._tilesPending = false;
            this.textureBudget.pending = false;
            this.dirty = true;
        }

        // 没人听（不录屏）就不发：emit 每次都要查一遍监听表
        if (this.listenerCount('CanvasRenderReady') !== 0) this.emit('CanvasRenderReady', gl.canvas);
        if (this._snapshotCallbacks.length > 0) {
            const snapshot = gl.canvas.toDataURL();
            this._snapshotCallbacks.forEach(cb => cb(snapshot));
            this._snapshotCallbacks = [];
        }
    }

    /**
     * 填好一处主绘制的 opts.composite（见 composite/Compositor.js）。三处主绘制的视口都是整张画布。
     * @param {object} target this._compositeTargets 里的一个，原地改。
     * @param {?WebGLFramebuffer} framebuffer 画进哪个帧缓冲，null 是默认帧缓冲。
     * @param {string} format 'rgba8' | 'rgb8' | 'rgba16f'：拷背景的草稿纹理要和它一致。
     * @returns {object} target。
     * @private
     */
    _compositeTarget (target, framebuffer, format) {
        const canvas = this._gl.canvas;
        target.framebuffer = framebuffer;
        target.width = canvas.width;
        target.height = canvas.height;
        target.format = format;
        return target;
    }


    /**
     * Get the precise bounds for a Drawable.
     * @param {int} drawableID ID of Drawable to get bounds for.
     * @return {object} Bounds for a tight box around the Drawable.
     */
    getBounds (drawableID) {
        const drawable = this._allDrawables[drawableID];
        // Tell the Drawable about its updated convex hull, if necessary.
        if (drawable.needsConvexHullPoints()) {
            const points = this._getConvexHullPointsForDrawable(drawableID);
            drawable.setConvexHullPoints(points);
        }
        const bounds = drawable.getFastBounds();
        // In debug mode, draw the bounds.
        if (this._debugCanvas) {
            const gl = this._gl;
            this._debugCanvas.width = gl.canvas.width;
            this._debugCanvas.height = gl.canvas.height;
            const context = this._debugCanvas.getContext('2d');
            context.drawImage(gl.canvas, 0, 0);
            context.strokeStyle = '#FF0000';
            const pr = window.devicePixelRatio;
            context.strokeRect(
                pr * (bounds.left + (this._nativeSize[0] / 2)),
                pr * (-bounds.top + (this._nativeSize[1] / 2)),
                pr * (bounds.right - bounds.left),
                pr * (-bounds.bottom + bounds.top)
            );
        }
        return bounds;
    }

    /**
     * 能不能不量包围盒就断定这个 drawable 整个严格落在给定范围里（见 Drawable.isSurelyInside）。
     * 「碰到边缘就反弹」先问这个，绝大多数时候角色离边缘还远，凸包和矩阵都不用算。
     * 答 false 只表示没把握，调用方照旧 getBounds。
     * @param {int} drawableID ID of Drawable.
     * @param {number} left 左边界。
     * @param {number} right 右边界。
     * @param {number} bottom 下边界。
     * @param {number} top 上边界。
     * @returns {boolean} 一定在里面。
     */
    isDrawableSurelyInside (drawableID, left, right, bottom, top) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable || this._debugCanvas) return false;
        return drawable.isSurelyInside(left, right, bottom, top);
    }

    /**
     * Get the precise bounds for a Drawable around the top slice.
     * Used for positioning speech bubbles more closely to the sprite.
     * @param {int} drawableID ID of Drawable to get bubble bounds for.
     * @return {object} Bounds for a tight box around the Drawable top slice.
     */
    getBoundsForBubble (drawableID) {
        const drawable = this._allDrawables[drawableID];
        // Tell the Drawable about its updated convex hull, if necessary.
        if (drawable.needsConvexHullPoints()) {
            const points = this._getConvexHullPointsForDrawable(drawableID);
            drawable.setConvexHullPoints(points);
        }
        const bounds = drawable.getBoundsForBubble();
        // In debug mode, draw the bounds.
        if (this._debugCanvas) {
            const gl = this._gl;
            this._debugCanvas.width = gl.canvas.width;
            this._debugCanvas.height = gl.canvas.height;
            const context = this._debugCanvas.getContext('2d');
            context.drawImage(gl.canvas, 0, 0);
            context.strokeStyle = '#FF0000';
            const pr = window.devicePixelRatio;
            context.strokeRect(
                pr * (bounds.left + (this._nativeSize[0] / 2)),
                pr * (-bounds.top + (this._nativeSize[1] / 2)),
                pr * (bounds.right - bounds.left),
                pr * (-bounds.bottom + bounds.top)
            );
        }
        return bounds;
    }

    /**
     * Get the current skin (costume) size of a Drawable.
     * @param {int} drawableID The ID of the Drawable to measure.
     * @return {Array<number>} Skin size, width and height.
     */
    getCurrentSkinSize (drawableID) {
        const drawable = this._allDrawables[drawableID];
        // 新造型还在等图片时，作品问的是新造型的尺寸（矢量造型的尺寸不用等图片）
        const hold = this._skinHolds.get(drawable);
        return this.getSkinSize((hold ? hold.skin : drawable.skin).id);
    }

    /**
     * Get the size of a skin by ID.
     * @param {int} skinID The ID of the Skin to measure.
     * @return {Array<number>} Skin size, width and height.
     */
    getSkinSize (skinID) {
        const skin = this._allSkins[skinID];
        return skin.size;
    }

    /**
     * Get the rotation center of a skin by ID.
     * @param {int} skinID The ID of the Skin
     * @return {Array<number>} The rotationCenterX and rotationCenterY
     */
    getSkinRotationCenter (skinID) {
        const skin = this._allSkins[skinID];
        return skin.calculateRotationCenter();
    }

    /**
     * Check if a particular Drawable is touching a particular color.
     * Unlike touching drawable, if the "tester" is invisble, we will still test.
     * @param {int} drawableID The ID of the Drawable to check.
     * @param {Array<int>} color3b Test if the Drawable is touching this color.
     * @param {Array<int>} [mask3b] Optionally mask the check to this part of Drawable.
     * @returns {boolean} True iff the Drawable is touching the color.
     */
    isTouchingColor (drawableID, color3b, mask3b) {
        // 扫描暂存借自分层池，见文件顶部「每层扫描暂存」：借到的计划和并集矩形出了这个
        // finally 就不作数，所以扫描全部在借用期内做完。
        const lv = __acquireCandLevel();
        try {
            return this._isTouchingColorScan(drawableID, color3b, mask3b, lv);
        } finally {
            __releaseCandLevel();
        }
    }

    /**
     * `isTouchingColor` 的本体。拆成一个方法只是为了给分层暂存一个干净的归还点。
     * @param {int} drawableID The ID of the Drawable to check.
     * @param {Array<int>} color3b Test if the Drawable is touching this color.
     * @param {?Array<int>} mask3b Optionally mask the check to this part of Drawable.
     * @param {object} lv 借到的扫描暂存层。
     * @returns {boolean} True iff the Drawable is touching the color.
     */
    _isTouchingColorScan (drawableID, color3b, mask3b, lv) {
        // 被当造型看着的后台场景里的角色，碰到的颜色是它自己那个场景的（离屏组），不是前台画面
        const self = this._allDrawables[drawableID];
        const offstage = self && self._offstageKey !== null ? this._offstage.get(self._offstageKey) : null;
        const visible = offstage ?
            offstage.list.filter(id => this._allDrawables[id]._visible) : this._visibleDrawList;
        const candidates = this._candidatesTouching(drawableID, visible);

        let bounds;
        if (colorMatches(color3b, this._backgroundColor3b, 0)) {
            // If the color we're checking for is the background color, don't confine the check to
            // candidate drawables' bounds--since the background spans the entire stage, we must check
            // everything that lies inside the drawable.
            bounds = this._touchingBounds(drawableID);
            // e.g. empty costume, or off the stage
            if (bounds === null) return false;
        } else if (candidates.length === 0) {
            // If not checking for the background color, we can return early if there are no candidate drawables.
            return false;
        } else {
            bounds = this._candidatesBounds(candidates, lv.union);
        }

        const maxPixelsForCPU = this._getMaxPixelsForCPU();

        const debugCanvasContext = this._debugCanvas && this._debugCanvas.getContext('2d');
        if (debugCanvasContext) {
            this._debugCanvas.width = bounds.width;
            this._debugCanvas.height = bounds.height;
        }

        const drawable = this._allDrawables[drawableID];
        const point = __isTouchingDrawablesPoint;
        const color = __touchingColor;
        const hasMask = Boolean(mask3b);

        drawable.updateCPURenderAttributes();

        // Masked drawable ignores ghost effect
        const effectMask = ~ShaderManager.EFFECT_INFO.ghost.mask;

        const left = bounds.left;
        const right = bounds.right;
        const bottom = bounds.bottom;
        const rowCost = bounds.width * (candidates.length + 1);

        // 快路径的两半，各自可以单独成立。
        //
        // 查询方那半：「自己这一点算不算实心」就是 alpha > 0，位图直接能答，于是
        // `drawable.isTouching` 那一串多态调用 + 投影变换换成一次取位，外面再套一层
        // 16 像素宽的跨度粗筛，整段可证明为空就整段跳过。**扫描顺序一点没动**（仍然
        // 自下而上、行内自左向右），因为下面「扫到第几行交给 GPU」的交接点是按已扫
        // 行数算的，换个顺序那个交接就错位了。
        //
        // 两个「不做」，都是实测出来的：
        // - **有掩码时不预筛**。掩码那条路的判据是 `maskMatches(sampleColor4b(...))`，
        //   位图只能当必要条件用（位为 0 ⇒ alpha 为 0 ⇒ `a[3] > 0` 不成立），过了还得
        //   照常采一次。而掩码用例的查询方几乎总是实心的，一个也筛不掉，净是加出来的
        //   活：实测 `color is touching color?` 在 ForceCPU 下慢 1.5 倍。
        // - **这次扫描不是整趟归 CPU 就一律不建计划**。判据就是原来那个「要不要一开始
        //   就画 GPU」的式子取反。预算一用完就转 GPU 的那种查询统共扫不了几行，而建计划
        //   不只是验身份：剪影一变位图和金字塔要整个重建（SVG 皮肤换 mip 就会），
        //   而扫不了几行就转 GPU 的查询根本用不上它。
        const cpuOnly = rowCost * bounds.height < maxPixelsForCPU;
        const colorFast = Drawable.sampleColor4b === __stockSampleColor4b &&
            RenderWebGL.sampleColor3b === __stockSampleColor3b;
        let selfPlan = null;
        if (!hasMask && cpuOnly) {
            const plan = lv.selfPlan || (lv.selfPlan = CollisionMask.makePlan());
            if (CollisionMask.fillPlan(plan, drawable)) selfPlan = plan;
        }
        const candPlans = (colorFast && cpuOnly) ? __fillColorPlans(candidates, lv) : null;

        let gpuStarted = false;
        // GPU 那一趟原来在扫描之前就无条件画好了：一个在第三个像素上就该答 true 的查询
        // 也得先付一整次 draw + 状态切换。这里改成**先在 CPU 上探一行再画**。
        //
        // 命中几乎总在头几个像素上——扫描范围的底边就是角色自己包围盒的底边——所以一行
        // 足够探到，探到就整次 GPU 都省了。单会话扫过这个「探几行」的旋钮（0 / 1 / 2 / 4 /
        // 全部），命中从 38.8 µs 掉到 1.9 µs（20 个候选）、47 µs 掉到 9.9 µs（139 个），
        // 而 **miss 那一列根本不随它变**（同一档上下几千微秒的抖动全是 GPU 噪声）。
        //
        // 那为什么不干脆推到预算用完？因为 `readPixels` 是同步的，而后面那几行 CPU 扫描
        // 正好垫在 draw 和 readPixels 中间给 GPU 留出时间；这台机器上测不出差别，但那是
        // 一条真的机制，探一行既拿到了命中的全部好处，又把重叠留着。
        //
        // 哪些行归 CPU、哪些行归 GPU 一行没变，只是 draw 的时机往后挪了一行。
        const startGpu = () => {
            if (gpuStarted) return;
            gpuStarted = true;
            this._isTouchingColorGpuStart(drawableID, candidates.map(__entryID).reverse(),
                bounds, color3b, mask3b);
        };

        // Scratch Space - +y is top
        for (let y = bottom; y <= bounds.top; y++) {
            if (rowCost * (y - bottom) >= maxPixelsForCPU) {
                startGpu();
                return this._isTouchingColorGpuFin(bounds, color3b, y - bottom);
            }
            // 探过一行了、而且这次扫描注定要转 GPU —— 现在画。
            if (!cpuOnly && y > bottom) startGpu();
            for (let x0 = left; x0 <= right; x0 += __COARSE_BLOCK) {
                const x1 = x0 + __COARSE_BLOCK - 1 < right ? x0 + __COARSE_BLOCK - 1 : right;
                // 这一跨度里查询方可证明一个实心像素都没有 —— 16 个像素一起跳过。
                if (selfPlan !== null && !__blockMaybe(selfPlan, x0, y, x1, y)) continue;
                for (let x = x0; x <= x1; x++) {
                    // if we use a mask, check our sample color...
                    if (selfPlan === null) {
                        point[1] = y;
                        point[0] = x;
                        if (hasMask ?
                            !maskMatches(Drawable.sampleColor4b(point, drawable, color, effectMask), mask3b) :
                            !drawable.isTouching(point)) continue;
                    } else {
                        // 无掩码 + 走得了快路径：位图就是 `drawable.isTouching` 的精确答案。
                        // `point` 的两次写放在判定之后：空心查询方大半像素在这里就没了。
                        if (!__hitAt(selfPlan, x, y)) continue;
                        point[1] = y;
                        point[0] = x;
                    }
                    if (candPlans === null) {
                        RenderWebGL.sampleColor3b(point, candidates, color);
                    } else {
                        __sampleColor3bMasked(point, candidates, candPlans, color, x, y);
                    }
                    if (debugCanvasContext) {
                        debugCanvasContext.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
                        debugCanvasContext.fillRect(x - left, bottom - y, 1, 1);
                    }
                    // ...and the target color is drawn at this pixel
                    if (colorMatches(color, color3b, 0)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    _getMaxPixelsForCPU () {
        switch (this._useGpuMode) {
        case RenderWebGL.UseGpuModes.ForceCPU:
            return Infinity;
        case RenderWebGL.UseGpuModes.ForceGPU:
            return 0;
        case RenderWebGL.UseGpuModes.Automatic:
        default:
            return __cpuTouchingColorPixelCount;
        }
    }

    _enterDrawBackground () {
        const gl = this.gl;
        const currentShader = this._shaderManager.getShader(ShaderManager.DRAW_MODE.background, 0);
        gl.disable(gl.BLEND);
        gl.useProgram(currentShader.program);
        twgl.setBuffersAndAttributes(gl, currentShader, this._bufferInfo);
    }

    _exitDrawBackground () {
        const gl = this.gl;
        gl.enable(gl.BLEND);
    }

    _isTouchingColorGpuStart (drawableID, candidateIDs, bounds, color3b, mask3b) {
        this._doExitDrawRegion();

        const gl = this._gl;
        twgl.bindFramebufferInfo(gl, this._queryBufferInfo);

        // Limit size of viewport to the bounds around the target Drawable,
        // and create the projection matrix for the draw.
        gl.viewport(0, 0, bounds.width, bounds.height);
        const projection = twgl.m4.ortho(bounds.left, bounds.right, bounds.top, bounds.bottom, -1, 1);

        // Clear the query buffer to fully transparent. This will be the color of pixels that fail the stencil test.
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

        let extraUniforms;
        if (mask3b) {
            extraUniforms = {
                u_colorMask: [mask3b[0] / 255, mask3b[1] / 255, mask3b[2] / 255],
                u_colorMaskTolerance: MASK_TOUCHING_COLOR_TOLERANCE / 255
            };
        }

        try {
            // Using the stencil buffer, mask out the drawing to either the drawable's alpha channel
            // or pixels of the drawable which match the mask color, depending on whether a mask color is given.
            // Masked-out pixels will not be checked.
            gl.enable(gl.STENCIL_TEST);
            gl.stencilFunc(gl.ALWAYS, 1, 1);
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
            gl.colorMask(false, false, false, false);
            this._drawThese(
                [drawableID],
                mask3b ?
                    ShaderManager.DRAW_MODE.colorMask :
                    ShaderManager.DRAW_MODE.silhouette,
                projection,
                {
                    extraUniforms,
                    ignoreVisibility: true, // Touching color ignores sprite visibility,
                    effectMask: ~ShaderManager.EFFECT_INFO.ghost.mask
                });

            gl.stencilFunc(gl.EQUAL, 1, 1);
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
            gl.colorMask(true, true, true, true);

            // Draw the background as a quad. Drawing a background with gl.clear will not mask to the stenciled area.
            this.enterDrawRegion(this._backgroundDrawRegionId);

            const uniforms = {
                u_backgroundColor: this._backgroundColor4f
            };

            const currentShader = this._shaderManager.getShader(ShaderManager.DRAW_MODE.background, 0);
            twgl.setUniforms(currentShader, uniforms);
            twgl.drawBufferInfo(gl, this._bufferInfo, gl.TRIANGLES);

            // Draw the candidate drawables on top of the background.
            this._drawThese(candidateIDs, ShaderManager.DRAW_MODE.default, projection,
                {idFilterFunc: testID => testID !== drawableID}
            );
        } finally {
            gl.colorMask(true, true, true, true);
            gl.disable(gl.STENCIL_TEST);
            this._doExitDrawRegion();
        }
    }

    _isTouchingColorGpuFin (bounds, color3b, stop) {
        const gl = this._gl;
        // 回读缓冲复用：800 个克隆体各查一次时原来每次 new 一块（最大是整个查询缓冲那么大），
        // 全是转手就扔的垃圾。只增不减；扫描只看前 length 个字节。
        const length = Math.floor(bounds.width * (bounds.height - stop) * 4);
        let buffer = this._touchingColorReadback;
        if (!buffer || buffer.length < length) {
            buffer = this._touchingColorReadback = new Uint8Array(length);
        }
        const pixels = buffer.length === length ? buffer : buffer.subarray(0, length);
        gl.readPixels(0, 0, bounds.width, (bounds.height - stop), gl.RGBA, gl.UNSIGNED_BYTE, pixels);

        if (this._debugCanvas) {
            this._debugCanvas.width = bounds.width;
            this._debugCanvas.height = bounds.height;
            const context = this._debugCanvas.getContext('2d');
            const imageData = context.getImageData(0, 0, bounds.width, bounds.height - stop);
            imageData.data.set(pixels);
            context.putImageData(imageData, 0, 0);
        }

        for (let pixelBase = 0; pixelBase < pixels.length; pixelBase += 4) {
            // Transparent pixels are masked (either by the drawable's alpha channel or color mask).
            if (pixels[pixelBase + 3] !== 0 && colorMatches(color3b, pixels, pixelBase)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Check if a particular Drawable is touching any in a set of Drawables.
     * @param {int} drawableID The ID of the Drawable to check.
     * @param {?Array<int>} candidateIDs The Drawable IDs to check, otherwise all visible drawables in the renderer
     * @returns {boolean} True if the Drawable is touching one of candidateIDs.
     */
    /**
     * 参考实现：优化开始之前的那份 `isTouchingDrawables`，逐字保存在
     * `src/CollisionReference.js` 里。**只给测试用**——差分工具拿它当判据，断言产品路径
     * 对每一个查询都给出同样的布尔值。
     *
     * 产品路径不为它付任何代价：这里只是一个方法定义，`isTouchingDrawables` 里没有分支
     * 去看要不要走参考路径。
     *
     * @param {int} drawableID The ID of the Drawable to check.
     * @param {?Array<int>} candidateIDs The Drawable IDs to check, otherwise all drawables in the renderer
     * @returns {boolean} True if the Drawable is touching one of candidateIDs.
     */
    _isTouchingDrawablesReference (drawableID, candidateIDs = this._drawList) {
        return CollisionReference.referenceIsTouchingDrawables(this, drawableID, candidateIDs);
    }

    isTouchingDrawables (drawableID, candidateIDs = this._drawList) {
        // A destroyed drawable leaves a hole in _allDrawables, and a caller can hand us its stale id
        // (or its own) after the drawable is gone. Reading _visible off the hole would throw.
        const self = this._allDrawables[drawableID];
        // 层 1：同一帧里问过一模一样的问题、而且相关的东西一个都没动，直接答上次的答案。
        if (self) {
            const memo = self._touchMemo;
            if (memo !== null && __memoValid(this, self, memo, candidateIDs)) {
                __memoStats.hits++;
                return memo.result;
            }
        }
        // 扫描暂存借自分层池，见文件顶部「每层扫描暂存」。
        const lv = __acquireCandLevel();
        try {
            return this._isTouchingDrawablesScan(drawableID, candidateIDs, self, lv);
        } finally {
            __releaseCandLevel();
        }
    }

    /**
     * `isTouchingDrawables` 的本体（备忘录没命中之后那一半）。拆成一个方法只是为了给
     * 分层暂存一个干净的归还点。
     * @param {int} drawableID The ID of the Drawable to check.
     * @param {Array<int>} candidateIDs The Drawable IDs to check.
     * @param {?Drawable} self `_allDrawables[drawableID]`，可能是个空洞。
     * @param {object} lv 借到的扫描暂存层。
     * @returns {boolean} True if the Drawable is touching one of candidateIDs.
     */
    _isTouchingDrawablesScan (drawableID, candidateIDs, self, lv) {
        // 原来这里先 `filter` 出可见的候选再传进去，而 `_candidatesTouching` 自己就会跳过
        // 空洞和不可见的，过滤是纯多余的——代价是每次查询新建一个和候选表等长的数组，
        // 1000 个候选时那一下占整次查询的三成。
        const candidates = this._candidatesTouching(drawableID, candidateIDs);
        // if we are invisble we don't touch anything.
        if (candidates.length === 0 || !self || !self._visible) {
            return self ? __memoStore(this, self, candidateIDs, candidates, false) : false;
        }

        // Get the union of all the candidates intersections.
        const bounds = this._candidatesBounds(candidates, lv.union);

        const drawable = this._allDrawables[drawableID];
        const point = __isTouchingDrawablesPoint;

        drawable.updateCPURenderAttributes();

        // 快路径：查询方能走位图就走。候选里有走不了的（被扩展猴补丁换过方法、开了
        // 几何特效……）不影响其它候选，那几个在内层按原样逐点问。
        // 这些判断**每次查询一次**，不在像素热路径上。
        const selfPlan = lv.selfPlan || (lv.selfPlan = CollisionMask.makePlan());
        if (CollisionMask.fillPlan(selfPlan, drawable)) {
            const n = candidates.length;
            const candPlans = lv.candPlans;
            const planPool = lv.planPool;
            candPlans.length = n;
            for (let i = 0; i < n; i++) {
                const pooled = planPool[i] || (planPool[i] = CollisionMask.makePlan());
                candPlans[i] = CollisionMask.fillPlan(pooled, candidates[i].drawable) ? pooled : null;
            }
            return __memoStore(this, self, candidateIDs, candidates,
                __scanFused(bounds, selfPlan, candidates, candPlans, point));
        }

        // This is an EXTREMELY brute force collision detector, but it is
        // still faster than asking the GPU to give us the pixels.
        for (let x = bounds.left; x <= bounds.right; x++) {
            // Scratch Space - +y is top
            point[0] = x;
            for (let y = bounds.bottom; y <= bounds.top; y++) {
                point[1] = y;
                if (drawable.isTouching(point)) {
                    for (let index = 0; index < candidates.length; index++) {
                        if (candidates[index].drawable.isTouching(point)) {
                            return __memoStore(this, self, candidateIDs, candidates, true);
                        }
                    }
                }
            }
        }

        return __memoStore(this, self, candidateIDs, candidates, false);
    }

    /**
     * 画布在页面上显示多大（CSS 像素），给「屏幕坐标 → 舞台坐标」用。
     *
     * 直接读 clientWidth 会逼浏览器当场重新排版：页面上一有改动（React 更新、监视器刷新），
     * 这一读就是一次完整的布局。输入类扩展每帧要换算好几次，实测这一项能吃掉一帧的六分之一。
     * 所以用 ResizeObserver 记着，尺寸变了才更新；画布挪进别的容器它照样收得到。
     * 没有 ResizeObserver（node 里跑测试）、或者还没收到过第一次通知时照旧现读。
     * @param {HTMLCanvasElement} canvas - 渲染器的画布。
     * @returns {Array<number>} [宽, 高]；画布不在文档里时是 [0, 0]。
     */
    _canvasClientSize (canvas) {
        let cache = this._clientSizeCache;
        if (!cache || cache.canvas !== canvas) {
            if (this._clientSizeObserver) this._clientSizeObserver.disconnect();
            this._clientSizeObserver = null;
            cache = this._clientSizeCache = {canvas, size: null};
            if (typeof ResizeObserver === 'function') {
                this._clientSizeObserver = new ResizeObserver(() => {
                    // 回调在布局之后跑，这时候读不会再触发一次布局
                    cache.size = [canvas.clientWidth, canvas.clientHeight];
                });
                this._clientSizeObserver.observe(canvas);
            }
        }
        return cache.size || [canvas.clientWidth, canvas.clientHeight];
    }

    /**
     * Convert a client based x/y position on the canvas to a Scratch 3 world space
     * Rectangle.  This creates recangles with a radius to cover selecting multiple
     * scratch pixels with touch / small render areas.
     *
     * @param {int} centerX The client x coordinate of the picking location.
     * @param {int} centerY The client y coordinate of the picking location.
     * @param {int} [width] The client width of the touch event (optional).
     * @param {int} [height] The client width of the touch event (optional).
     * @returns {Rectangle} Scratch world space rectangle, iterate bottom <= top,
     *                      left <= right.
     */
    clientSpaceToScratchBounds (centerX, centerY, width = 1, height = 1) {
        const gl = this._gl;

        const [clientWidth, clientHeight] = this._canvasClientSize(gl.canvas);
        const clientToScratchX = this._nativeSize[0] / clientWidth;
        const clientToScratchY = this._nativeSize[1] / clientHeight;

        width *= clientToScratchX;
        height *= clientToScratchY;

        width = Math.max(1, Math.min(Math.round(width), MAX_TOUCH_SIZE[0]));
        height = Math.max(1, Math.min(Math.round(height), MAX_TOUCH_SIZE[1]));
        const x = (centerX * clientToScratchX) - ((width - 1) / 2);
        // + because scratch y is inverted
        const y = (centerY * clientToScratchY) + ((height - 1) / 2);

        const xOfs = (width % 2) ? 0 : -0.5;
        // y is offset +0.5
        const yOfs = (height % 2) ? 0 : -0.5;

        const bounds = new Rectangle();
        bounds.initFromBounds(Math.floor(this._xLeft + x + xOfs), Math.floor(this._xLeft + x + xOfs + width - 1),
            Math.ceil(this._yTop - y + yOfs), Math.ceil(this._yTop - y + yOfs + height - 1));
        return bounds;
    }

    /**
     * Determine if the drawable is touching a client based x/y.  Helper method for sensing
     * touching mouse-pointer.  Ignores visibility.
     *
     * @param {int} drawableID The ID of the drawable to check.
     * @param {int} centerX The client x coordinate of the picking location.
     * @param {int} centerY The client y coordinate of the picking location.
     * @param {int} [touchWidth] The client width of the touch event (optional).
     * @param {int} [touchHeight] The client height of the touch event (optional).
     * @returns {boolean} If the drawable has any pixels that would draw in the touch area
     */
    drawableTouching (drawableID, centerX, centerY, touchWidth, touchHeight) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable) {
            return false;
        }
        const bounds = this.clientSpaceToScratchBounds(centerX, centerY, touchWidth, touchHeight);
        // 画布不在文档里（舞台浮窗关了）时 clientWidth 是 0，换算出来是无穷大 / NaN，
        // 下面的 for 从 -Infinity 数起，永远数不完，整个页面卡死
        if (!Number.isFinite(bounds.left + bounds.right + bounds.bottom + bounds.top)) {
            return false;
        }
        const worldPos = twgl.v3.create();

        drawable.updateCPURenderAttributes();

        // 「碰到鼠标指针」「点到了没有」问的是看得见的像素；地图层平常答的是实心不实心，这里换一种答法
        this.tilemap.picking = true;
        try {
            for (worldPos[1] = bounds.bottom; worldPos[1] <= bounds.top; worldPos[1]++) {
                for (worldPos[0] = bounds.left; worldPos[0] <= bounds.right; worldPos[0]++) {
                    if (drawable.isTouching(worldPos)) {
                        return true;
                    }
                }
            }
        } finally {
            this.tilemap.picking = false;
        }
        return false;
    }

    /**
     * Detect which sprite, if any, is at the given location.
     * This function will pick all drawables that are visible, unless specific
     * candidate drawable IDs are provided.  Used for determining what is clicked
     * or dragged.  Will not select hidden / ghosted sprites.
     *
     * @param {int} centerX The client x coordinate of the picking location.
     * @param {int} centerY The client y coordinate of the picking location.
     * @param {int} [touchWidth] The client width of the touch event (optional).
     * @param {int} [touchHeight] The client height of the touch event (optional).
     * @param {Array<int>} [candidateIDs] The Drawable IDs to pick from, otherwise all visible drawables.
     * @returns {int} The ID of the topmost Drawable under the picking location, or
     * RenderConstants.ID_NONE if there is no Drawable at that location.
     */
    pick (centerX, centerY, touchWidth, touchHeight, candidateIDs) {
        const bounds = this.clientSpaceToScratchBounds(centerX, centerY, touchWidth, touchHeight);
        if (!Number.isFinite(bounds.left + bounds.right + bounds.bottom + bounds.top)) {
            return false;
        }

        const pickable = id => {
            const drawable = this._allDrawables[id];
            // default pick list ignores visible and ghosted sprites.
            if (drawable.getVisible() && drawable.getUniforms().u_ghost !== 0) {
                const drawableBounds = drawable.getFastBounds();
                const inRange = bounds.intersects(drawableBounds);
                if (!inRange) return false;
                if (drawable.skin instanceof PenSkin) return false;

                drawable.updateCPURenderAttributes();
                return true;
            }
            return false;
        };
        // 没给候选表时先问空间网格要「点附近的」：它是 _drawList 的子序列，少掉的只有一定够不着的，
        // 所以下面的筛选结果逐项不变。筛选途中有 drawable 记了脏（换 mip 之类把别的角色的包围盒改了），
        // 网格那份就不作数了，整张表重来一遍。
        let list = null;
        if (!candidateIDs) {
            const near = this._spatialDrawListNear(bounds.left, bounds.right, bounds.bottom, bounds.top, true);
            const grid = this._spatialGrid;
            if (near !== null && grid !== null) {
                const version = grid.version;
                list = near.filter(pickable);
                if (this._spatialGrid !== grid || grid.version !== version) list = null;
            }
        }
        candidateIDs = list === null ? (candidateIDs || this._drawList).filter(pickable) : list;
        if (candidateIDs.length === 0) {
            return false;
        }

        // 每个候选在 3×3 里赢了几个像素。原来是按 id 下标的稀疏数组 + for...in（还会把 -1 当成字符串键），
        // 这里按候选下标计数：票数最多的赢，同票取 id 最小的——for...in 按整数键升序走、只在严格更多时换人，
        // 原来就是这个结果。
        const n = candidateIDs.length;
        const hits = this._pickHits && n <= this._pickHits.length ? this._pickHits : (this._pickHits = new Int32Array(n * 2));
        hits.fill(0, 0, n);
        const worldPos = twgl.v3.create(0, 0, 0);
        // 点选按看得见的像素算，地图层也一样（见 drawableTouching）；出这个函数前要拨回去
        this.tilemap.picking = true;
        try {
            // Iterate over the scratch pixels and check if any candidate can be
            // touched at that point.
            for (worldPos[1] = bounds.bottom; worldPos[1] <= bounds.top; worldPos[1]++) {
                for (worldPos[0] = bounds.left; worldPos[0] <= bounds.right; worldPos[0]++) {

                    // Check candidates in the reverse order they would have been
                    // drawn. This will determine what candiate's silhouette pixel
                    // would have been drawn at the point.
                    for (let d = n - 1; d >= 0; d--) {
                        const id = candidateIDs[d];
                        const drawable = this._allDrawables[id];
                        if (drawable.isTouching(worldPos)) {
                            hits[d]++;
                            break;
                        }
                    }
                }
            }
        } finally {
            this.tilemap.picking = false;
        }

        // Bias toward selecting anything over nothing
        // 票数按 id 合计（调用方给的候选表里同一个 id 出现两次时，原来的稀疏数组也是按 id 累加的）。
        // 有票的最多 9 个（3×3），两两比一下不值钱。
        let hit = RenderConstants.ID_NONE;
        let best = 0;
        for (let d = 0; d < n; d++) {
            if (hits[d] === 0) continue;
            const id = candidateIDs[d];
            let count = 0;
            for (let k = 0; k < n; k++) {
                if (hits[k] !== 0 && candidateIDs[k] === id) count += hits[k];
            }
            if (count > best || (count === best && id < hit)) {
                hit = id;
                best = count;
            }
        }
        return hit;
    }

    /**
     * @typedef DrawableExtraction
     * @property {ImageData} data Raw pixel data for the drawable
     * @property {number} x The x coordinate of the drawable's bounding box's top-left corner, in 'CSS pixels'
     * @property {number} y The y coordinate of the drawable's bounding box's top-left corner, in 'CSS pixels'
     * @property {number} width The drawable's bounding box width, in 'CSS pixels'
     * @property {number} height The drawable's bounding box height, in 'CSS pixels'
     */

    /**
     * Return a drawable's pixel data and bounds in screen space.
     * @param {int} drawableID The ID of the drawable to get pixel data for
     * @return {DrawableExtraction} Data about the picked drawable
     */
    extractDrawableScreenSpace (drawableID) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable) throw new Error(`Could not extract drawable with ID ${drawableID}; it does not exist`);

        this._doExitDrawRegion();

        const nativeCenterX = this._nativeSize[0] * 0.5;
        const nativeCenterY = this._nativeSize[1] * 0.5;

        const scratchBounds = drawable.getFastBounds();

        const canvas = this.canvas;
        // Ratio of the screen-space scale of the stage's canvas to the "native size" of the stage
        const scaleFactor = canvas.width / this._nativeSize[0];

        // Bounds of the extracted drawable, in "canvas pixel space"
        // (origin is 0, 0, destination is the canvas width, height).
        const canvasSpaceBounds = new Rectangle();
        canvasSpaceBounds.initFromBounds(
            (scratchBounds.left + nativeCenterX) * scaleFactor,
            (scratchBounds.right + nativeCenterX) * scaleFactor,
            // in "canvas space", +y is down, but Rectangle methods assume bottom < top, so swap them
            (nativeCenterY - scratchBounds.top) * scaleFactor,
            (nativeCenterY - scratchBounds.bottom) * scaleFactor
        );
        canvasSpaceBounds.snapToInt();

        // undo the transformation to transform the bounds, snapped to "canvas-pixel space", back to "Scratch space"
        // We have to transform -> snap -> invert transform so that the "Scratch-space" bounds are snapped in
        // "canvas-pixel space".
        scratchBounds.initFromBounds(
            (canvasSpaceBounds.left / scaleFactor) - nativeCenterX,
            (canvasSpaceBounds.right / scaleFactor) - nativeCenterX,
            nativeCenterY - (canvasSpaceBounds.top / scaleFactor),
            nativeCenterY - (canvasSpaceBounds.bottom / scaleFactor)
        );

        const gl = this._gl;

        // Set a reasonable max limit width and height for the bufferInfo bounds
        const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        const clampedWidth = Math.min(MAX_EXTRACTED_DRAWABLE_DIMENSION, canvasSpaceBounds.width, maxTextureSize);
        const clampedHeight = Math.min(MAX_EXTRACTED_DRAWABLE_DIMENSION, canvasSpaceBounds.height, maxTextureSize);

        // Make a new bufferInfo since this._queryBufferInfo is limited to 480x360
        const bufferInfo = twgl.createFramebufferInfo(gl, [{format: gl.RGBA}], clampedWidth, clampedHeight);

        try {
            twgl.bindFramebufferInfo(gl, bufferInfo);

            // Limit size of viewport to the bounds around the target Drawable,
            // and create the projection matrix for the draw.
            gl.viewport(0, 0, clampedWidth, clampedHeight);
            const projection = twgl.m4.ortho(
                scratchBounds.left,
                scratchBounds.right,
                scratchBounds.top,
                scratchBounds.bottom,
                -1, 1
            );

            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            this._drawThese([drawableID], ShaderManager.DRAW_MODE.straightAlpha, projection,
                {
                    // Don't apply the ghost effect. TODO: is this an intentional design decision?
                    effectMask: ~ShaderManager.EFFECT_INFO.ghost.mask,
                    // We're doing this in screen-space, so the framebuffer dimensions should be those of the canvas in
                    // screen-space. This is used to ensure SVG skins are rendered at the proper resolution.
                    framebufferWidth: canvas.width,
                    framebufferHeight: canvas.height
                });

            const data = new Uint8Array(Math.floor(clampedWidth * clampedHeight * 4));
            gl.readPixels(0, 0, clampedWidth, clampedHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
            // readPixels can only read into a Uint8Array, but ImageData has to take a Uint8ClampedArray.
            // We can share the same underlying buffer between them to avoid having to copy any data.
            const imageData = new ImageData(new Uint8ClampedArray(data.buffer), clampedWidth, clampedHeight);

            // On high-DPI devices, the canvas' width (in canvas pixels) will be larger than its width in CSS pixels.
            // We want to return the CSS-space bounds,
            // so take into account the ratio between the canvas' pixel dimensions and its layout dimensions.
            // This is usually the same as 1 / window.devicePixelRatio, but if e.g. you zoom your browser window without
            // the canvas resizing, then it'll differ.
            const ratio = canvas.getBoundingClientRect().width / canvas.width;

            return {
                imageData,
                x: canvasSpaceBounds.left * ratio,
                y: canvasSpaceBounds.bottom * ratio,
                width: canvasSpaceBounds.width * ratio,
                height: canvasSpaceBounds.height * ratio
            };
        } finally {
            gl.deleteFramebuffer(bufferInfo.framebuffer);
        }
    }

    /**
     * @typedef ColorExtraction
     * @property {Uint8Array} data Raw pixel data for the drawable
     * @property {int} width Drawable bounding box width
     * @property {int} height Drawable bounding box height
     * @property {object} color Color object with RGBA properties at picked location
     */

    /**
     * Return drawable pixel data and color at a given position
     * @param {int} x The client x coordinate of the picking location.
     * @param {int} y The client y coordinate of the picking location.
     * @param {int} radius The client radius to extract pixels with.
     * @return {?ColorExtraction} Data about the picked color
     */
    extractColor (x, y, radius) {
        this._doExitDrawRegion();

        const [clientWidth, clientHeight] = this._canvasClientSize(this._gl.canvas);
        const scratchX = Math.round(this._nativeSize[0] * ((x / clientWidth) - 0.5));
        const scratchY = Math.round(-this._nativeSize[1] * ((y / clientHeight) - 0.5));

        const gl = this._gl;
        twgl.bindFramebufferInfo(gl, this._queryBufferInfo);

        const bounds = new Rectangle();
        bounds.initFromBounds(scratchX - radius, scratchX + radius, scratchY - radius, scratchY + radius);

        const pickX = scratchX - bounds.left;
        const pickY = bounds.top - scratchY;

        gl.viewport(0, 0, bounds.width, bounds.height);
        const projection = twgl.m4.ortho(bounds.left, bounds.right, bounds.top, bounds.bottom, -1, 1);

        gl.clearColor(...this._backgroundColor4f);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this._drawThese(this._drawList, ShaderManager.DRAW_MODE.default, projection);

        const data = new Uint8Array(Math.floor(bounds.width * bounds.height * 4));
        gl.readPixels(0, 0, bounds.width, bounds.height, gl.RGBA, gl.UNSIGNED_BYTE, data);

        const pixelBase = Math.floor(4 * ((pickY * bounds.width) + pickX));
        const color = {
            r: data[pixelBase],
            g: data[pixelBase + 1],
            b: data[pixelBase + 2],
            a: data[pixelBase + 3]
        };

        if (this._debugCanvas) {
            this._debugCanvas.width = bounds.width;
            this._debugCanvas.height = bounds.height;
            const ctx = this._debugCanvas.getContext('2d');
            const imageData = ctx.createImageData(bounds.width, bounds.height);
            imageData.data.set(data);
            ctx.putImageData(imageData, 0, 0);
            ctx.strokeStyle = 'black';
            ctx.fillStyle = `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`;
            ctx.rect(pickX - 4, pickY - 4, 8, 8);
            ctx.fill();
            ctx.stroke();
        }

        return {
            data: data,
            width: bounds.width,
            height: bounds.height,
            color: color
        };
    }

    // ------------------------------------------------------------------
    // 空间网格（见 SpatialGrid）
    // ------------------------------------------------------------------

    /**
     * 取网格并让它对上现在的样子（每帧第一次对账、落格脏表）。第一次调用时建。
     * `RenderWebGL.SPATIAL_ENABLED` 关掉时返回 null，所有问句走原来的线性路径。
     * @returns {?SpatialGrid} 网格。
     * @private
     */
    _spatialSync () {
        if (!RenderWebGL.SPATIAL_ENABLED || !this._drawList) {
            if (this._spatialGrid) this._dropSpatialGrid();
            return null;
        }
        let grid = this._spatialGrid;
        if (!grid) {
            grid = this._spatialGrid = new SpatialGrid(this);
            grid.rebuild();
        }
        grid.sync();
        // 落格途中脏表爆了、整个扔掉了（见 SpatialGrid.markDirty）：这一次走线性路径
        return this._spatialGrid === grid ? grid : null;
    }

    /**
     * 扔掉网格（脏表攒太长、或者开关被关掉）。下次有人问再建。
     * @private
     */
    _dropSpatialGrid () {
        const grid = this._spatialGrid;
        if (!grid) return;
        this._spatialGrid = null;
        grid.dispose();
    }

    /**
     * 一个 drawable 有了 / 没了 / 进出离屏组：告诉网格。网格没建时什么都不做。
     * @param {?Drawable} drawable drawable。
     * @private
     */
    _spatialNote (drawable) {
        const grid = this._spatialGrid;
        if (grid && drawable && !drawable._sgQueued) grid.markDirty(drawable);
    }

    /**
     * 网格能不能断定这个 drawable 不在最近一次 `mark` 的范围里。只在网格记的还作数时答 true：
     * 它在格子里、没被这次打上戳、从落格到现在代次没变、投影凸包还是同一个数组、方法都是原装的。
     * @param {Drawable} drawable drawable。
     * @param {number} stamp `mark` 的戳。
     * @returns {boolean} 一定不挨着。
     * @private
     */
    _spatialFar (drawable, stamp) {
        const e = drawable._sgEntry;
        return e !== null && e.mode === SpatialGrid.MODE_GRID && e.stamp !== stamp &&
            e.gen === drawable._cgen && e.hull === drawable._transformedHullPoints && SpatialGrid.isStock(drawable);
    }

    /**
     * 主绘制表里、放宽包围盒和 [l, r] × [b, t] 相交的 drawable，**按 `_drawList` 的次序**，加上「总是检查」
     * 的那几个。结果是 `_drawList` 里满足「可能挨着」的那些的子序列（真子集只会少掉一定不挨着的）。
     *
     * 给 `pick`、以及「碰到颜色」的候选用（render-query 那边：把 `this._visibleDrawList` 换成
     * `this._spatialDrawListNear(...)` 再交给 `_candidatesTouching`，结果逐项不变）。
     * @param {number} l 左。
     * @param {number} r 右。
     * @param {number} b 下。
     * @param {number} t 上。
     * @param {boolean} visibleOnly 只要可见的（`_visibleDrawList` 的子序列）。
     * @returns {?Array<int>} 新数组；网格没开、对不上账、或者附近的太多（不划算）时是 null，调用方走原来的路。
     */
    _spatialDrawListNear (l, r, b, t, visibleOnly) {
        const list = this._drawList;
        if (list.length < RenderWebGL.SPATIAL_MIN_CANDIDATES) return null;
        const grid = this._spatialSync();
        if (grid === null) return null;
        // 账对不上（有 drawable 绕过了 createDrawable / destroyDrawable 进出主绘制表）：不赌，并且重建
        if (grid.onCount !== list.length) {
            this._dropSpatialGrid();
            return null;
        }
        const near = this._sgNear || (this._sgNear = []);
        near.length = 0;
        // 附近的超过一半就不如直接线性扫
        if (grid.mark(l, r, b, t, near, list.length >> 1) === -1) {
            near.length = 0;
            return null;
        }
        const always = grid.always;
        const idx = this._sgIdx || (this._sgIdx = []);
        idx.length = 0;
        const all = this._allDrawables;
        const push = e => {
            const d = e.d;
            if (all[e.id] !== d || d._offstageKey !== null) return true;
            if (visibleOnly && !d._visible) return true;
            const at = this.getDrawableOrder(e.id);
            if (at < 0 || list[at] !== e.id) return false;
            idx.push(at);
            return true;
        };
        let ok = true;
        for (let i = 0; ok && i < near.length; i++) ok = push(near[i]);
        for (let i = 0; ok && i < always.length; i++) ok = push(always[i]);
        near.length = 0;
        if (!ok) {
            idx.length = 0;
            return null;
        }
        idx.sort((x, y) => x - y);
        const out = new Array(idx.length);
        let n = 0;
        for (let i = 0; i < idx.length; i++) {
            // 同一个下标不会出现两次（一个 drawable 一个条目），保险起见还是去一下重
            if (i > 0 && idx[i] === idx[i - 1]) continue;
            out[n++] = list[idx[i]];
        }
        out.length = n;
        idx.length = 0;
        return out;
    }

    /**
     * 「碰到颜色」的候选：和 `_visibleDrawList` 交给 `_candidatesTouching` 之后的结果逐项一样，只是不用把
     * 整张表过一遍。给 render-query 的 `_isTouchingColorScan` 用。
     * @param {int} drawableID 提问方。
     * @returns {Array<int>} 可见 drawable 的 id，按绘制次序。
     */
    _touchingColorCandidateIDs (drawableID) {
        const self = this._allDrawables[drawableID];
        if (self && self.skin && self.skin.getTexture([100, 100])) {
            const bounds = this._touchingBounds(drawableID);
            if (bounds !== null) {
                const near = this._spatialDrawListNear(bounds.left, bounds.right, bounds.bottom, bounds.top, true);
                if (near !== null) return near;
            }
        }
        return this._visibleDrawList;
    }

    /**
     * Get the candidate bounding box for a touching query.
     * @param {int} drawableID ID for drawable of query.
     * @return {?Rectangle} Rectangle bounds for touching query, or null.
     */
    _touchingBounds (drawableID) {
        const drawable = this._allDrawables[drawableID];

        /** @todo remove this once URL-based skin setting is removed. */
        if (!drawable.skin || !drawable.skin.getTexture([100, 100])) return null;

        const bounds = drawable.getFastBounds();

        // Limit queries to the stage size.
        if (!this.offscreenTouching) {
            bounds.clamp(this._xLeft, this._xRight, this._yBottom, this._yTop);
        }

        // Use integer coordinates for queries - weird things happen
        // when you provide float width/heights to gl.viewport and projection.
        bounds.snapToInt();

        if (bounds.width === 0 || bounds.height === 0) {
            // No space to query.
            return null;
        }
        return bounds;
    }

    _unsnappedTouchingBounds (drawableID) {
        // _touchingBounds with the snapToint call removed.
        const drawable = this._allDrawables[drawableID];
        if (!drawable.skin || !drawable.skin.getTexture([100, 100])) return null;
        const bounds = drawable.getFastBounds();
        if (!this.offscreenTouching) {
            bounds.clamp(this._xLeft, this._xRight, this._yBottom, this._yTop);
        }
        if (bounds.width === 0 || bounds.height === 0) {
            return null;
        }
        return bounds;
    }

    /**
     * Filter a list of candidates for a touching query into only those that
     * could possibly intersect the given bounds.
     *
     * **不要再往这里加对象池了。** 试过：给每个过了 AABB 的候选复用 {id, drawable,
     * intersection} 和 `Rectangle.intersect` 出来的矩形（800 个克隆体一帧是十万级的
     * 分配）。源码级 A/B 的结论是一分钱没省——这个函数本身 800 个候选 25.8 → 26.4 µs，
     * `touching sprite?` 的整项作品基准和帧时间 p99 分毫未动；而为了让池化和不池化共用
     * 一份代码加的那层间接，反过来把**不池化**那条路（`CollisionReference` 和扩展走的
     * 就是它）拖慢了 30%。新生代里这几个对象就是指针碰撞，便宜到测不出来。
     * @param {int} drawableID - ID for drawable of query.
     * @param {Array<int>} candidateIDs - Candidates for touching query.
     * @return {?Array< {id, drawable, intersection} >} Filtered candidates with useful data.
     */
    _candidatesTouching (drawableID, candidateIDs) {
        const bounds = this._touchingBounds(drawableID);
        const result = [];
        if (bounds === null) {
            return result;
        }
        // 候选多时先问空间网格「哪些在这块地方附近」，打上戳；下面循环里没戳的直接否决。
        // 这一步在 _touchingBounds 之后：量自己的包围盒可能让皮肤换 mip、把别的 drawable 记脏。
        // 默认不走（SPATIAL_TOUCHING）：实测层 4 的缓存否决已经够便宜，再加查格子反而慢 15–20%。
        let stamp = 0;
        if (RenderWebGL.SPATIAL_TOUCHING && candidateIDs.length >= RenderWebGL.SPATIAL_MIN_CANDIDATES) {
            const grid = this._spatialSync();
            if (grid !== null) stamp = grid.mark(bounds.left, bounds.right, bounds.bottom, bounds.top, null);
        }
        // iterate through the drawables list BACKWARDS - we want the top most item to be the first we check
        for (let index = candidateIDs.length - 1; index >= 0; index--) {
            const id = candidateIDs[index];
            if (id === drawableID) continue;
            const drawable = this._allDrawables[id];
            // A destroyed or never-created drawable leaves a hole here; reading .skin would throw.
            if (!drawable) continue;
            // Text bubbles aren't considered in "touching" queries
            if (drawable.skin instanceof TextBubbleSkin) continue;
            if (!drawable.skin || !drawable._visible) continue;

            // 便宜的否决（层 4）：上一次给这个候选算过取整包围盒，而它从那以后没动过
            // （代次相同、投影后的凸包还是同一个数组对象——lighting 扩展会把
            // `_transformedHullPoints` 整个换掉再换回来），那这次算出来一模一样。
            // 不相交就直接走人，省掉 `updateCPURenderAttributes`（SVG 皮肤要走一趟
            // getTexture 挑 mip）和整套凸包投影 + AABB。
            //
            // **只用来否决**：相交了照样走下面的全路径，顺序、副作用、结果一个不差。
            // 所以缓存哪怕失效得不及时，最坏也只是多算一遍，不会多答一个 true。
            const cached = drawable._collisionBoundsGen === drawable._collisionGen &&
                drawable._collisionBoundsHull === drawable._transformedHullPoints;
            if (cached) {
                if (!bounds.intersects(drawable._collisionBounds)) continue;
            } else if (stamp !== 0 && this._spatialFar(drawable, stamp)) {
                // 空间网格的否决（见 SpatialGrid）：它记着的放宽包围盒 ⊇ 下面会量出来的取整包围盒，
                // 网格说不挨着就一定不挨着。`_spatialFar` 里每一条都是「网格记的还作数」。和上面那条一样只用来否决。
                // 只在上面那份缓存不作数时用：缓存作数时原来的路径按缓存的包围盒判（哪怕扩展换了方法、
                // 缓存其实已经旧了），这里要和它一模一样。
                continue;
            }

            // Update the CPU position data
            // 过了的候选照样要走这一句：它给 `drawable.isTouching` 重新绑定取样方法，
            // 扫描要用。跳过的只是重算包围盒。
            drawable.updateCPURenderAttributes();
            let cache = drawable._collisionBounds;
            if (cache === null) cache = drawable._collisionBounds = new Rectangle();
            // updateCPURenderAttributes 自己可能把皮肤改脏（SVG 换 mip → WasAltered →
            // setTransformDirty），所以缓存是不是还作数要在它**之后**再确认一次。
            const candidateBounds = cache;
            if (!cached || drawable._collisionBoundsGen !== drawable._collisionGen ||
                drawable._collisionBoundsHull !== drawable._transformedHullPoints) {
                drawable.getFastBounds(cache);

                // Push bounds out to integers. If a drawable extends out into half a pixel, that half-pixel still
                // needs to be tested. Plus, in some areas we construct another rectangle from the union of these,
                // and iterate over its pixels (width * height). Turns out that doesn't work so well when the
                // width/height aren't integers.
                candidateBounds.snapToInt();
                drawable._collisionBoundsGen = drawable._collisionGen;
                drawable._collisionBoundsHull = drawable._transformedHullPoints;
            }

            if (bounds.intersects(candidateBounds)) {
                result.push({
                    id,
                    drawable,
                    intersection: Rectangle.intersect(bounds, candidateBounds)
                });
            }
        }
        return result;
    }

    /**
     * Helper to get the union bounds from a set of candidates returned from the above method
     * @private
     * @param {Array<object>} candidates info from _candidatesTouching
     * @param {Rectangle} [dst] where to put the union; defaults to a module-level instance.
     *                          只有一个候选时**原样返回它的 intersection**（上游就是这样），
     *                          所以返回的矩形不一定是 dst，别拿 dst 当结果读。
     * @return {?Rectangle} the outer bounding box union
     */
    _candidatesBounds (candidates, dst = __candidatesBounds) {
        const n = candidates.length;
        if (n === 0) return null;
        let memo = candidates[0].intersection;
        for (let i = 1; i < n; i++) {
            // store the union of the two rectangles in our static rectangle instance
            memo = Rectangle.union(memo, candidates[i].intersection, dst);
        }
        return memo;
    }

    /**
     * Update a drawable's skin.
     * @param {number} drawableID The drawable's id.
     * @param {number} skinId The skin to update to.
     */
    updateDrawableSkinId (drawableID, skinId) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        const skin = this._allSkins[skinId];
        this._skinHolds.delete(drawable);
        /*
         * 矢量造型第一次被穿上时还没栅格化（为了打开作品快，SVG 等到有人要画才交给浏览器，见
         * SVGSkin.setSVG），图片要过一两帧才到。这期间换过去就是一张透明的空图：多造型的角色第一次
         * 轮到每张造型时都会闪一下。所以图片到之前先照旧画原来那张，到了（或者等太久）再换。
         * 原来那张自己也还没转好（作品刚打开就开始播动画）时也照样留着：两张谁先到就先显示谁，
         * 比直接换成新的那张强 —— 直接换的话，动画每帧换一张没转好的，原来那张转好了也用不上，
         * 角色要一直空到动画正好停在一张转好了的造型上。
         */
        const shown = drawable.skin;
        if (skin && shown && skin !== shown && skin.picturePending && skin.picturePending()) {
            skin.prepare();
            skin.hurryPicture();
            this._skinHolds.set(drawable, {skin, until: performance.now() + SKIN_HOLD_MS});
            return;
        }
        drawable.skin = skin;
    }

    /**
     * 这张皮肤马上就要被换上（VM 换造型时报下一两张），图还没转好就提前排队。只对还没转图的矢量造型有用，
     * 别的皮肤什么都不做。见 SVGSkin#prefetch。
     * @param {number} skinId 皮肤 id。
     * @param {number} [rank] 1 = 下一张，2 = 再下一张…；越小越先。
     */
    prefetchSkin (skinId, rank = 1) {
        const skin = this._allSkins[skinId];
        if (!skin || typeof skin.prefetch !== 'function' || !skin.picturePending()) return;
        skin.rankPreload(rank);
        skin.prefetch();
    }

    /**
     * 等着的矢量造型画好了的、等太久的，换上去。draw() 每次进来问一遍。
     * @param {boolean} [all] 不管画没画好，全部换上（要立刻按新造型算的地方用）。
     * @private
     */
    _releaseSkinHolds (all) {
        const now = performance.now();
        for (const [drawable, hold] of this._skinHolds) {
            const gone = hold.skin.id === RenderConstants.ID_NONE;
            if (all || gone || now >= hold.until || !hold.skin.picturePending()) {
                this._skinHolds.delete(drawable);
                if (!gone) drawable.skin = hold.skin;
                this.dirty = true;
            }
        }
    }

    /**
     * Update a drawable's position.
     * @param {number} drawableID The drawable's id.
     * @param {Array.<number>} position The new position.
     */
    updateDrawablePosition (drawableID, position) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        drawable.updatePosition(position);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updatePosition(position);
        }
    }

    /**
     * Update a drawable's direction.
     * @param {number} drawableID The drawable's id.
     * @param {number} direction A new direction.
     */
    updateDrawableDirection (drawableID, direction) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        drawable.updateDirection(direction);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updateDirection(direction);
        }
    }

    /**
     * Update a drawable's scale.
     * @param {number} drawableID The drawable's id.
     * @param {Array.<number>} scale A new scale.
     */
    updateDrawableScale (drawableID, scale) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        drawable.updateScale(scale);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updateScale(scale);
        }
    }

    /**
     * Update a drawable's direction and scale together.
     * @param {number} drawableID The drawable's id.
     * @param {number} direction A new direction.
     * @param {Array.<number>} scale A new scale.
     */
    updateDrawableDirectionScale (drawableID, direction, scale) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        drawable.updateDirection(direction);
        drawable.updateScale(scale);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) {
                follower.updateDirection(direction);
                follower.updateScale(scale);
            }
        }
    }

    /**
     * Update a drawable's rotation center offset.
     * @param {number} drawableID The drawable's id.
     * @param {Array.<number>} offset [x, y] in stage units at 100% size, y up.
     */
    updateDrawableRotationCenterOffset (drawableID, offset) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable) return;
        drawable.updateRotationCenterOffset(offset);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updateRotationCenterOffset(offset);
        }
    }

    /**
     * Update a drawable's visibility.
     * @param {number} drawableID The drawable's id.
     * @param {boolean} visible Will the drawable be visible?
     */
    updateDrawableVisible (drawableID, visible) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        drawable.updateVisible(visible);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updateVisible(visible);
        }
    }

    /**
     * Update a drawable's visual effect.
     * @param {number} drawableID The drawable's id.
     * @param {string} effectName The effect to change.
     * @param {number} value A new effect value.
     */
    updateDrawableEffect (drawableID, effectName, value) {
        const drawable = this._allDrawables[drawableID];
        // TODO: https://github.com/LLK/scratch-vm/issues/2288
        if (!drawable) return;
        drawable.updateEffect(effectName, value);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updateEffect(effectName, value);
        }
    }

    /**
     * Update the position, direction, scale, or effect properties of this Drawable.
     * @deprecated Use specific updateDrawable* methods instead.
     * @param {int} drawableID The ID of the Drawable to update.
     * @param {object.<string,*>} properties The new property values to set.
     */
    updateDrawableProperties (drawableID, properties) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable) {
            /**
             * @todo(https://github.com/LLK/scratch-vm/issues/2288) fix whatever's wrong in the VM which causes this, then add a warning or throw here.
             * Right now this happens so much on some projects that a warning or exception here can hang the browser.
             */
            return;
        }
        if ('skinId' in properties) {
            this.updateDrawableSkinId(drawableID, properties.skinId);
        }
        drawable.updateProperties(properties);
        if (drawable._followers !== null) {
            for (const follower of drawable._followers) follower.updateProperties(properties);
        }
    }

    /**
     * Update the position object's x & y members to keep the drawable fenced in view.
     * The answer is written back into `position`, which is also returned, so callers that ask on
     * every frame need not allocate.
     * @param {int} drawableID - The ID of the Drawable to update.
     * @param {Array.<number, number>} position to be fenced - An array of type [x, y]
     * @return {Array.<number, number>} The same array, holding the fenced position.
     */
    getFencedPositionOfDrawable (drawableID, position) {
        const drawable = this._allDrawables[drawableID];
        if (!drawable || !drawable._skin) {
            // @todo(https://github.com/LLK/scratch-vm/issues/2288) fix whatever's wrong in the VM which causes this, then add a warning or throw here.
            // Right now this happens so much on some projects that a warning or exception here can hang the browser.
            return position;
        }

        // 离舞台边缘比「方框最远伸出去多远」再加上围栏宽度还远：下面怎么算都不会挪它，矩阵也不用算。
        // 皮肤自己另有围栏范围的（getFenceBounds 被改写过）不走这条。
        // 真要算的那一段拆到 _fencePosition 里：这个函数每个角色每走一步都要调，短到能被内联进
        // 积木的代码里才快（V8 内联有字节码预算，长函数会把整条 setXY 调用链挤出去）。
        if (drawable._skin.getFenceBounds === Skin.prototype.getFenceBounds) {
            const radius = drawable.getQuadRadius();
            if (radius >= 0) {
                const x = position[0];
                const y = position[1];
                const r = radius + 1;
                const sx = this._xRight - FENCE_WIDTH;
                const sy = this._yTop - FENCE_WIDTH;
                if (x - r > -sx && x + r < sx && y - r > -sy && y + r < sy) return position;
            }
        }
        return this._fencePosition(drawable, position);
    }

    /**
     * getFencedPositionOfDrawable 真要量造型方框的那一半。
     * @param {Drawable} drawable 要挪的 drawable。
     * @param {Array<number>} position 想去的位置，答案写回这里。
     * @returns {Array<number>} position。
     * @private
     */
    _fencePosition (drawable, position) {
        let x = position[0];
        let y = position[1];
        const dx = x - drawable._position[0];
        const dy = y - drawable._position[1];
        const aabb = drawable._skin.getFenceBounds(drawable, __fenceBounds);
        const inset = Math.floor(Math.min(aabb.width, aabb.height) / 2);

        const sx = this._xRight - Math.min(FENCE_WIDTH, inset);
        if (aabb.right + dx < -sx) {
            x = Math.ceil(drawable._position[0] - (sx + aabb.right));
        } else if (aabb.left + dx > sx) {
            x = Math.floor(drawable._position[0] + (sx - aabb.left));
        }
        const sy = this._yTop - Math.min(FENCE_WIDTH, inset);
        if (aabb.top + dy < -sy) {
            y = Math.ceil(drawable._position[1] - (sy + aabb.top));
        } else if (aabb.bottom + dy > sy) {
            y = Math.floor(drawable._position[1] + (sy - aabb.bottom));
        }
        // Answered in the caller's array rather than a new one: every moving sprite asks this on
        // every frame, and the throwaway arrays were the largest remaining source of garbage.
        position[0] = x;
        position[1] = y;
        return position;
    }

    /**
     * Clear a pen layer.
     * @param {int} penSkinID - the unique ID of a Pen Skin.
     */
    penClear (penSkinID) {
        this.dirty = true;
        const skin = /** @type {PenSkin} */ this._allSkins[penSkinID];
        skin.clear();
    }

    /**
     * Draw a point on a pen layer.
     * @param {int} penSkinID - the unique ID of a Pen Skin.
     * @param {PenAttributes} penAttributes - how the point should be drawn.
     * @param {number} x - the X coordinate of the point to draw.
     * @param {number} y - the Y coordinate of the point to draw.
     */
    penPoint (penSkinID, penAttributes, x, y) {
        this.dirty = true;
        const skin = /** @type {PenSkin} */ this._allSkins[penSkinID];
        skin.drawPoint(penAttributes, x, y);
    }

    /**
     * Draw a line on a pen layer.
     * @param {int} penSkinID - the unique ID of a Pen Skin.
     * @param {PenAttributes} penAttributes - how the line should be drawn.
     * @param {number} x0 - the X coordinate of the beginning of the line.
     * @param {number} y0 - the Y coordinate of the beginning of the line.
     * @param {number} x1 - the X coordinate of the end of the line.
     * @param {number} y1 - the Y coordinate of the end of the line.
     */
    penLine (penSkinID, penAttributes, x0, y0, x1, y1) {
        this.dirty = true;
        const skin = /** @type {PenSkin} */ this._allSkins[penSkinID];
        skin.drawLine(penAttributes, x0, y0, x1, y1);
    }

    /**
     * Stamp a Drawable onto a pen layer.
     * @param {int} penSkinID - the unique ID of a Pen Skin.
     * @param {int} stampID - the unique ID of the Drawable to use as the stamp.
     */
    penStamp (penSkinID, stampID) {
        this.dirty = true;
        const stampDrawable = this._allDrawables[stampID];
        if (!stampDrawable) {
            return;
        }
        // 图章留在画布上就不走了：盖的必须是作品此刻穿的造型，不能是还没换下来的那张
        if (this._skinHolds.has(stampDrawable)) {
            const hold = this._skinHolds.get(stampDrawable);
            this._skinHolds.delete(stampDrawable);
            stampDrawable.skin = hold.skin;
        }

        // tw: snapping occurs later
        const bounds = this._unsnappedTouchingBounds(stampID);
        if (!bounds) {
            return;
        }

        this._doExitDrawRegion();

        const skin = /** @type {PenSkin} */ this._allSkins[penSkinID];
        // 画笔层先挪到镜头下面（#363），图章才盖在看得见的地方
        this.syncPenViews();

        const gl = this._gl;
        twgl.bindFramebufferInfo(gl, skin._framebuffer);

        // Limit size of viewport to the bounds around the stamp Drawable and create the projection matrix for the draw.
        // tw: scale for high quality render
        if (!this.useHighQualityRender) {
            bounds.snapToInt();
        }
        const canvasW = skin._canvasNativeSize ? skin._canvasNativeSize[0] : this._nativeSize[0];
        const canvasH = skin._canvasNativeSize ? skin._canvasNativeSize[1] : this._nativeSize[1];
        const originX = skin._originOffset ? skin._originOffset[0] : 0;
        const originY = skin._originOffset ? skin._originOffset[1] : 0;
        let x = (canvasW * 0.5) + (bounds.left - originX);
        let y = (canvasH * 0.5) - (bounds.top - originY);
        let width = bounds.width;
        let height = bounds.height;
        if (this.useHighQualityRender) {
            x = Math.floor(x * skin.renderQuality);
            y = Math.floor(y * skin.renderQuality);
            width = Math.ceil(width * skin.renderQuality);
            height = Math.ceil(height * skin.renderQuality);
        }
        gl.viewport(x, y, width, height);
        const projection = twgl.m4.ortho(bounds.left, bounds.right, bounds.top, bounds.bottom, -1, 1);

        if (stampDrawable.skin && stampDrawable.skin.prepareForStamp) {
            stampDrawable.skin.prepareForStamp([
                stampDrawable._scale[0] * skin.renderQuality,
                stampDrawable._scale[1] * skin.renderQuality
            ]);
        }
        // Draw the stamped sprite onto the PenSkin's framebuffer.
        this._drawThese([stampID], ShaderManager.DRAW_MODE.default, projection, {
            ignoreVisibility: true,
            framebufferWidth: canvasW * skin.renderQuality,
            framebufferHeight: canvasH * skin.renderQuality
        });
        // 画笔层的剪影只需重读这一块：图章画在 viewport 里，出不去（自定义投影也一样被裁在 viewport 里）。
        // 不是画笔层（扩展拿别的皮肤当画布）、没开高清却有倍数、或者绘制过程中 viewport 被别人改过
        // （扩展钩住了 _drawThese），就照原来整张标脏。四周各多留一格，吃掉 viewport 的取整。
        const scaled = this.useHighQualityRender || skin.renderQuality === 1;
        if (scaled && typeof skin._markDirty === 'function' && this._viewportIs(gl, x, y, width, height)) {
            skin._markDirty(Math.floor(x) - 1, Math.floor(y) - 1, Math.ceil(x + width) + 1, Math.ceil(y + height) + 1);
        } else {
            skin._silhouetteDirty = true;
        }
    }

    /**
     * 现在的 viewport 是不是 gl.viewport(x, y, w, h) 设下的那个（gl.viewport 按整数截断）。
     * @param {WebGLRenderingContext} gl 上下文。
     * @param {number} x 左。
     * @param {number} y 下。
     * @param {number} w 宽。
     * @param {number} h 高。
     * @returns {boolean} 没被改过。
     * @private
     */
    _viewportIs (gl, x, y, w, h) {
        const v = gl.getParameter(gl.VIEWPORT);
        return Boolean(v) && v[0] === Math.trunc(x) && v[1] === Math.trunc(y) && v[2] === Math.trunc(w) && v[3] === Math.trunc(h);
    }

    /* ******
     * Truly internal functions: these support the functions above.
     ********/

    /**
     * Build geometry (vertex and index) buffers.
     * @private
     */
    _createGeometry () {
        const quad = {
            a_position: {
                numComponents: 2,
                data: [
                    -0.5, -0.5,
                    0.5, -0.5,
                    -0.5, 0.5,
                    -0.5, 0.5,
                    0.5, -0.5,
                    0.5, 0.5
                ]
            },
            a_texCoord: {
                numComponents: 2,
                data: [
                    1, 0,
                    0, 0,
                    1, 1,
                    1, 1,
                    0, 0,
                    0, 1
                ]
            },
            uv: {
                numComponents: 2,
                data: [
                    1, 0,
                    0, 0,
                    1, 1,
                    1, 1,
                    0, 0,
                    0, 1

                ]
            }
        };
        this._bufferInfo = twgl.createBufferInfoFromArrays(this._gl, quad);

        if (this._instancingSupported) {
            /*
             * A second copy of the quad carrying per-instance model matrices. Four vec4 attributes
             * make up the matrix because an attribute is at most a vec4; the divisor of 1 advances
             * them once per sprite rather than once per vertex.
             */
            this._instanceCapacity = 1024;
            // One staging array per matrix column; a mat4 is stored column-major, so column i of a
            // sprite's matrix is elements 4i..4i+3 of its 16-element array.
            // 每个角色九个数：矩阵会变的四个、平移两个加纹理槽和不透明度、深度（见 sprite.vert）
            const instanced = {
                a_position: quad.a_position,
                a_texCoord: quad.a_texCoord,
                uv: quad.uv
            };
            this._instanceLinear = new Float32Array(this._instanceCapacity * 4);
            this._instanceData = new Float32Array(this._instanceCapacity * 4);
            this._instanceDepth = new Float32Array(this._instanceCapacity);
            // 进了图集的造型在页上的矩形，见 TextureAtlas.js；没进的是全 0
            this._instanceUV = new Float32Array(this._instanceCapacity * 4);
            for (const [name, data, numComponents] of [['a_instanceLinear', this._instanceLinear, 4],
                ['a_instanceData', this._instanceData, 4], ['a_instanceDepth', this._instanceDepth, 1],
                ['a_instanceUV', this._instanceUV, 4]]) {
                instanced[name] = {numComponents, data, divisor: 1, drawType: this._gl.DYNAMIC_DRAW};
            }
            this._instanceBufferInfo = twgl.createBufferInfoFromArrays(this._gl, instanced);
            /** 一批最多同时绑几张纹理（着色器里写死 8 个采样器；光照那一遍只用 1 张，见 _drawInstancedRun） */
            this._instanceSlots = Math.min(8, this._gl.getParameter(this._gl.MAX_TEXTURE_IMAGE_UNITS) || 8);
            /** 扫描一串时用的：这一批的纹理、每个角色的槽号 */
            this._batchTextures = [];
            this._batchFilters = [];
            this._batchSlots = [];
            /** 这一批每个角色在图集里的位置（没进图集是 null）、要不要最近邻 */
            this._batchRects = [];
            this._batchNearest = [];
        }
    }

    /**
     * 造型图集，第一次用到时建。见 TextureAtlas.js。
     * @returns {TextureAtlas} 图集。
     * @private
     */
    _getAtlas () {
        if (!this._atlas) this._atlas = new TextureAtlas(this);
        return this._atlas;
    }

    /**
     * Grow the per-instance staging arrays and their buffers so a batch of `count` sprites fits.
     * @param {number} count Number of sprites in the batch.
     * @private
     */
    _ensureInstanceCapacity (count) {
        if (count <= this._instanceCapacity) {
            return;
        }
        let capacity = this._instanceCapacity;
        while (capacity < count) capacity *= 2;
        this._instanceCapacity = capacity;
        const gl = this._gl;
        this._instanceLinear = new Float32Array(capacity * 4);
        this._instanceData = new Float32Array(capacity * 4);
        this._instanceDepth = new Float32Array(capacity);
        this._instanceUV = new Float32Array(capacity * 4);
        if (this._instanceReversed) this._instanceReversed = null;
        for (const [name, data] of [['a_instanceLinear', this._instanceLinear], ['a_instanceData', this._instanceData],
            ['a_instanceDepth', this._instanceDepth], ['a_instanceUV', this._instanceUV]]) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this._instanceBufferInfo.attribs[name].buffer);
            gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
        }
    }

    /**
     * Respond to a change in the "native" rendering size. The native size is used by buffers which are fixed in size
     * regardless of the size of the main render target. This includes the buffers used for queries such as picking and
     * color-touching. The fixed size allows (more) consistent behavior across devices and presentation modes.
     * @param {object} event - The change event.
     * @private
     */
    onNativeSizeChanged (event) {
        this.dirty = true;
        const [width, height] = event.newSize;

        const gl = this._gl;
        const attachments = [
            {format: gl.RGBA},
            {format: gl.DEPTH_STENCIL}
        ];

        if (!this._pickBufferInfo) {
            this._pickBufferInfo = twgl.createFramebufferInfo(gl, attachments, MAX_TOUCH_SIZE[0], MAX_TOUCH_SIZE[1]);
        }

        /** @todo should we create this on demand to save memory? */
        // A 480x360 32-bpp buffer is 675 KiB.
        if (this._queryBufferInfo) {
            twgl.resizeFramebufferInfo(gl, this._queryBufferInfo, attachments, width, height);
        } else {
            this._queryBufferInfo = twgl.createFramebufferInfo(gl, attachments, width, height);
        }
        this._createFBO(gl, width, height);
    }

    /**
     * Enter a draw region.
     *
     * A draw region is where multiple draw operations are performed with the
     * same GL state. WebGL performs poorly when it changes state like blend
     * mode. Marking a collection of state values as a "region" the renderer
     * can skip superfluous extra state calls when it is already in that
     * region. Since one region may be entered from within another a exit
     * handle can also be registered that is called when a new region is about
     * to be entered to restore a common inbetween state.
     *
     * @param {any} regionId - id of the region to enter
     * @param {function} enter - handle to call when first entering a region
     * @param {function} exit - handle to call when leaving a region
     */
    enterDrawRegion (regionId, enter = regionId.enter, exit = regionId.exit) {
        if (this._regionId !== regionId) {
            this._doExitDrawRegion();
            this._regionId = regionId;
            enter();
            this._exitRegion = exit;
        }
    }

    /**
     * Forcefully exit the current region returning to a common inbetween GL
     * state.
     */
    _doExitDrawRegion () {
        if (this._exitRegion !== null) {
            this._exitRegion();
        }
        this._exitRegion = null;
        this._regionId = null;
    }

    /**
     * Draw a set of Drawables, by drawable ID
     * @param {Array<int>} drawables The Drawable IDs to draw, possibly this._drawList.
     * @param {ShaderManager.DRAW_MODE} drawMode Draw normally, silhouette, etc.
     * @param {module:twgl/m4.Mat4} projection The projection matrix to use.
     * @param {object} [opts] Options for drawing
     * @param {idFilterFunc} opts.filter An optional filter function.
     * @param {object.<string,*>} opts.extraUniforms Extra uniforms for the shaders.
     * @param {int} opts.effectMask Bitmask for effects to allow
     * @param {boolean} opts.ignoreVisibility Draw all, despite visibility (e.g. stamping, touching color)
     * @param {int} opts.framebufferWidth The width of the framebuffer being drawn onto. Defaults to "native" width
     * @param {int} opts.framebufferHeight The height of the framebuffer being drawn onto. Defaults to "native" height
     * @param {int} opts.startIndex 开始绘制的索引
     * @param {int} opts.endIndex 结束绘制的索引
     * @private
     */
    /**
     * Whether a drawable can take part in a batch: it must need nothing per-sprite except its own
     * model matrix. Anything with effects, its own projection, or a special skin draws on its own.
     * @param {Drawable} drawable The drawable.
     * @returns {boolean} true if it can be batched.
     * @private
     */
    _isBatchable (drawable) {
        // 幽灵可以：成批画时每个角色带着自己的不透明度（a_instanceData.y）
        return (drawable.enabledEffects === 0 || drawable.enabledEffects === GHOST_MASK) &&
            drawable.enabledExtraEffect === 0 &&
            !drawable.customizedProjection &&
            /*
             * 裁剪框和混合模式：画面上的 `clipbox`（{x_min, y_min, x_max, y_max}，舞台坐标）和
             * `blendMode`（'additive' 等，'default' 或空是平常画法）是扩展（TurboWarp 移植来的
             * 「裁剪与混合」）写在 drawable 上的，它们钩住 drawable.getUniforms，在每个角色
             * 绘制前设好剪裁框和混合函数。成批绘制只为整批取一次矩阵，各角色各自的状态就丢了：
             * 一批里只有部分角色带裁剪 / 混合时，整批都按最后一个的状态画。所以带这两样的角色
             * 自己画。
             */
            !drawable.clipbox &&
            (!drawable.blendMode || drawable.blendMode === 'default') &&
            // 地图层没有「一张纹理」，不能和别人凑一批
            !(drawable.skin && drawable.skin.isTilemap);
    }

    /**
     * 这个角色此刻要不要按合成造型拆开画：皮肤给的几遍（见 Skin.getCompositePasses），不是合成造型、
     * 或者这一级的切片还没好就是 null（照常画整张）。只在 opts.composite 开着的主绘制里问。
     * @param {Drawable} drawable The drawable, with a skin.
     * @param {Array<number>} scale 它在帧缓冲里的缩放，和取纹理用的同一个。
     * @returns {?Array<object>} 几遍，或者 null。
     * @private
     */
    _compositePassesOf (drawable, scale) {
        const skin = drawable.skin;
        if (typeof skin.getCompositePasses !== 'function') return null;
        const passes = skin.getCompositePasses(scale);
        return passes && passes.length > 0 ? passes : null;
    }

    /**
     * 按几遍画一个合成造型的角色，见 composite/Compositor.js。
     * @param {Drawable} drawable The drawable.
     * @param {Array<object>} passes 皮肤给的几遍。
     * @param {Array<number>} drawableScale 它在帧缓冲里的缩放。
     * @param {module:twgl/m4.Mat4} projection The projection matrix.
     * @param {ShaderManager.DRAW_MODE} drawMode The draw mode (only `default` gets here).
     * @param {object} opts The draw options.
     * @param {object} target opts.composite.
     * @param {boolean} lit Whether this is the lit scene pass.
     * @returns {boolean} false 表示这里画不了，调用方照常画整张。
     * @private
     */
    _drawComposite (drawable, passes, drawableScale, projection, drawMode, opts, target, lit) {
        if (this._compositor === null) {
            this._compositor = new Compositor(this);
        }
        return this._compositor.drawDrawable(drawable, passes, drawableScale, projection, drawMode, opts, target, lit);
    }

    /**
     * Draw a run of sprites in one call. They may wear up to `_instanceSlots` different costumes and each
     * carries its own ghost (see sprite.frag: instanceSkin, v_instanceData).
     *
     * 一大批互相叠着的角色（earlyZ）分两遍画，省掉被挡住的像素：
     * 1. 从前往后画一遍，只留完全不透明的像素，写颜色和深度、不混合（着色器的 ENABLE_opaqueDepth）。
     * 2. 照原来的顺序从后往前再画一遍，开深度测试、不写深度、照常混合。被前面不透明像素挡住的、
     *    以及自己在第一遍已经画过的不透明像素（深度相等）都过不了测试，显卡在着色前就扔掉；
     *    剩下的只有半透明的边、以及前面没有挡着的那些，按原顺序混合。
     * 完全不透明的像素混合时本来就整个盖掉下面，半透明的仍按原顺序混合，所以结果和逐个混合一模一样。
     * 一万个克隆体叠满全屏时，原来每帧要混合几十亿个像素、显卡带宽先撑不住，这样只剩大约一屏。
     *
     * 深度只在这一批里用：开画前清掉，画完关掉。这一批在图层上是连着的，之前画的都在它后面（第一遍
     * 直接盖上去是对的），之后画的都在它前面（不测深度照常画），所以别的画法一概不受影响。
     * @param {Array<number>} drawables The draw list.
     * @param {number} start First index in the run.
     * @param {number} end One past the last index in the run.
     * @param {Array<WebGLTexture>} textures The textures of the batch, by slot.
     * @param {Array<number>} slots For each sprite of the run, its texture's slot.
     * @param {module:twgl/m4.Mat4} projection The projection matrix.
     * @param {boolean} [lit] Draw them lit (the lighting pipeline's main pass).
     * @param {boolean} [earlyZ] 画进的帧缓冲带深度缓冲，这一批够大时可以先画不透明像素。
     * @param {?Array<?object>} [rects] 每个角色在图集里的位置，没进图集是 null（见 TextureAtlas.js）。
     * @param {?Array<boolean>} [nearest] 每个角色要不要最近邻（只对进了图集的有用）。
     * @returns {boolean} false if nothing was drawn because the instanced program could not be
     * built; the caller then draws the run one sprite at a time.
     * @private
     */
    _drawInstancedRun (drawables, start, end, textures, slots, projection, lit = false, earlyZ = false,
        rects = null, nearest = null) {
        const gl = this._gl;
        const shader = this._shaderManager.getShader(
            ShaderManager.DRAW_MODE.default,
            lit ? ShaderManager.EXTRA_EFFECT_INFO.lit.mask : 0,
            true
        );
        // A program that failed to build is null; see _drawThese.
        if (!shader) return false;
        const count = end - start;
        // 不透明那一遍的程序编不出来就照原来一遍画完
        const opaqueShader = earlyZ && !lit && count >= RenderWebGL.EARLY_Z_MIN_SPRITES ?
            this._shaderManager.getShader(ShaderManager.DRAW_MODE.default, 0, 'instancedOpaque') : null;
        this._ensureInstanceCapacity(count);
        // Counters for checking that batching is actually happening; free when nobody looks.
        this._batchStats.batches++;
        this._batchStats.sprites += count;

        const linear = this._instanceLinear;
        const data = this._instanceData;
        const depth = this._instanceDepth;
        const uv = this._instanceUV;
        for (let i = 0; i < count; i++) {
            const drawable = this._allDrawables[drawables[start + i]];
            const entry = rects === null ? null : rects[i];
            const b4 = i * 4;
            if (entry === null) {
                uv[b4] = 0;
                uv[b4 + 1] = 0;
                uv[b4 + 2] = 0;
                uv[b4 + 3] = 0;
            } else {
                uv[b4] = entry.x;
                uv[b4 + 1] = entry.y;
                uv[b4 + 2] = nearest[i] ? -entry.width : entry.width;
                uv[b4 + 3] = entry.height;
            }
            const uniforms = drawable.getUniforms();
            const alpha = (drawable.enabledEffects & GHOST_MASK) === 0 ? 1 : uniforms.u_ghost;
            const base = i * 4;
            data[base + 2] = slots[i];
            data[base + 3] = alpha;
            // 最后面的是 1 附近，越往前越小；不分两遍画时恒为 0（和原来一样）
            depth[i] = opaqueShader ? 1 - (2 * (i + 1) / (count + 1)) : 0;
            if (alpha <= 0) {
                // 全透明：缩放旋转写零，四个顶点叠在一点上，一个像素都不画（逐个画时这种角色直接跳过）
                linear.fill(0, base, base + 4);
                data[base] = 0;
                data[base + 1] = 0;
                continue;
            }
            // 矩阵从 drawable 的变换槽里读（getUniforms 已经把它算好了），一万个角色顺着内存读下去。
            const matrix = drawable._t;
            const m = drawable._b + SLOT_MATRIX;
            linear[base] = matrix[m];
            linear[base + 1] = matrix[m + 1];
            linear[base + 2] = matrix[m + 4];
            linear[base + 3] = matrix[m + 5];
            data[base] = matrix[m + 12];
            data[base + 1] = matrix[m + 13];
        }

        // A batch is its own region: the program, buffers and divisors all change.
        this._doExitDrawRegion();
        this._regionId = null;

        // Kept in one reused object rather than assembled per batch. Slots the batch does not use get the
        // first texture: every sampler the program declares must point at a texture.
        if (!this._instanceUniforms) {
            this._instanceUniforms = {u_projectionMatrix: null, u_skin: null, u_skin1: null, u_skin2: null,
                u_skin3: null, u_skin4: null, u_skin5: null, u_skin6: null, u_skin7: null};
            this._instanceUniforms.u_atlasInvSize = [1, 1];
        }
        const u = this._instanceUniforms;
        u.u_projectionMatrix = projection;
        if (this._atlas) u.u_atlasInvSize = this._atlas.invPageSize;
        u.u_skin = textures[0];
        for (let t = 1; t < 8; t++) u[`u_skin${t}`] = t < textures.length ? textures[t] : textures[0];

        if (opaqueShader) {
            // 第一遍要从前往后：倒过来的一份传上去（顺着内存拷，很便宜），第二遍再传正着的
            this._uploadInstances(count, true);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LESS);
            gl.depthMask(true);
            gl.clearDepth(1);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            const blending = gl.isEnabled(gl.BLEND);
            gl.disable(gl.BLEND);
            this._drawInstances(opaqueShader, u, count, false, drawables, start);
            if (blending) gl.enable(gl.BLEND);
            gl.depthMask(false);
            this._uploadInstances(count, false);
            this._drawInstances(shader, u, count, lit, drawables, start);
            gl.depthMask(true);
            gl.disable(gl.DEPTH_TEST);
            return true;
        }

        this._uploadInstances(count, false);
        this._drawInstances(shader, u, count, lit, drawables, start);
        return true;
    }

    /**
     * 把这一批的实例数据传上去。reversed：倒着传（第一个角色放最后），给从前往后画的那一遍。
     * @param {number} count 这一批几个。
     * @param {boolean} reversed 倒着传。
     * @private
     */
    _uploadInstances (count, reversed) {
        const gl = this._gl;
        let linear = this._instanceLinear;
        let data = this._instanceData;
        let depth = this._instanceDepth;
        let uv = this._instanceUV;
        if (reversed) {
            if (!this._instanceReversed || this._instanceReversed.depth.length < depth.length) {
                this._instanceReversed = {
                    linear: new Float32Array(linear.length),
                    data: new Float32Array(data.length),
                    depth: new Float32Array(depth.length),
                    uv: new Float32Array(uv.length)
                };
            }
            const rev = this._instanceReversed;
            for (let i = 0; i < count; i++) {
                const a = i * 4;
                const b = (count - 1 - i) * 4;
                rev.linear[b] = linear[a];
                rev.linear[b + 1] = linear[a + 1];
                rev.linear[b + 2] = linear[a + 2];
                rev.linear[b + 3] = linear[a + 3];
                rev.data[b] = data[a];
                rev.data[b + 1] = data[a + 1];
                rev.data[b + 2] = data[a + 2];
                rev.data[b + 3] = data[a + 3];
                rev.uv[b] = uv[a];
                rev.uv[b + 1] = uv[a + 1];
                rev.uv[b + 2] = uv[a + 2];
                rev.uv[b + 3] = uv[a + 3];
                rev.depth[count - 1 - i] = depth[i];
            }
            linear = rev.linear;
            data = rev.data;
            depth = rev.depth;
            uv = rev.uv;
        }
        const attribs = this._instanceBufferInfo.attribs;
        gl.bindBuffer(gl.ARRAY_BUFFER, attribs.a_instanceLinear.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, linear.subarray(0, count * 4));
        gl.bindBuffer(gl.ARRAY_BUFFER, attribs.a_instanceData.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 4));
        gl.bindBuffer(gl.ARRAY_BUFFER, attribs.a_instanceDepth.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, depth.subarray(0, count));
        gl.bindBuffer(gl.ARRAY_BUFFER, attribs.a_instanceUV.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, uv.subarray(0, count * 4));
    }

    /**
     * 用一个程序把传好的这一批画出来。
     * @param {ProgramInfo} shader 程序。
     * @param {object} uniforms 投影和纹理。
     * @param {number} count 几个。
     * @param {boolean} lit 带光照。
     * @param {Array<number>} drawables The draw list（光照要第一个角色的参数）。
     * @param {number} start 这一批在 draw list 里从哪开始。
     * @private
     */
    _drawInstances (shader, uniforms, count, lit, drawables, start) {
        const gl = this._gl;
        gl.useProgram(shader.program);
        twgl.setBuffersAndAttributes(gl, shader, this._instanceBufferInfo);
        twgl.setUniforms(shader, uniforms);
        if (lit) {
            twgl.setUniforms(shader, this.lighting.batchUniforms(this._allDrawables[drawables[start]]));
        }
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);

        /*
         * Attribute divisors are context state tied to attribute slots, not to a program, so a
         * later non-instanced draw whose attributes land on the same slots would advance them per
         * sprite and render nothing recognisable. Put them back.
         */
        if (!shader._instanceLocations) {
            shader._instanceLocations = ['a_instanceLinear', 'a_instanceData', 'a_instanceDepth', 'a_instanceUV']
                .map(name => gl.getAttribLocation(shader.program, name));
        }
        for (const location of shader._instanceLocations) {
            if (location >= 0) {
                gl.vertexAttribDivisor(location, 0);
                gl.disableVertexAttribArray(location);
            }
        }
    }

    /**
     * Whether a drawable's effects can be applied tile by tile.
     *
     * Effects that only change a pixel's colour (ghost, colour, brightness, tint) work on any
     * piece of the costume. Those that bend texture coordinates around the costume's centre --
     * whirl, fisheye, pixelate, mosaic, nine-slice, tiling, the clip box, the blur that reaches
     * past a pixel -- have to see the whole costume in one texture, and such a sprite is drawn
     * the ordinary way, from the biggest texture allowed. So is one wearing an effect an extension
     * added: its shader is the extension's (it wraps ShaderManager._buildShader), and the tiled
     * variant is the renderer's own, which knows nothing of it.
     * @param {Drawable} drawable The drawable.
     * @returns {boolean} true if it may be drawn from tiles.
     * @private
     */
    _tileEffectsAllowed (drawable) {
        const info = ShaderManager.EFFECT_INFO;
        const extra = ShaderManager.EXTRA_EFFECT_INFO;
        const bending = info.fisheye.mask | info.whirl.mask | info.pixelate.mask | info.mosaic.mask;
        const bendingExtra = extra.nineSlice.mask | extra.gaussianBlur.mask | extra.tile.mask | extra.clipBox.mask |
            ~ShaderManager.OWN_EXTRA_EFFECTS_MASK;
        return (drawable.enabledEffects & bending) === 0 &&
            (drawable.enabledExtraEffect & bendingExtra) === 0;
    }

    /**
     * Draw a costume from tiles: only the part of it inside the stage, at full detail.
     *
     * A costume drawn bigger than one texture is allowed to be (see SVGSkin.tilesWanted) is cut
     * into 512-pixel tiles at the scale it is actually shown, and only the tiles under the stage
     * are rasterised and kept. The stage's corners are taken into the sprite's own unit square
     * through the inverse of its model matrix; the tiles covering that rectangle are asked of the
     * skin; each is drawn as a quad covering just its part of the sprite (the `tiled` shader
     * variant, which takes the region and the matching texture coordinates as uniforms). A tile
     * not rasterised yet is stood in for by a coarser one or the whole-costume texture, and the
     * renderer is left dirty so the next frame finishes the job.
     * @param {Drawable} drawable The drawable.
     * @param {Array<number>} drawableScale Its scale in framebuffer space, as percentages.
     * @param {module:twgl/m4.Mat4} projection The projection matrix.
     * @param {ShaderManager.DRAW_MODE} drawMode The draw mode (only `default` gets here).
     * @param {object} opts The draw options, for extra uniforms.
     * @private
     */
    /**
     * Work out, for this pass's projection, the part of the world on screen and the band around it
     * where textures are made ahead (see _cullTest). The screen's corners are taken back through
     * the projection, so a camera extension that pans, zooms or rotates by replacing it is followed.
     * @param {module:twgl/m4.Mat4} projection The projection in use.
     * @returns {boolean} false if the projection cannot be inverted (then nothing is culled).
     * @private
     */
    _updateCullRects (projection) {
        const scratch = this._cullScratch;
        const inverse = scratch.inverse;
        twgl.m4.inverse(projection, inverse);
        const point = scratch.point;
        let xMin = Infinity;
        let xMax = -Infinity;
        let yMin = Infinity;
        let yMax = -Infinity;
        for (let i = 0; i < 8; i += 2) {
            point[0] = CLIP_CORNERS[i];
            point[1] = CLIP_CORNERS[i + 1];
            point[2] = 0;
            twgl.m4.transformPoint(inverse, point, point);
            xMin = Math.min(xMin, point[0]);
            xMax = Math.max(xMax, point[0]);
            yMin = Math.min(yMin, point[1]);
            yMax = Math.max(yMax, point[1]);
        }
        if (!Number.isFinite(xMin + xMax + yMin + yMax)) return false;
        // A couple of stage units of slack: a sprite whose edge sits on the screen's edge is drawn.
        const slack = 2;
        const view = scratch.view;
        view[0] = xMin - slack;
        view[1] = yMin - slack;
        view[2] = xMax + slack;
        view[3] = yMax + slack;
        const marginX = (xMax - xMin) * RenderWebGL.CULL_PREFETCH_MARGIN;
        const marginY = (yMax - yMin) * RenderWebGL.CULL_PREFETCH_MARGIN;
        const near = scratch.near;
        near[0] = view[0] - marginX;
        near[1] = view[1] - marginY;
        near[2] = view[2] + marginX;
        near[3] = view[3] + marginY;
        return true;
    }

    /**
     * Where a drawable is relative to the screen: on it, just off it, or far off it.
     *
     * A sprite's quad is its model matrix applied to the unit square, so its bounds come straight
     * from the matrix; if they miss the screen, it has no pixel to draw. Culled sprites used to be
     * drawn anyway -- every one of them rasterised its costume at display resolution and took a
     * draw call -- and a scrolling level keeps most of its sprites off screen. Only plain costumes
     * are culled: a sprite with its own projection, pen and text surfaces, and
     * the extra effects that stretch the quad (nine-slice, tiling) are always drawn.
     * @param {Drawable} drawable The drawable.
     * @returns {number} One of RenderWebGL.CULL_ON_SCREEN, CULL_NEAR, CULL_FAR.
     * @private
     */
    _cullTest (drawable) {
        const skin = drawable.skin;
        if (!skin || drawable.customizedProjection || drawable.enabledExtraEffect !== 0 ||
            !(skin instanceof SVGSkin || skin instanceof BitmapSkin || skin instanceof MediaSkin)) {
            return RenderWebGL.CULL_ON_SCREEN;
        }
        // 直接读变换矩阵而不走 getUniforms()：扩展（如裁剪与混合）会钩住 getUniforms 改 GL 状态，
        // 视锥剔除阶段触发钩子会把被剔除角色的裁剪框 / 混合模式漏到后续绘制里。
        if (drawable._transformDirty) {
            drawable._calculateTransform();
        }
        const matrix = drawable._uniforms.u_modelMatrix;
        const halfWidth = 0.5 * (Math.abs(matrix[0]) + Math.abs(matrix[4]));
        const halfHeight = 0.5 * (Math.abs(matrix[1]) + Math.abs(matrix[5]));
        const x0 = matrix[12] - halfWidth;
        const x1 = matrix[12] + halfWidth;
        const y0 = matrix[13] - halfHeight;
        const y1 = matrix[13] + halfHeight;
        const view = this._cullScratch.view;
        if (x1 >= view[0] && x0 <= view[2] && y1 >= view[1] && y0 <= view[3]) {
            return RenderWebGL.CULL_ON_SCREEN;
        }
        const near = this._cullScratch.near;
        if (x1 >= near[0] && x0 <= near[2] && y1 >= near[1] && y0 <= near[3]) {
            return RenderWebGL.CULL_NEAR;
        }
        return RenderWebGL.CULL_FAR;
    }

    /**
     * How much memory the renderer's pictures take, for the editor's performance panel and for
     * checking the budget holds.
     * @returns {object} Byte counts and counters.
     */
    getMemoryStats () {
        const gl = this._gl;
        let silhouetteBytes = 0;
        let silhouettes = 0;
        let bitmapBytes = 0;
        for (const skin of this._allSkins) {
            if (!skin) continue;
            const data = skin._silhouette && skin._silhouette._colorData;
            if (data) {
                silhouetteBytes += data.byteLength;
                silhouettes++;
            }
            if (skin instanceof BitmapSkin && skin._texture) {
                bitmapBytes += skin._textureSize[0] * skin._textureSize[1] * 4;
            }
        }
        return Object.assign(this.textureBudget.stats(), {
            tiles: this._tileCount,
            bitmapBytes,
            silhouetteBytes,
            silhouettes,
            drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
            contextLost: gl.isContextLost()
        });
    }

    /**
     * How much bigger the projection draws the stage than the plain orthographic one does.
     *
     * The projection is not always the stage's own: the camera extension replaces
     * `_projection` with a pan / zoom / rotate matrix. A costume drawn from tiles has to pick
     * its tile level from the scale it really ends up on screen at, or a map the camera has
     * zoomed into is drawn from tiles rasterised for the unzoomed size and goes blurry.
     * @param {module:twgl/m4.Mat4} projection The projection in use.
     * @returns {number} 1 for the stage's own projection.
     * @private
     */
    _projectionZoom (projection) {
        // The first column is where the world's x axis lands in clip space; the plain
        // orthographic projection puts it at 2 / stageWidth.
        return Math.hypot(projection[0], projection[1]) * this._nativeSize[0] / 2;
    }

    _drawTiled (drawable, drawableScale, projection, drawMode, opts) {
        const gl = this._gl;
        const skin = drawable.skin;
        const scratch = this._tileScratch;

        /*
         * The visible part of the sprite: the corners of clip space, taken back through the
         * projection to the world and through the model matrix into the sprite's unit square.
         *
         * Not the stage's own four corners: the camera extension pans and zooms by swapping
         * `_projection`, and what is on screen is then some other rectangle of the world. Tiles
         * chosen against the native stage rectangle left everything outside it undrawn -- the
         * clipped map the camera users saw.
         */
        const inverse = scratch.inverse;
        twgl.m4.copy(drawable.getUniforms().u_modelMatrix, inverse);
        // As in Drawable.updateMatrix: the model matrix flattens z, and a flat matrix has no inverse.
        inverse[10] = 1;
        twgl.m4.inverse(inverse, inverse);
        const unproject = scratch.unproject;
        twgl.m4.inverse(projection, unproject);
        let xMin = Infinity;
        let xMax = -Infinity;
        let yMin = Infinity;
        let yMax = -Infinity;
        const point = scratch.point;
        const corners = [-1, -1, 1, -1, -1, 1, 1, 1];
        for (let i = 0; i < 8; i += 2) {
            point[0] = corners[i];
            point[1] = corners[i + 1];
            point[2] = 0;
            twgl.m4.transformPoint(unproject, point, point);
            point[2] = 0;
            twgl.m4.transformPoint(inverse, point, point);
            xMin = Math.min(xMin, point[0]);
            xMax = Math.max(xMax, point[0]);
            yMin = Math.min(yMin, point[1]);
            yMax = Math.max(yMax, point[1]);
        }
        // Nothing of the sprite is on the stage.
        if (xMax < -0.5 || xMin > 0.5 || yMax < -0.5 || yMin > 0.5) {
            return;
        }
        xMin = Math.max(-0.5, xMin);
        xMax = Math.min(0.5, xMax);
        yMin = Math.max(-0.5, yMin);
        yMax = Math.min(0.5, yMax);

        /*
         * The quad's texture coordinates run the other way from its positions along x (u is
         * 0.5 - x, v is y + 0.5; see _createGeometry and Drawable's getLocalPosition), so the
         * visible rectangle in texture space is the mirror of the one in position space.
         */
        // Tiles for the size it is really shown at, zoom included. The whole-picture fallback only
        // ever shows where a tile is not made yet, so it is a small one: this used to ask for the
        // full-size picture, and every tiled costume then held the biggest whole texture allowed
        // (up to 32 MB) on top of its tiles.
        const zoom = this._projectionZoom(projection);
        const tileScale = scratch.scale;
        tileScale[0] = drawableScale[0] * zoom;
        tileScale[1] = drawableScale[1] * zoom;
        const level = skin.tileLevelFor(tileScale);
        const fallback = skin.getTiledFallback ? skin.getTiledFallback(drawableScale) : skin.getTexture(drawableScale);
        const {entries, missing} = skin.tilesFor(level, 0.5 - xMax, yMin + 0.5, 0.5 - xMin, yMax + 0.5, fallback);
        this._tileStats.drawables++;
        this._tileStats.tiles += entries.length;
        this._tileStats.missing += missing;
        if (missing > 0) {
            // Keep drawing until every tile is rasterised; draw() turns this into a dirty frame
            // once it is done, since it clears `dirty` itself part-way through.
            this._tilesPending = true;
        }
        if (entries.length === 0) {
            return;
        }

        const uniforms = scratch.uniforms;
        for (const key in uniforms) {
            if (Object.prototype.hasOwnProperty.call(uniforms, key)) delete uniforms[key];
        }
        let effectBits = drawable.enabledEffects;
        effectBits &= Object.prototype.hasOwnProperty.call(opts, 'effectMask') ? opts.effectMask : effectBits;
        if (drawable.enabledExtraEffect !== 0) {
            effectBits |= drawable.enabledExtraEffect;
            drawable.injectExtraEffectUniforms(uniforms);
        }
        const lit = Boolean(opts.lighting) && drawMode === ShaderManager.DRAW_MODE.default;
        if (lit) {
            effectBits |= ShaderManager.EXTRA_EFFECT_INFO.lit.mask;
        }
        // A program that failed to build is null; lit, the tile is drawn unlit. See _drawThese.
        let shader = this._shaderManager.getShader(drawMode, effectBits, 'tiled');
        if (!shader && lit) {
            shader = this._shaderManager.getShader(
                drawMode, effectBits & ~ShaderManager.EXTRA_EFFECT_INFO.lit.mask, 'tiled');
        }
        if (!shader) return;
        this._doExitDrawRegion();
        this._regionId = null;
        gl.useProgram(shader.program);
        twgl.setBuffersAndAttributes(gl, shader, this._bufferInfo);

        Object.assign(uniforms, skin.getUniforms(drawableScale), drawable.getUniforms());
        if (lit) {
            Object.assign(uniforms, this.lighting.uniformsFor(drawable));
        }
        uniforms.u_projectionMatrix = projection;
        if (opts.extraUniforms) {
            Object.assign(uniforms, opts.extraUniforms);
        }

        const [width, height] = skin.size;
        const region = [0, 0, 0, 0];
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const [x0, y0, x1, y1] = entry.rect;
            // The tile's rectangle of the picture, in the quad's position space (mirrored in x).
            region[0] = 0.5 - (x1 / width);
            region[1] = (y0 / height) - 0.5;
            region[2] = (x1 - x0) / width;
            region[3] = (y1 - y0) / height;
            uniforms.u_skin = entry.texture;
            uniforms.u_tileRegion = region;
            uniforms.u_tileTex = entry.tex;
            // Never nearest: a tile is always a resampling of the picture.
            this._setTextureMinMag(entry.texture, gl.LINEAR);
            twgl.setUniforms(shader, uniforms);
            twgl.drawBufferInfo(gl, this._bufferInfo, gl.TRIANGLES);
            if (drawable.clipbox) {
                gl.disable(gl.SCISSOR_TEST);
            }
        }
    }

    _drawThese (drawables, drawMode, projection, opts = {}) {
        const gl = this._gl;
        let currentShader = null;

        const framebufferSpaceScaleDiffers = (
            'framebufferWidth' in opts && 'framebufferHeight' in opts &&
            opts.framebufferWidth !== this._nativeSize[0] && opts.framebufferHeight !== this._nativeSize[1]
        );

        let startIndex = Math.max(0, opts.startIndex ?? 0);
        let endIndex = Math.min(drawables.length, opts.endIndex ?? drawables.length);
        /*
         * 按行遮挡的地图层：平常的上屏那几遍里，把它和紧跟着的角色按脚底重排、把它按行切开
         * （tilemap/TilemapRenderer.js 的 sortRows）。tileRows[i] 是重排后第 i 项要画的行。
         * 没有这种层的作品只多一次对 layerCount 的读取。
         */
        let tileRows = null;
        if (opts.allowTiles && !opts.filter && drawMode === ShaderManager.DRAW_MODE.default &&
            this.tilemap.layerCount > 0 && this.tilemap.hasRowSort) {
            const sorted = this.tilemap.sortRows(drawables, startIndex, endIndex);
            if (sorted !== null) {
                drawables = sorted.list;
                tileRows = sorted.rows;
                startIndex = 0;
                endIndex = drawables.length;
            }
        }

        /*
         * Sprites that need nothing per-sprite but their own position can be drawn together. This is
         * only attempted for the ordinary on-stage pass: the picking and touching passes use their
         * own draw modes and pass filters or extra uniforms that differ per sprite.
         */
        const canBatch = RenderWebGL.INSTANCING_ENABLED &&
            this._instancingSupported &&
            drawMode === ShaderManager.DRAW_MODE.default &&
            !opts.filter && !opts.extraUniforms && !opts.ignoreVisibility &&
            !Object.prototype.hasOwnProperty.call(opts, 'effectMask');
        // The scene pass of a lit frame: every sprite gets the `lit` effect and the lighting
        // uniforms (see lighting/LightingPipeline.js). No other pass is ever lit.
        const lit = Boolean(opts.lighting) && drawMode === ShaderManager.DRAW_MODE.default;
        const litMask = lit ? ShaderManager.EXTRA_EFFECT_INFO.lit.mask : 0;
        // 舞台合成（混合模式、背景模糊）：只有 draw() 的主绘制带 opts.composite，而且得有合成造型在场
        // （_compositeSkinCount）才逐个角色问皮肤要不要拆开画。两样缺一样，下面每个角色只多几次和
        // null 的比较。见 composite/Compositor.js。
        const composite = opts.composite && this._compositeSkinCount > 0 &&
            drawMode === ShaderManager.DRAW_MODE.default ? opts.composite : null;
        // The scale a drawable's skin is asked for, matching the main path below. Reused rather than
        // allocated per sprite: with a batch this is asked once per sprite per frame.
        const batchScale = [0, 0];
        // drawable.scale answers a new array every time it is read, and this loop reads it several times per
        // sprite per frame; the skins only read the two numbers, so the loop fills this one instead.
        const ownScale = [0, 0];
        // The same, when the framebuffer is not the stage's native size (a stage panel drawn at its real pixel
        // size): the scale in framebuffer pixels.
        const framebufferScale = [0, 0];
        // 缩放直接从 drawable 的变换槽里读（见 Drawable.js 开头），不经过 _scale 那个视图对象。
        const scaleOf = drawable => {
            const t = drawable._t;
            const i = drawable._b + SLOT_SCALE;
            ownScale[0] = t[i];
            ownScale[1] = t[i + 1];
            return ownScale;
        };
        // 换算比例在循环外算好；缩放同样从变换槽里读。一万个角色每个都要换算一次，经过 _scale
        // 那个视图对象读，光这一步就占了整遍的一成多。
        const framebufferRatioX = framebufferSpaceScaleDiffers ? opts.framebufferWidth / this._nativeSize[0] : 1;
        const framebufferRatioY = framebufferSpaceScaleDiffers ? opts.framebufferHeight / this._nativeSize[1] : 1;
        const scaleForBatch = drawable => {
            if (!framebufferSpaceScaleDiffers) {
                return scaleOf(drawable);
            }
            const t = drawable._t;
            const i = drawable._b + SLOT_SCALE;
            batchScale[0] = t[i] * framebufferRatioX;
            batchScale[1] = t[i + 1] * framebufferRatioY;
            return batchScale;
        };

        // A costume drawn from tiles cannot share a batch: each of its draws carries its own
        // texture and region. Its skin decides, from the scale it is drawn at.
        const allowTiles = Boolean(opts.allowTiles) && drawMode === ShaderManager.DRAW_MODE.default;
        // Whether a costume needs tiles depends on how big it lands on screen, and the camera
        // extension's projection can make that several times the sprite's own scale.
        const zoom = allowTiles ? this._projectionZoom(projection) : 1;
        const zoomedScale = [0, 0];
        const tiled = (drawable, scale) => {
            if (!allowTiles || !drawable.skin.tilesWanted) {
                return false;
            }
            zoomedScale[0] = scale[0] * zoom;
            zoomedScale[1] = scale[1] * zoom;
            return drawable.skin.tilesWanted(zoomedScale);
        };

        // The projection matrix the previous draw of this loop uploaded, while its program stayed in use.
        // A uniform keeps its value in the program, so the next sprite drawn with the same program and the
        // same matrix need not upload it again: that was one of the two matrix uploads per sprite per frame.
        // Anything that switches or re-enters a program forgets it.
        let uploadedProjection = null;

        // In the ordinary on-stage passes, a sprite nowhere near the screen is not drawn; see _cullTest.
        const cull = allowTiles && RenderWebGL.CULLING_ENABLED && this._updateCullRects(projection);

        // 角色多的时候，小造型从图集里取，穿不同造型的也能凑成一大批（见 TextureAtlas.js）。
        // 角色少的作品不建图集、不多占显存。光照那一遍还有几处直接读 u_skin，不用。
        const atlas = canBatch && !lit && RenderWebGL.ATLAS_ENABLED &&
            endIndex - startIndex >= RenderWebGL.ATLAS_MIN_SPRITES ? this._getAtlas() : null;
        // 图集只在一遍开始前清空：一遍里拿到的位置这一遍都作数（见 TextureAtlas.beginPass）。
        if (atlas !== null) atlas.beginPass();

        /*
         * 成批画时，一个造型在一个缩放下用哪张纹理、要不要切瓦片、在图集哪里，一遍里每个造型只问一次，
         * 记在皮肤上（_batchMemo），同一遍里同造型同缩放的角色直接用。两万个克隆体穿 96 种造型时，
         * 原来每个角色都要问一遍（getTexture 还要记级别、给纹理盖使用的戳），现在只问 96 次。
         * 盖戳一遍盖一次就够了：显存预算只看这一帧有没有用到。
         * 返回皮肤上那份记录，成不了批（没有纹理或要切瓦片）是 null。
         */
        const pass = canBatch ? ++this._batchPass : 0;
        const resolveBatch = (drawable, scale) => {
            const skin = drawable.skin;
            let memo = skin._batchMemo;
            if (memo && memo.pass === pass && memo.scale0 === scale[0] && memo.scale1 === scale[1]) {
                return memo.texture === null ? null : memo;
            }
            if (!memo) {
                memo = skin._batchMemo = {pass: 0, scale0: 0, scale1: 0, texture: null, entry: null};
            }
            memo.pass = pass;
            memo.scale0 = scale[0];
            memo.scale1 = scale[1];
            memo.texture = null;
            memo.entry = null;
            // 先问切不切瓦片：切的话不要整张纹理（getTexture 会去要整张，和逐个画时一样不该要）
            if (tiled(drawable, scale)) return null;
            const texture = skin.getTexture(scale);
            if (!texture) return null;
            memo.texture = texture;
            memo.entry = atlas === null ? null : atlas.place(texture);
            return memo;
        };

        for (let drawableIndex = startIndex; drawableIndex < endIndex; ++drawableIndex) {
            const drawableID = drawables[drawableIndex];

            // If we have a filter, check whether the ID fails
            if (opts.filter && !opts.filter(drawableID)) continue;

            const drawable = this._allDrawables[drawableID];

            if (cull && drawable.getVisible()) {
                const where = this._cullTest(drawable);
                if (where !== RenderWebGL.CULL_ON_SCREEN) {
                    /*
                     * Not drawn, but asked for as if it had been: the silhouette follows the scales a
                     * costume is asked for (SVGSkin._noteLevel), and an off-screen sprite still
                     * touch-tests with it. Just off screen, its texture is made ahead if the frame has
                     * time, so it is ready when it comes on.
                     */
                    const scale = scaleForBatch(drawable);
                    if (drawable.skin.noteTextureRequest) {
                        drawable.skin.noteTextureRequest(scale);
                        // After the pass, with whatever time is left; see below.
                        if (where === RenderWebGL.CULL_NEAR) {
                            this._prefetchQueue.push(drawable.skin, scale[0], scale[1]);
                        }
                    }
                    continue;
                }
            }

            // 这一遍要按合成造型拆开画的，不进批、不切瓦片（成批和瓦片都只有一张纹理）。
            let passes = null;
            if (composite !== null && drawable.getVisible() && drawable.skin) {
                passes = this._compositePassesOf(drawable, scaleForBatch(drawable));
            }

            const firstMemo = canBatch && passes === null && drawable.getVisible() && this._isBatchable(drawable) &&
                drawable.skin && (!lit || this.lighting.batchable(drawable)) ?
                resolveBatch(drawable, scaleForBatch(drawable)) : null;
            if (firstMemo !== null) {
                const texture = firstMemo.texture;
                if (texture) {
                    /*
                     * 往后数连着的几个角色能一起画：不必同一个造型，一批最多绑 _instanceSlots 张纹理，
                     * 每个角色记下自己用第几张（_batchSlots）。同一张纹理被要求按不同方式过滤
                     * （一个放大到要最近邻、一个要线性）时断开：纹理参数整批只能有一种。
                     * 光照那一遍只用一张，光照着色器里还有几处直接读 u_skin。
                     */
                    const maxSlots = lit ? 1 : this._instanceSlots;
                    const textures = this._batchTextures;
                    const filters = this._batchFilters;
                    const slots = this._batchSlots;
                    const rects = this._batchRects;
                    const nearest = this._batchNearest;
                    textures.length = 0;
                    filters.length = 0;
                    slots.length = 0;
                    rects.length = 0;
                    nearest.length = 0;
                    /*
                     * 进了图集的：这一批里占的是它所在的那一页，过滤方式整页都是线性，要不要最近邻
                     * 每个角色自己带着（着色器里对齐像素），所以不会因为过滤方式不同断开。
                     */
                    const firstNearest = drawable.skin.useNearest(scaleForBatch(drawable), drawable);
                    const firstEntry = firstMemo.entry;
                    if (firstEntry === null) {
                        textures.push(texture);
                        filters.push(firstNearest ? gl.NEAREST : gl.LINEAR);
                    } else {
                        textures.push(firstEntry.page);
                        filters.push(gl.LINEAR);
                    }
                    slots.push(0);
                    rects.push(firstEntry);
                    nearest.push(firstNearest);
                    let prevEntry = firstEntry;
                    // 上一个进批的角色的皮肤、缩放和它拿到的纹理 / 槽位。下一个皮肤和缩放都一样时，
                    // 纹理（同一级，getTexture 对同一级是幂等的）、要不要切瓦片（只看缩放）都和它一样，
                    // 不再问一遍：一万个同造型克隆体，每个省下一次 getTexture 和一次 tilesWanted。
                    // 过滤方式还看方向，照样每个问。缩放比的是取纹理用的那一份（scaleForBatch，从变换槽里读），
                    // 不经过 _scale 那个视图对象：一万个角色每个少碰一次内存。
                    let prevSkin = drawable.skin;
                    const firstScale = scaleForBatch(drawable);
                    let prevScale0 = firstScale[0];
                    let prevScale1 = firstScale[1];
                    let prevSlot = 0;
                    let runEnd = drawableIndex + 1;
                    while (runEnd < endIndex) {
                        const next = this._allDrawables[drawables[runEnd]];
                        if (!next || !next.getVisible() || !this._isBatchable(next) || !next.skin ||
                            (lit && !this.lighting.batchable(next)) ||
                            // 同一张皮肤、同一张纹理（同一级）的答案和打头那个一样，不用再问。
                            (composite !== null && next.skin !== drawable.skin &&
                                this._compositePassesOf(next, scaleForBatch(next)) !== null)) {
                            break;
                        }
                        const nextScale = scaleForBatch(next);
                        let slot;
                        let near;
                        if (next.skin === prevSkin && nextScale[0] === prevScale0 && nextScale[1] === prevScale1) {
                            slot = prevSlot;
                            near = next.skin.useNearest(nextScale, next);
                            if (prevEntry === null && filters[slot] !== (near ? gl.NEAREST : gl.LINEAR)) break;
                        } else {
                            const memo = resolveBatch(next, nextScale);
                            if (memo === null) break;
                            const nextTexture = memo.texture;
                            near = next.skin.useNearest(nextScale, next);
                            const entry = memo.entry;
                            const slotTexture = entry === null ? nextTexture : entry.page;
                            const filter = entry === null && near ? gl.NEAREST : gl.LINEAR;
                            slot = textures.indexOf(slotTexture);
                            if (slot === -1) {
                                if (textures.length >= maxSlots) break;
                                slot = textures.length;
                                textures.push(slotTexture);
                                filters.push(filter);
                            } else if (filters[slot] !== filter) {
                                break;
                            }
                            prevEntry = entry;
                            prevSkin = next.skin;
                            // nextScale 是共用的草稿数组，上面 getTexture / tiled 不会改它，这里还是这个角色的
                            prevScale0 = nextScale[0];
                            prevScale1 = nextScale[1];
                            prevSlot = slot;
                        }
                        slots.push(slot);
                        rects.push(prevEntry);
                        nearest.push(near);
                        runEnd++;
                    }
                    if (runEnd - drawableIndex >= RenderWebGL.INSTANCING_MIN_BATCH) {
                        for (let t = 0; t < textures.length; t++) this._setTextureMinMag(textures[t], filters[t]);
                        if (this._drawInstancedRun(drawables, drawableIndex, runEnd, textures, slots, projection, lit,
                            Boolean(opts.earlyZ), rects, nearest)) {
                            currentShader = null;
                            uploadedProjection = null;
                            drawableIndex = runEnd - 1;
                            continue;
                        }
                        // No instanced program: drawn one at a time below.
                    }
                }
            }
            /** @todo check if drawable is inside the viewport before anything else */

            // Hidden drawables (e.g., by a "hide" block) are not drawn unless
            // the ignoreVisibility flag is used (e.g. for stamping or touchingColor).
            if (!drawable.getVisible() && !opts.ignoreVisibility) continue;

            // drawableScale is the "framebuffer-pixel-space" scale of the drawable, as percentages of the drawable's
            // "native size" (so 100 = same as skin's "native size", 200 = twice "native size").
            // If the framebuffer dimensions are the same as the stage's "native" size, there's no need to calculate it.
            let drawableScale;
            if (framebufferSpaceScaleDiffers) {
                framebufferScale[0] = drawable._scale[0] * opts.framebufferWidth / this._nativeSize[0];
                framebufferScale[1] = drawable._scale[1] * opts.framebufferHeight / this._nativeSize[1];
                drawableScale = framebufferScale;
            } else {
                drawableScale = scaleOf(drawable);
            }

            if (!drawable.skin) continue;
            if (drawable.skin.renderSkeleton) {
                this._doExitDrawRegion();
                drawable.skin.renderSkeleton(drawable, drawableScale, projection, opts);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                currentShader = null;
                uploadedProjection = null;
                continue;
            }

            // 合成造型：一遍一遍画，要看背景的那几遍拷背景、按需模糊，见 composite/Compositor.js。
            // 画不了（绑着的不是主绘制那个帧缓冲）就往下照常画整张。
            if (passes !== null &&
                this._drawComposite(drawable, passes, drawableScale, projection, drawMode, opts, composite, lit)) {
                // Its programs are not the one the loop was using.
                currentShader = null;
                uploadedProjection = null;
                continue;
            }

            // A costume shown bigger than one texture may be is drawn piece by piece. It does not need
            // the whole picture at full size, so that is not asked for -- only noted, for the silhouette.
            if (tiled(drawable, drawableScale) && !drawable.customizedProjection &&
                this._tileEffectsAllowed(drawable)) {
                drawable.skin.noteTextureRequest(drawableScale);
                // Fully transparent: nothing to rasterise tiles for (see the ghost check below).
                if (drawMode === ShaderManager.DRAW_MODE.default && (drawable.enabledEffects & GHOST_MASK) !== 0 &&
                    drawable._uniforms.u_ghost === 0) {
                    continue;
                }
                this._drawTiled(drawable, [drawableScale[0], drawableScale[1]], projection, drawMode, opts);
                // Its program is not the one the loop was using.
                currentShader = null;
                uploadedProjection = null;
                continue;
            }

            // 地图的瓦片层：按块画，见 tilemap/TilemapRenderer.js。每一遍（主画面、碰到颜色、图章）都从这里过。
            if (drawable.skin.isTilemap) {
                this._doExitDrawRegion();
                const slice = tileRows === null ? null : tileRows[drawableIndex];
                if (slice === null) {
                    this.tilemap.draw(drawable, drawable.customizedProjection && drawMode !== 'straightAlpha' ?
                        drawable.customizedProjection : projection, drawMode, opts, lit);
                } else {
                    this.tilemap.draw(drawable, drawable.customizedProjection && drawMode !== 'straightAlpha' ?
                        drawable.customizedProjection : projection, drawMode, opts, lit, slice[0], slice[1]);
                }
                // 它用的是自己的程序和顶点数组
                currentShader = null;
                uploadedProjection = null;
                continue;
            }

            // If the skin or texture isn't ready yet, skip it.
            if (!drawable.skin.getTexture(drawableScale)) continue;

            let effectBits = drawable.enabledEffects;
            effectBits &= Object.prototype.hasOwnProperty.call(opts, 'effectMask') ? opts.effectMask : effectBits;

            // A sprite at full ghost draws (0, 0, 0, 0) in the ordinary pass: the shader multiplies every
            // channel by u_ghost as its very last step, after lighting, and the blend (ONE,
            // ONE_MINUS_SRC_ALPHA) then leaves the frame exactly as it was. Invisible hit boxes are a common
            // pattern (hundreds of them in some projects), and each one was a full draw call.
            if (drawMode === ShaderManager.DRAW_MODE.default && (effectBits & GHOST_MASK) !== 0 &&
                drawable._uniforms.u_ghost === 0) {
                continue;
            }

            const uniforms = {};
            if (drawable.enabledExtraEffect !== 0) {
                effectBits |= drawable.enabledExtraEffect;
                drawable.injectExtraEffectUniforms(uniforms);
            }
            effectBits |= litMask;
            let newShader = this._shaderManager.getShader(drawMode, effectBits);
            /*
             * A program that failed to build comes back null: the driver refused it (the lit
             * variant is by far the biggest) or the context is gone. Lit, the sprite is drawn
             * unlit; with no program at all it is skipped rather than drawn with none.
             */
            if (!newShader && litMask) {
                newShader = this._shaderManager.getShader(drawMode, effectBits & ~litMask);
            }
            if (!newShader) continue;
            // Manually perform region check. Do not create functions inside a
            // loop.
            // The program actually in use is checked as well: a draw that threw part-way leaves
            // `_regionId` naming its program, and trusting that here (with `currentShader` still
            // null) made every later frame throw in setUniforms.
            if (this._regionId !== newShader || currentShader !== newShader) {
                this._doExitDrawRegion();
                this._regionId = newShader;

                currentShader = newShader;
                gl.useProgram(currentShader.program);
                twgl.setBuffersAndAttributes(gl, currentShader, this._bufferInfo);
                uploadedProjection = null;
            }
            // if drawable has its own project, use it.
            // Assigned directly rather than through Object.assign with an object literal: this runs
            // once per drawable per frame, so the literal was a throwaway object per sprite per frame.
            const drawableProjection = drawable.customizedProjection && drawMode !== 'straightAlpha' ?
                drawable.customizedProjection : projection;
            if (drawableProjection !== uploadedProjection) {
                uniforms.u_projectionMatrix = drawableProjection;
            }

            Object.assign(uniforms,
                drawable.skin.getUniforms(drawableScale),
                drawable.getUniforms());
            if (lit) {
                Object.assign(uniforms, this.lighting.uniformsFor(drawable));
            }

            // Apply extra uniforms after the Drawable's, to allow overwriting.
            if (opts.extraUniforms) {
                Object.assign(uniforms, opts.extraUniforms);
            }

            if (uniforms.u_skin) {
                this._setTextureMinMag(
                    uniforms.u_skin,
                    drawable.skin.useNearest(drawableScale, drawable) ? gl.NEAREST : gl.LINEAR
                );
            }

            twgl.setUniforms(currentShader, uniforms);
            if (Object.prototype.hasOwnProperty.call(uniforms, 'u_projectionMatrix')) {
                uploadedProjection = uniforms.u_projectionMatrix;
            }
            twgl.drawBufferInfo(gl, this._bufferInfo, gl.TRIANGLES);
            if (drawable.clipbox) {
                gl.disable(gl.SCISSOR_TEST);
            }
        }

        this._regionId = null;

        // Textures for sprites just off screen, made ahead with the time and room this frame has
        // left once everything on screen has what it needs.
        const queue = this._prefetchQueue;
        if (queue.length !== 0) {
            const scale = this._tileScratch.scale;
            for (let i = 0; i < queue.length && this.textureBudget.hasTimeLeft(); i += 3) {
                scale[0] = queue[i + 1];
                scale[1] = queue[i + 2];
                queue[i].prefetch(scale);
            }
            queue.length = 0;
        }
    }

    createImageFromTexture (gl, texture, width, height) {
        // Create a framebuffer backed by the texture
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

        // Read the contents of the framebuffer
        const data = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);

        gl.deleteFramebuffer(framebuffer);

        // Create a 2D canvas to store the result
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');

        // Copy the pixels to a 2D canvas
        const imageData = context.createImageData(width, height);
        imageData.data.set(data);
        context.putImageData(imageData, 0, 0);

        return canvas.toDataURL();
    }

    /**
     * Get the convex hull points for a particular Drawable.
     * To do this, calculate it based on the drawable's Silhouette.
     * @param {int} drawableID The Drawable IDs calculate convex hull for.
     * @return {Array<Array<number>>} points Convex hull points, as [[x, y], ...]
     */
    _getConvexHullPointsForDrawable (drawableID) {
        const drawable = this._allDrawables[drawableID];

        const [width, height] = drawable.skin.size;
        // No points in the hull if invisible or size is 0.
        if (!drawable.getVisible() || width === 0 || height === 0) {
            return [];
        }
        // 自己知道外形的皮肤（地图层就是一个矩形）直接给，不逐像素扫：地图有几千像素见方。
        if (typeof drawable.skin.getConvexHullPoints === 'function') {
            return drawable.skin.getConvexHullPoints();
        }

        drawable.updateCPURenderAttributes();

        // 同一张造型的克隆体共用一个凸包。凸包只取决于剪影像素和皮肤尺寸（没有改变形状的特效时），
        // 而剪影每次重做都是一份新的像素数组，所以拿数组本身当钥匙：上面那句 updateCPURenderAttributes
        // 可能刚按这个角色的大小换了一档剪影，换了就对不上、重扫，结果和各扫各的完全一样。
        // 只认 SVG 和位图造型：画笔、画布这些皮肤会原地改剪影像素。
        const skin = drawable.skin;
        const silhouette = skin._silhouette;
        const shareHull = drawable.enabledShapeEffects === 0 && silhouette &&
            (skin instanceof SVGSkin || skin instanceof BitmapSkin);
        if (shareHull) {
            const shared = skin._sharedHull;
            if (shared && shared.colorData === silhouette._colorData &&
                shared.silWidth === silhouette._width && shared.silHeight === silhouette._height &&
                shared.width === width && shared.height === height) {
                return shared.points;
            }
        }
        const points = this._scanConvexHull(drawable, width, height);
        if (shareHull) {
            skin._sharedHull = {
                colorData: silhouette._colorData,
                silWidth: silhouette._width,
                silHeight: silhouette._height,
                width,
                height,
                points
            };
        }
        return points;
    }

    /**
     * 逐行扫剪影求凸包（原来 _getConvexHullPointsForDrawable 的主体）。
     * @param {Drawable} drawable 已经 updateCPURenderAttributes 过的角色
     * @param {number} width 皮肤宽
     * @param {number} height 皮肤高
     * @return {Array<Array<number>>} 凸包点 [[x, y], ...]
     * @private
     */
    _scanConvexHull (drawable, width, height) {
        /**
         * Return the determinant of two vectors, the vector from A to B and the vector from A to C.
         *
         * The determinant is useful in this case to know if AC is counter-clockwise from AB.
         * A positive value means that AC is counter-clockwise from AB. A negative value means AC is clockwise from AB.
         *
         * @param {Float32Array} A A 2d vector in space.
         * @param {Float32Array} B A 2d vector in space.
         * @param {Float32Array} C A 2d vector in space.
         * @return {number} Greater than 0 if counter clockwise, less than if clockwise, 0 if all points are on a line.
         */
        const determinant = function (A, B, C) {
            // AB = B - A
            // AC = C - A
            // det (AB BC) = AB0 * AC1 - AB1 * AC0
            return (((B[0] - A[0]) * (C[1] - A[1])) - ((B[1] - A[1]) * (C[0] - A[0])));
        };

        // This algorithm for calculating the convex hull somewhat resembles the monotone chain algorithm.
        // The main difference is that instead of sorting the points by x-coordinate, and y-coordinate in case of ties,
        // it goes through them by y-coordinate in the outer loop and x-coordinate in the inner loop.
        // This gives us "left" and "right" hulls, whereas the monotone chain algorithm gives "top" and "bottom" hulls.
        // Adapted from https://github.com/LLK/scratch-flash/blob/dcbeeb59d44c3be911545dfe54d46a32404f8e69/src/scratch/ScratchCostume.as#L369-L413

        const leftHull = [];
        const rightHull = [];

        // While convex hull algorithms usually push and pop values from the list of hull points,
        // here, we keep indices for the "last" point in each array. Any points past these indices are ignored.
        // This is functionally equivalent to pushing and popping from a "stack" of hull points.
        let leftEndPointIndex = -1;
        let rightEndPointIndex = -1;

        const _pixelPos = twgl.v3.create();
        const _effectPos = twgl.v3.create();

        let currentPoint;

        // *Not* Scratch Space-- +y is bottom
        // Loop over all rows of pixels, starting at the top
        for (let y = 0; y < height; y++) {
            _pixelPos[1] = y / height;

            // We start at the leftmost point, then go rightwards until we hit an opaque pixel
            let x = 0;
            for (; x < width; x++) {
                _pixelPos[0] = x / width;
                EffectTransform.transformPoint(drawable, _pixelPos, _effectPos);
                if (drawable.skin.isTouchingLinear(_effectPos)) {
                    currentPoint = [x, y];
                    break;
                }
            }

            // If we managed to loop all the way through, there are no opaque pixels on this row. Go to the next one
            if (x >= width) {
                continue;
            }

            // Because leftEndPointIndex is initialized to -1, this is skipped for the first two rows.
            // It runs only when there are enough points in the left hull to make at least one line.
            // If appending the current point to the left hull makes a counter-clockwise turn,
            // we want to append the current point. Otherwise, we decrement the index of the "last" hull point until the
            // current point makes a counter-clockwise turn.
            // This decrementing has the same effect as popping from the point list, but is hopefully faster.
            while (leftEndPointIndex > 0) {
                if (determinant(leftHull[leftEndPointIndex], leftHull[leftEndPointIndex - 1], currentPoint) > 0) {
                    break;
                } else {
                    // leftHull.pop();
                    --leftEndPointIndex;
                }
            }

            // This has the same effect as pushing to the point list.
            // This "list head pointer" coding style leaves excess points dangling at the end of the list,
            // but that doesn't matter; we simply won't copy them over to the final hull.

            // leftHull.push(currentPoint);
            leftHull[++leftEndPointIndex] = currentPoint;

            // Now we repeat the process for the right side, looking leftwards for a pixel.
            for (x = width - 1; x >= 0; x--) {
                _pixelPos[0] = x / width;
                EffectTransform.transformPoint(drawable, _pixelPos, _effectPos);
                if (drawable.skin.isTouchingLinear(_effectPos)) {
                    currentPoint = [x, y];
                    break;
                }
            }

            // Because we're coming at this from the right, it goes clockwise this time.
            while (rightEndPointIndex > 0) {
                if (determinant(rightHull[rightEndPointIndex], rightHull[rightEndPointIndex - 1], currentPoint) < 0) {
                    break;
                } else {
                    --rightEndPointIndex;
                }
            }

            rightHull[++rightEndPointIndex] = currentPoint;
        }

        // Start off "hullPoints" with the left hull points.
        const hullPoints = leftHull;
        // This is where we get rid of those dangling extra points.
        hullPoints.length = leftEndPointIndex + 1;
        // Add points from the right side in reverse order so all points are ordered clockwise.
        for (let j = rightEndPointIndex; j >= 0; --j) {
            hullPoints.push(rightHull[j]);
        }

        // Simplify boundary points using hull.js.
        // TODO: Remove this; this algorithm already generates convex hulls.
        return hull(hullPoints, Infinity);
    }

    /**
     * Sample a "final" color from an array of drawables at a given scratch space.
     * Will blend any alpha values with the drawables "below" it.
     * @param {twgl.v3} vec Scratch Vector Space to sample
     * @param {Array<Drawables>} drawables A list of drawables with the "top most"
     *              drawable at index 0
     * @param {Uint8ClampedArray} dst The color3b space to store the answer in.
     * @return {Uint8ClampedArray} The dst vector with everything blended down.
     */
    static sampleColor3b (vec, drawables, dst) {
        dst = dst || new Uint8ClampedArray(3);
        dst.fill(0);
        let blendAlpha = 1;
        for (let index = 0; blendAlpha !== 0 && index < drawables.length; index++) {
            /*
            if (left > vec[0] || right < vec[0] ||
                bottom > vec[1] || top < vec[0]) {
                continue;
            }
            */
            Drawable.sampleColor4b(vec, drawables[index].drawable, __blendColor);
            // Equivalent to gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
            dst[0] += __blendColor[0] * blendAlpha;
            dst[1] += __blendColor[1] * blendAlpha;
            dst[2] += __blendColor[2] * blendAlpha;
            blendAlpha *= (1 - (__blendColor[3] / 255));
        }
        // Backdrop could be transparent, so we need to go to the "clear color" of the
        // draw scene (white) as a fallback if everything was alpha
        dst[0] += blendAlpha * 255;
        dst[1] += blendAlpha * 255;
        dst[2] += blendAlpha * 255;
        return dst;
    }

    /**
     * @callback RenderWebGL#snapshotCallback
     * @param {string} dataURI Data URI of the snapshot of the renderer
     */

    /**
     * @param {snapshotCallback} callback Function called in the next frame with the snapshot data
     */
    requestSnapshot (callback) {
        this.dirty = true;
        this._snapshotCallbacks.push(callback);
    }
}

// :3
RenderWebGL.prototype.canHazPixels = RenderWebGL.prototype.extractDrawableScreenSpace;

/**
 * Values for setUseGPU()
 * @enum {string}
 */
RenderWebGL.UseGpuModes = {
    /**
     * Heuristically decide whether to use the GPU path, the CPU path, or a dynamic mixture of the two.
     */
    Automatic: 'Automatic',

    /**
     * Always use the GPU path.
     */
    ForceGPU: 'ForceGPU',

    /**
     * Always use the CPU path.
     */
    ForceCPU: 'ForceCPU'
};

/**
 * Draw runs of sprites that share a costume in a single call. Off turns every batch back into one
 * draw per sprite, which is the behaviour to compare against if a project renders oddly.
 * @type {boolean}
 */
RenderWebGL.INSTANCING_ENABLED = true;

/**
 * 一批至少这么多个角色才先画不透明像素（见 _drawInstancedRun）：多一遍绘制、一次清深度、
 * 倒着传一份实例数据，角色少、叠得不多时不划算。
 * @type {number}
 */
RenderWebGL.EARLY_Z_MIN_SPRITES = 128;

/** 用不用造型图集（见 TextureAtlas.js），查问题时可以关掉对比 */
RenderWebGL.ATLAS_ENABLED = true;

/** 一遍里至少这么多角色才用图集：角色少的作品不建图集、不多占显存 */
RenderWebGL.ATLAS_MIN_SPRITES = 256;

/**
 * Shortest run worth batching. Below this the setup costs more than the calls it saves.
 * @type {number}
 */
RenderWebGL.INSTANCING_MIN_BATCH = 4;

/**
 * Skip sprites nowhere near the screen in the ordinary on-stage passes; see _cullTest. Off draws
 * every visible sprite, as before, for comparison.
 * @type {boolean}
 */
RenderWebGL.CULLING_ENABLED = true;

/**
 * The band around the screen, as a share of its width and height on each side, in which culled
 * sprites still have their textures made ahead of time.
 * @type {number}
 */
RenderWebGL.CULL_PREFETCH_MARGIN = 0.5;

/** Results of _cullTest. */
RenderWebGL.CULL_ON_SCREEN = 0;
RenderWebGL.CULL_NEAR = 1;
RenderWebGL.CULL_FAR = 2;

/** How often, in drawn frames, unused silhouettes are looked for; see SVGSkin.sweepSilhouettes. */
RenderWebGL.SILHOUETTE_SWEEP_FRAMES = 120;

/**
 * 空间网格（见 SpatialGrid）的总开关。关掉时所有「谁挨着谁」的问句走原来的线性路径，差分测试拿它当对照。
 * @type {boolean}
 */
RenderWebGL.SPATIAL_ENABLED = true;

/**
 * 候选不到这么多时不问网格：几十个候选线性过一遍比查格子还快。
 * @type {number}
 */
RenderWebGL.SPATIAL_MIN_CANDIDATES = 24;

/**
 * 「碰到角色」这类按候选表问的（`_candidatesTouching`）要不要也先问网格。默认关：
 * 子弹类场景实测（同一页面交替）比原来慢 15–20%——层 4 的缓存包围盒否决已经很便宜，
 * 而每次问之前要把这一帧动过的 drawable 落格、再查格子。差分测试打开它，结果逐项一致。
 * `pick` 不受它管（快约 3 倍）。
 * @type {boolean}
 */
RenderWebGL.SPATIAL_TOUCHING = false;

RenderWebGL.SpatialGrid = SpatialGrid;

/**
 * 没有后处理、光照时直接画进默认帧缓冲（见 _canDrawDirect）。关掉就和原来一样每帧先画进 fbo 再拷到屏幕，查问题时对比用。
 * @type {boolean}
 */
RenderWebGL.DIRECT_DRAW_ENABLED = true;

/**
 * 外面读过 `renderer.fbo` 之后，至少这么多帧照老路径画进 fbo。读它的扩展通常每帧都读，
 * 留几帧余量是为了隔帧读一次的也拿得到当帧画面。
 * @type {number}
 */
RenderWebGL.FBO_READ_GRACE_FRAMES = 30;

// 判断「方法被扩展换过没有」用的原函数（_canDrawDirect）。换过就退回老路径。
const OWN_DRAW_THESE = RenderWebGL.prototype._drawThese;
const OWN_EXEC_POST_PROCESSING = GandiShaderManager.prototype.execPostProcessingRender;
const OWN_SYNC = GandiShaderManager.prototype.sync;

/**
 * 碰撞检测的参考实现，挂在类上是为了浏览器里的差分探针够得着（页面里没法 require 任意模块）。
 * 测试专用。
 * @type {object}
 */
__stockSampleColor3b = RenderWebGL.sampleColor3b;

RenderWebGL.CollisionReference = CollisionReference;
// 给探针用：量位图内存、确认快路径真的走到了。产品代码不读它。
RenderWebGL.CollisionMask = CollisionMask;
// 同上，只给探针读：hits / misses / tooMany。
RenderWebGL.collisionMemoStats = __memoStats;

module.exports = RenderWebGL;
