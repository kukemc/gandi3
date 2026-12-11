// 按 id / drawable / 名字找角色的缓存（engine/target-lookup.js）：随机建删克隆体、改名、改 id、换场景、整张换表、
// 绕过 addTarget 直接改表，每一步都和原来的线性扫描逐项对照。
const Runtime = require('../../src/engine/runtime');
const Sprite = require('../../src/sprites/sprite');
const {findIndexByPath, resolveAlias} = require('../../src/util/folder-tree');

const {test} = require('tap');

const SHARED = '*';

// 固定种子的随机数，失败了能原样复现
const makeRandom = seed => {
    let s = seed;
    return () => {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        return (s >>> 0) / 4294967296;
    };
};

// ---- 原来的四个查找，逐字照抄（只把 this 换成 rt） ----

const live = rt => rt.targets;

const linearById = (rt, id) => live(rt).find(t => t.id === id);

const linearByDrawable = (rt, drawableID) => live(rt).find(t => t.drawableID === drawableID);

const linearExact = (rt, name) => {
    const sceneId = rt._sceneCtx ? rt._sceneCtx.id : null;
    for (const target of live(rt)) {
        if (target.isStage) continue;
        if (sceneId !== null && target.sceneId !== sceneId && target.sceneId !== SHARED) continue;
        if (target.sprite && target.sprite.name === name) return target;
    }
};

const linearByName = (rt, name) => {
    const exact = linearExact(rt, name);
    if (exact) return exact;
    const sceneId = rt._sceneCtx ? rt._sceneCtx.id : null;
    const targets = live(rt);
    const at = findIndexByPath(targets, name, target => {
        if (target.isStage || !target.isOriginal || !target.sprite) return null;
        if (sceneId !== null && target.sceneId !== sceneId && target.sceneId !== SHARED) return null;
        return target.sprite;
    });
    if (at !== -1) return targets[at];
    const fresh = resolveAlias(rt.treeAliases, 'sprite', null, name);
    if (fresh !== null && fresh !== name) return linearExact(rt, fresh);
};

// 假渲染器：只发 drawable 号
const installRenderer = rt => {
    let next = 1;
    rt.renderer = {
        createDrawable: () => next++,
        destroyDrawable: () => {},
        setDrawableOrder: () => 0,
        updateDrawablePosition: () => {},
        updateDrawableDirectionScale: () => {},
        updateDrawableVisible: () => {},
        updateDrawableSkinId: () => {},
        updateDrawableEffect: () => {},
        getFencedPositionOfDrawable: (id, p) => p,
        pick: () => -1,
        _allDrawables: []
    };
};

const NAMES = ['敌人', '玩家', 'A//子弹', 'B//子弹', '道具', 'Sprite1', 'x', ''];

const makeWorld = (random, withRenderer) => {
    const rt = new Runtime();
    rt.setCompilerOptions({enabled: false});
    if (withRenderer) installRenderer(rt);
    const stageSprite = new Sprite(null, rt);
    stageSprite.name = 'Stage';
    const stage = stageSprite.createClone('background');
    stage.isStage = true;
    rt.addTarget(stage);
    const originals = [];
    for (let i = 0; i < 6; i++) {
        const sprite = new Sprite(null, rt);
        sprite.name = NAMES[i % NAMES.length];
        const original = sprite.createClone();
        rt.addTarget(original);
        originals.push(original);
    }
    return {rt, stage, originals};
};

const checkAll = (t, rt, random, queries) => {
    const all = live(rt);
    const ids = all.map(x => x.id).concat(['nope', undefined, null]);
    const drawables = all.map(x => x.drawableID).concat([-1, 99999, null]);
    for (let q = 0; q < queries; q++) {
        const id = ids[Math.floor(random() * ids.length)];
        if (rt.getTargetById(id) !== linearById(rt, id)) {
            t.fail(`getTargetById(${id}) 与线性扫描不一致`);
            return false;
        }
        const d = drawables[Math.floor(random() * drawables.length)];
        if (rt.getTargetByDrawableId(d) !== linearByDrawable(rt, d)) {
            t.fail(`getTargetByDrawableId(${d}) 与线性扫描不一致`);
            return false;
        }
        const name = random() < 0.15 ? `没有${q}` : NAMES[Math.floor(random() * NAMES.length)];
        // 也拿短名问（'子弹' 是 A//子弹、B//子弹 的显示名，含糊；'A//子弹' 是路径）
        const asked = random() < 0.2 ? '子弹' : name;
        if (rt.getSpriteTargetByExactName(asked) !== linearExact(rt, asked)) {
            t.fail(`getSpriteTargetByExactName(${asked}) 与线性扫描不一致`);
            return false;
        }
        if (rt.getSpriteTargetByName(asked) !== linearByName(rt, asked)) {
            t.fail(`getSpriteTargetByName(${asked}) 与线性扫描不一致`);
            return false;
        }
    }
    return true;
};

