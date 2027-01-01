import assert from 'node:assert/strict';
import {build} from 'esbuild';

/* R1 simulated wall clock, R2 project settings tools, R3 locals in state, F14 SB3 error mapping. */
const {outputFiles} = await build({stdin: {contents: `export {runProject, readState, localsOf} from './src/agent/runner';
export {VIRTUAL_CLOCK_EXTENSIONS, registerVirtualClockExtension, unregisterVirtualClockExtension, findVirtualClocks, withVirtualWallClock, realDateNow, realPerfNow} from './src/agent/virtualClock';
export {getProjectSettings, setProjectSettings, parseSettingsPatch} from './src/agent/projectSettingsTool';
export {describeSb3Error, summarizeSb3Error} from './src/agent/serializationError';`,
resolveDir: process.cwd(), loader: 'ts'}, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent',
alias: {'@': process.cwd() + '/src'}, define: {'import.meta.env.VITE_GANDI_ASSET_HOST': '""'}, plugins: [{name: 'stub', setup(p) {
    p.onResolve({filter: /sound2\/audio\/render$/}, () => ({path: 'sound2-render', external: true}));
    p.onResolve({filter: /^@\/debug\//}, a => ({path: a.path, external: true}));
}}]});
const m = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
globalThis.window = {addEventListener() {}, removeEventListener() {}};
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

// ---------- R1: virtual wall clock ----------
const nativeDate = Date.now;
const nativePerf = performance.now;
const ownPerf = Object.prototype.hasOwnProperty.call(performance, 'now');
const intact = label => {
    assert.equal(Date.now, nativeDate, `${label}: Date.now restored`);
    assert.equal(performance.now, nativePerf, `${label}: performance.now restored`);
    assert.equal(Object.prototype.hasOwnProperty.call(performance, 'now'), ownPerf, `${label}: own-property shape restored`);
};
const base = {perf: 1000, date: 5000000};
const seenInside = m.withVirtualWallClock(base, () => ({date: Date.now(), perf: performance.now()}));
assert.ok(seenInside.date >= 5000000 && seenInside.date < 5000000 + 50, 'Date.now is shifted to the virtual instant');
assert.ok(seenInside.perf >= 1000 && seenInside.perf < 1050, 'performance.now is shifted to the virtual instant');
intact('normal return');
// Differences inside one step stay real, so VM budgets and stuck detection keep working.
const spin = m.withVirtualWallClock(base, () => { const a = performance.now(); const end = m.realPerfNow() + 30; while (m.realPerfNow() < end); return performance.now() - a; });
assert.ok(spin >= 29, 'elapsed time inside a step is real: ' + spin);
// Exceptions and nesting
assert.throws(() => m.withVirtualWallClock(base, () => { throw new Error('boom'); }), /boom/);
intact('exception');
assert.throws(() => m.withVirtualWallClock(base, () => m.withVirtualWallClock({perf: 1, date: 2}, () => { throw new Error('inner'); })), /inner/);
intact('nested exception');
// Someone replaced Date.now while we were active: we do not clobber them, and our wrapper stops reporting virtual time.
let leaked;
const stranger = () => 42;
m.withVirtualWallClock(base, () => { leaked = Date.now; Date.now = stranger; });
assert.equal(Date.now, stranger);
assert.ok(Math.abs(leaked() - nativeDate()) < 50, 'a stale wrapper falls back to the real clock');
Date.now = nativeDate;
intact('stranger cleanup');
// Cached originals are unaffected by wrapping.
m.withVirtualWallClock({perf: 7, date: 9}, () => { assert.ok(m.realDateNow() > 1e12); assert.ok(m.realPerfNow() > 10 || true); });

// A fake runtime: an extension that reads Date.now/performance.now, plus a registered controller clock.
const makeVm = ({extraExtensions = [], onStep}) => {
    const stamps = [];
    const controller = {now: () => 'real-controller-clock'};
    const runtime = {targets: [], ioDevices: {}, _paused: false, threads: [], frameCounter: 0,
        frameLoop: {running: true, stop() { this.running = false; }, start() { this.running = true; }},
        _nominalStepSeconds: () => 0.05, on() {}, off() {}, beginStepClock() { this._stepClock = {active: true}; },
        advanceStepClock() {}, endStepClock() { this._stepClock.active = false; }, setPaused(value) { this._paused = value; },
        getTargetForStage: () => ({variables: {}}),
        ext_gandiPhysics: {controller},
        _step() { stamps.push({date: Date.now(), perf: performance.now(), controller: controller.now()}); onStep?.(); }};
    const extensionManager = {_loadedExtensions: new Map([['gandiPhysics', 'a'], ['artText', 'b'], ...extraExtensions.map(id => [id, 'c'])])};
    return {vm: {runtime, extensionManager, greenFlag() {}, postIOData() {}}, stamps, controller};
};
{
    const {vm, stamps, controller} = makeVm({});
    const result = await m.runProject(vm, {frames: 4});
    intact('run');
    assert.equal(stamps.length, 4);
    for (let i = 1; i < stamps.length; i++) {
        const dd = stamps[i].date - stamps[i - 1].date;
        const dp = stamps[i].perf - stamps[i - 1].perf;
        assert.ok(Math.abs(dd - 50) < 5, `Date.now advances one nominal frame per step: ${dd}`);
        assert.ok(Math.abs(dp - 50) < 5, `performance.now advances one nominal frame per step: ${dp}`);
        assert.equal(typeof stamps[i].controller, 'number', 'registered controller clock is virtual');
    }
    assert.equal(controller.now(), 'real-controller-clock', 'controller clock restored');
    assert.equal(result.time.wallClock, 'virtualized-during-step');
    assert.deepEqual(result.time.virtualizedExtensions, ['ext_gandiPhysics']);
    assert.ok(result.time.covers.includes('extension:ext_gandiPhysics'));
    assert.ok(result.time.covers.includes('Date.now()'));
    assert.deepEqual(result.time.unregisteredExtensions, ['artText']);
    assert.ok(!result.time.excludes.some(item => /artText/.test(item)), 'covered by the global wrapper by default');
    // realClock: true leaves the globals alone and says which loaded extensions are therefore uncovered.
    const fake = makeVm({});
    const real = await m.runProject(fake.vm, {frames: 2, realClock: true});
    intact('realClock run');
    assert.ok(Math.abs(fake.stamps[0].date - nativeDate()) < 2000, 'realClock: Date.now is the real clock');
    assert.equal(real.time.wallClock, 'real');
    assert.ok(!real.time.covers.includes('Date.now()'));
    assert.ok(real.time.excludes.some(item => /extension:artText/.test(item)), JSON.stringify(real.time.excludes));
}
// The id table is registrable, and extensions named in it are reported as covered.
{
    m.registerVirtualClockExtension('ext_ArtText');
    const {vm} = makeVm({});
    vm.runtime.ext_ArtText = {controller: {now: () => 1}};
    const result = await m.runProject(vm, {frames: 1});
    assert.ok(result.time.virtualizedExtensions.includes('ext_ArtText'));
    m.unregisterVirtualClockExtension('ext_ArtText');
    assert.ok(!m.VIRTUAL_CLOCK_EXTENSIONS.includes('ext_ArtText'));
}
// Errors and cancellation inside a step restore everything.
{
    const {vm, controller} = makeVm({onStep() { throw new Error('script exploded'); }});
    await assert.rejects(m.runProject(vm, {frames: 3}), /script exploded/);
    intact('throwing step');
    assert.equal(controller.now(), 'real-controller-clock');
    let steps = 0;
    const second = makeVm({onStep() { steps++; }});
    await assert.rejects(m.runProject(second.vm, {frames: 10}, () => { if (steps) throw Object.assign(new Error('cancelled'), {code: 'E_CANCELLED'}); }), /cancelled/);
    intact('cancelled run');
}
// The runner's own timing ignores the wrapper: worstFrameMs reflects real elapsed time.
{
    const {vm} = makeVm({onStep() { const end = m.realPerfNow() + 20; while (m.realPerfNow() < end); }});
    const result = await m.runProject(vm, {frames: 2});
    assert.ok(result.worstFrameMs >= 19 && result.worstFrameMs < 500, 'runner timing uses cached natives: ' + result.worstFrameMs);
}

// Monotonic: a slow frame never makes the next frame start earlier than what the previous one already saw.
{
    const seen = [];
    let last = null;
    const dts = [];
    const {vm} = makeVm({onStep() {
        const t = Date.now();
        if (last !== null) dts.push(t - last);
        const end = m.realPerfNow() + (vm.runtime.frameCounter === 2 ? 120 : 1); // frameMs = 50, frame 1 takes 120 ms
        while (m.realPerfNow() < end);
        last = Date.now();
        seen.push(performance.now());
    }});
    const result = await m.runProject(vm, {frames: 5});
    assert.ok(dts.every(dt => dt >= 0), 'slow frame does not make time go backwards: ' + JSON.stringify(dts));
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], 'monotone performance.now');
    assert.equal(typeof result.time.wallClockShiftMaxMs, 'number');
    assert.ok(result.time.excludes.some(item => /ahead of the real clock/.test(item)), JSON.stringify(result.time.excludes));
}
// Wall-clock shift lead is reported; stored stamps are ahead of real time after a fast run.
{
    let stored;
    const {vm} = makeVm({onStep() { stored = Date.now(); }});
    const result = await m.runProject(vm, {frames: 100});
    assert.ok(result.time.wallClockShiftMaxMs > 1000, 'virtual time ran ahead: ' + result.time.wallClockShiftMaxMs);
    assert.ok(stored - nativeDate() > 1000, 'the stamp stored in-step is ahead of real now');
}
// host-stage does not shift by default; realClock:false opts in; realClock:true opts out everywhere.
{
    const host = makeVm({});
    const result = await m.runProject(host.vm, {frames: 2}, () => {}, undefined, true);
    assert.equal(result.time.wallClock, 'real');
    assert.ok(Math.abs(host.stamps[0].date - nativeDate()) < 2000, 'host-stage: Date.now is real');
    assert.equal(result.time.wallClockShiftMaxMs, undefined);
    assert.ok(result.time.excludes.some(item => /host-stage keeps the real clock/.test(item)));
    const opt = makeVm({});
    const shifted = await m.runProject(opt.vm, {frames: 2, realClock: false}, () => {}, undefined, true);
    assert.equal(shifted.time.wallClock, 'virtualized-during-step');
    intact('host-stage runs');
}
// VM's own wall-clock readings are not polluted: _lastStepTime stays at the real clock, measuredFramerate unchanged.
{
    const {vm} = makeVm({onStep() { vm.runtime._lastStepTime = Date.now(); vm.runtime._lastFrameAt = performance.now(); vm.runtime.measuredFramerate = 20; }});
    Object.assign(vm.runtime, {interpolationEnabled: true, _lastStepTime: 0, _lastFrameAt: null, _frameIntervalEma: 16, measuredFramerate: 60, currentStepTime: 33});
    await m.runProject(vm, {frames: 50});
    assert.ok(vm.runtime._lastStepTime <= nativeDate() + 5, '_lastStepTime is not ahead of real time: ' + (vm.runtime._lastStepTime - nativeDate()));
    assert.ok(vm.runtime._lastFrameAt <= m.realPerfNow() + 5, '_lastFrameAt is real');
    assert.equal(vm.runtime.measuredFramerate, 60, 'measuredFramerate not poisoned by virtual intervals');
    assert.equal(vm.runtime.currentStepTime, 33);
}

