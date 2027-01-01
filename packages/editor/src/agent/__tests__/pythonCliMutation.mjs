// GANDI-952：CLI 通过编辑器的虚拟文件写入 Python 积木，保存后必须和手动拖出的积木一样带完整的 mutation.blockInfo。
//
//   node src/agent/__tests__/pythonCliMutation.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const load = async entry => {
    const {outputFiles} = await build({entryPoints: [path.resolve(root, entry)], bundle: true,
        platform: 'node', format: 'esm', write: false, logLevel: 'silent', alias: {'@': path.resolve(root, 'src')},
        plugins: [{name: 'browser-render-stub', setup(b) {
            b.onResolve({filter: /sound2\/audio\/render$/}, () => ({path: 'sound2-render', external: true}));
        }}]});
    return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
};
const {vmProjectSources} = await load('src/agent/vmProject.ts');
const {VirtualFiles} = await load('src/agent/virtualFiles.ts');
const {exportSchema} = await load('src/dsl/index.ts');
const {blocksFromDom} = await load('src/codemode/fragment.ts');
const require = createRequire(import.meta.url);
const makeVM = require(path.resolve(root, '../vm/test/fixtures/make-test-vm'));
const {JSDOM} = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>');

const emptyBlockly = {Blocks: {}, Workspace: class { dispose() {} }};
const generated = (opcode, blockType, file, method, args = [], extra = {}) => ({
    opcode, isDynamic: true, disableMonitor: true, blockType,
    text: file + ' ' + method + ' (' + args.map(name => ' ' + name + ': [ARG_' + name + ']').join(',') + ')' +
        (extra.LSTRET ? ' -> [LSTRET]' : ''),
    extra: {FILE: file, METHOD: {name: method, args: args.map(name => ({name, type: 'str', default: null}))}},
    arguments: {...Object.fromEntries(args.map(name => ['ARG_' + name, {type: 'string', defaultValue: ''}])), ...extra}
});
const generic = (opcode, blockType) => ({
    opcode, isDynamic: true, blockType, hideFromPalette: true,
    text: 'Call the method [METHOD] of file [FILE] with the arguments [ARGS]',
    arguments: {METHOD: {type: 'string', defaultValue: ''}, FILE: {type: 'string'}, ARGS: {type: 'string', defaultValue: '[]'}}
});

const reporter = generated('runPythonAndReturn', 'reporter', 'hash.py', 'SHA-256', ['str4']);
const boolean = generated('runPythonAndReturn', 'Boolean', 'hash.py', 'is_SHA512', ['s']);
const command = generated('runPython', 'command', 'hash.py', 'save', ['path']);
const listing = generated('runPython', 'command', 'other.py', 'collect', [], {LSTRET: {type: 'string', menu: 'LIST_MENU'}});
const other = generated('runPythonAndReturn', 'reporter', 'other.py', 'SHA-256', ['text']);
const typed = {
    ...generated('runPythonAndReturn', 'reporter', 'typed.py', 'typed'),
    text: 'typed.py typed ( number: [ARG_number], flag: [ARG_flag], items: [ARG_items])',
    extra: {FILE: 'typed.py', METHOD: {name: 'typed', args: [
        {name: 'number', type: 'int', default: 1}, {name: 'flag', type: 'bool', default: null},
        {name: 'items', type: 'list', default: null}]}},
    arguments: {ARG_number: {type: 'number', defaultValue: 1}, ARG_flag: {type: 'Boolean', defaultValue: ''},
        ARG_items: {type: 'string', menu: 'LIST_MENU'}}
};
const noArgs = generated('runPythonAndReturn', 'reporter', 'typed.py', 'nothing');
const genericReporter = generic('runPythonAndReturn', 'reporter');
const genericCommand = generic('runPython', 'command');


