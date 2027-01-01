/**
 * Precompiled release with several scenes.
 *   - scripts on a sprite of the entry scene and on a sprite of a second scene (same sprite name in both)
 *   - the second scene stays dormant until the project switches to it
 *   - a scene-private variable would be a different object per scene: both scenes use a global one here
 * The released player holds no block, and must behave like the original in both scenes.
 * A project that unloads scenes is refused at export (an unloaded scene is rebuilt from a snapshot, and a
 * snapshot of a released project would have nothing to rebuild its scripts from).
 */
const {test} = require('tap');
const VirtualMachine = require('../../src/virtual-machine');
const makeTestStorage = require('../fixtures/make-test-storage');
const {trustRelease, trustAnything} = require('../fixtures/trust-compiled-programs');

if (typeof global.document === 'undefined') global.document = {hidden: true};

const hat = (opcode, next, fields = {}, inputs = {}) =>
    ({opcode, next, parent: null, inputs, fields, shadow: false, topLevel: true, x: 0, y: 0});
const logBlock = (parent, text) => ({opcode: 'data_addtolist', next: null, parent, inputs: {ITEM: [1, [10, text]]},
    fields: {LIST: ['log', 'LST']}, shadow: false, topLevel: false});
const sprite = (name, id, blocks, layerOrder) => ({
    isStage: false, name, id, variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [], sounds: [],
    volume: 100, layerOrder, visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around', blocks
});
const stage = (id, extra = {}) => ({
    isStage: true, name: 'Stage', id, variables: {}, lists: {LST: ['log', []]}, broadcasts: {B_GO: 'go'}, blocks: {}, comments: {},
    currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 0, ...extra
});

/**
 * Entry scene (A): Player(A) -- when flag clicked -> "A:flag";  when I receive "go" -> "A:go"
 * Scene B:         Player(B) -- when I receive "go" -> "B:go"          (same sprite name, other scene)
 */
const build = () => ({
    targets: [
        stage('stageA'),
        sprite('Player', 'playerA', {
            f: hat('event_whenflagclicked', 'fl'), fl: logBlock('f', 'A:flag'),
            g: hat('event_whenbroadcastreceived', 'gl', {BROADCAST_OPTION: ['go', 'B_GO']}), gl: logBlock('g', 'A:go')
        }, 1)
    ],
    scenes: [
        {id: 'sceneA', name: 'A'},
        {id: 'sceneB', name: 'B', targets: [
            stage('stageB', {lists: {}, broadcasts: {}}),
            sprite('Player', 'playerB', {g: hat('event_whenbroadcastreceived', 'gl', {BROADCAST_OPTION: ['go', 'B_GO']}), gl: logBlock('g', 'B:go')}, 1)
        ]}
    ],
    entryScene: 'sceneA', currentScene: 'sceneA',
    monitors: [], extensions: ['gandiScene'], meta: {semver: '3.0.0', vm: '0.2.0', agent: '', gandiScenes: 1}
});

const frames = async (vm, n = 20) => {
    for (let i = 0; i < n; i++) {
        vm.runtime._step();
        await new Promise(resolve => setImmediate(resolve));
    }
};
const logOf = vm => vm.runtime.getTargetForStage().lookupVariableByNameAndType('log', 'list').value.slice();
const originals = vm => vm.runtime.scenes.allOriginalTargets();
const blockCount = vm => originals(vm).reduce((n, t) => n + Object.keys(t.blocks._blocks).length, 0);

const load = async (json, {player = false, revision} = {}) => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    if (player) { vm.setIsPlayerOnly(true); trustRelease(vm, json); }
    else vm.setCompilerOptions({enabled: true});
    if (revision) vm.runtime.vmRevision = revision;
    await vm.loadProject(typeof json === 'string' ? json : JSON.stringify(json));
    return vm;
};

// The broadcast goes out in scene A's frame; scene B only receives it once it is in the field (switched to).
const drive = async vm => {
    vm.greenFlag();
    await frames(vm);
    const afterFlag = logOf(vm);
    vm.runtime.startHats('event_whenbroadcastreceived', {BROADCAST_OPTION: 'go'});
    await frames(vm, 5);
    const afterGoInA = logOf(vm);
    vm.switchScene('sceneB');
    await frames(vm, 5);
    vm.runtime.startHats('event_whenbroadcastreceived', {BROADCAST_OPTION: 'go'});
    await frames(vm, 5);
    return {afterFlag, afterGoInA, afterGoInB: logOf(vm)};
};

test('two scenes with a same-named sprite behave the same in a released player', {timeout: 90000}, async t => {
    const original = await load(build());
    const releaseJson = original.toCompiledJSON();
    const released = JSON.parse(releaseJson);
    t.ok(released.gandiCompiledProgram, 'program written');
    const everyTarget = [...released.targets, ...released.scenes.flatMap(s => s.targets || [])];
    t.equal(everyTarget.length, 4, 'four targets across both scenes');
    for (const target of everyTarget) t.equal(Object.keys(target.blocks).length, 0, `${target.name}#${target.id}: no blocks`);
    const programTargets = released.gandiCompiledProgram.targets;
    t.same(programTargets.map(x => x.id).sort(), ['playerA', 'playerB', 'stageA', 'stageB'], 'the program names targets by id');
    const expected = await drive(original);
    t.comment(`original: ${JSON.stringify(expected)}`);
    t.same(expected.afterFlag, ['A:flag'], 'original: flag ran in scene A only');
    t.same(expected.afterGoInA, ['A:flag', 'A:go'], 'original: the broadcast reached scene A\'s Player only');
    t.same(expected.afterGoInB, ['A:flag', 'A:go', 'B:go'], 'original: once in the field, scene B\'s Player got it');
    original.quit();

    const player = await load(releaseJson, {player: true});
    t.equal(blockCount(player), 0, 'the player holds no block');
    const got = await drive(player);
    t.comment(`player:   ${JSON.stringify(got)}`);
    t.same(got, expected, 'the released player produced the same log in both scenes');
    t.equal(blockCount(player), 0, 'still no block after running');
    player.quit();
});