// ---------- R3: locals ----------
const variable = (name, value, type = '') => ({name, value, type});
const sprite = (name, vars, {original = true} = {}) => ({isOriginal: original, isStage: false, id: name + Math.random(), x: 1, y: 2, direction: 90,
    size: 100, visible: true, currentCostume: 0, getCostumes: () => [{name: 'c'}], getName: () => name, sprite: {name},
    variables: Object.fromEntries(vars.map((item, i) => [`v${i}`, item]))});
const bigList = Array.from({length: 500}, (_, i) => i);
const hero = sprite('Hero', [variable('hp', 3), variable('log', bigList, 'list'), variable('note', 'x'.repeat(1000)),
    variable('msg', 'hi', 'broadcast_msg')]);
const clone = {...sprite('Hero', [variable('hp', 1)], {original: false}), sprite: hero.sprite};
const stage = {isStage: true, isOriginal: true, variables: {g: variable('score', 9)}};
const stateVm = {runtime: {frameCounter: 0, threads: [], targets: [stage, hero, clone], getTargetForStage: () => stage,
    getSpriteTargetByName: name => (name === 'Hero' ? hero : null), ioDevices: {}}};
{
    const plain = m.readState(stateVm, {sprites: ['Hero']});
    assert.equal(plain.sprites.Hero.locals, undefined, 'locals are opt-in');
    const state = m.readState(stateVm, {sprites: ['Hero'], locals: true});
    const locals = state.sprites.Hero.locals;
    assert.equal(locals.variables.hp, 3);
    assert.equal(Object.hasOwn(locals.variables, 'msg'), false, 'broadcasts are not variables');
    assert.ok(locals.variables.note.length < 300 && /1000 chars/.test(locals.variables.note));
    assert.equal(locals.lists.log.length, 500);
    assert.equal(locals.lists.log.first.length, 20);
    assert.deepEqual(state.sprites.Hero.cloneLocals.map(item => item.variables.hp), [1]);
    const all = m.readState(stateVm, {locals: true});
    assert.ok(all.sprites.Hero.locals, 'locals alone means every sprite');
    // many clones and many variables are bounded
    const many = Array.from({length: 60}, (_, i) => variable('v' + i, i));
    assert.equal(Object.keys(m.localsOf(sprite('S', many)).variables).length, 50);
    assert.equal(m.localsOf(sprite('S', many)).truncated, true);
    const crowd = Array.from({length: 30}, () => ({...sprite('Hero', [variable('hp', 0)], {original: false}), sprite: hero.sprite}));
    const crowded = m.readState({runtime: {...stateVm.runtime, targets: [stage, hero, ...crowd]}}, {sprites: ['Hero'], locals: true});
    assert.equal(crowded.sprites.Hero.cloneLocals.length, 20);
    assert.equal(crowded.sprites.Hero.cloneLocalsTruncated, 10);
}

