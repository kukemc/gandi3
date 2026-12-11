// 空间网格（SpatialGrid）的差分测试：同一个随机场景上，网格路径和原来的线性路径逐次比对。
// 不需要 GL：皮肤是手搓的剪影，渲染器只用到管表、碰撞、点选那几组方法。
//
// 每一轮先随机改场景（移动、旋转、缩放、改形状 / 不改形状的特效、显隐、换造型、建删、改图层、
// 直接写 _drawList（物理 depth-sort 那样）、自定义投影、离屏组进出、扩展式地换掉 getFastBounds），
// 然后问一批：
//   - _candidatesTouching：网格开 / 关两次，候选 id、次序、相交矩形逐项相同；
//   - 网格给出的「附近」⊇ 线性 AABB 筛出来的（直接核对戳）；
//   - isTouchingDrawables：两条路径的布尔值相同；
//   - pick：和原来那份（filter + 稀疏数组 + for...in，抄在下面）给出同一个 id；
//   - 「碰到颜色」的候选：_touchingColorCandidateIDs 交给 _candidatesTouching 的结果和 _visibleDrawList 的相同。
const tap = require('tap');

global.window = global.window || {};
global.document = global.document || {createElement: () => ({getContext: () => {}})};
global.performance = global.performance || {now: () => Date.now()};

const RenderWebGL = require('../../src/RenderWebGL.js');
const LayerManager = require('../../src/LayerManager.js');
const RenderConstants = require('../../src/RenderConstants.js');
const Skin = require('../../src/Skin.js');
const PenSkin = require('../../src/PenSkin.js');
const Rectangle = require('../../src/Rectangle.js');
const SpatialGrid = require('../../src/SpatialGrid.js');
const twgl = require('twgl.js');

// 「碰到角色」走网格默认是关的（实测不划算），这里打开，让差分照样盖住那条路径
RenderWebGL.SPATIAL_TOUCHING = true;

/** 固定种子的随机数。 */
const makeRand = seed => () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
};

/** 手搓的造型：一个椭圆形的实心块，外面一圈透明。 */
class TestSkin extends Skin {
    constructor (id, w, h, rand) {
        super(id);
        this._size = [w, h];
        this._rotationCenter[0] = w * rand();
        this._rotationCenter[1] = h * rand();
        const sil = this._silhouette;
        const data = new Uint8ClampedArray(w * h * 4);
        const cx = w / 2;
        const cy = h / 2;
        const rx = (w / 2) * (0.4 + (0.6 * rand()));
        const ry = (h / 2) * (0.4 + (0.6 * rand()));
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const dx = (x - cx) / rx;
                const dy = (y - cy) / ry;
                if ((dx * dx) + (dy * dy) <= 1) {
                    const o = ((y * w) + x) * 4;
                    data[o] = 200;
                    data[o + 1] = 100;
                    data[o + 2] = 50;
                    data[o + 3] = 255;
                }
            }
        }
        sil._width = w;
        sil._height = h;
        sil._colorData = data;
        delete sil.colorAtNearest;
        delete sil.colorAtLinear;
        this._texture = {};
    }
    get size () {
        return this._size;
    }
    getTexture () {
        return this._texture;
    }
}

const makeRenderer = () => {
    const r = Object.create(RenderWebGL.prototype);
    r._allDrawables = [];
    r._allSkins = [];
    r._drawList = [];
    r._drawOrderIndex = [];
    r._skinHolds = new Map();
    r._offstage = new Map();
    r._createOffstage = null;
    r._sceneSkins = new Set();
    r._nextDrawableId = RenderConstants.ID_NONE + 1;
    r._groupOrdering = [];
    r._layerGroups = {};
    r.layerManager = new LayerManager(r);
    r.tilemap = {picking: false, _drawableDestroyed: () => {}};
    r.dirty = false;
    r._collisionFrame = 0;
    r._spatialGrid = null;
    r._sgNear = [];
    r._sgIdx = [];
    r._pickHits = new Int32Array(64);
    r._xLeft = -240;
    r._xRight = 240;
    r._yBottom = -180;
    r._yTop = 180;
    r._nativeSize = [480, 360];
    r._gl = {canvas: {clientWidth: 480, clientHeight: 360}};
    r.offscreenTouching = false;
    r._debugCanvas = null;
    r.setLayerGroupOrdering(['background', 'video', 'pen', 'sprite']);
    return r;
};

