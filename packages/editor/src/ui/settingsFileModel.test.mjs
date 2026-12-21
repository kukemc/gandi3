import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const {outputFiles} = await build({
    entryPoints: [fileURLToPath(new URL('./settingsFileModel.ts', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent'
});
const module = {exports: {}};
new Function('module', 'exports', outputFiles[0].text)(module, module.exports);
const {applySettingsImport} = module.exports;

class MemoryStorage {
    #items = new Map();

    get length() {
        return this.#items.size;
    }

    key(index) {
        return [...this.#items.keys()][index] ?? null;
    }

    getItem(key) {
        return this.#items.get(key) ?? null;
    }

    setItem(key, value) {
        if (key === 'gandi3.quota') throw new Error('quota');
        this.#items.set(key, String(value));
    }

    removeItem(key) {
        this.#items.delete(key);
    }

    snapshot() {
        return Object.fromEntries(this.#items);
    }
}

const synced = key => key.startsWith('gandi3.') && key !== 'gandi3.prefsSync';

test('import resets synced keys missing from the file and preserves unrelated keys', () => {
    const store = new MemoryStorage();
    store.setItem('gandi3.keymap', 'old-shortcut');
    store.setItem('gandi3.theme', 'light');
    store.setItem('gandi3.prefsSync', '{"account":"a"}');
    store.setItem('unrelated', 'keep');

    assert.deepEqual(applySettingsImport(store, {
        'gandi3.theme': 'dark',
        'gandi3.plugin.font': 'mono'
    }, synced), {applied: 2, removed: 1});
    assert.deepEqual(store.snapshot(), {
        'gandi3.theme': 'dark',
        'gandi3.prefsSync': '{"account":"a"}',
        unrelated: 'keep',
        'gandi3.plugin.font': 'mono'
    });
});

test('invalid items are ignored and do not remove unrelated data', () => {
    const store = new MemoryStorage();
    store.setItem('custom', 'keep');
    assert.deepEqual(applySettingsImport(store, {
        'gandi3.theme': 42,
        custom: 'ignored',
        'gandi3.plugin.bad': null
    }, synced), {applied: 0, removed: 0});
    assert.deepEqual(store.snapshot(), {custom: 'keep'});
});

test('failed writes do not count as applied', () => {
    const store = new MemoryStorage();
    store.setItem('gandi3.keymap', 'stale');
    assert.deepEqual(applySettingsImport(store, {
        'gandi3.quota': 'no',
        'gandi3.theme': 'dark'
    }, synced), {applied: 1, removed: 1});
    assert.deepEqual(store.snapshot(), {'gandi3.theme': 'dark'});
});
