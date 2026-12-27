const test = require('tap').test;
const path = require('path');
const makeTestVM = require('../fixtures/make-test-vm');
const {readFileToBuffer} = require('../fixtures/readProjectFile');
const {TilemapStore, BUILTIN_TAGS, TAG_BASE, VERSION} = require('../../src/engine/tilemap/tilemap');
const {makeCell} = require('../../src/engine/tilemap/tile-layer');
const {flowField, pathFrom, fourWay} = require('../../src/engine/tilemap/pathfind');
const {toRecord, applyRecord} = require('../../src/engine/tilemap/collab');

/*
 * 瓦片地图第二版：存档形状（标签按 id、瓦片上的 collide、标记、代价、能斜着走、单位、读旧档）、
 * 运行规则（谁都能换地图、「碰到」「贴着」是问的时候现算的、碰到的瓦片记在脚本上、停止还原、
 * 删瓦片集清格子、删标签不动别的）、新积木（找路走向、数瓦片、地图存档、移到某一格、图层的读写和渐变）。
 *
 * make-test-vm 没有渲染器：地图不会真的挂到 drawable 上，碰撞盒退成角色位置上 1×1 的一小块。
 * 数据和规则这一层照常。
 *
 * 地图 10 列 × 8 行、一格 16，地图角色在 (0, 0)：列 c 行 r 的中心在舞台 (-80 + (c + .5) × 16, 64 - (r + .5) × 16)。
 */

const DEFAULT_SB3 = path.resolve(__dirname, '../fixtures/default.sb3');
test('地图层被换下后重新挂回，已挂载或编号被复用时不覆盖', t => {
    const vm = makeTestVM();
    const view = {layer: {data: () => ({})}, tint: [], parallax: [], map: {}};
    const skin = {source: view, wearers: new Set(), refresh () {}, touch () {}};
    const calls = [];
    const renderer = {tilemap: {getSkin: () => skin}, updateDrawableSkinId: (...args) => calls.push(args)};
    const sync = () => vm.runtime.tilemaps._syncView(renderer, {view, drawableID: 2, skinId: 9}, false);
    sync();
    skin.wearers.add(2);
    sync();
    skin.wearers.clear();
    skin.source = {};
    sync();
    t.same(calls, [[2, 9]]);
    vm.quit();
    t.end();
});

const cx = c => -80 + ((c + 0.5) * 16);
const cy = r => 64 - ((r + 0.5) * 16);

const setup = async () => {
    const vm = makeTestVM();
    await vm.loadProject(readFileToBuffer(DEFAULT_SB3));
    const rt = vm.runtime;
    const tm = rt.tilemaps;
    const mapTarget = rt.targets.find(t => !t.isStage);
    await vm.duplicateSprite(mapTarget.id);
    const player = rt.targets.find(t => !t.isStage && t !== mapTarget);
    mapTarget.setXY(0, 0);
    // 瓦片信息故意用按位的旧写法给（示例、导入器手里是这种）：进来就该换成 collide + 标签 id
    const tileset = tm.addTileset(mapTarget, {
        name: '砖', tileWidth: 16, tileHeight: 16,
        tiles: {
            1: {name: '墙', tags: 1},
            2: {name: '金币', tags: 4},
            3: {name: '草'},
            4: {name: '台', tags: 2},
            5: {name: '泥', cost: 5},
            6: {name: '水面', tags: 8}
        }
    });
    const map = tm.addMap(mapTarget, {name: '关 1', cols: 10, rows: 8, tileWidth: 16, tileHeight: 16, layers: ['地面', '东西']});
    const ground = map.getLayer('地面');
    const things = map.getLayer('东西');
    const slot = map.slotOf(tileset.id);
    // 一堵墙：第 5 列从上到下只留最底下两格的口子
    for (let r = 0; r < 6; r++) ground.set(5, r, makeCell(1, slot));
    things.set(2, 2, makeCell(2, slot));
    if (!vm.extensionManager.isExtensionLoaded('gandiTilemap')) vm.extensionManager.loadExtensionIdSync('gandiTilemap');
    const fn = op => {
        const found = rt.getOpcodeFunction(`gandiTilemap_${op}`);
        if (typeof found !== 'function') throw new Error(`没有这块积木：${op}`);
        return found;
    };
    // 一个 as() 就是一段脚本：thread 是它自己的
    const as = target => ({target, stackFrame: {}, yield () {}, thread: {}});
    const store = tm.storeOf(mapTarget);
    const idOf = name => store.tags.find(tag => tag.name === name).id;
    return {vm, rt, tm, mapTarget, player, tileset, map, ground, things, slot, fn, as, store, idOf};
};

test('批量调整大瓦片脚底和微调只重建一次图集，恢复时保留动画', async t => {
    const {tm, mapTarget, tileset} = await setup();
    tileset.setTile(1, {span: [2, 2], frames: 3, origin: [0, -16]});
    tileset.setTile(2, {span: [2, 2]});
    let rebuilds = 0;
    const refresh = tm.tilesetChanged.bind(tm);
    tm.tilesetChanged = (...args) => {
        rebuilds++;
        refresh(...args);
    };
    const origin = [-7, -7];
    tm.setTileOrigins(mapTarget, tileset, [[1, origin], [2, origin]]);
    t.equal(rebuilds, 1);
    t.same(tileset.tiles[1].origin, origin);
    t.same(tileset.tiles[2].origin, origin);
    t.not(tileset.tiles[1].origin, tileset.tiles[2].origin);
    tm.setTileOrigins(mapTarget, tileset, [[1, [0, -16]], [2, null]]);
    t.equal(rebuilds, 2);
    t.same(tileset.tiles[1].origin, [0, -16]);
    t.equal(tileset.tiles[1].frames, 3);
    t.notOk(tileset.tiles[2].origin);
});

test('地形笔画上或擦掉石块，同一笔更新相接的泥土并可一起撤销', async t => {
    const {vm, tm, mapTarget, map, tileset, things, slot} = await setup();
    const stone = tm.addTileset(mapTarget, {name: '石', tileWidth: 16, tileHeight: 16});
    for (const set of [tileset, stone]) {
        set.columns = 3;
        set.count = 3;
    }
    const rock = tm.addTerrain(mapTarget, stone, {name: '石', mode: 'edge', tiles: {1: 0, 2: 8}, joinWith: [tileset.id]});
    const dirt = tm.addTerrain(mapTarget, tileset, {name: '土', mode: 'edge', tiles: {1: 0, 2: 2, 3: 514}, joinWith: [rock.id]});
    const rockSlot = map.slotOf(stone.id);
    const paint = (set, terrain, c, on) => tm.terrainEdits(mapTarget, map, things, set, terrain, [[c, 5]], on);
    things.set(2, 5, makeCell(1, slot));
    const edits = paint(stone, rock, 3, true);
    t.equal(things.get(2, 5), makeCell(1, slot), '计算不提前写地图');
    const undo = tm.paint(mapTarget, things, edits);
    t.equal(things.get(2, 5), makeCell(3, slot), '泥土切到朝右过渡');
    t.equal(things.get(3, 5), makeCell(2, rockSlot), '石头朝左连接');
    tm.paint(mapTarget, things, paint(stone, rock, 3, false));
    t.equal(things.get(2, 5), makeCell(1, slot), '擦除相邻石块恢复泥土边');
    tm.paint(mapTarget, things, edits);
    tm.paint(mapTarget, things, undo);
    t.equal(things.get(2, 5), makeCell(1, slot));
    t.equal(things.get(3, 5), 0);
    things.set(2, 5, 0);
    things.set(3, 5, makeCell(1, rockSlot));
    tm.paint(mapTarget, things, paint(tileset, dirt, 2, true));
    t.equal(things.get(3, 5), makeCell(2, rockSlot), '反过来画泥土时石块也切换');
    vm.stopAll();
});

