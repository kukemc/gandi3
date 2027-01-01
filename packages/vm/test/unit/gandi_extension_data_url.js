const {test} = require('tap');
const makeTestVM = require('../fixtures/make-test-vm');
const {prepareExtensionScript} = require('../../src/extension-support/extension-load-helper');

const LOCAL_PREFIX = 'data:text/javascript;charset=utf-8,';
const EXTENSION_SOURCE = [
    '(function () {',
    '    globalThis.Scratch.extensions.register({',
    '        getInfo () {',
    "            return {id: 'dataUrlTest', name: 'Data URL Test', blocks: []};",
    '        }',
    '    });',
    '})();'
].join('\n');

test('本地扩展对话框生成的 data: 地址可被准备和执行', async t => {
    const url = `${LOCAL_PREFIX}${encodeURIComponent('globalThis.__gandiDataUrlTest = 41;')}`;
    const prepared = await prepareExtensionScript(url);
    prepared.execute();
    t.equal(globalThis.__gandiDataUrlTest, 41, '脚本正文完整执行');
    delete globalThis.__gandiDataUrlTest;
    t.end();
});

test('公开 URL 校验只接受本地扩展对话框的 data: 格式', t => {
    const vm = makeTestVM();
    t.teardown(() => vm.quit());
    const valid = url => vm.extensionManager.isValidExtensionURL(url);
    t.equal(valid('https://example.com/extension.js'), true, 'https');
    t.equal(valid('http://localhost:8000/extension.js'), true, 'http');
    t.equal(valid(`${LOCAL_PREFIX}${encodeURIComponent('globalThis.x = 1;')}`), true, '带 charset 的本地扩展地址');
    t.equal(valid('data:text/javascript,globalThis.x = 1;'), false, '不接受任意 data: 脚本');
    t.equal(valid('data:text/javascript;base64,Z2xvYmFsVGhpcy54ID0gMTs='), false, '不接受未约定的 data: 形式');
    t.equal(valid('javascript:alert(1)'), false, 'javascript: 被拒绝');
    t.equal(valid('file:///tmp/extension.js'), false, 'file: 不在公开白名单');
    t.equal(valid('not a url'), false, '普通字符串被拒绝');
    t.end();
});

test('VM 能从编辑器生成的 data: 地址加载并注册本地扩展', async t => {
    const vm = makeTestVM();
    t.teardown(() => vm.quit());
    const url = `${LOCAL_PREFIX}${encodeURIComponent(EXTENSION_SOURCE)}`;
    const ids = await vm.extensionManager.loadExtensionURL(url);
    t.same(ids, ['dataUrlTest'], '返回注册的扩展 id');
    t.equal(vm.extensionManager.isExtensionLoaded('dataUrlTest'), true, '扩展进入已加载集合');
    t.end();
});