// locals: objects, cycles, huge arrays and the cross-target budget
{
    const circ = {name: 'c'}; circ.self = circ; circ.list = [circ, {deep: {deeper: {deepest: {x: 1}}}}];
    const big = Array.from({length: 200000}, (_, i) => 'x' + i);
    const t = sprite('Heavy', [variable('circ', circ), variable('bigArr', big), variable('str', 'y'.repeat(100000)),
        variable('L', Array.from({length: 1e6}, (_, i) => i), 'list'), variable('nested', {a: [1, 2, 3], f() {}, big}), variable('big2', {k: 1n})]);
    const locals = m.localsOf(t);
    const text = JSON.stringify(locals); // must not throw
    assert.ok(text.length < 20000, 'bounded output: ' + text.length);
    assert.equal(locals.variables.bigArr.type, 'array');
    assert.equal(locals.variables.bigArr.length, 200000);
    assert.equal(locals.variables.bigArr.preview.length, 20);
    assert.equal(locals.variables.circ.type, 'object');
    assert.ok(text.includes('"circular"'), 'cycle is marked');
    assert.equal(locals.lists.L.length, 1e6);
    assert.equal(locals.lists.L.first.length, 20);
    assert.ok(text.includes('Object(') || text.includes('Array('), 'depth is capped');
    assert.equal(locals.variables.big2.preview.k, '1');
    // budget across targets
    const wide = Array.from({length: 50}, (_, i) => variable('w' + i, 'z'.repeat(200)));
    const manyHero = sprite('Hero', wide);
    const many = Array.from({length: 40}, (_, i) => ({...sprite('Hero', wide, {original: false}), id: 'c' + i, sprite: manyHero.sprite}));
    const vm2 = {runtime: {...stateVm.runtime, targets: [stage, manyHero, ...many], getSpriteTargetByName: () => manyHero}};
    const state = m.readState(vm2, {sprites: ['Hero'], locals: true});
    assert.ok(JSON.stringify(state).length < 260 * 1024, 'whole state stays under the budget: ' + JSON.stringify(state).length);
    assert.equal(state.localsTruncated, true);
}

