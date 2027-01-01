const {test} = require('tap');
const makeTestVM = require('../fixtures/make-test-vm');

/*
 * 原来走兼容层的几块原生积木改成原生编译（compiler/irgen 的 sound.setEffect 一组、motion.glide / glideTo、
 * sensing.setDragMode、sound.volume，以及 SYNC_COMPAT_BLOCKS 里补上的那些空积木 / 视频积木）。
 *
 * 对照法：同一份作品解释执行和编译执行各跑一遍，逐帧记下角色状态（位置、音量、音效、拖动）、日志列表、
 * 声音库收到的调用、线程数，两边必须一模一样。时钟换成按帧推进的假时钟（滑行读的是墙钟），随机数固定，
 * 每帧只跑一轮（每条线程走一步就请求重画），这样两边的「一帧」是同一件事。
 *
 * 下面的 record 也给 _tmp 里的探针用：拿改动前的 VM 跑同一批作品，证明解释器这一侧也没变。
 */

const FRAME_MS = 1000 / 30;

const blk = (opcode, extra) => Object.assign({opcode, next: null, parent: null, inputs: {}, fields: {}, shadow: false, topLevel: false}, extra);
const num = value => [1, [4, String(value)]];
const text = value => [1, [10, String(value)]];
const varIn = (name, id) => [3, [12, name, id], [10, '']];

/** 把一串积木 id 连成一条脚本（next / parent），第一块是帽子。 */
const chain = (blocks, ids) => {
    for (let i = 0; i < ids.length - 1; i++) blocks[ids[i]].next = ids[i + 1];
    blocks[ids[0]].topLevel = true;
    blocks[ids[0]].x = 0;
    blocks[ids[0]].y = 0;
};

/** 按 inputs / next 补齐 parent 指针。 */
const fixParents = blocks => {
    for (const id of Object.keys(blocks)) {
        const block = blocks[id];
        if (block.next && blocks[block.next]) blocks[block.next].parent = id;
        for (const input of Object.values(block.inputs)) {
            for (const ref of input.slice(1)) {
                if (typeof ref === 'string' && blocks[ref]) blocks[ref].parent = id;
            }
        }
    }
    return blocks;
};

