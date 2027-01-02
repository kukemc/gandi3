// GANDI-918: edit costume text from the properties panel or with one Text tool click.
// Run: node --test packages/editor/__tests__/paintTextEdit.mjs
import assert from 'node:assert/strict';
import test, {after, afterEach} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const dom = new JSDOM('<!doctype html><div id="root"></div>', {url: 'http://localhost', pretendToBeVisual: true});
const w = dom.window;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLTextAreaElement', 'Element', 'Node',
    'MutationObserver', 'getComputedStyle', 'localStorage', 'sessionStorage', 'CustomEvent', 'Event',
    'requestAnimationFrame', 'cancelAnimationFrame']) {
    Object.defineProperty(globalThis, key, {value: typeof w[key] === 'function' && /getComputedStyle|AnimationFrame/.test(key)
        ? w[key].bind(w) : w[key], configurable: true, writable: true});
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
document.elementFromPoint = () => document.getElementById('canvas');
document.elementsFromPoint = () => [document.getElementById('canvas')];
Object.defineProperty(document, 'fonts', {value: new w.EventTarget(), configurable: true});
w.HTMLCanvasElement.prototype.getContext = () => null;
w.matchMedia = globalThis.matchMedia = () => ({matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}});
globalThis.ResizeObserver = w.ResizeObserver = class {observe() {} unobserve() {} disconnect() {}};

const result = await build({
    stdin: {
        contents: [
            "export {useEditor, setPaintLocks} from './src/paint2/ui/useEditor.ts';",
            "export {default as Inspector} from './src/paint2/ui/Inspector.tsx';",
            "export {default as TextEditor} from './src/paint2/ui/TextEditor.tsx';",
            "export * as docs from './src/paint2/model/doc.ts';",
            "export {translation} from './src/paint2/model/geom.ts';",
                        "export {applyMessages} from './src/i18n/core.ts';"
        ].join('\n'),
        resolveDir: root, loader: 'ts'
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
    alias: {'@': path.join(root, 'src')},
    plugins: [{
        name: 'vite-assets',
        setup(b) {
            b.onResolve({filter: /\?(url|raw|worker|worker\?url|inline)$/}, args => ({path: args.path, namespace: 'vite-asset'}));
            b.onLoad({filter: /.*/, namespace: 'vite-asset'}, args => ({contents: 'export default ' + JSON.stringify(args.path), loader: 'js'}));
        }
    }],
    define: {'import.meta.env': '{}'},
    loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl'}
});
const english = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en.json'), 'utf8'));
const viteMeta = {
    env: {},
    glob(pattern) {
        return pattern === './locales/*.json' ? { './locales/en.json': async () => ({default: english}) } : {};
    }
};
const bundle = result.outputFiles[0].text.split(String.fromCharCode(10)).map(line => {
    const marker = line.indexOf('.glob(');
    if (marker < 0) return line;
    // Supply the Vite-only glob function while retaining the rest of each module.
    const before = line.slice(0, marker);
    const at = before.lastIndexOf('import_meta');
    if (at < 0) return line;
    return line.slice(0, at) + 'viteMeta' + line.slice(marker);
}).join(String.fromCharCode(10));
const mod = {exports: {}};
new Function('require', 'module', 'exports', 'viteMeta', bundle)(require, mod, mod.exports, viteMeta);
const api = mod.exports;
const React = require('react');
const {createRoot} = require('react-dom/client');
const h = React.createElement;
const act = React.act;

let editor;
let mounted;
let clock = 1000;

const textNode = (id, text, x = 100, y = 100, extra = {}) => ({
    id, kind: 'text', text, transform: api.translation(x, y), font: 'Noto Sans', size: 32,
    fills: [api.docs.solid('#000000')], strokes: [], ...extra
});

const run = async fn => { await act(async () => { await fn(); }); };
const frame = () => run(() => new Promise(resolve => w.requestAnimationFrame(() => resolve())));

async function mount(children) {
    const initial = {...api.docs.emptyDoc(), children: children ?? [
        textNode('a', 'Hello'),
        textNode('b', 'Second', 100, 250)
    ]};
    function App() {
        editor = api.useEditor(initial);
        return h('div', {className: 've p2'},
            h('div', {className: 'p2-canvas', id: 'canvas'}, h(api.TextEditor, {editor})),
            h(api.Inspector, {editor, onArray() {}, onRecolour() {}}));
    }
    mounted = createRoot(document.getElementById('root'));
    await run(() => mounted.render(h(App)));
}

afterEach(async () => {
    if (mounted) {
        const current = mounted;
        mounted = null;
        await run(() => current.unmount());
    }
    api.setPaintLocks([]);
    api.applyMessages('zh-cn', {});
});
after(() => dom.window.close());

const node = id => api.docs.findNode(editor.doc, id);
const panel = () => document.querySelector('.ve-text-content');
const inline = () => document.querySelector('.p2-text-input');
const select = ids => run(() => editor.setSelection(ids));

async function pointer(kind, x, y, extra = {}) {
    const canvas = document.getElementById('canvas');
    clock += 10;
    await run(() => {
        const handler = {down: editor.onPointerDown, move: editor.onPointerMove, up: editor.onPointerUp}[kind];
        handler({
            button: 0, clientX: x, clientY: y, screenX: x, screenY: y, pointerId: 1, pointerType: 'mouse',
            timeStamp: clock, currentTarget: canvas, target: canvas, nativeEvent: {},
            preventDefault() {}, stopPropagation() {}, ...extra
        });
    });
}

async function click(x, y, quick = false) {
    if (!quick) clock += 1000;
    await run(() => document.getElementById('canvas').dispatchEvent(new w.Event('pointerdown', {bubbles: true})));
    await pointer('down', x, y);
    await pointer('up', x, y);
}

async function type(el, value) {
    await run(() => {
        if (document.activeElement !== el) el.focus();
        Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, value);
        el.dispatchEvent(new w.Event('input', {bubbles: true}));
    });
}