test('瓦片变换分层叠加，单格覆盖同种，停止还原且不修改格子', async t => {
    const {vm, tm, player, ground, slot, fn, as} = await setup();
    let now = 1000;
    tm.animationNow = () => now;
    const set = (PROP, VALUE, args = {}) => fn('setTileTransform')({
        LAYER: '地面', COL: 5, ROW: 3, SCOPE: 'single', PROP, VALUE, ...args
    }, as(player));
    const chunk = ground.getChunk(0, 0);
    const version = chunk.version;
    const kind = {SCOPE: 'kind'};
    set('angle', 5, {...kind, COL: 0});
    t.notOk(ground.live && ground.live.transforms, '空格没有同种瓦片');
    set('pivotY', -8, kind);
    const state = ground.live.transforms;
    now += 500;
    set('angle', -3, {...kind, TO1: 3, PERIOD1: 2, WAVE1: 'sine', PHASE1: 'random'});
    const common = state.rules.get(makeCell(1, slot));
    t.same(common.angle, [-3, 3, -2, 0.25]);
    t.equal(common.pivotY[0], -8);
    set('angle', 12, {TO1: 18, PERIOD1: 1, WAVE1: 'triangle'});
    const local = state.chunkAt(0, 0).rules.get((3 * 32) + 5);
    t.same(local.angle, [12, 18, 1, 1.5]);
    set('angle', 20);
    t.same(local.angle, [20, 20, 0, 0], '固定值停止该项动画');
    set('alpha', 200);
    set('color', '#ff8800');
    set('scale', 75);
    set('scaleY', 120);
    t.equal(local.color[0], 0xff8800);
    t.equal(local.alpha[0], 100);
    t.equal(local.scaleX[0], 75);
    t.equal(local.scaleY[0], 120);
    t.equal(chunk.version, version);
    t.equal(ground.data().get(5, 3), makeCell(1, slot));
    set('reset', 0);
    t.notOk(state.chunkAt(0, 0));
    t.equal(common.angle[2], -2);
    set('reset', 0, kind);
    t.notOk(ground.live.transforms);
    set('x', 5);
    vm.stopAll();
    t.notOk(ground.live && ground.live.transforms);
});

test('存档是 v2：标签带 id、瓦片上存 collide 和标签 id、单位是百分比和 #rrggbb', async t => {
    const {vm, tm, mapTarget, map, tileset, ground, idOf} = await setup();
    tm.addMarker(mapTarget, map, {type: '出生点', x: 24, y: 24});
    tm.addMarker(mapTarget, map, {type: '史莱姆', x: 40, y: 40, props: {血量: 3}, sprite: '史莱姆', effect: {id: 'e1'}});
    tm.addMarker(mapTarget, map, {type: '终点', x: 0, y: 0, w: 32, h: 16});
    tm.updateMap(mapTarget, map, {diagonal: true});
    tm.updateLayer(mapTarget, map, ground, {opacity: 0.5, tint: [1, 0.5, 0], parallax: [0.5, 1], receive: 40, cast: true});
    tm.setTile(mapTarget, tileset, 3, {cast: 'wall'});
    const json = tm.serializeTarget(mapTarget);
    t.equal(json.v, VERSION);
    t.equal(json.v, 2);
    t.same(json.tags.map(tag => tag.name), ['梯子', '水', '危险'], '自己加的三枚；实心、平台不在表里');
    t.ok(json.tags.every(tag => typeof tag.id === 'string' && tag.id.length > 0), '每枚都有 id');
    t.notOk('flags' in json);
    const tiles = json.tilesets[0].tiles;
    t.same(tiles[1], {name: '墙', collide: 'solid'}, '实心写成 collide，不写位');
    t.same(tiles[4], {name: '台', collide: 'platform'});
    t.same(tiles[2], {name: '金币', tags: [idOf('梯子')]}, '自己的标签存的是 id');
    t.same(tiles[6], {name: '水面', tags: [idOf('水')]});
    t.same(tiles[3], {name: '草', cast: 'wall'}, '挡光四种里的一种');
    t.equal(tiles[5].cost, 5);
    t.notOk('props' in tiles[5], '代价不再借自定义属性');
    t.equal(json.maps[0].diagonal, true);
    t.equal(json.maps[0].markers.length, 3);
    t.notOk('objects' in json.maps[0]);
    t.equal(json.maps[0].markers[1].sprite, '史莱姆');
    t.same(json.maps[0].markers[1].effect, {id: 'e1'}, '留给别的线的键原样带着');
    t.notOk('sprite' in json.maps[0].markers[0], '可省的键没有就不写');
    t.equal(json.maps[0].markers[2].width, 32, '区域的大小叫 width / height');
    t.equal(json.maps[0].markers[2].height, 16);
    t.notOk('w' in json.maps[0].markers[2]);
    const layer = json.maps[0].layers[0];
    t.equal(layer.opacity, 50, '不透明度 0–100');
    t.equal(layer.tint, '#ff8000', '颜色 #rrggbb');
    t.same(layer.parallax, [50, 100], '视差是百分比');
    t.equal(layer.receive, 40, '受光 0–100');
    t.equal(layer.cast, true, '挡光叫 cast');
    t.notOk('shadow' in layer);

    // 整个作品存一遍：地图在角色的 gandi.tilemap 里
    const project = JSON.parse(vm.toJSON());
    const saved = project.targets.find(x => x.name === mapTarget.getName());
    t.equal(saved.gandi.tilemap.v, 2);

    // 原样读回来
    const back = TilemapStore.fromJSON(JSON.parse(JSON.stringify(json)));
    const expected = JSON.parse(JSON.stringify(json));
    // current 是「这个角色显示第几张」，记在角色上，不在这份数据自己身上
    delete expected.current;
    t.same(JSON.parse(JSON.stringify(back.toJSON())), expected, '读回来再写出去一模一样');
    t.equal(back.maps[0].markers[1].props.血量, 3);
    t.equal(back.maps[0].layers[0].opacity, 0.5, '内存里还是 0–1，画的时候直接用');
    t.equal(back.tilesets[0].costOf(5), 5);
    t.equal(back.tilesets[0].costOf(3), 1);
    t.equal(back.tilesets[0].tagsOf(1), 1, '读回来现编成位');
    t.equal(back.tilesets[0].tagsOf(2), 4);
    t.equal(back.tilesets[0].tagsOf(6), 8);
    t.equal(tileset.tagsOf(2), 4);
    t.end();
});

test('读旧存档（v1）：位掩码、objects、props.代价、0–1 的数、数组颜色自动转', t => {
    const store = TilemapStore.fromJSON({
        v: 1,
        flags: ['实心', '平台', '梯子', '水', '危险'],
        tints: [[1, 0, 0, 1]],
        tilesets: [{
            id: 'ts', name: '旧', tileWidth: 16, tileHeight: 16,
            tiles: {3: {name: '墙', flags: 1, props: {代价: 4, 伤害: 2}}, 4: {flags: 20}, 7: {props: {代价: 9}}}
        }],
        maps: [{
            id: 'm', name: '旧图', cols: 4, rows: 4, tileWidth: 16, tileHeight: 16, tilesets: ['ts'],
            layers: [{id: 'L', name: '层', opacity: 0.5, tint: [1, 0.5, 0], parallax: [0.5, 1], receive: false, shadow: true}],
            objects: [{id: 'o', type: '出生点', x: 8, y: 8}, {id: 'p', type: '终点', x: 16, y: 16, w: 32, h: 16, props: {下一关: '2'}}]
        }]
    });
    t.same(store.tags.map(tag => tag.name), ['梯子', '水', '危险']);
    t.same(store.tags.map(tag => tag.id), ['old0', 'old1', 'old2'], '旧标签的 id 是定死的：两个人各自读同一份旧档，读出来一样');
    t.equal(store.tilesets[0].tagsOf(3), 1);
    t.equal(store.tilesets[0].tagsOf(4), 20, '编出来的位和原来一样');
    t.same(store.tilesets[0].tiles[4].tags, ['old0', 'old2']);
    t.equal(store.tilesets[0].costOf(3), 4);
    t.same(store.tilesets[0].tiles[3].props, {伤害: 2}, '别的自定义属性留着');
    t.equal(store.tilesets[0].costOf(7), 9);
    t.notOk('props' in store.tilesets[0].tiles[7], '只剩代价的属性表整个拿掉');
    t.equal(store.maps[0].markers.length, 2);
    t.equal(store.maps[0].markers[1].props.下一关, '2');
    const json = JSON.parse(JSON.stringify(store.toJSON()));
    t.equal(json.v, 2);
    t.notOk('flags' in json);
    t.notOk('objects' in json.maps[0]);
    t.same(json.tilesets[0].tiles[3], {name: '墙', collide: 'solid', cost: 4, props: {伤害: 2}});
    t.same(json.maps[0].layers[0].opacity, 50);
    t.same(json.maps[0].layers[0].tint, '#ff8000');
    t.same(json.maps[0].layers[0].parallax, [50, 100]);
    t.same(json.maps[0].layers[0].receive, 0);
    t.same(json.maps[0].layers[0].cast, true);
    t.same(json.maps[0].markers[1].width, 32);
    t.same(json.tints, ['#ff0000']);
    t.end();
});

