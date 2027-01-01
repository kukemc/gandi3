import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {build} from 'esbuild';
import {createPackager, createWebView2Target, sha256, unzipFiles} from '@gandi-packager/core';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.resolve(desktopDir, '../editor/package.json'));
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

const bundled = await build({
    entryPoints: [path.join(desktopDir, 'src/packagerRuntime/loudness.ts')],
    absWorkingDir: desktopDir, bundle: true, write: false, platform: 'browser', format: 'cjs',
    plugins: [{name: 'raw', setup(builder) {
        builder.onResolve({filter: /[?]raw$/}, args => ({path: path.resolve(args.resolveDir, args.path.replace(/[?]raw$/, '')), namespace: 'raw'}));
        builder.onLoad({filter: /.*/, namespace: 'raw'}, args => ({contents: readFileSync(args.path, 'utf8'), loader: 'text'}));
    }}]
});

const fixture = (t, {permission} = {}) => {
    const emitterWindow = () => {
        const listeners = new Map();
        return {
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
            dispatch(type, event = {}) { for (const fn of [...(listeners.get(type) || [])]) fn(event); }
        };
    };
    const host = emitterWindow();
    const guest = emitterWindow();
    const sent = [];
    const requests = [];
    const timers = new Map();
    let nextTimer = 0;
    let amplitude = 0.1;
    const track = {stopped: false, stop() { this.stopped = true; }, addEventListener() {}};
    const stream = {active: true, getTracks: () => [track], getAudioTracks: () => [track]};
    guest.parent = host;
    host.top = host;
    host.postMessage = data => {
        sent.push({to: 'host', data});
        host.dispatch('message', {source: guest, data});
    };
    guest.postMessage = data => {
        sent.push({to: 'guest', data});
        guest.dispatch('message', {source: host, data});
    };
    const frame = {isConnected: true, contentWindow: guest, getAttribute: () => null};
    let context;
    class AudioContext {
        constructor() { this.state = 'running'; context = this; }
        createAnalyser() {
            return {fftSize: 8, getFloatTimeDomainData(samples) { samples.fill(amplitude); }};
        }
        createMediaStreamSource() { return {connect() {}}; }
        async resume() { this.state = 'running'; }
        async suspend() { this.state = 'suspended'; }
        async close() { this.state = 'closed'; }
    }
    host.AudioContext = AudioContext;
    const setFakeInterval = fn => { const id = ++nextTimer; timers.set(id, fn); return id; };
    const clearFakeInterval = id => timers.delete(id);
    const module = {exports: {}};
    vm.runInNewContext(bundled.outputFiles[0].text, {module, exports: module.exports, window: guest});
    const {createPackagedLoudnessIntegration, packagedLoudnessHostScript} = module.exports;
    vm.runInNewContext(packagedLoudnessHostScript, {
        window: host,
        document: {documentElement: {}, querySelector: selector => selector === 'iframe.host-game' ? frame : null},
        navigator: {mediaDevices: {getUserMedia(constraints) {
            requests.push(JSON.parse(JSON.stringify(constraints)));
            return permission ? permission(stream) : Promise.resolve(stream);
        }}},
        setInterval: setFakeInterval, clearInterval: clearFakeInterval,
        Float32Array, Math, Promise, WeakSet,
        MutationObserver: class { observe() {} disconnect() {} }
    });
    const runtime = new EventEmitter();
    const original = () => -1;
    runtime.audioEngine = {getLoudness: original};
    const integration = createPackagedLoudnessIntegration({runtime});
    t.after(() => integration.dispose?.());
    return {
        host, guest, frame, runtime, integration, requests, sent, stream, track, original, packagedLoudnessHostScript,
        get context() { return context; },
        set amplitude(value) { amplitude = value; },
        tick() { for (const fn of [...timers.values()]) fn(); },
        timers
    };
};

test('packaged loudness requests microphone lazily and uses Scratch loudness values', async t => {
    const f = fixture(t);
    assert.equal(f.requests.length, 0);
    assert.equal(f.runtime.audioEngine.getLoudness(), -1);
    await flush();
    assert.deepEqual(f.requests, [{audio: true}]);
    f.tick();
    // Scratch: sqrt(RMS * 1.63) * 100.
    assert.equal(f.runtime.audioEngine.getLoudness(), 40);
    f.amplitude = 0.9;
    f.tick();
    assert.equal(f.runtime.audioEngine.getLoudness(), 100);
    assert.equal(f.requests.length, 1);

    f.runtime.emit('PROJECT_RUN_PAUSE', true);
    await flush();
    assert.equal(f.context.state, 'suspended');
    f.amplitude = 0.2;
    f.tick();
    assert.equal(f.runtime.audioEngine.getLoudness(), 100);
    f.runtime.emit('PROJECT_RUN_PAUSE', false);
    await flush();
    f.tick();
    assert.equal(f.runtime.audioEngine.getLoudness(), 94);
    f.amplitude = 0;
    for (let i = 0; i < 30; i++) f.tick();
    assert.equal(f.runtime.audioEngine.getLoudness(), 0);

    f.integration.dispose();
    assert.equal(f.track.stopped, true);
    assert.equal(f.context.state, 'closed');
    assert.equal(f.timers.size, 0);
    assert.equal(f.runtime.audioEngine.getLoudness, f.original);
});

