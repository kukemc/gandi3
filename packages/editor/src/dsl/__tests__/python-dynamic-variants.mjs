// GANDI-952：Python 扩展同一 opcode 的多个积木，命令行要能按各自的函数名和参数新建。
//
//   node src/dsl/__tests__/python-dynamic-variants.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const {outputFiles} = await build({entryPoints: [path.join(here, '../index.ts')], bundle: true,
    platform: 'node', format: 'esm', write: false, logLevel: 'silent'});
const {compileDsl, exportSchema, printDsl, getBlocksHelp} = await import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const emptyBlockly = {Blocks: {}, Workspace: class { dispose() {} }};

const arg = (type = 'string') => ({type, defaultValue: ''});
const generated = (opcode, blockType, file, method, args, extraArgs = {}) => ({
    opcode, isDynamic: true, disableMonitor: true, blockType,
    text: `${file} ${method} (${Object.keys(args).map(name => ` ${name}: [ARG_${name}]`).join(',')})`,
    extra: {FILE: file, METHOD: {name: method, args: Object.keys(args).map(name => ({name, type: args[name]}))}},
    arguments: {...Object.fromEntries(Object.entries(args).map(([name, type]) => [`ARG_${name}`, arg(type)])), ...extraArgs}
});
const generic = (opcode, blockType) => ({
    opcode, isDynamic: true, blockType, hideFromPalette: true,
    text: 'Call the method [METHOD] of file [FILE] with the arguments [ARGS]',
    arguments: {METHOD: arg(), FILE: arg(), ARGS: {...arg(), defaultValue: '[]'}}
});

const python = blocks => [{id: 'GandiPython', blocks, menus: {LIST_MENU: {acceptReporters: false, items: []}}}];

const oneFile = python([
    generic('runPythonAndReturn', 'reporter'),
    generic('runPython', 'command'),
    generated('runPythonAndReturn', 'reporter', 'hash.py', 'SHA-256', {str4: 'str'}),
    generated('runPythonAndReturn', 'Boolean', 'hash.py', 'is_SHA512', {s: 'str'}),
    generated('runPython', 'command', 'hash.py', 'save', {path: 'str'}),
    generated('runPython', 'command', 'hash.py', 'store', {items: 'list'})
]);
const twoFiles = python([
    ...oneFile[0].blocks,
    generated('runPythonAndReturn', 'reporter', 'other.py', 'SHA-256', {text: 'str'}),
    generated('runPython', 'command', 'other.py', 'clear', {})
]);

const core = JSON.parse(fs.readFileSync(path.join(here, '../core-schema.json'), 'utf8'));
const schemaOf = extensions => ({...core, ...exportSchema(emptyBlockly, extensions)});
const errors = result => result.diagnostics.filter(item => item.severity !== 'warning');
const pythonBlocks = blocks => Object.values(blocks).filter(block => block.opcode.startsWith('GandiPython_') && !block.shadow);
const infoOf = block => typeof block.mutation?.blockInfo === 'string' ? JSON.parse(block.mutation.blockInfo) : block.mutation?.blockInfo;

const compile = (source, schema, options = {}) => {
    const result = compileDsl(source, {schema, ...options});
    assert.deepEqual(errors(result).map(item => `${item.code}: ${item.message}`), [], source);
    return result;
};

let passed = 0;
const test = (name, run) => {
    try { run(); passed++; } catch (error) { console.error(`FAIL ${name}`); throw error; }
};

test('schema keeps every variant of a shared opcode', () => {
    const schema = schemaOf(twoFiles);
    const reporters = schema.GandiPython_runPythonAndReturn.dynamicVariants;
    const commands = schema.GandiPython_runPython.dynamicVariants;
    assert.deepEqual(reporters.map(v => v.method ?? null), [null, 'SHA-256', 'is_SHA512', 'SHA-256']);
    assert.deepEqual(commands.map(v => v.method ?? null), [null, 'save', 'store', 'clear']);
    assert.deepEqual(reporters.map(v => v.shape), ['reporter', 'reporter', 'boolean', 'reporter']);
    assert.ok(reporters[1].inputs.ARG_str4, 'SHA-256 keeps ARG_str4');
    assert.ok(reporters[2].inputs.ARG_s, 'is_SHA512 keeps ARG_s');
});

