// 打包同步引擎（TS → CJS）并跑无头测试。见 engine.test.mjs。
import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const gui = path.resolve(here, '../../..');
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'collab-test-')), 'engine.cjs');
const entry = path.join(path.dirname(out), 'entry.ts');
fs.writeFileSync(entry, [
    `export * from ${JSON.stringify(path.join(here, '../sync/engine.ts'))};`,
    `export * from ${JSON.stringify(path.join(here, '../sync/project.ts'))};`,
    `export * from ${JSON.stringify(path.join(here, '../model/blocks.ts'))};`,
    `export * from ${JSON.stringify(path.join(here, '../model/blockDoc.ts'))};`,
    `export * from ${JSON.stringify(path.join(here, '../model/order.ts'))};`,
    `export {flattenPaint, unflatten, flattenScore, unflattenScore, diffFlat, fisOf} from ${JSON.stringify(path.join(here, '../model/media.ts'))};`
].join('\n'));
await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    external: ['yjs'],
    nodePaths: [path.join(gui, 'node_modules')],
    logLevel: 'error'
});
const vmRoot = path.resolve(gui, '../vm');
const env = {
    ...process.env,
    COLLAB_ENGINE_BUNDLE: out,
    SCRATCH_VM_ROOT: vmRoot,
    NODE_PATH: [path.join(gui, 'node_modules'), path.join(vmRoot, 'node_modules')].join(path.delimiter)
};
// 派生合法性的性质测试（纯函数，几秒）先跑
const legality = spawnSync(process.execPath, [path.join(here, 'legality.test.mjs')], {stdio: 'inherit', env});
if (legality.status) {
    process.exit(legality.status);
}
if (process.argv.includes('--legality')) {
    process.exit(0);
}
// 离线改动被盖掉的检测（纯 Yjs，一秒）
const offline = spawnSync(process.execPath, [path.join(here, 'offline.test.mjs')], {stdio: 'inherit', env});
if (offline.status) {
    process.exit(offline.status);
}
// 进房预取（假的对象存储，一秒）
const prefetch = spawnSync(process.execPath, [path.join(here, 'prefetch.test.mjs')], {stdio: 'inherit', env});
if (prefetch.status) {
    process.exit(prefetch.status);
}
const host = spawnSync(process.execPath, [path.join(here, 'host.test.mjs')], {stdio: 'inherit', env});
if (host.status !== 0) process.exit(host.status ?? 1);
const provider = spawnSync(process.execPath, [path.join(here, 'provider.test.mjs')], {stdio: 'inherit', env});
if (provider.status !== 0) process.exit(provider.status ?? 1);
const r = spawnSync(process.execPath, [path.join(here, 'engine.test.mjs')], {
    stdio: 'inherit',
    env: {
        ...process.env,
        COLLAB_ENGINE_BUNDLE: out,
        SCRATCH_VM_ROOT: vmRoot,
        NODE_PATH: [path.join(gui, 'node_modules'), path.join(vmRoot, 'node_modules')].join(path.delimiter)
    }
});
process.exit(r.status ?? 1);
