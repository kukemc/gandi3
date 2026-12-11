// 剪影局部更新（Silhouette#updateRegion）：随机改一块像素再局部修补，碰撞位图、膨胀位图和两座金字塔
// 必须和整张重建逐位相同；每张剪影自己的版本号只在自己更新时变。不需要 GL。
const tap = require('tap');

// Silhouette.update 认 ImageData；node 里没有，造一个够用的。
if (typeof global.ImageData === 'undefined') {
    global.ImageData = class ImageData {
        constructor (w, h) {
            this.width = w;
            this.height = h;
            this.data = new Uint8ClampedArray(w * h * 4);
        }
    };
}

const Silhouette = require('../../src/Silhouette');
const CollisionMask = require('../../src/CollisionMask');

let seed = 12345;
const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
};
const randInt = n => Math.floor(rand() * n);

/** 往数据里随机写一块：有时填实心、有时挖空、有时撒点，模拟画线、图章和清除。 */
const scribble = (data, W, H, x, y, w, h) => {
    const mode = randInt(3);
    for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) {
            const i = ((row * W) + col) * 4;
            let a;
            if (mode === 0) a = 255;
            else if (mode === 1) a = 0;
            else a = rand() < 0.3 ? randInt(256) : 0;
            data[i] = a; data[i + 1] = a >> 1; data[i + 2] = 0; data[i + 3] = a;
        }
    }
};

const planesEqual = (t, a, b, label) => {
    t.equal(a.w, b.w, `${label} 宽`);
    t.equal(a.h, b.h, `${label} 高`);
    t.equal(a.lw.length, b.lw.length, `${label} 金字塔层数`);
    for (let k = 0; k < a.lwords.length; k++) {
        const x = a.lwords[k];
        const y = b.lwords[k];
        let same = x.length === y.length;
        for (let i = 0; same && i < x.length; i++) if (x[i] !== y[i]) same = false;
        if (!same) {
            t.fail(`${label} 第 ${k} 层不同`);
            return false;
        }
    }
    return true;
};

tap.test('局部修补后的位图、膨胀位图、金字塔和整张重建逐位相同', t => {
    let bad = 0;
    for (let trial = 0; trial < 300; trial++) {
        const W = 1 + randInt(trial < 50 ? 40 : 300);
        const H = 1 + randInt(trial < 50 ? 40 : 200);
        const img = new ImageData(W, H);
        scribble(img.data, W, H, 0, 0, W, H);
        const sil = new Silhouette();
        sil.update(img, true);
        // 先把两种位图都建出来，局部修补才有东西可修
        CollisionMask.planeFor(sil, false);
        CollisionMask.planeFor(sil, true);
        for (let step = 0; step < 6; step++) {
            const w = 1 + randInt(W);
            const h = 1 + randInt(H);
            const x = randInt(W - w + 1);
            const y = randInt(H - h + 1);
            scribble(img.data, W, H, x, y, w, h);
            const before = sil._maskVersion;
            sil.updateRegion(x, y, w, h);
            if (sil._maskVersion === before) {
                t.fail('updateRegion 没推版本号');
                bad++;
            }
            const gotBase = CollisionMask.planeFor(sil, false);
            const gotDil = CollisionMask.planeFor(sil, true);
            // 参照：同一份数据整张重建
            const ref = new Silhouette();
            ref.update(img, true);
            const refBase = CollisionMask.planeFor(ref, false);
            const refDil = CollisionMask.planeFor(ref, true);
            if (!planesEqual(t, gotBase, refBase, `#${trial}.${step} base ${W}x${H} @${x},${y} ${w}x${h}`)) bad++;
            if (!planesEqual(t, gotDil, refDil, `#${trial}.${step} dilated ${W}x${H} @${x},${y} ${w}x${h}`)) bad++;
            if (bad > 5) break;
        }
        if (bad > 5) break;
    }
    t.equal(bad, 0);
    t.end();
});

tap.test('只先建了 0 层位图、膨胀位图还没建时局部修补，之后再建膨胀位图也对', t => {
    const W = 77;
    const H = 33;
    const img = new ImageData(W, H);
    scribble(img.data, W, H, 0, 0, W, H);
    const sil = new Silhouette();
    sil.update(img, true);
    CollisionMask.planeFor(sil, false);
    scribble(img.data, W, H, 10, 5, 20, 9);
    sil.updateRegion(10, 5, 20, 9);
    const ref = new Silhouette();
    ref.update(img, true);
    planesEqual(t, CollisionMask.planeFor(sil, true), CollisionMask.planeFor(ref, true), 'dilated');
    planesEqual(t, CollisionMask.planeFor(sil, false), CollisionMask.planeFor(ref, false), 'base');
    t.end();
});

tap.test('每张剪影的版本号只在自己更新时变', t => {
    const a = new Silhouette();
    const b = new Silhouette();
    a.update(new ImageData(4, 4), true);
    b.update(new ImageData(4, 4), true);
    const va = a._maskVersion;
    const vb = b._maskVersion;
    a.updateRegion(0, 0, 2, 2);
    t.not(a._maskVersion, va, 'a 变了');
    t.equal(b._maskVersion, vb, 'b 没变');
    b.update(new ImageData(4, 4), true);
    t.not(b._maskVersion, vb, 'b 整张更新也推版本');
    t.end();
});

tap.test('数组被换掉（扩展置空、换 _colorData）后局部更新不碰旧位图，取用时整张重建', t => {
    const W = 40;
    const H = 20;
    const img = new ImageData(W, H);
    scribble(img.data, W, H, 0, 0, W, H);
    const sil = new Silhouette();
    sil.update(img, true);
    CollisionMask.planeFor(sil, false);
    const other = new ImageData(W, H);
    scribble(other.data, W, H, 0, 0, W, H);
    sil._colorData = other.data;
    sil.updateRegion(0, 0, 5, 5);
    const ref = new Silhouette();
    ref.update(other, true);
    planesEqual(t, CollisionMask.planeFor(sil, false), CollisionMask.planeFor(ref, false), 'base');
    t.end();
});

tap.test('regionUpdatable：update / updateRegion / _getColor / colorAt* 被换过就不让局部更新', t => {
    const sil = new Silhouette();
    sil.update(new ImageData(2, 2), true);
    t.ok(CollisionMask.regionUpdatable(sil), '原装的预乘剪影可以');
    const plain = new Silhouette();
    plain.update(new ImageData(2, 2), false);
    t.notOk(CollisionMask.regionUpdatable(plain), '非预乘（不是画笔层读回来的）不行');
    const s2 = new Silhouette();
    s2.update(new ImageData(2, 2), true);
    s2.update = function (...args) {
        return Silhouette.prototype.update.apply(this, args);
    };
    t.notOk(CollisionMask.regionUpdatable(s2), '实例上换了 update');
    const s3 = new Silhouette();
    s3.update(new ImageData(2, 2), true);
    s3._getColor = () => {};
    t.notOk(CollisionMask.regionUpdatable(s3), '换了 _getColor');
    const s4 = new Silhouette();
    s4.update(new ImageData(2, 2), true);
    s4.colorAtNearest = (v, dst) => dst;
    t.notOk(CollisionMask.regionUpdatable(s4), '实例上覆盖了 colorAtNearest');
    t.end();
});