test('named arguments create each variant in one file', () => {
    const schema = schemaOf(oneFile);
    const cases = [
        ['looks.say(GandiPython.runPythonAndReturn({ ARG_str4: "abc" }));', 'runPythonAndReturn', 'SHA-256', 'ARG_str4'],
        ['if (GandiPython.runPythonAndReturn({ ARG_s: "abc" })) {}', 'runPythonAndReturn', 'is_SHA512', 'ARG_s'],
        ['GandiPython.runPython({ ARG_path: "a" });', 'runPython', 'save', 'ARG_path'],
        ['GandiPython.runPython({ ARG_items: "list" });', 'runPython', 'store', 'ARG_items']
    ];
    for (const [source, opcode, method, input] of cases) {
        const result = compile(source, schema);
        const block = pythonBlocks(result.blocks).find(item => item.opcode === `GandiPython_${opcode}`);
        assert.ok(block, source);
        const info = infoOf(block);
        assert.equal(info.extra.METHOD.name, method, source);
        assert.equal(info.extra.FILE, 'hash.py', source);
        assert.ok(block.inputs[input] || block.fields[input], `${source} has ${input}`);
    }
});

test('METHOD and FILE select a variant, including one without arguments', () => {
    const schema = schemaOf(twoFiles);
    const result = compile([
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "other.py", ARG_text: "x" }));',
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "hash.py" }));',
        'GandiPython.runPython({ METHOD: "clear", FILE: "other.py" });'
    ].join('\n'), schema);
    const infos = pythonBlocks(result.blocks).map(infoOf);
    assert.deepEqual(infos.map(info => `${info.extra.FILE}:${info.extra.METHOD.name}`).sort(),
        ['hash.py:SHA-256', 'other.py:SHA-256', 'other.py:clear']);
    const other = pythonBlocks(result.blocks).find(block => infoOf(block).extra.FILE === 'other.py' &&
        infoOf(block).extra.METHOD.name === 'SHA-256');
    assert.ok(other.inputs.ARG_text);
    assert.equal(other.inputs.METHOD, undefined);
    assert.equal(other.inputs.FILE, undefined);
});

test('same method name in two files is told apart by the argument names', () => {
    const schema = schemaOf(twoFiles);
    const result = compile('looks.say(GandiPython.runPythonAndReturn({ ARG_text: "x" }));', schema);
    const [block] = pythonBlocks(result.blocks);
    assert.equal(infoOf(block).extra.FILE, 'other.py');
});

test('the generic call block can still be created with ARGS', () => {
    const schema = schemaOf(oneFile);
    const result = compile('GandiPython.runPython({ METHOD: "f", FILE: "hash.py", ARGS: "[]" });', schema);
    const [block] = pythonBlocks(result.blocks);
    assert.equal(infoOf(block).extra, undefined);
    assert.ok(block.inputs.METHOD && block.inputs.FILE && block.inputs.ARGS);
});

