// 线程调度那一轮的改动：「线程还在表里吗」O(1)（Thread._ti + Runtime.hasThread）、扩展 hat 的并发计数走角色自己的线程名单、
// 边沿 hat 在线程外求条件、触发了才建线程。每条都和原来的做法逐项对照。
const Runtime = require('../../src/engine/runtime');
const Sprite = require('../../src/sprites/sprite');
const Thread = require('../../src/engine/thread');
const makeTestVM = require('../fixtures/make-test-vm');

const {test} = require('tap');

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
    return {rt, original};
};

test('hasThread 与 threads.indexOf 逐次一致：建、重启、停、压缩、停止全部、外面直接改表', t => {
    const random = makeRandom(20261210);
    const {rt, original} = makeRuntime();
    const targets = [original];
    for (let i = 0; i < 6; i++) {
        const clone = original.makeClone();
        rt.addTarget(clone);
        targets.push(clone);
    }
    const pick = arr => arr[Math.floor(random() * arr.length)];
    // 问过的线程都留着（包括早就不在表里的），每一步之后全部问一遍
    const seen = [];
    let mismatches = 0;
    let checks = 0;
    for (let step = 0; step < 3000; step++) {
        const r = random();
        if (r < 0.3) {
            seen.push(rt._pushThread(pick(['a', 'b', 'c']), pick(targets)));
        } else if (r < 0.4 && rt.threads.length > 0) {
            seen.push(rt._restartThread(pick(rt.threads)));
        } else if (r < 0.5 && rt.threads.length > 0) {
            rt._stopThread(pick(rt.threads));
        } else if (r < 0.6) {
            rt.removeKilledThreads();
        } else if (r < 0.66 && rt.threads.length > 0) {
            // 像调度器那样：做完的标成 DONE，再走一遍压缩
            pick(rt.threads).status = Thread.STATUS_DONE;
            rt.sequencer.stepThreads();
        } else if (r < 0.7) {
            // 外面自己 new 一条直接 push 进表（扩展这么干过）
            const th = new Thread('a');
            th.target = pick(targets);
            th.blockContainer = th.target.blocks;
            th.initStack('a');
            rt.threads.push(th);
            seen.push(th);
        } else if (r < 0.74 && rt.threads.length > 1) {
            // 外面 splice 掉一条
            rt.threads.splice(Math.floor(random() * rt.threads.length), 1);
        } else if (r < 0.76 && rt.threads.length > 0) {
            // 外面原地换掉一格
            const th = new Thread('b');
            th.target = pick(targets);
            th.blockContainer = th.target.blocks;
            th.initStack('b');
            rt.threads[Math.floor(random() * rt.threads.length)] = th;
            seen.push(th);
        } else if (r < 0.77) {
            rt.stopAll();
        } else if (r < 0.78) {
            // 外面整张换表
            rt.threads = rt.threads.slice().reverse();
        }
        for (const th of seen) {
            checks++;
            if (rt.hasThread(th) !== (rt.threads.indexOf(th) !== -1)) mismatches++;
        }
        if (seen.length > 200) seen.splice(0, seen.length - 200);
    }
    t.equal(mismatches, 0, `问了 ${checks} 次，全部和 indexOf 一样`);
    t.ok(checks > 100000);
    t.end();
});

test('isActiveThread / isWaitingThread 的结果不变：做完了没压缩的仍算在表里，被重启替换掉的旧线程不算', t => {
    const {rt, original} = makeRuntime();
    const a = rt._pushThread('a', original);
    t.ok(rt.isActiveThread(a));
    a.status = Thread.STATUS_DONE;
    t.ok(rt.hasThread(a), '做完了还在表里');
    t.notOk(rt.isActiveThread(a));
    t.ok(rt.isWaitingThread(a));
    const b = rt._pushThread('b', original);
    const b2 = rt._restartThread(b);
    t.notOk(rt.hasThread(b), '被替换掉的旧线程不在表里');
    t.ok(rt.hasThread(b2));
    t.equal(rt.threads.indexOf(b2), b2._ti, '新线程接过旧线程的下标');
    t.notOk(rt.hasThread(null));
    t.end();
});