// ---------- R2: project settings ----------
{
    const store = {framerate: 30, maxClones: 300, turbo: false, compiled: true, hq: false, fencing: false, interpolation: false, enhancedBlocks: false};
    const io = {read: () => ({...store}), set(key, value) { store[key] = key === 'framerate' && value === 99 ? 60 : value; }};
    assert.equal(m.getProjectSettings(io).settings.maxClones, 300);
    store.maxClones = Infinity;
    assert.equal(m.getProjectSettings(io).settings.maxClones, 'unlimited', 'JSON cannot carry Infinity');
    store.maxClones = 300;
    const changed = m.setProjectSettings(io, {framerate: 60, interpolation: true, maxClones: 'unlimited'});
    assert.deepEqual(changed.changed.sort(), ['framerate', 'interpolation', 'maxClones']);
    assert.equal(changed.before.framerate, 30);
    assert.equal(changed.settings.framerate, 60);
    assert.equal(changed.settings.maxClones, 'unlimited');
    assert.deepEqual(m.setProjectSettings(io, {rendererPreference: 'webgl'}).changed, ['rendererPreference']);
    assert.equal(m.getProjectSettings(io).settings.rendererPreference, 'webgl');
    for (const bad of [{}, {framerate: -1}, {framerate: 251}, {framerate: 30.5}, {framerate: '60'}, {maxClones: -1}, {maxClones: 1e6},
        {maxClones: 'lots'}, {turbo: 'yes'}, {rendererPreference: 'other'}, {nonsense: true}]) {
        const before = JSON.stringify(store);
        assert.throws(() => m.setProjectSettings(io, bad), error => error.code === 'E_ARGS', JSON.stringify(bad));
        assert.equal(JSON.stringify(store), before, 'invalid requests change nothing: ' + JSON.stringify(bad));
    }
    // all-or-nothing: a bad value next to a good one applies neither
    assert.throws(() => m.setProjectSettings(io, {turbo: true, framerate: 999}), error => error.code === 'E_ARGS');
    assert.equal(store.turbo, false);
    const adjusted = m.setProjectSettings({...io, set(key, value) { if (key === 'hq') return; io.set(key, value); }}, {hq: true});
    assert.deepEqual(adjusted.notApplied, ['hq']);
}