test('标签：内置两枚的键带下划线；自己加的按 id 记，删一枚别的都不动，还能放回来', async t => {
    const {tm, mapTarget, tileset, store, idOf} = await setup();
    t.same(BUILTIN_TAGS, ['_solid_', '_platform_']);
    t.equal(TAG_BASE, 2);
    t.equal(store.tagMask('_solid_'), 1);
    t.equal(store.tagMask('_platform_'), 2);
    t.equal(store.tagMask('梯子'), 4);
    t.equal(store.tagMask('水'), 8);
    t.equal(store.tagMask(idOf('水')), 8, '按 id 也找得到');
    t.equal(store.tagMask('没有这枚'), 0);
    t.equal(tm.addTag(mapTarget, '_solid_'), null, '不能叫内置的键');
    t.equal(tm.addTag(mapTarget, 'solid'), null, '导入器里常见的 solid 也拦');
    t.equal(tm.addTag(mapTarget, '实心'), null, '也不能叫内置的那两个字');
    t.equal(tm.addTag(mapTarget, '水'), null, '重名');
    const coin = tm.addTag(mapTarget, '金币');
    t.ok(coin && typeof coin.id === 'string' && coin.name === '金币', '给回新标签');
    t.equal(store.tagMask('金币'), 32);
    const vine = idOf('梯子');
    t.ok(tm.renameTag(mapTarget, vine, '藤蔓'));
    t.equal(store.tagMask('藤蔓'), 4);
    t.equal(idOf('藤蔓'), vine, '改名不换 id');
    t.notOk(tm.renameTag(mapTarget, vine, '水'), '改成别人的名字不行');
    // 瓦片 2 带「藤蔓」，瓦片 6 带「水」
    t.equal(tm.tagUsage(mapTarget, vine), 1);
    t.equal(tm.setTileTag(mapTarget, tileset, 6, coin.id, true), true);
    tm.setTile(mapTarget, tileset, 6, {collide: 'solid'});
    t.equal(tileset.tagsOf(6), 1 | 8 | 32);
    const before = JSON.stringify(tileset.tiles[6]);
    const record = tm.removeTag(mapTarget, vine);
    t.ok(record, '删掉第一枚（藤蔓）');
    t.same(store.tags.map(tag => tag.name), ['水', '危险', '金币']);
    t.equal(tileset.tagsOf(2), 0, '原来只带藤蔓的瓦片：没有标签了');
    t.notOk('tags' in tileset.tiles[2]);
    t.equal(JSON.stringify(tileset.tiles[6]), before, '别的瓦片存的东西一个字没动');
    t.equal(tileset.hasTag(6, idOf('水')), true);
    t.equal(tileset.hasTag(6, coin.id), true);
    t.equal(tileset.tagsOf(6) & 1, 1, '实心还在');
    t.equal((tileset.tagsOf(6) & store.tagMask('水')) !== 0, true, '掩码是现编的：位换了，问的结果不变');
    t.equal((tileset.tagsOf(6) & store.tagMask('危险')) !== 0, false);
    t.equal(tileset.tagsOf(1), 1, '只带实心的不受影响');
    t.ok(tm.restoreTag(mapTarget, record), '放回来');
    t.same(store.tags.map(tag => tag.name), ['藤蔓', '水', '危险', '金币'], '回到原来的位置');
    t.equal(tileset.hasTag(2, vine), true, '原来带着它的瓦片重新带上');
    t.equal(tm.setTileTag(mapTarget, tileset, 2, vine), false, '不说贴还是撕：反过来');
    t.equal(tm.setTileTag(mapTarget, tileset, 2, vine), true);
    t.end();
});

test('格子积木：设、读、判、数；「空」的几种写法；碰到的瓦片直接换', async t => {
    const {tm, player, things, fn, as} = await setup();
    const u = as(player);
    t.equal(fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, u), '金币');
    t.equal(fn('tileAt')({LAYER: '东西', COL: 0, ROW: 0}, u), '', '空格子读出来是空字符串');
    t.equal(fn('isTile')({LAYER: '东西', COL: 0, ROW: 0, TILE: '_empty_'}, u), true, '是「空」');
    t.equal(fn('isTile')({LAYER: '东西', COL: 0, ROW: 0, TILE: '空'}, u), true, '下拉上的字也认');
    t.equal(fn('isTile')({LAYER: '东西', COL: 0, ROW: 0, TILE: 0}, u), true, '0 也认');
    t.equal(fn('isTile')({LAYER: '东西', COL: 0, ROW: 0, TILE: ''}, u), true, '空字符串也认');
    t.equal(fn('isTile')({LAYER: '东西', COL: 2, ROW: 2, TILE: '金币'}, u), true);
    t.equal(fn('isTile')({LAYER: '东西', COL: 2, ROW: 2, TILE: '_empty_'}, u), false);
    fn('setTile')({LAYER: '东西', COL: 3, ROW: 2, TILE: '金币'}, u);
    fn('setTile')({LAYER: '东西', COL: 4, ROW: 2, TILE: '金币'}, u);
    fn('setTile')({LAYER: '东西', COL: 4, ROW: 2, TILE: '没有这块'}, u);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '金币'}, u), 3);
    // 抄一格：源是空的，抄过去也是空的
    fn('setTile')({LAYER: '东西', COL: 4, ROW: 2, TILE: fn('tileAt')({LAYER: '东西', COL: 9, ROW: 7}, u)}, u);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '金币'}, u), 2);
    fn('setTile')({LAYER: '东西', COL: 4, ROW: 2, TILE: fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, u)}, u);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '金币'}, u), 3);
    fn('turnTile')({LAYER: '东西', COL: 3, ROW: 2, TURN: 'flipH'}, u);
    fn('tintTile')({LAYER: '东西', COL: 3, ROW: 2, COLOR: '#ff0000'}, u);
    t.equal(fn('isTile')({LAYER: '东西', COL: 3, ROW: 2, TILE: '金币'}, u), true, '翻转、染色了还是同一块瓦片');
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '金币'}, u), 3);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '_empty_'}, u), 0, '空不数');
    t.ok(things.runtime, '改的是运行时那一份');
    t.equal(things.get(3, 2), 0, '编辑器里画的那一份没动');

    // 站到金币上：碰到 → 设为空
    player.setXY(cx(2), cy(2));
    t.equal(fn('isTouchingTile')({TAG: '梯子'}, u), true, '金币带的是第一枚自己的标签（梯子那一枚）');
    t.equal(fn('hitTileValue')({PROP: 'col'}, u), 2);
    t.equal(fn('hitTileValue')({PROP: 'row'}, u), 2);
    t.equal(fn('hitTileValue')({PROP: 'name'}, u), '金币');
    t.equal(fn('hitTileValue')({PROP: 'x'}, u), cx(2));
    fn('setHitTile')({TILE: '_empty_'}, u);
    t.equal(fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, u), '');
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '金币'}, u), 2);
    t.equal(fn('isTouchingTile')({TAG: '梯子'}, u), false);

    fn('fillTiles')({LAYER: '东西', COL: 0, ROW: 6, COL2: 3, ROW2: 7, TILE: '草'}, u);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '草'}, u), 8);
    fn('replaceTiles')({LAYER: '东西', FROM: '草', TO: '泥'}, u);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '泥'}, u), 8);
    fn('clearLayer')({LAYER: '东西'}, u);
    t.equal(fn('tileCount')({LAYER: '东西', TILE: '泥'}, u), 0);

    tm.resetRuntime();
    t.equal(fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, u), '金币', '停止后回到画好的样子');
    t.end();
});