test('printing writes METHOD and FILE and roundtrips every variant', () => {
    const schema = schemaOf(twoFiles);
    const source = [
        'looks.say(GandiPython.runPythonAndReturn({ ARG_str4: "abc" }));',
        'if (GandiPython.runPythonAndReturn({ ARG_s: "abc" })) {}',
        'GandiPython.runPython({ ARG_path: "a" });',
        'GandiPython.runPython({ METHOD: "clear", FILE: "other.py" });',
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "other.py", ARG_text: "x" }));'
    ].join('\n');
    const first = compile(source, schema);
    const printed = printDsl(first.blocks, false, first.comments, first.frames, schema);
    assert.match(printed, /METHOD: "SHA-256", FILE: "hash.py", ARG_str4/);
    assert.match(printed, /METHOD: "is_SHA512", FILE: "hash.py", ARG_s/);
    assert.match(printed, /METHOD: "clear", FILE: "other.py"/);
    const second = compile(printed, schema);
    const signature = blocks => pythonBlocks(blocks).map(block => ({
        opcode: block.opcode,
        info: infoOf(block),
        inputs: Object.keys(block.inputs).sort(),
        fields: Object.keys(block.fields).sort()
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    assert.deepEqual(signature(second.blocks), signature(first.blocks));
    const again = printDsl(second.blocks, false, second.comments, second.frames, schema);
    assert.equal(again, printed);

    // 带底改写：原来的积木按 id 对上，mutation.blockInfo 原样保留
    const based = compile(printed, schema, {baseBlocks: first.blocks});
    assert.deepEqual(signature(based.blocks), signature(first.blocks));
});

test('an existing block keeps its own variant when rewritten without selectors', () => {
    const schema = schemaOf(oneFile);
    const created = compile('looks.say(GandiPython.runPythonAndReturn({ ARG_str4: "abc" }));', schema);
    const [block] = pythonBlocks(created.blocks);
    const printed = printDsl(created.blocks, false, created.comments, created.frames, schema);
    const edited = printed.replace('"abc"', '"xyz"');
    const result = compile(edited, schema, {baseBlocks: created.blocks});
    const kept = result.blocks[block.id];
    assert.equal(infoOf(kept).extra.METHOD.name, 'SHA-256');
});

test('help lists every variant', () => {
    const schema = schemaOf(twoFiles);
    const help = getBlocksHelp('GandiPython', schema, 50).filter(item => item.opcode.startsWith('GandiPython_runPython'));
    const examples = help.map(item => item.example);
    assert.equal(help.length, 8, examples.join('\n'));
    assert.ok(examples.some(text => text.includes('METHOD: "SHA-256"') && text.includes('FILE: "hash.py"') && text.includes('ARG_str4')), examples.join('\n'));
    assert.ok(examples.some(text => text.includes('METHOD: "is_SHA512"') && text.includes('ARG_s')), examples.join('\n'));
    assert.ok(examples.some(text => text.includes('METHOD: "clear"')), examples.join('\n'));
    const byName = getBlocksHelp('is_SHA512', schema, 50);
    assert.ok(byName.some(item => item.example.includes('is_SHA512')), 'search by function name');
});

test('unknown argument names still fail', () => {
    const schema = schemaOf(oneFile);
    const result = compileDsl('looks.say(GandiPython.runPythonAndReturn({ ARG_nope: "x" }));', {schema});
    assert.ok(errors(result).some(item => item.code === 'E_UNKNOWN_ARG'));
});


test('stale blocks whose definition was removed roundtrip on a based rewrite', () => {
    const before = schemaOf(oneFile);
    const after = schemaOf(python([
        ...oneFile[0].blocks.filter(block => block.extra?.METHOD?.name !== 'SHA-256')
    ]));
    const created = compile('looks.say(GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "hash.py", ARG_str4: "abc" }));', before);
    const [original] = pythonBlocks(created.blocks);
    const printed = printDsl(created.blocks, false, created.comments, created.frames, after);
    assert.match(printed, /METHOD: "SHA-256", FILE: "hash.py", ARG_str4/);
    const result = compile(printed, after, {baseBlocks: created.blocks});
    const kept = result.blocks[original.id];
    assert.deepEqual(kept.mutation, original.mutation);
    assert.deepEqual(Object.keys(kept.inputs), ['ARG_str4']);
    assert.equal(printDsl(result.blocks, false, result.comments, result.frames, after), printed);

    const wrong = compileDsl('looks.say(GandiPython.runPythonAndReturn({ METHOD: "unknown", FILE: "hash.py", ARG_str4: "abc" }));',
        {schema: after, baseBlocks: created.blocks});
    assert.ok(errors(wrong).some(item => /Unknown .* block with METHOD/.test(item.message)));
});

test('unmatched METHOD or FILE reports an error instead of choosing another variant', () => {
    const schema = schemaOf(twoFiles);
    const sources = [
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "missing", ARG_str4: "abc" }));',
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "wrong.py", ARG_str4: "abc" }));',
        'looks.say(GandiPython.runPythonAndReturn({ FILE: "wrong.py", ARG_str4: "abc" }));',
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "is_SHA512", FILE: "other.py", ARG_str4: "abc" }));',
        'GandiPython.runPython({ METHOD: "missing" });'
    ];
    for (const source of sources) {
        const result = compileDsl(source, {schema});
        assert.ok(errors(result).some(item => item.code === 'E_UNKNOWN_ARG' && /Unknown .* block with/.test(item.message)),
            source + ' => ' + JSON.stringify(errors(result)));
    }
    const created = compile('looks.say(GandiPython.runPythonAndReturn({ ARG_str4: "abc" }));', schema);
    const based = compileDsl('looks.say(GandiPython.runPythonAndReturn({ METHOD: "missing", FILE: "hash.py", ARG_str4: "abc" }));',
        {schema, baseBlocks: created.blocks});
    assert.ok(errors(based).some(item => /Unknown .* block with METHOD/.test(item.message)));

    const byFile = compile('looks.say(GandiPython.runPythonAndReturn({ FILE: "other.py", ARG_text: "x" }));', schema);
    assert.equal(infoOf(pythonBlocks(byFile.blocks)[0]).extra.FILE, 'other.py');

    // 通用积木仍可用任意函数名
    const genericResult = compile('GandiPython.runPython({ METHOD: "custom", FILE: "x.py", ARGS: "[]" });', schema);
    const [g] = pythonBlocks(genericResult.blocks);
    assert.equal(infoOf(g).extra, undefined);
    const printed = printDsl(genericResult.blocks, false, genericResult.comments, genericResult.frames, schema);
    const again = compile(printed, schema, {baseBlocks: genericResult.blocks});
    assert.equal(infoOf(again.blocks[g.id]).extra, undefined);
});

