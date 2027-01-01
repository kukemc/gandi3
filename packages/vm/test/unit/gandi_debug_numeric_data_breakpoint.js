const {test} = require('tap');
const makeTestVM = require('../fixtures/make-test-vm');
const NumericVariables = require('../../src/compiler/numeric-variables');

// Compiled scripts normally write numeric-only variables straight into a number
// slot. A data breakpoint wraps variable.value, so the observed variable has to
// leave slot mode before the wrapper is installed. Otherwise the demotion done
// by the editor's breakpoint mode (or the next compilation) replaces the wrapper
// and the breakpoint silently stops working.
if (typeof global.document === 'undefined') global.document = {hidden: true};

const block = (opcode, next, parent, inputs = {}, fields = {}) => ({
    opcode, next, parent, inputs, fields, shadow: false, topLevel: parent === null
});

const makeFixture = async () => {
    const vm = makeTestVM();
    await vm.loadProject(JSON.stringify({
        targets: [{
            isStage: true,
            name: 'Stage',
            variables: {score: ['score', 0]},
            lists: {},
            broadcasts: {},
            blocks: {
                hat: block('event_whenflagclicked', 'first', null),
                first: block('data_changevariableby', 'second', 'hat', {VALUE: [1, [4, '1']]}, {VARIABLE: ['score', 'score']}),
                second: block('data_changevariableby', null, 'first', {VALUE: [1, [4, '1']]}, {VARIABLE: ['score', 'score']})
            },
            comments: {},
            costumes: [],
            sounds: [],
            currentCostume: 0,
            volume: 100
        }],
        monitors: [],
        extensions: [],
        meta: {semver: '3.0.0', vm: '0.1.0', agent: 'data-breakpoint-test'}
    }));
    const runtime = vm.runtime;
    vm.setCompilerOptions({enabled: true, warpTimer: true});
    runtime.beginStepClock(100);
    const target = runtime.targets.find(item => item.isStage);
    const variable = target.variables.score;
    const tick = () => {
        if (!runtime.isPaused()) runtime.advanceStepClock();
        runtime._step();
    };
    return {vm, runtime, target, variable, tick};
};

for (const alreadySlotted of [true, false]) {
    const label = alreadySlotted ? '变量已进入数值槽模式' : '变量仍在普通模式';
    test(`纯数字变量的数据断点在${label}时都能被编辑器切到解释模式后命中`, async t => {
        const {vm, runtime, target, variable, tick} = await makeFixture();
        t.teardown(() => vm.quit());
        if (alreadySlotted) {
            NumericVariables.ensure(runtime);
            t.ok(variable._slot, '前置条件：变量已在数值槽模式');
        }

        runtime.debugger.setDataBreakpoint(target, 'score');
        t.notOk(variable._slot, '下数据断点后变量退出数值槽模式');
        // This is what acquireBreakpointMode/syncBreakpointMode does in the editor
        // on DEBUGGER_BREAKPOINTS_CHANGED. Before the fix, this demoted the slot
        // after the breakpoint wrapper was installed and lost the breakpoint.
        vm.setCompilerOptions({enabled: false, warpTimer: true});
        const thread = runtime._pushThread('hat', target);
        t.equal(thread.isCompiled, false, '断点模式下线程改走解释器');
        t.notOk(variable._slot, '编译准备没有把被观察的变量重新放进数值槽');

        tick();
        t.equal(runtime.debugger.pausedAt && runtime.debugger.pausedAt.reason, 'data', '第一次写入命中数据断点');
        t.equal(runtime.debugger.pausedAt.prev, 0, '断点记录旧值');
        t.equal(runtime.debugger.pausedAt.next, 1, '断点记录新值');
        t.equal(variable.value, 1, '暂停现场读到新值');

        runtime.debugger.resume();
        tick();
        t.equal(runtime.debugger.pausedAt && runtime.debugger.pausedAt.reason, 'data', '第二次写入再次命中');
        t.equal(runtime.debugger.pausedAt.next, 2, '第二次断点记录新值 2');

        runtime.debugger.removeDataBreakpoint('score');
        runtime.debugger.resume();
        tick();
        t.equal(variable.value, 2, '移除断点后继续执行，读取值正确');
        t.ok(variable._slot, '移除断点后变量可回到数值槽模式');
        t.equal(variable.value, 2, '回到数值槽后通过 value 仍读到最新值');
        t.end();
    });
}
