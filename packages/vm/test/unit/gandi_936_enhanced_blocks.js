if (typeof global.document === 'undefined') global.document = {hidden: true};
/*
 * 原版增强新增积木（反馈 GANDI-936）：向某方向移动、同时改 x y、上一个造型 / 背景、等待若干帧、
 * 设置克隆体在前 / 后、我在最上层？、我在舞台里？、鼠标点击我？。
 * 解释器和编译器各跑一遍，结果逐项比；编译产物里新积木不落进兼容层；存档再读回来积木不丢。
 */
const test = require('tap').test;
const makeTestVM = require('../fixtures/make-test-vm');
const FakeRenderer = require('../fixtures/fake-renderer');
const jsexecute = require('../../src/compiler/jsexecute');

const generated = [];
const realScopedEval = jsexecute.scopedEval;
jsexecute.scopedEval = source => {
    generated.push(source);
    return realScopedEval(source);
};

let counter = 0;
const makeBuilder = () => {
    const blocks = {};
    const id = () => 'b' + (counter++);
    const prim = value => (typeof value === 'number' ? [1, [4, String(value)]] : [1, [10, String(value)]]);
    const block = (opcode, inputs = {}, fields = {}) => {
        const key = id();
        const b = {opcode, next: null, parent: null, inputs: {}, fields, shadow: false, topLevel: false};
        for (const [name, value] of Object.entries(inputs)) {
            if (typeof value === 'string' && blocks[value]) {
                b.inputs[name] = [3, value, [10, '']];
                blocks[value].parent = key;
            } else if (value && typeof value === 'object' && value.bool) {
                b.inputs[name] = [2, value.bool];
                blocks[value.bool].parent = key;
            } else {
                b.inputs[name] = prim(value);
            }
        }
        blocks[key] = b;
        return key;
    };
    const bool = key => ({bool: key});
    const stack = (...ids) => {
        const flat = ids.flat();
        for (let i = 0; i < flat.length - 1; i++) {
            blocks[flat[i]].next = flat[i + 1];
            blocks[flat[i + 1]].parent = flat[i];
        }
        return flat[0];
    };
    const top = (key, y) => {
        Object.assign(blocks[key], {topLevel: true, x: 0, y});
        return key;
    };
    const hat = (y, ...ids) => top(stack(block('event_whenflagclicked'), ...ids), y);
    return {blocks, block, bool, stack, top, hat};
};

const costume = (name, i) => ({
    assetId: 'bcf454acf82e4504149f7ffe07081db' + i, name, bitmapResolution: 1,
    md5ext: 'bcf454acf82e4504149f7ffe07081db' + i + '.svg', dataFormat: 'svg', rotationCenterX: 48, rotationCenterY: 50
});

const stageTarget = (blocks, costumes, lists, variables) => ({
    isStage: true, name: 'Stage', variables: variables || {}, lists: lists || {}, broadcasts: {}, blocks,
    comments: {}, currentCostume: 0, costumes, sounds: [], volume: 100, layerOrder: 0, tempo: 60,
    videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null
});

const spriteTarget = (name, blocks, costumes, extra = {}) => Object.assign({
    isStage: false, name, variables: {}, lists: {}, broadcasts: {}, blocks, comments: {}, currentCostume: 0,
    costumes, sounds: [], volume: 100, layerOrder: 1, visible: true, x: 0, y: 0, size: 100, direction: 90,
    draggable: false, rotationStyle: 'all around'
}, extra);

const project = targets => ({targets, monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}});

const EMPTY_SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
const load = async (json, compiled) => {
    const vm = makeTestVM();
    const storage = vm.runtime.storage;
    if (storage && storage.builtinHelper) {
        for (const target of json.targets || []) {
            for (const c of target.costumes || []) {
                storage.builtinHelper.store(
                    storage.AssetType.ImageVector,
                    storage.DataFormat.SVG,
                    EMPTY_SVG,
                    c.assetId
                );
            }
        }
    }
    vm.attachRenderer(new FakeRenderer());
    vm.setCompilerOptions({enabled: compiled});
    await vm.loadProject(JSON.stringify(json));
    vm.start();
    return vm;
};
const steps = (vm, n) => {
    for (let i = 0; i < n; i++) vm.runtime._step();
};
const sprite = (vm, name) => vm.runtime.targets.find(t => t.isOriginal && !t.isStage && t.sprite.name === name);
const round = n => Math.round(n * 1e6) / 1e6;