test('侦测标签：舞台坐标与行列分别查询同一格', async t => {
    const {player, mapTarget, things, fn, as} = await setup();
    const u = as(player);
    const cell = (COL, ROW, TAG) => fn('isTagAtCell')({COL, ROW, TAG}, u);
    const stage = (X, Y, TAG) => fn('isTagAt')({X, Y, TAG}, u);
    t.ok(cell(5, 3, '_solid_'));
    t.notOk(cell(4, 3, '_solid_'));
    t.ok(stage(cx(2), cy(2), '梯子'));
    t.notOk(stage(2, 2, '梯子'));
    t.ok(cell(2, 2, '梯子'));
    mapTarget.setXY(32, -16);
    t.ok(cell(2, 2, '梯子'));
    t.ok(stage(cx(2) + 32, cy(2) - 16, '梯子'));
    t.notOk(cell(2, 2, '未知标签'));
    things.collide = false;
    t.notOk(cell(2, 2, '梯子'));
    t.notOk(stage(cx(2) + 32, cy(2) - 16, '梯子'));
});

test('「贴着」「碰到」是问的时候现算的：沿地图移动、直接挪过去都对', async t => {
    const {player, ground, slot, fn, as} = await setup();
    const u = as(player);
    player.setXY(cx(3), cy(3));
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '_solid_'}, u), false, '离墙还远');
    for (let i = 0; i < 20; i++) fn('moveAlong')({DX: 3, DY: 0}, u);
    t.ok(player.x < 0 && player.x > -2, `停在墙跟前：${player.x}`);
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '_solid_'}, u), true);
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '实心'}, u), true, '下拉上的字也认');
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: 'solid'}, u), true, '不带下划线的英文也认');
    t.equal(fn('isAgainst')({SIDE: 'left', TAG: '_solid_'}, u), false);
    t.equal(fn('isAgainst')({SIDE: 'up', TAG: '_solid_'}, u), false);
    t.equal(fn('hitTileValue')({PROP: 'col'}, u), 5, '贴着的那一格记成了碰到的瓦片');
    t.equal(fn('hitTileValue')({PROP: 'row'}, u), 3);
    t.equal(fn('isTouchingTile')({TAG: '_solid_'}, u), true, '被墙挡在外面：碰撞盒外扩 1 个单位压到了，算碰到');
    t.equal(fn('isTagAt')({X: cx(5), Y: cy(3), TAG: '_solid_'}, u), true);
    t.equal(fn('isTagAt')({X: cx(4), Y: cy(3), TAG: '_solid_'}, u), false);
    t.equal(fn('rayDistance')({DIR: 'left', TAG: '_solid_'}, u), 2000, '量不到是 2000，不是 Infinity');
    // 用别的积木挪走：马上就不算了，不用等下一次「沿地图移动」
    player.setXY(cx(1), cy(1));
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '_solid_'}, u), false);
    t.equal(fn('isTouchingTile')({TAG: '_solid_'}, u), false);
    // 用别的积木挪到墙跟前（没走过「沿地图移动」）：也算贴着
    player.setXY(-1.2, cy(2));
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '_solid_'}, u), true, '右边 1 个单位以内有墙');
    t.equal(fn('hitTileValue')({PROP: 'row'}, u), 2);
    player.setXY(-2.2, cy(2));
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '_solid_'}, u), false, '离了 1.7：不算');
    t.equal(fn('isTouchingTile')({TAG: '_solid_'}, u), false);
    // 墙的另一边贴着
    player.setXY(16 + 0.9, cy(2));
    t.equal(fn('isAgainst')({SIDE: 'left', TAG: '_solid_'}, u), true);
    t.equal(fn('isAgainst')({SIDE: 'right', TAG: '_solid_'}, u), false);

    // 脚下：一块地、一块平台
    ground.set(1, 5, makeCell(1, slot));
    ground.set(8, 5, makeCell(4, slot));
    const top = 64 - (5 * 16);
    player.setXY(cx(1), top + 0.5);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), true, '站在地上');
    t.equal(fn('isAgainst')({SIDE: 'up', TAG: '_solid_'}, u), false);
    player.setXY(cx(1), top + 0.5 + 3);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), false, '离地 3 个单位');
    player.setXY(cx(1), top - 16 - 0.5 - 0.6);
    t.equal(fn('isAgainst')({SIDE: 'up', TAG: '_solid_'}, u), true, '头顶 1 个单位以内是这块地的底');
    player.setXY(cx(8), top + 0.5);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_platform_'}, u), true, '站在平台上');
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), true, '站在平台上，脚下算实心');
    player.setXY(cx(8), top + 0.5 - 4);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_platform_'}, u), false, '身子还在平台里（正从下面穿上来）：没站住');
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), false);

    player.setXY(cx(1), cy(1));
    t.ok(Math.abs(fn('rayDistance')({DIR: 'right', TAG: '_solid_'}, u) - (0 - cx(1) - 0.5)) < 0.01, '向右到墙的距离');
    t.equal(fn('cellUnder')({WHO: '_myself_', AXIS: 'col'}, u), 1);
    t.equal(fn('cellUnder')({WHO: '我', AXIS: 'row'}, u), 1);
    t.equal(fn('cellAt')({X: cx(7), Y: cy(6), AXIS: 'row'}, u), 6);
    t.equal(fn('cellPoint')({COL: 7, ROW: 6, XY: 'x'}, u), cx(7));
    fn('goToCell')({COL: 7, ROW: 6}, u);
    t.same([player.x, player.y], [cx(7), cy(6)], '移到某一格：格子正中间');
    t.end();
});

