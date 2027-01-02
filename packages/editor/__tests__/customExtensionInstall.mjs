// GANDI-904: install custom extensions from a local file, pasted source, or URL.
// Run: node --test packages/editor/__tests__/customExtensionInstall.mjs
import assert from 'node:assert/strict';
import test, {before, after, beforeEach, afterEach} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const makeTestVM = require('../vm/test/fixtures/make-test-vm.js');
const {build} = require('esbuild');
const {JSDOM} = require('jsdom');

const vm = makeTestVM();
const prefix = 'data:text/javascript;charset=utf-8,';
const entry = {id: '', name: '自定义扩展', promptForUrl: true};
const extension = id =>
    '// 中文 😀 #?% & +\n' +
    'Scratch.extensions.register({\n' +
    '  hello() {},\n' +
    '  getInfo() { return {id: ' + JSON.stringify(id) + ', name: "中文扩展", blocks: [\n' +
    '    {opcode: "hello", blockType: "command", text: "你好"}]}; }\n' +
    '});\n';

const state = {calls: [], fallbackMissing: false};
globalThis.__customExtensionTest = state;

let dom, w, React, act, reactRoot, app;
const callbacks = {};

before(async () => {
    await vm.loadProject(fs.readFileSync(path.join(root, '../vm/test/fixtures/default.sb3')));
    dom = new JSDOM('<!doctype html><div id="root"></div>', {url: 'http://localhost', pretendToBeVisual: true});
    w = dom.window;
    for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement',
        'HTMLTextAreaElement', 'Element', 'Node', 'MutationObserver', 'Event']) {
        Object.defineProperty(globalThis, key, {value: w[key], configurable: true, writable: true});
    }
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    React = require('react');
    act = React.act;

    const stubs = {
        '@/vm/engine': 'export const engine = {vm: new Proxy({}, {get: (_, k) => globalThis.__customExtensionTest.proxyVm[k]})};',
        './catalogue': 'export const BUILTIN = []; export const FROM_URL = {};',
        './services': 'export const loadExtensionServices = async () => {};',
        './marketplace': 'export const hasMarketplace = () => true; export const marketplaceId = () => null; export const marketplaceURL = async () => null;',
        '@/scenes/useScenes': 'export const getScenesSnapshot = () => ({});',
        '@/blocks/toolbox': 'export const usesInterpolationBlocks = () => false;',
        '@/vm/projectSettings': 'export const setProjectSetting = () => {};',
        '@/ui/toast': 'export const toast = {error() {}};',
        '@/i18n': 'export const getLocale = () => "zh-cn"; export const tm = s => s; export const t = (s, p = {}) => s.replace(/\\{(\\w+)\\}/g, (_, k) => String(p[k] ?? ""));'
    };

    const manager = vm.extensionManager;
    const proxyManager = new Proxy(manager, {
        get(target, key) {
            if (key === 'loadExtensionURL') {
                return async (url, ...args) => {
                    state.calls.push(url);
                    if (url.startsWith('data:')) return manager.loadExtensionURL(url, ...args);
                    if (state.pending) await state.pending;
                    if (state.fallbackMissing) return;
                    state.remoteLoaded = url;
                };
            }
            if (key === 'isExtensionLoaded') return id => id === state.remoteLoaded || manager.isExtensionLoaded(id);
            if (key === 'isExtensionURLLoaded') {
                return url => url === state.remoteLoaded || manager.isExtensionURLLoaded(url);
            }
            const value = target[key];
            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
    state.proxyVm = {extensionManager: proxyManager, runtime: vm.runtime};

    const bundled = await build({
        stdin: {
            contents: "export {default as Dialog} from './src/extensions/CustomExtensionDialog';" +
                "export * from './src/extensions/localExtensionSource';" +
                "export {install} from './src/extensions/library';",
            resolveDir: root,
            loader: 'ts'
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        jsx: 'automatic',
        external: ['react', 'react-dom', 'react/jsx-runtime'],
        plugins: [{
            name: 'test-stubs',
            setup(b) {
                b.onResolve({filter: /.*/}, args => {
                    if (args.importer.includes('/src/extensions/') && Object.hasOwn(stubs, args.path)) {
                        return {path: args.path, namespace: 'stub'};
                    }
                });
                b.onLoad({filter: /.*/, namespace: 'stub'}, args => ({contents: stubs[args.path], loader: 'js'}));
            }
        }]
    });
    const Module = require('module');
    const mod = new Module(path.join(root, 'custom-extension-test.cjs'));
    mod.filename = path.join(root, 'custom-extension-test.cjs');
    mod.paths = Module._nodeModulePaths(root);
    mod._compile(bundled.outputFiles[0].text, mod.filename);
    app = mod.exports;
    reactRoot = require('react-dom/client').createRoot(w.document.getElementById('root'));
});

after(async () => {
    if (reactRoot) await act(async () => reactRoot.unmount());
    dom?.window.close();
    vm.quit();
});

const $ = selector => w.document.querySelector(selector);
const settle = async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
};
const waitFor = async predicate => {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        await settle();
    }
    assert.ok(predicate(), 'timed out; dialog: ' + w.document.body.textContent);
};

