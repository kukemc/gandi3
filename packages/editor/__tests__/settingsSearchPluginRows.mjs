import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const {outputFiles} = await build({
    entryPoints: [fileURLToPath(new URL('../src/ui/settingsSearch.ts', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
    alias: {'@': fileURLToPath(new URL('../src', import.meta.url))}
});
const module = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const dom = new JSDOM(`<!doctype html><div class="settings-pane">
    <section data-settings-section="general">
        <div class="settings-group">通用</div>
        <div class="settings-row"><div class="settings-label">外观</div></div>
    </section>
    <section data-settings-section="plugins">
        <div class="settings-group">我的插件</div>
        <div class="plugin-row"><div class="plugin-row-name">Music Helper</div><div class="plugin-row-desc">编曲工具</div></div>
        <div class="plugin-row"><div class="plugin-row-name">Other Plugin</div></div>
    </section>
</div>`);
const pane = dom.window.document.querySelector('.settings-pane');
const section = dom.window.document.querySelector('[data-settings-section="plugins"]');
const group = section.querySelector('.settings-group');
const rows = [...section.querySelectorAll('.plugin-row')];

assert.deepEqual(module.applySettingsSearch(pane, 'Music'), {general: 0, plugins: 1});
assert.equal(section.hidden, false);
assert.equal(group.hidden, false);
assert.equal(rows[0].hidden, false);
assert.equal(rows[1].hidden, true);

assert.deepEqual(module.applySettingsSearch(pane, 'missing'), {general: 0, plugins: 0});
assert.equal(section.hidden, true);
assert.equal(group.hidden, true);
assert.equal(rows[0].hidden, true);
assert.equal(rows[1].hidden, true);

assert.deepEqual(module.applySettingsSearch(pane, ''), {general: 1, plugins: 2});
assert.equal(section.hidden, false);
assert.equal(group.hidden, false);
assert.equal(rows[0].hidden, false);
assert.equal(rows[1].hidden, false);
dom.window.close();
