// Run after build:embed. Uses the two public, digest-pinned extension releases.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {preview} from 'vite';
import {launch} from './lib.mjs';

const server = await preview({
    configFile: false,
    plugins: [{
        name: 'test-host',
        configurePreviewServer({middlewares}) {
            middlewares.use('/host.html', (_req, res) => {
                res.setHeader('Content-Type', 'text/html');
                res.end('<!doctype html><body></body>');
            });
        }
    }],
    build: {outDir: fileURLToPath(new URL('../../packages/editor/dist-embed/', import.meta.url))},
    preview: {host: '127.0.0.1', port: 0, open: false}
});
let browser;
try {
    const session = await launch();
    browser = session.browser;
    const {page} = session;
    const {port} = server.httpServer.address();
    // 浏览器可能直接下载 .js，使用同源空白页面挂载播放器。
    await page.goto(`http://127.0.0.1:${port}/host.html`);
    await page.evaluate(async () => {
        const {mountPlayer} = await import('/gandi3-player.js');
        const stage = document.createElement('div');
        stage.style.cssText = 'width:480px;height:360px';
        document.body.replaceChildren(stage);
        const player = window.player = await mountPlayer(stage);
        const blocks = {};
        const text = value => [1, [10, value]];
        const block = (key, opcode, parent, next, inputs = {}) => {
            blocks[key] = {opcode, parent, next, inputs, fields: {}, shadow: false, topLevel: !parent, x: 0, y: 0};
        };
        block('start', 'event_whenflagclicked', null, 'add');
        block('add', 'WitCatHTML_addhtml', 'start', 'listen', {html: [2, 'html'], dom: [2, 'canvas']});
        block('html', 'WitCatHTML_html', 'add', null, {
            html: text('<button id="ok">TEST</button><div id="dest"></div>')
        });
        block('canvas', 'WitCatHTML_getcanvas', 'add', null);
        block('listen', 'WitCatHTML_jsfunc', 'add', 'render', {
            js: text('({scratchEvent}) => document.querySelector("#ok").onclick = () => scratchEvent("ping")')
        });
        block('render', 'WitCatHTML_showReact', 'listen', 'embed', {react: [2, 'jsx'], dom: [2, 'dest']});
        block('jsx', 'WitCatHTML_react', 'render', null, {
            name: text('MyButton'), react: text('() => <button id="react">REACT</button>')
        });
        block('dest', 'WitCatHTML_select', 'render', null, {text: text('#dest')});
        block('embed', 'kukemcWebDev_embedHTML', 'render', null, {PATH: text('index.html')});
        block('click', 'WitCatHTML_hatparam', null, 'change', {id: text('ping')});
        block('change', 'WitCatHTML_jsfunc', 'click', null, {
            js: text('() => document.querySelector("#ok").innerText = "clicked"')
        });
        block('web', 'kukemcWebDev_onHTMLJSEvent', null, 'return', {EVENT: text('ping')});
        block('return', 'kukemcWebDev_returnHTMLJSValue', 'web', null, {VALUE: text('pong')});
        block('store', 'kukemcWebDev_webDevStorageHat', null, 'storage');
        block('storage', 'kukemcWebDev_webDevStorageReturn', 'store', null, {
            DATA: text(JSON.stringify({
                magic: 'KUKEMC_WEBDEV', schema: 1, entryFile: '/index.html',
                files: {'/index.html': '<button id="counter">CUSTOM</button>'}
            }))
        });
        const project = {
            targets: [{
                isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {},
                currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 0, blocks
            }],
            monitors: [], extensions: ['WitCatHTML', 'kukemcWebDev'],
            meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
        };
        await player.load(new TextEncoder().encode(JSON.stringify(project)).buffer);
        player.controls.start();
    });
    const getFrame = async (parent, selector) => {
        const element = await parent.waitForSelector(selector, {timeout: 10000});
        return element.contentFrame();
    };
    const wit = await getFrame(page, 'iframe[title="WitCatHTML"]');
    const web = await getFrame(page, 'iframe[title="kukemcWebDev"]');
    const child = await getFrame(web, 'iframe');
    await child.waitForSelector('#counter', {timeout: 5000});
    assert.equal(await child.$eval('#counter', el => el.innerText), 'CUSTOM');
    assert.deepEqual(await child.evaluate(() => window.WebDevScratch.emit('ping', {})), ['pong']);
    assert.equal(await wit.$eval('#react', el => el.innerText), 'REACT');
    assert.equal(await wit.evaluate(() => {
        try { return Boolean(parent.document); } catch { return false; }
    }), false);
    await wit.click('#ok');
    await wit.waitForFunction(() => document.querySelector('#ok').innerText === 'clicked', {timeout: 5000});
    await page.evaluate(() => window.player.destroy());
    assert.equal(await page.evaluate(() => document.querySelectorAll('iframe').length), 0);
    assert.deepEqual(page.errs, []);
} finally {
    await browser?.close();
    server.httpServer.close();
}
