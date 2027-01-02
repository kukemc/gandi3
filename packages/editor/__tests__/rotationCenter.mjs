// GANDI-939: numeric and batch rotation centers for vector and bitmap costumes.
// Run: node --test packages/editor/__tests__/rotationCenter.mjs
import assert from 'node:assert/strict';
import test, {beforeEach, after} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {encodeDrawing} from '../../cli/lib/pixel-file.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const dom = new JSDOM('<!doctype html><div id="root"></div>', {url: 'http://localhost', pretendToBeVisual: true});
const w = dom.window;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node',
    'MutationObserver', 'getComputedStyle', 'localStorage', 'sessionStorage', 'CustomEvent', 'Event']) {
    Object.defineProperty(globalThis, key, {
        value: key === 'getComputedStyle' ? w[key].bind(w) : w[key], configurable: true, writable: true
    });
}
globalThis.DOMParser = w.DOMParser;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = {targets: {}, events: [], skins: {}, permission: true, flushes: 0, pending: false};
globalThis.__rotationTest = state;

const vmSource = fs.readFileSync(path.join(root, '../vm/src/virtual-machine.js'), 'utf8');
const start = vmSource.indexOf('    updateCostumeRotationCenterById (');
const nextMethod = vmSource.indexOf(String.fromCharCode(10) + '    /**', start);
assert.ok(nextMethod > start);
const VmMethod = new Function('reloadCostumeSkin', 'return class {' + vmSource.slice(start, nextMethod) + '}')(
    async () => { throw new Error('unexpected full skin reload'); }
);

let counter = 0;
const assetOf = (data, format) => {
    const bytes = typeof data === 'string' ? new Uint8Array(Buffer.from(data)) : new Uint8Array(data);
    const id = createHash('md5').update(bytes).digest('hex');
    return {
        assetId: id, data: bytes,
        decodeText: () => Buffer.from(bytes).toString('utf8'),
        encodeDataURI: () => 'data:' + (format === 'svg' ? 'image/svg+xml' : 'image/png') + ';base64,' + Buffer.from(bytes).toString('base64')
    };
};

const vm = new VmMethod();
vm._targetForAssetEdit = id => state.targets[id] ?? null;
vm.emitTargetsUpdate = () => {};
vm.runtime = {
    storage: {
        AssetType: {ImageBitmap: 'bitmap'},
        createAsset: (_type, format, bytes) => assetOf(bytes, format)
    },
    renderer: {
        updateSkinRotationCenter: (id, x, y) => { state.skins[id] = [x, y]; return true; },
        getSkinSize: () => [0, 0]
    },
    library: {onContentChanged: (_target, costume, _kind, options) => {
        state.library.push({id: costume.id, propagate: options.propagate});
    }},
    emitTargetCostumeChanged: (target, change) => state.events.push({target, change}),
    requestRedraw() {},
    emitProjectChanged() {},
    getTargetById: id => state.targets[id] ?? null
};
state.engine = {vm};

const mocks = {
    'vm/engine': 'export const engine = globalThis.__rotationTest.engine; export const targetById = id => globalThis.__rotationTest.targets[id] ?? null; export const useStageSize = () => ({width:480,height:360});',
    'collab/session': 'export const canEdit = () => globalThis.__rotationTest.permission; export const inCollab = () => false;',
    'ui/toast': 'export const toast = {success(){}, info(){}, warn(){}, error(){}, loading(){return 0;}};',
    'i18n': 'export const t = key => key; export const tm = key => key;',
    'i18n/core': 'export const t = key => key; export const tm = key => key;',
    'dock/tearOffBridge': 'export const getActivePortalDocument = () => document;',
    'paint2/io/svgIn': 'export const readSVG = async () => { throw new Error("unexpected SVG conversion"); };',
    'paint2/io/svgOut': 'export const writeSVG = () => { throw new Error("unexpected SVG conversion"); };',
    'paint2/io/bitmapOut': 'export const imageDataOf = () => null; export const plainBitmap = () => null;',
    'bitmap/io/batch': 'export const editBitmapCostume = async () => { throw new Error("unexpected bitmap conversion"); };',
    'paint2/model/replaceColour': 'export const docPalette=()=>[]; export const normalised=x=>x; export const pixelPalette=()=>[]; export const swapCanvas=()=>null; export const swapDoc=x=>x;'
};