const churn = (t, seed, withRenderer) => {
    const random = makeRandom(seed);
    const {rt, stage, originals} = makeWorld(random, withRenderer);
    const pick = arr => arr[Math.floor(random() * arr.length)];
    let ok = true;
    for (let step = 0; step < 3000 && ok; step++) {
        const r = random();
        const all = live(rt);
        if (r < 0.30) {
            // 建克隆体：makeClone + addTarget，和「克隆 [自己]」一样
            const source = pick(originals);
            const clone = source.makeClone();
            if (clone) rt.addTarget(clone);
        } else if (r < 0.50) {
            // 删克隆体（删掉的先记着，读 targets 时才滤掉）
            const clones = all.filter(x => !x.isOriginal);
            if (clones.length) {
                const victim = pick(clones);
                rt.disposeTarget(victim);
                victim.sprite.removeClone(victim);
            }
        } else if (r < 0.53) {
            // 改名（扩展、编辑器直接写 sprite.name）
            pick(originals).sprite.name = pick(NAMES);
        } else if (r < 0.55) {
            // 改 id（协作把新角色的 id 换成远端那个），或者两个互换；id 在一个 VM 里不重复
            const a = pick(all);
            if (random() < 0.5) {
                a.id = `id${step}`;
            } else {
                const b = pick(all);
                const tmp = a.id;
                a.id = b.id;
                b.id = tmp;
            }
        } else if (r < 0.58) {
            // 场景：执行期上下文、角色归属
            rt._sceneCtx = random() < 0.5 ? null : {id: pick(['s1', 's2'])};
            pick(originals).sceneId = pick(['s1', 's2']);
        } else if (r < 0.60) {
            // 跨场景角色（sceneSet 推导出 '*'）
            const o = pick(originals);
            o.sprite.sceneSet = o.sprite.sceneSet ? null : '*';
        } else if (r < 0.62) {
            // 整张换表（场景切换、拖动排序都这样）：随便打乱
            const list = all.slice();
            for (let i = list.length - 1; i > 0; i--) {
                const j = Math.floor(random() * (i + 1));
                const tmp = list[i];
                list[i] = list[j];
                list[j] = tmp;
            }
            rt.targets = list;
        } else if (r < 0.63) {
            // 绕过 addTarget 直接 push 一个进表（测试和老扩展会这样做）
            const sprite = new Sprite(null, rt);
            sprite.name = pick(NAMES);
            const extra = sprite.createClone();
            rt.targets.push(extra);
            originals.push(extra);
        } else if (r < 0.64 && withRenderer) {
            // 休眠 / 唤醒：drawable 换了
            const o = pick(all);
            if (o !== stage) {
                o.detachFromStage();
                if (random() < 0.7) o.attachToStage();
            }
        } else if (r < 0.65 && withRenderer) {
            // 外面直接写 drawableID：换成一个新号，或者两个角色互换（drawable 号由渲染器发，一个 VM 里不会重复，
            // 缓存的核对靠的就是这一条）
            const a = pick(all);
            if (random() < 0.5) {
                a.drawableID = 100000 + step;
            } else {
                const b = pick(all);
                const tmp = a.drawableID;
                a.drawableID = b.drawableID;
                b.drawableID = tmp;
            }
        } else if (r < 0.66) {
            // 别名表（版本 2 的老作品）
            rt.treeAliases = {sprite: {[pick(NAMES)]: pick(NAMES)}, costume: {}, sound: {}};
        } else if (r < 0.67) {
            // 删一个本体（删角色）
            const o = pick(originals.filter(x => live(rt).indexOf(x) !== -1));
            if (o && originals.length > 2) {
                rt.disposeTarget(o);
                originals.splice(originals.indexOf(o), 1);
            }
        }
        ok = checkAll(t, rt, random, 4);
    }
    if (ok) t.pass(`3000 步随机操作后，四个查找都与线性扫描逐次一致（${withRenderer ? '有' : '无'}渲染器）`);
};

test('查找缓存与线性扫描逐次一致：无渲染器', t => {
    churn(t, 20261210, false);
    t.end();
});

test('查找缓存与线性扫描逐次一致：有渲染器（drawable 表）', t => {
    churn(t, 7, true);
    churn(t, 123457, true);
    t.end();
});

test('同名克隆体排在本体前面（场景回场时拼接的次序）：仍按表的次序取第一个', t => {
    const rt = new Runtime();
    const sprite = new Sprite(null, rt);
    sprite.name = '敌人';
    const original = sprite.createClone();
    rt.addTarget(original);
    const clone = original.makeClone();
    rt.addTarget(clone);
    t.equal(rt.getSpriteTargetByExactName('敌人'), original);
    rt.targets = [clone, original];
    t.equal(rt.getSpriteTargetByExactName('敌人'), clone, '整张换表之后按新次序');
    t.equal(rt.getSpriteTargetByName('敌人'), clone);
    rt.disposeTarget(clone);
    t.equal(rt.getSpriteTargetByExactName('敌人'), original, '删掉的不算');
    t.end();
});

