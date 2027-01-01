// 新引擎里不需要显卡的部分：绘制次序、角色表、镜头换算、图集、影子、灯组、着色器翻译。
// 源码是 ES 模块，这里用 esbuild 就地转成 CommonJS 再载入。
const path = require('path');
const Module = require('module');
const {test} = require('tap');

const CORE = path.resolve(__dirname, '../../src/core');
const fromEditor = Module.createRequire(path.resolve(__dirname, '../../../editor/package.json'));
const esbuild = Module.createRequire(fromEditor.resolve('vite'))('esbuild');

const load = (names, resolveDir = CORE) => {
    const {outputFiles} = esbuild.buildSync({
        stdin: {contents: names.map(name => `export * as ${path.basename(name)} from './${name}.js';`).join('\n'), resolveDir},
        // SVG 字体依赖浏览器的 base64-loader，这组测试不加载造型。
        packages: 'external',
        bundle: true, write: false, format: 'cjs', platform: 'node'
    });
    const built = new Module('core');
    const originalRequire = Module.createRequire(__filename);
    built.require = id => id === 'scratch-svg-renderer' ? {} : originalRequire(id);
    built._compile(outputFiles[0].text, path.join(CORE, 'bundle.cjs'));
    return built.exports;
};
const {Order, World, Camera, Images, Lighting, silhouette, walls, glsl, Query, Ink, Paper} = load(['Order', 'World', 'Camera', 'Images', 'Lighting', 'silhouette', 'walls', 'glsl', 'Query', 'Ink', 'Paper']);

test('作品优先级决定首次连接，切换失败保留原画面，最后一次选择生效', async t => {
    const {Engine: {Engine}, WebGPUBackend: {WebGPUBackend}, WebGL2Backend: {WebGL2Backend}} =
        load(['Engine', '../backend/webgpu/WebGPUBackend', '../backend/webgl2/WebGL2Backend']);
    const calls = [];
    let unavailable = '';
    const make = name => async () => {
        calls.push(name);
        if (unavailable === name) return null;
        return {
            name, lost: new Promise(() => {}), reservePages () {}, draw () {},
            destroy () { this.destroyed = true; }
        };
    };
    WebGPUBackend.create = make('webgpu');
    WebGL2Backend.create = make('webgl2');
    const canvas = {width: 32, height: 24, cloneNode () { return {...this}; }};
    const engine = new Engine(canvas, {deferBackend: true});
    t.same(calls, []);
    engine.setPreference('webgl');
    await engine.ready;
    t.same(calls, ['webgl2']);
    const first = engine.backend;
    unavailable = 'webgpu';
    engine.setPreference('webgpu');
    await engine.ready;
    t.equal(engine.backend, first);
    t.equal(engine.canvas, canvas);
    unavailable = '';
    engine.setPreference('webgl');
    engine.setPreference('webgpu');
    await engine.ready;
    t.equal(engine.backend.name, 'webgpu');
    t.ok(first.destroyed);
    t.not(engine.canvas, canvas);
    engine.destroy();
    for (const preference of ['webgpu', 'webgl']) {
        unavailable = preference === 'webgpu' ? 'webgpu' : 'webgl2';
        const fallback = new Engine(canvas, {deferBackend: true});
        fallback.setPreference(preference);
        await fallback.ready;
        t.not(fallback.backend.name, unavailable);
        t.same(calls.slice(-2), [unavailable, fallback.backend.name]);
        fallback.destroy();
    }
});

test('角色特效停止时只枚举仍存在的角色，空位可以复用', t => {
    const {Stage} = load(['Stage'], path.resolve(CORE, '../stage')).Stage;
    const stage = Object.create(Stage.prototype);
    let cleared = 0;
    const live = {clearExtraEffects () { cleared++; }};
    stage.drawables = [{dispose () {}}, live];
    stage.freeDrawables = [];
    stage.lighting = {drop () {}};
    stage.destroyDrawable(0);
    stage.destroyDrawable(0);
    for (const drawable of Object.values(stage._allDrawables)) {
        if ('clearExtraEffects' in drawable) drawable.clearExtraEffects();
    }
    t.equal(cleared, 1);
    t.equal(stage._allDrawables[1], live);
    t.equal(stage._takeId(stage.freeDrawables, stage.drawables), 0);
    t.equal(stage.freeDrawables.length, 0);
    t.end();
});

