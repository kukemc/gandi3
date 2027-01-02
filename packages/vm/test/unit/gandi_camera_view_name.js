const test = require('tap').test;
const fs = require('fs');
const path = require('path');
const vmModule = require('vm');
const makeTestVM = require('../fixtures/make-test-vm');
const GandiCamera = require('../../src/extensions/gandi_camera');
const {MAIN} = require('../../src/engine/camera/manager');

if (typeof global.document === 'undefined') global.document = {hidden: true};

const costume = {assetId: 'cd21514d0531fdffb22204e0ec5ed84a', name: 'c', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
    dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0};

// 原有作品只有 SCREEN 这一个名称参数，没有额外的命名参数或 mutation。
const project = name => {
    const inputs = {
        CAMERA: [1, [10, '全景']],
        X: [1, [4, '100']],
        Y: [1, [4, '50']],
        W: [1, [4, '120']],
        H: [1, [4, '80']]
    };
    if (name !== undefined) inputs.SCREEN = [1, [10, name]];
    return {
        targets: [{
            isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {},
            blocks: {
                hat: {opcode: 'event_whenflagclicked', next: 'view', parent: null, inputs: {}, fields: {},
                    shadow: false, topLevel: true, x: 0, y: 0},
                view: {opcode: 'gandiCamera_addView', next: null, parent: 'hat', inputs, fields: {},
                    shadow: false, topLevel: false}
            },
            currentCostume: 0, costumes: [costume], sounds: [], volume: 100, layerOrder: 0
        }],
        monitors: [], extensions: ['gandiCamera'], meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
    };
};

const load = async (data, compiled = false) => {
    const vm = makeTestVM();
    await vm.loadProject(typeof data === 'string' ? data : JSON.stringify(data));
    await vm.extensionManager.loadExtensionURL('gandiCamera');
    vm.setCompilerOptions({enabled: compiled});
    return vm;
};

const execute = (vm, name) => {
    const ext = vm.cameraTestExt || (vm.cameraTestExt = new GandiCamera(vm.runtime));
    const args = {CAMERA: '全景', X: 160, Y: 110, W: 120, H: 120};
    if (name !== undefined) args.SCREEN = name;
    ext.addView(args);
    return ext;
};

test('新建画面：中英文积木栏显示原有的名称输入和默认名称', async t => {
    const vm = makeTestVM();
    for (const english of [false, true]) {
        const ext = new GandiCamera(vm.runtime);
        ext.language = message => (english ? 'en' : message.default);
        const info = ext.getInfo();
        const block = info.blocks.find(b => b.opcode === 'addView');
        t.same(Object.keys(block.arguments), ['SCREEN', 'CAMERA', 'X', 'Y', 'W', 'H']);
        t.equal(block.layout.summary, english ? 'New view' : '新建画面');
        t.equal(block.layout.summaryInput, 'SCREEN');
        t.same(block.layout.rows, [{before: 'X'}]);
        t.equal(block.arguments.SCREEN.defaultValue, english ? 'Minimap' : '小地图');
        t.equal(/[\u4e00-\u9fff]/.test(block.tooltip), !english);
        const converted = vm.runtime._convertBlockForScratchBlocks(block, {
            id: info.id, name: info.name, blockIconURI: info.blockIconURI,
            customFieldTypes: {}, menuInfo: {}
        });
        t.equal(converted.json.type, 'gandiCamera_addView');
        t.match(converted.xml, new RegExp('<value name="SCREEN"><shadow type="text"><field name="TEXT">' +
            (english ? 'Minimap' : '小地图') + '</field>'));
        const args = Object.fromEntries(Object.entries(block.arguments).map(([key, arg]) => [key, arg.defaultValue]));
        ext.addView(args);
        t.ok(ext.camera.screens.has(english ? 'Minimap' : '小地图'));
        vm.runtime.camera.reset();
    }
    vm.quit();
});

test('新建画面：自定义名称、重复名称和空名称沿用原有规则', async t => {
    const vm = makeTestVM();
    const ext = new GandiCamera(vm.runtime);
    execute(vm, '  后视镜  ');
    const first = ext.camera.screens.get('后视镜');
    t.ok(first, '去掉名称两侧空白');
    execute(vm, 0);
    t.ok(ext.camera.screens.has('0'), '数字 0 也可以作为名称');
    ext.shape({SCREEN: '后视镜', SHAPE: 'circle'}, {});
    ext.addView({SCREEN: '后视镜', CAMERA: '另一相机', X: 20, Y: 30, W: 200, H: 100});
    t.equal(ext.camera.screens.get('后视镜'), first);
    t.same([first.x, first.y, first.w, first.h, first.shape], [20, 30, 200, 100, 'circle']);
    t.same(ext.viewMenu().filter(item => typeof item === 'string'), ['后视镜', '0']);

    // 空名称仍指主画面，保持旧作品的行为。
    for (const name of ['', '   ']) {
        ext.camera.screens.get(MAIN).w = 1;
        execute(vm, name);
        t.equal(ext.camera.screens.get(MAIN).w, 120);
    }
    t.same([...ext.camera.screens.keys()], [MAIN, '后视镜', '0']);
    ext.removeView({SCREEN: '后视镜'});
    t.notOk(ext.camera.screens.has('后视镜'));
    t.ok(ext.camera.screens.has('0'));
    vm.quit();
});