test('碰到的瓦片记在脚本上：别的脚本碰到了别的，这段脚本读到的还是自己那一格', async t => {
    const {player, things, slot, fn, as} = await setup();
    things.set(7, 2, makeCell(6, slot));
    const hatScript = as(player);
    const otherScript = as(player);
    const thirdScript = as(player);
    player.setXY(cx(2), cy(2));
    t.equal(fn('whenTouchTile')({EVENT: 'touch', TAG: '梯子'}, hatScript), true, '帽子成立：这段脚本起来了');
    // 这段脚本等了一下；这期间角色走到了别处，另一段脚本在问别的
    player.setXY(cx(7), cy(2));
    t.equal(fn('isTouchingTile')({TAG: '水'}, otherScript), true);
    t.equal(fn('hitTileValue')({PROP: 'col'}, otherScript), 7);
    t.same(hatScript.thread.hatParam, {COL: 2, ROW: 2}, '碰到时的坐标不会被其他脚本覆盖');
    t.equal(fn('hitTileValue')({PROP: 'col'}, hatScript), 2, '帽子起的脚本读到的还是触发它的那一格');
    t.equal(fn('hitTileValue')({PROP: 'col'}, thirdScript), 7, '自己没找过的脚本：读角色身上最近的那一次');
    fn('setHitTile')({TILE: '_empty_'}, hatScript);
    t.equal(fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, hatScript), '', '挖掉的是金币那一格');
    t.equal(fn('tileAt')({LAYER: '东西', COL: 7, ROW: 2}, hatScript), '水面', '不是别的脚本碰到的那一格');

    // 「离开」：一开始没碰着不算离开；碰过再走开才算，这时「碰到的瓦片」是刚才那一格
    player.tilemapSeen = null;
    const leaveScript = as(player);
    player.setXY(cx(0), cy(7));
    t.equal(fn('whenTouchTile')({EVENT: 'leave', TAG: '水'}, leaveScript), false);
    player.setXY(cx(7), cy(2));
    t.equal(fn('whenTouchTile')({EVENT: 'leave', TAG: '水'}, leaveScript), false);
    player.setXY(cx(0), cy(7));
    t.equal(fn('whenTouchTile')({EVENT: 'leave', TAG: '水'}, leaveScript), true);
    t.equal(fn('hitTileValue')({PROP: 'col'}, leaveScript), 7);
    t.same(leaveScript.thread.hatParam, {COL: 7, ROW: 2}, '离开时得到上一次碰到的坐标');
    t.equal(fn('hitTileValue')({PROP: 'name'}, leaveScript), '水面');
    t.end();
});

test('找路走向：绕过墙走到另一边', async t => {
    const {player, fn, as} = await setup();
    const u = as(player);
    player.setXY(cx(3), cy(1));
    const goal = [cx(8), cy(1)];
    t.equal(fn('canReach')({X: goal[0], Y: goal[1]}, u), true);
    let steps = 0;
    let stuck = 0;
    let length = 0;
    for (; steps < 600; steps++) {
        if (Math.hypot(player.x - goal[0], player.y - goal[1]) < 1.5) break;
        const x = player.x;
        const y = player.y;
        fn('walkToXY')({X: goal[0], Y: goal[1], STEPS: 2}, u);
        const moved = Math.hypot(player.x - x, player.y - y);
        length += moved;
        if (moved < 0.05) stuck++;
    }
    t.ok(steps < 600, `走到了，用了 ${steps} 次`);
    t.equal(stuck, 0, '没有一次卡住');
    t.ok(length > 150, `是绕着走的（直线只有 80）：${Math.round(length)}`);
    t.end();
});

test('换成地图：谁都能换、下一张 / 上一张、发帽子、停止换回去', async t => {
    const {vm, rt, tm, mapTarget, player, fn, as} = await setup();
    tm.addMap(mapTarget, {name: '关 2', cols: 10, rows: 8, tileWidth: 16, tileHeight: 16});
    tm.addMap(mapTarget, {name: '关 3', cols: 10, rows: 8, tileWidth: 16, tileHeight: 16});
    const hats = [];
    const startHats = rt.startHats.bind(rt);
    rt.startHats = (opcode, fields, target, param, sceneId) => {
        if (opcode === 'gandiTilemap_whenMapSwitched') hats.push(param.tilemap.map);
        return startHats(opcode, fields, target, param, sceneId);
    };
    const u = as(player);
    t.equal(fn('mapValue')({PROP: 'name'}, u), '关 1');
    fn('switchMap')({MAP: '_next_'}, u);
    t.equal(mapTarget.currentTilemap, 1, '玩家执行的，地图角色换了');
    t.equal(fn('mapValue')({PROP: 'index'}, u), 2);
    fn('switchMap')({MAP: '下一张'}, u);
    t.equal(mapTarget.currentTilemap, 2);
    fn('switchMap')({MAP: '_next_'}, u);
    t.equal(mapTarget.currentTilemap, 0, '到头回到第一张');
    fn('switchMap')({MAP: '_previous_'}, u);
    t.equal(mapTarget.currentTilemap, 2);
    fn('switchMap')({MAP: '关 2'}, u);
    t.equal(mapTarget.currentTilemap, 1);
    fn('switchMap')({MAP: '关 2'}, u);
    t.same(hats, ['关 2', '关 3', '关 1', '关 3', '关 2'], '每真换一次发一次，换到自己那一张不发');
    // 帽子的判据
    const hat = fn('whenMapSwitched');
    const switched = {target: player, thread: {hatParam: {tilemap: {map: '关 2', id: 'x'}}}};
    t.equal(hat({MAP: '_any_'}, switched), true);
    t.equal(switched.thread.hatParam.MAP_NAME, '关 2');
    t.equal(hat({MAP: '关 2'}, {target: player, thread: {hatParam: {tilemap: {map: '关 2', id: 'x'}}}}), true);
    t.equal(hat({MAP: '关 3'}, {target: player, thread: {hatParam: {tilemap: {map: '关 2', id: 'x'}}}}), false);
    t.equal(hat({MAP: '_any_'}, {target: player, thread: {}}), false, '不是换地图起的线程不算');
    // 运行中存档：存的是换之前那一张
    t.equal(tm.serializeTarget(mapTarget).current, 0);
    vm.stopAll();
    t.equal(mapTarget.currentTilemap, 0, '停止后换回编辑器里停着的那一张');
    // 编辑器换的不还原
    tm.switchMap(mapTarget, '关 3');
    vm.stopAll();
    t.equal(mapTarget.currentTilemap, 2);
    t.end();
});

test('地图存档：读出来、改乱、读回去', async t => {
    const {player, fn, as} = await setup();
    const u = as(player);
    fn('setTile')({LAYER: '东西', COL: 7, ROW: 7, TILE: '草'}, u);
    fn('tintTile')({LAYER: '东西', COL: 7, ROW: 7, COLOR: '#00ff00'}, u);
    const saved = fn('snapshot')({}, u);
    t.equal(typeof saved, 'string');
    t.ok(saved.length > 20 && saved.length < 2000, `一小串字：${saved.length}`);
    const parsed = JSON.parse(saved);
    t.equal(parsed.v, 1, '版本字段叫 v');
    t.same(parsed.tints, ['#00ff00'], '颜色是 #rrggbb');
    fn('clearLayer')({LAYER: '东西'}, u);
    fn('clearLayer')({LAYER: '地面'}, u);
    t.equal(fn('tileAt')({LAYER: '地面', COL: 5, ROW: 0}, u), '');
    fn('restore')({DATA: saved}, u);
    t.equal(fn('tileAt')({LAYER: '地面', COL: 5, ROW: 0}, u), '墙');
    t.equal(fn('tileAt')({LAYER: '东西', COL: 7, ROW: 7}, u), '草');
    t.equal(fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, u), '金币');
    t.equal(fn('snapshot')({}, u), saved, '再存一次是同一串字');
    fn('restore')({DATA: '不是存档'}, u);
    fn('restore')({DATA: JSON.stringify({v: 1, map: '别的地图', layers: {}})}, u);
    t.equal(fn('tileAt')({LAYER: '地面', COL: 5, ROW: 0}, u), '墙', '读不懂的、别的地图的：什么都不做');
    t.end();
});