test('改名、删掉之后立刻查：不会拿到旧名字或已删的', t => {
    const rt = new Runtime();
    const a = new Sprite(null, rt);
    a.name = '甲';
    const ta = a.createClone();
    rt.addTarget(ta);
    t.equal(rt.getSpriteTargetByName('甲'), ta);
    a.name = '乙';
    t.equal(rt.getSpriteTargetByName('甲'), undefined, '改名后旧名字找不到');
    t.equal(rt.getSpriteTargetByName('乙'), ta, '新名字找得到');
    t.equal(rt.getTargetById(ta.id), ta);
    ta.id = 'remote';
    t.equal(rt.getTargetById('remote'), ta, '外面改了 id 也找得到');
    rt.disposeTarget(ta);
    t.equal(rt.getTargetById('remote'), undefined, '删掉之后找不到');
    t.equal(rt.getSpriteTargetByName('乙'), undefined);
    t.end();
});

test('insertAt 与 splice(i, 0, x) 逐项相同（含小数、NaN、负数、越界）', t => {
    const {insertAt} = require('../../src/util/ordered-array');
    const random = makeRandom(99);
    const indexes = () => {
        const r = random();
        if (r < 0.1) return NaN;
        if (r < 0.2) return Infinity;
        if (r < 0.3) return -Infinity;
        if (r < 0.4) return (random() * 40) - 20;
        return Math.floor(random() * 30) - 3;
    };
    let ok = true;
    for (let k = 0; k < 3000 && ok; k++) {
        const n = Math.floor(random() * 25);
        const a = [];
        for (let i = 0; i < n; i++) a.push({i});
        const b = a.slice();
        const x = {x: k};
        const at = indexes();
        a.splice(at, 0, x);
        insertAt(b, at, x);
        if (a.length !== b.length || a.some((v, i) => v !== b[i])) {
            t.fail(`insertAt(${n} 项, ${at}) 与 splice 不同`);
            ok = false;
        }
    }
    if (ok) t.pass('3000 次随机插入都一样');
    t.end();
});

test('图层：setExecutablePosition / moveExecutable 与原来的 splice 写法逐项相同', t => {
    // 原来的写法（indexOf + splice），逐字照抄
    const oldMove = (list, target, delta) => {
        const oldIndex = list.indexOf(target);
        if (oldIndex === -1) return -1;
        list.splice(oldIndex, 1);
        let newIndex = oldIndex + delta;
        if (newIndex > list.length) newIndex = list.length;
        if (newIndex <= 0) newIndex = (list.length > 0 && list[0].isStage) ? 1 : 0;
        list.splice(newIndex, 0, target);
        return newIndex;
    };
    const oldSet = (list, target, newIndex) => oldMove(list, target, newIndex - list.indexOf(target));
    const random = makeRandom(4242);
    const rt = new Runtime();
    let ok = true;
    for (let k = 0; k < 2000 && ok; k++) {
        const n = 1 + Math.floor(random() * 30);
        const items = [];
        for (let i = 0; i < n; i++) items.push({isStage: i === 0 && random() < 0.8, i});
        rt.executableTargets = items.slice();
        const ref = items.slice();
        const target = random() < 0.5 ? items[items.length - 1] : items[Math.floor(random() * n)];
        const r = random();
        const arg = r < 0.1 ? Infinity : r < 0.2 ? -Infinity : r < 0.3 ? (random() * 20) - 10 :
            Math.floor(random() * (n + 4)) - 2;
        let got;
        let want;
        if (random() < 0.5) {
            got = rt.setExecutablePosition(target, arg);
            want = oldSet(ref, target, arg);
        } else {
            got = rt.moveExecutable(target, arg);
            want = oldMove(ref, target, arg);
        }
        const list = rt.executableTargets;
        if (got !== want || list.length !== ref.length || list.some((v, i) => v !== ref[i])) {
            t.fail(`第 ${k} 次（${n} 项，参数 ${arg}）结果不同：返回 ${got} / ${want}`);
            ok = false;
        }
    }
    if (ok) t.pass('2000 次随机挪动都一样');
    t.end();
});

test('Sprite#name 仍是可枚举的自有属性，序列化和 Object.keys 看到的和原来一样', t => {
    const rt = new Runtime();
    const sprite = new Sprite(null, rt);
    sprite.name = 'Hero';
    t.ok(Object.prototype.hasOwnProperty.call(sprite, 'name'));
    t.ok(Object.keys(sprite).indexOf('name') !== -1);
    t.ok(Object.keys(sprite).indexOf('_name') === -1, '背后的字段不可枚举');
    t.equal(Object.assign({}, sprite).name, 'Hero');
    t.end();
});