// 原来的扩展 hat 并发计数：扫线程表前 startingLength 项
const oldAtCapacity = (rt, target, topBlock, startingLength) => {
    let count = 0;
    for (let j = 0; j < startingLength; j++) {
        const th = rt.threads[j];
        if (th.target === target && th.topBlock === topBlock && !th.stackClick && th.status !== Thread.STATUS_DONE) {
            if (rt.runtimeOptions.hatsConcurrency <= ++count) return true;
        }
    }
    return false;
};

test('扩展 hat 的并发计数走角色自己的线程名单，结果和扫整张表一样', t => {
    const random = makeRandom(7);
    const {rt, original} = makeRuntime();
    const targets = [original];
    for (let i = 0; i < 5; i++) {
        const clone = original.makeClone();
        rt.addTarget(clone);
        targets.push(clone);
    }
    const pick = arr => arr[Math.floor(random() * arr.length)];
    let mismatches = 0;
    let checks = 0;
    for (let step = 0; step < 2000; step++) {
        rt.runtimeOptions.hatsConcurrency = 1 + Math.floor(random() * 3);
        const r = random();
        if (r < 0.4) {
            rt._pushThread(pick(['a', 'b', 'c']), pick(targets), {stackClick: random() < 0.2});
        } else if (r < 0.5 && rt.threads.length > 0) {
            rt._restartThread(pick(rt.threads));
        } else if (r < 0.6 && rt.threads.length > 0) {
            rt._stopThread(pick(rt.threads));
        } else if (r < 0.7) {
            rt.removeKilledThreads();
        } else if (r < 0.8 && rt.threads.length > 0) {
            pick(rt.threads).status = Thread.STATUS_DONE;
        }
        const startingLength = Math.floor(random() * (rt.threads.length + 1));
        for (const target of targets) {
            for (const top of ['a', 'b', 'c']) {
                checks++;
                if (rt._hatAtCapacity(target, top, startingLength) !== oldAtCapacity(rt, target, top, startingLength)) mismatches++;
            }
        }
    }
    t.equal(mismatches, 0, `比了 ${checks} 次`);
    t.end();
});