test('标记：移过去、数、读属性、区域、在标记处克隆', async t => {
    const {rt, tm, mapTarget, player, map, fn, as} = await setup();
    tm.addMarker(mapTarget, map, {type: '出生点', x: 24, y: 24});
    tm.addMarker(mapTarget, map, {type: '守卫点', x: 104, y: 24, props: {血量: 3}});
    tm.addMarker(mapTarget, map, {type: '守卫点', x: 136, y: 24, name: '队长', props: {血量: 9}});
    const region = tm.addMarker(mapTarget, map, {type: '终点', name: '码头', x: 128, y: 96, width: 32, height: 32});
    const u = as(player);
    fn('goToMarker')({INDEX: 1, TYPE: '出生点'}, u);
    t.same([player.x, player.y], [-80 + 24, 64 - 24]);
    fn('goToMarker')({INDEX: 9, TYPE: '出生点'}, u);
    t.same([player.x, player.y], [-80 + 24, 64 - 24], '没有第 9 个：不动');
    t.equal(fn('markerCount')({TYPE: '守卫点'}, u), 2);
    t.equal(fn('markerValue')({INDEX: 2, TYPE: '守卫点', PROP: '血量'}, u), 9);
    t.equal(fn('markerValue')({INDEX: 2, TYPE: '守卫点', PROP: 'name'}, u), '队长');
    t.equal(fn('markerValue')({INDEX: 2, TYPE: '守卫点', PROP: '种类'}, u), '守卫点');
    t.equal(fn('markerValue')({INDEX: 1, TYPE: '终点', PROP: 'width'}, u), 32);
    t.equal(fn('isInRegion')({TYPE: '终点'}, u), false);
    fn('goToMarker')({INDEX: 1, TYPE: '终点'}, u);
    t.same([player.x, player.y], [-80 + 144, 64 - 112], '区域取正中间');
    t.equal(fn('isInRegion')({TYPE: '终点'}, u), true);
    // 「离开」的帽子：一开始不在里面不算离开；进去过再出来才算
    const other = rt.targets.find(x => x.isStage);
    t.ok(other);
    player.tilemapSeen = null;
    player.setXY(0, 0);
    t.equal(fn('whenRegion')({EVENT: 'leave', TYPE: '终点'}, u), false);
    fn('goToMarker')({INDEX: 1, TYPE: '终点'}, u);
    t.equal(fn('whenRegion')({EVENT: 'leave', TYPE: '终点'}, u), false);
    t.equal(fn('whenRegion')({EVENT: 'enter', TYPE: '终点'}, u), true);
    t.equal(u.thread.hatParam.REGION, '码头');
    u.thread.hatParam = {};
    player.setXY(0, 0);
    t.equal(fn('whenRegion')({EVENT: 'leave', TYPE: '终点'}, u), true);
    t.equal(u.thread.hatParam.REGION, '码头');

    const before = player.sprite.clones.length;
    fn('cloneAtMarkers')({TYPE: '守卫点', SPRITE: '_myself_'}, u);
    t.equal(player.sprite.clones.length, before + 2);
    const clone = player.sprite.clones[player.sprite.clones.length - 1];
    t.equal(clone.x, -80 + 136);
    t.equal(fn('myMarkerValue')({PROP: '血量'}, as(clone)), 9);
    t.equal(fn('myMarkerValue')({PROP: 'name'}, as(clone)), '队长');
    t.equal(fn('myMarkerValue')({PROP: 'name'}, u), '', '本体不是从标记出生的');

    // 改标记：可省的键改成空就拿掉
    tm.updateMarker(mapTarget, map, region, {sprite: '宝箱'});
    t.equal(region.sprite, '宝箱');
    tm.updateMarker(mapTarget, map, region, {sprite: ''});
    t.notOk('sprite' in region);
    t.end();
});

test('地图缩放：就是地图角色的拉伸，压扁以后格子、贴着、沿地图移动都跟着', async t => {
    const {mapTarget, player, ground, slot, fn, as} = await setup();
    const u = as(player);
    fn('setMapScale')({X: 100, Y: 50}, u);
    t.same(mapTarget.stretch, [100, 50], '设的是地图角色，不是问的那个角色');
    t.same(player.stretch, [100, 100]);
    t.equal(fn('mapValue')({PROP: 'scaleX'}, u), 100);
    t.equal(fn('mapValue')({PROP: 'scaleY'}, u), 50);
    t.equal(fn('mapValue')({PROP: '高的缩放'}, u), 50, '下拉上的字也认');
    t.equal(fn('mapValue')({PROP: 'top'}, u), 32, '高压成一半');
    t.equal(fn('mapValue')({PROP: 'bottom'}, u), -32);
    t.equal(fn('mapValue')({PROP: 'left'}, u), -80, '宽不变');
    // 压扁以后行 r 的中心在 32 - (r + .5) × 8
    const sy = r => 32 - ((r + 0.5) * 8);
    t.equal(fn('cellAt')({X: cx(3), Y: sy(6), AXIS: 'row'}, u), 6);
    t.equal(fn('cellPoint')({COL: 3, ROW: 6, XY: 'y'}, u), sy(6));
    // 地板：第 7 行第 2 列。顶边在舞台 y = -24
    ground.set(2, 7, makeCell(1, slot));
    // 脚底离地板 0.8 个舞台单位（地图上是 1.6）：照舞台单位算，在 1 个单位以内，算贴着
    player.setXY(cx(2), -24 + 0.5 + 0.8);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), true, '竖着的 1 个单位按舞台算');
    player.setXY(cx(2), -24 + 0.5 + 1.5);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), false, '离开 1 个单位以上就不算');
    for (let i = 0; i < 20; i++) fn('moveAlong')({DX: 0, DY: -1}, u);
    t.ok(Math.abs(player.y - (-24 + 0.5)) < 0.1, `落在压扁的地板上：${player.y}`);
    t.equal(fn('isAgainst')({SIDE: 'down', TAG: '_solid_'}, u), true);
    fn('setMapScale')({X: 100, Y: 100}, u);
    t.equal(fn('mapValue')({PROP: 'top'}, u), 64, '设回 100 就复原');
    t.end();
});

test('地图的四条边、能斜着走跟着地图', async t => {
    const {tm, mapTarget, player, map, fn, as} = await setup();
    const u = as(player);
    t.equal(fn('mapValue')({PROP: 'left'}, u), -80);
    t.equal(fn('mapValue')({PROP: 'right'}, u), 80);
    t.equal(fn('mapValue')({PROP: 'top'}, u), 64);
    t.equal(fn('mapValue')({PROP: 'bottom'}, u), -64);
    mapTarget.setXY(10, -6);
    t.equal(fn('mapValue')({PROP: 'left'}, u), -70);
    t.equal(fn('mapValue')({PROP: 'top'}, u), 58);
    mapTarget.setXY(0, 0);
    // 从 (1, 1) 到 (3, 3)：不能斜走时第一步是正的方向，能斜走时是 135
    player.setXY(cx(1), cy(1));
    const straight = fn('nextDir')({X: cx(3), Y: cy(3)}, u);
    t.ok(straight === 90 || straight === 180, `四向：${straight}`);
    tm.updateMap(mapTarget, map, {diagonal: true});
    t.equal(fn('nextDir')({X: cx(3), Y: cy(3)}, u), 135, '八向');
    t.end();
});