/**
 * 原来那份 pick（改之前的 RenderWebGL.pick 逐字抄来），当判据。
 * @returns {int} 点到的 id。
 */
const oldPick = (r, centerX, centerY, touchWidth, touchHeight, candidateIDs) => {
    const bounds = r.clientSpaceToScratchBounds(centerX, centerY, touchWidth, touchHeight);
    if (!Number.isFinite(bounds.left + bounds.right + bounds.bottom + bounds.top)) {
        return false;
    }
    candidateIDs = (candidateIDs || r._drawList).filter(id => {
        const drawable = r._allDrawables[id];
        if (drawable.getVisible() && drawable.getUniforms().u_ghost !== 0) {
            const drawableBounds = drawable.getFastBounds();
            const inRange = bounds.intersects(drawableBounds);
            if (!inRange) return false;
            if (drawable.skin instanceof PenSkin) return false;
            drawable.updateCPURenderAttributes();
            return true;
        }
        return false;
    });
    if (candidateIDs.length === 0) {
        return false;
    }
    const hits = [];
    const worldPos = twgl.v3.create(0, 0, 0);
    r.tilemap.picking = true;
    try {
        for (worldPos[1] = bounds.bottom; worldPos[1] <= bounds.top; worldPos[1]++) {
            for (worldPos[0] = bounds.left; worldPos[0] <= bounds.right; worldPos[0]++) {
                for (let d = candidateIDs.length - 1; d >= 0; d--) {
                    const id = candidateIDs[d];
                    const drawable = r._allDrawables[id];
                    if (drawable.isTouching(worldPos)) {
                        hits[id] = (hits[id] || 0) + 1;
                        break;
                    }
                }
            }
        }
    } finally {
        r.tilemap.picking = false;
    }
    hits[RenderConstants.ID_NONE] = 0;
    let hit = RenderConstants.ID_NONE;
    for (const hitID in hits) {
        if (Object.prototype.hasOwnProperty.call(hits, hitID) && (hits[hitID] > hits[hit])) {
            hit = hitID;
        }
    }
    return Number(hit);
};

/** 不走网格：把门槛抬到无穷大（不拆网格，增量状态照留着）。 */
const linear = fn => {
    const keep = RenderWebGL.SPATIAL_MIN_CANDIDATES;
    RenderWebGL.SPATIAL_MIN_CANDIDATES = Infinity;
    try {
        return fn();
    } finally {
        RenderWebGL.SPATIAL_MIN_CANDIDATES = keep;
    }
};

const summary = list => list.map(c => `${c.id}:${c.intersection.left},${c.intersection.right},${c.intersection.bottom},${c.intersection.top}`).join('|');