const result = await build({
    stdin: {
        contents: [
            "export * from './src/paint/rotationCenter.ts';",
            "export * from './src/paint/setRotationCenter.ts';",
            "export {undoBatch, redoBatch, canUndoBatch} from './src/paint/batchCostumes.ts';",
            "export {onFlushRequest} from './src/paint2/ui/editorSync.ts';",
            "export {centreOfPng, readSource} from './src/bitmap/io/source.ts';",
            "export {default as RotationCenterDialog} from './src/paint/RotationCenterDialog.tsx';"
        ].join('\n'),
        resolveDir: root, loader: 'ts'
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
    alias: {'@': path.join(root, 'src')},
    define: {'import.meta.env': '{}'},
    loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl'},
    plugins: [{
        name: 'mock-editor-services',
        setup(b) {
            b.onResolve({filter: /.*/}, args => {
                let resolved = null;
                if (args.path.includes('?url') || args.path.includes('?raw')) return {path: args.path, namespace: 'asset'};
                if (args.path.startsWith('@/')) resolved = path.join(root, 'src', args.path.slice(2));
                else if (args.path.startsWith('.') && args.resolveDir) resolved = path.resolve(args.resolveDir, args.path);
                if (!resolved) return undefined;
                const rel = path.relative(path.join(root, 'src'), resolved).split(path.sep).join('/');
                if (Object.hasOwn(mocks, rel)) return {path: rel, namespace: 'mock'};
                if (/\?(url|raw|worker|inline)$/.test(args.path)) return {path: args.path, namespace: 'asset'};
                return undefined;
            });
            b.onLoad({filter: /.*/, namespace: 'mock'}, args => ({contents: mocks[args.path], loader: 'js'}));
            b.onLoad({filter: /.*/, namespace: 'asset'}, args => ({contents: 'export default ' + JSON.stringify(args.path), loader: 'js'}));
        }
    }]
});
const mod = {exports: {}};
new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, mod, mod.exports);
const api = mod.exports;

const makeTarget = (id, costumes) => {
    state.targets[id] = {
        id, originalTargetId: id, costumes,
        getCostumes() { return this.costumes; },
        getCostumeById(cid) { return this.costumes.find(c => c.id === cid) ?? null; }
    };
    return state.targets[id];
};
const costume = (id, format, data, extra = {}) => {
    const asset = assetOf(data, format);
    counter++;
    return {
        id, name: id, dataFormat: format, asset, assetId: asset.assetId, md5: asset.assetId + '.' + format,
        bitmapResolution: 1, rotationCenterX: 0, rotationCenterY: 0, skinId: counter, ...extra
    };
};
const png = (width, height, {layered = false} = {}) => {
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    const layers = [{name: 'base', pixels}];
    if (layered) layers.push({name: 'top', pixels: new Uint8ClampedArray(pixels)});
    return new Uint8Array(encodeDrawing({width, height, cell: 1, centre: [width / 2, height / 2], layers}));
};