test('an existing generic block can switch to a generated variant', () => {
    const schema = schemaOf(twoFiles);
    const cases = [
        ['GandiPython.runPython({ METHOD: "f", FILE: "hash.py", ARGS: "[]" });',
            'GandiPython.runPython({ METHOD: "save", FILE: "hash.py", ARG_path: "a" });', 'save', ['ARG_path']],
        ['GandiPython.runPython({ METHOD: "f", FILE: "hash.py", ARGS: "[]" });',
            'GandiPython.runPython({ ARG_items: "list" });', 'store', ['ARG_items']],
        ['looks.say(GandiPython.runPythonAndReturn({ METHOD: "f", FILE: "hash.py", ARGS: "[]" }));',
            'looks.say(GandiPython.runPythonAndReturn({ METHOD: "is_SHA512", FILE: "hash.py", ARG_s: "a" }));', 'is_SHA512', ['ARG_s']]
    ];
    for (const [from, to, method, inputs] of cases) {
        const created = compile(from, schema);
        const [original] = pythonBlocks(created.blocks);
        const result = compile(to, schema, {baseBlocks: created.blocks});
        const kept = result.blocks[original.id];
        assert.ok(kept, 'existing block reused: ' + to);
        assert.equal(infoOf(kept).extra?.METHOD?.name, method, to);
        assert.deepEqual(Object.keys(kept.inputs), inputs, to);
    }
    const created = compile('GandiPython.runPython({ METHOD: "save", FILE: "hash.py", ARGS: "[]" });', schema);
    const [original] = pythonBlocks(created.blocks);
    const keptGeneric = compile('GandiPython.runPython({ METHOD: "save", FILE: "hash.py" });', schema, {baseBlocks: created.blocks});
    assert.equal(infoOf(keptGeneric.blocks[original.id]).extra, undefined);
});

