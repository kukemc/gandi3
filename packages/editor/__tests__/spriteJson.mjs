// GANDI-922: expandable and formatted JSON in the data panel's sprite details.
// Run: node --test packages/editor/__tests__/spriteJson.mjs
import assert from 'node:assert/strict';
import test, {after} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const dom = new JSDOM('<!doctype html><div id="root" class="gdp2"></div>', {url: 'http://localhost'});
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle']) {
    Object.defineProperty(globalThis, key, {value: dom.window[key], configurable: true, writable: true});
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = globalThis.__spriteJson = {writes: [], runtime: {targets: []}};
const stubs = {
    '@/i18n': 'export const t=(s,p={})=>s.replace(/\\{(\\w+)\\}/g,(_,k)=>p[k]??("{"+k+"}"));export const tm=s=>s;export const te=t;',
    '@/ui/useVirtualRows': 'export const useVirtualRows=()=>({});',
    '@/ui/AnchorPop': 'export const AnchorPop=()=>null;export const popRect=()=>null;',
    '@/ui/toast': 'export const toast={success(){},error(){}};',
    '@/vm/engine': 'export const engine={vm:{runtime:globalThis.__spriteJson.runtime}};',
    '@/vm/displayName': 'export const displayName=s=>s;',
    '@/vm/assetThumbs': 'export const AssetThumb=()=>null;',
    '@/stage/stageOverlays': 'export const addOverlay=()=>{};export const removeOverlay=()=>{};',
    '../model': 'export const editingStage=()=>null;export const editingTargets=()=>[];',
    '../source': [
        'export const isNumeric=v=>typeof v==="number";',
        'export const parseInput=s=>s;',
        'export const previewText=v=>{const s=typeof v==="string"?v:String(v??"");return s.length>200?s.slice(0,200)+"…":s;};',
        'export const toNumber=Number;',
        'export const writeValue=(e,v,target)=>globalThis.__spriteJson.writes.push([e.varId,v,target]);'
    ].join('\n'),
    '../summary': 'export const fmtCount=n=>String(n);',
    '../tick': 'export const onTick=()=>()=>{};export const runSliced=()=>{};export const useTicked=f=>f();',
    './icons': 'export const Icon=()=>null;',
    './ui': 'export const setLayout=()=>{};export const setUi=()=>{};export const useUi=()=>({layout:{highlight:false}});'
};

const result = await build({
    stdin: {
        contents: [
            "export * from './src/datapanel/spriteJson.ts';",
            "export {InstanceDetail} from './src/datapanel/v2/TargetsView.tsx';",
            "export {registerProvider} from './src/datapanel/providers.ts';"
        ].join('\n'),
        resolveDir: root, loader: 'ts'
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
    plugins: [{
        name: 'editor-boundaries',
        setup(b) {
            b.onResolve({filter: /\.css$/}, a => ({path: a.path, namespace: 'css'}));
            b.onLoad({filter: /.*/, namespace: 'css'}, () => ({contents: '', loader: 'js'}));
            b.onResolve({filter: /.*/}, a => {
                if (a.path === '@/i18n' || (a.importer === path.join(root, 'src/datapanel/v2/TargetsView.tsx') && a.path in stubs)) {
                    return {path: a.path, namespace: 'stub'};
                }
                return undefined;
            });
            b.onLoad({filter: /.*/, namespace: 'stub'}, a => ({contents: stubs[a.path], loader: 'js'}));
            b.onLoad({filter: /datapanel[\\/]v2[\\/]TargetsView\.tsx$/}, a => ({
                contents: fs.readFileSync(a.path, 'utf8') + '\nexport {InstanceDetail};\n',
                loader: 'tsx'
            }));
        }
    }]
});
const mod = {exports: {}};
new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, mod, mod.exports);
const api = mod.exports;
const React = require('react');
const {createRoot} = require('react-dom/client');

after(() => dom.window.close());

test('detects only valid JSON objects and arrays', () => {
    for (const text of ['{}', '[]', '[1,2]', '  {"a":{"b":[null,true]}}\n']) {
        assert.deepEqual(api.parseSpriteJson(text), JSON.parse(text));
        assert.equal(api.canExpandSpriteValue(text), Object.keys(JSON.parse(text)).length > 0);
    }
    for (const value of ['hello', '', '[', '{bad}', '[1,2,]', '{a:1}', '123', 'true', 'false', 'null', '"text"', 0, 12, true, false, null, undefined]) {
        assert.equal(api.parseSpriteJson(value), null, String(value));
        assert.equal(api.canExpandSpriteValue(value), false, String(value));
    }
    assert.equal(api.parseSpriteJson('[' + ' '.repeat(api.SPRITE_JSON_MAX_CHARS) + ']'), null);
});

