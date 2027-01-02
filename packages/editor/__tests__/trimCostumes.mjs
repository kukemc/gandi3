// GANDI-940: one-click and batch trimming of costume canvases.
// Run: node --test packages/editor/__tests__/trimCostumes.mjs
import assert from 'node:assert/strict';
import test, {beforeEach, after} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {encodePng, encodeDrawing} from '../../cli/lib/pixel-file.mjs';
import {decodePng} from '../../cli/lib/image-text.mjs';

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


const state = {targets: {}, permission: true, writes: 0, toasts: [], flushes: 0};
globalThis.__trimTest = state;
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

const canvases = new WeakMap();
const surfaceOf = c => {
    let s = canvases.get(c);
    if (!s || s.width !== c.width || s.height !== c.height) {
        s = {width: c.width, height: c.height, pixels: new Uint8ClampedArray(c.width * c.height * 4)};
        canvases.set(c, s);
    }
    return s;
};

globalThis.ImageData = class {
    constructor(data, width, height) {
        this.data = data;
        this.width = width;
        this.height = height;
    }
};

const contexts = new WeakMap();
w.HTMLCanvasElement.prototype.getContext = function () {
    if (contexts.has(this)) return contexts.get(this);
    const c = this;
    const ctx = {
        imageSmoothingEnabled: true,
        putImageData(image, x, y) {
            const s = surfaceOf(c);
            for (let row = 0; row < image.height; row++) {
                for (let col = 0; col < image.width; col++) {
                    const dx = x + col, dy = y + row;
                    if (dx < 0 || dy < 0 || dx >= s.width || dy >= s.height) continue;
                    const from = (row * image.width + col) * 4;
                    s.pixels.set(image.data.subarray(from, from + 4), (dy * s.width + dx) * 4);
                }
            }
        },
        getImageData(x, y, width, height) {
            const s = surfaceOf(c);
            const out = new Uint8ClampedArray(width * height * 4);
            for (let row = 0; row < height; row++) {
                for (let col = 0; col < width; col++) {
                    const sx = x + col, sy = y + row;
                    if (sx < 0 || sy < 0 || sx >= s.width || sy >= s.height) continue;
                    const from = (sy * s.width + sx) * 4;
                    out.set(s.pixels.subarray(from, from + 4), (row * width + col) * 4);
                }
            }
            return new ImageData(out, width, height);
        },
        drawImage(image, ...args) {
            const src = image instanceof w.HTMLCanvasElement ? surfaceOf(image) : image.decoded;
            let [sx, sy, sw, sh, dx, dy, dw, dh] = [0, 0, src.width, src.height, 0, 0, src.width, src.height];
            if (args.length === 2) [dx, dy] = args;
            else if (args.length === 4) [dx, dy, dw, dh] = args;
            else if (args.length === 8) [sx, sy, sw, sh, dx, dy, dw, dh] = args;
            const s = surfaceOf(c);
            const pixels = new Uint8ClampedArray(dw * dh * 4);
            for (let y = 0; y < dh; y++) {
                for (let x = 0; x < dw; x++) {
                    const px = Math.floor(sx + (x + 0.5) * sw / dw);
                    const py = Math.floor(sy + (y + 0.5) * sh / dh);
                    if (px < 0 || py < 0 || px >= src.width || py >= src.height) continue;
                    const from = (py * src.width + px) * 4;
                    pixels.set(src.pixels.subarray(from, from + 4), (y * dw + x) * 4);
                }
            }
            ctx.putImageData(new ImageData(pixels, dw, dh), dx, dy);
            return s;
        },
        clearRect() {
            surfaceOf(c).pixels.fill(0);
        }
    };
    contexts.set(c, ctx);
    return ctx;
};
w.HTMLCanvasElement.prototype.toDataURL = function () {
    return 'data:image/png;base64,' + encodePng(surfaceOf(this)).toString('base64');
};
w.HTMLCanvasElement.prototype.toBlob = function (done) {
    done(new Blob([encodePng(surfaceOf(this))], {type: 'image/png'}));
};

