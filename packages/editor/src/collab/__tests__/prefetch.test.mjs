// 进房预取（prefetch.ts）的无头测试：假的 storage + 假的签名接口 + 本机起一个假的对象存储。
// node packages/editor/src/collab/__tests__/prefetch.test.mjs
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const gui = path.resolve(here, '../../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-prefetch-test-'));
const out = path.join(dir, 'prefetch.cjs');

// 编辑器引擎和协作 API 换成测试替身：只验证预取自己的行为
const engineStub = path.join(dir, 'engine-stub.ts');
fs.writeFileSync(engineStub, `
const assets: Record<string, any> = {};
export const engine: any = {storage: {
    AssetType: {ImageVector: {name: 'ImageVector'}, ImageBitmap: {name: 'ImageBitmap'}, Sound: {name: 'Sound'},
        JavaScript: {name: 'JavaScript', runtimeFormat: 'js'}, Extension: {name: 'Extension', runtimeFormat: 'js'},
        Json: {name: 'Json', runtimeFormat: 'json'}, File: {name: 'File', runtimeFormat: 'bin'}},
    builtinHelper: {assets, _store(type: any, format: string, data: Uint8Array, id: string) {
        assets[id] = {type, format, id, data};
        return id;
    }}
}};
`);
const apiStub = path.join(dir, 'api-stub.ts');
fs.writeFileSync(apiStub, `
export const calls: string[][] = [];
export const signer: {fn: (names: string[]) => Promise<Record<string, string>>} = {fn: async () => ({})};
export const api = {signAssets: (_room: string, names: string[]) => { calls.push(names); return signer.fn(names); }};
`);
const entry = path.join(dir, 'entry.ts');
fs.writeFileSync(entry, [
    `export * from ${JSON.stringify(path.join(here, '../prefetch.ts'))};`,
    `export {engine} from ${JSON.stringify(engineStub)};`,
    `export {calls, signer} from ${JSON.stringify(apiStub)};`
].join('\n'));
await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    external: ['yjs'],
    nodePaths: [path.join(gui, 'node_modules')],
    plugins: [{
        name: 'stub-collab-api',
        setup(b) {
            b.onResolve({filter: /^\.\/client\/api$/}, () => ({path: apiStub}));
            b.onResolve({filter: /^@\/vm\/engine$/}, () => ({path: engineStub}));
        }
    }],
    logLevel: 'error'
});

const require = createRequire(path.join(gui, 'package.json'));
const Y = require('yjs');
const {prefetchRoomAssets, documentAssets, engine, calls, signer} = require(out);