for (const compiled of [false, true]) {
    test('旧版 SB3 的新建画面积木保存后仍可运行（编译：' + compiled + '）', async t => {
        for (const [name, expected] of [['旧小地图', '旧小地图'], ['', MAIN]]) {
            let vm = await load(project(name), compiled);
            const saved = await vm.saveProjectSb3();
            const data = saved.arrayBuffer ? Buffer.from(await saved.arrayBuffer()) : saved;
            vm.quit();
            vm = makeTestVM();
            await vm.loadProject(data);
            vm.setCompilerOptions({enabled: compiled});
            const savedBlock = JSON.parse(vm.toJSON()).targets[0].blocks.view;
            t.equal(savedBlock.opcode, 'gandiCamera_addView');
            if (name !== undefined) t.same(savedBlock.inputs.SCREEN, [1, [10, name]]);
            vm.greenFlag();
            for (let i = 0; i < 5; i++) vm.runtime._step();
            const screen = vm.runtime.camera && vm.runtime.camera.screens.get(expected);
            t.ok(screen, '创建画面：' + expected);
            if (screen) t.same([screen.x, screen.y, screen.w, screen.h], [100, 50, 120, 80]);
            vm.quit();
        }
    });
}

test('积木栏只额外显示指定输入，工作区折叠状态保持不变', async t => {
    const vm = makeTestVM();
    const layout = new GandiCamera(vm.runtime).getInfo().blocks.find(b => b.opcode === 'addView').layout;
    const source = fs.readFileSync(path.resolve(__dirname, '../../../blocks/core/block_render_svg_vertical.js'), 'utf8');
    const extract = name => {
        const start = source.indexOf('Blockly.BlockSvg.prototype.' + name + ' = ');
        const end = source.indexOf('\n};', start);
        t.ok(start >= 0 && end > start, name);
        return source.slice(start, end + 3);
    };
    const B = function () {};
    Object.assign(B, {SEP_SPACE_X: 4, MIN_BLOCK_Y: 40, INPUT_AND_FIELD_MIN_X: 20});
    const Blockly = {
        BlockSvg: B, INPUT_VALUE: 1, NEXT_STATEMENT: 2, DUMMY_INPUT: 3,
        FieldVerticalSeparator: function () {}, FieldImage: function () {},
        Field: {getTextWidth: text => text.length * 10}
    };
    vmModule.runInNewContext(extract('layoutPaletteSummary_') + '\n' + extract('updateParameterVisibility_'), {Blockly});
    const make = (blockLayout, isInFlyout) => {
        const block = Object.create(B.prototype);
        Object.assign(block, {
            type: 'gandiCamera_addView', gandiLayout_: blockLayout, isInFlyout, previousConnection: {},
            isShadow: () => false, isCollapsed: () => false,
            createRowForInput_: input => Object.assign([], {type: input.type, height: 0}),
            getInput(name) { return this.inputList.find(input => input.name === name); }
        });
        block.inputList = ['SCREEN', 'CAMERA', 'X', 'Y', 'W', 'H'].map(name => {
            const input = {
                name, type: Blockly.INPUT_VALUE, fieldRow: [], visible: true, renderWidth: 70, renderHeight: 44,
                connection: {targetBlock: () => null},
                isVisible() { return this.visible; },
                setVisible(value) { this.visible = value; }
            };
            return input;
        });
        return block;
    };
    const palette = make(layout, true);
    palette.updateParameterVisibility_();
    t.same(palette.inputList.filter(i => i.isVisible()).map(i => i.name), ['SCREEN']);
    const rows = Object.assign([Object.assign([palette.getInput('SCREEN')], {type: Blockly.INPUT_VALUE})], {rightEdge: 0});
    palette.layoutPaletteSummary_(rows, 0);
    t.equal(rows.length, 1);
    t.equal(rows[0].length, 2);
    t.equal(rows[0][1].connection, palette.getInput('SCREEN').connection);
    t.ok(rows.rightEdge >= rows[0].slotX[1] + 70);

    palette.getInput('SCREEN').renderWidth = 180;
    const wider = Object.assign([], {rightEdge: 0});
    palette.layoutPaletteSummary_(wider, 0);
    t.equal(wider.rightEdge - rows.rightEdge, 110, '积木栏随名称长度扩展');

    const other = make({summary: '其他积木'}, true);
    other.updateParameterVisibility_();
    t.notOk(other.inputList.some(i => i.isVisible()), '其他简略积木保持原样');

    const workspace = make(layout, false);
    workspace.updateParameterVisibility_();
    t.ok(workspace.inputList.every(i => i.isVisible()));
    workspace.gandiView_ = 'folded';
    workspace.updateParameterVisibility_();
    t.notOk(workspace.inputList.some(i => i.isVisible()), '工作区手动折叠仍隐藏全部输入');
    workspace.gandiView_ = 'rows';
    workspace.updateParameterVisibility_();
    t.ok(workspace.inputList.every(i => i.isVisible()));
    vm.quit();
});
