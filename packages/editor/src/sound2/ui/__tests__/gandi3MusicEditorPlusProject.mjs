/* Run: node src/sound2/ui/__tests__/gandi3MusicEditorPlusProject.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const bundled = await build({
    entryPoints: [path.join(here, '../gandi3MusicEditorPlusProject.ts')],
    bundle: true, write: false, format: 'esm', platform: 'node'
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

assert.equal(mod.projectFileName('The Reply'), 'GME+·The Reply');
assert.equal(mod.projectFileName('   '), 'GME+·未命名工程');
assert.equal(mod.isProjectFile({kind: 'Json', name: 'GME+·A'}), true);
assert.equal(mod.isProjectFile({kind: 'Json', name: '其它·A'}), false);
assert.equal(mod.isProjectFile({kind: 'File', name: 'GME+·A'}), false);
assert.equal(mod.projectTitleOf({kind: 'Json', name: 'GME+·甲'}), '甲');
console.log('Gandi3 音乐编辑器 Plus工程文件测试通过');