// SVG fixtures here contain only rectangles.
const decodeSvg = text => {
    const root = new w.DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    const width = Number(root.getAttribute('width'));
    const height = Number(root.getAttribute('height'));
    const [vx, vy, vw, vh] = root.getAttribute('viewBox').split(/[\s,]+/).map(Number);
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (const rect of root.querySelectorAll('rect')) {
        if (rect.getAttribute('display') === 'none') continue;
        const x = Number(rect.getAttribute('x') ?? 0), y = Number(rect.getAttribute('y') ?? 0);
        const rw = Number(rect.getAttribute('width')), rh = Number(rect.getAttribute('height'));
        for (let py = 0; py < height; py++) {
            for (let px = 0; px < width; px++) {
                const ux = vx + (px + 0.5) * vw / width, uy = vy + (py + 0.5) * vh / height;
                if (ux >= x && ux < x + rw && uy >= y && uy < y + rh) {
                    pixels.set([20, 80, 160, 255], (py * width + px) * 4);
                }
            }
        }
    }
    return {width, height, pixels};
};

const blobs = new Map();
URL.createObjectURL = blob => {
    const url = 'blob:test-' + (++counter);
    blobs.set(url, blob);
    return url;
};
URL.revokeObjectURL = url => { blobs.delete(url); };

globalThis.Image = class {
    set src(value) {
        (async () => {
            let decoded;
            if (value.startsWith('blob:')) {
                decoded = decodeSvg(await blobs.get(value).text());
            } else {
                const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
                decoded = decodePng(bytes);
            }
            this.decoded = decoded;
            this.naturalWidth = this.width = decoded.width;
            this.naturalHeight = this.height = decoded.height;
            this.onload?.();
        })().catch(() => this.onerror?.());
    }
};
globalThis.DOMMatrix = class {
    constructor([a, b, c, d, e, f]) {
        Object.assign(this, {a, b, c, d, e, f});
    }
};
w.requestAnimationFrame = globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
w.cancelAnimationFrame = globalThis.cancelAnimationFrame = id => clearTimeout(id);

const update = (targetId, costumeId, data, format, x, y, extra = {}) => {
    const c = state.targets[targetId]?.getCostumeById(costumeId);
    if (!c) throw new Error('missing costume');
    const asset = assetOf(data, format);
    Object.assign(c, {asset, assetId: asset.assetId, dataFormat: format, rotationCenterX: x, rotationCenterY: y, ...extra});
    state.writes++;
};
state.engine = {vm: {
    runtime: {getTargetById: id => state.targets[id] ?? null},
    updateBitmapBytesById: (tid, cid, bytes, canvas, x, y, resolution) =>
        update(tid, cid, bytes, 'png', x, y, {bitmapResolution: resolution, size: [canvas.width, canvas.height]}),
    updateSvgById: (tid, cid, svg, x, y) => update(tid, cid, svg, 'svg', x, y, {bitmapResolution: 1})
}};

const toast = Object.fromEntries(['success', 'info', 'warn', 'error', 'loading'].map(kind => [
    kind, message => { state.toasts.push({kind, message}); return 0; }
]));
state.toast = toast;

const mocks = {
    'vm/engine': 'export const engine = globalThis.__trimTest.engine; export const targetById = id => globalThis.__trimTest.targets[id] ?? null; export const useStageSize = () => ({width:480,height:360});',
    'collab/session': 'export const canEdit = () => globalThis.__trimTest.permission; export const inCollab = () => false;',
    'ui/toast': 'export const toast = globalThis.__trimTest.toast;',
    'i18n': 'export const t = key => key; export const tm = key => key;',
    'i18n/core': 'export const t = key => key; export const tm = key => key;',
    'dock/tearOffBridge': 'export const getActivePortalDocument = () => document;'
};