test('图层：显示隐藏、设、增加、读；渐变等到做完，被顶掉立刻放行', async t => {
    const {tm, player, ground, fn, as} = await setup();
    const u = as(player);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 100);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'parallax'}, u), 100);
    fn('setLayer')({LAYER: '地面', PROP: 'opacity', VALUE: 40}, u);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 40);
    fn('changeLayer')({LAYER: '地面', PROP: 'opacity', VALUE: -15}, u);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 25);
    fn('changeLayer')({LAYER: '地面', PROP: 'opacity', VALUE: 500}, u);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 100, '封顶 100');
    fn('setLayer')({LAYER: '地面', PROP: 'parallax', VALUE: 50}, u);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'parallax'}, u), 50);
    t.equal(ground.opacity, 1, '编辑器里设的那个数没动');
    fn('setLayerVisible')({LAYER: '地面', VISIBLE: 'hide'}, u);
    t.equal(ground.live.visible, false);
    fn('setLayerVisible')({LAYER: '地面', VISIBLE: 'show'}, u);
    t.equal(ground.live.visible, true);

    // 渐变：一段脚本一只钟
    let clock = 1000;
    const script = (yields => ({
        target: player, thread: {}, stackFrame: {}, nowObj: {now: () => clock}, yields,
        yield () {
            yields.count++;
        }
    }))({count: 0});
    const fade = () => fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 0}, script);
    fade();
    t.equal(script.yields.count, 1, '第一次调用：占住脚本');
    clock += 500;
    fade();
    t.equal(script.yields.count, 2, '还没变完：继续占着');
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 50, '变到一半');
    clock += 600;
    fade();
    t.equal(script.yields.count, 2, '变完了：放行');
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 0);
    t.notOk(script.stackFrame.tilemapFade, '栈帧收干净了，下一次调用是新的一次');

    // 变到一半被直接设值顶掉：立刻放行，值听后来的
    script.stackFrame = {};
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 100}, script);
    clock += 300;
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 100}, script);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 30);
    fn('setLayer')({LAYER: '地面', PROP: 'opacity', VALUE: 80}, u);
    const before = script.yields.count;
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 100}, script);
    t.equal(script.yields.count, before, '被顶掉：不再占着');
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 80, '值没有被它改回去');

    // 两段脚本渐变同一项：后来的顶掉先来的
    script.stackFrame = {};
    const second = Object.assign({}, script, {thread: {}, stackFrame: {}});
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 0}, script);
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 100}, second);
    const yieldsBefore = script.yields.count;
    clock += 500;
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 0}, script);
    t.equal(script.yields.count, yieldsBefore, '先来的放行');
    fn('fadeLayer')({SECONDS: 1, LAYER: '地面', PROP: 'opacity', VALUE: 100}, second);
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 90, '后来的从 80 往 100 走了一半');

    // 时长是 0：直接设
    fn('fadeLayer')({SECONDS: 0, LAYER: '地面', PROP: 'opacity', VALUE: 10}, as(player));
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 10);

    tm.resetRuntime();
    t.equal(fn('layerValue')({LAYER: '地面', PROP: 'opacity'}, u), 100, '停止后回到编辑器里设的');
    t.end();
});

test('走一格：用场景的钟计时，走完才放行', async t => {
    const {player, fn} = await setup();
    let clock = 0;
    const yields = {count: 0};
    const script = {
        target: player, thread: {}, stackFrame: {}, nowObj: {now: () => clock},
        yield () {
            yields.count++;
        }
    };
    player.setXY(cx(1), cy(1));
    const step = () => fn('stepCell')({DIR: 'right', SECONDS: 0.2}, script);
    step();
    t.equal(yields.count, 1);
    clock += 100;
    step();
    t.equal(player.x, cx(1) + 8, '走到一半');
    // 暂停的时候钟不走：再问多少次都停在原地
    step();
    step();
    t.equal(player.x, cx(1) + 8);
    clock += 150;
    step();
    t.equal(player.x, cx(2), '到了');
    t.equal(yields.count, 4, '到了的那一次不再占着');
    // 前面是墙：不走
    script.stackFrame = {};
    player.setXY(cx(4), cy(1));
    step();
    t.equal(player.x, cx(4));
    t.end();
});

test('删瓦片集：连格子一起清，能原样放回', async t => {
    const {tm, mapTarget, tileset, map, ground, things, store} = await setup();
    store.patterns.push({id: 'p', name: '图案', width: 1, height: 1, tiles: [1], tilesetId: tileset.id});
    t.equal(tm.tilesetUsage(mapTarget, tileset), 7, '墙 6 格 + 金币 1 格');
    const record = tm.removeTileset(mapTarget, tileset);
    t.ok(record);
    t.equal(store.tilesets.length, 0);
    t.equal(ground.count, 0, '格子清掉了，不留悬空的');
    t.equal(things.count, 0);
    t.equal(store.patterns.length, 0, '属于它的图案一起删');
    t.equal(map.tilesets[0], null);
    t.ok(tm.restoreTileset(mapTarget, record));
    t.equal(store.tilesets[0], tileset);
    t.equal(ground.count, 6);
    t.equal(things.get(2, 2), makeCell(2, 0));
    t.equal(store.patterns.length, 1);
    t.equal(map.tilesets[0], tileset.id);
    t.equal(tileset.tagsOf(1), 1, '放回来以后标签照认');
    t.end();
});

test('场景停止 / 重开：只还原那个场景的地图和角色身上记的东西', async t => {
    const {tm, mapTarget, player, fn, as} = await setup();
    const u = as(player);
    fn('setTile')({LAYER: '东西', COL: 2, ROW: 2, TILE: '_empty_'}, u);
    fn('setSideReach')({UP: 5, ACROSS: 6}, u);
    fn('useMap')({SPRITE: mapTarget.getName()}, u);
    t.ok(player.tilemapUse);
    t.same(player.tilemapJump, {up: 5, across: 6});
    tm.resetScene([mapTarget, player]);
    t.equal(fn('tileAt')({LAYER: '东西', COL: 2, ROW: 2}, u), '金币');
    t.notOk(player.tilemapJump);
    t.notOk(player.tilemapUse);
    t.end();
});

test('下拉：纯枚举定死，名字和方向能塞积木；特殊项排在前面，键两头带下划线', async t => {
    const {rt} = await setup();
    const info = rt._blockInfo.find(item => item.id === 'gandiTilemap');
    t.ok(info, '扩展装上了');
    const fixed = ['sides', 'touchEvents', 'axes', 'aligns', 'turns', 'hitProps', 'xys', 'regionEvents', 'mapProps', 'shows',
        'layerProps', 'layerReadProps', 'frontBehind', 'fogs', 'seens', 'transformScopes', 'transformProps'];
    for (const name of fixed) t.equal(info.menuInfo[name].acceptReporters, false, `${name} 定死`);
    const open = ['layers', 'tiles', 'tags', 'whos', 'targets', 'lists', 'terrains', 'tileProps', 'markerTypes', 'markerProps',
        'sprites', 'maps', 'mapsAny', 'mapSprites', 'dirs', 'transformWaves', 'transformPhases', 'gandiActors'];
    for (const name of open) t.equal(info.menuInfo[name].acceptReporters, true, `${name} 能塞积木`);
    t.equal(Object.keys(info.menuInfo).length, fixed.length + open.length, '没有多出来的菜单');
    const opcodes = info.blocks.map(block => block.info && block.info.opcode).filter(Boolean);
    t.equal(opcodes.length, 62, `一共 62 块：${opcodes.length}`);
    t.equal(new Set(opcodes).size, opcodes.length, 'opcode 没有重的');
    for (const gone of ['cellOf', 'sideJump', 'sideDir', 'touchingTile', 'tagAt', 'lineClear', 'inRegion', 'mapInfo', 'markerProp',
        'myMarker', 'tileInfoAt', 'hitTile', 'countTiles', 'setLayerProp', 'showLayer', 'setSideJump']) {
        t.notOk(opcodes.includes(gone), `旧名字 ${gone} 不再出现`);
    }
    t.end();
});

test('中英文积木文字里 [参数] 的先后逐块一样，arguments 的键也是这个先后（代码模式按它排参数）', async t => {
    const {rt} = await setup();
    const {STRINGS} = require('../../src/extensions/gandi_tilemap/index.js');
    const texts = new Map(STRINGS.map(([key, zh, en]) => [key, {zh, en}]));
    const info = rt._blockInfo.find(item => item.id === 'gandiTilemap');
    const order = text => (String(text).match(/\[([A-Z0-9_]+)\]/g) || []).map(item => item.slice(1, -1));
    let checked = 0;
    for (const block of info.blocks) {
        const opcode = block.info && block.info.opcode;
        if (!opcode) continue;
        const {zh, en} = texts.get(opcode) || {};
        t.ok(zh && en, `${opcode} 两种语言的文字都有`);
        const names = order(zh);
        t.same(order(en), names, `${opcode}：英文里的先后和中文一样`);
        if (opcode === 'setTileTransform') {
            t.equal(names.pop(), 'EXPAND');
            const {min, start, max} = block.info.expandable[0];
            t.same([min, start, max], [0, 0, 1], '只展开一组动画参数');
        }
        t.same(Object.keys(block.info.arguments || {}), names, `${opcode}：arguments 的键和文字里的先后一样，一个不多一个不少`);
        checked++;
    }
    t.equal(checked, 62);
    t.end();
});