beforeEach(async () => {
    state.calls = [];
    state.fallbackMissing = false;
    state.pending = null;
    state.remoteLoaded = null;
    callbacks.closed = 0;
    callbacks.finished = 0;
    callbacks.lateErrors = [];
        await act(async () => {
        reactRoot.render(React.createElement(app.Dialog, {
            key: Math.random(),
            entry,
            onClose: () => { callbacks.closed++; },
            onStart: () => {},
            onFinished: () => { callbacks.finished++; },
            onLateError: message => callbacks.lateErrors.push(message)
        }));
    });
});

afterEach(async () => {
    await act(async () => reactRoot.render(null));
});

const tab = async mode => {
    await act(async () => $('#extlib-prompt-tab-' + mode).click());
};
const setValue = async (selector, value) => {
    const el = $(selector);
    const proto = el.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
    await act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new w.Event('input', {bubbles: true}));
    });
};
const submit = async () => {
    const closed = callbacks.closed;
    await act(async () => $('form').dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true})));
    await waitFor(() => callbacks.closed > closed || !$('form') || $('form').getAttribute('aria-busy') === 'false' || state.pending);
};
const choose = async files => {
    const input = $('input[type=file]');
    Object.defineProperty(input, 'files', {value: files, configurable: true});
    await act(async () => input.dispatchEvent(new w.Event('change', {bubbles: true})));
    await waitFor(() => $('[role=status]')?.textContent !== '正在读取扩展文件…');
};
const drop = async files => {
    const event = new w.Event('drop', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'dataTransfer', {value: {types: ['Files'], files}});
    await act(async () => $('form').dispatchEvent(event));
    await waitFor(() => $('[role=status]')?.textContent !== '正在读取扩展文件…');
    return event;
};
const alertText = () => $('[role=alert]')?.textContent ?? '';

test('preserves Unicode and reserved characters in the existing local extension format', async () => {
    const source = extension('encoding904');
    const url = app.encodeExtensionSource(source);
    assert.equal(url, prefix + encodeURIComponent(source));
    assert.equal(decodeURIComponent(url.slice(prefix.length)), source);
    assert.equal(vm.extensionManager.isValidExtensionURL(url), true);
    assert.equal(vm.extensionManager.isValidExtensionURL('javascript:alert(1)'), false);
    assert.throws(() => app.encodeExtensionSource(' \n\t'), /不能为空/);
    assert.throws(() => app.encodeExtensionSource('\uD800'), /Unicode/);
    assert.equal(await app.readExtensionFile([new File(['\uFEFF' + source], '扩展.JS')]), source);
});

