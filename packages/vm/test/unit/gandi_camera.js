// 相机（engine/camera）：跟随不随帧率变、过渡被打断不跳、边界、多目标、分屏排布、归还、停止后复原，以及积木的参数换算。
const {test} = require('tap');
const EventEmitter = require('events');
const {Rig} = require('../../src/engine/camera/rig');
const {CameraManager, MAIN} = require('../../src/engine/camera/manager');
const GandiCamera = require('../../src/extensions/gandi_camera');

const SIZE = {width: 480, height: 360};

const makeRuntime = () => {
    const runtime = Object.assign(new EventEmitter(), {
        stageWidth: 480, stageHeight: 360, targets: [], hats: [], sent: null,
        ioDevices: {mouse: {getScratchX: () => 100, getScratchY: () => 50}},
        requestRedraw () {},
        startHats: (...args) => runtime.hats.push(args),
        getTargetById: id => runtime.targets.find(target => target.id === id) || null,
        getFormatMessage: () => message => message.default,
        renderer: {
            setViews (views) {
                runtime.sent = views;
            },
            setDrawableDepth () {},
            setDrawableSeen () {},
            lookAt: (x, y) => ({id: MAIN, x: x + 1000, y})
        }
    });
    return runtime;
};

const run = (manager, seconds, fps = 60) => {
    manager.clock = {realDelta: () => 1 / fps};
    for (let i = 0; i < Math.round(seconds * fps); i++) manager.step();
};

test('跟随的位置不随帧率变', t => {
    const ends = [30, 60, 144].map(fps => {
        const rig = new Rig('a');
        const hero = {x: 0, y: 0};
        rig.damp = 0.6;
        rig.targets = [{key: hero, weight: 1, find: () => hero}];
        rig.solve(0, SIZE);
        for (let i = 1; i <= fps * 2; i++) {
            hero.x = i / fps * 300;
            rig.solve(1 / fps, SIZE);
        }
        return rig.view.x;
    });
    t.ok(Math.max(...ends) - Math.min(...ends) < 1e-6, ends.join());
    t.ok(ends[0] < 600 && ends[0] > 400, '有阻尼，落在后面');
    t.end();
});

test('死区里不动，边界夹住，范围太小就居中', t => {
    const rig = new Rig('a');
    const hero = {x: 0, y: 0};
    rig.targets = [{key: hero, weight: 1, find: () => hero}];
    rig.deadX = 0.5;
    rig.solve(0, SIZE);
    hero.x = 100;
    t.equal(rig.solve(0.1, SIZE).x, 0, '半宽 120 以内');
    hero.x = 150;
    t.ok(Math.abs(rig.solve(0.1, SIZE).x - 30) < 1e-9);
    rig.limit = [-300, -100, 300, 100];
    hero.x = 900;
    const view = rig.solve(0.1, SIZE);
    t.equal(view.x, 60, '右边正好贴着边界');
    t.equal(view.y, 0, '上下比画面还小，居中');
    t.end();
});

test('多个目标取加权中心，并缩放到都看得见', t => {
    const rig = new Rig('a');
    const spots = [{x: -400, y: 0}, {x: 400, y: 0}];
    rig.targets = spots.map((spot, i) => ({key: spot, weight: i ? 3 : 1, find: () => spot}));
    rig.maxZoom = 2;
    rig.margin = 80;
    const view = rig.solve(0, SIZE);
    t.equal(view.x, 200);
    t.equal(view.zoom, 0.5);
    t.end();
});

test('没用过相机什么都不发，用了以后停止能复原', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    run(manager, 0.1);
    t.equal(runtime.sent, null);
    manager.rig('b').x = 200;
    manager.use(MAIN, manager.rig('b'), 0);
    run(manager, 0.1);
    t.equal(runtime.sent[0].camera.x, 200);
    runtime.emit('PROJECT_STOP_ALL');
    t.equal(runtime.sent, null);
    t.equal(manager.active, false);
    t.end();
});