const runScenario = (t, seed, {count, rounds, queriesPerRound, offscreenTouching}) => {
    const rand = makeRand(seed);
    const r = makeRenderer();
    r.offscreenTouching = offscreenTouching;
    const skins = [];
    for (let i = 0; i < 12; i++) {
        const w = 4 + Math.floor(rand() * 60);
        const h = 4 + Math.floor(rand() * 60);
        skins.push(new TestSkin(i, w, h, rand));
    }
    // 一张很大的（铺满舞台、会进「总是检查」）
    skins.push(new TestSkin(99, 900, 700, rand));
    r.createOffstageGroup('B');
    const live = [];
    const spawn = () => {
        const id = r.createDrawable('sprite');
        const d = r._allDrawables[id];
        d.skin = skins[Math.floor(rand() * (skins.length - 1))];
        d.updatePosition([(rand() * 700) - 350, (rand() * 540) - 270]);
        d.updateDirection(rand() * 360);
        const s = 20 + (rand() * 200);
        d.updateScale([s, rand() < 0.2 ? -s : s]);
        live.push(id);
        return id;
    };
    for (let i = 0; i < count; i++) spawn();
    const pick1 = () => live[Math.floor(rand() * live.length)];
    const stats = {queries: 0, touches: 0, picks: 0, picked: 0, near: 0, linearCands: 0};
    let mismatches = 0;
    const patched = new Map();

    for (let round = 0; round < rounds; round++) {
        // ----------------------------------------------------- 改场景
        const edits = Math.floor(rand() * count * 0.6);
        for (let k = 0; k < edits; k++) {
            const id = pick1();
            const d = r._allDrawables[id];
            if (!d) continue;
            const op = rand();
            if (op < 0.4) {
                d.updatePosition([d._position[0] + ((rand() - 0.5) * 40), d._position[1] + ((rand() - 0.5) * 40)]);
            } else if (op < 0.5) {
                d.updateDirection(rand() * 360);
            } else if (op < 0.55) {
                const s = 10 + (rand() * 300);
                d.updateScale([s, s]);
            } else if (op < 0.6) {
                const names = ['whirl', 'fisheye', 'pixelate', 'mosaic', 'ghost', 'color', 'brightness'];
                const name = names[Math.floor(rand() * names.length)];
                d.updateEffect(name, rand() < 0.5 ? 0 : (rand() * 200) - 100);
            } else if (op < 0.68) {
                d.updateVisible(rand() < 0.7);
            } else if (op < 0.73) {
                d.skin = skins[Math.floor(rand() * skins.length)];
            } else if (op < 0.76) {
                d.updateRotationCenterOffset([(rand() - 0.5) * 60, (rand() - 0.5) * 60]);
            } else if (op < 0.79) {
                // 凸包：getBounds 会给它算上，之后 getFastBounds 走紧包围盒
                if (d._offstageKey === null) r.getBounds(id);
            } else if (op < 0.81) {
                d.customizedProjection = d.customizedProjection ? null : twgl.m4.ortho(-480, 480, -360, 360, -1, 1);
            } else if (op < 0.84) {
                r.setDrawableOrder(id, Math.floor(rand() * live.length), 'sprite');
            } else if (op < 0.86) {
                if (d._offstageKey === null) r.moveDrawableOffstage(id, 'B');
                else r.moveDrawableOnstage(id);
            } else if (op < 0.88) {
                // 扩展式地换掉包围盒方法（物理软体那样），包围盒跟着外部数据走、不经过任何代次
                if (patched.has(id)) {
                    // 物理软体解绑时把皮肤换回去（skin 设值器 → 代次 +1），这里照做
                    delete d.getFastBounds;
                    d._collisionGen++;
                    patched.delete(id);
                } else {
                    const box = {dx: (rand() - 0.5) * 200, dy: (rand() - 0.5) * 200};
                    patched.set(id, box);
                    d.getFastBounds = function (result) {
                        result = result || new Rectangle();
                        const b = Object.getPrototypeOf(this).getAABB.call(this, result);
                        b.left += box.dx;
                        b.right += box.dx;
                        b.bottom += box.dy;
                        b.top += box.dy;
                        return b;
                    };
                }
            } else if (op < 0.9) {
                const p = patched.get(id);
                if (p) {
                    p.dx = (rand() - 0.5) * 300;
                    p.dy = (rand() - 0.5) * 300;
                }
            } else if (op < 0.95) {
                // 删一个、建一个（克隆体来来去去）
                const at = live.indexOf(id);
                live.splice(at, 1);
                patched.delete(id);
                r.destroyDrawable(id, 'sprite');
                spawn();
            } else {
                // 物理 depth-sort：直接对调 _drawList 里的两格
                const list = r._drawList;
                const a = Math.floor(rand() * list.length);
                const b = Math.floor(rand() * list.length);
                const tmp = list[a];
                list[a] = list[b];
                list[b] = tmp;
            }
        }
        // 每一轮算一帧（网格每帧对一次账）
        r._collisionFrame++;

        // ----------------------------------------------------- 问
        for (let q = 0; q < queriesPerRound; q++) {
            const self = pick1();
            if (!r._allDrawables[self]) continue;
            // 候选表：主绘制表、某个随机子集（混着删掉的 id、离屏的、重复的）
            let cands;
            const kind = rand();
            if (kind < 0.4) {
                cands = r._drawList;
            } else {
                cands = [];
                const n = 24 + Math.floor(rand() * live.length);
                for (let i = 0; i < n; i++) cands.push(rand() < 0.02 ? 100000 + i : pick1());
            }
            const a = linear(() => summary(r._candidatesTouching(self, cands)));
            const b = summary(r._candidatesTouching(self, cands));
            stats.queries++;
            if (a !== b) {
                mismatches++;
                if (mismatches < 5) t.fail(`_candidatesTouching 不一致 seed=${seed} round=${round} self=${self}\n${a}\n${b}`);
            }
            // 网格的「附近」⊇ 线性 AABB 结果：每一个线性筛出来的候选，网格都不能否决
            if (r._spatialGrid && cands.length >= RenderWebGL.SPATIAL_MIN_CANDIDATES) {
                const bounds = r._touchingBounds(self);
                if (bounds) {
                    const stamp = r._spatialGrid.mark(bounds.left, bounds.right, bounds.bottom, bounds.top, null);
                    const lin = linear(() => r._candidatesTouching(self, cands));
                    stats.linearCands += lin.length;
                    for (const c of lin) {
                        const d = c.drawable;
                        // 第 4 层缓存作数的那些网格不管（见 _candidatesTouching）
                        const cached = d._collisionBoundsGen === d._collisionGen && d._collisionBoundsHull === d._transformedHullPoints;
                        if (!cached && r._spatialFar(d, stamp)) {
                            mismatches++;
                            if (mismatches < 5) t.fail(`网格漏了 ${c.id} seed=${seed} round=${round}`);
                        }
                    }
                }
            }
            if (q % 3 === 0) {
                r._allDrawables[self]._touchMemo = null;
                const x = linear(() => r.isTouchingDrawables(self, cands));
                r._allDrawables[self]._touchMemo = null;
                const y = r.isTouchingDrawables(self, cands);
                stats.touches++;
                if (x !== y) {
                    mismatches++;
                    if (mismatches < 5) t.fail(`isTouchingDrawables 不一致 seed=${seed} round=${round} self=${self}`);
                }
                // 碰到颜色的候选
                const c1 = summary(linear(() => r._candidatesTouching(self, r._visibleDrawList)));
                const c2 = summary(r._candidatesTouching(self, r._touchingColorCandidateIDs(self)));
                if (c1 !== c2) {
                    mismatches++;
                    if (mismatches < 5) t.fail(`碰到颜色的候选不一致 seed=${seed} round=${round} self=${self}`);
                }
            }
            // 点选：随机点、随机触摸大小
            const px = rand() * 480;
            const py = rand() * 360;
            const tw = rand() < 0.5 ? 1 : 1 + Math.floor(rand() * 5);
            const p0 = oldPick(r, px, py, tw, tw);
            const p1 = r.pick(px, py, tw, tw);
            stats.picks++;
            if (p0 !== false && p0 !== RenderConstants.ID_NONE) stats.picked++;
            if (p0 !== p1) {
                mismatches++;
                if (mismatches < 5) t.fail(`pick 不一致 seed=${seed} round=${round} (${px},${py},${tw}) ${p0} vs ${p1}`);
            }
            if (q % 7 === 0) {
                // 显式给候选表的点选（编辑器 F3 那种），含重复 id
                const list = r._drawList.filter(() => rand() < 0.5);
                if (list.length > 2) list.push(list[0]);
                const e0 = oldPick(r, px, py, 3, 3, list);
                const e1 = r.pick(px, py, 3, 3, list);
                if (e0 !== e1) {
                    mismatches++;
                    if (mismatches < 5) t.fail(`pick(候选表) 不一致 seed=${seed} round=${round} ${e0} vs ${e1}`);
                }
            }
        }
    }
    const g = r._spatialGrid;
    if (g) stats.near = g.stats.near;
    t.equal(mismatches, 0, `seed=${seed} 全部一致：${JSON.stringify(stats)}`);
    return stats;
};

