// GANDI-953：物理扩展的碰撞层积木。真实的物理扩展与世界步进，源码经 esbuild 打包后在 VM 测试里跑。
const {test} = require('tap');
const path = require('path');
const fs = require('fs');
const os = require('os');
const {spawnSync} = require('child_process');

const root = path.resolve(__dirname, '../../../..');
const fx = path.join(root, 'packages/fx');

test('physics collision layer blocks (GANDI-953)', t => {
    const esbuild = path.join(fx, 'node_modules/esbuild/bin/esbuild');
    if (!fs.existsSync(esbuild)) {
        t.fail('esbuild not installed (pnpm install)');
        return t.end();
    }
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gandi-collision-layers-'));
    const file = path.join(out, 'collision-layers.mjs');
    const built = spawnSync(esbuild, [
        path.join(fx, 'physics-check/collision-layers.mjs'),
        '--bundle', '--format=esm', '--platform=node', '--log-level=error',
        '--alias:@gandi-engine/physics=' + path.join(fx, 'physics'),
        '--alias:@gandi-engine/fx-core=' + path.join(fx, 'core'),
        '--banner:js=import {createRequire} from \'module\'; const require = createRequire(import.meta.url);',
        '--outfile=' + file
    ], {encoding: 'utf8'});
    t.equal(built.status, 0, built.stderr);
    const run = spawnSync(process.execPath, [file], {encoding: 'utf8'});
    t.equal(run.status, 0, run.stdout + run.stderr);
    t.match(run.stdout, /碰撞层积木测试通过/);
    fs.rmSync(out, {recursive: true, force: true});
    t.end();
});