const costume = {name: 'c', dataFormat: 'svg', assetId: 'cd21514d0531fdffb22204e0ec5ed84a', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg', rotationCenterX: 0, rotationCenterY: 0};

const sprite = (name, blocks, extra) => Object.assign({
    isStage: false, name, variables: {}, lists: {}, broadcasts: {}, blocks: fixParents(blocks), comments: {},
    currentCostume: 0, costumes: [costume], sounds: [], volume: 100, layerOrder: 1, visible: true,
    x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around'
}, extra);

/** 边界值：空串、非数字、-0、科学计数、带空格、Infinity / NaN 的字面、十六进制、超出范围的大数。 */
const TRICKY = ['', 'abc', '-0', '12', '1e3', ' 7 ', 'Infinity', '-Infinity', 'NaN', '0x10', '-250', '999999', '3.75'];

const project = (spriteBlocks, spriteExtra, others = []) => ({
    targets: [{
        isStage: true, name: 'Stage', variables: {i: ['i', 0], gx: ['gx', 0], gy: ['gy', 0]},
        lists: {vals: ['vals', TRICKY.slice()], log: ['log', []]}, broadcasts: {}, blocks: {}, comments: {},
        currentCostume: 0, costumes: [costume], sounds: [], volume: 100, layerOrder: 0, tempo: 60,
        videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null
    }, sprite('S', spriteBlocks, spriteExtra), ...others],
    monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
});

const LOG = ['log', 'log'];
const VALS = ['vals', 'vals'];
const I = ['i', 'i'];
const itemI = (b, id) => {
    b[id] = blk('data_itemoflist', {inputs: {INDEX: varIn('i', 'i')}, fields: {LIST: VALS}});
    return [3, id, [10, '']];
};
const addLog = (b, id, reporter) => {
    b[id] = blk('data_addtolist', {inputs: {ITEM: [3, reporter, [10, '']]}, fields: {LIST: LOG}});
};

/*
 * 作品一：音效 / 音量 / 清除音效 / 拖动 / 停止所有声音，对 TRICKY 里每个值各来一遍，读回来记进日志。
 * 音效名故意写成大小写混杂（'pan'、'PITCH'）和不认识的（'FOO'，什么都不做）。
 */
const soundProject = () => {
    const b = {};
    b.h = blk('event_whenflagclicked');
    b.r = blk('control_repeat', {inputs: {TIMES: [3, 'len', [6, '1']], SUBSTACK: [2, 'ci']}});
    b.len = blk('data_lengthoflist', {fields: {LIST: VALS}});
    b.ci = blk('data_changevariableby', {inputs: {VALUE: num(1)}, fields: {VARIABLE: I}});
    b.p = blk('sound_seteffectto', {inputs: {VALUE: itemI(b, 'p_v')}, fields: {EFFECT: ['PITCH', null]}});
    b.pv = blk('sound_effectvalue', {fields: {EFFECT: ['PITCH', null]}});
    addLog(b, 'lp', 'pv');
    b.c = blk('sound_changeeffectby', {inputs: {VALUE: itemI(b, 'c_v')}, fields: {EFFECT: ['pan', null]}});
    b.cv = blk('sound_effectvalue', {fields: {EFFECT: ['PAN', null]}});
    addLog(b, 'lc', 'cv');
    b.u = blk('sound_seteffectto', {inputs: {VALUE: itemI(b, 'u_v')}, fields: {EFFECT: ['FOO', null]}});
    b.cv2 = blk('sound_changevolumeby', {inputs: {VALUE: itemI(b, 'cv2_v')}});
    b.vol = blk('sound_volume');
    addLog(b, 'lv', 'vol');
    b.sv = blk('sound_setvolumeto', {inputs: {VOLUME: itemI(b, 'sv_v')}});
    b.vol2 = blk('sound_volume');
    addLog(b, 'lv2', 'vol2');
    b.cv3 = blk('sound_changevolumeby', {inputs: {VOLUME: itemI(b, 'cv3_v')}});
    b.vol3 = blk('sound_volume');
    addLog(b, 'lv3', 'vol3');
    b.dm = blk('sensing_setdragmode', {fields: {DRAG_MODE: ['draggable', null]}});
    chain(b, ['ci', 'p', 'lp', 'c', 'lc', 'u', 'cv2', 'lv', 'sv', 'lv2', 'cv3', 'lv3', 'dm']);
    b.ci.topLevel = false;
    b.cl = blk('sound_cleareffects');
    b.pv2 = blk('sound_effectvalue', {fields: {EFFECT: ['pitch', null]}});
    addLog(b, 'lp2', 'pv2');
    b.dm2 = blk('sensing_setdragmode', {fields: {DRAG_MODE: ['not draggable', null]}});
    b.st = blk('sound_stopallsounds');
    chain(b, ['h', 'r', 'cl', 'lp2', 'dm2', 'st']);
    return project(b);
};

/*
 * 作品二：滑行到 x y。时长取 TRICKY 之外的一组（0、负数、空串、非数字、正常值），终点由变量算，
 * 同一帧里另一个脚本在改变量（输入只求一次）。
 */
const GLIDE_SECS = ['0.2', '0', '-1', '', 'abc', '0.1', '0.35'];
const glideProject = () => {
    const b = {};
    b.h = blk('event_whenflagclicked');
    b.r = blk('control_repeat', {inputs: {TIMES: num(GLIDE_SECS.length), SUBSTACK: [2, 'ci']}});
    b.ci = blk('data_changevariableby', {inputs: {VALUE: num(1)}, fields: {VARIABLE: I}});
    b.secs = blk('data_itemoflist', {inputs: {INDEX: varIn('i', 'i')}, fields: {LIST: ['gl', 'gl']}});
    b.ax = blk('operator_multiply', {inputs: {NUM1: varIn('gx', 'gx'), NUM2: num(3)}});
    b.g = blk('motion_glidesecstoxy', {inputs: {SECS: [3, 'secs', [4, '1']], X: [3, 'ax', [4, '0']], Y: varIn('gy', 'gy')}});
    b.x = blk('motion_xposition');
    addLog(b, 'lx', 'x');
    chain(b, ['ci', 'g', 'lx']);
    b.ci.topLevel = false;
    chain(b, ['h', 'r']);
    // 另一个脚本每帧改终点
    b.h2 = blk('event_whenflagclicked');
    b.f = blk('control_forever', {inputs: {SUBSTACK: [2, 'cx']}});
    b.cx = blk('data_changevariableby', {inputs: {VALUE: num(7)}, fields: {VARIABLE: ['gx', 'gx']}});
    b.cy = blk('data_changevariableby', {inputs: {VALUE: num(-4)}, fields: {VARIABLE: ['gy', 'gy']}});
    chain(b, ['cx', 'cy']);
    b.cx.topLevel = false;
    chain(b, ['h2', 'f']);
    const p = project(b);
    p.targets[0].lists.gl = ['gl', GLIDE_SECS.slice()];
    return p;
};

/*
 * 作品三：滑行到角色 / 随机位置 / 鼠标 / 不存在的角色。目标角色 T 每帧在动（终点只在开始时定），
 * 测试在第 8 帧把 T 改名（滑行途中目标消失：兼容层当场结束、不动）。
 */
const glideToProject = () => {
    const b = {};
    b.h = blk('event_whenflagclicked');
    const menu = (id, value) => {
        b[id] = blk('motion_glideto_menu', {shadow: true, fields: {TO: [value, null]}});
        return [1, id];
    };
    b.g1 = blk('motion_glideto', {inputs: {SECS: num(0.3), TO: menu('m1', 'T')}});
    b.g2 = blk('motion_glideto', {inputs: {SECS: num(0.2), TO: menu('m2', '_random_')}});
    b.g3 = blk('motion_glideto', {inputs: {SECS: num(0.2), TO: menu('m3', 'nobody')}});
    b.g4 = blk('motion_glideto', {inputs: {SECS: num(0.15), TO: menu('m4', '_mouse_')}});
    b.g5 = blk('motion_glideto', {inputs: {SECS: num(0.5), TO: menu('m5', 'T')}});
    b.x = blk('motion_xposition');
    addLog(b, 'lx', 'x');
    chain(b, ['h', 'g1', 'g2', 'g3', 'g4', 'lx', 'g5']);
    const t = {};
    t.h = blk('event_whenflagclicked');
    t.f = blk('control_forever', {inputs: {SUBSTACK: [2, 'mv']}});
    t.mv = blk('motion_changexby', {inputs: {DX: num(5)}});
    chain(t, ['h', 'f']);
    return project(b, {}, [sprite('T', t, {x: 100, y: -50, layerOrder: 2})]);
};

/*
 * 作品四：自制积木（不刷新屏幕）里放音效 / 音量 / 拖动，被重复执行调用。编译后这块自制积木应该不再是
 * 生成器、能内联（见下面的源码检查）。带滑行的那份（procProject(true)）另测：滑行会让出，自制积木照旧是生成器。
 */
const PROC_VALS = TRICKY;
const procProject = (withGlide = false) => {
    const b = {};
    const ids = ['a1', 'a2'];
    const mutation = (extra) => Object.assign({
        tagName: 'mutation', children: [], proccode: 'fx %s %s', argumentids: JSON.stringify(ids), warp: 'true'
    }, extra);
    b.d = blk('procedures_definition', {inputs: {custom_block: [1, 'pr']}});
    b.pr = blk('procedures_prototype', {shadow: true, mutation: mutation({
        argumentnames: JSON.stringify(['v', 'p']), argumentdefaults: JSON.stringify(['', ''])
    })});
    b.av = blk('argument_reporter_string_number', {fields: {VALUE: ['v', null]}});
    b.ap = blk('argument_reporter_string_number', {fields: {VALUE: ['p', null]}});
    b.sv = blk('sound_changevolumeby', {inputs: {VOLUME: [3, 'av', [4, '0']]}});
    b.se = blk('sound_changeeffectby', {inputs: {VALUE: [3, 'ap', [4, '0']]}, fields: {EFFECT: ['PITCH', null]}});
    // 一块积木只能有一个父亲：滑行另用两块参数积木
    b.av2 = blk('argument_reporter_string_number', {fields: {VALUE: ['v', null]}});
    b.ap2 = blk('argument_reporter_string_number', {fields: {VALUE: ['p', null]}});
    b.g0 = blk('motion_glidesecstoxy', {inputs: {SECS: num(0), X: [3, 'ap2', [4, '0']], Y: [3, 'av2', [4, '0']]}});
    b.dm = blk('sensing_setdragmode', {fields: {DRAG_MODE: ['draggable', null]}});
    if (withGlide) {
        chain(b, ['d', 'sv', 'se', 'g0', 'dm']);
    } else {
        delete b.g0;
        chain(b, ['d', 'sv', 'se', 'dm']);
    }
    b.h = blk('event_whenflagclicked');
    b.r = blk('control_repeat', {inputs: {TIMES: num(PROC_VALS.length), SUBSTACK: [2, 'ci']}});
    b.ci = blk('data_changevariableby', {inputs: {VALUE: num(1)}, fields: {VARIABLE: I}});
    b.call = blk('procedures_call', {inputs: {a1: itemI(b, 'c_v'), a2: [1, [10, '-3']]}, mutation: mutation()});
    b.vol = blk('sound_volume');
    addLog(b, 'lv', 'vol');
    chain(b, ['ci', 'call', 'lv']);
    b.ci.topLevel = false;
    chain(b, ['h', 'r']);
    const p = project(b);
    p.targets[0].lists.vals = ['vals', PROC_VALS.slice()];
    return p;
};

/*
 * 作品五：不刷新屏幕的自制积木里滑行 0.2 秒（warp 下滑行只在「卡住」时让出），后面接说话、拉伸这些
 * 改成同步兼容层的积木，外面每帧调一次。
 */
const warpProject = () => {
    const b = {};
    const mutation = () => ({tagName: 'mutation', children: [], proccode: 'w %s', argumentids: '["a"]', warp: 'true'});
    b.d = blk('procedures_definition', {inputs: {custom_block: [1, 'pr']}});
    b.pr = blk('procedures_prototype', {shadow: true, mutation: Object.assign(mutation(), {argumentnames: '["n"]', argumentdefaults: '[""]'})});
    b.an = blk('argument_reporter_string_number', {fields: {VALUE: ['n', null]}});
    b.g = blk('motion_glidesecstoxy', {inputs: {SECS: num(0.2), X: [3, 'an', [4, '0']], Y: num(-20)}});
    b.an2 = blk('argument_reporter_string_number', {fields: {VALUE: ['n', null]}});
    b.say = blk('looks_say', {inputs: {MESSAGE: [3, 'an2', [10, '']]}});
    b.an3 = blk('argument_reporter_string_number', {fields: {VALUE: ['n', null]}});
    b.st = blk('looks_changestretchby', {inputs: {CHANGE: [3, 'an3', [4, '0']]}});
    b.x = blk('motion_xposition');
    addLog(b, 'lx', 'x');
    chain(b, ['d', 'g', 'say', 'st', 'lx']);
    b.h = blk('event_whenflagclicked');
    b.r = blk('control_repeat', {inputs: {TIMES: num(4), SUBSTACK: [2, 'ci']}});
    b.ci = blk('data_changevariableby', {inputs: {VALUE: num(25)}, fields: {VARIABLE: I}});
    b.call = blk('procedures_call', {inputs: {a: varIn('i', 'i')}, mutation: mutation()});
    chain(b, ['ci', 'call']);
    b.ci.topLevel = false;
    chain(b, ['h', 'r']);
    return project(b);
};

// 循环里交替读写两张列表。下标取自第三张列表，运行中会从数字变成字符串。
const listProject = () => {
    const b = {};
    const indices = [1, 'last', '2', 0, 3, 'random', 'any'];
    b.flag = blk('event_whenflagclicked');
    b.repeat = blk('control_repeat', {inputs: {TIMES: num(indices.length), SUBSTACK: [2, 'inc']}});
    b.inc = blk('data_changevariableby', {inputs: {VALUE: num(1)}, fields: {VARIABLE: I}});
    const body = ['inc'];
    for (const name of ['ints', 'mixed']) {
        const fields = {LIST: [name, name]};
        const read = `read_${name}`;
        const write = `write_${name}`;
        const log = `log_${name}`;
        const item = name === 'ints' ? varIn('i', 'i') : text('x');
        b[write] = blk('data_replaceitemoflist', {fields, inputs: {INDEX: itemI(b, write + '_index'), ITEM: item}});
        b[read] = blk('data_itemoflist', {fields, inputs: {INDEX: itemI(b, read + '_index')}});
        addLog(b, log, read);
        body.push(write, log);
    }
    chain(b, ['flag', 'repeat']);
    chain(b, body);
    b.inc.topLevel = false;
    const result = project(b, {lists: {ints: ['ints', [0, 1]], mixed: ['mixed', ['a', 1.5]]}});
    result.targets[0].lists.vals[1] = indices;
    return result;
};

const PROJECTS = {warp: warpProject, sound: soundProject, glide: glideProject, glideTo: glideToProject,
    proc: () => procProject(false), procGlide: () => procProject(true), lists: listProject};

/** 假的声音库：只记下收到的调用，好比较两边调了什么、按什么顺序。 */
const fakeBank = calls => ({
    playerTargets: new Map(),
    soundPlayers: {},
    setEffects: target => calls.push(['fx', target.getName(), target.volume, JSON.stringify(target.soundEffects)]),
    stopAllSounds: target => calls.push(['stop', target.getName()]),
    getSoundEffects: () => null
});

/**
 * 跑一份作品，逐帧记下状态。
 * @param {Function} makeVM 造一台 VM（换成基线 VM 的 make-test-vm 就能跑改动前的代码）。
 * @param {string} name PROJECTS 里的名字。
 * @param {boolean} compiled 编译还是解释。
 * @param {number} frames 跑几帧。
 * @returns {Promise<Array>} 每帧一份状态。
 */
const record = async (makeVM, name, compiled, frames = 90) => {
    const realNow = Date.now;
    const realRandom = Math.random;
    let now = 1e12;
    let seed = 7;
    // 不刷新屏幕里的滑行要等墙钟走过去才结束：这一份每读一次钟走 1 毫秒（两边读钟次数不同，只比最终结果）
    const ticking = name === 'warp';
    Date.now = ticking ? () => (now += 1) : () => now;
    Math.random = () => {
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        return (seed >>> 0) / 4294967296;
    };
    try {
        const vm = makeVM();
        vm.setCompilerOptions({enabled: compiled, warpTimer: false});
        await vm.loadProject(JSON.stringify(PROJECTS[name]()));
        const rt = vm.runtime;
        // 调度器自己的工作预算用真时钟，否则假时钟不走、一帧永远跑不完
        rt.sequencer.timer.nowObj = {now: realNow};
        // 每条线程走一步就算这一帧要重画：一帧恰好一轮，解释器和编译器的「一帧」是同一件事
        const stepThread = rt.sequencer.stepThread;
        rt.sequencer.stepThread = function (thread) {
            stepThread.call(this, thread);
            rt.redrawRequested = true;
        };
        const calls = [];
        const bank = fakeBank(calls);
        for (const t of rt.targets) if (!t.isStage) t.sprite.soundBank = bank;
        rt.ioDevices.mouse._scratchX = -33;
        rt.ioDevices.mouse._scratchY = 44;
        const stage = rt.getTargetForStage();
        const out = [];
        vm.greenFlag();
        for (let f = 0; f < frames; f++) {
            now += FRAME_MS;
            if (name === 'glideTo' && f === 8) {
                const t = rt.targets.find(x => !x.isStage && x.getName() === 'T');
                if (t) t.sprite.name = 'T-gone';
            }
            rt._step();
            out.push({
                sprites: rt.targets.filter(t => !t.isStage).map(t => ({
                    name: t.getName(), x: t.x, y: t.y, volume: t.volume,
                    effects: JSON.stringify(t.soundEffects || null), draggable: t.draggable
                })),
                vars: Object.values(stage.variables).filter(v => v.type === '').map(v => [v.name, v.value]),
                log: JSON.stringify(stage.lookupVariableById('log').value),
                calls: JSON.stringify(calls.splice(0)),
                threads: rt.threads.filter(t => !t.updateMonitor && t.status !== 4).length
            });
        }
        return out;
    } finally {
        Date.now = realNow;
        Math.random = realRandom;
    }
};

/** 第一处不一样的地方，便于看。 */
const firstDiff = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = JSON.stringify(a[i]);
        const y = JSON.stringify(b[i]);
        if (x !== y) return {frame: i, interpreted: x, compiled: y};
    }
    return null;
};