test('过渡中途反复切换，画面不跳；归还后回到原来的相机', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    manager.rig('a').x = 0;
    manager.rig('b').x = 600;
    run(manager, 0.1);
    const main = manager.screens.get(MAIN);
    let last = main.still.x;
    let jump = 0;
    for (let i = 0; i < 40; i++) {
        manager.use(MAIN, manager.rig(i % 2 ? 'a' : 'b'), 0.8);
        for (let k = 0; k < 7; k++) {
            run(manager, 1 / 60);
            jump = Math.max(jump, Math.abs(main.still.x - last));
            last = main.still.x;
        }
    }
    t.ok(jump < 30, `一帧最多挪 ${jump}`);
    manager.use(MAIN, manager.rig('b'), 0);
    run(manager, 0.1);
    t.equal(main.live.name, 'b');
    manager.giveBack(MAIN, manager.rig('b'), 0);
    run(manager, 0.1);
    t.equal(main.live.name, 'a');
    t.equal(runtime.hats[runtime.hats.length - 1][3].gandiCamera.camera, 'a');
    t.end();
});

test('分屏的位置和大小；会合并的走近时只剩一个画面', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    const [a, b] = ['p1', 'p2'].map(name => manager.rig(name));
    manager.split('left', [a, b]);
    run(manager, 0.1);
    t.same(runtime.sent.map(({x, w, h}) => [x, w, h]), [[-120, 240, 360], [120, 240, 360]]);
    manager.split('merge', [a, b]);
    b.x = 40;
    run(manager, 0.1);
    t.equal(runtime.sent.length, 1);
    t.ok(Math.abs(runtime.sent[0].camera.x - 20) < 1e-6, '正中间');
    b.x = 900;
    run(manager, 0.1);
    t.equal(runtime.sent.length, 2);
    t.equal(runtime.sent[1].shape, 'polygon');
    manager.split('off', []);
    run(manager, 0.1);
    t.same([runtime.sent.length, runtime.sent[0].w], [1, 480]);
    t.end();
});

test('冲击只作用在画面上，会自己平息', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    manager.punch(5);
    run(manager, 0.1);
    t.ok(manager.stress < 1 && manager.stress > 0);
    t.equal(manager.screens.get(MAIN).still.x, 0);
    t.not(runtime.sent[0].camera.shakeX, 0);
    run(manager, 1);
    t.equal(manager.stress, 0);
    t.end();
});

test('倾斜：参数交给渲染器，平滑过渡，停止后还原', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    const calls = [];
    Object.assign(runtime.renderer, {groundAt: () => 44, setDrawableSolid: (id, shapes) => calls.push(['solid', id, shapes]), setDrawablePosture: (id, posture) => calls.push(['pose', id, posture])});
    const box = {name: '木箱', skinId: 7};
    const hero = {id: 'hero', x: 30, y: 0, isStage: false, isOriginal: true, visible: true, drawableID: 1, renderer: runtime.renderer, currentCostume: 0,
        sprite: {costumes: [box, {name: '板', skinId: 8}]},
        extensionStorage: {'gandi3.engine': {costumes: {木箱: {data: {solid: {stand: 'solid', shapes: [{type: 'box', faces: {front: '板', top: '没有'}}]}}}}}}};
    runtime.targets.push(hero);
    runtime.getTargetById = () => hero;
    const rig = manager.current();
    manager.follow(rig, hero);
    run(manager, 0.1);
    t.equal(calls.length, 0, '没倾斜时什么都不做');
    rig.ease('tilt', 60, 1);
    run(manager, 0.5);
    const {camera} = runtime.sent[0];
    t.ok(camera.tilt > 0 && camera.tilt < Math.PI / 3);
    t.same(camera.keep, [1]);
    t.ok(camera.z > 0 && camera.z <= 44, '镜头跟着地面抬高');
    t.same(calls[0], ['solid', 1, [{type: 'box', faces: {front: {skin: 8}}}]]);
    const before = calls.length;
    run(manager, 0.2);
    t.ok(calls.length - before <= 2, '样子没变不重复交');
    manager.reset();
    t.same(calls.slice(-2).map(call => call[2]), [null, null]);
    t.end();
});