// 实际执行 gandi read / gandi write，本地桥把请求转给编辑器使用的 VirtualFiles 和真实 VM。
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gandi-python-cli-'));
process.on('exit', () => fs.rmSync(home, {recursive: true, force: true}));
let activeFiles;
let bridgeError;
const code = 'a'.repeat(48); // 仅用于本地测试的配对码
const server = createServer(async (request, response) => {
    try {
        let text = '';
        for await (const chunk of request) text += chunk;
        const {method, args} = JSON.parse(text);
        let result;
        if (method === 'read_file') result = await activeFiles.read(args.ref);
        else if (method === 'write_file') result = await activeFiles.write(args.ref, String(args.content ?? ''), args.baseRev);
        else throw new Error('Unexpected CLI method: ' + method);
        response.end(JSON.stringify({ok: true, result}));
    } catch (error) {
        bridgeError = error;
        response.end(JSON.stringify({ok: false, error: {code: error.code ?? 'E_TEST', message: error.message}}));
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = 'http://127.0.0.1:' + server.address().port;
fs.writeFileSync(path.join(home, 'cli-pairing.json'), JSON.stringify({code}));
fs.writeFileSync(path.join(home, 'cli-binding.json'), JSON.stringify({session: 'fixture-session', endpoint}));
const cliEnv = {...process.env, GANDI_CLI_HOME: home, GANDI_CLI_ENDPOINT: endpoint};
delete cliEnv.GANDI_CLI_PROFILE;
const cli = args => new Promise((resolve, reject) => {
    bridgeError = undefined;
    const child = spawn(process.execPath, [path.resolve(root, '../cli/bin/gandi.mjs'), ...args], {env: cliEnv});
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill(), 15000);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', status => {
        clearTimeout(timer);
        if (status !== 0) {
            reject(new Error('gandi ' + args[0] + ' failed: ' + stderr + ' ' + JSON.stringify(bridgeError?.details ?? null)));
        } else {
            try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
        }
    });
});
const draft = path.join(home, 'page.js');
const cliWrite = async (file, content) => {
    const metadata = await cli(['read', file.path, '--output', draft]);
    fs.writeFileSync(draft, content);
    await cli(['write', file.path, '--file', draft, '--base-rev', metadata.rev]);
};

let passed = 0;
const run = async (name, definitions, cases) => {
    const vm = makeVM();
    try {
        await vm.loadProject(fs.readFileSync(path.resolve(root, '../vm/test/fixtures/default.sb3')));
        const calls = [];
        vm.extensionManager.registerExtension('GandiPython', {
            getInfo() {
                return {id: 'GandiPython', name: 'Python', blocks: definitions,
                    menus: {LIST_MENU: {acceptReporters: false, items: [['out', 'out']]}}};
            },
            runPython(args) { calls.push(['runPython', args.mutation?.blockInfo?.extra?.METHOD?.name]); },
            runPythonAndReturn(args) { calls.push(['runPythonAndReturn', args.mutation?.blockInfo?.extra?.METHOD?.name]); return ''; }
        });
        const category = () => vm.runtime._blockInfo.find(c => c.id === 'GandiPython');
        assert.ok(category(), 'GandiPython registered');
        const exportCurrent = () => exportSchema(emptyBlockly, vm.runtime._blockInfo.map(c => ({
            id: c.id, blocks: (c.blocks ?? []).map(b => b.info ?? b), menus: c.menuInfo, version: c.version, url: c.url
        })));
        const core = JSON.parse(fs.readFileSync(path.resolve(root, 'src/dsl/core-schema.json'), 'utf8'));
        const schema = () => ({...core, ...exportCurrent()});
        const files = new VirtualFiles(() => vmProjectSources(vm, {schema}));
        activeFiles = files;
        const sprite = vm.runtime.targets.find(t => t.isOriginal && !t.isStage);
        if (name === 'unquoted dropdowns on earlier variants') sprite.lookupOrCreateList('out', 'out');
        const page = async () => {
            const entry = (await files.list()).find(f => f.id.startsWith('blocks:' + sprite.id + ':'));
            assert.ok(entry);
            return entry;
        };

        for (const item of cases) {
            const body = item.definition.opcode === 'runPython' ? item.call + ';' :
                item.definition.blockType === 'Boolean' ? 'if (' + item.call + ') {}' : 'looks.say(' + item.call + ');';
            const source = 'when.flagclicked(() => {\n    ' + body + '\n});\n';
            const file = await page();
            await files.write(file.id, '', (await files.read(file.id)).rev);
            await cliWrite(file, source);

            const find = blocks => Object.values(blocks).filter(b => b.opcode === 'GandiPython_' + item.definition.opcode && !b.shadow);
            const saved = find(sprite.blocks._blocks);
            assert.equal(saved.length, 1, item.call);
            if (name === 'unquoted dropdowns on earlier variants') {
                const key = item.definition === listing ? 'LSTRET' : 'ARG_items';
                assert.equal(saved[0].fields[key]?.value, 'out', item.call);
                assert.equal(saved[0].inputs[key], undefined, item.call);
            }
            const palette = category().blocks.find(b => b.info &&
                b.info.opcode === item.definition.opcode &&
                b.info.extra?.FILE === item.definition.extra?.FILE &&
                b.info.extra?.METHOD?.name === item.definition.extra?.METHOD?.name);
            assert.ok(palette);
            const element = new dom.window.DOMParser().parseFromString('<xml>' + palette.xml + '</xml>', 'text/xml');
            const manual = blocksFromDom(element.documentElement.firstElementChild);
            const expected = JSON.parse(JSON.stringify(manual.blocks[manual.rootId].mutation));
            assert.ok(expected?.blockInfo, 'manual block has mutation');
            assert.equal(JSON.stringify(saved[0].mutation), JSON.stringify(expected),
                name + ': ' + item.call + ' saved mutation differs from manual block');

            const serialized = JSON.parse(vm.toJSON());
            const savedSerialized = serialized.targets.flatMap(t => find(Array.isArray(t.blocks) ? {} : t.blocks));
            assert.equal(savedSerialized.length, 1);
            assert.deepEqual(savedSerialized[0].mutation, expected, 'serialized mutation: ' + item.call);

            const read = await cli(['read', file.path, '--output', draft]);
            await cli(['write', file.path, '--file', draft, '--base-rev', read.rev]);
            assert.deepEqual(JSON.parse(JSON.stringify(find(sprite.blocks._blocks)[0].mutation)), expected,
                'rewrite keeps mutation: ' + item.call);

            passed++;
            console.log('PASS ' + name + ': ' + item.call);
        }
    } finally {
        vm.quit();
    }
};