test('formats JSON and expands nested objects and arrays on demand', () => {
    const value = JSON.parse('{"items":[{"name":"arrow","deep":{"leaf":1}}],"empty":[],"nil":null}');
    const closed = api.spriteJsonRows({value}, {toggles: new Map([['$' + JSON.stringify(['k', 'items']), false]])});
    assert.deepEqual(closed.rows.map(r => r.label), ['items', 'empty', 'nil']);
    assert.equal(closed.rows[1].text, '[]');
    assert.equal(closed.rows[2].text, 'null');

    const initial = api.spriteJsonRows({value});
    assert.equal(initial.rows.find(r => r.label === 'items').open, true);
    const item = initial.rows.find(r => r.label === '0');
    assert.equal(item.open, false);
    const toggles = new Map([[item.id, true]]);
    const nested = api.spriteJsonRows({value}, {toggles});
    assert.equal(nested.rows.find(r => r.label === 'name').text, '"arrow"');
    const deep = nested.rows.find(r => r.label === 'deep');
    toggles.set(deep.id, true);
    assert.equal(api.spriteJsonRows({value}, {toggles}).rows.find(r => r.label === 'leaf').text, '1');

    assert.deepEqual(api.formatSpriteJson({value}), {text: JSON.stringify(value, null, 2), truncated: false});
});

test('limits wide, deep, and long JSON without reading collapsed branches', () => {
    const wide = Array.from({length: 100000}, (_, i) => i);
    const first = api.spriteJsonRows({value: wide});
    assert.equal(first.rows.length, api.SPRITE_JSON_PAGE + 1);
    assert.equal(first.rows.at(-1).kind, 'more');
    const next = api.spriteJsonRows({value: wide}, {pages: new Map([['$', 100]])});
    assert.equal(next.rows.length, 101);

    const broad = Array.from({length: 50}, () => Array.from({length: 50}, (_, i) => [i]));
    const toggles = new Map(broad.map((_, i) => ['$' + JSON.stringify(['i', String(i)]), true]));
    const limited = api.spriteJsonRows({value: broad}, {toggles});
    assert.equal(limited.truncated, true);
    assert.ok(limited.rows.length <= api.SPRITE_JSON_ROWS);

    let deep = {leaf: 1};
    for (let i = 0; i < 100; i++) deep = {child: deep};
    const deepToggles = new Map();
    let id = '$';
    for (let i = 0; i < 100; i++) {
        id += JSON.stringify(['k', 'child']);
        deepToggles.set(id, true);
    }
    const deepRows = api.spriteJsonRows({value: deep}, {toggles: deepToggles});
    assert.ok(deepRows.rows.length <= api.SPRITE_JSON_MAX_DEPTH);
    assert.equal(deepRows.rows.at(-1).limited, true);
    const formattedDeep = api.formatSpriteJson({value: deep});
    assert.equal(formattedDeep.truncated, true);

    const formatted = api.formatSpriteJson({value: wide});
    assert.equal(formatted.truncated, true);
    assert.ok(formatted.text.length <= 20000);
    const long = api.spriteJsonRows({value: {text: 'x'.repeat(100000)}});
    assert.ok(long.rows[0].text.length < 510);

    let reads = 0;
    const hidden = {};
    Object.defineProperty(hidden, 'secret', {enumerable: true, get() { reads++; return 1; }});
    const parent = {hidden};
    const hiddenId = '$' + JSON.stringify(['k', 'hidden']);
    api.spriteJsonRows({value: parent}, {toggles: new Map([[hiddenId, false]])});
    assert.equal(reads, 0);
});

test('handles cycles, shared references, special keys, and Scratch lists', () => {
    const shared = {x: 1};
    const obj = JSON.parse('{"__proto__":{"polluted":true}}');
    obj.a = shared;
    obj.b = shared;
    obj.self = obj;
    const tree = api.spriteJsonRows({value: obj});
    assert.equal(tree.rows.find(r => r.label === 'self').type, 'cycle');
    assert.equal(tree.rows.filter(r => r.type === 'cycle').length, 1);
    assert.ok(tree.rows.some(r => r.label === '__proto__'));
    assert.equal({}.polluted, undefined);
    assert.equal(api.formatSpriteJson({value: obj}).truncated, true);

    const list = api.spriteJsonRows({value: ['{"id":"arrow"}', 3, '[invalid'], list: true});
    assert.deepEqual(list.rows.map(r => [r.label, r.type]), [
        ['1', 'object'], ['id', 'string'], ['2', 'number'], ['3', 'string']
    ]);
    assert.deepEqual(api.spriteJsonRows({value: new Map([['k', 2]])}).rows.map(r => [r.label, r.text]), [['k', '2']]);

    class Point { constructor() { this.x = 4; } }
    const registration = api.registerProvider({
        id: 'test.point', name: 'Point',
        describeValue: v => v instanceof Point ? {type: 'Point', children: [['横坐标', v.x]]} : null
    });
    try {
        assert.equal(api.canExpandSpriteValue(new Point()), true);
        assert.equal(api.spriteJsonRows({value: new Point()}).rows[0].label, '横坐标');
    } finally {
        registration.dispose();
    }
});

