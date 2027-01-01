// GANDI-953：积木设置碰撞层。「撞哪些」以前只能在装配里配。
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PhysicsExtension} from '../physics/src/extension.js';

const makeRenderer = () => ({
    _allSkins: {}, _allDrawables: {}, beforeDraw: () => () => {},
    pictureOf: () => ({data: new Uint8ClampedArray(16 * 16 * 4).fill(255), width: 16, height: 16})
});

function fixture() {
    const stage = {id: 'stage', isStage: true, extensionStorage: {
        'gandi3.engine': {scene: {physicsWorld: {gravityX: 0, gravityY: 0, clock: 'frame', boundary: 'none'}}}
    }};
    const runtime = Object.assign(new EventEmitter(), {
        targets: [stage], threads: [{}], stageWidth: 480, stageHeight: 360, currentStepTime: 1000 / 60,
        getTargetForStage: () => stage, renderer: makeRenderer()
    });
    const make = (id, physics, x = 0, y = 0) => {
        const costumes = [{name: id, skinId: id, assetId: id}];
        const target = {
            id, isOriginal: true, sceneId: 'main', sprite: {name: id, costumes}, visible: true,
            getName: () => id, getCostumes: () => costumes, currentCostume: 0, x, y, direction: 90, size: 100,
            setXY(x, y) { this.x = x; this.y = y; },
            setDirection(direction) { this.direction = direction; },
            extensionStorage: {'gandi3.engine': {objects: {'': {
                data: {physics}, items: {hull: [{id: 'box', source: 'box', width: 20, height: 20}]}
            }}}}
        };
        runtime.targets.push(target);
        return {target};
    };
    const ext = new PhysicsExtension(runtime);
    const c = ext.controller;
    const start = () => {
        runtime.emit('PROJECT_STOP_ALL');
        runtime.emit('PROJECT_START');
    };
    const step = (n = 1) => { for (let i = 0; i < n; i++) runtime.emit('AFTER_EXECUTE'); };
    return {ext, c, runtime, make, start, step, world: c.world('default')};
}

const filters = (c, u) => c.targets.get(u.target.id).record.fixtures.map(f => [f.getFilterCategoryBits(), f.getFilterMaskBits()]);
// 两个物体的碰撞体会不会相撞：按引擎自己的过滤规则（双方的层和「撞哪些」）
const collides = (c, a, b) => {
    const fa = c.targets.get(a.target.id).record.fixtures, fb = c.targets.get(b.target.id).record.fixtures;
    return fa.some(x => fb.some(y => x.shouldCollide(y) && y.shouldCollide(x)));
};