const result = await build({
    stdin: {
        contents: [
            "export {editCostumes, undoBatch, redoBatch, canUndoBatch} from './src/paint/batchCostumes.ts';",
            "export {onFlushRequest} from './src/paint2/ui/editorSync.ts';",
            "export {readSource} from './src/bitmap/io/source.ts';",
            "export {BitmapSession} from './src/bitmap/ui/session.ts';",
            "export {paintLayer, flattenDoc} from './src/bitmap/model/doc.ts';",
            "export {Surface} from './src/bitmap/model/surface.ts';",
            "export {trimDoc} from './src/bitmap/model/extent.ts';",
            "export {openCostume} from './src/bitmap/io/costume.ts';",
            "export {trimVector, alphaBounds} from './src/paint/trimVector.ts';"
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


const pixelsOf = (width, height, boxes) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    boxes.forEach(([x0, y0, x1, y1, alpha = 255], index) => {
        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                pixels.set([40 + index * 60, 100 + x, 80 + y, alpha], (y * width + x) * 4);
            }
        }
    });
    return pixels;
};
const docOf = (width, height, boxes, centre = {x: 1, y: 2}, extra = {}) => {
    const layer = api.paintLayer('base', api.Surface.from(pixelsOf(width, height, boxes), width, height));
    return {width, height, pixel: false, cell: 1, layers: [layer], active: layer.id, palette: [], centre, ...extra};
};
const costume = (id, format, data, extra = {}) => {
    const asset = assetOf(data, format);
    return {
        id, name: id, dataFormat: format, asset, assetId: asset.assetId,
        bitmapResolution: format === 'svg' ? 1 : 2, rotationCenterX: 3, rotationCenterY: 4, ...extra
    };
};
const bitmap = (id, boxes = [[3, 2, 8, 7]], width = 13, height = 11, extra = {}) =>
    costume(id, 'png', encodePng({width, height, pixels: pixelsOf(width, height, boxes)}), extra);
const svg = (id, content, attrs = 'width="20" height="16" viewBox="-10 20 20 16"', extra = {}) =>
    costume(id, 'svg', '<svg xmlns="http://www.w3.org/2000/svg" ' + attrs + '>' + content + '</svg>',
        {rotationCenterX: -2, rotationCenterY: 29, ...extra});
const viewOf = c => {
    const root = new w.DOMParser().parseFromString(c.asset.decodeText(), 'image/svg+xml').documentElement;
    return root.getAttribute('viewBox').split(' ').map(Number);
};

let target, c;
beforeEach(() => {
    state.permission = true;
    state.writes = 0;
    state.toasts = [];
    c = {
        a: bitmap('a'),
        b: bitmap('b', [[1, 4, 3, 9], [6, 1, 10, 3]], 13, 11, {rotationCenterX: -3, rotationCenterY: 15}),
        empty: bitmap('empty', []),
        tight: bitmap('tight', [[0, 0, 3, 3]], 3, 3),
        vector: svg('vector', '<rect x="-6" y="23" width="9" height="7"/>'),
        emptyVector: svg('emptyVector', ''),
        tightVector: svg('tightVector', '<rect x="-10" y="20" width="20" height="16"/>'),
        unselected: bitmap('unselected'),
        gif: costume('gif', 'gif', new Uint8Array([1, 2, 3])),
        solid: bitmap('solid', undefined, undefined, undefined, {solid: {parts: []}}),
        broken: costume('broken', 'png', new Uint8Array([1, 2, 3]))
    };
    // Use an odd-sized legacy image so block detection cannot rescale it.
    c.legacy = bitmap('legacy', [[2, 1, 5, 4]], 7, 5, {bitmapResolution: 1, rotationCenterX: 3.5, rotationCenterY: 2});
    const pixels = pixelsOf(13, 11, [[3, 2, 8, 7]]);
    const second = pixelsOf(13, 11, [[4, 1, 9, 5]]);
    c.layered = costume('layered', 'png', encodeDrawing({
        width: 13, height: 11, cell: 1, centre: [-2, 12],
        layers: [{name: 'top', pixels: second}, {name: 'base', pixels}]
    }, {crop: false}), {rotationCenterX: -2, rotationCenterY: 12});
    c.tiles = bitmap('tiles');
    const id = 'target-' + (++counter);
    target = {
        id, sprite: {tilemap: {tilesets: [{costumeId: 'tiles'}]}}, costumes: Object.values(c),
        getCostumes() { return this.costumes; },
        getCostumeById(cid) { return this.costumes.find(item => item.id === cid) ?? null; }
    };
    state.targets[id] = target;
});
after(() => dom.window.close());

test('trimming finds faint pixels and preserves the rotation center relative to the artwork', () => {
    const doc = docOf(13, 11, [[3, 2, 8, 7], [2, 4, 3, 5, 1]], {x: -4.5, y: 12.25});
    const next = api.trimDoc(doc);
    assert.deepEqual([next.width, next.height], [6, 5]);
    assert.deepEqual(next.centre, {x: -6.5, y: 10.25});
    const before = api.flattenDoc(doc), after = api.flattenDoc(next);
    for (let y = 0; y < 11; y++) {
        for (let x = 0; x < 13; x++) {
            const from = (y * 13 + x) * 4;
            if (!before[from + 3]) continue;
            const nx = x - 2, ny = y - 2;
            assert.deepEqual([...after.subarray((ny * 6 + nx) * 4, (ny * 6 + nx) * 4 + 4)], [...before.subarray(from, from + 4)]);
            assert.deepEqual([nx - next.centre.x, ny - next.centre.y], [x - doc.centre.x, y - doc.centre.y]);
        }
    }
    assert.equal(api.trimDoc(next), next);
});

test('single-costume trimming is one undo step; empty and already-trimmed canvases do nothing', () => {
    const doc = docOf(9, 8, [[0, 2, 9, 5]], {x: 4, y: 3}, {pixel: true, cell: 4});
    const session = new api.BitmapSession(doc);
    assert.equal(session.trim(), true);
    assert.deepEqual([session.state.doc.width, session.state.doc.height], [9, 3]);
    assert.deepEqual(session.state.doc.centre, {x: 4, y: 1});
    assert.equal(session.state.doc.cell, 4);
    const trimmed = session.state.doc;
    assert.equal(session.trim(), false);
    assert.equal(session.state.doc, trimmed);
    session.undo();
    assert.deepEqual([session.state.doc.width, session.state.doc.height], [9, 8]);
    assert.deepEqual(session.state.doc.centre, doc.centre);
    assert.deepEqual(api.flattenDoc(session.state.doc), api.flattenDoc(doc));
    session.redo();
    assert.deepEqual([session.state.doc.width, session.state.doc.height], [9, 3]);

    for (const unchanged of [docOf(5, 5, []), docOf(3, 3, [[0, 0, 3, 3]])]) {
        const s = new api.BitmapSession(unchanged);
        assert.equal(s.trim(), false);
        assert.equal(s.state.doc, unchanged);
        assert.equal(s.history.canUndo, false);
    }
});

test('vector trimming keeps vector markup and handles missing viewBox and empty images', async () => {
    const content = '<rect x="2" y="3" width="4" height="5"/>';
    const source = '<?xml version="1.0"?><!-- drawing --><svg xmlns="http://www.w3.org/2000/svg" width="12px" height=\'10\'>' + content + '</svg>';
    const out = await api.trimVector(source, 7, 8);
    assert.ok(out.svg.endsWith(content + '</svg>'));
    assert.ok(out.svg.startsWith('<?xml version="1.0"?><!-- drawing -->'));
    assert.ok(out.svg.includes('viewBox="2 3 4 5"'));
    assert.deepEqual([out.x, out.y], [7, 8]);
    assert.equal(await api.trimVector(out.svg, out.x, out.y), null);
    assert.equal(await api.trimVector('', 0, 0), null);
    assert.equal(await api.trimVector('<svg', 0, 0), null);
    assert.equal(await api.trimVector(c.emptyVector.asset.decodeText(), 0, 0), null);
    assert.equal(await api.trimVector(c.tightVector.asset.decodeText(), 0, 0), null);
    assert.equal(await api.trimVector(svg('percent', '<rect width="50%" height="5"/>').asset.decodeText(), 0, 0), null);
});

test('batch trimming changes only selected costumes and preserves stage positions and layers', async () => {
    const before = Object.fromEntries(Object.entries(c).map(([key, value]) => [key, {...value}]));
    let flushed = 0;
    const off = api.onFlushRequest(() => { flushed++; });
    const ids = ['a', 'b', 'legacy', 'layered', 'vector', 'empty', 'tight', 'emptyVector', 'tightVector', 'gif', 'solid', 'tiles', 'broken'];
    let result;
    try {
        result = await api.editCostumes(target.id, ids, {kind: 'trim'});
    } finally {
        off();
    }
    assert.equal(flushed, 1);
    assert.deepEqual(result, {changed: 5, skipped: 8}, JSON.stringify(state.toasts));

    assert.deepEqual(c.a.size, [5, 5]);
    assert.deepEqual([c.a.rotationCenterX, c.a.rotationCenterY], [0, 2]);
    assert.deepEqual(c.b.size, [9, 8]);
    assert.deepEqual([c.b.rotationCenterX, c.b.rotationCenterY], [-4, 14]);

    // Legacy resolution 1 is saved at resolution 2; compare positions in stage units.
    assert.equal(c.legacy.bitmapResolution, 2);
    assert.deepEqual(c.legacy.size, [6, 6]);
    assert.deepEqual([c.legacy.rotationCenterX / 2, c.legacy.rotationCenterY / 2], [1.5, 1]);

    const layered = await api.readSource(c.layered.asset.data);
    assert.deepEqual([layered.doc.width, layered.doc.height], [6, 6]);
    assert.deepEqual(layered.doc.layers.map(l => l.name), ['top', 'base']);
    assert.deepEqual([c.layered.rotationCenterX, c.layered.rotationCenterY], [-5, 11]);

    assert.deepEqual(viewOf(c.vector), [-6, 23, 9, 7]);
    assert.equal(c.vector.dataFormat, 'svg');
    assert.ok(c.vector.asset.decodeText().includes('<rect x="-6" y="23" width="9" height="7"/>'));
    const [vx, vy] = viewOf(c.vector);
    assert.deepEqual([-6 - c.vector.rotationCenterX, 23 - c.vector.rotationCenterY],
        [-6 - before.vector.rotationCenterX, 23 - before.vector.rotationCenterY]);
    assert.deepEqual([c.vector.rotationCenterX - vx, c.vector.rotationCenterY - vy], [4, 6]);

    for (const key of ['empty', 'tight', 'emptyVector', 'tightVector', 'gif', 'solid', 'tiles', 'broken', 'unselected']) {
        assert.deepEqual(c[key], before[key], key);
    }

    const after = Object.fromEntries(Object.entries(c).map(([key, value]) => [key, {...value}]));
    assert.equal(await api.undoBatch(target.id), true);
    for (const key of Object.keys(c)) {
        assert.equal(c[key].assetId, before[key].assetId, key);
        assert.equal(c[key].dataFormat, before[key].dataFormat, key);
        assert.equal(c[key].bitmapResolution, before[key].bitmapResolution, key);
        assert.deepEqual([c[key].rotationCenterX, c[key].rotationCenterY],
            [before[key].rotationCenterX, before[key].rotationCenterY], key);
    }
    assert.equal(api.canUndoBatch(target.id), false);
    assert.equal(await api.redoBatch(target.id), true);
    for (const key of Object.keys(c)) {
        assert.deepEqual([c[key].rotationCenterX, c[key].rotationCenterY],
            [after[key].rotationCenterX, after[key].rotationCenterY], key);
        assert.equal(c[key].assetId, after[key].assetId, key);
    }

    assert.equal(await api.undoBatch(target.id), true);
    assert.equal(await api.redoBatch(target.id), true);
    state.writes = 0;
    assert.deepEqual(await api.editCostumes(target.id, ['a', 'b', 'legacy', 'layered', 'vector', 'empty'], {kind: 'trim'}),
        {changed: 0, skipped: 6});
    assert.equal(state.writes, 0);
});

test('no-op batches and missing edit permission do not create history', async () => {
    assert.deepEqual(await api.editCostumes(target.id, ['empty', 'tight', 'emptyVector', 'tightVector'], {kind: 'trim'}),
        {changed: 0, skipped: 4});
    assert.equal(api.canUndoBatch(target.id), false);
    state.permission = false;
    assert.deepEqual(await api.editCostumes(target.id, ['a', 'vector'], {kind: 'trim'}), {changed: 0, skipped: 2});
    assert.equal(state.writes, 0);
    assert.equal(api.canUndoBatch(target.id), false);
});