test('rejects invalid, empty, multiple, unreadable, and non-UTF-8 files', async () => {
    const file = new File([extension('invalid904')], 'extension.js');
    await assert.rejects(app.readExtensionFile([]), /请选择/);
    await assert.rejects(app.readExtensionFile([file, file]), /一次只能/);
    await assert.rejects(app.readExtensionFile([new File(['x'], 'extension.txt')]), /只能读取/);
    await assert.rejects(app.readExtensionFile([new File([' \n'], 'empty.js')]), /为空/);
    await assert.rejects(app.readExtensionFile([new File([new Uint8Array([0xff, 0xfe])], 'bad.js')]), /UTF-8/);
    await assert.rejects(app.readExtensionFile([{
        name: 'unreadable.js',
        arrayBuffer: async () => { throw new Error('read denied'); }
    }]), /无法读取/);
});

test('loads a chosen file into the VM and saves and reloads it with an sb3 project', async () => {
    const source = extension('file904');
    await tab('file');
    assert.equal($('button[type=submit]').disabled, true);
    await choose([new File([source], 'file904.js')]);
    assert.equal($('textarea').value, source);
    assert.equal(state.calls.length, 0, 'choosing a file does not execute it');
    await submit();
    assert.equal(alertText(), '');
    assert.equal(callbacks.closed, 1);
    assert.equal(callbacks.finished, 1);
    assert.deepEqual(state.calls, [prefix + encodeURIComponent(source)]);
    assert.equal(vm.extensionManager.isExtensionLoaded('file904'), true);

    const stage = vm.runtime.getTargetForStage();
    stage.blocks.createBlock({
        id: 'block904', opcode: 'file904_hello', inputs: {}, fields: {},
        topLevel: true, parent: null, next: null, shadow: false
    });
    const project = JSON.parse(vm.toJSON());
    assert.equal(project.extensionURLs.file904, state.calls[0]);
    const saved = await vm.saveProjectSb3('nodebuffer');

    // Reload into a fresh VM after removing the original registration.
    delete stage.blocks._blocks.block904;
    vm.extensionManager.deleteExtensionById('file904');
    const reloaded = makeTestVM();
    try {
        await reloaded.loadProject(saved);
        assert.equal(reloaded.extensionManager.isExtensionLoaded('file904'), true);
        assert.equal(reloaded.extensionManager.getExtensionURLs().file904, state.calls[0]);
    } finally {
        reloaded.quit();
    }
});

test('reads a dropped file without passing the drop to the editor', async () => {
    let outside = 0;
    const listener = () => { outside++; };
    w.document.addEventListener('drop', listener);
    try {
        const source = extension('drop904');
        const over = new w.Event('drop', {bubbles: true, cancelable: true});
        // A text drag inside the dialog keeps the browser's default behavior.
        Object.defineProperty(over, 'dataTransfer', {value: {types: ['text/plain'], files: []}});
        await act(async () => $('form').dispatchEvent(over));
        assert.equal(over.defaultPrevented, false);
        outside = 0;

        const event = await drop([new File([source], 'drop904.js')]);
        assert.equal(event.defaultPrevented, true);
        assert.equal(outside, 0);
        assert.equal($('#extlib-prompt-tab-file').getAttribute('aria-selected'), 'true');
        assert.equal($('textarea').value, source);
        await submit();
        assert.equal(callbacks.closed, 1);
        assert.equal(vm.extensionManager.isExtensionLoaded('drop904'), true);
    } finally {
        w.document.removeEventListener('drop', listener);
    }
});

test('shows file validation errors and clears a previously selected file', async () => {
    await tab('file');
    await choose([new File([extension('previous904')], 'previous904.js')]);
    await choose([new File(['not javascript'], 'bad.txt')]);
    assert.match(alertText(), /只能读取/);
    assert.equal($('textarea'), null);
    assert.equal($('button[type=submit]').disabled, true);
    await drop([new File(['a'], 'a.js'), new File(['b'], 'b.js')]);
    assert.match(alertText(), /一次只能/);
    assert.equal(state.calls.length, 0);
});

