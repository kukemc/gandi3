// GANDI-916: tilemap hand tool and tileset export/import.
// Run: node --test packages/editor/__tests__/tilemapEditUx.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {encodePng} from '../../cli/lib/pixel-file.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const {TilemapStore} = require('../vm/src/engine/tilemap/tilemap.js');
const dom = new JSDOM('<!doctype html><div id="root"></div>', {url: 'http://localhost', pretendToBeVisual: true});
const w = dom.window;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'FileReader', 'File', 'Blob',
    'MutationObserver', 'localStorage', 'CustomEvent', 'Event', 'MouseEvent']) {
    Object.defineProperty(globalThis, key, {value: w[key], configurable: true, writable: true});
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const png = new Uint8Array(encodePng({width: 2, height: 2, pixels: new Uint8ClampedArray(16).fill(255)}));
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16"/></svg>';
const s = {downloads: [], targets: [], count: 0, editable: true, flushed: 0, draws: []};
globalThis.__tilesetTest = s;
const bytesOf = blob => new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.readAsArrayBuffer(blob);
});
s.bytesOf = bytesOf;

w.HTMLCanvasElement.prototype.getContext = function () {
    const c = this;
    return {drawImage: () => s.draws.push([c.width, c.height])};
};
w.HTMLCanvasElement.prototype.toBlob = done => done(new w.Blob([png], {type: 'image/png'}));
URL.createObjectURL = () => 'blob:test';
URL.revokeObjectURL = () => {};
globalThis.Image = class {
    set src(value) {
        queueMicrotask(() => {
            this.naturalWidth = this.width = 32;
            this.naturalHeight = this.height = 16;
            this.onload?.();
        });
    }
};

s.storeAsset = (type, format, data) => ({
    name: '', dataFormat: format, asset: {data}, assetId: 'asset-' + (++s.count), md5: 'asset-' + s.count + '.' + format
});
s.tm = {
    ensureStore: target => target.sprite.tilemap,
    addTag: (target, name) => target.sprite.tilemap.addTag(name),
    addTileset: (target, options) => {
        const store = target.sprite.tilemap;
        const copy = TilemapStore.fromJSON({v: 2, tags: store.tags, tilesets: [options], maps: []});
        const tileset = store.adopt(copy.tilesets[0]);
        store.tilesets.push(tileset);
        return tileset;
    }
};
s.engine = {
    storage: {AssetType: {ImageBitmap: 'bitmap', ImageVector: 'vector'}},
    vm: {
        runtime: {targets: s.targets, tilemaps: s.tm},
        addCostume: async (md5, costume, id) => {
            const target = s.targets.find(t => t.id === id);
            costume.id = 'imported-' + (++s.count);
            target.sprite.costumes.push(costume);
        }
    }
};

const mocks = {
    'i18n': 'export const t = (key, args = {}) => Object.entries(args).reduce((out, [k, v]) => out.split("{" + k + "}").join(v), key); export const tm = key => key;',
    'vm/engine': 'export const engine = globalThis.__tilesetTest.engine;',
    'vm/upload': 'const s = globalThis.__tilesetTest; export const storeAsset = s.storeAsset; export const parseCostumeFile = async file => s.storeAsset("vector", "svg", await s.bytesOf(file));',
    'collab/session': 'export const canEdit = () => globalThis.__tilesetTest.editable;',
    'files/download': 'export const download = async (blob, name) => {globalThis.__tilesetTest.downloads.push({blob, name}); return true;};',
    'client/sourcePolicy': 'export const allowTakeOut = () => true; export const isSourceReadOnly = () => false;',
    'ui/toast': 'export const toast = {error: message => {globalThis.__tilesetTest.error = message;}};',
    'ui/ContextMenu': 'import React from "react"; export default function Menu({menu}) {return React.createElement("div", null, menu.items.map(i => React.createElement("button", {key:i.label, onClick:i.onClick}, i.label)));}',
    'tilemap/api': 'export const manager = () => globalThis.__tilesetTest.tm;',
    'paint2/ui/editorSync': 'export const flushEditors = () => {globalThis.__tilesetTest.flushed++;};'
};
const result = await build({
    stdin: {
        contents: [
            "export * from './src/tilemap/pan.ts';",
            "export * from './src/tilemap/tilesetFiles.ts';",
            "export * from './src/tilemap/editor/TilesetIO.tsx';"
        ].join('\n'),
        resolveDir: root, loader: 'ts'
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
    define: {'import.meta.env': '{}'},
    plugins: [{
        name: 'mock-editor-services',
        setup(b) {
            b.onResolve({filter: /.*/}, args => {
                let resolved;
                if (args.path.startsWith('@/')) resolved = path.join(root, 'src', args.path.slice(2));
                else if (args.path.startsWith('.') && args.resolveDir) resolved = path.resolve(args.resolveDir, args.path);
                if (!resolved) return undefined;
                const rel = path.relative(path.join(root, 'src'), resolved).split(path.sep).join('/');
                if (Object.hasOwn(mocks, rel)) return {path: rel, namespace: 'mock'};
                if (args.path.startsWith('@/')) return b.resolve('./' + args.path.slice(2), {resolveDir: path.join(root, 'src'), kind: args.kind});
                return undefined;
            });
            b.onLoad({filter: /.*/, namespace: 'mock'}, args => ({contents: mocks[args.path], loader: 'js', resolveDir: root}));
        }
    }]
}).catch(error => { console.error(error.errors || error.message); throw error; });

const mod = {exports: {}};
new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, mod, mod.exports);
const api = mod.exports;

