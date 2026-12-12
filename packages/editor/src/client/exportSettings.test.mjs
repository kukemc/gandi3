import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const {outputFiles} = await build({entryPoints: [fileURLToPath(new URL('./exportSettings.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent'});
// Node 没有 FileReader：Blob 是真的，读法用 arrayBuffer 补一个够用的。
class FileReaderMock {
    readAsArrayBuffer(blob) { blob.arrayBuffer().then(buffer => { this.result = buffer; this.onload?.(); }, error => { this.error = error; this.onerror?.(); }); }
}
const context = {module: {exports: {}}, Blob, FileReader: FileReaderMock, btoa, atob, Uint8Array};
vm.runInNewContext(outputFiles[0].text, context);
const S = context.module.exports;

test('defaults match the Gandi 2 packager defaults', () => {
    const d = S.defaultExportSettings({title: 'My Game', stageWidth: 480, stageHeight: 640});
    assert.equal(d.framerate, 30);
    assert.equal(d.maxClones, 300);
    assert.equal(d.resizeMode, 'preserve-ratio');
    assert.equal(d.audioSampleRate, 48000);
    assert.equal(d.android.orientation, 'portrait');
    assert.equal(d.app.packageName, 'my-game');
    assert.deepEqual(Array.from(d.loadingScreen.tips), ['友善的发言 Welcome']);
    assert.equal(d.loadingScreen.intro, 'classic');
});

test('normalization clamps like Gandi 2 and keeps only host formats', () => {
    const base = S.defaultExportSettings({title: 'x'});
    const n = S.normalizeExportSettings({...base, framerate: 999, stageWidth: 0, stageHeight: 99999, resizeMode: 'bogus',
        audioSampleRate: 123, costumeBakeScale: 3, target: 'electron-win64',
        app: {...base.app, version: 'x', packageName: 'Hello World!', windowMode: 'nope'}}, ['zip', 'android-apk']);
    assert.equal(n.framerate, 240);
    assert.equal(n.stageWidth, 1);
    assert.equal(n.stageHeight, 4096);
    assert.equal(n.resizeMode, 'preserve-ratio');
    assert.equal(n.audioSampleRate, 48000);
    assert.equal(n.costumeBakeScale, 2);
    assert.equal(n.target, 'zip');
    assert.equal(n.app.version, '1.0.0');
    assert.equal(n.app.packageName, 'hello-world');
    assert.equal(n.app.windowMode, 'window');
});

test('loading covers: only data images and html objects survive', () => {
    const base = S.defaultExportSettings({title: 'x'});
    const n = S.normalizeExportSettings({...base, loadingScreen: {...base.loadingScreen,
        placeholders: ['data:image/png;base64,AA', 'http://evil', {type: 'html', content: '<p/>'}, {type: 'html'}]}});
    assert.deepEqual(JSON.parse(JSON.stringify(n.loadingScreen.placeholders)), ['data:image/png;base64,AA', {type: 'html', content: '<p/>'}]);
});

test('precompile forces the compiler on, like Gandi 2', () => {
    const base = S.defaultExportSettings({title: 'x'});
    const n = S.normalizeExportSettings({...base, compiler: {enabled: false, warpTimer: false, precompile: true}});
    assert.equal(n.compiler.enabled, true);
});

test('export writes the Gandi 2 JSON shape and reads Gandi 2 files back', async () => {
    const base = S.defaultExportSettings({title: 'Game'});
    const icon = new Blob([new Uint8Array([1, 2, 3])], {type: 'image/png'});
    icon.name = 'icon.png';
    const settings = {...base, framerate: 45, turbo: true, app: {...base.app, icon},
        loadingScreen: {...base.loadingScreen, tips: ['a', 'b'], tipMode: 'random'}};
    const text = await S.serializeExportSettings(settings);
    const json = JSON.parse(text);
    assert.equal(json.framerate, 45);
    assert.equal(json.app.icon.__isBlob, true);
    assert.equal(json.app.icon.type, 'image/png');
    assert.equal(json.app.icon.name, 'icon.png');
    assert.equal(json.app.icon.data, Buffer.from([1, 2, 3]).toString('base64'));
    const back = S.parseExportSettings(text, S.defaultExportSettings({title: 'Other'}));
    assert.equal(back.framerate, 45);
    assert.equal(back.turbo, true);
    assert.deepEqual(Array.from(back.loadingScreen.tips), ['a', 'b']);
    assert.equal(back.loadingScreen.tipMode, 'random');
    assert.equal(back.app.windowTitle, 'Game');
    assert.equal(back.app.icon.type, 'image/png');
    assert.equal(back.app.icon.name, 'icon.png');
    assert.equal(back.app.icon.size, 3);
});

test('a Gandi 2 settings file (extra keys, missing keys) merges onto the current settings', () => {
    const current = S.defaultExportSettings({title: 'Mine', stageWidth: 480, stageHeight: 360});
    const gandi2 = JSON.stringify({
        target: 'android-apk', framerate: 60, interpolation: true, maxClones: 9999999999,
        loadingScreen: {intro: 'unity', tips: ['你好'], tipMode: 'random-fixed', placeholders: ['data:image/png;base64,AA']},
        app: {windowTitle: 'Old', packageName: 'old', version: '2.3.4', icon: {__isBlob: true, type: 'image/png', name: 'i.png', data: 'AQID'}},
        android: {orientation: 'landscape', fullscreen: false},
        webview2: {dataDirectoryMode: 'choose'},
        projectId: 'abc', creationInfo: {secret: 1}, someFutureKey: 1
    });
    const merged = S.parseExportSettings(gandi2, current);
    assert.equal(merged.framerate, 60);
    assert.equal(merged.interpolation, true);
    assert.equal(merged.maxClones, 9999999999);
    assert.equal(merged.loadingScreen.intro, 'unity');
    assert.equal(merged.loadingScreen.tipMode, 'random-fixed');
    assert.equal(merged.app.version, '2.3.4');
    assert.equal(merged.android.fullscreen, false);
    assert.equal(merged.webview2.dataDirectoryMode, 'choose');
    assert.equal(merged.stageWidth, 480, 'keys the file does not have keep the current value');
    assert.equal('projectId' in merged, false, 'unknown keys are dropped');
    assert.equal('someFutureKey' in merged, false);
});

test('garbage files are rejected', () => {
    const current = S.defaultExportSettings({title: 'x'});
    assert.throws(() => S.parseExportSettings('not json', current));
    assert.throws(() => S.parseExportSettings('[1,2]', current));
});

test('per-work storable round trip keeps blobs', async () => {
    const base = S.defaultExportSettings({title: 'x'});
    const icon = new Blob([new Uint8Array([9, 8])], {type: 'image/png'});
    const stored = await S.settingsToStorable({...base, app: {...base.app, icon}, framerate: 12});
    const text = JSON.stringify(stored);
    const back = S.settingsFromStorable(JSON.parse(text), base);
    assert.equal(back.framerate, 12);
    assert.equal(back.app.icon.size, 2);
});

test('the editor greys out nothing by itself; the host declares everything it cannot do', () => {
    // 预编译发布从 @gandi-packager 1.0.1 起由宿主声明，编辑器不再写死
    for (const key of ['compiler.precompile', 'includeCCWAPI', 'compiler.enabled', 'compiler.warpTimer', 'packagedRuntime', 'preserveOriginalVM',
        'playerStageCompatibility', 'maxTextureDimension', 'framerate', 'turbo', 'bakeAudio', 'loadingScreen.intro']) {
        assert.equal(S.isGandi2Only(key), false, key);
    }
});

test('imported files with wrong types cannot crash the dialog or reach the host as junk', () => {
    const current = S.defaultExportSettings({title: 'x'});
    const bad = JSON.stringify({turbo: 'yes', autoplay: {a: 1}, fencing: 0, framerate: 'fast', app: {icon: 'abc', version: 5},
        loadingScreen: null, compiler: 'on', target: {x: 1}});
    const n = S.normalizeExportSettings(S.parseExportSettings(bad, current));
    assert.equal(n.turbo, false);
    assert.equal(n.autoplay, false);
    assert.equal(n.fencing, true);
    assert.equal(n.framerate, 30);
    assert.equal(n.app.icon, null, 'an icon must be an image Blob');
    assert.equal(n.app.version, '1.0.0');
    assert.equal(n.target, 'zip');
    assert.equal(typeof n.compiler.enabled, 'boolean');
    assert.ok(Array.isArray(n.loadingScreen.tips));
});

test('a non-image icon blob is dropped, tips and covers are bounded', () => {
    const current = S.defaultExportSettings({title: 'x'});
    const text = new Blob(['hello'], {type: 'text/plain'});
    const n = S.normalizeExportSettings({...current, app: {...current.app, icon: text},
        loadingScreen: {...current.loadingScreen, tips: Array.from({length: 80}, (_, i) => 'x'.repeat(500) + i),
            placeholders: Array.from({length: 40}, () => 'data:image/png;base64,AA')}});
    assert.equal(n.app.icon, null);
    assert.equal(n.loadingScreen.tips.length, 50);
    assert.ok(n.loadingScreen.tips.every(tip => tip.length <= 200));
    assert.equal(n.loadingScreen.placeholders.length, 20);
});