test('舞台圆笔刷：挖墙、填回、寻路、读档、停止，同一笔只通知一次', async t => {
    const {tm, mapTarget, map, ground, player, fn, as} = await setup();
    const u = as(player);
    let changes = 0;
    const old = tm.layerChanged.bind(tm);
    tm.layerChanged = (...args) => {
        changes++;
        return old(...args);
    };
    const paint = TILE => fn('paintCircle')({LAYER: '地面', X: cx(5), Y: cy(2), RADIUS: 17, TILE}, u);
    const goal = () => tm.fieldTo(mapTarget, cx(6), cy(2), 4, 2);
    const before = goal();
    const ray = () => tm.rayFrom(mapTarget, tm.worldOf(mapTarget), cx(1), cy(2), 1, 0, 1, 128);
    t.equal(ray(), -cx(1), '挖前射线撞墙');
    t.ok(before.dist[24] > 2);
    paint('_empty_');
    t.equal(changes, 1);
    t.equal(ground.data().count, 3);
    t.equal(ground.count, 6);
    t.equal(goal().dist[24], 2);
    t.equal(ray(), Infinity, '挖空后射线通过');
    t.equal(tm.tagsAt(mapTarget, cx(5), cy(2)) & 1, 0);
    paint('_empty_');
    t.equal(changes, 1, '重复挖同一处不做无效更新');
    const saved = fn('snapshot')({}, u);
    paint('墙');
    t.equal(ray(), -cx(1) - 16, '填回后的圆形边缘挡住射线');
    t.equal(tm.tagsAt(mapTarget, cx(5), cy(2)) & 1, 1);
    t.ok(goal().dist[24] > 2);
    fn('restore')({DATA: saved}, u);
    t.equal(goal().dist[24], 2);
    tm.resetScene([mapTarget, player]);
    t.equal(ground.data().count, 6);
    t.ok(goal().dist[24] > 2);
    for (const kind of ['ortho', 'iso', 'hex', 'stagger']) {
        map.orientation = kind;
        mapTarget._getRenderedDirectionAndScale = () => ({direction: 65, scale: [-130, 80]});
        const [x, y] = tm.cellToStage(mapTarget, map, -32, -32);
        const paintAt = (radius, tile = '墙') =>
            fn('paintCircle')({LAYER: '地面', X: x, Y: y, RADIUS: radius, TILE: tile}, u);
        paintAt(42);
        let count = 0;
        for (let r = -45; r <= -19; r++) {
            for (let c = -45; c <= -19; c++) {
                const p = tm.cellToStage(mapTarget, map, c, r);
                if (Math.hypot(p[0] - x, p[1] - y) <= 42) count++;
            }
        }
        t.equal(ground.data().count, count + 6, kind);
        paintAt(1e9, '_empty_');
        t.equal(ground.data().count, count + 6);
        paintAt(42, '_empty_');
        t.equal(ground.data().chunks.size, 1, '跨块、擦空并回收');
        paintAt(0);
        t.equal(ground.data().count, 7);
        tm.resetScene([mapTarget, player]);
    }
    t.end();
});

test('四邻接单位代价的队列与通用距离场一致，包括墙内目标与不可达区域', t => {
    const {flowField, fourWay} = require('../../src/engine/tilemap/pathfind');
    const region = {c0: -7, r0: -14, w: 43, h: 27};
    const cost = (x, y) => ((x * x) + (y * y)) % 7 > 1 ? 1 : 0;
    for (const x of [-7, 0, 4, 5, 35]) {
        const fast = flowField(region, cost, x, 0);
        const heap = flowField(region, cost, x, 0, () => fourWay());
        t.same(fast.dist, heap.dist);
    }
    t.end();
});

test('四邻接二值图与通用距离场和路径一致，包括负坐标、墙内目标和孤岛', t => {
    const region = {c0: -37, r0: -17, w: 41, h: 23};
    for (let seed = 0; seed < 8; seed++) {
        const cost = (c, r) => (c === -5 && r === -4 ? seed % 2 :
            Number(Math.abs((c * 11) + (r * 17) + (seed * 23)) % 13 > 2));
        const fast = flowField(region, cost, -5, -4);
        const reference = flowField(region, cost, -5, -4, () => fourWay());
        t.same(Array.from(fast.dist), Array.from(reference.dist));
        for (const [c, r] of [[-1, -3], [-18, -10], [-37, -17], [3, 4], [-5, -4]]) {
            t.same(pathFrom(fast, c, r), pathFrom(reference, c, r));
        }
    }
    t.end();
});

test('同一笔擦空后重建、协作补丁和分叉副本不会互相污染', async t => {
    const {tm, mapTarget, ground, slot} = await setup();
    const wall = makeCell(1, slot);
    const other = makeCell(3, slot);
    const map = mapTarget.sprite.tilemap;
    const original = toRecord(map);
    ground.set(-33, -1, wall);
    const painted = toRecord(map);
    const fork = ground.fork();
    ground.set(-33, -1, 0);
    ground.set(-33, -1, other);
    ground.set(-33, -1, 0);
    t.equal(fork.get(-33, -1), wall);
    t.equal(ground.chunks.size, 1);
    t.ok(applyRecord(tm, mapTarget, painted));
    t.equal(ground.get(-33, -1), wall);
    const remoteFork = ground.fork();
    t.ok(applyRecord(tm, mapTarget, original));
    t.equal(ground.get(-33, -1), 0);
    t.equal(ground.chunks.size, 1);
    t.equal(remoteFork.get(-33, -1), wall);
    t.ok(applyRecord(tm, mapTarget, painted));
    t.equal(ground.get(-33, -1), wall);
    t.equal(ground.count, 7);
    remoteFork.set(-33, -1, 0);
    t.equal(remoteFork.chunks.size, 1);
    t.equal(ground.get(-33, -1), wall);
    t.end();
});

test('切到无挡光层的地图并同帧隐藏时，必须清掉旧地图残留的光照挡光体', async t => {
    const {tm, mapTarget, ground, slot} = await setup();
    const extraOccluders = new Map();
    let nextId = 10;
    mapTarget.drawableID = 1;
    mapTarget.renderer = {
        dirty: false,
        tilemap: {
            clock: null,
            createSkin () {
                return nextId++;
            },
            getSkin () {
                return null;
            },
            follow () {},
            markDirty () {},
            destroyAtlas () {}
        },
        lighting: {
            setExtraOccluders (key, list) {
                if (Array.isArray(list) && list.length > 0) extraOccluders.set(key, list);
                else extraOccluders.delete(key);
            },
            setDrawable () {}
        },
        createDrawable () {
            return nextId++;
        },
        destroyDrawable () {},
        destroySkin () {},
        updateDrawableSkinId () {},
        updateDrawableProperties () {},
        updateDrawableVisible () {},
        getDrawableOrder () {
            return 1;
        },
        setDrawableOrder () {}
    };
    ground.cast = true;
    ground.set(2, 2, makeCell(1, slot));
    tm.ensure(mapTarget);
    tm._step();
    const occKey = `tilemap:${mapTarget.id}`;
    t.ok(extraOccluders.has(occKey) && extraOccluders.get(occKey).length > 0, '带挡光层时已提交挡光体');

    const groundOnly = tm.addMap(mapTarget, {name: '仅地面', cols: 10, rows: 8, tileWidth: 16, tileHeight: 16, layers: ['地面']});
    groundOnly.layers[0].cast = false;
    tm.switchMap(mapTarget, '仅地面', true);
    mapTarget.setVisible(false);
    tm._step();
    t.notOk(extraOccluders.has(occKey), '同帧切到无挡光层地图并隐藏后，旧挡光体被清掉');
    t.end();
});
