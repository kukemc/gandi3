const {test} = require('tap');
const makeTestVM = require('../fixtures/make-test-vm');
const BlockType = require('../../src/extension-support/block-type');

/*
 * GANDI-949：嵌在（warp 的）自制积木里的全局自制积木不执行，脚本卡住。
 *
 * 调用处是 warp 时，被调用的全局自制积木也按 warp 版本编译；warp 版本若能一口气跑完，编译器会把它改成
 * 普通函数。全局自制积木里用了扩展的「可能让出」的积木（没声明同步的扩展积木）时，生成的代码里有 yield*，
 * 普通函数里的 yield 会被当成变量，一调用就 ReferenceError，线程停在调用处，后面的积木永远不执行。
 */

const EXT = 'g949yield';

class YieldExtension {
    constructor () {
        this.calls = 0;
    }
    getInfo () {
        return {
            id: EXT,
            name: EXT,
            blocks: [
                {opcode: 'value', blockType: BlockType.REPORTER, text: 'value'},
                {opcode: 'stamp', blockType: BlockType.COMMAND, text: 'stamp'}
            ]
        };
    }
    value () {
        this.calls++;
        // 返回 Promise：编译模式下走兼容层的 yield*，和扩展 lambda 积木一样会让出
        return Promise.resolve(7);
    }
    stamp () {
        this.calls++;
        return Promise.resolve();
    }
}

const LOG = ['log', 'lid'];
const DBG = ['debug', 'dbg'];
const text = value => [1, [10, String(value)]];
const blk = (opcode, extra) => Object.assign({opcode, next: null, parent: null, inputs: {}, fields: {}, shadow: false, topLevel: false}, extra);
const add = (item, next = null) => blk('data_addtolist', {inputs: {ITEM: item}, fields: {LIST: LOG}, next});
const setVar = (variable, value, next = null) => blk('data_setvariableto', {inputs: {VALUE: text(value)}, fields: {VARIABLE: variable}, next});

const mutation = (proccode, ids, extra) => Object.assign({
    tagName: 'mutation', children: [], proccode, argumentids: JSON.stringify(ids), warp: 'false'
}, extra);
const proto = (proccode, ids, names, warp, extra) => blk('procedures_prototype', {
    shadow: true,
    mutation: mutation(proccode, ids, Object.assign({
        argumentnames: JSON.stringify(names), argumentdefaults: JSON.stringify(ids.map(() => '')), warp: String(warp)
    }, extra))
});
const call = (proccode, ids, inputs, next, extra) => blk('procedures_call', {
    inputs, next, mutation: mutation(proccode, ids, extra)
});
const callWithReturn = (proccode, ids, inputs, extra) => blk('procedures_call_with_return', {
    inputs, mutation: mutation(proccode, ids, extra)
});

const costume = name => ({assetId: 'cd21514d0531fdffb22204e0ec5ed84a', name, md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
    dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0});
const sprite = (name, blocks) => ({
    isStage: false, name, variables: {}, lists: {}, broadcasts: {}, blocks, comments: {}, currentCostume: 0,
    costumes: [costume(name)], sounds: [], volume: 100, layerOrder: 1, visible: true, x: 0, y: 0, size: 100, direction: 90,
    draggable: false, rotationStyle: 'all around'
});

const linkParents = blocks => {
    for (const [id, b] of Object.entries(blocks)) {
        if (b.next) blocks[b.next].parent = id;
        for (const input of Object.values(b.inputs)) {
            for (const ref of [input[1], input[2]]) {
                if (typeof ref === 'string' && blocks[ref]) blocks[ref].parent = id;
            }
        }
    }
};

/**
 * @param {object} options
 * @param {boolean} options.globalC 全局自制积木是 C 型（身体里放扩展命令），否则是带返回值的全局自制积木。
 * @param {boolean} options.callerC 调用处的自制积木是 C 型。
 */