const MODES = [false, true];
const modeName = c => (c ? '编译' : '解释');

// ---------- 运动 ----------
for (const compiled of MODES) {
    test(modeName(compiled) + '：向某方向移动、同时改 x y', async t => {
        const B = makeBuilder();
        const {block, hat} = B;
        const move = (dir, n) => block('motion_moveindirection', {DIRECTION: dir, STEPS: n});
        const setVar = (name, value) => block('data_setvariableto', {VALUE: value}, {VARIABLE: [name, 'V_' + name]});
        // 方向 90 向右 10：x +10；再向 0 向上 5：y +5；再向 180 向下 2：y -2；再向 -90 向左 3：x -3
        hat(0,
            block('motion_gotoxy', {X: 0, Y: 0}),
            block('motion_pointindirection', {DIRECTION: 45}),
            move(90, 10),
            setVar('x1', block('motion_xposition')), setVar('y1', block('motion_yposition')),
            setVar('d1', block('motion_direction')),
            move(0, 5),
            move(180, 2),
            move(-90, 3),
            setVar('x2', block('motion_xposition')), setVar('y2', block('motion_yposition')),
            move(90, -4),
            setVar('x3', block('motion_xposition')),
            move('abc', 10),
            setVar('x4', block('motion_xposition')),
            block('motion_changexyby', {DX: 10, DY: -7}),
            setVar('x5', block('motion_xposition')), setVar('y5', block('motion_yposition')),
            block('motion_changexyby', {DX: 'a', DY: 2}),
            setVar('x6', block('motion_xposition')), setVar('y6', block('motion_yposition'))
        );
        const vars = {};
        for (const n of ['x1', 'y1', 'd1', 'x2', 'y2', 'x3', 'x4', 'x5', 'y5', 'x6', 'y6']) vars['V_' + n] = [n, 0];
        const vm = await load(project([
            stageTarget({}, [costume('backdrop1', 0)]),
            spriteTarget('Sprite1', B.blocks, [costume('c1', 1)], {variables: vars})
        ]), compiled);
        generated.length = 0;
        vm.greenFlag();
        steps(vm, 5);
        const s = sprite(vm, 'Sprite1');
        const v = n => s.lookupVariableById('V_' + n).value;
        t.equal(round(v('x1')), 10, '向 90 方向移动 10：x +10');
        t.equal(round(v('y1')), 0, '向 90 方向移动 10：y 不变');
        t.equal(v('d1'), 45, '朝向不变');
        t.equal(round(v('x2')), 7, '向左 3 后 x = 7');
        t.equal(round(v('y2')), 3, '向上 5 再向下 2 后 y = 3');
        t.equal(round(v('x3')), 3, '负步数往反方向');
        t.equal(round(v('x4')), 3, '方向不是数时当 0（向上），x 不变');
        t.equal(round(v('x5')), 13, '同时改 x y：x +10');
        t.equal(round(v('y5')), 3 - 7 + 10, '同时改 x y：y -7');
        t.equal(round(v('x6')), 13, '非数字当 0');
        t.equal(round(v('y6')), 8, 'y +2');
        vm.quit();
    });
}

// ---------- 外观 ----------
for (const compiled of MODES) {
    test(modeName(compiled) + '：上一个造型、上一个背景（循环）', async t => {
        const S = makeBuilder();
        const G = makeBuilder();
        S.hat(0, S.block('looks_previouscostume'));
        G.hat(0, G.block('looks_previousbackdrop'));
        const vm = await load(project([
            stageTarget(G.blocks, [costume('b1', 0), costume('b2', 1), costume('b3', 2)]),
            spriteTarget('Sprite1', S.blocks, [costume('c1', 1), costume('c2', 2), costume('c3', 3)])
        ]), compiled);
        const s = sprite(vm, 'Sprite1');
        const stage = vm.runtime.getTargetForStage();
        const seen = [];
        const backs = [];
        for (let i = 0; i < 4; i++) {
            vm.greenFlag();
            steps(vm, 3);
            seen.push(s.currentCostume);
            backs.push(stage.currentCostume);
        }
        t.same(seen, [2, 1, 0, 2], '上一个造型：0 → 2 → 1 → 0 → 2');
        t.same(backs, [2, 1, 0, 2], '上一个背景：0 → 2 → 1 → 0 → 2');
        vm.quit();
    });
}