test('keeps pasted source after load errors and allows correcting and retrying', async () => {
    await tab('source');
    for (const [bad, expected] of [
        ['const = ;', /Unexpected token/],
        ['throw new Error("extension boom");', /extension boom/],
        ['1 + 1;', /registered no extensions/]
    ]) {
        await setValue('textarea', bad);
        await submit();
        assert.match(alertText(), /扩展安装失败/);
        assert.match(alertText(), expected);
        assert.equal($('textarea').value, bad);
        assert.equal(callbacks.closed, 0);
    }
    const source = extension('paste904');
    await setValue('textarea', source);
    assert.equal(alertText(), '');
    await tab('url');
    await tab('source');
    assert.equal($('textarea').value, source);
    await submit();
    assert.equal(alertText(), '');
    assert.equal(callbacks.closed, 1);
    assert.equal(vm.extensionManager.isExtensionLoaded('paste904'), true);
});

test('installs from the active tab and preserves URL and extension ID installation', async () => {
    await setValue('input[type=text]', '  https://example.com/extension.js  ');
    await tab('source');
    await setValue('textarea', extension('unused904'));
    await tab('url');
    await submit();
    assert.deepEqual(state.calls, ['https://example.com/extension.js']);
    assert.equal(callbacks.closed, 1);
    assert.equal(vm.extensionManager.isExtensionLoaded('unused904'), false);

    await act(async () => reactRoot.render(null));
    await act(async () => {
        reactRoot.render(React.createElement(app.Dialog, {
            entry,
            onClose: () => { callbacks.closed++; },
            onStart: () => {},
            onFinished: () => { callbacks.finished++; },
            onLateError: message => callbacks.lateErrors.push(message)
        }));
    });
    await setValue('input[type=text]', ' someExtension ');
    await submit();
    assert.equal(state.calls.at(-1), 'someExtension');
    await waitFor(() => callbacks.closed === 2);
    assert.equal(callbacks.closed, 2);
});

test('reports a loader that resolves without registering the extension', async () => {
    state.fallbackMissing = true;
    await setValue('input[type=text]', 'https://example.com/missing.js');
    await submit();
    assert.match(alertText(), /加载失败/);
    assert.equal(callbacks.closed, 0);

    const source = extension('silent904');
    const url = app.encodeExtensionSource(source);
    // Simulate a loader for this check to simulate a silent VM failure.
    const manager = vm.extensionManager;
    const load = manager.loadExtensionURL;
    manager.loadExtensionURL = async () => {};
    try {
        await assert.rejects(app.install(entry, url), /加载失败/);
    } finally {
        manager.loadExtensionURL = load;
    }
});

test('prevents duplicate submissions and reports errors after the dialog is closed', async () => {
    let reject;
    state.pending = new Promise((_, r) => { reject = r; });
    await setValue('input[type=text]', 'https://example.com/slow.js');
    await act(async () => {
        $('form').dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
        $('form').dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    });
    assert.equal(state.calls.length, 1);
    assert.equal($('button[type=submit]').disabled, true);
    await act(async () => $('.extlib-prompt-cancel').click());
    await act(async () => reactRoot.render(null));
    await act(async () => {
        reject(new Error('network failure'));
        await new Promise(resolve => setTimeout(resolve, 10));
    });
    assert.equal(callbacks.lateErrors.length, 1);
    assert.match(callbacks.lateErrors[0], /network failure/);
    assert.equal(callbacks.finished, 1);
});

test('every new dialog message has an English translation', () => {
    const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en.json'), 'utf8'));
    for (const name of ['CustomExtensionDialog.tsx', 'localExtensionSource.ts']) {
        const source = fs.readFileSync(path.join(root, 'src/extensions', name), 'utf8');
        for (const match of source.matchAll(/\b(?:t|tm)\('([^']+)'/g)) {
            assert.ok(en[match[1]], 'missing English translation: ' + match[1]);
        }
    }
});