tap.test('随机场景：网格路径与线性路径逐次一致（舞台内）', t => {
    runScenario(t, 1, {count: 1500, rounds: 30, queriesPerRound: 200, offscreenTouching: false});
    runScenario(t, 2, {count: 400, rounds: 60, queriesPerRound: 150, offscreenTouching: false});
    t.end();
});

tap.test('随机场景：网格路径与线性路径逐次一致（舞台外也算，镜头类扩展）', t => {
    runScenario(t, 3, {count: 1200, rounds: 30, queriesPerRound: 200, offscreenTouching: true});
    t.end();
});

tap.test('克隆体很多：几千个、来回建删，网格账目不乱', t => {
    runScenario(t, 4, {count: 3000, rounds: 12, queriesPerRound: 300, offscreenTouching: false});
    t.end();
});

tap.test('离屏组里的不进主网格，pick 看不见', t => {
    const rand = makeRand(7);
    const r = makeRenderer();
    const skin = new TestSkin(0, 40, 40, rand);
    skin._rotationCenter[0] = 20;
    skin._rotationCenter[1] = 20;
    const ids = [];
    for (let i = 0; i < 30; i++) {
        const id = r.createDrawable('sprite');
        r._allDrawables[id].skin = skin;
        r._allDrawables[id].updatePosition([1000 + i, 1000]);
        ids.push(id);
    }
    r.createOffstageGroup('B');
    const off = ids[5];
    r._allDrawables[off].updatePosition([0, 0]);
    r.moveDrawableOffstage(off, 'B');
    t.equal(r.pick(240, 180), oldPick(r, 240, 180), '离屏的点不到（和原来一样，没有候选时答 false）');
    t.notOk(r.pick(240, 180) === off);
    const grid = r._spatialGrid;
    t.ok(grid, '网格建了');
    t.equal(grid.modeOf(r._allDrawables[off]), 'off');
    r.moveDrawableOnstage(off);
    t.equal(r.pick(240, 180), off, '放回来就点得到');
    t.equal(grid.modeOf(r._allDrawables[off]), 'grid');
    t.end();
});