// ---------- 等待若干帧 ----------
// 绿旗那一帧算第 0 帧，之后每走一步是一帧；记下脚本接着往下走时是第几帧。
const framesUntilDone = (vm, done) => {
    for (let i = 0; i < 40; i++) {
        vm.runtime._step();
        if (done()) return i;
    }
    return -1;
};

for (const compiled of MODES) {
    test(modeName(compiled) + '：等待若干帧', async t => {
        for (const [frames, expected] of [[3, 3], [1, 1], [0, 0], [-5, 0], [2.6, 3], ['abc', 0]]) {
            const S = makeBuilder();
            const {block} = S;
            S.hat(0,
                block('control_waitframes', {FRAMES: frames}),
                block('data_setvariableto', {VALUE: 1}, {VARIABLE: ['done', 'V_done']}));
            const vm = await load(project([
                stageTarget({}, [costume('backdrop1', 0)]),
                spriteTarget('Sprite1', S.blocks, [costume('c1', 1)], {variables: {V_done: ['done', 0]}})
            ]), compiled);
            vm.greenFlag();
            const s = sprite(vm, 'Sprite1');
            const at = framesUntilDone(vm, () => Number(s.lookupVariableById('V_done').value) === 1);
            t.equal(at, expected, '等待 ' + frames + ' 帧：第 ' + expected + ' 帧接着往下走');
            vm.quit();
        }
    });

    test(modeName(compiled) + '：瞬时执行里等待帧仍按帧等', async t => {
        const S = makeBuilder();
        const {block} = S;
        const warp = block('control_warp');
        const inner = S.stack(
            block('control_waitframes', {FRAMES: 2}),
            block('data_setvariableto', {VALUE: 1}, {VARIABLE: ['done', 'V_done']})
        );
        S.blocks[warp].inputs.SUBSTACK = [2, inner];
        S.blocks[inner].parent = warp;
        S.hat(0, warp);
        const vm = await load(project([
            stageTarget({}, [costume('backdrop1', 0)]),
            spriteTarget('Sprite1', S.blocks, [costume('c1', 1)], {variables: {V_done: ['done', 0]}})
        ]), compiled);
        vm.greenFlag();
        const s = sprite(vm, 'Sprite1');
        const at = framesUntilDone(vm, () => Number(s.lookupVariableById('V_done').value) === 1);
        t.equal(at, 2, '瞬时执行里等待 2 帧');
        vm.quit();
    });
}

// ---------- 克隆体图层 ----------
const layerNames = vm => vm.runtime.executableTargets.filter(tg => !tg.isStage).map(tg =>
    tg.sprite.name + (tg.isOriginal ? '' : '*'));

for (const compiled of MODES) {
    test(modeName(compiled) + '：设置接下来克隆体克隆在我前面 / 后面', async t => {
        const build = side => {
            const S = makeBuilder();
            const ids = [S.block('event_whenflagclicked')];
            if (side) ids.push(S.block('control_setclonelayer', {}, {FRONT_BACK: [side, null]}));
            ids.push(S.block('control_create_clone_of', {CLONE_OPTION: '_myself_'},
                {CLONE_OPTION: ['_myself_', null]}));
            S.hat(0, ...ids.slice(1));
            return S.blocks;
        };
        const make = async side => {
            const vm = await load(project([
                stageTarget({}, [costume('backdrop1', 0)]),
                spriteTarget('A', {}, [costume('c1', 1)], {layerOrder: 1}),
                spriteTarget('B', build(side), [costume('c2', 2)], {layerOrder: 2}),
                spriteTarget('C', {}, [costume('c3', 3)], {layerOrder: 3})
            ]), compiled);
            vm.greenFlag();
            steps(vm, 5);
            return vm;
        };
        let vm = await make(null);
        t.same(layerNames(vm), ['A', 'B*', 'B', 'C'], '默认：克隆体在本体后面');
        vm.quit();
        vm = await make('behind');
        t.same(layerNames(vm), ['A', 'B*', 'B', 'C'], '设为后面：克隆体在本体后面');
        vm.quit();
        vm = await make('front');
        t.same(layerNames(vm), ['A', 'B', 'B*', 'C'], '设为前面：克隆体在本体前面');
        vm.quit();
    });
}