const fixture = () => {
    const store = TilemapStore.fromJSON({
        v: 2,
        tags: [{id: 'source-tag', name: '水'}, {id: 'unused', name: '没用到'}],
        tilesets: [
            {
                id: 'a', name: '地面/一', costumeId: 'c1', costumeName: '旧名字', tileWidth: 16, tileHeight: 16,
                margin: 1, spacing: 2, smooth: true,
                tiles: {1: {name: '湖', collide: 'solid', tags: ['source-tag'], props: {speed: 2}}},
                terrains: [{id: 'ta', name: '地形甲', mode: 'edge', at: 1, joinWith: ['b', 'tb']}]
            },
            {
                id: 'b', name: '装饰', costumeId: 'c2', costumeName: 'svg', tileWidth: 8, tileHeight: 8,
                terrains: [{id: 'tb', name: '地形乙', mode: 'corner', at: 1}]
            }
        ],
        maps: []
    });
    const target = {
        id: 'target-' + (++s.count), currentCostume: 0,
        sprite: {
            name: '地图角色', tilemap: store,
            costumes: [
                {id: 'old', name: '旧名字', dataFormat: 'png', bitmapResolution: 2, asset: {data: new Uint8Array([1])}},
                {id: 'c1', name: '新名字', dataFormat: 'png', bitmapResolution: 1, asset: {data: png}},
                {id: 'c2', name: 'svg', dataFormat: 'svg', asset: {data: new TextEncoder().encode(svg)}}
            ]
        },
        setCostume(index) { this.currentCostume = index; }
    };
    s.targets.push(target);
    return {target, store};
};

test('hand tool pans with the primary button and preserves existing navigation gestures', () => {
    assert.equal(api.isPanGesture(0, 'pan', false, false), true);
    assert.equal(api.isPanGesture(2, 'pan', false, false), false);
    assert.equal(api.isPanGesture(0, 'brush', false, false), false);
    assert.equal(api.isPanGesture(1, 'brush', false, false), true);
    assert.equal(api.isPanGesture(0, 'eraser', true, false), true);
    assert.equal(api.isPanGesture(0, 'brush', false, true), true);
    assert.deepEqual(api.panCamera({x: 10, y: 20}, {x: 100, y: 100}, {x: 140, y: 80}, 2), {camX: -10, camY: 10});
    assert.deepEqual(api.panCamera({x: 10, y: 20}, {x: 0, y: 0}, {x: -10, y: 30}, 0.5), {camX: 30, camY: 80});
    assert.equal(api.mapCursor('pan'), 'grab');
    assert.equal(api.mapCursor('pan', false, true), 'grabbing');
    assert.equal(api.mapCursor('brush'), 'crosshair');
    assert.equal(api.mapCursor('select'), 'default');
});

test('PNG export uses the costume identified by ID and rasterizes SVG at tileset resolution', async () => {
    const {target, store} = fixture();
    const out = await api.exportTilesetPng(target, store.tilesets[0]);
    assert.equal(out.name, '地面_一.png');
    assert.equal(out.blob.type, 'image/png');
    assert.deepEqual(await bytesOf(out.blob), png);

    const vector = await api.exportTilesetPng(target, store.tilesets[1]);
    assert.equal(vector.name, '装饰.png');
    assert.equal(vector.blob.type, 'image/png');
    assert.deepEqual(s.draws.at(-1), [64, 32]);

    target.sprite.costumes = [];
    await assert.rejects(api.exportTilesetPng(target, store.tilesets[0]), /找不到瓦片集/);
    assert.equal(api.tilesetFilename('', 'png'), '瓦片集.png');
    assert.equal(api.tilesetFilename('../a:b', 'png'), '_a_b.png');
});