tap.test('开关关掉：网格拆掉，结果照旧', t => {
    const rand = makeRand(9);
    const r = makeRenderer();
    const skin = new TestSkin(0, 30, 30, rand);
    for (let i = 0; i < 40; i++) {
        const id = r.createDrawable('sprite');
        r._allDrawables[id].skin = skin;
        r._allDrawables[id].updatePosition([(rand() * 400) - 200, (rand() * 300) - 150]);
    }
    const before = r.pick(240, 180, 3, 3);
    t.ok(r._spatialGrid, '网格建了');
    RenderWebGL.SPATIAL_ENABLED = false;
    try {
        t.equal(r.pick(240, 180, 3, 3), before);
        t.equal(r._spatialGrid, null, '关掉后拆了');
    } finally {
        RenderWebGL.SPATIAL_ENABLED = true;
    }
    t.end();
});

tap.test('SpatialGrid 的反向索引：大量进出格子后每个桶里的条目都在它记的位置上', t => {
    const rand = makeRand(11);
    const r = makeRenderer();
    const skin = new TestSkin(0, 20, 20, rand);
    const ids = [];
    for (let i = 0; i < 500; i++) {
        const id = r.createDrawable('sprite');
        r._allDrawables[id].skin = skin;
        ids.push(id);
    }
    r.pick(1, 1);
    const grid = r._spatialGrid;
    for (let round = 0; round < 50; round++) {
        for (const id of ids) {
            const d = r._allDrawables[id];
            d.updatePosition([(rand() * 2000) - 1000, (rand() * 2000) - 1000]);
            d.updateScale([20 + (rand() * 800), 100]);
        }
        grid.sync();
    }
    let bad = 0;
    for (const e of grid.entries) {
        if (!e || e.mode !== SpatialGrid.MODE_GRID) continue;
        let k = 0;
        for (let cy = e.cy0; cy <= e.cy1; cy++) {
            for (let cx = e.cx0; cx <= e.cx1; cx++) {
                const h = (Math.imul(cx, 0x9E3779B1) ^ Math.imul(cy, 0x85EBCA77)) >>> (32 - 12);
                if (grid.items[h][e.pos[k]] !== e.handle || grid.kidx[h][e.pos[k]] !== k) bad++;
                k++;
            }
        }
    }
    t.equal(bad, 0);
    t.end();
});