// ---------- 侦测 ----------
for (const compiled of MODES) {
    test(modeName(compiled) + '：我在最上层？', async t => {
        const mk = () => {
            const S = makeBuilder();
            S.hat(0, S.block('data_setvariableto', {VALUE: S.bool(S.block('sensing_istopmost'))},
                {VARIABLE: ['top', 'V_top']}));
            return S.blocks;
        };
        const vm = await load(project([
            stageTarget({}, [costume('backdrop1', 0)]),
            spriteTarget('A', mk(), [costume('c1', 1)], {layerOrder: 1, variables: {V_top: ['top', '?']}}),
            spriteTarget('B', mk(), [costume('c2', 2)], {layerOrder: 2, variables: {V_top: ['top', '?']}}),
            spriteTarget('C', mk(), [costume('c3', 3)], {layerOrder: 3, variables: {V_top: ['top', '?']}})
        ]), compiled);
        vm.greenFlag();
        steps(vm, 4);
        const top = name => String(sprite(vm, name).lookupVariableById('V_top').value);
        t.equal(top('C'), 'true', '最上面的 C');
        t.equal(top('B'), 'false', '中间的 B');
        t.equal(top('A'), 'false', '最底下的 A');
        sprite(vm, 'A').goToFront();
        vm.greenFlag();
        steps(vm, 4);
        t.equal(top('A'), 'true', 'A 移到最前面后');
        t.equal(top('C'), 'false', 'C 不再是最上层');
        t.equal(vm.runtime.ext_scratch3_sensing.isTopmost(null, {target: vm.runtime.getTargetForStage()}), false, '舞台为假');
        vm.quit();
    });

    test(modeName(compiled) + '：我在舞台里？', async t => {
        const S = makeBuilder();
        S.hat(0, S.block('data_setvariableto', {VALUE: S.bool(S.block('sensing_onstage'))},
            {VARIABLE: ['in', 'V_in']}));
        const vm = await load(project([
            stageTarget({}, [costume('backdrop1', 0)]),
            spriteTarget('Sprite1', S.blocks, [costume('c1', 1)], {variables: {V_in: ['in', '?']}})
        ]), compiled);
        const s = sprite(vm, 'Sprite1');
        const check = (x, y) => {
            s.setXY(x, y);
            vm.greenFlag();
            steps(vm, 3);
            return String(s.lookupVariableById('V_in').value);
        };
        t.equal(check(0, 0), 'true', '舞台中间');
        t.equal(check(240, 180), 'true', '角上');
        t.equal(check(1000, 0), 'false', '右边远处');
        t.equal(check(0, -1000), 'false', '下面远处');
        t.equal(vm.runtime.ext_scratch3_sensing.isOnStage(null, {target: vm.runtime.getTargetForStage()}), true, '舞台自己');
        vm.quit();
    });

    test(modeName(compiled) + '：鼠标点击我？', async t => {
        const S = makeBuilder();
        S.hat(0, S.block('data_setvariableto', {VALUE: S.bool(S.block('sensing_mouseclickedme'))},
            {VARIABLE: ['hit', 'V_hit']}));
        const vm = await load(project([
            stageTarget({}, [costume('backdrop1', 0)]),
            spriteTarget('Sprite1', S.blocks, [costume('c1', 1)], {variables: {V_hit: ['hit', '?']}})
        ]), compiled);
        const s = sprite(vm, 'Sprite1');
        const mouse = vm.runtime.ioDevices.mouse;
        let touching = true;
        s.isTouchingObject = () => touching;
        const check = () => {
            vm.greenFlag();
            steps(vm, 3);
            return String(s.lookupVariableById('V_hit').value);
        };
        mouse._isDown = false;
        t.equal(check(), 'false', '没按下');
        mouse._isDown = true;
        t.equal(check(), 'true', '按下且在角色上');
        touching = false;
        t.equal(check(), 'false', '按下但不在角色上');
        vm.quit();
    });
}