const blur = el => run(() => el.blur());
const key = (el, keyName, extra = {}) => {
    const event = new w.KeyboardEvent('keydown', {key: keyName, bubbles: true, cancelable: true, ...extra});
    return run(() => el.dispatchEvent(event)).then(() => event);
};

test('properties panel edits a single selected text live and records one undo step on blur', async () => {
    await mount();
    assert.equal(panel(), null);
    await click(120, 115);
    assert.deepEqual(editor.selection, ['a']);
    assert.equal(editor.editing, null);
    assert.equal(panel().value, 'Hello');
    assert.equal(document.querySelector('label[for="' + panel().id + '"] span').textContent, '文本内容');

    await type(panel(), 'H');
    await type(panel(), 'New\nlines');
    await frame();
    assert.equal(node('a').text, 'New\nlines');
    assert.equal(inline().value, 'New\nlines');
    assert.equal(document.activeElement, panel(), 'panel keeps focus while editing');
    assert.equal(editor.historyDepth(), 0);

    await blur(panel());
    assert.equal(editor.editing, null);
    assert.equal(editor.historyDepth(), 1);

    await run(() => editor.undo());
    assert.equal(node('a').text, 'Hello');
    assert.equal(panel().value, 'Hello');
    await run(() => editor.redo());
    assert.equal(node('a').text, 'New\nlines');
    assert.equal(panel().value, 'New\nlines');

    await select(['b']);
    assert.equal(panel().value, 'Second');
    await select(['a', 'b']);
    assert.equal(panel(), null);
});

test('focusing the panel without changing text preserves redo history', async () => {
    await mount();
    await select(['a']);
    await type(panel(), 'Changed');
    await blur(panel());
    await run(() => editor.undo());
    assert.equal(editor.canRedo, true);
    await run(() => panel().focus());
    await blur(panel());
    assert.equal(editor.historyDepth(), 0);
    assert.equal(editor.canRedo, true);
    assert.equal(node('a').text, 'Hello');
});

test('IME composition does not commit until the panel loses focus', async () => {
    await mount();
    await select(['a']);
    const el = panel();
    await run(() => el.focus());
    await run(() => el.dispatchEvent(new w.CompositionEvent('compositionstart', {bubbles: true})));
    await type(el, 'Hello ni');
    await key(el, 'Enter', {isComposing: true, keyCode: 229});
    await key(el, 'Escape', {isComposing: true, keyCode: 229});
    await key(el, 'Enter', {ctrlKey: true, isComposing: true});
    assert.equal(document.activeElement, el);
    assert.equal(editor.historyDepth(), 0);

    await run(() => {
        Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, 'Hello 你');
        el.dispatchEvent(new w.CompositionEvent('compositionend', {bubbles: true, data: '你'}));
    });
    assert.equal(node('a').text, 'Hello 你');
    assert.equal(editor.historyDepth(), 0);

    const enter = await key(el, 'Enter');
    assert.equal(enter.defaultPrevented, false, 'Enter inserts a new line');
    assert.equal(document.activeElement, el);
    await key(el, 'Enter', {ctrlKey: true});
    assert.equal(editor.editing, null);
    assert.equal(editor.historyDepth(), 1);
    await run(() => editor.undo());
    assert.equal(node('a').text, 'Hello');
});

test('clearing text removes it only on commit and can be undone', async () => {
    const group = {...api.docs.groupNode([textNode('a', 'Nested', 0, 0)]), id: 'g', transform: api.translation(100, 100)};
    await mount([group]);
    await select(['a']);
    await type(panel(), '');
    assert.ok(node('a'));
    assert.equal(editor.historyDepth(), 0);
    await type(panel(), '   ');
    await blur(panel());
    assert.equal(node('a'), null);
    assert.equal(editor.historyDepth(), 1);
    assert.equal(panel(), null);
    await run(() => editor.undo());
    assert.equal(node('a').text, 'Nested');
    assert.equal(node('g').children[0].id, 'a');
});

