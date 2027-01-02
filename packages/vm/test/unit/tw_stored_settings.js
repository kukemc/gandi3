const tap = require('tap');
const path = require('path');
const ExtendedJSON = require('@turbowarp/json');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const makeTestStorage = require('../fixtures/make-test-storage');
const VirtualMachine = require('../../src/virtual-machine');

const test = tap.test;

const makeVM = () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    return vm;
};

for (const file of ['empty-comment.sb3', 'no-comment.sb3']) {
    test(`serializes and deserializes settings (${file})`, t => {
        const project = readFileToBuffer(path.resolve(__dirname, `../fixtures/tw-stored-settings/${file}`));
        const vm = makeVM();
        vm.loadProject(project).then(() => {
            vm.setFramerate(45);
            t.equal(vm.runtime.rendererPreference, 'webgpu');
            vm.runtime.setRendererPreference('webgl');
            vm.setTurboMode(true);
            vm.setInterpolation(true);
            vm.setRuntimeOptions({
                maxClones: Infinity,
                // 围栏默认是关的，这里特意开着 —— 非默认值才真的要写进作品再读回来
                fencing: true
            });
            vm.setStageSize(100, 101);
            vm.storeProjectOptions();

            const newVM = makeVM();
            newVM.loadProject(vm.toJSON())
                .then(() => {
                    t.equal(newVM.runtime.framerate, vm.runtime.framerate);
                    t.equal(newVM.runtime.rendererPreference, 'webgl');
                    newVM.runtime.setRendererPreference('unknown');
                    t.equal(newVM.runtime.rendererPreference, 'webgpu');
                    t.notOk('rendererPreference' in newVM.runtime.generateDifferingProjectOptions());
                    t.equal(newVM.runtime.turboMode, vm.runtime.turboMode);
                    t.same(newVM.runtime.runtimeOptions, vm.runtime.runtimeOptions);
                    t.equal(newVM.runtime.interpolationEnabled, vm.runtime.interpolationEnabled);
                    t.equal(newVM.runtime.stageWidth, vm.runtime.stageWidth);
                    t.equal(newVM.runtime.stageHeight, vm.runtime.stageHeight);
                    t.end();
                });
        });
    });
}

test('Reuses comment if it already exists', t => {
    const project = readFileToBuffer(path.resolve(__dirname, `../fixtures/tw-stored-settings/empty-comment.sb3`));
    const vm = makeVM();
    vm.loadProject(project)
        .then(() => {
            t.equal(Object.keys(vm.runtime.getTargetForStage().comments).length, 1);
            vm.setFramerate(99);
            vm.storeProjectOptions();
            t.equal(Object.keys(vm.runtime.getTargetForStage().comments).length, 1);
            t.end();
        });
});

test('Storing settings emits workspace update only when stage open', t => {
    const project = readFileToBuffer(path.resolve(__dirname, `../fixtures/tw-stored-settings/sprite.sb3`));
    const vm = makeVM();
    vm.loadProject(project)
        .then(() => {
            let didFireUpdate = false;
            vm.on('workspaceUpdate', () => {
                didFireUpdate = true;
            });
            vm.storeProjectOptions();
            t.equal(didFireUpdate, false);
            vm.setEditingTarget(vm.runtime.getTargetForStage().id);
            vm.storeProjectOptions();
            t.equal(didFireUpdate, true);
            t.end();
        });
});

test('Storing settings emits project changed', t => {
    const project = readFileToBuffer(path.resolve(__dirname, `../fixtures/tw-stored-settings/sprite.sb3`));
    const vm = makeVM();
    vm.loadProject(project)
        .then(() => {
            t.plan(1);
            vm.on('PROJECT_CHANGED', () => {
                t.pass();
            });
            vm.storeProjectOptions();
            t.end();
        });
});

test('Stored turbo mode emits event on VM', async t => {
    const vm = makeVM();
    const project = readFileToBuffer(path.resolve(__dirname, '../fixtures/tw-stored-settings/turbo-mode.sb3'));
    t.plan(1);
    vm.on('TURBO_MODE_ON', () => {
        t.pass('emitted TURBO_MODE_ON');
    });
    await vm.loadProject(project);
    t.end();
});

test('老作品里存的 miscLimits 不会被带回来', t => {
    const project = readFileToBuffer(path.resolve(__dirname, '../fixtures/tw-stored-settings/no-comment.sb3'));
    const vm = makeVM();
    vm.loadProject(project).then(() => {
        const stage = vm.runtime.getTargetForStage();
        const config = '{"framerate":45,"runtimeOptions":{"maxClones":42,"miscLimits":true}} // _twconfig_';
        stage.createComment('legacy-config', null, ['Configuration', config].join('\n'),
            0, 0, 200, 200, false);
        vm.runtime.parseProjectOptions();

        t.notOk(
            Object.prototype.hasOwnProperty.call(vm.runtime.runtimeOptions, 'miscLimits'),
            '杂项限制那一项已经取消，老作品里存着也不再生效'
        );
        t.equal(vm.runtime.runtimeOptions.maxClones, 42, '同一条注释里的其它设置照常读进来');
        t.equal(vm.runtime.frameLoop.framerate, 45);
        t.end();
    });
});

