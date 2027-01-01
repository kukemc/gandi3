// Run after the embed build. Import the distribution as a host would, with no editor boot.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {preview} from 'vite';
import {launch} from './lib.mjs';

const outDir = fileURLToPath(new URL('../../packages/editor/dist-embed/', import.meta.url));
// Test the public entry without relying on the community CDN or real accounts.
const entry = `
    class Data {
        constructor(runtime) {
            this.cloudDB = {};
            this.api = runtime.ccwAPI;
            if (this.api.getOpenVM || this.api.getOnlineExtensionsConfig().hosts.mmoHost) throw Error('overgrant');
        }
        getInfo() {
            return {id: 'CCWData', name: 'Data', blocks: [{opcode: 'save', blockType: 'command', text: 'save'}]};
        }
        async save() {
            const user = await this.api.getUserInfo();
            if (user.secret) throw Error('private identity field');
            const input = {DBType: 'user', secondaryKey: user.userId, value: {score: '42'}};
            await this.cloudDB.set({...input, primaryKey: 'unrelated'}).catch(() => {});
            await this.cloudDB.set({...input, primaryKey: this.api.getProjectUUID()});
        }
    }
    window.scratchExtensions = {default: async () => ({default: {
        CCWData: {info: {extensionId: 'CCWData'}, Extension: async () => Data}
    }})};
`;
let tamper = false;
let externalLoads = 0;
const catalog = {
    base: 'https://example.invalid/static/js/', bundled: true,
    files: {'main.js': createHash('sha256').update(entry).digest('hex')}
};
const server = await preview({
    configFile: false,
    plugins: [{
        name: 'test-catalog',
        configurePreviewServer({middlewares}) {
            middlewares.use((req, res, next) => {
                if (req.url === '/host.html') {
                    res.setHeader('Content-Type', 'text/html');
                    return res.end('<!doctype html><body></body>');
                }
                if (req.url === '/release-extensions.json') return res.end(JSON.stringify(catalog));
                if (req.url === '/release-extensions/static/js/main.js') return res.end(tamper ? entry + ' ' : entry);
                if (req.url === '/replacement.js') externalLoads++;
                next();
            });
        }
    }],
    build: {outDir},
    preview: {host: '127.0.0.1', port: 0, open: false}
});
let browser;
try {
    const session = await launch();
    browser = session.browser;
    const {page} = session;
    const {port} = server.httpServer.address();
    let dedicated = 0;
    page.on('workercreated', worker => {
        if (worker.url().startsWith(`http://127.0.0.1:${port}/`)) dedicated++;
    });
    // 浏览器可能直接下载 .js，使用同源空白页面挂载播放器。
    await page.goto(`http://127.0.0.1:${port}/host.html`);
    const fixtures = await Promise.all(['flying-bird-mcp', 'flying-bird-pixel-music'].map(name =>
        readFile(new URL(`../../examples/${name}.sb3`, import.meta.url), 'base64')));
    const result = await page.evaluate(async files => {
        const {mountPlayer} = await import('/gandi3-player.js');
        const el = document.createElement('div');
        el.style.cssText = 'width:480px;height:360px';
        document.body.replaceChildren(el);
        const player = await mountPlayer(el);
        const {controls} = player;
        const waitFor = (event, value) => new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Missing ' + event)), 5000);
            const off = controls.on(event, data => {
                if (data !== value) return;
                clearTimeout(timeout);
                off();
                resolve();
            });
        });
        const load = text => player.load(Uint8Array.from(atob(text), ch => ch.charCodeAt(0)).buffer);
        const canceled = load(files[0]).then(() => false, () => true);
        const pictures = [];
        for (const file of files) {
            await load(file);
            if (!controls.getMonitoredKeys().includes('space')) throw new Error('Missing key hints');
            const started = waitFor('greenFlag');
            controls.start();
            await started;
            const paused = waitFor('state', 'paused');
            controls.setPaused(true);
            await paused;
            if (!controls.isPaused()) throw new Error('Pause not acknowledged');
            const url = await controls.screenshotAsync();
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            pictures.push(new Set(new Uint32Array(pixels.buffer)).size);
        }
        const isolated = !window.__engine && !window.GandiEditorHost && !('vm' in player) &&
            !('load' in controls) && !('runtime' in controls);
        const snapshot = controls.screenshotAsync();
        player.destroy();
        return {isolated, canceled: await canceled, cleared: !el.childElementCount, pictures, stale: await snapshot};
    }, fixtures);
    assert.ok(dedicated >= 2, 'Each completed load should create a fresh Worker');
    assert.ok(result.isolated && result.canceled && result.cleared);
    assert.ok(result.pictures.every(colors => colors > 10), 'SVG and bitmap stages should both contain artwork');
    assert.equal(result.stale, null);
    const exercise = async () => {
        const {mountPlayer} = await import('/gandi3-player.js');
        const calls = [];
        let done;
        const saved = new Promise(resolve => { done = resolve; });
        const player = await mountPlayer(document.body.firstElementChild, {
            extensionApi: {
                getProjectUUID: () => 'current',
                getUserInfo: async () => ({userId: 'player', userName: 'test', secret: 'private'}),
                getOpenVM: () => { throw Error('forbidden'); }
            },
            extensionHosts: () => ({mmoHost: 'wss://example.invalid'}),
            extensionServices: () => ({CCWData: {api: {set(body) { calls.push(body); done(); }}}})
        });
        const block = {inputs: {}, fields: {}, shadow: false};
        const project = {
            targets: [{
                isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {},
                currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 0,
                blocks: {
                    start: {...block, opcode: 'event_whenflagclicked', next: 'save', parent: null, topLevel: true, x: 0, y: 0},
                    save: {...block, opcode: 'CCWData_save', next: null, parent: 'start', topLevel: false}
                }
            }],
            monitors: [], extensions: ['CCWData'], extensionURLs: {CCWData: location.origin + '/replacement.js'},
            meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
        };
        try {
            await player.load(new TextEncoder().encode(JSON.stringify(project)).buffer);
            player.controls.start();
            await Promise.race([saved, new Promise((_, reject) => setTimeout(() => reject(Error('No save')), 5000))]);
            return calls;
        } finally {
            player.destroy();
        }
    };
    assert.deepEqual(await page.evaluate(exercise), [
        {primaryKey: 'current-u', secondaryKey: 'player', value: {score: '42'}}
    ]);
    tamper = true;
    await assert.rejects(page.evaluate(exercise), /digest mismatch/);
    assert.equal(externalLoads, 0);
    assert.deepEqual(page.errs, []);
} finally {
    await browser?.close();
    server.httpServer.close();
}
