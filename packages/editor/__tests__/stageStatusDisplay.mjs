// GANDI-909: the stage keeps showing a scene after that scene is stopped.
// Run: node --test __tests__/stageStatusDisplay.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const vmRequire = createRequire(path.join(root, '../vm/package.json'));

let drawable = 0;

test('stage indicators describe the displayed scene before and after a remote stop', async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', {url: 'http://localhost'});
    for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle']) {
        Object.defineProperty(globalThis, key, {value: dom.window[key], configurable: true, writable: true});
    }
    globalThis.CSS = {escape: value => value};
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(dom.window.document, 'hidden', {value: true, configurable: true});
    Object.defineProperty(dom.window.document, 'visibilityState', {value: 'visible', configurable: true});

    const makeTestVM = vmRequire('./test/fixtures/make-test-vm');
    const vm = makeTestVM();
    await vm.loadProject(fs.readFileSync(path.join(root, '../vm/test/fixtures/default.sb3')));
    const runtime = vm.runtime;
    const scenes = runtime.scenes;
    const sceneA = scenes.currentId;
    const sprite = runtime.targets.find(target => !target.isStage);
    const costume = JSON.parse(JSON.stringify(sprite.getCostumes()[0]));
    delete costume.asset;
    delete costume.skinId;
    const known = new Map();
    scenes.allOriginalTargets().forEach(target => {
        target.sprite.costumes.concat(target.sprite.sounds).forEach(item => {
            if (item.asset) known.set(item.asset.assetId, item.asset);
        });
    });
    runtime.storage.load = (assetType, md5) => Promise.resolve(known.get(md5) || null);

    const block = (target, id, opcode, extra = {}) => target.blocks.createBlock(Object.assign({
        id, opcode, inputs: {}, fields: {}, next: null, parent: null, shadow: false, topLevel: false
    }, extra));
    block(sprite, 'loop', 'control_forever', {parent: 'hat'});
    block(sprite, 'hat', 'event_whenflagclicked', {next: 'loop', topLevel: true});
    sprite.blocks.resetCache();

    await vm.addSprite(JSON.stringify({
        isStage: false, name: '#modules/工具', variables: {}, lists: {}, broadcasts: {},
        blocks: {}, comments: {}, currentCostume: 0, costumes: [costume], sounds: [],
        volume: 100, visible: false, x: 0, y: 0, size: 100, direction: 90,
        draggable: false, rotationStyle: 'all around'
    }));
    const module = runtime.targets.find(target => target.getName() === '#modules/工具');
    assert.ok(module && module.isModule);
    block(module, 'module-loop', 'control_forever', {parent: 'module-hat'});
    block(module, 'module-hat', 'event_whenflagclicked', {next: 'module-loop', topLevel: true});
    module.blocks.resetCache();

    runtime.renderer = new Proxy({}, {
        get: (_, key) => {
            if (key === 'createDrawable') return () => ++drawable;
            if (key === 'getFencedPositionOfDrawable') return (_, position) => position;
            if (key === 'getCurrentSkinSize') return () => [0, 0];
            if (key === 'then') return undefined;
            return () => undefined;
        }
    });
    runtime.targets.forEach(target => target.attachToStage());

    const stage = Object.assign({}, JSON.parse(vm.toJSON()).targets.find(target => target.isStage),
        {variables: {}, lists: {}, broadcasts: {}});
    const sceneB = await vm.addScene('场景2', stage);
    vm.switchScene(sceneB);

    globalThis.__stageStatus = {
        engine: {vm, isPaused: () => false},
        menus: {}
    };
    const actions = [
        'addScene', 'deleteScene', 'duplicateScene', 'editScene', 'exportScene', 'importScene',
        'loadScene', 'moveScene', 'pauseScene', 'renameScene', 'reorderScene', 'resumeScene',
        'runFromScene', 'setEntryScene', 'showSceneOnly', 'startSceneInBackground',
        'unloadIdleScenes', 'unloadScene', 'followStage', 'switchScene'
    ];
    const stubs = {
        '@/vm/engine': 'export const engine=globalThis.__stageStatus.engine;',
        '@/i18n': 'export const t=(s,p={})=>s.replace(/\\{(\\w+)\\}/g,(_,k)=>p[k]??"{"+k+"}");export const tm=s=>s;',
        '@/ui/NameDialog': 'export default function NameDialog(){return null;}',
        '@/ui/ContextMenu': 'export default function ContextMenu({menu}){globalThis.__stageStatus.menus[menu.scope||"switcher"]=menu.items;return null;}',
        '@/dock/DockContext': 'export const useDock=()=>null;',
        '@/ui/navIcons': 'export const navIcons={scenes:null,};',
        './managePanel': 'export const openScenesPanel=()=>{};export const useSceneManageButton=()=>{};',
        './thumbnails': 'export const refreshCurrentThumbnail=()=>{};export const useThumbnail=()=>null;',
        './scenes': actions.map(name => 'export const ' + name + '=()=>{};').join('') +
            'export const sceneLabel=name=>name;export const supportsUnload=()=>true;' +
            'export const stopScene=id=>globalThis.__stageStatus.engine.vm.stopScene(id);'
    };
    const result = await build({
        stdin: {
            contents: "export {default as ScenesPanel} from './src/scenes/ScenesPanel';export {default as SceneSwitcher} from './src/scenes/SceneSwitcher';export {getScenesSnapshot} from './src/scenes/useScenes';",
            resolveDir: root, loader: 'tsx'
        },
        bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
        jsx: 'automatic',
        external: ['react', 'react/jsx-runtime'],
        plugins: [{
            name: 'editor-boundaries',
            setup(b) {
                b.onResolve({filter: /\.css$/}, a => ({path: a.path, namespace: 'css'}));
                b.onLoad({filter: /.*/, namespace: 'css'}, () => ({contents: '', loader: 'js'}));
                b.onResolve({filter: /.*/}, a => a.path === './engine' ? {path: '@/vm/engine', namespace: 'stub'} : a.path in stubs ? {path: a.path, namespace: 'stub'} : undefined);
                b.onLoad({filter: /.*/, namespace: 'stub'}, a => ({contents: stubs[a.path], loader: 'js'}));
            }
        }]
    });
    const mod = {exports: {}};
    new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, mod, mod.exports);
    const {ScenesPanel, SceneSwitcher, getScenesSnapshot} = mod.exports;
    const React = require('react');
    const {createRoot} = require('react-dom/client');
    const container = document.getElementById('root');
    const view = createRoot(container);
    const act = React.act;

    const card = id => [...container.querySelectorAll('[data-scene-id]')].find(el => el.dataset.sceneId === id);
    const title = selector => container.querySelector(selector)?.getAttribute('title');
    const checkDisplayed = status => {
        assert.equal(scenes.currentId, sceneA);
        assert.equal(scenes.editingId, sceneB);
        assert.equal(card(sceneA).dataset.sceneStatus, status);
        assert.equal(container.querySelector('.sc-proc-follow').textContent, '舞台：主场景');
        assert.equal(title('.sc-proc-follow'), '舞台正在显示「主场景」，编辑器位于其他场景');
        assert.equal(title('.scene-switcher-stage'), '舞台正在显示「主场景」，当前编辑「场景2」。点击切换到该场景。');
        assert.equal(card(sceneA).querySelector('.sc-role').getAttribute('title'), '舞台正在显示此场景');
    };

    try {
        await act(async () => {
            view.render(React.createElement(React.Fragment, null,
                React.createElement(SceneSwitcher), React.createElement(ScenesPanel)));
        });
        await act(async () => {
            vm.greenFlag();
            runtime._step();
            runtime._step();
            await new Promise(resolve => setTimeout(resolve, 250));
        });
        checkDisplayed('running');
        assert.match(container.querySelector('.sc-running').textContent, /运行中/);
        assert.match(container.querySelector('.sc-proc-nums').textContent, /正在运行 1/);

        await act(async () => {
            card(sceneA).dispatchEvent(new dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
        });
        const findStop = items => {
            for (const item of items || []) {
                if (item.label === '停止') return item;
                const nested = findStop(item.children);
                if (nested) return nested;
            }
            return null;
        };
        const stop = findStop(globalThis.__stageStatus.menus['scene.manager']);
        assert.ok(stop, 'the context menu contains the scene stop action');
        assert.equal(stop.disabled, false);
        const runStop = stop.onClick;
        assert.equal(typeof runStop, 'function');
        await act(async () => {
            runStop();
            runtime._step();
        });
        checkDisplayed('ready');
        assert.match(container.querySelector('.sc-proc-nums').textContent, /正在运行 0 · 线程 0/);
        assert.equal(container.querySelector('.sc-running'), null);
        assert.ok(runtime.threads.some(thread => thread.target === module && thread.status !== 4),
            'stopping one scene preserves independent module scripts');
        assert.equal(getScenesSnapshot().currentId, sceneA);

        await act(async () => {
            container.querySelector('.scene-switcher > button').click();
        });
        const hints = (globalThis.__stageStatus.menus.switcher || []).map(item => item.hint);
        assert.ok(hints.includes('舞台显示'));
        assert.ok(!hints.includes('舞台运行中'));

        await act(async () => { vm.switchScene(sceneA); });
        assert.equal(container.querySelector('.sc-proc-follow'), null);
        assert.equal(container.querySelector('.scene-switcher-stage'), null);
        assert.equal(card(sceneA).querySelector('.sc-role').getAttribute('title'), '正在编辑此场景，舞台同时显示该场景');

        await act(async () => {
            vm.switchScene(sceneB);
            vm.greenFlag();
            runtime._step();
            runtime._step();
            runtime.stopAll();
            runtime._step();
            await new Promise(resolve => setTimeout(resolve, 250));
        });
        checkDisplayed('ready');
        assert.match(container.querySelector('.sc-proc-nums').textContent, /正在运行 0/);
    } finally {
        await act(async () => view.unmount());
        vm.quit();
        dom.window.close();
    }
});