test('a changed function signature refreshes stored block info', () => {
    const before = schemaOf(oneFile);
    const changed = generated('runPythonAndReturn', 'reporter', 'hash.py', 'SHA-256', {str4: 'int', salt: 'str'});
    const after = schemaOf(python(oneFile[0].blocks.map(block =>
        block.extra?.METHOD?.name === 'SHA-256' ? changed : block)));
    for (const source of [
        'looks.say(GandiPython.runPythonAndReturn({ ARG_str4: 1, ARG_salt: "x" }));',
        'looks.say(GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "hash.py", ARG_str4: 1, ARG_salt: "x" }));'
    ]) {
        const created = compile('looks.say(GandiPython.runPythonAndReturn({ ARG_str4: 1 }));', before);
        const [original] = pythonBlocks(created.blocks);
        const result = compile(source, after, {baseBlocks: created.blocks});
        const kept = result.blocks[original.id];
        assert.deepEqual(infoOf(kept), changed);
        assert.deepEqual(Object.keys(kept.inputs).sort(), ['ARG_salt', 'ARG_str4']);
        const printed = printDsl(result.blocks, false, result.comments, result.frames, after);
        const again = compile(printed, after, {baseBlocks: result.blocks});
        assert.deepEqual(again.blocks[original.id].mutation, kept.mutation);
    }

    // 删除了参数：旧参数不留在积木上
    const fewer = generated('runPythonAndReturn', 'reporter', 'hash.py', 'SHA-256', {str4: 'int'});
    const fewerSchema = schemaOf(python(oneFile[0].blocks.map(block =>
        block.extra?.METHOD?.name === 'SHA-256' ? fewer : block)));
    const created = compile('looks.say(GandiPython.runPythonAndReturn({ ARG_str4: 1, ARG_salt: "x" }));', after);
    const [original] = pythonBlocks(created.blocks);
    const printed = printDsl(created.blocks, false, created.comments, created.frames, fewerSchema);
    const result = compile(printed, fewerSchema, {baseBlocks: created.blocks});
    assert.deepEqual(infoOf(result.blocks[original.id]), fewer);
    assert.deepEqual(Object.keys(result.blocks[original.id].inputs), ['ARG_str4']);
});

test('an added function argument prints and rewrites with a default slot', () => {
    const initial = generated('runPython', 'command', 'hash.py', 'save', {path: 'str', omitted: 'str', removed: 'str'});
    const changed = JSON.parse(JSON.stringify(initial));
    delete changed.arguments.ARG_removed;
    changed.arguments.ARG_salt = {type: 'string', defaultValue: 'default salt'};
    changed.arguments.ARG_count = {type: 'number', defaultValue: 3};
    changed.arguments.ARG_flag = {type: 'Boolean'};
    changed.arguments.LSTRET = {type: 'string', menu: 'LIST_MENU'};
    changed.extra.METHOD.args = [
        {name: 'path', type: 'str'}, {name: 'omitted', type: 'str'},
        {name: 'salt', type: 'str'}, {name: 'count', type: 'int'}, {name: 'flag', type: 'bool'}
    ];
    const schemaFor = block => schemaOf([{id: 'GandiPython',
        blocks: [generic('runPython', 'command'), block],
        menus: {LIST_MENU: {acceptReporters: false, items: [['out', 'out'], ['second', 'second']]}}}]);
    const before = schemaFor(initial), after = schemaFor(changed);
    const created = compile('GandiPython.runPython({ METHOD: "save", FILE: "hash.py", ARG_path: "kept", ARG_removed: "old" });', before);
    const [original] = pythonBlocks(created.blocks);
    const existing = JSON.parse(JSON.stringify(created.blocks[original.inputs.ARG_path.block]));

    const printed = printDsl(created.blocks, false, created.comments, created.frames, after);
    assert.doesNotMatch(printed, /ARG_removed/);
    assert.match(printed, /ARG_path: "kept"/);
    assert.match(printed, /ARG_salt: "default salt"/);
    assert.match(printed, /ARG_count: 3/);
    assert.match(printed, /ARG_flag: _/);
    assert.match(printed, /LSTRET: "out"/);

    for (const source of [printed, 'GandiPython.runPython({ METHOD: "save", FILE: "hash.py" });']) {
        const result = compile(source, after, {baseBlocks: created.blocks});
        const kept = result.blocks[original.id];
        assert.ok(kept, source);
        assert.deepEqual(infoOf(kept), changed);
        assert.deepEqual(kept.inputs.ARG_path, original.inputs.ARG_path);
        assert.deepEqual(result.blocks[kept.inputs.ARG_path.block], existing);
        assert.equal(kept.inputs.ARG_removed, undefined);
        assert.equal(kept.inputs.ARG_omitted, undefined, 'a previously omitted argument stays omitted');
        const salt = result.blocks[kept.inputs.ARG_salt.block];
        const count = result.blocks[kept.inputs.ARG_count.block];
        assert.equal(salt.opcode, 'text');
        assert.equal(salt.shadow, true);
        assert.equal(salt.parent, kept.id);
        assert.equal(salt.fields.TEXT.value, 'default salt');
        assert.equal(count.opcode, 'math_number');
        assert.equal(Number(count.fields.NUM.value), 3);
        assert.deepEqual(kept.inputs.ARG_flag, {name: 'ARG_flag', block: null, shadow: null});
        assert.equal(kept.fields.LSTRET.value, 'out');

        const againPrinted = printDsl(result.blocks, false, result.comments, result.frames, after);
        assert.equal(againPrinted, printed);
        const again = compile(againPrinted, after, {baseBlocks: result.blocks});
        assert.deepEqual(again.blocks[original.id], kept);
    }

    // 明确写出的值优先，包括 null（不保留输入）
    const explicit = compile('GandiPython.runPython({ METHOD: "save", FILE: "hash.py", ARG_salt: "custom", ARG_count: null, LSTRET: "second" });',
        after, {baseBlocks: created.blocks});
    const kept = explicit.blocks[original.id];
    assert.equal(explicit.blocks[kept.inputs.ARG_salt.block].fields.TEXT.value, 'custom');
    assert.equal(kept.inputs.ARG_count, undefined);
    assert.equal(kept.fields.LSTRET.value, 'second');
});

