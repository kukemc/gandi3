const test = require('tap').test;
const path = require('path');
const makeTestVM = require('../fixtures/make-test-vm');
const {readFileToBuffer} = require('../fixtures/readProjectFile');
const {validateProjectInput} = require('../../src/serialization/validate-project');
const {repairProjectJSON} = require('../../src/serialization/repair-project');
const sb3 = require('../../src/serialization/sb3');

/*
 * 读档时的自动修复：schema 会拒、但修得好的作品照样能打开，下次保存写回合法的样子。
 * 线上真出过的：变量值存成了 null（运行时算出 NaN，JSON.stringify 写成 null），刷新后整份作品打不开。
 */

const COSTUME = {name: 'c', assetId: 'cd21514d0531fdffb22204e0ec5ed84a', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
    dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0};

const project = (spriteExtra = {}, stageExtra = {}) => ({
    targets: [
        Object.assign({isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
            currentCostume: 0, costumes: [Object.assign({}, COSTUME)], sounds: [], volume: 100, layerOrder: 0}, stageExtra),
        Object.assign({isStage: false, name: 'S', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
            currentCostume: 0, costumes: [Object.assign({}, COSTUME)], sounds: [], volume: 100, layerOrder: 1,
            visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around'}, spriteExtra)
    ],
    monitors: [], extensions: [], meta: {semver: '3.0.0'}
});

test('合法作品一个字节不动，修复记录为空', async t => {
    const text = JSON.stringify(project({variables: {v: ['a', 1]}}));
    const [json, , repairs] = await validateProjectInput(text, false);
    t.same(repairs, []);
    t.same(json.targets[1].variables.v, ['a', 1]);
    // 修复函数本身对合法作品也是恒等
    const copy = JSON.parse(text);
    t.same(repairProjectJSON(copy, false), []);
    t.equal(JSON.stringify(copy), text);
});

test('变量值 null（线上那份）：换成 0，能打开', async t => {
    const text = JSON.stringify(project({variables: {v: ['bad', null]}, lists: {l: ['L', [1, null, 'x']]}}));
    const [json, , repairs] = await validateProjectInput(text, false);
    t.same(json.targets[1].variables.v, ['bad', 0]);
    t.same(json.targets[1].lists.l, ['L', [1, 0, 'x']]);
    t.ok(repairs.length >= 2);

    const vm = makeTestVM();
    await vm.loadProject(text);
    const sprite = vm.runtime.targets.find(target => !target.isStage);
    t.equal(sprite.variables.v.value, 0);
    t.ok(vm.takeProjectRepairs().length >= 2, '编辑器取得到修复记录');
    t.same(vm.takeProjectRepairs(), [], '取一次就清空');
});

test('存盘不再产生 null：NaN / Infinity 存成字符串', t => {
    const out = sb3.serializeVariables({
        a: {id: 'a', name: 'a', type: '', value: NaN},
        b: {id: 'b', name: 'b', type: '', value: Infinity},
        l: {id: 'l', name: 'l', type: 'list', value: [1, NaN, -Infinity]}
    });
    t.same(JSON.parse(JSON.stringify(out.variables)), {a: ['a', 'NaN'], b: ['b', 'Infinity']});
    t.same(JSON.parse(JSON.stringify(out.lists)), {l: ['l', [1, 'NaN', '-Infinity']]});
    t.end();
});

test('普通变量里塞了数组 / 对象（扩展干的）：存成文字，不再存出打不开的作品', async t => {
    const out = sb3.serializeVariables({
        a: {id: 'a', name: 'a', type: '', value: [1, NaN]},
        o: {id: 'o', name: 'o', type: '', value: {k: 1}}
    });
    t.same(JSON.parse(JSON.stringify(out.variables)), {a: ['a', '[1,"NaN"]'], o: ['o', '[object Object]']});
    // 老版本已经存出去的（变量值是数组 / 对象）读的时候修
    const text = JSON.stringify(project({variables: {a: ['a', [1, 2]], o: ['o', {k: 1}]}}));
    const [json] = await validateProjectInput(text, false);
    t.same(json.targets[1].variables, {a: ['a', '[1,2]'], o: ['o', '{"k":1}']});
});

test('角色属性、注释、造型、积木里的坏值', async t => {
    const bad = project({
        x: null, size: null, direction: 'abc', rotationStyle: 'spin', visible: 'yes', layerOrder: 0,
        comments: {c1: {text: 'x'.repeat(9000), x: 'a', y: 3, width: null, height: 100, minimized: 1}},
        costumes: [
            Object.assign({}, COSTUME, {rotationCenterX: null, dataFormat: 'PNG?', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg'}),
            {name: 'broken', assetId: 'nope', dataFormat: 'png'}
        ],
        currentCostume: 5,
        blocks: {
            b1: {opcode: 'motion_movesteps', next: 5, parent: null, topLevel: 'yes', x: null, y: 0, shadow: false,
                inputs: {STEPS: [1, [4, null]], OTHER: 'oops'}, fields: {}},
            b2: 'not a block',
            v1: [12, 'v', 'v', null, 3]
        }
    });
    const text = JSON.stringify(bad);
    const [json] = await validateProjectInput(text, false);
    const s = json.targets[1];
    t.equal(s.x, 0);
    t.equal(s.size, 100);
    t.equal(s.direction, 90);
    t.equal(s.rotationStyle, 'all around');
    t.equal(s.visible, true);
    t.equal(s.comments.c1.text.length, 8000);
    t.equal(s.comments.c1.extraText.length, 1000, '超长注释的后半截没丢');
    t.equal(s.costumes.length, 1, '认不出的造型丢掉');
    t.equal(s.costumes[0].rotationCenterX, 0);
    t.equal(s.costumes[0].dataFormat, 'svg', '后缀从 md5ext 认回来');
    t.equal(s.currentCostume, 0);
    t.equal(s.blocks.b1.next, null);
    t.same(s.blocks.b1.inputs.STEPS, [1, [4, '']]);
    t.notOk('OTHER' in s.blocks.b1.inputs);
    t.notOk('b2' in s.blocks);

    // 整份装得进 VM
    const vm = makeTestVM();
    await vm.loadProject(text);
    t.equal(vm.runtime.targets.length, 2);
});

test('造型全坏了：补占位造型，角色还在', async t => {
    const text = JSON.stringify(project({costumes: [{name: 'x', assetId: null, dataFormat: 'png'}]}));
    const [json] = await validateProjectInput(text, false);
    t.equal(json.targets[1].costumes.length, 1);
    t.equal(json.targets[1].name, 'S');
});

test('meta 缺失、舞台不在第一个', async t => {
    const p = project();
    delete p.meta;
    p.targets.reverse();
    const [json, , repairs] = await validateProjectInput(JSON.stringify(p), false);
    t.equal(json.targets[0].isStage, true);
    t.equal(json.projectVersion, 3);
    t.ok(repairs.some(r => r.fix === 'stageOrder'));
});

test('真修不了的照样报错：不是 JSON', async t => {
    await t.rejects(validateProjectInput('{not json', false));
});

test('角色文件（.sprite3 的 JSON）同样修', async t => {
    const sprite = project({variables: {v: ['bad', null]}}).targets[1];
    const [json, , repairs] = await validateProjectInput(JSON.stringify(sprite), true);
    t.same(json.variables.v, ['bad', 0]);
    t.ok(repairs.length > 0);
});

test('休眠场景里的坏值修好后场景还在', async t => {
    const vm = makeTestVM();
    await vm.loadProject(readFileToBuffer(path.resolve(__dirname, '../fixtures/default.sb3')));
    const stageJson = JSON.parse(vm.toJSON()).targets.find(target => target.isStage);
    await vm.addScene('关卡', Object.assign({}, stageJson, {variables: {}, broadcasts: {}}));
    const saved = JSON.parse(vm.toJSON());
    const dormant = saved.scenes.find(scene => Array.isArray(scene.targets));
    t.ok(dormant, '有一个休眠场景');
    dormant.targets[0].variables = {sv: ['场景变量', null]};

    const vm2 = makeTestVM();
    await vm2.loadProject(JSON.stringify(saved));
    t.equal(vm2.runtime.scenes.list().length, 2, '场景没有被跳过');
    t.ok(vm2.takeProjectRepairs().some(r => r.path.indexOf('关卡') >= 0));
});