const makeRandom = seed => {
    let s = seed;
    return () => {
        s = Math.imul(s ^ (s >>> 15), 2246822519) + 1 | 0;
        return (s >>> 0) / 4294967296;
    };
};

test('绘制次序和数组逐次一致', t => {
    const random = makeRandom(7);
    const order = new Order.Order(8);
    const list = [];
    const live = () => {
        const ids = [];
        for (let i = order.head; i < order.tail; i++) if (order.list[i]) ids.push(order.list[i]);
        return ids;
    };
    let next = 1;
    for (let step = 0; step < 4000; step++) {
        const r = random();
        const at = Math.floor(random() * list.length);
        const id = list[at];
        if (r < 0.3 || list.length === 0) {
            order.reserve(next);
            if (r < 0.2) {
                order.pushFront(next);
                list.push(next++);
            } else {
                order.pushBack(next);
                list.unshift(next++);
            }
        } else if (r < 0.5) {
            order.remove(id);
            list.splice(at, 1);
        } else if (r < 0.6) {
            order.toFront(id);
            list.push(...list.splice(at, 1));
        } else if (r < 0.7) {
            order.toBack(id);
            list.unshift(...list.splice(at, 1));
        } else {
            const to = Math.floor(random() * list.length);
            order.moveTo(id, to);
            list.splice(to, 0, ...list.splice(at, 1));
        }
        if (step % 50 === 0 && live().join() !== list.join()) {
            t.fail(`第 ${step} 步不一致`);
            break;
        }
    }
    t.same(live(), list);
    t.ok(list.every((id, i) => order.rank(id) === i));
    t.end();
});

test('普通角色连着画，独立纹理的单独一段', t => {
    const world = new World.World(['sprite']);
    const ids = Array.from({length: 6}, () => world.create('sprite'));
    world.wear(ids[3], 9, true);
    t.same(world.plan('sprite').runs.map(({count, solo}) => [count, solo]), [[3, 0], [1, 9], [2, 0]]);
    world.show(ids[3], false);
    t.equal(world.plan('sprite').runs.length, 1, '看不见的不用断开');
    t.end();
});

test('镜头：换算可逆，跟随层各走各的，固定层不动', t => {
    const camera = new Camera.Camera(480, 360);
    Object.assign(camera, {x: 120, y: -40, zoom: 1.7, rotation: 0.4});
    const [a, b, c, d, tx, ty] = camera.transform();
    const spot = camera.unproject(a * 33 + c * 21 + tx, b * 33 + d * 21 + ty);
    t.ok(Math.abs(spot[0] - 33) < 1e-9 && Math.abs(spot[1] - 21) < 1e-9);
    const depth = (moveX, moveY, lens) => camera.depth({moveX, moveY, lens, driftX: 0, driftY: 0});
    const near = (x, y) => x.every((n, i) => Math.abs(n - y[i]) < 1e-9);
    t.ok(near(depth(1, 1, 1), camera.transform()), '全跟着就是世界本身');
    t.ok(near(depth(0, 0, 0), camera.pinned()), '全不跟就是固定在屏幕上');
    camera.shakeX = 50;
    t.same(camera.unproject(0, 0).map(Math.round), [120, -40], '震动不影响换算');
    camera.matrix = [a, b, c, d, tx, ty];
    t.ok(Math.abs(camera.pose().zoom - 1.7) < 1e-9 && Math.abs(camera.pose().rotation - 0.4) < 1e-9, '矩阵能反推回来');
    t.end();
});

test('碰撞体和造型：压上才算，细线不漏，隐藏的不算', t => {
    const world = new World.World(['sprite']);
    const query = new Query.Query(world, {version: 0, table: {data: []}, surfaces: new Map(), sources: [], revisions: []});
    const solid = (left, bottom, right, top) => {
        const id = world.create('sprite');
        world.shapes.set(id, {free: true, rect: () => [left, bottom, right, top], solidAt: (x, y) => x >= left && x <= right && y >= bottom && y <= top});
        world.show(id, true);
        world.watcher.note(id);
        return id;
    };
    const area = (left, bottom, right, top) => ({left, bottom, right, top, span: (y, out) => {
        out[0] = left;
        out[1] = right;
        return true;
    }});
    const self = solid(-500, -500, 500, 500);
    const line = solid(10.2, -40, 10.4, 40);
    const all = () => true;
    t.equal(query.covering(self, [area(0, 0, 10, 10)], all), 0, '自己的造型不算，差一点也不算');
    t.equal(query.covering(self, [area(0, 0, 10.3, 0.1)], all), line, '不到一个单位宽的线也碰得到');
    t.equal(query.covering(self, [area(50, 0, 60, 5), area(0, 39.95, 20, 60)], all), line, '几块里有一块碰到就算');
    t.equal(query.covering(self, [area(0, 0, 20, 20)], id => id !== line), 0, '不算数的跳过');
    world.show(line, false);
    t.equal(query.covering(self, [area(0, 0, 20, 20)], all), 0);
    t.equal(query.covering(self, [], all), 0);
    t.end();
});