test('GANDI-947: 帧率设成 30 也会写进配置注释', async t => {
    const project = readFileToBuffer(path.resolve(__dirname, '../fixtures/tw-stored-settings/no-comment.sb3'));
    const vm = makeVM();
    await vm.loadProject(project);
    vm.setFramerate(60);
    vm.setFramerate(30);
    vm.storeProjectOptions();
    const comment = vm.runtime.findProjectOptionsComment();
    t.ok(comment, '保存后有配置注释');
    t.match(comment.text, /"framerate":30/, '30 帧被写明，不再因为等于存储默认值而省略');

    // 打开路径如果还停在上一个作品的 60（从电脑打开以前不会先回到 30），也要读回 30
    const saved = vm.toJSON();
    const next = makeVM();
    next.setFramerate(60);
    await next.loadProject(saved);
    t.equal(next.runtime.frameLoop.framerate, 30);
    t.end();
});

test('作品设置全部显式写进配置注释，重启后逐项恢复', async t => {
    const project = readFileToBuffer(path.resolve(__dirname, '../fixtures/tw-stored-settings/no-comment.sb3'));
    const vm = makeVM();
    await vm.loadProject(project);
    vm.setFramerate(60);
    vm.setRuntimeOptions({maxClones: Infinity, fencing: true});
    vm.setInterpolation(true);
    vm.runtime.setEnhancedBlocks(true);
    vm.setTurboMode(true);
    vm.setCompilerOptions({enabled: true});
    vm.runtime._headlessHq = true;
    vm.storeProjectOptions();

    const comment = vm.runtime.findProjectOptionsComment();
    t.ok(comment, '保存后有配置注释');
    const line = comment.text.split('\n').find(i => i.endsWith(' // _twconfig_'));
    const parsed = ExtendedJSON.parse(line.replace(' // _twconfig_', ''));
    for (const key of ['framerate', 'compiled', 'turbo', 'interpolation', 'enhancedBlocks', 'hq', 'width', 'height']) {
        t.ok(Object.prototype.hasOwnProperty.call(parsed, key), `写明 ${key}`);
    }
    t.ok(parsed.runtimeOptions && Object.prototype.hasOwnProperty.call(parsed.runtimeOptions, 'maxClones'), '写明 maxClones');
    t.ok(Object.prototype.hasOwnProperty.call(parsed.runtimeOptions, 'fencing'), '写明 fencing');

    const next = makeVM();
    await next.loadProject(vm.toJSON());
    t.equal(next.runtime.frameLoop.framerate, 60);
    t.equal(next.runtime.runtimeOptions.maxClones, Infinity);
    t.equal(next.runtime.runtimeOptions.fencing, true);
    t.equal(next.runtime.interpolationEnabled, true);
    t.equal(next.runtime.enhancedBlocks, true);
    t.equal(next.runtime.turboMode, true);
    t.equal(next.runtime.compilerOptions.enabled, true);
    t.equal(Boolean(next.runtime._headlessHq), true);
    t.end();
});

test('老作品省略的设置项在保存时补全，避免重启后丢失', async t => {
    const project = readFileToBuffer(path.resolve(__dirname, '../fixtures/tw-stored-settings/no-comment.sb3'));
    const vm = makeVM();
    await vm.loadProject(project);
    const stage = vm.runtime.getTargetForStage();
    stage.comments['legacy'] = {
        text: ['Configuration', '{"framerate":60,"compiled":true,"width":640} // _twconfig_'].join('\n')
    };
    vm.runtime.parseProjectOptions();
    t.equal(vm.runtime.frameLoop.framerate, 60);
    t.equal(vm.runtime.compilerOptions.enabled, true);
    vm.storeProjectOptions();

    const comment = vm.runtime.findProjectOptionsComment();
    const line = comment.text.split('\n').find(i => i.endsWith(' // _twconfig_'));
    const parsed = ExtendedJSON.parse(line.replace(' // _twconfig_', ''));
    for (const key of ['framerate', 'compiled', 'turbo', 'interpolation', 'enhancedBlocks', 'hq', 'width', 'height']) {
        t.ok(Object.prototype.hasOwnProperty.call(parsed, key), `补全 ${key}`);
    }
    t.ok(parsed.runtimeOptions && Object.prototype.hasOwnProperty.call(parsed.runtimeOptions, 'maxClones'), '补全 maxClones');
    t.end();
});
