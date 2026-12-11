// Clone.simple 走了逐层复制的快路：结果必须和原来的 JSON 往返逐字相同，碰上 JSON 会改写的值要退回去
const {test} = require('tap');
const Clone = require('../../src/util/clone');

const viaJson = value => JSON.parse(JSON.stringify(value));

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

const same = (t, value, label) => {
    const a = viaJson(value);
    const b = Clone.simple(value);
    t.equal(JSON.stringify(b), JSON.stringify(a), `${label}：内容一样`);
    if (a !== null && typeof a === 'object') {
        t.equal(Object.getPrototypeOf(b), Object.getPrototypeOf(a), `${label}：原型一样`);
        t.not(b, value, `${label}：是新对象`);
    }
};

test('画笔、声音、音乐、朗读、气泡的状态和 JSON 往返一样，而且互不共享', t => {
    const pen = {penDown: true, color: 66.66, saturation: 100, brightness: 100, transparency: 0, _shade: 50,
        penAttributes: {color4f: [0, 0, 1, 1], diameter: 1}};
    same(t, pen, '画笔');
    same(t, {effects: {pitch: 10, pan: -20}}, '声音');
    same(t, {currentInstrument: 3}, '音乐');
    same(t, {voiceId: 'ALTO'}, '朗读');
    same(t, {drawableId: null, onSpriteRight: true, skinId: null, text: '', type: 'say', usageId: null}, '气泡');
    const copy = Clone.simple(pen);
    copy.penAttributes.color4f[0] = 9;
    t.equal(pen.penAttributes.color4f[0], 0, '改副本不动原件');
    t.end();
});

test('JSON 会改写的值，结果照旧', t => {
    const cases = {
        '特殊数': {a: -0, b: NaN, c: Infinity, d: -Infinity, e: [NaN, -0, Infinity]},
        'undefined 与函数': {a: undefined, b: () => 1, c: [undefined, () => 2], d: Symbol('x')},
        '日期与 toJSON': {d: new Date(0), j: {toJSON: () => 'x'}},
        '__proto__ 键': JSON.parse('{"__proto__": {"x": 1}, "y": 2}'),
        '无原型对象': Object.assign(Object.create(null), {a: 1}),
        '类实例': new (class P { constructor () { this.q = 1; } })(),
        '数字键次序': {10: 'a', 2: 'b', z: 'c', 1.5: 'd'},
        '空洞数组': (() => { const s = [1]; s[3] = 4; return s; })(),
        '带额外属性的数组': (() => { const s = [1, 2]; s.extra = 3; return s; })(),
        'Map / Set / 类型数组': {m: new Map([[1, 2]]), s: new Set([1]), f: new Float32Array([1.5])},
        '孤立代理项': {k: 'lone\ud800'},
        '深嵌套': (() => { let o = {v: 1}; for (let i = 0; i < 60; i++) o = {o, a: [i]}; return o; })(),
        'BigInt 以外的原始值': ['str', 5, null, true, false, 0]
    };
    for (const [label, value] of Object.entries(cases)) same(t, value, label);
    for (const value of ['str', 5, null, true, 0]) t.equal(Clone.simple(value), viaJson(value), `顶层原始值 ${value}`);
    t.end();
});

test('循环引用和 BigInt 照样抛', t => {
    const cyc = {};
    cyc.self = cyc;
    t.throws(() => Clone.simple(cyc), TypeError, '循环引用');
    t.throws(() => Clone.simple({n: BigInt(1)}), TypeError, 'BigInt');
    t.end();
});

test('随机生成的普通对象，逐个和 JSON 往返对照', t => {
    const random = makeRandom(20261210);
    const pick = arr => arr[Math.floor(random() * arr.length)];
    const leaf = () => pick([
        () => random() * 200 - 100, () => Math.floor(random() * 10), () => -0, () => NaN, () => Infinity,
        () => 'abc', () => '', () => true, () => false, () => null, () => undefined, () => () => 0
    ])();
    const make = depth => {
        if (depth > 4 || random() < 0.3) return leaf();
        if (random() < 0.5) return Array.from({length: Math.floor(random() * 5)}, () => make(depth + 1));
        const o = {};
        const n = Math.floor(random() * 5);
        for (let i = 0; i < n; i++) o[pick(['a', 'b', '1', '0', 'z', 'k' + i])] = make(depth + 1);
        return o;
    };
    // 顶层是 undefined / 函数时原来就抛（JSON.parse(undefined)），新的也得抛同一种错
    const outcome = f => {
        try {
            return JSON.stringify(f());
        } catch (e) {
            return `抛 ${e.constructor.name}`;
        }
    };
    let mismatches = 0;
    for (let i = 0; i < 3000; i++) {
        const value = make(0);
        if (outcome(() => Clone.simple(value)) !== outcome(() => viaJson(value))) mismatches++;
    }
    t.equal(mismatches, 0, '3000 个全部一致');
    t.end();
});