let target;
let c;
beforeEach(() => {
    state.events = [];
    state.skins = {};
    state.library = [];
    state.permission = true;
    state.pending = false;
    state.flushes = 0;
    c = {
        vector: costume('vector', 'svg', '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="-20 30 100 80"><rect x="-20" y="30" width="100" height="80"/></svg>', {rotationCenterX: 30, rotationCenterY: 70}),
        bitmap: costume('bitmap', 'png', png(40, 60), {bitmapResolution: 2, rotationCenterX: 20, rotationCenterY: 30}),
        legacy: costume('legacy', 'png', png(30, 20), {bitmapResolution: 1, rotationCenterX: 15, rotationCenterY: 10}),
        layered: costume('layered', 'png', png(24, 32, {layered: true}), {bitmapResolution: 2, rotationCenterX: 12, rotationCenterY: 16}),
        untouched: costume('untouched', 'svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
        solid: costume('solid', 'png', png(8, 8), {solid: {parts: []}})
    };
    const id = 'target-' + (++counter);
    target = makeTarget(id, Object.values(c));
    makeTarget('other', [costume('other-vector', 'svg', c.vector.asset.decodeText())]);
});
after(() => dom.window.close());

test('numeric input accepts decimals and negative positions, rounds, and rejects invalid values', () => {
    assert.deepEqual(api.parseCenter(' 12.3456 ', '-4.5'), {x: 12.346, y: -4.5});
    assert.deepEqual(api.parseCenter('+.5', '-0'), {x: 0.5, y: 0});
    for (const value of ['', ' ', 'abc', 'NaN', 'Infinity', '1e3', '0x10', '12px', '--2', '100001', '-100001']) {
        assert.equal(api.parseCenterValue(value), null, value);
        assert.equal(api.parseCenter(value, '1'), null, value);
        assert.equal(api.parseCenter('1', value), null, value);
    }
});

test('coordinates account for SVG viewBox origins and bitmap resolutions', async () => {
    const vector = await api.costumeCenterFrame(c.vector);
    assert.deepEqual(vector, {x: -20, y: 30, width: 100, height: 80, resolution: 1});
    assert.deepEqual(api.displayedCenter(vector, 30, 70), {x: 50, y: 40});
    assert.deepEqual(api.storedCenter(vector, {kind: 'absolute', point: {x: 10, y: -5}}), {x: -10, y: 25});

    const bitmap = await api.costumeCenterFrame(c.bitmap);
    assert.deepEqual(bitmap, {x: 0, y: 0, width: 40, height: 60, resolution: 2});
    assert.deepEqual(api.displayedCenter(bitmap, 20, 30), {x: 10, y: 15});
    assert.deepEqual(api.storedCenter(bitmap, {kind: 'absolute', point: {x: 10, y: 15}}), {x: 20, y: 30});
    assert.deepEqual(api.anchorCenter(bitmap, 'top-left'), {x: 0, y: 0});
    assert.deepEqual(api.anchorCenter(bitmap, 'bottom'), {x: 10, y: 30});
    assert.deepEqual(api.anchorCenter(bitmap, 'bottom-right'), {x: 20, y: 30});
    assert.deepEqual(api.svgCenterFrame('<svg xmlns="http://www.w3.org/2000/svg" width="32px" height="18"><path d=""/></svg>'),
        {x: 0, y: 0, width: 32, height: 18, resolution: 1});
    assert.deepEqual(api.svgCenterFrame('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10-20 40 50"/>'),
        {x: -10, y: -20, width: 40, height: 50, resolution: 1});
});

test('batch numeric application updates only selected costumes and preserves their images', async () => {
    const before = new Map(Object.entries(c).map(([key, value]) => [key, {...value}]));
    const off = api.onFlushRequest(() => { state.flushes++; });
    try {
        const result = await api.setCostumeCenters(target.id, ['vector', 'bitmap', 'legacy', 'layered', 'solid', 'vector'], {
            kind: 'absolute', point: {x: 5, y: 7}
        });
        assert.deepEqual(result, {changed: 4, skipped: 1, failed: 0});
    } finally {
        off();
    }
    assert.equal(state.flushes, 1);
    const centers = x => [x.rotationCenterX, x.rotationCenterY];
    assert.deepEqual(centers(c.vector), [-15, 37]);
    assert.deepEqual(centers(c.bitmap), [10, 14]);
    assert.deepEqual(centers(c.legacy), [5, 7]);
    assert.deepEqual(centers(c.layered), [10, 14]);
    assert.equal(c.vector.asset, before.get('vector').asset);
    // PNG 的图像数据不变；只有图层源里记的旋转中心会变。
    const imageData = bytes => {
        const b = Buffer.from(bytes);
        const parts = [];
        for (let at = 8; at + 12 <= b.length;) {
            const length = b.readUInt32BE(at);
            const type = b.toString('ascii', at + 4, at + 8);
            if (type === 'IHDR' || type === 'IDAT') parts.push(b.subarray(at, at + 12 + length));
            at += 12 + length;
        }
        return Buffer.concat(parts);
    };
    for (const key of ['bitmap', 'legacy', 'layered']) {
        assert.deepEqual(imageData(c[key].asset.data), imageData(before.get(key).asset.data), key);
    }
    for (const key of Object.keys(c)) {
        assert.equal(c[key].dataFormat, before.get(key).dataFormat);
        assert.equal(c[key].bitmapResolution, before.get(key).bitmapResolution);
    }
    assert.deepEqual(centers(c.untouched), [0, 0]);
    assert.deepEqual(centers(c.solid), [0, 0]);
    assert.deepEqual(centers(state.targets.other.costumes[0]), [0, 0]);
    assert.deepEqual(await api.centreOfPng(c.layered.asset.data, 24, 32), [10, 14]);
    const source = await api.readSource(c.layered.asset.data);
    assert.equal(source.doc.layers.length, 2);
    assert.deepEqual(state.skins[c.vector.skinId], [5, 7]);
    assert.deepEqual(state.skins[c.bitmap.skinId], [5, 7]);
    assert.equal(state.events.length, 4);
    assert.ok(state.events.every(e => e.target === target.id && e.change[2].origin === 'batch' && e.change[2].rotationCenterOnly));
    assert.ok(state.library.every(e => e.propagate === false));

    await api.undoBatch(target.id);
    for (const key of Object.keys(c)) {
        assert.deepEqual(centers(c[key]), centers(before.get(key)), key);
        assert.equal(c[key].assetId, before.get(key).assetId, key);
    }
    assert.equal(api.canUndoBatch(target.id), false);
    await api.redoBatch(target.id);
    assert.deepEqual(centers(c.vector), [-15, 37]);
    assert.deepEqual(await api.centreOfPng(c.layered.asset.data, 24, 32), [10, 14]);
});

test('anchor presets use each costume size; undo preserves later edits', async () => {
    const all = target.costumes.map(x => x.id);
    const result = await api.setCostumeCenters(target.id, all, {kind: 'anchor', anchor: 'bottom'});
    assert.deepEqual(result, {changed: 5, skipped: 1, failed: 0});
    const centers = x => [x.rotationCenterX, x.rotationCenterY];
    assert.deepEqual(centers(c.vector), [30, 110]);
    assert.deepEqual(centers(c.bitmap), [20, 60]);
    assert.deepEqual(centers(c.legacy), [15, 20]);
    assert.deepEqual(centers(c.layered), [12, 32]);
    assert.deepEqual(centers(c.untouched), [5, 10]);
    assert.deepEqual(await api.centreOfPng(c.layered.asset.data, 24, 32), [12, 32]);

    const again = await api.setCostumeCenters(target.id, ['vector', 'bitmap'], {kind: 'anchor', anchor: 'bottom'});
    assert.deepEqual(again, {changed: 0, skipped: 2, failed: 0});

    c.bitmap.rotationCenterX = 3;
    await api.undoBatch(target.id);
    assert.deepEqual(centers(c.bitmap), [3, 60]);
    assert.deepEqual(centers(c.vector), [30, 70]);
    assert.deepEqual(await api.centreOfPng(c.layered.asset.data, 24, 32), [12, 16]);
});

test('invalid values and missing permissions do not change costumes', async () => {
    await assert.rejects(api.setCostumeCenters(target.id, ['vector'], {kind: 'absolute', point: {x: NaN, y: 2}}));
    state.permission = false;
    await assert.rejects(api.setCostumeCenters(target.id, ['vector'], {kind: 'absolute', point: {x: 1, y: 2}}));
    state.permission = true;
    assert.throws(() => vm.updateCostumeRotationCenterById(target.id, 'vector', Infinity, 0));
    assert.equal(state.events.length, 0);
    assert.equal(api.canUndoBatch(target.id), false);
});

test('dialog applies numeric values and batch presets', async () => {
    const React = require('react');
    const {createRoot} = require('react-dom/client');
    const act = React.act;
    const host = document.getElementById('root');
    let mounted = createRoot(host);
    let closed = 0;
    const mount = async request => {
        await act(async () => {
            mounted.render(React.createElement(api.RotationCenterDialog, {request, onClose() { closed++; }}));
        });
    };
    const setValue = async (el, value, event = 'input') => {
        await act(async () => {
            const proto = el.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
            el.dispatchEvent(new w.Event(event, {bubbles: true}));
        });
    };
    const submit = async () => {
        await act(async () => {
            const form = document.querySelector('.rotation-center-dialog form');
            form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
            await new Promise(resolve => setTimeout(resolve, 30));
        });
    };
    try {
        await mount({targetId: target.id, referenceId: 'bitmap'});
        const x = document.querySelector('[name="rotation-x"]');
        const y = document.querySelector('[name="rotation-y"]');
        assert.equal(x.value, '10');
        assert.equal(y.value, '15');
        await setValue(x, '');
        assert.equal(document.querySelector('.rotation-center-dialog button[type="submit"]').disabled, true);
        await setValue(x, '3.25');
        await setValue(y, '-2');
        await submit();
        assert.deepEqual([c.bitmap.rotationCenterX, c.bitmap.rotationCenterY], [6.5, -4]);
        assert.deepEqual([c.vector.rotationCenterX, c.vector.rotationCenterY], [30, 70]);
        assert.equal(closed, 1);

        await act(async () => mounted.unmount());
        mounted = createRoot(host);
        await mount({targetId: target.id, referenceId: 'vector', selectedIds: ['vector', 'bitmap'], scope: 'selected'});
        const bottom = [...document.querySelectorAll('.rc-anchors button')].find(b => b.getAttribute('aria-label') === '底边中点');
        await act(async () => bottom.click());
        await submit();
        assert.deepEqual([c.vector.rotationCenterX, c.vector.rotationCenterY], [30, 110]);
        assert.deepEqual([c.bitmap.rotationCenterX, c.bitmap.rotationCenterY], [20, 60]);
        assert.deepEqual([c.legacy.rotationCenterX, c.legacy.rotationCenterY], [15, 10]);

        await act(async () => mounted.unmount());
        mounted = createRoot(host);
        await mount({targetId: target.id, referenceId: 'vector'});
        await setValue(document.querySelector('.rc-scope select'), 'all', 'change');
        const topLeft = [...document.querySelectorAll('.rc-anchors button')].find(b => b.getAttribute('aria-label') === '左上');
        await act(async () => topLeft.click());
        await submit();
        assert.deepEqual([c.vector.rotationCenterX, c.vector.rotationCenterY], [-20, 30]);
        assert.deepEqual([c.legacy.rotationCenterX, c.legacy.rotationCenterY], [0, 0]);
        assert.equal(closed, 3);
    } finally {
        await act(async () => mounted.unmount());
    }
});