await run('multiple variants', [genericCommand, genericReporter, reporter, boolean, command, listing, other, typed, noArgs], [
    {definition: reporter, call: 'GandiPython.runPythonAndReturn({ ARG_str4: "abc" })'},
    {definition: boolean, call: 'GandiPython.runPythonAndReturn({ ARG_s: "abc" })'},
    {definition: command, call: 'GandiPython.runPython({ ARG_path: "a" })'},
    {definition: listing, call: 'GandiPython.runPython({ METHOD: "collect", FILE: "other.py", LSTRET: "out" })'},
    {definition: other, call: 'GandiPython.runPythonAndReturn({ METHOD: "SHA-256", FILE: "other.py", ARG_text: "x" })'},
    {definition: typed, call: 'GandiPython.runPythonAndReturn({ ARG_number: 2, ARG_flag: true, ARG_items: "out" })'},
    {definition: noArgs, call: 'GandiPython.runPythonAndReturn({ METHOD: "nothing", FILE: "typed.py" })'},
    {definition: genericCommand, call: 'GandiPython.runPython({ METHOD: "f", FILE: "hash.py", ARGS: "[]" })'},
    {definition: genericReporter, call: 'GandiPython.runPythonAndReturn({ METHOD: "f", FILE: "hash.py", ARGS: "[]" })'}
]);

// 带下拉字段的变体排在前面，最后注册的变体没有这些字段
await run('unquoted dropdowns on earlier variants', [genericCommand, genericReporter, listing, typed, command, reporter], [
    {definition: listing, call: 'GandiPython.runPython({ METHOD: "collect", FILE: "other.py", LSTRET: out })'},
    {definition: listing, call: 'GandiPython.runPython({ LSTRET: out })'},
    {definition: typed, call: 'GandiPython.runPythonAndReturn({ ARG_number: 2, ARG_flag: true, ARG_items: out })'}
]);

await run('single registered dynamic block', [reporter, command], [
    {definition: reporter, call: 'GandiPython.runPythonAndReturn({ ARG_str4: "abc" })'},
    {definition: command, call: 'GandiPython.runPython({ ARG_path: "a" })'}
]);


await run('only generic blocks', [genericCommand, genericReporter], [
    {definition: genericCommand, call: 'GandiPython.runPython({ METHOD: "f", FILE: "hash.py", ARGS: "[]" })'},
    {definition: genericReporter, call: 'GandiPython.runPythonAndReturn({ METHOD: "f", FILE: "hash.py", ARGS: "[]" })'}
]);
server.close();
dom.window.close();
console.log('CLI Python mutation: ' + passed + ' passed');
process.exit(0);