test('立体造型：不用另外设，贴图换成皮肤编号，改了重新交', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    const calls = [];
    Object.assign(runtime.renderer, {groundAt: () => 0, setDrawableSolid: (id, solid) => calls.push(solid), setDrawablePosture: () => {}});
    const solidOf = height => ({version: 1, parts: [{id: 'a', kind: 'box', size: [10, 10, height], faces: {
        front: {layers: [{costume: 'c2', map: 'c3', glow: 'self'}, {costume: '删了'}]}, top: {colour: '#ff0000'}
    }}]});
    const well = {id: 'c1', name: '水井', skinId: 7, solid: solidOf(20)};
    const hero = {id: 'hero', x: 0, y: 0, isStage: false, isOriginal: true, visible: true, drawableID: 1, renderer: runtime.renderer, currentCostume: 0,
        sprite: {costumes: [well, {id: 'c2', name: '石墙', skinId: 8}, {id: 'c3', name: '法线'}]}, extensionStorage: {}};
    runtime.targets.push(hero);
    manager.current().ease('tilt', 60, 0);
    run(manager, 0.1);
    t.same(calls.pop().parts[0].faces, {front: {layers: [{costume: '8', map: undefined, glow: 'self'}]}, top: {colour: '#ff0000'}});
    hero.sprite.costumes[2].skinId = 9;
    run(manager, 0.1);
    t.equal(calls.pop().parts[0].faces.front.layers[0].map, '9', '贴图装好以后补上');
    calls.length = 0;
    run(manager, 0.1);
    t.equal(calls.length, 0, '没变不重复交');
    well.solid = solidOf(40);
    run(manager, 0.1);
    t.equal(calls.pop().parts[0].size[2], 40);
    hero.extensionStorage['gandi3.engine'] = {costumes: {水井: {data: {solid: {stand: 'stand'}}}}};
    hero.currentCostume = 1;
    run(manager, 0.1);
    hero.currentCostume = 0;
    run(manager, 0.1);
    t.equal(calls.pop(), null, '设成立着的显示那张图');
    t.end();
});

