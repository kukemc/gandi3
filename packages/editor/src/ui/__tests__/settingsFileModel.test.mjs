import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const {outputFiles} = await build({
    entryPoints: ['src/ui/settingsFileModel.ts'],
    absWorkingDir: root,
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false
});
const {importSyncedSettings} = await import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const makeStore = initial => {
    const data = new Map(Object.entries(initial));
    return {
        get length () {
            return data.size;
        },
        key: index => [...data.keys()][index] ?? null,
        getItem: key => data.has(key) ? data.get(key) : null,
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: key => data.delete(key),
        dump: () => Object.fromEntries(data)
    };
};
const isSynced = key => key.startsWith('sync.');

test('导入设置会删除文件里没有的同步键，但保留本机非同步数据', () => {
    const store = makeStore({
        'sync.theme': 'old-theme',
        'sync.keymap': 'local-extra',
        'sync.plugins': 'local-plugin',
        'gandi3.deviceId': 'keep-me',
        'unrelated.cache': 'keep-me-too'
    });
    const count = importSyncedSettings(store, {
        'sync.theme': 'new-theme',
        'sync.locale': 'zh-CN',
        'gandi3.deviceId': 'from-another-device',
        'sync.invalid': 42,
        'not-synced.anything': 'ignored'
    }, isSynced);

    assert.equal(count, 2, '只统计真正写入的合法同步键');
    assert.deepEqual(store.dump(), {
        'sync.theme': 'new-theme',
        'sync.locale': 'zh-CN',
        'gandi3.deviceId': 'keep-me',
        'unrelated.cache': 'keep-me-too'
    }, '多余同步键被清除，本机键不被覆盖或删除');
});

test('文件里的键只含非法值时，也会清掉本机旧同步值，不写入非字符串', () => {
    const store = makeStore({
        'sync.theme': 'old-theme',
        'sync.keymap': 'old-keymap',
        'local': 'stay'
    });
    const count = importSyncedSettings(store, {
        'sync.theme': 123,
        'sync.keymap': null
    }, isSynced);

    assert.equal(count, 0);
    assert.deepEqual(store.dump(), {local: 'stay'});
});

test('单项写入失败不会阻止其它同步键导入', () => {
    const store = makeStore({'sync.theme': 'old-theme'});
    const originalSetItem = store.setItem;
    store.setItem = (key, value) => {
        if (key === 'sync.locale') throw new Error('quota exceeded');
        originalSetItem(key, value);
    };
    const count = importSyncedSettings(store, {
        'sync.theme': 'new-theme',
        'sync.locale': 'zh-CN'
    }, isSynced);

    assert.equal(count, 1);
    assert.deepEqual(store.dump(), {'sync.theme': 'new-theme'});
});
