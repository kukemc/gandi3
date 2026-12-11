// 画笔层跟着镜头：画布几何按纹素取整（高清画笔的小数倍数下新旧画布共用一张纹素格，搬内容不重采样），
// 以及 syncPenViews 只看登记过的画笔层（不再按 drawable id 扫到历史最大值）。不需要 GL。
const tap = require('tap');

global.window = global.window || {};
global.document = global.document || {createElement: () => ({getContext: () => {}})};
global.performance = global.performance || {now: () => Date.now()};

const RenderWebGL = require('../../src/RenderWebGL.js');
const PenSkin = require('../../src/PenSkin.js');

const makeSkin = (native = [480, 360]) => {
    const skin = Object.create(PenSkin.prototype);
    skin._nativeSize = native;
    skin._maxTextureSize = 4096;
    return skin;
};

tap.test('镜头在原位：就是和舞台一样大的那张画布', t => {
    const skin = makeSkin();
    for (const q of [1, 1.7, 3.42, 4]) {
        const g = skin._viewGeometry(0, 0, 480, 360, q);
        t.same(g.size, [Math.round(480 * q), Math.round(360 * q)]);
        t.same(g.texel, [0, 0]);
        t.same(g.offset, [0, 0]);
        t.same(g.native, [480, 360]);
    }
    t.end();
});

tap.test('镜头挪开、缩放：画布边缘和中心都落在原位那张画布的纹素格上', t => {
    const skin = makeSkin();
    let seed = 7;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };
    for (let i = 0; i < 2000; i++) {
        const q = 1 + (rand() * 3);
        const zoom = 0.3 + (rand() * 3);
        const cx = (rand() - 0.5) * 2000;
        const cy = (rand() - 0.5) * 2000;
        const g = skin._viewGeometry(cx, cy, 480 / zoom, 360 / zoom, q);
        const homeW = Math.round(480 * q);
        const homeH = Math.round(360 * q);
        t.ok(Number.isInteger(g.texel[0]) && Number.isInteger(g.texel[1]), '中心是整纹素');
        // 画布左边缘（纹素）= 中心 − 宽/2，原位那张的左边缘 = −homeW/2；两者之差必须是整数
        const dl = (g.texel[0] - (g.size[0] / 2)) - (-homeW / 2);
        const db = (g.texel[1] - (g.size[1] / 2)) - (-homeH / 2);
        if (!Number.isInteger(dl) || !Number.isInteger(db)) {
            t.fail(`q=${q} 视野 (${cx}, ${cy}) 画布没对齐：${dl} ${db}`);
            break;
        }
        // 画布盖得住镜头看着的那一块（中心最多偏半个纹素）；超出纹理上限的压到上限，不算
        const needW = 480 / zoom * q;
        const needH = 360 / zoom * q;
        if (needW < 4095 && needH < 4095) {
            t.ok(g.size[0] + 1 >= needW && g.size[1] + 1 >= needH, '盖得住视野');
        }
        t.ok(Math.abs((g.offset[0] * q) - g.texel[0]) < 1e-9, '舞台单位的中心和纹素中心一致');
        t.ok(Math.abs((g.native[0] * q) - g.size[0]) < 1e-9, '舞台单位的宽和纹素宽一致');
    }
    t.end();
});

tap.test('超出纹理上限时压到上限，奇偶不变', t => {
    const skin = makeSkin();
    const g = skin._viewGeometry(10, 10, 480 * 20, 360 * 20, 1.7);
    t.ok(g.size[0] <= 4096 && g.size[1] <= 4096);
    t.equal(g.size[0] % 2, Math.round(480 * 1.7) % 2);
    t.equal(g.size[1] % 2, Math.round(360 * 1.7) % 2);
    t.end();
});

tap.test('syncPenViews 只看登记过的画笔层和穿着它的 drawable', t => {
    const r = Object.create(RenderWebGL.prototype);
    // 克隆来回建删 100000 次留下的空洞：以前每帧要扫这么长
    r._allDrawables = [];
    r._allDrawables[100000] = undefined;
    r._projection = [1 / 240, 0, 0, 0, 0, 1 / 180, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
    const calls = [];
    const skin = {_alteredDrawables: new Set(), setView: (...args) => calls.push(args)};
    r._penSkins = new Set([skin]);
    r.syncPenViews();
    t.equal(calls.length, 0, '没人穿着就不对镜头');
    skin._alteredDrawables.add({customizedProjection: null});
    r.syncPenViews();
    t.equal(calls.length, 1);
    t.same(calls[0].map(v => Math.round(v)), [0, 0, 480, 360]);
    t.end();
});
