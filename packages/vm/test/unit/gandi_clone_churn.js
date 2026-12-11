// 克隆体频繁建删（粒子特效）那一轮的改动：stopForTarget 走角色自己的线程表、
// 有序数组的两头找和靠前删、disposeTarget 换新数组。每条都和原来的做法逐项对照。
const Runtime = require('../../src/engine/runtime');
const Sprite = require('../../src/sprites/sprite');
const Thread = require('../../src/engine/thread');
const {indexOfFromEnds, removeAt} = require('../../src/util/ordered-array');

const {test} = require('tap');

// 按对象身份逐项比（t.same 会顺着 target 把整个 runtime 深比一遍，慢到分钟级）
const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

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

const makeRuntime = () => {
    const rt = new Runtime();
    rt.setCompilerOptions({enabled: false});
    const sprite = new Sprite(null, rt);
    for (const id of ['a', 'b', 'c']) {
        sprite.blocks.createBlock({id, opcode: 'motion_movesteps', topLevel: true, inputs: {}, fields: {}, next: null, parent: null});
    }
    const original = sprite.createClone();
    rt.addTarget(original);
    return {rt, sprite, original};
};

// 原来的 stopForTarget：逐条扫 runtime.threads，返回会被停掉的线程
const expectedStops = (rt, target, exception) => rt.threads.filter(th => th !== exception && th.target === target);

const checkBookkeeping = (t, rt) => {
    if (rt._listedCount !== rt.threads.length) {
        t.fail(`登记数 ${rt._listedCount} 与线程表 ${rt.threads.length} 对不上`);
        return false;
    }
    for (const th of rt.threads) {
        if (!th.listed || !th.target._threads || th.target._threads.indexOf(th) === -1) {
            t.fail('线程表里有一条没登记到它的角色上');
            return false;
        }
    }
    return true;
};

test('stopForTarget 只走角色自己的线程表，停掉的和逐条扫完全一样', t => {
    const random = makeRandom(20261109);
    const {rt, original} = makeRuntime();
    const targets = [original];
    for (let i = 0; i < 12; i++) {
        const clone = original.makeClone();
        rt.addTarget(clone);
        targets.push(clone);
    }
    const pick = arr => arr[Math.floor(random() * arr.length)];
    let checks = 0;
    for (let step = 0; step < 4000; step++) {
        const r = random();
        if (r < 0.35) {
            rt._pushThread(pick(['a', 'b', 'c']), pick(targets));
        } else if (r < 0.45 && rt.threads.length > 0) {
            rt._restartThread(pick(rt.threads));
        } else if (r < 0.55 && rt.threads.length > 0) {
            rt._stopThread(pick(rt.threads));
        } else if (r < 0.62) {
            rt.removeKilledThreads();
        } else if (r < 0.7 && rt.threads.length > 0) {
            // 跑完的线程由 sequencer 收走：照它的做法从表里摘掉
            const done = pick(rt.threads);
            done.status = Thread.STATUS_DONE;
            rt.threads = rt.threads.filter(th => {
                if (th.status !== Thread.STATUS_DONE) return true;
                rt._unlistThread(th);
                return false;
            });
        } else if (r < 0.71) {
            rt.stopAll();
            targets.length = 1;
            for (let i = 0; i < 12; i++) {
                const clone = original.makeClone();
                rt.addTarget(clone);
                targets.push(clone);
            }
        } else {
            const target = pick(targets);
            const exception = random() < 0.3 && rt.threads.length > 0 ? pick(rt.threads) : null;
            const before = new Map(rt.threads.map(th => [th, th.isKilled]));
            const want = new Set(expectedStops(rt, target, exception));
            rt.stopForTarget(target, exception);
            for (const [th, wasKilled] of before) {
                const shouldBeKilled = wasKilled || want.has(th);
                if (th.isKilled !== shouldBeKilled) {
                    t.fail(`第 ${step} 步：线程的停止状态不对（应为 ${shouldBeKilled}）`);
                    t.end();
                    return;
                }
            }
            checks++;
        }
        if (!checkBookkeeping(t, rt)) {
            t.end();
            return;
        }
    }
    t.ok(checks > 500, `对照了 ${checks} 次`);
    t.end();
});