test('画笔的账：碰到颜色照账算，擦掉就没了，划掉的用存下的画面', t => {
    const ink = new Ink.Ink();
    ink.regrid({left: -240, bottom: -180, width: 480, height: 360});
    const paper = new Paper.Paper(ink);
    const out = [0, 0, 0];
    const at = (x, y) => {
        const alpha = paper.sample(x, y, out);
        return alpha > 0 ? [...out.map(Math.round), Math.round(alpha * 100)] : null;
    };
    ink.stroke(-50, 0, 50, 0, 10, [1, 0, 0, 1]);
    t.same(at(0, 4), [255, 0, 0, 100]);
    t.same(at(-54, 0), [255, 0, 0, 100], '圆头');
    t.equal(at(-54, 4), null, '圆头的角上没有');
    t.equal(at(0, 6), null);
    ink.stroke(0, -20, 0, 20, 4, [0, 0, 1, 0.5]);
    t.same(at(0, 0), [127, 0, 128, 100], '问过以后再画的也算，半透明叠上去');
    ink.stroke(-200, -150, 200, 150, 0.2, [0, 1, 0, 1]);
    t.ok(at(100, 75), '再细的斜线也碰得到');
    t.equal(at(100, 78), null);

    t.ok(ink.has(0, 0));
    t.notOk(ink.has(1, 0));
    ink.stroke(300, 0, 300, 0, 2, [0, 0, 0, 1]);
    t.ok(ink.has(1, 0), '画到舞台外，那一格也有了');

    const data = new Uint8Array(12 * 12 * 4).fill(255);
    ink.drop(3, [{box: [-6, -6, 6, 6], width: 12, height: 12, data}]);
    t.equal(ink.count, 1);
    t.same(at(0, 0), [255, 255, 255, 100], '划掉的看存下的画面');
    t.same(at(300, 0), [0, 0, 0, 100], '后面的还在账上');
    ink.clear();
    t.equal(at(300, 0), null);
    t.equal(at(0, 0), null);
    t.end();
});

test('画笔的账：图章记着盖下时的样子，图片换了也不变', t => {
    const images = new Images.Images();
    const world = new World.World(['sprite']);
    const info = {width: 10, height: 10, centerX: 5, centerY: 5};
    const image = images.create({width: 10, height: 10}, info);
    const id = world.create('sprite');
    world.wear(id, image);
    world.move(id, 30, 0);
    const ink = new Ink.Ink();
    images.inks.add(ink);
    ink.stroke(0, 0, 9, 9, 1, [0, 0, 0, 1]);
    ink.stamp(world, id, images);
    ink.stamp(world, id, images);
    ink.stroke(0, 0, 9, 9, 1, [0, 0, 0, 1]);
    t.same(ink.runs(0).map(({from, count, plain}) => [from, count, plain]), [[0, 1, true], [1, 2, false], [3, 1, true]], '线条和图章分段画');
    t.same(ink.runs(2).map(({from, count, plain}) => [from, count, plain]), [[2, 1, false], [3, 1, true]]);
    world.move(id, -30, 0);
    t.equal(ink.sprites.data[World.SPRITE_WIDTH], 30, '角色挪走，图章还在原处');

    const [spot] = [images.spots[image]];
    images.update(image, {width: 10, height: 10}, info);
    const kept = ink.links.data[World.LINK_WIDTH];
    t.not(kept, image, '原来的图片挪到了新编号');
    t.equal(images.spots[kept], spot);
    images.sweep();
    t.ok(images.spots[kept], '账上还要用，先不放');
    t.equal(ink.spare, 100);
    ink.drop(3, []);
    t.equal(ink.stamps, 0);
    t.same(ink.runs(0).map(({plain}) => plain), [true]);
    images.sweep();
    t.notOk(images.spots[kept], '没人用了就放掉');
    t.end();
});