const buildProject = ({globalC, callerC}) => {
    const GLOBAL = {isglobal: 'true'};
    const moduleBlocks = {};
    const callerBlocks = {};

    // 模块角色：全局自制积木
    if (globalC) {
        moduleBlocks.gd = blk('procedures_definition', {topLevel: true, x: 0, y: 0, inputs: {custom_block: [1, 'gp']}, next: 'gr'});
        moduleBlocks.gp = proto('全局重复 %c', ['c1'], [''], false, Object.assign({argumentdefaults: '[""]'}, GLOBAL));
        moduleBlocks.gr = blk('procedures_run_branch', {inputs: {VALUE: [1, [10, 'c1']]}, next: 'gs'});
        moduleBlocks.gs = blk(`${EXT}_stamp`);
    } else {
        moduleBlocks.gd = blk('procedures_definition', {topLevel: true, x: 0, y: 0, inputs: {custom_block: [1, 'gp']}, next: 'gt'});
        moduleBlocks.gp = proto('全局值', [], [], false, GLOBAL);
        moduleBlocks.gt = blk('procedures_return', {inputs: {RETURN: [3, 'gv', [10, '']]}});
        moduleBlocks.gv = blk(`${EXT}_value`);
    }

    // 调用者角色：warp 自制积木「测试」，里面调用全局自制积木
    callerBlocks.f = blk('event_whenflagclicked', {topLevel: true, x: 0, y: 0, next: 'fc'});
    callerBlocks.fc = call('测试', [], {}, null, {warp: 'true'});
    callerBlocks.d = blk('procedures_definition', {topLevel: true, x: 0, y: 200, inputs: {custom_block: [1, 'p']}, next: 's0'});
    callerBlocks.p = proto('测试', [], [], true);
    callerBlocks.s0 = setVar(DBG, 0, 'mid');
    if (globalC) {
        callerBlocks.mid = call('全局重复 %c', ['c1'], {SUBSTAKc1: [2, 'body']}, 's1', GLOBAL);
        callerBlocks.body = add(text('body'), null);
    } else {
        callerBlocks.mid = add([3, 'gc', [10, '']], 's1');
        callerBlocks.gc = callWithReturn('全局值', [], {}, GLOBAL);
    }
    callerBlocks.s1 = setVar(DBG, 1, 'end');
    callerBlocks.end = add(text('done'));

    if (callerC) {
        // 把「测试」改成 C 型：定义里多一块「执行 (身体)」，调用处多一个 C 口
        callerBlocks.p = proto('测试 %c', ['k'], [''], true);
        callerBlocks.s1.next = 'rb';
        callerBlocks.rb = blk('procedures_run_branch', {inputs: {VALUE: [1, [10, 'k']]}, next: 'end'});
        callerBlocks.fc = call('测试 %c', ['k'], {SUBSTAKk: [2, 'cb']}, null, {warp: 'true'});
        callerBlocks.cb = add(text('caller-body'));
    }

    linkParents(moduleBlocks);
    linkParents(callerBlocks);

    return {
        targets: [
            Object.assign({isStage: true, name: 'Stage', variables: {dbg: ['debug', 0]}, lists: {lid: ['log', []]}, broadcasts: {},
                blocks: {}, comments: {}, currentCostume: 0, costumes: [costume('backdrop1')], sounds: [], volume: 100,
                layerOrder: 0, tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null}),
            sprite('#modules/m', moduleBlocks),
            sprite('Caller', callerBlocks)
        ],
        monitors: [],
        extensions: [EXT],
        meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
    };
};

const run = async (project, compiled) => {
    const vm = makeTestVM();
    const ext = new YieldExtension();
    vm.extensionManager.injectExtension(EXT, ext);
    vm.setCompilerOptions({enabled: compiled, warpTimer: true});
    await vm.loadProject(JSON.stringify(project));
    const errors = [];
    vm.greenFlag();
    for (let i = 0; i < 20; i++) {
        try {
            vm.runtime._step();
            // 扩展积木返回的 Promise 要等微任务/宏任务才会恢复线程
            await new Promise(resolve => setTimeout(resolve, 0));
        } catch (e) {
            errors.push(String(e && e.message || e));
            break;
        }
    }
    const stage = vm.runtime.getTargetForStage();
    return {
        debug: stage.lookupVariableById('dbg').value,
        log: stage.lookupVariableById('lid').value.slice().map(String),
        threads: vm.runtime.threads.length,
        calls: ext.calls,
        errors
    };
};

const cases = [
    ['带返回值的全局自制积木嵌在 warp 自制积木里', {globalC: false, callerC: false}],
    ['C 型全局自制积木嵌在 warp 自制积木里', {globalC: true, callerC: false}],
    ['带返回值的全局自制积木嵌在 C 型 warp 自制积木里', {globalC: false, callerC: true}],
    ['C 型全局自制积木嵌在 C 型 warp 自制积木里', {globalC: true, callerC: true}]
];

for (const [name, options] of cases) {
    test(`GANDI-949：${name}`, async t => {
        for (const compiled of [false, true]) {
            const result = await run(buildProject(options), compiled);
            const mode = compiled ? '编译' : '解释';
            t.same(result.errors, [], `${mode}：执行没有抛错`);
            t.equal(String(result.debug), '1', `${mode}：调用全局自制积木之后的积木执行了`);
            t.equal(result.threads, 0, `${mode}：脚本跑完了，没有卡在调用处`);
            t.ok(result.calls > 0, `${mode}：全局自制积木的身体执行了`);
            t.ok(result.log.includes('done'), `${mode}：走到了最后一块`);
            if (!options.globalC) t.ok(result.log.includes('7'), `${mode}：全局返回值是扩展积木算出的 7`);
            if (options.globalC) t.ok(result.log.includes('body'), `${mode}：全局 C 型积木执行了身体`);
            if (options.callerC) t.ok(result.log.includes('caller-body'), `${mode}：调用处 C 型积木执行了身体`);
        }
    });
}