// ---- 一个假的对象存储：记下每次请求，某些文件 404，某个文件很慢 ----
const files = new Map();
let inFlight = 0, maxInFlight = 0;
const hits = [];
const server = http.createServer(async (req, res) => {
    const name = req.url.slice(1).split('?')[0];
    hits.push(name);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(r => setTimeout(r, 40));
    inFlight--;
    const body = files.get(name);
    if (!body) {
        res.statusCode = 404;
        return res.end();
    }
    res.end(body);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const hex = n => n.toString(16).padStart(32, '0');
const doc = new Y.Doc();
const targets = doc.getMap('targets');
const names = [];
doc.transact(() => {
    for (let t = 0; t < 4; t++) {
        const y = new Y.Map();
        targets.set(`t${t}`, y);
        const costumes = new Y.Map();
        const sounds = new Y.Map();
        y.set('costumes', costumes);
        y.set('sounds', sounds);
        for (let i = 0; i < 5; i++) {
            const name = `${hex(t * 100 + i)}.png`;
            costumes.set(`c${i}`, {md5ext: name});
            names.push(name);
        }
        const wav = `${hex(t * 100 + 50)}.wav`;
        sounds.set('s0', {md5ext: wav});
        names.push(wav);
    }
    // 两个角色共用同一个造型：只取一次
    targets.get('t1').get('costumes').set('shared', {md5ext: `${hex(0)}.png`});
    // SVG 和坏记录
    targets.get('t2').get('costumes').set('vec', {md5ext: `${hex(999)}.svg`});
    targets.get('t3').get('costumes').set('bad', {md5ext: '../oops'});
    // Gandi 代码文件
    const gandi = doc.getMap('gandi');
    const files = new Y.Map();
    gandi.set('assets', files);
    files.set('f1', {name: 'main', md5ext: `${hex(700)}.js`});
    files.set('f2', {name: 'extension', md5ext: `${hex(701)}.js`});
    files.set('f3', {name: 'notes', md5ext: `${hex(702)}.md`});
});

// 文档里的素材：去重、只认 <md5>.<ext>
const listed = documentAssets(doc);
assert.equal(listed.length, 4 * 6 + 1 + 3, 'every costume / sound / code file once, svg included, junk dropped');
assert.ok(!listed.includes('../oops'));

for (const name of names) {
    files.set(name, Buffer.from(`bytes of ${name}`));
}
files.set(`${hex(999)}.svg`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
for (const n of [700, 701, 702]) files.set(`${hex(n)}.${n === 702 ? 'md' : 'js'}`, Buffer.from(`code ${n}`));
const notUploaded = `${hex(301)}.png`; // 对象存储里没有（老房间的素材在服务端磁盘上）
files.delete(notUploaded);
const unsigned = `${hex(302)}.png`; // 服务端没给签名
// 已经在内置缓存里的：不再请求
engine.storage.builtinHelper._store({name: 'ImageBitmap'}, 'png', new Uint8Array([1]), hex(303));

signer.fn = async requested => Object.fromEntries(requested.filter(n => n !== unsigned).map(n => [n, `${base}/${n}?X-Amz-Signature=x`]));
const progress = [];
const stats = await prefetchRoomAssets('room', doc, {onProgress: (done, total) => progress.push([done, total])});

assert.equal(calls.length, 1, 'one signing request for the whole room');
assert.ok(calls[0].some(n => n.endsWith('.svg')), 'svg is prefetched too (served as a download)');
assert.ok(!calls[0].includes(`${hex(303)}.png`), 'already cached assets are not requested');
assert.equal(stats.total, 28);
assert.equal(stats.cached, 1);
assert.equal(stats.fetched, 28 - 1 /* cached */ - 1 /* unsigned */ - 1 /* 404 */);
assert.equal(stats.skipped, 1, 'unsigned left to the old path');
assert.equal(stats.failed, 1, 'the 404 is left to the old path');
assert.ok(maxInFlight > 1 && maxInFlight <= 6, `downloads run in parallel, bounded (saw ${maxInFlight})`);
assert.equal(new Set(hits).size, hits.length, 'each asset is downloaded once');
assert.deepEqual(progress.at(-1), [28, 28], 'progress ends at total');
for (const name of names) {
    const [md5, ext] = name.split('.');
    const cached = engine.storage.builtinHelper.assets[md5];
    if (name === notUploaded || name === unsigned || md5 === hex(303)) continue;
    assert.ok(cached, `${name} cached`);
    assert.equal(Buffer.from(cached.data).toString(), `bytes of ${name}`);
    assert.equal(cached.format, ext);
    assert.equal(cached.type.name, ext === 'wav' ? 'Sound' : 'ImageBitmap');
}
assert.ok(!engine.storage.builtinHelper.assets[hex(301)], 'a 404 never poisons the cache');
assert.equal(engine.storage.builtinHelper.assets[hex(999)].type.name, 'ImageVector', 'svg cached as a vector');
assert.equal(engine.storage.builtinHelper.assets[hex(700)].type.name, 'JavaScript', 'code file typed like the VM does');
assert.equal(engine.storage.builtinHelper.assets[hex(701)].type.name, 'Extension', 'a .js named extension is an extension file');
assert.equal(engine.storage.builtinHelper.assets[hex(702)].type.name, 'File', 'other code files use the generic type');

// 老的协作服务（没有签名接口）：不抛，全部交给老路
for (const k of Object.keys(engine.storage.builtinHelper.assets)) delete engine.storage.builtinHelper.assets[k];
hits.length = 0;
signer.fn = async () => { throw Object.assign(new Error('Not Found'), {status: 404}); };
const fallback = await prefetchRoomAssets('room', doc);
assert.equal(fallback.fetched, 0);
assert.equal(hits.length, 0, 'nothing downloaded without signed urls');
assert.equal(fallback.skipped, 28, 'everything left to the old path');

// 中止：尽快返回，不再发新请求
signer.fn = async requested => Object.fromEntries(requested.map(n => [n, `${base}/${n}`]));
const ctl = new AbortController();
hits.length = 0;
const pending = prefetchRoomAssets('room', doc, {signal: ctl.signal});
setTimeout(() => ctl.abort(), 20);
const aborted = await pending;
assert.ok(hits.length < 27, `abort stops the queue (downloaded ${hits.length})`);
assert.ok(aborted.fetched < 27);

server.close();
console.log('prefetch: all assertions passed');