test('JSON export contains images, slicing and metadata without changing the source', async () => {
    const {target, store} = fixture();
    const before = JSON.stringify(store.toJSON());
    const file = await api.serializeTilesets(target, store, store.tilesets);
    assert.equal(file.format, 'gandi3-tilesets');
    assert.equal(file.version, 1);
    assert.equal(file.tilesets.length, 2);
    const [a, b] = file.tilesets;
    assert.deepEqual([a.name, a.tileWidth, a.tileHeight, a.margin, a.spacing, a.smooth, a.resolution],
        ['地面/一', 16, 16, 1, 2, true, 1]);
    assert.deepEqual(a.tiles, store.tilesets[0].tiles);
    assert.deepEqual(a.tags, [{id: 'source-tag', name: '水'}]);
    assert.equal(a.costumeId, undefined);
    assert.deepEqual(api.decodeImageData(a.image).bytes, png);
    assert.equal(new TextDecoder().decode(api.decodeImageData(b.image).bytes), svg);
    assert.equal(b.resolution, 2);
    assert.deepEqual(api.parseTilesetFile(JSON.stringify(file)), file);
    a.tiles[1].name = 'changed';
    assert.equal(JSON.stringify(store.toJSON()), before);
});

test('importing an exported file creates independent tilesets and maps tags by name', async () => {
    const source = fixture();
    const file = await api.serializeTilesets(source.target, source.store, source.store.tilesets);
    const destStore = TilemapStore.fromJSON({
        v: 2, tags: [{id: 'source-tag', name: '别的'}, {id: 'dest-water', name: '水'}], tilesets: [], maps: []
    });
    const dest = {
        id: 'dest', currentCostume: 0,
        sprite: {name: '目标', tilemap: destStore, costumes: []},
        setCostume(index) { this.currentCostume = index; }
    };
    s.targets.push(dest);
    const input = () => new w.File([JSON.stringify(file)], 'all.tileset.json', {type: 'application/json'});
    const made = await api.importTilesets(dest, input());
    assert.equal(made.length, 2);
    assert.notEqual(made[0].id, 'a');
    assert.deepEqual(made[0].tiles[1].tags, ['dest-water']);
    assert.deepEqual(made[0].terrains[0].joinWith, [made[1].id, made[1].terrains[0].id]);
    assert.equal(dest.sprite.costumes[0].bitmapResolution, 1);
    assert.equal(made[0].costumeId, dest.sprite.costumes[0].id);
    assert.equal(made[1].costumeId, dest.sprite.costumes[1].id);
    assert.equal(dest.sprite.costumes[1].dataFormat, 'svg');

    destStore.tags = [];
    const again = await api.importTilesets(dest, input());
    assert.equal(destStore.tags.length, 1);
    assert.equal(destStore.tags[0].name, '水');
    assert.deepEqual(again[0].tiles[1].tags, [destStore.tags[0].id]);

    s.editable = false;
    try {
        await assert.rejects(api.importTilesets(dest, input()), /没有编辑权限/);
    } finally {
        s.editable = true;
    }
    assert.equal(destStore.tilesets.length, 4);
});

test('invalid tileset files are rejected', async () => {
    assert.throws(() => api.parseTilesetFile('not json'), /无效的瓦片集文件/);
    assert.throws(() => api.parseTilesetFile('{"format":"other"}'), /无效的瓦片集文件/);
    const {target, store} = fixture();
    const file = await api.serializeTilesets(target, store, [store.tilesets[0]]);
    const bad = structuredClone(file);
    bad.tilesets[0].image = 'https://example.com/image.png';
    assert.throws(() => api.parseTilesetFile(JSON.stringify(bad)), /无效的瓦片集文件/);
    const badSize = structuredClone(file);
    badSize.tilesets[0].tileWidth = -1;
    assert.throws(() => api.parseTilesetFile(JSON.stringify(badSize)), /无效的瓦片集文件/);
});

test('export menu downloads the selected format after flushing pending edits', async () => {
    const React = require('react');
    const {createRoot} = require('react-dom/client');
    const {target, store} = fixture();
    const container = document.getElementById('root');
    const renderer = createRoot(container);
    s.downloads = [];
    s.flushed = 0;
    try {
        await React.act(async () => renderer.render(React.createElement(api.TilesetExportButton, {target, store, tileset: store.tilesets[0]})));
        await React.act(async () => container.querySelector('button').click());
        const all = [...container.querySelectorAll('button')].find(b => b.textContent === '导出全部瓦片集（JSON）');
        assert.ok(all);
        await React.act(async () => {
            all.click();
            for (let i = 0; i < 100 && s.downloads.length === 0; i++) {
                await new Promise(resolve => setTimeout(resolve, 5));
            }
        });
        assert.equal(s.flushed, 1);
        assert.equal(s.downloads.length, 1);
        assert.equal(s.downloads[0].name, '地图角色.tileset.json');
        assert.equal(JSON.parse(new TextDecoder().decode(await bytesOf(s.downloads[0].blob))).tilesets.length, 2);
    } finally {
        await React.act(async () => renderer.unmount());
        w.close();
    }
});
