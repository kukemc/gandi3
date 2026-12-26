const {test} = require('tap');
const makeTestVM = require('../fixtures/make-test-vm');
const {prepareExtensionScript} = require('../../src/extension-support/extension-load-helper');

const EXTENSION_SOURCE = [
    '(function () {',
    '    globalThis.Scratch.extensions.register({',
    '        getInfo () {',
    '            return {id: \'dataUrlTest\', name: \'Data URL Test\', blocks: []};',
    '        }',
    '    });',
    '})();'
].join('\n');

test('data: 扩展地址准备时不被缓存参数破坏', async t => {
    const url = `data:text/javascript,${encodeURIComponent('globalThis.__gandiDataUrlTest = 41;')}`;
    const prepared = await prepareExtensionScript(url);
    prepared.execute();
    t.equal(globalThis.__gandiDataUrlTest, 41, '脚本正文完整执行');
    delete globalThis.__gandiDataUrlTest;
    t.end();
});

test('公开 URL 校验允许 data:，但仍拒绝 javascript: 和非 URL', t => {
    const vm = makeTestVM();
    t.teardown(() => vm.quit());
    const valid = url => vm.extensionManager.isValidExtensionURL(url);
    t.equal(valid('https://example.com/extension.js'), true, 'https');
    t.equal(valid('http://localhost:8000/extension.js'), true, 'http');
    t.equal(valid('data:text/javascript,globalThis.x = 1;'), true, 'data');
    t.equal(valid('javascript:alert(1)'), false, 'javascript: 被拒绝');
    t.equal(valid('file:///tmp/extension.js'), false, 'file: 不在公开白名单');
    t.equal(valid('not a url'), false, '普通字符串被拒绝');
    t.end();
});

test('VM 能从 data: 地址加载并注册本地扩展', async t => {
    const vm = makeTestVM();
    t.teardown(() => vm.quit());
    const url = `data:text/javascript,${encodeURIComponent(EXTENSION_SOURCE)}`;
    const ids = await vm.extensionManager.loadExtensionURL(url);
    t.same(ids, ['dataUrlTest'], '返回注册的扩展 id');
    t.equal(vm.extensionManager.isExtensionLoaded('dataUrlTest'), true, '扩展进入已加载集合');
    t.end();
});
