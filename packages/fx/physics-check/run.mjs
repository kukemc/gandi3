// 物理的无界面回归：真实的世界和角色代码，不开浏览器。node packages/fx/physics-check/run.mjs，有失败时退出码非 0
import * as esbuild from 'esbuild';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)),
    root = path.join(here, '..'),
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'physics-check-'));
let failed = false;
for (const name of ['slopes', 'behave', 'liquid-hats', 'targets', 'startup', 'drive', 'palette', 'collision-layers']) {
    const file = path.join(out, name + '.mjs');
    await esbuild.build({
        entryPoints: [path.join(here, name + '.mjs')],
        bundle: true,
        format: 'esm',
        platform: 'node',
        outfile: file,
        logLevel: 'error',
        alias: {
            '@gandi-engine/physics': path.join(root, 'physics'),
            '@gandi-engine/fx-core': path.join(root, 'core')
        },
        banner: {js: "import {createRequire} from 'module'; const require = createRequire(import.meta.url);"}
    });
    console.log('== ' + name);
    const result = spawnSync(process.execPath, [file], {stdio: 'inherit'});
    if (result.status) failed = true;
}
fs.rmSync(out, {recursive: true, force: true});
process.exit(failed ? 1 : 0);