test('parent slot checks use the existing child variant', () => {
    const blocks = [
        generic('runPythonAndReturn', 'reporter'),
        generated('runPythonAndReturn', 'Boolean', 'hash.py', 'is_SHA512', {s: 'str'}),
        generated('runPythonAndReturn', 'reporter', 'hash.py', 'SHA-256', {s: 'str'})
    ];
    const schema = schemaOf(python(blocks));
    assert.equal(schema.GandiPython_runPythonAndReturn.shape, 'reporter');

    for (const current of [schema, schemaOf(python(blocks.filter(block => block.extra?.METHOD?.name !== 'is_SHA512')))]) {
        const created = compile('if (GandiPython.runPythonAndReturn({ METHOD: "is_SHA512", FILE: "hash.py", ARG_s: "a" })) {}', schema);
        const [original] = pythonBlocks(created.blocks);
        assert.equal(infoOf(original).blockType, 'Boolean');

        // Place the existing boolean child in a value slot, preserving its anchor while moving it into a new boolean slot.
        const source = 'if (GandiPython.runPythonAndReturn({ })) {}';
        const childBase = JSON.parse(JSON.stringify(created.blocks));
        const parent = childBase[original.parent];
        parent.inputs.CONDITION = {...parent.inputs.CONDITION, block: null, shadow: null};
        childBase[original.id] = {...childBase[original.id], parent: null, topLevel: true};

        const start = source.indexOf('GandiPython');
        const end = source.indexOf('({ })', start) + '({ })'.length;
        const result = compile(source, current, {baseBlocks: childBase, anchors: [{start, end, id: original.id}]});
        const kept = result.blocks[original.id];
        assert.ok(kept);
        assert.equal(infoOf(kept).extra.METHOD.name, 'is_SHA512');
        assert.equal(infoOf(kept).blockType, 'Boolean');

        const unanchored = compileDsl('if (GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "hash.py", ARG_s: "a" })) {}', {schema});
        assert.ok(errors(unanchored).some(item => item.code === 'E_SLOT_TYPE'));
    }
});