test('图集：互不重叠，删掉的地方会再用上', t => {
    const random = makeRandom(3);
    const images = new Images.Images();
    const live = new Set();
    const sizes = Array.from({length: 40}, () => [8 + Math.floor(random() * 120), 8 + Math.floor(random() * 120)]);
    for (let i = 0; i < 1500; i++) {
        if (random() < 0.6 || live.size === 0) {
            const [width, height] = sizes[Math.floor(random() * sizes.length)];
            live.add(images.create({width, height}, {width, height, centerX: 0, centerY: 0}));
        } else {
            const [id] = [...live].slice(Math.floor(random() * live.size));
            live.delete(id);
            images.destroy(id);
            images.sweep();
        }
    }
    const spots = [...live].map(id => images.spots[id]);
    const clash = spots.some((a, i) => spots.slice(i + 1).some(b => a.page === b.page &&
        a.x < b.x + b.pixelWidth && b.x < a.x + a.pixelWidth && a.y < b.y + b.pixelHeight && b.y < a.y + a.pixelHeight));
    t.notOk(clash);
    t.ok(images.pages.length <= 3, `用了 ${images.pages.length} 页`);
    t.end();
});

test('灯组：每层都有没分组的灯，分组的灯按比例只进收它的那层', t => {
    const lighting = new Lighting.Lighting();
    const lamp = (x, group) => ({type: 'point', x, y: 0, color: [1, 1, 1], intensity: 1, radius: 50, halo: 1, group});
    lighting.update([lamp(0, ''), lamp(10, '红'), lamp(20, '蓝')], [], [-240, -180, 240, 180], [new Map([['红', 40]])]);
    t.same(lighting.batches.map(({first, count}) => [first, count]), [[0, 1], [1, 1]]);
    const {data} = lighting.lights;
    const row = Lighting.LIGHT_WIDTH;
    t.equal(data[row], 10);
    t.ok(Math.abs(data[row + 18] - 0.4) < 1e-6);
    t.equal(data[row + 13], 0, '分组的灯不带光晕');
    t.end();
});

test('墙影：内角带上接着的那条边，空边不打乱；灯在墙里会挪到墙外', t => {
    const lighting = new Lighting.Lighting();
    const slope = {points: [0, 0, 100, 0, 100, 100, 0, 0], outline: [0, 0, 100, 100, 50, 0, 50, 0]};
    const ground = {points: [-200, 0, 0, 0, 0, -100, -200, -100], outline: [-200, 0, 0, 0, -200, -100, 0, -100]};
    const list = [slope, ground];
    walls.writeWalls(lighting.shadows, list);
    const flat = list[1].edges.find(edge => edge[1] === 0 && edge[3] === 0);
    t.ok(flat.join().includes('100,100'), `地面那条边接着斜坡：${flat}`);
    t.equal(list[0].edges.length, 1);
    const box = {points: [0, 0, 100, 0, 100, 100, 0, 100]};
    walls.writeWalls(lighting.shadows, [box]);
    t.same(walls.outOfWalls([box], 98, 50, 30), [101, 50]);
    t.equal(walls.outOfWalls([box], 50, 50, 30), null, '埋得太深就不挪');
    t.end();
});

test('影子：物体越高影子越长，高过灯就很长；脚下那块不算', t => {
    const post = z1 => silhouette.standing({points: [-5, -5, 5, -5, 5, 5, -5, 5], z0: 0, z1}, 'top');
    const reach = z1 => Math.max(...silhouette.fromLamp(post(z1), -100, 0, 80, 10).corners.map(([x]) => x));
    t.ok(reach(20) < reach(50) && reach(50) < reach(200));
    t.same(silhouette.fromLamp(post(20), -100, 0, 80, 10).foot.length, 4);
    t.equal(silhouette.fromLamp(silhouette.standing({points: [-5, -5, 5, -5, 5, 5], z0: 90, z1: 95}, 'top'), 0, 50, 80, 10), null, '比灯还高的照不到');
    t.end();
});