test('积木：参数换算、鼠标坐标、形状', t => {
    const runtime = makeRuntime();
    const ext = new GandiCamera(runtime);
    const hero = {id: 'hero', x: 30, y: 0, isStage: false, visible: true, drawableID: 1, renderer: runtime.renderer};
    runtime.targets.push(hero);
    const util = {target: hero};
    t.equal(ext.reading({PROP: 'zoom'}), 100);
    t.same([ext.mouse({AXIS: 'x'}), ext.camera.mouseFor(hero)], [100, null], '没用相机时就是屏幕坐标');
    ext.follow({TARGET: '_myself_', KEY1: 'zoom', VALUE1: '200', KEY2: 'deadX', VALUE2: 30}, util);
    run(ext.camera, 0.1);
    t.same([ext.reading({PROP: 'x'}), ext.reading({PROP: 'zoom'}), ext.reading({PROP: 'left'})], [30, 200, -90]);
    t.equal(ext.camera.rigs.get(MAIN).deadX, 0.3);
    ext.rotateCW({VAL: 15});
    t.equal(ext.getDirection(), 105, '顺时针旋转沿用 G 相机的方向基准');
    ext.setDirection({VAL: 90});
    t.equal(ext.getDirection(), 90, '方向设为九十度时画面摆正');
    ext.rotateCW({VAL: -30});
    t.equal(ext.getDirection(), 60, '负数可以逆时针旋转');
    ext.follow({TARGET: '_myself_', KEY1: 'damp', VALUE1: 0}, util);
    ext.setPosition({X: 180, Y: -75});
    t.same([ext.camera.current().x, ext.camera.current().y], [180, -75], '直接设置位置');
    t.equal(ext.camera.current().targets.length, 0, '直接设置位置停止跟随');
    ext.cameraProperty({PROP: 'rotation', ACTION: 'set', VALUE: 25});
    t.equal(ext.camera.current().rotation, 25, '通用属性可以设为');
    ext.cameraProperty({PROP: 'rotation', ACTION: 'add', VALUE: 15});
    t.equal(ext.camera.current().rotation, 40, '通用属性可以增加');
    ext.cameraProperty({PROP: 'zoom', ACTION: 'set', VALUE: 150});
    ext.cameraProperty({PROP: 'zoom', ACTION: 'add', VALUE: 25});
    t.equal(ext.camera.current().zoom, 1.75, '百分比属性按显示值增加');
    t.equal(ext.mouse({AXIS: 'x'}), 1100);
    t.same(ext.camera.mouseFor(hero), [1100, 50]);
    ext.stick({LAYER: 'screen'}, util);
    t.same(ext.camera.mouseFor(hero), [100, 50], '固定在屏幕上的看屏幕坐标');
    ext.addView({SCREEN: '小地图', CAMERA: '全景', X: 160, Y: 110, W: 120, H: 120});
    ext.shape({SCREEN: '小地图', SHAPE: 'star', ARG1: '5'}, util);
    t.equal(ext.camera.screens.get('小地图').points.length, 10);
    ext.shape({SCREEN: '小地图', SHAPE: 'points', ARG1: '0,0 100,0 50,100'}, util);
    t.same(ext.camera.screens.get('小地图').points, [[0, 0], [1, 0], [0.5, 1]]);
    const lifted = [];
    Object.assign(runtime.renderer, {updateDrawableElevation: (id, height) => lifted.push([id, height]), groundAt: (x, y) => x + y});
    ext.lift({HEIGHT: '40'}, util);
    ext.camera.figures.reset();
    t.same(lifted, [[1, 40], [1, 0]], '离地高度，停止时落回地面');
    t.equal(ext.ground({X: 3, Y: 4}), 7);
    const {blocks, menus} = ext.getInfo();
    for (const block of blocks.filter(item => item.opcode)) {
        t.type(ext[block.opcode], 'function', block.opcode);
        for (const {menu} of Object.values(block.arguments)) if (menu) t.ok(menus[menu], menu);
    }
    t.end();
});

test('编辑器借镜头斜着看：不留下痕迹，不动作品的相机', t => {
    const runtime = makeRuntime();
    const manager = new CameraManager(runtime);
    const look = {x: 30, y: -10, z: 20, zoom: 2, tilt: 52};
    manager.peek(null);
    t.equal(manager.active, false);
    manager.peek(look);
    run(manager, 1);
    t.equal(runtime.sent.length, 1);
    t.match(runtime.sent[0].camera, {x: 30, y: -10, z: 20, zoom: 2});
    t.ok(Math.abs(runtime.sent[0].camera.tilt - 52 * Math.PI / 180) < 1e-6);
    manager.peek({...look, x: 50});
    run(manager, 0.02);
    t.ok(runtime.sent[0].camera.tilt > 0.9, '换个地方看不用从头倒下来');
    manager.peek(null);
    t.equal(runtime.sent, null);
    t.equal(manager.active, false);

    // 作品自己在用相机：还回去以后还是它的
    manager.rig(MAIN).x = 77;
    manager.peek(look);
    run(manager, 0.1);
    t.equal(runtime.sent[0].camera.x, 30);
    manager.peek(null);
    run(manager, 0.1);
    t.equal(runtime.sent[0].camera.x, 77);
    t.equal(runtime.sent[0].camera.tilt, 0);

    // 预览时作品开始用相机：收起预览不清掉它
    manager.reset();
    manager.peek(look);
    manager.rig(MAIN).x = 12;
    manager.peek(null);
    run(manager, 0.1);
    t.equal(runtime.sent[0].camera.x, 12);

    // 一运行就收起
    manager.peek(look);
    runtime.emit('PROJECT_START');
    t.equal(manager.peeking, null);
    t.end();
});