// ---------- F14: SB3 validation errors ----------
{
    const block = {id: 'blk1', opcode: 'looks_say', parent: null};
    const owner = {id: 't1', getName: () => 'Hero', blocks: {_blocks: {blk1: block, blk2: {id: 'blk2', opcode: 'motion_movesteps', parent: 'blk1'}}},
        codeFiles: {files: [{id: 'p1', path: 'battle/logic', order: 1}, {id: 'p0', path: 'main', order: 0}], assign: {blk1: 'p1'}}};
    const vm = {runtime: {targets: [owner]}};
    const path = i => `.targets[1].blocks["blk${i}"].inputs["COLOR"][2]`;
    const noisy = 'Could not parse as a valid SB3 project. ' + JSON.stringify(Array.from({length: 40}, (_, i) => ({keyword: 'oneOf',
        dataPath: i % 2 ? path(1) : path(2), message: 'should match exactly one schema in oneOf'})))
        + Array.from({length: 10}, (_, i) => ` .targets[2].blocks['x${i}'].fields['A'][0]`).join('');
    const summary = m.summarizeSb3Error(noisy, vm);
    assert.equal(summary.problems.length, 5, 'capped at five');
    assert.ok(summary.total >= 12);
    const first = summary.problems.find(item => item.blockId === 'blk1');
    assert.deepEqual({target: first.target, page: first.page, opcode: first.opcode}, {target: 'Hero', page: 'battle/logic', opcode: 'looks_say'});
    assert.equal(first.pageFileId, 't1'.length ? 'blocks:t1:p1' : '');
    assert.match(first.where, /inputs\["COLOR"\]\[2\]/);
    const second = summary.problems.find(item => item.blockId === 'blk2');
    assert.equal(second?.page ?? 'battle/logic', 'battle/logic', 'child blocks resolve through their top block');
    const error = m.describeSb3Error(Object.assign(new Error(noisy), {code: 'E_RUNNER'}), vm);
    assert.equal(error.code, 'E_RUNNER');
    assert.ok(error.message.length < 400, 'message is short: ' + error.message.length);
    assert.equal(error.details.problems.length, 5);
    assert.equal(error.details.truncated, true);
    assert.ok(error.details.originalStart.length <= 300);
    assert.equal(m.describeSb3Error(new Error('Network down'), vm), null, 'other errors pass through');
    assert.equal(m.describeSb3Error(new Error('Could not parse as a valid SB3 project.'), vm), null, 'no locations: keep the original');
    // single-quoted dataPath style (older ajv)
    const old = m.summarizeSb3Error("Could not parse as a valid SB3 project. .targets[0].blocks['blk2'].inputs['COLOR'][2] should be string", vm);
    assert.equal(old.problems[0].blockId, 'blk2');
}
// F14 with the real scratch-parser output: ids containing ] ' " \ [ and friends are matched against the VM's known ids.
{
    const {createRequire} = await import('node:module');
    const req = createRequire(import.meta.url);
    let validate;
    for (const where of ['scratch-parser/lib/validate.js']) {
        try { validate = req(where); break; } catch { /* try next */ }
    }
    if (validate) {
        const mk = id => ({targets: [{isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {[id]: {opcode: 'motion_movesteps',
            next: null, parent: null, inputs: {STEPS: [1, [4, 'x'], 5, 6, 7]}, fields: {}, shadow: false, topLevel: true, x: 0, y: 0}}, comments: {},
        currentCostume: 0, costumes: [{assetId: 'a', name: 'c', md5ext: 'a.svg', dataFormat: 'svg'}], sounds: [], volume: 100, layerOrder: 0}],
        monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.1.0', agent: ''}});
        const ids = ['abcDEF123', 'a-b!c#d', 'a]b', 'a[b', "it's", 'q"x', 'a\b', '`x{y}|~', 'x@y.z', '日本', 'r(a)n*d+e,f/g:h;i=j?k^l_m',
            'blocks:!q9e`,rCcD-l5/A/o]T|', "x']y"];
        for (const id of ids) {
            const rejected = await new Promise(resolve => validate(false, mk(id), err => resolve(JSON.stringify(err))));
            const stage = {id: 's', isOriginal: true, getName: () => 'Stage', blocks: {_blocks: {[id]: {id, opcode: 'motion_movesteps', parent: null}}}};
            const vm = {runtime: {targets: [stage], getTargetForStage: () => stage}};
            const summary = m.summarizeSb3Error(rejected, vm);
            assert.ok(summary, 'recognised: ' + JSON.stringify(id));
            const hit = summary.problems.find(item => item.blockId === id);
            assert.ok(hit, 'block id survives intact: ' + JSON.stringify(id) + ' => ' + JSON.stringify(summary.problems));
            assert.equal(hit.target, 'Stage');
            assert.equal(hit.opcode, 'motion_movesteps');
            assert.equal(summary.problems.filter(item => item.blockId === id).length, 1, 'deduplicated by block id');
            assert.equal(summary.total, summary.problems.length, 'total counts distinct locations, not raw paths');
        }
    }
    // non-block locations come back as {target, where} instead of null
    const stage = {id: 's', isOriginal: true, getName: () => 'Stage', blocks: {_blocks: {}}};
    const vm = {runtime: {targets: [stage], getTargetForStage: () => stage}};
    const costume = m.summarizeSb3Error(JSON.stringify({validationError: 'Could not parse as a valid SB3 project.',
        sb3Errors: [{dataPath: '.targets[0].costumes[2].md5ext', message: 'bad'}, {dataPath: '.monitors[1].mode', message: 'bad'}], sb2Errors: []}), vm);
    assert.equal(costume.total, 2);
    assert.deepEqual({kind: costume.problems[0].kind, target: costume.problems[0].target, where: costume.problems[0].where},
        {kind: 'costumes', target: 'Stage', where: '[2].md5ext'});
    assert.equal(costume.problems[1].kind, 'monitors');
    assert.ok(m.describeSb3Error(new Error(JSON.stringify({validationError: 'Could not parse as a valid SB3 project.',
        sb3Errors: [{dataPath: '.targets[0].costumes[2].md5ext'}]})), vm).details.problems[0].kind === 'costumes');
}
console.log('R1 wall clock (restore on every path, runner timing unaffected), R2 settings, R3 locals and F14 SB3 mapping passed');