// 玩家（层 2）+ 物体（层 3）+ 关卡（层 1）：玩家、物体都撞关卡，玩家和物体互相穿过
for (const type of ['dynamic', 'character']) {
    const {ext, c, make, start, step} = fixture();
    try {
        const level = make('level', {on: true, type: 'static', sensor: type === 'dynamic'}, 0, 0);
        const player = make('player', {on: true, type, sensor: type === 'dynamic', fixedRotation: true}, 6, 0);
        const object = make('object', {on: true, type: type === 'dynamic' ? 'dynamic' : 'static', sensor: type === 'dynamic', fixedRotation: true}, -6, 0);
        start();
        step(2);
        // 默认：都在第 1 层、撞全部，三者互相碰
        assert.equal(collides(c, player, level), true, type + ' default player-level');
        assert.equal(collides(c, player, object), true, type + ' default player-object');
        assert.equal(collides(c, object, level), true, type + ' default object-level');
        assert.deepEqual(filters(c, player), [[1, 65535]]);

        ext.setMine({PROP: 'layer', VALUE: 2}, player);
        ext.setCollidesWith({LAYERS: '1'}, player);
        ext.setMine({PROP: '碰撞层', VALUE: 3}, object);
        ext.setCollidesWith({LAYERS: '1'}, object);
        step(2);
        assert.equal(ext.myValue({PROP: 'layer'}, player), 2);
        assert.equal(ext.myValue({PROP: 'layer'}, object), 3);
        assert.equal(ext.collidesWithValue({}, player), '1');
        assert.deepEqual(filters(c, player), [[2, 1]], type);
        assert.deepEqual(filters(c, object), [[4, 1]], type);
        assert.equal(collides(c, player, level), true, type + ' player hits level');
        assert.equal(collides(c, object, level), true, type + ' object hits level');
        assert.equal(collides(c, player, object), false, type + ' player passes object');
        assert.equal(collides(c, object, player), false, type + ' object passes player');

        // 运行中动态打开：玩家打开与第 3 层的碰撞还不够，物体也得撞第 2 层（双方都要同意）
        ext.setLayerCollision({LAYER: 3, ONOFF: 'on'}, player);
        step(2);
        assert.equal(ext.collidesWithValue({}, player), '1,3');
        assert.equal(collides(c, player, object), false, type + ' one-sided');
        ext.setLayerCollision({LAYER: 2, ONOFF: '开'}, object);
        step(2);
        assert.equal(collides(c, player, object), true, type + ' both sides on');

        // 再动态关掉
        ext.setLayerCollision({LAYER: 3, ONOFF: 'off'}, player);
        step(2);
        assert.equal(collides(c, player, object), false, type + ' off again');

        // 回到全部
        ext.setCollidesWith({LAYERS: '全部'}, player);
        ext.setCollidesWith({LAYERS: 'all'}, object);
        step(2);
        assert.equal(ext.collidesWithValue({}, player), 'all');
        assert.equal(collides(c, player, object), true, type + ' back to all');
        assert.equal(c.currentErrors().length, 0, JSON.stringify(c.latestError?.()));
    } finally {
        c.dispose();
    }
}

// 「全部」时关掉一层 = 其余 15 层；全部关掉 = 无；无再打开一层
{
    const {ext, c, make, start, step} = fixture();
    try {
        const a = make('a', {on: true, type: 'dynamic', fixedRotation: true});
        start();
        step();
        assert.equal(ext.collidesWithValue({}, a), 'all');
        ext.setLayerCollision({LAYER: 2, ONOFF: 'off'}, a);
        assert.equal(ext.collidesWithValue({}, a), '1,3,4,5,6,7,8,9,10,11,12,13,14,15,16');
        assert.deepEqual(filters(c, a), [[1, 65535 & ~2]]);
        ext.setCollidesWith({LAYERS: '无'}, a);
        assert.equal(ext.collidesWithValue({}, a), 'none');
        step();
        assert.deepEqual(filters(c, a), [[1, 0]]);
        ext.setLayerCollision({LAYER: 4, ONOFF: 'on'}, a);
        assert.equal(ext.collidesWithValue({}, a), '4');
        ext.setLayerCollision({LAYER: 4, ONOFF: 'off'}, a);
        assert.equal(ext.collidesWithValue({}, a), 'none');
        ext.setCollidesWith({LAYERS: '[1, 3]'}, a);
        assert.equal(ext.collidesWithValue({}, a), '1,3');
        ext.setCollidesWith({LAYERS: '2，5'}, a);
        assert.equal(ext.collidesWithValue({}, a), '2,5');
        // 不合法的输入：记错误，不改
        ext.setCollidesWith({LAYERS: '17'}, a);
        ext.setLayerCollision({LAYER: 0, ONOFF: 'on'}, a);
        assert.equal(ext.collidesWithValue({}, a), '2,5');
        assert.equal(c.currentErrors().length, 2);
    } finally {
        c.dispose();
    }
}

// 停止后回到装配里的设置
{
    const {ext, c, make, start, step} = fixture();
    try {
        const a = make('a', {on: true, type: 'dynamic', layer: 5, collidesWith: [1, 2]});
        start();
        step();
        assert.deepEqual(filters(c, a), [[16, 3]]);
        ext.setCollidesWith({LAYERS: '无'}, a);
        ext.setMine({PROP: 'layer', VALUE: 7}, a);
        step();
        assert.deepEqual(filters(c, a), [[64, 0]]);
        start();
        step();
        assert.deepEqual(filters(c, a), [[16, 3]]);
        assert.equal(ext.collidesWithValue({}, a), '1,2');
    } finally {
        c.dispose();
    }
}