// 一个角色挂着「当计时器 > 0.1」和「当 x 坐标 > 0」两顶边沿帽子
const edgeProject = () => {
    const B = (opcode, extra) => Object.assign({opcode, next: null, parent: null, inputs: {}, fields: {}, shadow: false, topLevel: false}, extra);
    const blocks = {
        h1: B('event_whengreaterthan', {topLevel: true, x: 0, y: 0, inputs: {VALUE: [1, [4, '0.1']]},
            fields: {WHENGREATERTHANMENU: ['TIMER', null]}, next: 'c1'}),
        c1: B('data_changevariableby', {parent: 'h1', inputs: {VALUE: [1, [4, '1']]}, fields: {VARIABLE: ['hits', 'vh']}, next: 'w1'}),
        w1: B('control_wait', {parent: 'c1', inputs: {DURATION: [1, [4, '0']]}}),
        h2: B('event_whentrue', {topLevel: true, x: 0, y: 300, inputs: {CONDITION: [2, 'g2']}, next: 'c2'}),
        g2: B('operator_gt', {parent: 'h2', inputs: {OPERAND1: [3, 'xp', [10, '']], OPERAND2: [1, [4, '0']]}}),
        xp: B('motion_xposition', {parent: 'g2'}),
        c2: B('data_changevariableby', {parent: 'h2', inputs: {VALUE: [1, [4, '1']]}, fields: {VARIABLE: ['rises', 'vr']}})
    };
    return {
        targets: [
            {isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, currentCostume: 0,
                costumes: [{assetId: 'cd21514d0531fdffb22204e0ec5ed84a', name: 'b', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
                    dataFormat: 'svg', rotationCenterX: 240, rotationCenterY: 180}], sounds: [], layerOrder: 0, volume: 100},
            {isStage: false, name: 'S', variables: {vh: ['hits', 0], vr: ['rises', 0]}, lists: {}, broadcasts: {}, blocks,
                currentCostume: 0, costumes: [{assetId: 'cd21514d0531fdffb22204e0ec5ed84a', name: 'c',
                    md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg', dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0}],
                sounds: [], layerOrder: 1, x: -10, y: 0, size: 100, direction: 90, visible: true, draggable: false, rotationStyle: 'all around', volume: 100}
        ],
        monitors: [],
        extensions: [],
        meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
    };
};

const runEdge = async compiled => {
    const vm = makeTestVM();
    vm.setCompilerOptions({enabled: compiled});
    await vm.loadProject(JSON.stringify(edgeProject()));
    const rt = vm.runtime;
    rt.currentStepTime = 1000 / 30;
    const sprite = rt.targets.find(t => !t.isStage);
    let pushed = 0;
    const push = rt._pushThread;
    rt._pushThread = function (...args) {
        pushed++;
        return push.apply(this, args);
    };
    const value = name => Object.values(sprite.variables).find(v => v.name === name).value;
    return {vm, rt, sprite, value, pushed: () => pushed};
};

test('边沿 hat（编译）：条件在线程外求，没触发不建线程；上升沿只起一次；脚本体在跑时不求值', async t => {
    const {rt, sprite, value, pushed} = await runEdge(true);
    rt._step();
    rt._step();
    // 第一帧编译时各建一条线程跑 hat（还没有条件函数），之后就只求值不建线程
    const before = pushed();
    for (let i = 0; i < 5; i++) rt._step();
    t.equal(pushed(), before, 'x < 0 时 5 帧一条线程都没建');
    t.equal(value('rises'), 0);
    t.ok(rt._nonMonitorThreadCount > 0, '有边沿 hat 在轮询，作品仍算在运行（和原来每帧一条线程时一样）');
    sprite.setXY(20, 0);
    rt._step();
    t.equal(value('rises'), 1, '上升沿起一次');
    rt._step();
    rt._step();
    t.equal(value('rises'), 1, '一直为真不再起');
    sprite.setXY(-20, 0);
    rt._step();
    sprite.setXY(20, 0);
    rt._step();
    t.equal(value('rises'), 2, '再一次上升沿');
    t.equal(sprite._edgeActivatedHatValues.h2, true, '边沿旧值照常记');
    t.end();
});

test('边沿 hat：编译与解释、轮询开与关，逐帧变量一样', async t => {
    const trace = async (compiled, polling) => {
        Runtime.edgeHatPolling = polling;
        try {
            const {vm, rt, sprite, value} = await runEdge(compiled);
            vm.greenFlag();
            const out = [];
            let clock = 0;
            rt.ioDevices.clock._projectTimer.nowObj = {now: () => clock};
            rt.ioDevices.clock.resetProjectTimer();
            for (let f = 0; f < 30; f++) {
                clock += 1000 / 30;
                sprite.setXY(f % 7 < 3 ? 10 : -10, 0);
                rt._step();
                out.push([value('hits'), value('rises'), rt.threads.length]);
            }
            return out;
        } finally {
            Runtime.edgeHatPolling = true;
        }
    };
    const base = await trace(true, false);
    t.same(await trace(true, true), base, '编译：轮询开 = 关');
    t.same(await trace(false, true), base, '解释和编译一样');
    t.ok(base[base.length - 1][1] > 2, '这段确实触发了好几次');
    t.end();
});

test('startHats 被外面换掉时边沿 hat 交回 startHats，包它的人照样看得到每一次', async t => {
    const {rt} = await runEdge(true);
    const seen = [];
    const own = rt.startHats;
    rt.startHats = function (opcode, ...rest) {
        seen.push(opcode);
        return own.call(this, opcode, ...rest);
    };
    rt._step();
    t.ok(seen.includes('event_whentrue') && seen.includes('event_whengreaterthan'));
    t.end();
});