test('packaged loudness rejects messages from other windows and invalid values', async t => {
    const f = fixture(t);
    f.host.dispatch('message', {source: {}, data: {channel: 'gandi3-packaged-loudness', action: 'start', id: 'other'}});
    await flush();
    assert.equal(f.requests.length, 0);

    f.runtime.audioEngine.getLoudness();
    await flush();
    f.tick();
    const id = f.sent.find(message => message.data.action === 'start').data.id;
    for (const [source, value] of [[{}, 99], [f.host, 101], [f.host, NaN], [f.host, '12']]) {
        f.guest.dispatch('message', {source, data: {channel: 'gandi3-packaged-loudness', action: 'level', id, value}});
    }
    assert.equal(f.runtime.audioEngine.getLoudness(), 40);
    f.host.dispatch('pagehide');
    assert.equal(f.track.stopped, true);
});

test('denied microphone permission returns -1 without repeated prompts', async t => {
    const f = fixture(t, {permission: () => Promise.reject(new Error('NotAllowedError'))});
    assert.equal(f.runtime.audioEngine.getLoudness(), -1);
    await flush();
    f.tick();
    assert.equal(f.runtime.audioEngine.getLoudness(), -1);
    assert.equal(f.requests.length, 1);
    assert.equal(f.timers.size, 0);
});

test('a microphone granted after the packaged player closes is stopped', async t => {
    let grant;
    const f = fixture(t, {permission: stream => new Promise(resolve => { grant = () => resolve(stream); })});
    f.runtime.audioEngine.getLoudness();
    f.integration.dispose();
    grant();
    await flush();
    assert.equal(f.track.stopped, true);
    assert.equal(f.timers.size, 0);
    assert.equal(f.context, undefined);
});

test('HTML, ZIP and WebView2 exports include the trusted host loudness bridge', async t => {
    const f = fixture(t);
    const data = new TextEncoder().encode('/* test runtime */');
    const entry = {path: 'runtime.js', sha256: await sha256(data), mediaType: 'text/javascript'};
    let nativeSite;
    const packager = createPackager({
        runtimes: [{id: 'gandi3', async load() {
            return {manifest: {schemaVersion: 1, id: 'gandi3', version: '1.0.0', entry: entry.path, files: [entry],
                capabilities: ['scenes', 'library', 'execution-options', 'packaged-runtime', 'player-stage-dom', 'costume-preloading'],
                notices: 'test', distribution: 'review-required'}, files: [{...entry, data}]};
        }}],
        targets: [createWebView2Target({desktop: {packageName: 'GandiDemo', version: '1.0.0'}, build: async request => {
            nativeSite = await unzipFiles(request.site);
            return {filename: 'game.exe', data: new Uint8Array([1])};
        }})]
    });
    const project = await packager.inspect(new Uint8Array(readFileSync(path.resolve(desktopDir, '../../tests/e2e/fixtures/two-scenes.sb3'))));
    const prepared = await packager.prepare(project, {runtime: 'gandi3', inject: {scripts: [f.packagedLoudnessHostScript]}});
    const {JSDOM} = require('jsdom');
    for (const target of ['html', 'zip', 'zip-one-asset', 'webview2-win64']) {
        const artifact = await packager.export(prepared, target);
        const html = target === 'html' ? artifact.data :
            target === 'webview2-win64' ? nativeSite['index.html'] : (await unzipFiles(artifact.data))['index.html'];
        const dom = new JSDOM(Buffer.from(html).toString('utf8'));
        const doc = dom.window.document;
        const scripts = [...doc.querySelectorAll('script[src^="data:text/javascript;base64,"]')]
            .map(script => Buffer.from(script.getAttribute('src').split(',')[1], 'base64').toString('utf8'));
        assert.equal(scripts.filter(script => script === f.packagedLoudnessHostScript).length, 1, target);
        const config = JSON.parse(doc.getElementById('block-host-config').textContent);
        const game = config.gameDocument || Buffer.from(nativeSite['game.html']).toString('utf8');
        assert.equal(game.includes(f.packagedLoudnessHostScript), false, target);
        dom.window.close();
    }
});
