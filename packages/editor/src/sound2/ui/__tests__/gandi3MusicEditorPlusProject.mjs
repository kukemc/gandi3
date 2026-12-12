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

const files = [
    {id: 'a', kind: 'Json', name: 'GME+·同名'},
    {id: 'b', kind: 'Json', name: 'GME+·同名'}
];
assert.equal(mod.reuseProjectFile(files, 'a')?.id, 'a');
assert.equal(mod.reuseProjectFile(files, 'b')?.id, 'b');
// 同名但 id 不同时绝不能复用/覆盖。
assert.equal(mod.reuseProjectFile([{id: 'b', kind: 'Json', name: 'GME+·同名'}], 'a'), null);
assert.equal(mod.reuseProjectFile(files, null), null);
assert.equal(mod.uniqueProjectName('同名', files), 'GME+·同名 2');
assert.equal(mod.uniqueProjectName('新曲', files), 'GME+·新曲');

assert.deepEqual(mod.exportRangeFor(false, {on: true, start: 4, end: 8}, 32), {from: 0, to: 32});
assert.deepEqual(mod.exportRangeFor(true, {on: true, start: 4, end: 8}, 32), {from: 4, to: 8});
assert.deepEqual(mod.exportRangeFor(true, {on: false, start: 4, end: 8}, 32), {from: 0, to: 32});
assert.deepEqual(mod.exportRangeFor(true, {on: true, start: 8, end: 4}, 32), {from: 0, to: 32});
assert.deepEqual(mod.exportRangeFor(true, {on: true, start: 4, end: 99}, 32), {from: 4, to: 32});

console.log('Gandi3 音乐编辑器 Plus 工程/导出测试通过');
