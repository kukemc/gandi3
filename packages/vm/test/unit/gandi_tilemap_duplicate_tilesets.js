const test = require('tap').test;
const path = require('path');
const makeTestVM = require('../fixtures/make-test-vm');
const {readFileToBuffer} = require('../fixtures/readProjectFile');
const {makeCell} = require('../../src/engine/tilemap/tile-layer');

const setup = async () => {
    const vm = makeTestVM();
    await vm.loadProject(readFileToBuffer(path.resolve(__dirname, '../fixtures/default.sb3')));
    const tm = vm.runtime.tilemaps;
    const original = vm.runtime.targets.find(target => !target.isStage);
    const first = original.sprite.costumes[0];
    original.sprite.costumes.push(Object.assign({}, first, {id: 'second-sheet', name: '第二张图'}));
    const a = tm.addTileset(original, {
        name: '地面', costumeId: first.id, tileWidth: 16, tileHeight: 8, margin: 1, spacing: 2, smooth: true,
        tiles: {1: {name: '草', collide: 'solid', props: {kind: 'grass'}, frames: 2, duration: 100}}
    });
    const b = tm.addTileset(original, {name: '装饰', costumeName: '第二张图', tileWidth: 16, tileHeight: 16});
    a.terrains = [{id: 'terrain-a', name: '草地', mode: 'edge', at: 1, outside: 'same', joins: [], joinWith: [b.id, 'terrain-b'], tiles: null}];
    b.terrains = [{id: 'terrain-b', name: '花', mode: 'edge', at: 1, outside: 'same', joins: [], joinWith: [], tiles: null}];
    const map = tm.addMap(original, {name: '地图', cols: 4, rows: 3, tileWidth: 16, tileHeight: 16, layers: ['地面']});
    const layer = map.layers[0];
    layer.set(0, 0, makeCell(1, map.slotOf(a.id)));
    layer.set(1, 0, makeCell(1, map.slotOf(b.id)));
    return {vm, tm, original, a, b, map};
};

const duplicate = async (vm, original) => {
    const before = new Set(vm.runtime.targets);
    await vm.duplicateSprite(original.id);
    return vm.runtime.targets.find(target => !before.has(target));
};

test('复制地图角色：改过名的瓦片图按 ID 接到副本自己的造型', async t => {
    const {vm, tm, original, a, b} = await setup();
    try {
        const first = original.sprite.costumes[0];
        const oldName = first.name;
        original.renameCostume(0, '改过名的图');
        // 旧名字给另一张造型，副本也不能错接到它上面
        original.renameCostume(original.sprite.costumes.length - 1, oldName);

        const copy = await duplicate(vm, original);
        const [ca, cb] = copy.sprite.tilemap.tilesets;
        t.same([ca.name, cb.name], ['地面', '装饰']);
        t.not(ca.id, a.id);
        t.not(cb.id, b.id);
        t.equal(tm._costumeOf(copy.sprite, ca), copy.sprite.costumes[0]);
        t.equal(tm._costumeOf(copy.sprite, cb), copy.sprite.costumes[copy.sprite.costumes.length - 1]);
        t.not(tm._costumeOf(copy.sprite, ca), first);
        t.equal(ca.costumeName, '改过名的图');
        t.equal(ca.costumeId, copy.sprite.costumes[0].id);
        t.same([ca.tileWidth, ca.tileHeight, ca.margin, ca.spacing, ca.smooth], [16, 8, 1, 2, true]);
        t.same(ca.tiles, a.tiles);
        t.same(ca.terrains[0].joinWith, [cb.id, 'terrain-b']);
        t.same(a.terrains[0].joinWith, [b.id, 'terrain-b']);

        // 两边的瓦片信息和地图互不影响
        ca.setTile(1, {name: '副本', props: {kind: 'changed'}});
        t.equal(a.tiles[1].name, '草');
        t.same(a.tiles[1].props, {kind: 'grass'});
        const copyLayer = copy.sprite.tilemap.maps[0].layers[0];
        t.equal(copy.sprite.tilemap.tileOf(copy.sprite.tilemap.maps[0], copyLayer.get(1, 0)).tileset, cb);
        copyLayer.set(0, 0, 0);
        t.ok(original.sprite.tilemap.maps[0].layers[0].get(0, 0));

        // 副本的图删掉后，原件仍在
        copy.renameCostume(0, '副本专用');
        copy.deleteCostume(0);
        t.equal(tm._costumeOf(original.sprite, a), first);
        t.equal(first.name, '改过名的图');
    } finally {
        vm.quit();
    }
});

test('复制地图角色：旧的按名字引用、悬空的引用和缺图都照原样处理', async t => {
    const {vm, tm, original, a, b} = await setup();
    try {
        const second = original.sprite.costumes[original.sprite.costumes.length - 1];
        a.costumeId = null; // 旧存档只记名字
        b.costumeId = 'deleted-id';
        b.costumeName = second.name;
        const missing = tm.addTileset(original, {name: '缺图', costumeName: '不存在', tileWidth: 16, tileHeight: 16});
        const copy = await duplicate(vm, original);
        const sets = copy.sprite.tilemap.tilesets;
        t.equal(tm._costumeOf(copy.sprite, sets[0]), copy.sprite.costumes[0]);
        t.equal(tm._costumeOf(copy.sprite, sets[1]), copy.sprite.costumes[copy.sprite.costumes.length - 1]);
        t.equal(tm._costumeOf(copy.sprite, sets[2]), null);
        t.equal(sets[2].costumeName, missing.costumeName);
        t.equal(a.costumeId, null, '不改原件的引用');

        const json = tm.serializeTarget(copy);
        tm.deserializeTarget(copy, JSON.parse(JSON.stringify(json)));
        t.equal(tm._costumeOf(copy.sprite, copy.sprite.tilemap.tilesets[0]), copy.sprite.costumes[0]);
        t.equal(tm._costumeOf(copy.sprite, copy.sprite.tilemap.tilesets[1]).name, second.name);
    } finally {
        vm.quit();
    }
});