// ---------- 次幂（已有 operator_power） ----------
for (const compiled of MODES) {
    test(modeName(compiled) + '：已有的乘方支持小数次幂', async t => {
        const S = makeBuilder();
        S.hat(0,
            S.block('data_setvariableto', {VALUE: S.block('operator_power', {NUM1: 2, NUM2: 0.5})}, {VARIABLE: ['p', 'V_p']}),
            S.block('data_setvariableto', {VALUE: S.block('operator_power', {NUM1: 9, NUM2: 1.5})}, {VARIABLE: ['q', 'V_q']}));
        const vm = await load(project([
            stageTarget({}, [costume('backdrop1', 0)]),
            spriteTarget('Sprite1', S.blocks, [costume('c1', 1)], {variables: {V_p: ['p', 0], V_q: ['q', 0]}})
        ]), compiled);
        vm.greenFlag();
        steps(vm, 3);
        const s = sprite(vm, 'Sprite1');
        t.equal(round(s.lookupVariableById('V_p').value), round(Math.SQRT2), '2 的 0.5 次幂');
        t.equal(round(s.lookupVariableById('V_q').value), 27, '9 的 1.5 次幂');
        vm.quit();
    });
}

const NEW = ['motion_moveindirection', 'motion_changexyby', 'looks_previouscostume', 'looks_previousbackdrop',
    'control_waitframes', 'control_setclonelayer', 'sensing_istopmost', 'sensing_onstage', 'sensing_mouseclickedme'];

test('编译产物里新积木不落进兼容层', async t => {
    const S = makeBuilder();
    const {block, bool} = S;
    S.hat(0,
        block('motion_moveindirection', {DIRECTION: 90, STEPS: 10}),
        block('motion_changexyby', {DX: 1, DY: 1}),
        block('looks_previouscostume'),
        block('looks_previousbackdrop'),
        block('control_waitframes', {FRAMES: 1}),
        block('control_setclonelayer', {}, {FRONT_BACK: ['front', null]}),
        block('data_setvariableto', {VALUE: bool(block('sensing_istopmost'))}, {VARIABLE: ['a', 'V_a']}),
        block('data_setvariableto', {VALUE: bool(block('sensing_onstage'))}, {VARIABLE: ['a', 'V_a']}),
        block('data_setvariableto', {VALUE: bool(block('sensing_mouseclickedme'))}, {VARIABLE: ['a', 'V_a']})
    );
    const vm = await load(project([
        stageTarget({}, [costume('backdrop1', 0)]),
        spriteTarget('Sprite1', S.blocks, [costume('c1', 1)], {variables: {V_a: ['a', 0]}})
    ]), true);
    generated.length = 0;
    vm.greenFlag();
    steps(vm, 5);
    t.ok(generated.length > 0, '有编译产物');
    const hits = generated.join('\n').split('\n')
        .filter(line => line.includes('executeInCompatibilityLayer') && NEW.some(op => line.includes(op)));
    t.same(hits, [], '新积木不落进兼容层');
    vm.quit();
});

test('存档再读回来，新积木都在', async t => {
    const S = makeBuilder();
    const {block} = S;
    S.hat(0,
        block('motion_moveindirection', {DIRECTION: 90, STEPS: 10}),
        block('motion_changexyby', {DX: 1, DY: 1}),
        block('looks_previouscostume'),
        block('looks_previousbackdrop'),
        block('control_waitframes', {FRAMES: 30}),
        block('control_setclonelayer', {}, {FRONT_BACK: ['front', null]})
    );
    const vm = await load(project([
        stageTarget({}, [costume('backdrop1', 0)]),
        spriteTarget('Sprite1', S.blocks, [costume('c1', 1)])
    ]), false);
    const saved = vm.toJSON();
    const again = makeTestVM();
    again.attachRenderer(new FakeRenderer());
    await again.loadProject(saved);
    const opcodes = new Set(Object.values(sprite(again, 'Sprite1').blocks._blocks).map(b => b.opcode));
    for (const op of NEW.slice(0, 6)) t.ok(opcodes.has(op), op);
    vm.quit();
    again.quit();
});