test('Text tool single click edits existing text and creates text only on empty space', async () => {
    await mount();
    await run(() => editor.setTool('text'));
    await click(120, 115);
    await frame();
    assert.equal(editor.doc.children.length, 2);
    assert.equal(editor.editing, 'a');
    assert.deepEqual(editor.selection, ['a']);
    assert.equal(document.activeElement, inline());
    assert.equal(editor.historyDepth(), 0);

    await type(inline(), 'Inline');
    assert.equal(panel().value, 'Inline');
    await type(panel(), 'Inline and panel');
    await blur(panel());
    assert.equal(editor.historyDepth(), 1);
    assert.equal(node('a').text, 'Inline and panel');
    await run(() => editor.undo());
    assert.equal(node('a').text, 'Hello');

    await run(() => editor.setTool('text'));
    await click(500, 500);
    const created = editor.editing;
    assert.ok(created && created !== 'a' && created !== 'b');
    assert.equal(editor.doc.children.length, 3);
    assert.equal(node(created).text, '');
    await type(panel(), 'Created in panel');
    await blur(panel());
    assert.equal(node(created).text, 'Created in panel');

    await run(() => editor.setTool('text'));
    await click(700, 700);
    assert.equal(editor.doc.children.length, 4);
    await run(() => panel().focus());
    assert.ok(editor.editing, 'empty new text survives focusing the properties panel');
    await click(900, 900);
    assert.equal(editor.doc.children.filter(n => n.kind === 'text' && n.text === '').length, 0);
});

test('Select tool still drags text and enters editing on double click', async () => {
    await mount();
    await click(120, 115);
    assert.equal(editor.editing, null);
    clock += 1000;
    await pointer('down', 120, 115);
    await pointer('move', 180, 155, {altKey: false});
    await pointer('up', 180, 155);
    assert.equal(editor.editing, null);
    assert.ok(node('a').transform.e > 100);
    assert.equal(node('a').text, 'Hello');
    assert.equal(editor.historyDepth(), 1);
    await run(() => editor.undo());

    await click(120, 115);
    await click(120, 115, true);
    assert.equal(editor.editing, 'a');
});

test('panel commits when clicking back on the canvas', async () => {
    await mount();
    await select(['a']);
    await type(panel(), 'Updated');
    const el = panel();
    await run(() => editor.setTool('text'));
    await run(() => document.getElementById('canvas').dispatchEvent(new w.Event('pointerdown', {bubbles: true})));
    await pointer('down', 120, 115);
    await blur(el);
    await pointer('up', 120, 115);
    assert.equal(node('a').text, 'Updated');
    assert.equal(editor.historyDepth(), 1);
    assert.equal(editor.editing, 'a', 'the late panel blur must not end the new canvas edit');
    await type(inline(), 'Again');
    await run(() => editor.endEditing());
    assert.equal(editor.historyDepth(), 2);
});

test('Text tool respects locks, hidden text and grouped text', async () => {
    const group = {...api.docs.groupNode([textNode('nested', 'Nested', 0, 0)]), id: 'g', transform: api.translation(100, 400)};
    await mount([
        textNode('locked', 'Locked', 100, 100, {locked: true}),
        textNode('hidden', 'Hidden', 100, 250, {hidden: true}),
        group,
        textNode('other', 'Other', 900, 100)
    ]);

    for (const [x, y] of [[120, 115], [120, 265]]) {
        await run(() => editor.endEditing());
        await run(() => editor.setTool('text'));
        await click(x, y);
        assert.ok(editor.editing);
        assert.ok(!['locked', 'hidden'].includes(editor.editing));
        assert.equal(node(editor.editing).text, '');
    }
    await run(() => editor.endEditing());
    await run(() => editor.setTool('text'));
    await click(120, 415);
    assert.equal(editor.editing, 'nested');
    await run(() => editor.endEditing());

    await select(['other']);
    await run(() => api.setPaintLocks(['other']));
    assert.equal(panel().disabled, true);
    await run(() => editor.setPanelText('other', 'No'));
    assert.equal(node('other').text, 'Other');
    const count = editor.doc.children.length;
    await run(() => editor.setTool('text'));
    await click(920, 115);
    assert.equal(editor.editing, null);
    assert.equal(editor.doc.children.length, count);
});

test('text content label is translated into English', async () => {
    const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en.json'), 'utf8'));
    api.applyMessages('en', en);
    await mount();
    await select(['a']);
    assert.equal(document.querySelector('.ve-text-content-field span').textContent, 'Text content');
});