test('有人绕过 _pushThread 往线程表里塞线程时，退回逐条扫', t => {
    const {rt, original} = makeRuntime();
    const clone = original.makeClone();
    rt.addTarget(clone);
    rt._pushThread('a', clone);
    const foreign = new Thread('b');
    foreign.target = clone;
    rt.threads.push(foreign);
    rt.stopForTarget(clone);
    t.ok(foreign.isKilled, '没登记的线程也停掉了');
    t.ok(rt.threads.every(th => th.isKilled), '登记过的也停掉了');
    t.end();
});

test('角色的线程表不会无限长：反复起线程、跑完，表长保持在活着的线程的两倍以内', t => {
    const {rt, original} = makeRuntime();
    for (let i = 0; i < 5000; i++) {
        rt._pushThread('a', original);
        rt._stopThread(rt.threads[rt.threads.length - 1]);
        rt.removeKilledThreads();
    }
    t.ok(original._threads.length <= 16, `表长 ${original._threads.length}`);
    t.equal(rt._listedCount, rt.threads.length);
    t.end();
});

test('indexOfFromEnds / removeAt 与 indexOf / splice 逐项一致', t => {
    const random = makeRandom(7);
    for (let round = 0; round < 300; round++) {
        const n = Math.floor(random() * 60);
        const objects = Array.from({length: n}, (_, i) => ({i}));
        const a = objects.slice();
        const b = objects.slice();
        for (let k = 0; k < n; k++) {
            const value = random() < 0.1 ? {} : a[Math.floor(random() * a.length)];
            const i = indexOfFromEnds(a, value);
            if (i !== b.indexOf(value)) {
                t.fail(`第 ${round} 轮：下标不对`);
                t.end();
                return;
            }
            if (i !== -1) {
                removeAt(a, i);
                b.splice(i, 1);
            }
            if (a.length !== b.length || a.some((x, j) => x !== b[j])) {
                t.fail(`第 ${round} 轮：删完之后次序不对`);
                t.end();
                return;
            }
        }
    }
    t.pass();
    t.end();
});

test('边遍历 runtime.targets 边删克隆体，一个都不会跳过', t => {
    const {rt, original} = makeRuntime();
    for (let i = 0; i < 20; i++) rt.addTarget(original.makeClone());
    // 社区扩展的「删除全部克隆体」常这么写：拿着 runtime.targets 边走边删
    rt.targets.forEach(target => {
        if (!target.isOriginal) rt.disposeTarget(target);
    });
    t.ok(sameItems(rt.targets, [original]), 'targets 只剩本体');
    t.ok(sameItems(rt.executableTargets, [original]), '执行序只剩本体');
    t.ok(sameItems(original.sprite.clones, [original]), '克隆表只剩本体');
    t.end();
});

test('删克隆体只记下来，读 runtime.targets 时一次换表：外面拿着的旧表不变，读到的新表和逐个换表一样', t => {
    const {rt, original} = makeRuntime();
    const clones = [];
    for (let i = 0; i < 10; i++) {
        const clone = original.makeClone();
        rt.addTarget(clone);
        clones.push(clone);
    }
    const held = rt.targets;
    const heldCopy = held.slice();
    rt.disposeTarget(clones[3]);
    rt.disposeTarget(clones[0]);
    rt.disposeTarget(clones[0]); // 删两次只算一次
    t.ok(sameItems(held, heldCopy), '手里的旧表一项没动');
    const expected = heldCopy.filter(c => c !== clones[3] && c !== clones[0]);
    const now = rt.targets;
    t.not(now, held, '换成了新表');
    t.ok(sameItems(now, expected), '新表里没有删掉的，次序不变');
    t.equal(rt.targets, now, '没有再删时不重复换表');
    // 按 id、名字、drawable 找角色的热路径不读 targets，也得跳过删掉的
    rt.disposeTarget(clones[5]);
    t.not(rt.getTargetById(clones[5].id), clones[5], '按 id 找不到删掉的克隆体');
    t.equal(rt.getTargetById(clones[6].id), clones[6], '没删的照样找得到');
    t.equal(rt.getSpriteTargetByName(original.sprite.name), original, '按名字找到的是本体');
    t.ok(sameItems(rt.targets, expected.filter(c => c !== clones[5])), '之后读到的表也对');
    t.end();
});