// 真实运动：玩家向右走，默认被物体挡住；分开碰撞层后穿过物体、被关卡挡住。物体自己也照样被关卡挡住
for (const type of ['dynamic', 'character']) {
    const run = separate => {
        const {ext, c, make, start, step, runtime} = fixture();
        try {
            const level = make('level', {on: true, type: 'static'}, 120, 0);
            level.target.extensionStorage['gandi3.engine'].objects[''].items.hull[0].height = 200;
            const object = make('object', {on: true, type: 'static', fixedRotation: true}, 60, 0);
            const player = make('player', {on: true, type, fixedRotation: true}, 0, 0);
            start();
            step();
            if (separate) {
                ext.setMine({PROP: 'layer', VALUE: 2}, player);
                ext.setCollidesWith({LAYERS: '1'}, player);
                ext.setMine({PROP: 'layer', VALUE: 3}, object);
                ext.setCollidesWith({LAYERS: '1'}, object);
            }
            for (let i = 0; i < 120; i++) {
                ext.setVel({X: 120, Y: 0}, player);
                step();
            }
            const result = {x: player.target.x, level: ext.isTouching({OTHER: 'level'}, player), object: ext.isTouching({OTHER: 'object'}, player)};
            return result;
        } finally {
            c.dispose();
        }
    };
    const plain = run(false), split = run(true);
    assert.ok(plain.x < 45 && plain.object && !plain.level, type + ' default blocked by object ' + JSON.stringify(plain));
    assert.ok(split.x > 90 && split.level && !split.object, type + ' passes object, blocked by level ' + JSON.stringify(split));
}


// 物体（动态）推向关卡：分开层后仍被关卡挡住；克隆体继承本体的碰撞层设置；之后新增/重建的碰撞体也沿用
{
    const {ext, c, make, start, step, runtime} = fixture();
    try {
        const level = make('level', {on: true, type: 'static'}, 120, 0);
        level.target.extensionStorage['gandi3.engine'].objects[''].items.hull[0].height = 200;
        const object = make('object', {on: true, type: 'dynamic', fixedRotation: true}, 0, 0);
        const player = make('player', {on: true, type: 'dynamic', sensor: true, fixedRotation: true}, 0, 0);
        start();
        step();
        ext.setMine({PROP: 'layer', VALUE: 2}, player);
        ext.setCollidesWith({LAYERS: '1'}, player);
        ext.setMine({PROP: 'layer', VALUE: 3}, object);
        ext.setCollidesWith({LAYERS: '1'}, object);
        for (let i = 0; i < 120; i++) {
            ext.setVel({X: 120, Y: 0}, object);
            step();
        }
        assert.ok(object.target.x > 90 && object.target.x < 112, 'object blocked by level ' + object.target.x);
        assert.equal(ext.isTouching({OTHER: 'level'}, object), true);

        // 克隆体
        const cloneTarget = {...object.target, id: 'object-clone', isOriginal: false,
            extensionStorage: JSON.parse(JSON.stringify(object.target.extensionStorage))};
        runtime.targets.push(cloneTarget);
        runtime.emit('targetWasCreated', cloneTarget, object.target);
        step(2);
        const clone = c.targets.get('object-clone');
        assert.ok(clone, 'clone body created');
        assert.deepEqual(clone.record.fixtures.map(f => [f.getFilterCategoryBits(), f.getFilterMaskBits()]), [[4, 1]]);

        // 重建碰撞体（改大小）后仍是同一套过滤
        ext.overrideMine(object, {scaleX: 2});
        c.updateBody(c.targets.get('object').id, {shapes: [{id: 'box', type: 'box', width: 30, height: 20}]},
            {persist: false});
        step();
        assert.deepEqual(filters(c, object), [[4, 1]]);
        assert.equal(c.currentErrors().length, 0);
    } finally {
        c.dispose();
    }
}

console.log('碰撞层积木测试通过');