test('unquoted dropdown values are lowered according to the selected dynamic variant', () => {
    const list = {type: 'string', menu: 'LIST_MENU'};
    const collect = generated('runPython', 'command', 'lists.py', 'collect', {}, {LSTRET: list});
    const store = generated('runPython', 'command', 'lists.py', 'store', {}, {ARG_items: list});
    const lastCommand = generated('runPython', 'command', 'lists.py', 'plain', {path: 'str'});
    const firstReporter = generated('runPythonAndReturn', 'reporter', 'lists.py', 'lookup', {text: 'str'}, {ARG_items: list});
    const lastReporter = generated('runPythonAndReturn', 'reporter', 'lists.py', 'echo', {text: 'str'}, {ARG_items: {type: 'string', defaultValue: ''}});
    const stale = generated('runPython', 'command', 'lists.py', 'removed', {}, {LSTRET: list});
    const schemaFor = blocks => schemaOf([{id: 'GandiPython', blocks,
        menus: {LIST_MENU: {acceptReporters: false, items: [['out', 'out'], ['second', 'second']]}}}]);
    const schema = schemaFor([generic('runPython', 'command'), generic('runPythonAndReturn', 'reporter'),
        collect, store, lastCommand, firstReporter, lastReporter]);
    assert.equal(schema.GandiPython_runPython.fields.LSTRET, undefined);
    assert.equal(schema.GandiPython_runPython.fields.ARG_items, undefined);
    assert.ok(schema.GandiPython_runPythonAndReturn.inputs.ARG_items);

    const variables = {self: {out: {id: 'list-out', type: 'list'}}, stage: {}};
    const check = (source, key, method, options = {}) => {
        const result = compile(source, schema, {variables, ...options});
        const block = pythonBlocks(result.blocks).find(item => infoOf(item)?.extra?.METHOD?.name === method);
        assert.ok(block, source);
        assert.equal(block.fields[key]?.value, 'out', source);
        assert.equal(block.inputs[key], undefined, source);
        return result;
    };

    for (const src of [
        'GandiPython.runPython({ METHOD: "collect", FILE: "lists.py", LSTRET: out });',
        'GandiPython.runPython({ LSTRET: out });'
    ]) check(src, 'LSTRET', 'collect');
    check('GandiPython.runPython({ METHOD: "store", FILE: "lists.py", ARG_items: out });', 'ARG_items', 'store');
    check('GandiPython.runPython({ ARG_items: out });', 'ARG_items', 'store');

    // 嵌套在其他积木里的子积木
    check('looks.say(GandiPython.runPythonAndReturn({ METHOD: "lookup", FILE: "lists.py", ARG_text: "a", ARG_items: out }));',
        'ARG_items', 'lookup');
    // 同一个参数名在最后注册的变体里是输入：仍然按输入处理
    const input = compile('looks.say(GandiPython.runPythonAndReturn({ METHOD: "echo", FILE: "lists.py", ARG_text: "a", ARG_items: out }));',
        schema, {variables});
    const [echo] = pythonBlocks(input.blocks);
    assert.equal(echo.fields.ARG_items, undefined);
    assert.equal(input.blocks[echo.inputs.ARG_items.block].opcode, 'data_listcontents');

    // 改写原积木、省略 METHOD / FILE
    const created = compile('GandiPython.runPython({ METHOD: "collect", FILE: "lists.py", LSTRET: "second" });', schema);
    const [original] = pythonBlocks(created.blocks);
    const rewritten = check('GandiPython.runPython({ LSTRET: out });', 'LSTRET', 'collect', {baseBlocks: created.blocks});
    assert.ok(rewritten.blocks[original.id]);

    // 嵌套的旧积木没有写选择符：按它原来的变体降级
    const nested = compile('looks.say(GandiPython.runPythonAndReturn({ METHOD: "lookup", FILE: "lists.py", ARG_text: "a", ARG_items: "second" }));', schema);
    const nestedResult = check('looks.say(GandiPython.runPythonAndReturn({ ARG_text: "a", ARG_items: out }));',
        'ARG_items', 'lookup', {baseBlocks: nested.blocks});
    assert.ok(nestedResult.blocks[pythonBlocks(nested.blocks)[0].id]);

    // 定义已删除的旧积木仍按它自己保存的签名处理
    const beforeRemoval = schemaFor([generic('runPython', 'command'), stale, lastCommand]);
    const old = compile('GandiPython.runPython({ METHOD: "removed", FILE: "lists.py", LSTRET: "second" });', beforeRemoval);
    check('GandiPython.runPython({ METHOD: "removed", FILE: "lists.py", LSTRET: out });', 'LSTRET', 'removed',
        {baseBlocks: old.blocks});
});