test('整张换表（runtime.targets = …）之后，删除照常生效', t => {
    const {rt, original} = makeRuntime();
    const a = original.makeClone();
    rt.addTarget(a);
    const b = original.makeClone();
    rt.addTarget(b);
    rt.disposeTarget(a);
    // 场景切换、移动角色次序都是这样整张赋值
    rt.targets = rt.targets.slice().reverse();
    t.ok(sameItems(rt.targets, [b, original]), '赋值后的表就是赋进去的那张');
    rt.disposeTarget(b);
    t.ok(sameItems(rt.targets, [original]), '赋值后再删也生效');
    // 绕过 addTarget 直接塞进表里的，也删得掉
    const c = original.makeClone();
    rt.targets.push(c);
    rt.disposeTarget(c);
    t.ok(sameItems(rt.targets, [original]), '直接 push 进去的也删得掉');
    t.end();
});

test('克隆体的槽模式变量和原来的做法逐项一样', t => {
    const NumericVariables = require('../../src/compiler/numeric-variables');
    const Variable = require('../../src/engine/variable');
    const {rt, original} = makeRuntime();
    const values = [0, 1.5, -3, '12', '-3.5', 'NaN'];
    values.forEach((value, i) => {
        const v = new Variable(`v${i}`, `v${i}`, Variable.SCALAR_TYPE, false, original.id);
        v.value = value;
        original.variables[v.id] = v;
        if (value !== 'NaN') NumericVariables.promote(v, rt);
    });
    const clone = original.makeClone();
    for (const id of Object.keys(original.variables)) {
        const a = original.variables[id];
        const b = clone.variables[id];
        t.not(a, b, `${id} 是新实例`);
        t.ok(b instanceof Variable, `${id} 还是 Variable`);
        t.same(Object.keys(b), Object.keys(a), `${id} 字段和字段顺序一样`);
        t.equal(b.value, a.value, `${id} 值一样（字符串原文保留）`);
        t.equal(Boolean(b._slot), Boolean(a._slot), `${id} 槽模式一样`);
        t.equal(b.targetId, clone.id, `${id} 归克隆体`);
        if (b._slot) {
            b.value = 7;
            t.equal(b._slot.v, 7, `${id} 写进槽里`);
            t.equal(a.value, values[Number(id.slice(1))], `${id} 本体的值不受影响`);
            b.value = 'abc';
            t.equal(b.value, 'abc', `${id} 写进非数字时退出槽模式，存原样`);
            t.equal(b._slot, null, `${id} 退出槽模式`);
        }
    }
    t.end();
});

test('删克隆体以后，执行序和克隆表保持原来的次序', t => {
    const {rt, original} = makeRuntime();
    const clones = [];
    for (let i = 0; i < 30; i++) {
        const clone = original.makeClone();
        rt.addTarget(clone);
        clone.goBehindOther(original);
        clones.push(clone);
    }
    const order = rt.executableTargets.slice();
    const spriteOrder = original.sprite.clones.slice();
    // 先删最早的几个（粒子的样子），再删中间和最后的
    for (const clone of [clones[0], clones[1], clones[15], clones[29], clones[2]]) {
        rt.disposeTarget(clone);
        order.splice(order.indexOf(clone), 1);
        spriteOrder.splice(spriteOrder.indexOf(clone), 1);
    }
    t.ok(sameItems(rt.executableTargets, order), '执行序的次序不变');
    t.ok(sameItems(original.sprite.clones, spriteOrder), '克隆表的次序不变');
    t.end();
});
