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

console.log(`python dynamic variants: ${passed} passed`);