test('a valid rewrite leaves no diagnostics from speculative variant lowering', () => {
    const list = {type: 'string', menu: 'LIST_MENU'};
    const earlierReporter = generated('runPythonAndReturn', 'reporter', 'lists.py', 'lookup', {}, {ARG_items: list});
    const lastReporter = generated('runPythonAndReturn', 'reporter', 'lists.py', 'echo', {}, {ARG_items: {type: 'string', defaultValue: ''}});
    const earlierCommand = generated('runPython', 'command', 'lists.py', 'store', {}, {ARG_items: list});
    const lastCommand = generated('runPython', 'command', 'lists.py', 'plain', {items: 'str'});
    const schema = schemaOf([{id: 'GandiPython',
        blocks: [generic('runPythonAndReturn', 'reporter'), generic('runPython', 'command'),
            earlierReporter, lastReporter, earlierCommand, lastCommand],
        menus: {LIST_MENU: {acceptReporters: false, items: [['out', 'out'], ['second', 'second']]}}}]);
    // 角色和舞台都有 out：当作输入时有歧义，当作下拉字段时合法
    const variables = {
        self: {out: {id: 'self-out', type: 'list'}},
        stage: {out: {id: 'stage-out', type: 'list'}}
    };
    const cases = [
        ['looks.say(GandiPython.runPythonAndReturn({ METHOD: "lookup", FILE: "lists.py", ARG_items: "second" }));',
            'looks.say(GandiPython.runPythonAndReturn({ ARG_items: out }));', 'lookup'],
        ['looks.say(Boolean(GandiPython.runPythonAndReturn({ METHOD: "lookup", FILE: "lists.py", ARG_items: "second" })));',
            'looks.say(Boolean(GandiPython.runPythonAndReturn({ ARG_items: out })));', 'lookup'],
        ['GandiPython.runPython({ METHOD: "store", FILE: "lists.py", ARG_items: "second" });',
            'GandiPython.runPython({ ARG_items: out });', 'store'],
        ['if (true) {\nGandiPython.runPython({ METHOD: "store", FILE: "lists.py", ARG_items: "second" });\n}',
            'if (true) {\nGandiPython.runPython({ ARG_items: out });\n}', 'store']
    ];
    for (const [initial, rewrite, method] of cases) {
        const created = compile(initial, schema, {variables});
        const [original] = pythonBlocks(created.blocks);
        const result = compileDsl(rewrite, {schema, variables, baseBlocks: created.blocks});
        assert.deepEqual(result.diagnostics, [], rewrite);
        assert.ok(result.blocks, rewrite);
        const kept = result.blocks[original.id];
        assert.ok(kept, rewrite);
        assert.equal(infoOf(kept).extra.METHOD.name, method, rewrite);
        assert.equal(kept.fields.ARG_items.value, 'out', rewrite);
    }

    // 最终选中的变体确实把参数当作输入时，歧义错误仍要报告
    const created = compile('looks.say(GandiPython.runPythonAndReturn({ METHOD: "echo", FILE: "lists.py", ARG_items: "x" }));',
        schema, {variables});
    const invalid = compileDsl('looks.say(GandiPython.runPythonAndReturn({ ARG_items: out }));',
        {schema, variables, baseBlocks: created.blocks});
    assert.deepEqual([...new Set(invalid.diagnostics.map(item => item.code))], ['E_AMBIGUOUS_VAR']);
});

console.log(`python dynamic variants: ${passed} passed`);
