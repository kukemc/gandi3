// GANDI-945: editor setting for script and block execution glow.
// Run: node --test packages/editor/__tests__/executionGlow.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Runtime = require(path.resolve(root, '../vm/src/engine/runtime.js'));

const built = await build({
    stdin: {
        contents: [
            "export * from './src/blocks/executionGlow.ts';",
            "export * from './src/blocks/syncStackGlow.ts';",
            "export {getSettings, setSetting} from './src/settings.ts';"
        ].join('\n'),
        resolveDir: root,
        loader: 'ts'
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent'
});
const code = built.outputFiles[0].text;
const events = ['SCRIPT_GLOW_ON', 'SCRIPT_GLOW_OFF', 'BLOCK_GLOW_ON', 'BLOCK_GLOW_OFF'];

const load = () => {
    const module = {exports: {}};
    new Function('module', 'exports', code)(module, module.exports);
    return module.exports;
};

const makeWorkspace = () => {
    const blocks = new Map();
    let lookups = 0;
    let writes = 0;
    const add = (id, top = true) => {
        const attrs = new Map();
        const block = {
            id, top, isGlowingStack_: false, isGlowingBlock_: false,
            svg: {
                hasAttribute: key => attrs.has(key),
                setAttribute: (key, value) => { writes++; attrs.set(key, value); },
                removeAttribute: key => { writes++; attrs.delete(key); }
            },
            getSvgRoot () { return this.svg; },
            setGlowStack (on) {
                this.isGlowingStack_ = on;
                if (on && !attrs.has('filter')) this.svg.setAttribute('filter', 'url(#glow)');
                else if (!on && attrs.has('filter')) this.svg.removeAttribute('filter');
            },
            setGlowBlock (on) { this.isGlowingBlock_ = on; writes++; }
        };
        blocks.set(id, block);
        return block;
    };
    const top = add('top');
    const child = add('child', false);
    const search = add('search', false);
    const ws = {
        top, child, search,
        get lookups () { return lookups; },
        get writes () { return writes; },
        getBlockById (id) { lookups++; return blocks.get(id) ?? null; },
        getTopBlocks () { return [...blocks.values()].filter(b => b.top); },
        getAllBlocks () { return [...blocks.values()]; },
        glowStack (id, on) { blocks.get(id).setGlowStack(on); },
        glowBlock (id, on) { blocks.get(id).setGlowBlock(on); }
    };
    return ws;
};

const setup = (initial = {}) => {
    const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const storage = new Map([["gandi3.settings", JSON.stringify({version: 2, ...initial})]]);
    if (initial === null) storage.clear();
    globalThis.window = {
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, String(value))
        }
    };
    const api = load();
    const runtime = new Runtime();
    const target = {
        id: 'sprite',
        blocks: {getTopLevelScript: id => (id === 'child' || id === 'top' ? 'top' : null)}
    };
    runtime._editingTarget = target;
    const run = (count = 1) => {
        runtime.threads = Array.from({length: count}, () => ({
            target, blockGlowInFrame: 'child', requestScriptGlowInFrame: true, stackClick: false
        }));
    };
    const emitted = [];
    for (const event of events) runtime.on(event, data => emitted.push([event, data.id]));
    const unbind = api.bindExecutionGlowRuntime(runtime);
    const visible = makeWorkspace();
    const parked = makeWorkspace();
    const Blockly = {Workspace: {getAll: () => [visible, parked]}};
    const attach = ws => {
        const handlers = events.map(event => {
            const handler = data => api.applyExecutionGlowEvent(ws, event, data);
            runtime.on(event, handler);
            return [event, handler];
        });
        const unregister = api.registerExecutionGlowWorkspace(
            Blockly, ws, () => ws, runtime, () => target
        );
        return () => {
            unregister();
            for (const [event, handler] of handlers) runtime.off(event, handler);
        };
    };
    return {
        api, runtime, target, run, emitted, visible, parked, attach, storage,
        cleanup () {
            unbind();
            runtime.dispose();
            if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
            else delete globalThis.window;
        }
    };
};

const scenario = (name, initial, fn) => test(name, () => {
    const s = setup(initial);
    try {
        fn(s);
    } finally {
        s.cleanup();
    }
});

for (const [label, initial] of [['fresh settings', null], ['settings saved before this option', {}]]) {
    scenario(`glow is enabled by default for ${label}`, initial, s => {
        assert.equal(s.api.getSettings().blockExecutionGlow, true);
        s.attach(s.visible);
        s.run();
        s.runtime._updateGlows();
        assert.equal(s.visible.top.isGlowingStack_, true);
    });
}

scenario('the choice is saved in localStorage and restored on the next load', {}, s => {
    s.api.setSetting('blockExecutionGlow', false);
    assert.equal(JSON.parse(s.storage.get('gandi3.settings')).blockExecutionGlow, false);
    const reloaded = load();
    assert.equal(reloaded.getSettings().blockExecutionGlow, false);
    const other = new Runtime();
    const unbind = reloaded.bindExecutionGlowRuntime(other);
    assert.equal(other.executionGlowEnabled, false);
    unbind();
    other.dispose();

    s.api.setSetting('blockExecutionGlow', true);
    assert.equal(load().getSettings().blockExecutionGlow, true);
});