test('发布包去掉积木和注释后保留播放设置和各场景的按键提示', async t => {
    const project = build();
    const keys = key => hat('event_whenkeypressed', null, {KEY_OPTION: [key, null]});
    project.targets[1].blocks.keyA = keys('space');
    project.scenes[1].targets[1].blocks.keyB = keys('a');
    const original = await load(project);
    original.setFramerate(60);
    original.setStageSize(832, 468);
    original.setTurboMode(true);
    original.setInterpolation(true);
    original.runtime.interpolationFolders = {UI: 'off'};
    original.runtime.setEnhancedBlocks(true);
    original.runtime.setRendererPreference('webgl');
    original.setRuntimeOptions({maxClones: Infinity, fencing: true, hatsConcurrency: 4});
    original.storeProjectOptions();
    const release = JSON.parse(original.toCompiledJSON());
    t.same(release.targets[0].comments, {}, '不保留配置注释');
    t.ok(original.runtime.findProjectOptionsComment(), '原作仍可编辑');
    original.quit();

    const player = await load(release, {player: true});
    const rt = player.runtime;
    t.equal(rt.frameLoop.framerate, 60);
    t.equal(rt.frameLoop.interpolation, true);
    t.equal(rt.turboMode, true);
    t.equal(rt.enhancedBlocks, true);
    t.equal(rt.rendererPreference, 'webgl');
    t.same(rt.interpolationFolders, {UI: 'off'});
    t.same([rt.stageWidth, rt.stageHeight], [832, 468]);
    t.same(rt.runtimeOptions, {maxClones: Infinity, fencing: true, hatsConcurrency: 4});
    t.same(player.getMonitoredKeys(), ['space']);
    player.switchScene('sceneB');
    t.same(player.getMonitoredKeys(), ['a']);
    player.greenFlag();
    t.same(player.getMonitoredKeys(), ['space']);

    await player.loadProject(JSON.stringify(build()));
    t.equal(rt.frameLoop.framerate, 30, '换普通作品后恢复宿主初始值');
    t.equal(rt.rendererPreference, 'webgpu', '旧作品默认优先 WebGPU');
    t.notOk(rt.interpolationEnabled);
    t.notOk(rt.turboMode);
    t.notOk(rt._compiledProgramInstalled);
    t.same(rt.interpolationFolders, {});
    t.same(player.getMonitoredKeys(), []);
    player.setCompilerOptions({enabled: false});
    t.notOk(rt.compilerOptions.enabled);
    player.quit();
});

test('预编译保留跟随屏幕刷新、无头编译的高清画笔，兼容没有播放设置的旧包', async t => {
    const project = build();
    project.targets[0].comments.settings = {
        blockId: null, x: 0, y: 0, width: 100, height: 100, minimized: true,
        text: '{"hq":true,"framerate":0} // _twconfig_'
    };
    const original = await load(project);
    const release = JSON.parse(original.toCompiledJSON());
    original.quit();
    const player = await load(release, {player: true});
    t.equal(player.runtime.frameLoop.framerate, 0);
    t.equal(player.runtime._generateAllProjectOptions().hq, true);
    release.gandiCompiledProgram.playback.framerate = -1;
    await t.rejects(player.loadProject(JSON.stringify(release)), {code: 'E_NOT_TRUSTED'});
    trustRelease(player, release);
    await t.rejects(player.loadProject(JSON.stringify(release)), {code: 'E_BAD_PROGRAM'});
    delete release.gandiCompiledProgram.playback;
    for (const target of release.gandiCompiledProgram.targets) delete target.monitoredKeys;
    trustRelease(player, release);
    await player.loadProject(JSON.stringify(release));
    t.equal(player.runtime.frameLoop.framerate, 30);
    t.same(await drive(player), {afterFlag: ['A:flag'], afterGoInA: ['A:flag', 'A:go'],
        afterGoInB: ['A:flag', 'A:go', 'B:go']});
    player.quit();
});

test('a project that can unload scenes is refused, with the reason', {timeout: 60000}, async t => {
    // 「当绿旗」之下接一块「卸载场景」：它藏在一个正常的脚本里，不能漏掉
    const json = build();
    const blocks = json.targets[1].blocks;
    blocks.fl.next = 'u';
    blocks.u = {opcode: 'gandiScene_unloadScene', next: null, parent: 'fl', inputs: {SCENE: [1, [10, 'B']]}, fields: {}, shadow: false, topLevel: false};
    const original = await load(json);
    t.throws(() => original.toCompiledJSON(), /cannot unload scenes/, 'unloading scenes cannot be released yet');
    try { original.toCompiledJSON(); } catch (error) {
        t.match(error.message, /Player \(scene A\)/, 'the message says which sprite and which scene');
        t.match(error.message, /gandiScene_unloadScene/, 'and which block');
    }
    original.quit();
});

test('more than one scene is no longer refused', {timeout: 60000}, async t => {
    const original = await load(build());
    t.doesNotThrow(() => original.toCompiledJSON(), 'two scenes export');
    original.quit();
});