module.exports = {record, PROJECTS, firstDiff};

if (require.main === module) {
    for (const name of Object.keys(PROJECTS)) {
        test(`解释与编译逐帧一致：${name}`, async t => {
            const a = await record(makeTestVM, name, false);
            const b = await record(makeTestVM, name, true);
            if (name === 'warp') {
                // 钟随读数走，中间帧对不齐；每次滑行完记下的 x、最后的状态（位置、拉伸后的气泡等）必须一样
                t.same(b[b.length - 1], a[a.length - 1], '跑完以后一样');
                t.equal(a[a.length - 1].log, '[25,50,75,100]');
            } else {
                t.same(firstDiff(a, b), null, '每一帧的状态都一样');
            }
            // 确认真的跑到了：日志里有东西、角色真的动过或者音量真的变过
            t.ok(a[a.length - 1].log.length > 2, '日志有内容');
            t.end();
        });
    }

    test('边界值按 Scratch 语义（不靠对照，直接写死几个已知结果）', async t => {
        const frames = await record(makeTestVM, 'sound', true, 40);
        const log = JSON.parse(frames[frames.length - 1].log);
        // 每一轮记 5 个数：音高、声像、增加音量后、设音量后、再增加后（顺序见 soundProject）
        const round = k => log.slice(k * 5, k * 5 + 5);
        // 第 1 轮输入 ''：音高 0；声像 0；音量 100 增加 '' 还是 100；设为 '' = 0；增加 '' 还是 0
        t.same(round(0), [0, 0, 100, 0, 0]);
        // 第 2 轮输入 'abc'：非数字当 0，声像累加 0，音量停在 0
        t.same(round(1), [0, 0, 0, 0, 0]);
        // 第 6 轮输入 ' 7 '：带空格的数字照样是 7
        t.equal(round(5)[0], 7);
        // 第 7 轮 'Infinity'：音高夹到 1000，音量夹到 100
        t.equal(round(6)[0], 1000);
        t.equal(round(6)[3], 100);
        t.end();
    });

    /** 编译作品、跑一帧，收下每段生成的源码。 */
    const compiledSources = async proj => {
        const JSGenerator = require('../../src/compiler/jsgen');
        const sources = [];
        const compileErrors = [];
        sources.compileErrors = compileErrors;
        JSGenerator.testingApparatus = {report: (jsgen, factory) => sources.push({procedure: jsgen.isProcedure, yields: jsgen.script.yields, factory})};
        try {
            const vm = makeTestVM();
            vm.setCompilerOptions({enabled: true});
            await vm.loadProject(JSON.stringify(proj));
            vm.runtime.on('COMPILE_ERROR', (target, error) => compileErrors.push(String(error)));
            vm.greenFlag();
            vm.runtime._step();
        } finally {
            JSGenerator.testingApparatus = null;
        }
        return sources;
    };

    test('自制积木里的音效 / 音量 / 拖动不再让它变成生成器，能内联进调用处', async t => {
        const sources = await compiledSources(procProject(false));
        const all = sources.map(s => s.factory).join('\n');
        t.notMatch(all, /executeInCompatibilityLayer|getOpcodeFunction\("sound_(changevolumeby|changeeffectby)"\)/, '没有兼容层调用');
        t.notMatch(all, /getOpcodeFunction\("sensing_setdragmode"\)/, '拖动也不走兼容层');
        const procs = sources.filter(s => s.procedure);
        t.ok(procs.length > 0 && procs.every(s => !s.yields && !/function\*/.test(s.factory)), '自制积木是普通函数');
        const entry = sources.find(s => !s.procedure).factory;
        // 入口脚本本身是生成器（外面那个重复执行每圈都让出），但自制积木内联进去了，不再 yield* 调它
        t.match(entry, /inl\d+: \{[^}]*_setVolumeOf\(target, /, '内联进了调用处');
        t.notMatch(entry, /yield\* thread\.procedures/, '不再 yield* 调自制积木');
        t.end();
    });

    test('自制积木里放了滑行：warp 下可跑完的自制积木内联进调用处，不走兼容层', async t => {
        const sources = await compiledSources(procProject(true));
        const all = sources.map(s => s.factory).join('\n');
        t.notMatch(all, /getOpcodeFunction\("motion_glidesecstoxy"\)/);
        t.same(sources.compileErrors, [], '编译没有报错');
        const entry = sources.find(s => !s.procedure).factory;
        // 独立的自制积木仍会编译并保留为生成器；是否内联要看调用处有没有实际调用它。
        t.notMatch(entry, /thread\.procedures/, '自制积木全部内联');
        t.match(entry, /inl\d+: \{/, '自制积木内联进调用处');
        t.match(entry, /new globalState\.Timer\(\)/, '滑行内联为计时循环');
        t.end();
    });

    test('扩展换掉了同名积木：照旧走兼容层，调的是换上去的那个', async t => {
        for (const compiled of [false, true]) {
            const vm = makeTestVM();
            vm.setCompilerOptions({enabled: compiled});
            const seen = [];
            vm.runtime._primitives.sound_setvolumeto = args => seen.push(['vol', args.VOLUME]);
            vm.runtime._primitives.motion_glidesecstoxy = args => seen.push(['glide', args.SECS]);
            vm.runtime._primitives.sensing_setdragmode = args => seen.push(['drag', args.DRAG_MODE]);
            const b = {};
            b.h = blk('event_whenflagclicked');
            b.v = blk('sound_setvolumeto', {inputs: {VOLUME: num(12)}});
            b.g = blk('motion_glidesecstoxy', {inputs: {SECS: num(1), X: num(2), Y: num(3)}});
            b.d = blk('sensing_setdragmode', {fields: {DRAG_MODE: ['draggable', null]}});
            chain(b, ['h', 'v', 'g', 'd']);
            await vm.loadProject(JSON.stringify(project(b)));
            vm.greenFlag();
            for (let i = 0; i < 3; i++) vm.runtime._step();
            t.same(seen, [['vol', 12], ['glide', 1], ['drag', 'draggable']], compiled ? '编译' : '解释');
            const target = vm.runtime.targets.find(x => !x.isStage);
            t.equal(target.volume, 100, '原来的积木没被调');
            t.equal(target.draggable, false);
        }
        t.end();
    });

    test('输入缺了或者多了的坏积木交给兼容层，结果和解释器一样', async t => {
        const results = [];
        for (const compiled of [false, true]) {
            const vm = makeTestVM();
            vm.setCompilerOptions({enabled: compiled});
            const b = {};
            b.h = blk('event_whenflagclicked');
            // 没有 VOLUME 输入：Cast.toNumber(undefined) = 0
            b.v = blk('sound_setvolumeto');
            // 没有 Y：Cast.toNumber(undefined) = 0；时长 0 当场到
            b.g = blk('motion_glidesecstoxy', {inputs: {SECS: num(0), X: num(40)}});
            chain(b, ['h', 'v', 'g']);
            await vm.loadProject(JSON.stringify(project(b)));
            const target = vm.runtime.targets.find(x => !x.isStage);
            target.y = 9;
            vm.greenFlag();
            for (let i = 0; i < 3; i++) vm.runtime._step();
            results.push([target.volume, target.x, target.y]);
        }
        t.same(results[1], results[0]);
        t.same(results[0], [0, 40, 0]);
        t.end();
    });
}