scenario('turning off immediately clears visible and parked script and block glows', {}, s => {
    s.attach(s.visible);
    const park = s.attach(s.parked);
    s.run();
    s.runtime._updateGlows();
    s.runtime.glowBlock('child', true);
    assert.equal(s.visible.top.svg.hasAttribute('filter'), true);
    assert.equal(s.parked.top.svg.hasAttribute('filter'), true);
    assert.equal(s.visible.child.isGlowingBlock_, true);
    assert.equal(s.parked.child.isGlowingBlock_, true);
    park();
    s.visible.search.setGlowBlock(true); // Search navigation has its own highlight.

    s.api.setSetting('blockExecutionGlow', false);
    for (const ws of [s.visible, s.parked]) {
        assert.equal(ws.top.isGlowingStack_, false);
        assert.equal(ws.top.svg.hasAttribute('filter'), false);
        assert.equal(ws.child.isGlowingBlock_, false);
    }
    assert.equal(s.visible.search.isGlowingBlock_, true);

    // Re-enabling restores the visible workspace without waiting for another frame.
    s.api.setSetting('blockExecutionGlow', true);
    assert.equal(s.visible.top.isGlowingStack_, true);
    assert.equal(s.parked.top.isGlowingStack_, false);
    s.api.syncStackGlow(s.parked, s.runtime, s.target);
    assert.equal(s.parked.top.isGlowingStack_, true);
});

scenario('disabled glow skips runtime tracking and workspace events', {}, s => {
    s.attach(s.visible);
    s.run();
    s.runtime._updateGlows();
    s.api.setSetting('blockExecutionGlow', false);
    s.emitted.length = 0;

    const collect = s.runtime._collectGlows;
    let collections = 0;
    s.runtime._collectGlows = function (...args) {
        collections++;
        return collect.apply(this, args);
    };
    const threads = s.runtime.threads;
    s.runtime.threads = [];
    let targetLookups = 0;
    const glowTargets = s.runtime._glowTargetsNow;
    s.runtime._glowTargetsNow = function (...args) {
        targetLookups++;
        return glowTargets.apply(this, args);
    };
    s.runtime.sequencer.stepThreads();
    assert.equal(targetLookups, 0);
    assert.equal(s.runtime._glowCandidates.valid, false);

    s.runtime.threads = threads;
    s.runtime._updateGlows();
    s.runtime.glowScript('top', true);
    s.runtime.glowBlock('child', true);
    assert.equal(collections, 0);
    assert.deepEqual(s.emitted, []);

    const lookups = s.visible.lookups;
    const writes = s.visible.writes;
    for (const event of events) {
        s.api.applyExecutionGlowEvent(s.visible, event, {id: 'top'});
    }
    assert.equal(s.visible.lookups, lookups);
    assert.equal(s.visible.writes, writes);

    // A workspace restored while disabled does not light up again.
    s.parked.top.setGlowStack(true);
    s.api.syncStackGlow(s.parked, s.runtime, s.target);
    assert.equal(s.parked.top.isGlowingStack_, false);

    s.api.setSetting('blockExecutionGlow', true);
    s.runtime.threads = [];
    s.runtime.sequencer.stepThreads();
    assert.equal(targetLookups, 1);
    assert.equal(s.runtime._glowCandidates.valid, true);
    s.runtime.threads = threads;
    s.runtime._glowCandidates.valid = false;
    s.runtime._updateGlows();
    assert.equal(s.visible.top.isGlowingStack_, true);
});

scenario('multiple threads running the same script announce and draw its glow once', {}, s => {
    s.attach(s.visible);
    for (const count of [3, 12]) {
        s.emitted.length = 0;
        s.run(count);
        const before = s.visible.writes;
        s.runtime._updateGlows();
        s.runtime._updateGlows();
        assert.deepEqual(s.emitted, [['SCRIPT_GLOW_ON', 'top']]);
        s.api.applyExecutionGlowEvent(s.visible, 'SCRIPT_GLOW_ON', {id: 'top'});
        s.api.applyExecutionGlowEvent(s.visible, 'BLOCK_GLOW_ON', {id: 'child'});
        s.api.applyExecutionGlowEvent(s.visible, 'BLOCK_GLOW_ON', {id: 'child'});
        assert.equal(s.visible.writes, before + 2);
        s.runtime.glowBlock('child', false);

        s.runtime.threads = [];
        s.runtime._updateGlows();
        assert.deepEqual(s.emitted.filter(([event]) => event.startsWith('SCRIPT_')), [
            ['SCRIPT_GLOW_ON', 'top'], ['SCRIPT_GLOW_OFF', 'top']
        ]);
        assert.equal(s.visible.top.isGlowingStack_, false);
    }
});