test('sprite details expand JSON while preserving plain values and inline editing', async () => {
    const content = JSON.stringify([{id: 'arrow', name: '箭', nested: {deep: [1, 2]}}]);
    const makeTarget = () => ({
        id: String(Math.random()), isStage: false, isOriginal: true,
        sprite: {name: 'Sprite', clones: []}, effects: {}, x: 0, y: 0, direction: 90,
        volume: 100, size: 100, visible: true,
        getCostumes: () => [], getBounds: () => null,
        requestTargetsUpdate() {},
        variables: {
            json: {value: '{"score":5,"flags":[true,false]}'},
            plain: {value: '普通文本'},
            invalid: {value: '{不是 JSON}'},
            number: {value: 0},
            bool: {value: false},
            empty: {value: ''},
            list: {value: ['{"item":"first"}', 'second']}
        },
        DollyPro: {ID: 'sell_table', isInGroup: {}, extraData: {content, visible: 'true'}}
    });
    const target = makeTarget();
    const other = makeTarget();
    state.runtime.targets = [target, other];
    state.writes.length = 0;
    const entries = Object.keys(target.variables).map(id => ({
        key: id, varId: id, name: id, kind: id === 'list' ? 'list' : 'var'
    }));
    const container = document.getElementById('root');
    const view = createRoot(container);
    const act = React.act;
    const render = (tg = target) => act(async () => {
        view.render(React.createElement(api.InstanceDetail, {target: tg, entries, index: 0}));
    });
    const field = label => [...container.querySelectorAll('.gdp2-field')].find(el => el.querySelector('.gdp2-flabel')?.textContent === label);
    const click = el => act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', {bubbles: true})); });
    const button = (scope, text) => [...scope.querySelectorAll('button')].find(el => el.textContent === text);

    try {
        await render();
        for (const label of ['plain', 'invalid', 'number', 'bool', 'empty']) {
            assert.equal(field(label).querySelector('.gdp2-sjson-toggle'), null, label);
        }
        assert.equal(field('plain').querySelector('.gdp2-fval').textContent, '普通文本');
        assert.equal(field('number').querySelector('.gdp2-fval').textContent, '0');
        assert.equal(field('bool').querySelector('.gdp2-fval').textContent, '—');
        assert.equal(field('empty').querySelector('.gdp2-fval').textContent, '（空）');
        assert.equal(container.querySelector('.gdp2-sjson'), null);

        await click(field('content').querySelector('.gdp2-sjson-toggle'));
        assert.equal(field('content').querySelector('.gdp2-sjson-toggle').getAttribute('aria-expanded'), 'true');
        assert.match(field('content').querySelector('.gdp2-sjson').textContent, /箭/);
        const nested = [...field('content').querySelectorAll('.gdp2-sjson-row.is-branch')]
            .find(el => el.querySelector('.gdp2-sjson-key').textContent === 'nested');
        await click(nested);
        assert.equal(field('content').querySelector('.gdp2-sjson').textContent.includes('deep'), true);
        await click(nested);
        assert.equal(field('content').querySelector('.gdp2-sjson').textContent.includes('deep'), false);

        await click(button(field('content'), '格式化 JSON'));
        assert.equal(field('content').querySelector('pre').textContent, JSON.stringify(JSON.parse(content), null, 2));

        await click(field('content').querySelector('.gdp2-fval'));
        let input = field('content').querySelector('input');
        assert.equal(input.value, content);
        // 运行中的值变成普通文本时，正在输入的草稿仍保留。
        target.DollyPro.extraData.content = 'changed remotely';
        await render();
        input = field('content').querySelector('input');
        assert.equal(input.value, content);
        await act(async () => { input.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); });
        assert.equal(field('content').querySelector('.gdp2-sjson-toggle'), null);

        await click(field('json').querySelector('.gdp2-sjson-toggle'));
        target.variables.json.value = '{"score":6}';
        await render();
        assert.equal(field('json').querySelector('.gdp2-sjson-val').textContent, '6');
        await click(field('json').querySelector('.gdp2-fval'));
        input = field('json').querySelector('input');
        const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
        await act(async () => {
            setValue.call(input, '{"score":7}');
            input.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
        });
        await act(async () => { input.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); });
        assert.deepEqual(state.writes, [['json', '{"score":7}', target]]);

        await click(field('plain').querySelector('.gdp2-fval'));
        assert.equal(field('plain').querySelector('input').value, '普通文本');
        await act(async () => {
            field('plain').querySelector('input').dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
        });

        assert.equal(field('list').querySelector('.gdp2-fval').textContent, '2 项');
        await click(field('list').querySelector('.gdp2-sjson-toggle'));
        assert.match(field('list').querySelector('.gdp2-sjson').textContent, /first/);

        await render(other);
        assert.equal(container.querySelector('.gdp2-sjson'), null);
    } finally {
        await act(async () => view.unmount());
    }
});