test('着色器：GLSL 翻成 WGSL，不认识的说得出哪里不对', t => {
    const code = 'float wave (vec2 p) { return sin(p.x * 6.0) * 0.5 + 0.5; }\nvec4 shade (Surface s) { vec4 c = s.color; c.rgb *= wave(s.uv); if (s.uv.x > 0.5) c.a = 0.0; return c; }';
    const {code: out} = glsl.translate(code, 'g0_', new Map());
    t.match(out, /fn g0_wave\w*\s*\(/);
    t.match(out, /fn g0_shade\w*\s*\(/);
    t.throws(() => glsl.translate('vec4 shade (Surface s) { return nothing(s.uv); }', 'g0_', new Map()), /nothing/);
    t.end();
});

test('图层文件夹：按层级和排序值排，前移后移只在自己那一层，克隆多了也不乱', t => {
    const {outputFiles} = esbuild.buildSync({entryPoints: [path.resolve(CORE, '../stage/Folders.js')], bundle: true, write: false, format: 'cjs', platform: 'node'});
    const built = new Module('folders');
    built._compile(outputFiles[0].text, 'folders.cjs');
    const world = new World.World(['background', 'sprite']);
    world.owners = [];
    const stage = {world, drawables: [], dirty: false};
    const folders = [];
    const add = () => {
        const drawable = {id: stage.drawables.length, group: 'sprite', world, row: world.create('sprite'), leader: null, followers: null};
        world.owners[drawable.row] = drawable;
        stage.drawables.push(drawable);
        folders.forEach(f => f.adopt(drawable));
        return drawable.id;
    };
    const [a, b, c] = [add(), add(), add()];
    folders.push(new built.exports.Folders(stage));
    const [manager] = folders;
    const order = () => {
        manager.settle();
        return world.inOrder().map(row => world.owners[row].id);
    };
    t.same(order(), [a, b, c], '没开时不动');
    manager.enableLayerSorting(true);
    const back = manager.createLayerFolder('背景层');
    const front = manager.createLayerFolder('UI层');
    back.layerIndex = -1;
    front.layerIndex = 1;
    front.add(a);
    back.add(c);
    t.same(order(), [c, b, a]);
    t.equal(manager.createLayerFolder('UI层'), front, '重名的是同一个');
    const d = add();
    front.add(d);
    manager.setIndex(d, -5);
    t.same(order(), [c, b, d, a], '层级内按排序值');
    front.changeDrawableOrder(d, 1, Infinity);
    t.same(order(), [c, b, a, d], '移到最前，仍在自己那一层');
    manager.setSortInAscendingOrder(false);
    t.equal(order()[0], a, '反过来');
    manager.drop(d);
    t.equal(front.items.length, 1);
    t.end();
});

test('裁剪和混合：一样的并成一段，画笔照落笔那一刻的裁剪框画', t => {
    const world = new World.World(['sprite']);
    const ids = [1, 2, 3, 4].map(() => world.create('sprite'));
    world.mix(ids[1], [0, 0, 10, 10], 'add');
    world.mix(ids[2], [0, 0, 10, 10], 'add');
    const shape = () => world.plan('sprite').runs.map(({count, mix}) => [count, mix ? mix.blend : null]);
    t.same(shape(), [[1, null], [2, 'add'], [1, null]]);
    world.mix(ids[2], [0, 0, 20, 10], 'add');
    t.same(shape(), [[1, null], [1, 'add'], [1, 'add'], [1, null]]);
    world.mix(ids[1], null, null);
    world.mix(ids[2], null, null);
    t.same(shape(), [[4, null]]);
    const ink = new Ink.Ink();
    const paper = new Paper.Paper(ink);
    ink.stroke(-50, 20, 50, 20, 4, [0, 1, 0, 1]);
    ink.use({clip: [-10, -40, 10, 40], blend: null});
    ink.stroke(-50, 0, 50, 0, 4, [1, 0, 0, 1]);
    t.same(ink.runs(0).map(({from, count, mix}) => [from, count, Boolean(mix)]), [[0, 1, false], [1, 1, true]]);
    t.same([paper.solid(0, 0), paper.solid(30, 0), paper.solid(30, 20)], [true, false, true]);
    t.end();
});

test('旧扩展的写法：out 参数、while、可写的全局变量', t => {
    const code = `float total;
void turn (inout vec2 p, out float n) { p = p.yx; n = p.x; }
vec4 shade (Surface s) { vec2 p = s.uv; float n; turn(p, n); int i = 0; while (i < 3) { i++; } total = n; return vec4(p, total, 1.0); }`;
    t.throws(() => glsl.translate(code, 'g_', new Map()), /全局变量/);
    const wgsl = glsl.translate(code, 'g_', new Map(), {loose: true}).code;
    t.match(wgsl, /var<private> g_total: f32;/);
    t.match(wgsl, /p_in: ptr<function, vec2<f32>>/);
    t.match(wgsl, /while \(/);
    t.end();
});
