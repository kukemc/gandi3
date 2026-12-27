const {test} = require('tap');
const Variable = require('../../src/engine/variable');
const Generator = require('../../src/compiler/jsgen');
const Numeric = require('../../src/compiler/numeric-variables');

const scalar = id => ({id, scope: 'target', numeric: true});
const list = {id: 'values', scope: 'target'};
const get = id => ({kind: 'var.get', variable: scalar(id)});
const set = (id, value) => ({kind: 'var.set', variable: scalar(id), value});
const num = value => ({kind: 'constant', value});
const add = (left, right) => ({kind: 'op.add', left, right});
const repeat = (times, body) => ({kind: 'control.repeat', times: num(times), do: body});
const item = index => ({kind: 'list.get', list, index});
const replace = (index, value) => ({kind: 'list.replace', list, index, item: value});

// Exercise the compiler directly at the same IR boundary as gandi_numeric_loop.
const compile = (body, options = {}) => {
    const variables = {values: new Variable('values', 'values', 'list', false)};
    variables.values.value = [3, 4, 5];
    const runtime = {getTargetForStage: () => target, targets: [], compilerOptions: {}};
    const target = {variables, runtime};
    for (const id of ['i', 'sum', 'scale', 'scratch', 'flag']) {
        variables[id] = new Variable(id, id, '', false);
        Numeric.promote(variables[id]);
    }
    variables.scale.value = 2;
    const script = {
        isWarp: true, isProcedure: true, procedureCode: 'compute', arguments: [],
        stack: [repeat(2, [repeat(3, body)])], yields: false
    };
    const gen = new Generator(script, {procedures: options.procedures || {}}, target);
    const factory = gen.compile();
    let executions = 0;
    if (gen.kernels.length) {
        const bind = gen.kernels[0];
        gen.kernels[0] = (...args) => {
            const bodyFn = args.pop();
            return bind(...args, (...params) => {
                executions++;
                return bodyFn(...params);
            });
        };
    }
    const fn = factory({target});
    return {variables, runtime, target, fn, runs: () => executions, optimized: !!gen.kernels.length};
};
const calculation = [
    set('scratch', add(get('scale'), item(num(1)))),
    set('sum', add(get('sum'), get('scratch'))),
    ...Array.from({length: 8}, () => set('i', add(item(num(2)), get('sum'))))
];

test('warp loops distinguish changed inputs from overwritten temporaries', t => {
    const {variables: v, fn, runs} = compile(calculation);
    fn();
    t.equal(v.sum.value, 30);
    v.sum.value = 0;
    v.scratch.value = 999;
    fn();
    t.equal(runs(), 1);
    t.equal(v.scratch.value, 5);
    fn();
    t.equal(v.sum.value, 60);
    t.equal(runs(), 2);
    v.values.value[0] = 7;
    v.values._monitorUpToDate = false;
    v.sum.value = 0;
    fn();
    t.equal(v.sum.value, 54);
    v.values.value = [1, 2];
    v.sum.value = 0;
    fn();
    t.equal(v.sum.value, 18);
    t.end();
});

test('a previous output is not automatically the next input', t => {
    const {variables: v, fn, runs} = compile([...calculation, replace(num(1), add(item(num(1)), num(1)))]);
    const array = v.values.value;
    const before = v.values.version;
    fn();
    t.equal(array[0], 9);
    t.not(v.values.version, before);
    v.sum.value = 0;
    fn();
    t.equal(array[0], 15);
    t.equal(v.values.value, array);
    v.sum.value = 0;
    array[0] = 9;
    v.values._monitorUpToDate = false;
    fn();
    t.equal(array[0], 15);
    t.equal(runs(), 2, 'the same incoming list reuses the saved result');
    t.end();
});

test('random indexes fall back before consuming randomness or publishing writes', t => {
    const {variables, fn} = compile([...calculation, replace(num('random'), num(4))]);
    const original = Math.random;
    let calls = 0;
    try {
        Math.random = () => {
            calls++;
            return 0.5;
        };
        fn();
    } finally {
        Math.random = original;
    }
    t.equal(calls, 6);
    t.equal(variables.sum.value, 30);
    t.end();
});

test('procedures and conditional writes are observed on the executed path', t => {
    const proc = {
        isWarp: true, arguments: ['n'],
        stack: [{kind: 'control.if', condition: {kind: 'op.equals', left: get('flag'), right: num(1)},
            whenTrue: [set('scale', {kind: 'args.stringNumber', index: 0})], whenFalse: []}]
    };
    const {variables: v, fn, runs} = compile([
        {kind: 'procedures.call', variant: 'nested', arguments: [num(7)]}, ...calculation
    ], {procedures: {nested: proc}});
    fn();
    t.equal(v.sum.value, 30);
    v.sum.value = 0;
    v.scale.value = 5;
    fn();
    t.equal(v.sum.value, 48);
    v.sum.value = 0;
    v.flag.value = 1;
    fn();
    t.equal(v.sum.value, 60);
    v.scale.value = 11;
    v.sum.value = 0;
    fn();
    t.equal(v.scale.value, 7);
    t.equal(runs(), 3);
    t.end();
});
