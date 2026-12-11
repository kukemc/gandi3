const test = require('tap').test;
const path = require('path');
const crypto = require('crypto');
const JSZip = require('@turbowarp/jszip');
const stockValidate = require('../../src/third-party/scratch-parser');
const makeTestVM = require('../fixtures/make-test-vm');
const makeTestStorage = require('../fixtures/make-test-storage');
const {readFileToBuffer} = require('../fixtures/readProjectFile');
const {maskMediaCostumes, validateProjectInput} = require('../../src/serialization/validate-project');
const {loadCostumeFromAsset, reloadCostumeSkin} = require('../../src/import/load-costume');

// 媒体造型（会动的 GIF / 视频）的无头测试：校验放行、作品读写无损、装载与换内容的记账。
// 真渲染器的解码在浏览器里另测，这里的渲染器是个只记调用的桩。

const DEFAULT_SB3 = path.resolve(__dirname, '../fixtures/default.sb3');
const decoder = new TextDecoder();
const md5 = bytes => crypto.createHash('md5').update(bytes)
    .digest('hex');
const settle = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));

const le16 = n => [n & 0xFF, (n >> 8) & 0xFF];
const gifFrame = [0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 0x02, 0x02, 0x4C, 0x01, 0x00];
const gifOf = (width, height, frames) => Uint8Array.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...le16(width), ...le16(height), 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
    ...new Array(frames).fill(gifFrame)
        .flat(),
    0x3B
]);
// 没有渲染器不会真的解码，视频只要是一串认得出来的字节就行
const MP4 = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D, 1, 2, 3, 4, 5, 6, 7, 8]);
const WEBM = Uint8Array.from([0x1A, 0x45, 0xDF, 0xA3, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
const ANIMATED = gifOf(40, 30, 3);
const STILL = gifOf(40, 30, 1);

const record = (name, bytes, dataFormat, extra = {}) => Object.assign({
    name,
    bitmapResolution: 1,
    dataFormat,
    assetId: md5(bytes),
    md5ext: `${md5(bytes)}.${dataFormat}`
}, extra);

const MP4_RECORD = record('片段', MP4, 'mp4', {rotationCenterX: 12, rotationCenterY: 34, bitmapResolution: 2});
const WEBM_RECORD = record('循环', WEBM, 'webm');
const GIF_RECORD = record('动图', ANIMATED, 'gif');

/**
 * 默认作品的 project.json 与文件表。
 * @returns {Promise<{json: object, files: object}>} 作品
 */
const defaultProject = async () => {
    const vm = makeTestVM();
    await vm.loadProject(readFileToBuffer(DEFAULT_SB3));
    const files = vm.saveProjectSb3DontZip();
    const json = JSON.parse(decoder.decode(files['project.json']));
    delete files['project.json'];
    return {json, files};
};

const zipOf = (json, files) => {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(json));
    Object.keys(files).forEach(name => zip.file(name, files[name]));
    return zip.generateAsync({type: 'nodebuffer'});
};

const spriteOf = json => json.targets.find(target => !target.isStage);
const liveSprite = vm => vm.runtime.targets.find(target => !target.isStage);
const costumeNamed = (target, name) => target.sprite.costumes.find(costume => costume.name === name);
const pick = (costume, keys) => keys.reduce((out, key) => Object.assign(out, {[key]: costume[key]}), {});
const RECORD_KEYS = ['name', 'bitmapResolution', 'dataFormat', 'assetId', 'md5ext', 'rotationCenterX', 'rotationCenterY'];

/**
 * 带三张媒体造型（mp4 / webm / 会动的 gif）的作品。
 * @returns {Promise<{json: object, files: object}>} 作品
 */
const mediaProject = async () => {
    const {json, files} = await defaultProject();
    spriteOf(json).costumes.push(
        Object.assign({}, MP4_RECORD), Object.assign({}, WEBM_RECORD), Object.assign({}, GIF_RECORD));
    files[MP4_RECORD.md5ext] = MP4;
    files[WEBM_RECORD.md5ext] = WEBM;
    files[GIF_RECORD.md5ext] = ANIMATED;
    return {json, files};
};

// ---------------------------------------------------------------- 校验

test('原版校验拒收视频造型；遮盖 → 校验 → 还原之后通过，对象和原来深度相等', async t => {
    const {json} = await mediaProject();
    const text = JSON.stringify(json);
    const stock = await new Promise(resolve => stockValidate(text, false, error => resolve(error)));
    t.ok(stock && stock.validationError, 'scratch-parser 自己过不了（这正是要遮盖的原因）');

    const [validated, zip] = await validateProjectInput(text, false);
    t.equal(zip, null, 'JSON 文本没有 zip');
    t.equal(validated.projectVersion, 3);
    delete validated.projectVersion;
    t.same(validated, JSON.parse(text), '还原后与原对象深度相等');
    const costumes = spriteOf(validated).costumes;
    t.same(pick(costumes.find(c => c.name === '片段'), RECORD_KEYS), MP4_RECORD);
    t.same(pick(costumes.find(c => c.name === '循环'), RECORD_KEYS), pick(WEBM_RECORD, RECORD_KEYS));
});

test('遮盖只动视频造型，放回去一个字节不差；没有视频造型时是恒等的', async t => {
    const {json} = await mediaProject();
    const before = JSON.stringify(json);
    const unmask = maskMediaCostumes(json);
    const masked = spriteOf(json).costumes;
    t.equal(masked.find(c => c.name === '片段').dataFormat, 'png');
    t.equal(masked.find(c => c.name === '片段').md5ext, `${MP4_RECORD.assetId}.png`);
    t.equal(masked.find(c => c.name === '循环').dataFormat, 'png');
    t.equal(masked.find(c => c.name === '动图').dataFormat, 'gif', 'gif 本来就在枚举里，不动');
    unmask();
    t.equal(JSON.stringify(json), before, '键的顺序也不变');

    const plain = (await defaultProject()).json;
    const plainText = JSON.stringify(plain);
    const noop = maskMediaCostumes(plain);
    t.equal(JSON.stringify(plain), plainText, '没有视频造型：遮盖什么都不改');
    noop();
    t.equal(JSON.stringify(plain), plainText);
    [null, void 0, 5, 'x', [], {targets: [null, {costumes: [null, 'x', {}]}], scenes: [null, {}]}]
        .forEach(odd => t.doesNotThrow(() => maskMediaCostumes(odd)()));
});

test('大写后缀、没有 md5ext 的记录也放行并原样还原；场景里的也遮', async t => {
    const {json} = await defaultProject();
    const upper = {name: 'A', dataFormat: 'MP4', assetId: MP4_RECORD.assetId, md5ext: `${MP4_RECORD.assetId}.MP4`};
    const bare = {name: 'B', dataFormat: 'webm', assetId: WEBM_RECORD.assetId};
    spriteOf(json).costumes.push(upper, bare);
    json.scenes = [{id: 'x', name: '二', targets: [{isStage: true, costumes: [Object.assign({}, MP4_RECORD)]}]}];
    const text = JSON.stringify(json);
    const unmask = maskMediaCostumes(json);
    t.equal(json.scenes[0].targets[0].costumes[0].dataFormat, 'png');
    unmask();
    t.equal(JSON.stringify(json), text);
    const [validated] = await validateProjectInput(text, false);
    const costumes = spriteOf(validated).costumes;
    t.same(costumes.find(c => c.name === 'A'), upper);
    t.same(costumes.find(c => c.name === 'B'), bare);
});

test('md5 写坏的视频造型：能从另一处认回来就修，都坏了就丢这一张；视频后缀原样还原', async t => {
    // assetId 坏、md5ext 好：从 md5ext 认回 assetId（原版整份拒收，见 repair-project.js）
    const {json} = await mediaProject();
    spriteOf(json).costumes.find(c => c.name === '片段').assetId = 'not-an-md5';
    const text = JSON.stringify(json);
    const stock = await new Promise(resolve => stockValidate(text, false, error => resolve(error)));
    t.ok(stock && stock.validationError, '原版拒收');
    const [fixed, , repairs] = await validateProjectInput(text, false);
    const clip = spriteOf(fixed).costumes.find(c => c.name === '片段');
    t.equal(clip.assetId, clip.md5ext.split('.')[0]);
    t.equal(clip.dataFormat, 'mp4', '修复之后视频后缀照样还原');
    t.ok(repairs.length > 0);

    // 两处都坏：这一张丢掉，其余的造型、整份作品照样能打开
    const bad = (await mediaProject()).json;
    const broken = spriteOf(bad).costumes.find(c => c.name === '片段');
    broken.assetId = 'zz';
    broken.md5ext = 'zz.mp4';
    const [kept] = await validateProjectInput(JSON.stringify(bad), false);
    t.notOk(spriteOf(kept).costumes.some(c => c.name === '片段'));
    t.ok(spriteOf(kept).costumes.length > 0);

    const notJson = await validateProjectInput('{oops', false).then(() => null, e => e);
    const stockNotJson = await new Promise(resolve => stockValidate('{oops', false, e => resolve(e)));
    t.equal(notJson, stockNotJson, '解析错误原样透传');
});

test('不含视频造型的作品：结果与原版校验逐字节相同（zip 与 JSON 文本）', async t => {
    const buffer = readFileToBuffer(DEFAULT_SB3);
    const [mine, mineZip] = await validateProjectInput(buffer, false);
    const [stock] = await new Promise((resolve, reject) =>
        stockValidate(buffer, false, (error, result) => (error ? reject(error) : resolve(result))));
    t.same(mine, stock);
    t.ok(mineZip && typeof mineZip.file === 'function', 'zip 一起交回来');
    const text = JSON.stringify(stock);
    const [fromText] = await validateProjectInput(text, false);
    t.same(fromText, stock);
});

test('sprite3（isSprite）里的视频造型也放行', async t => {
    const {json} = await mediaProject();
    const sprite = spriteOf(json);
    const text = JSON.stringify(sprite);
    const stock = await new Promise(resolve => stockValidate(text, true, error => resolve(error)));
    t.ok(stock && stock.validationError, '原版拒收');
    const [validated] = await validateProjectInput(text, true);
    delete validated.projectVersion;
    t.same(validated, JSON.parse(text));
    // 整份作品按角色校验本来就不过，遮盖不能让它变成过
    const asSprite = await validateProjectInput(JSON.stringify(json), true).then(() => null, e => e);
    t.ok(asSprite && asSprite.validationError);
});

// ---------------------------------------------------------------- 作品读写

test('sb3 往返：dataFormat / md5ext / bitmapResolution / 旋转中心 / 字节都不变', async t => {
    const {json, files} = await mediaProject();
    // 单帧 GIF 仍是普通位图
    const stillRecord = record('静图', STILL, 'gif');
    spriteOf(json).costumes.push(stillRecord);
    files[stillRecord.md5ext] = STILL;

    const vm = makeTestVM();
    await vm.loadProject(await zipOf(json, files));
    const sprite = liveSprite(vm);
    const clip = costumeNamed(sprite, '片段');
    t.equal(clip.dataFormat, 'mp4');
    t.equal(clip.md5, MP4_RECORD.md5ext);
    t.equal(clip.asset.dataFormat, 'mp4');
    t.equal(clip.asset.assetType, vm.runtime.storage.AssetType.ImageBitmap, '没有专门的资源类型，按位图取');
    t.same(Array.from(clip.asset.data), Array.from(MP4), '字节原样');
    t.equal(clip.bitmapResolution, 2);
    t.same(clip.size, [0, 0], '没有渲染器：视频尺寸未知');
    t.same([clip.rotationCenterX, clip.rotationCenterY], [12, 34]);

    const loop = costumeNamed(sprite, '循环');
    t.equal(loop.dataFormat, 'webm');
    t.equal(loop.rotationCenterX, void 0, '尺寸未知时不猜旋转中心');

    const anim = costumeNamed(sprite, '动图');
    t.equal(anim.dataFormat, 'gif');
    t.same(anim.size, [40, 30], '会动的 GIF：尺寸读文件头');
    t.same([anim.rotationCenterX, anim.rotationCenterY], [20, 15], '没写旋转中心取画面中心');
    t.equal(anim.bitmapResolution, 1, '不放大成 2x');
    t.same(Array.from(anim.asset.data), Array.from(ANIMATED));
    t.equal(costumeNamed(sprite, '静图').size, void 0, '单帧 GIF 走原来的位图路径（无渲染器时不定尺寸）');

    // 资源库：视频造型有条目，条目也写得出去
    const library = vm.runtime.library;
    t.equal(library.entries.get(clip.libraryId).dataFormat, 'mp4');

    const saved = vm.saveProjectSb3DontZip();
    const savedJson = JSON.parse(decoder.decode(saved['project.json']));
    const savedCostumes = spriteOf(savedJson).costumes;
    t.same(pick(savedCostumes.find(c => c.name === '片段'), RECORD_KEYS), MP4_RECORD);
    t.same(pick(savedCostumes.find(c => c.name === '循环'), RECORD_KEYS), pick(WEBM_RECORD, RECORD_KEYS));
    t.same(pick(savedCostumes.find(c => c.name === '动图'), RECORD_KEYS),
        Object.assign({}, GIF_RECORD, {rotationCenterX: 20, rotationCenterY: 15}));
    t.same(Array.from(saved[MP4_RECORD.md5ext]), Array.from(MP4), '文件按 <md5>.mp4 打包');
    t.same(Array.from(saved[WEBM_RECORD.md5ext]), Array.from(WEBM));
    t.same(Array.from(saved[GIF_RECORD.md5ext]), Array.from(ANIMATED), 'GIF 没被重编码成 PNG');
    const entry = savedJson.gandi.library.entries.find(e => e.assetId === MP4_RECORD.assetId);
    t.equal(entry && entry.md5ext, MP4_RECORD.md5ext, '资源库条目写出去了');

    // 再读一遍
    delete saved['project.json'];
    const again = makeTestVM();
    await again.loadProject(await zipOf(savedJson, saved));
    const reloaded = costumeNamed(liveSprite(again), '片段');
    t.equal(reloaded.md5, MP4_RECORD.md5ext);
    t.equal(reloaded.libraryId, clip.libraryId, '条目身份跟着回来');
    t.same(JSON.parse(again.toJSON()).targets.map(target => target.costumes),
        savedJson.targets.map(target => target.costumes), '第二次存出来的造型记录与第一次相同');
});

test('场景里的视频造型：场景单独那次校验也放行', async t => {
    const vm = makeTestVM();
    await vm.loadProject(readFileToBuffer(DEFAULT_SB3));
    const stageJson = JSON.parse(vm.toJSON()).targets.find(target => target.isStage);
    await vm.addScene('关卡', Object.assign({}, stageJson, {variables: {}, broadcasts: {}}));
    const files = vm.saveProjectSb3DontZip();
    const json = JSON.parse(decoder.decode(files['project.json']));
    delete files['project.json'];
    const scene = json.scenes.find(one => Array.isArray(one.targets));
    scene.targets.find(target => target.isStage).costumes.push(Object.assign({}, MP4_RECORD));
    files[MP4_RECORD.md5ext] = MP4;

    const loaded = makeTestVM();
    await loaded.loadProject(await zipOf(json, files));
    t.equal(loaded.runtime.scenes.list().length, 2, '第二个场景没有被跳过');
    const backdrops = loaded.runtime.scenes.allOriginalTargets()
        .filter(target => target.isStage)
        .flatMap(target => target.sprite.costumes);
    const clip = backdrops.find(costume => costume.name === '片段');
    t.ok(clip, '场景的舞台带着视频背景');
    t.equal(clip.md5, MP4_RECORD.md5ext);
    const resaved = JSON.parse(loaded.toJSON());
    const back = resaved.scenes.find(one => Array.isArray(one.targets)).targets
        .find(target => target.isStage).costumes.find(costume => costume.name === '片段');
    t.same(pick(back, RECORD_KEYS), MP4_RECORD);
});

test('.sprite3 导出再导入：视频造型跟着走', async t => {
    const {json, files} = await mediaProject();
    const vm = makeTestVM();
    await vm.loadProject(await zipOf(json, files));
    const sprite = liveSprite(vm);
    const exported = await vm.exportSprite(sprite.id, 'nodebuffer');
    const before = vm.runtime.targets.length;
    await vm.addSprite(exported);
    t.equal(vm.runtime.targets.length, before + 1);
    const added = vm.runtime.targets[vm.runtime.targets.length - 1];
    const clip = costumeNamed(added, '片段');
    t.equal(clip.md5, MP4_RECORD.md5ext);
    t.same(Array.from(clip.asset.data), Array.from(MP4));
    t.same(costumeNamed(added, '动图').size, [40, 30]);
});

// ---------------------------------------------------------------- 装载（渲染器是桩）

class MediaRenderer {
    constructor (ready) {
        this._allSkins = {};
        this._nextSkinId = 1;
        this.calls = [];
        this.ready = ready || (() => Promise.resolve({width: 320, height: 240}));
    }
    createMediaSkin (source, resolution, center) {
        const skinId = this._nextSkinId++;
        this._allSkins[skinId] = {source, resolution, center};
        this.calls.push(['create', skinId, source, resolution, center]);
        return skinId;
    }
    updateMediaSkin (skinId, source, resolution, center) {
        this._allSkins[skinId] = {source, resolution, center};
        this.calls.push(['update', skinId, source, resolution, center]);
    }
    mediaSkinReady (skinId) {
        return this.ready(skinId);
    }
    destroySkin (skinId) {
        this.calls.push(['destroy', skinId]);
        delete this._allSkins[skinId];
    }
}

const stubRuntime = (renderer, extra) => {
    const events = [];
    return Object.assign({
        renderer,
        storage: makeTestStorage(),
        isPackaged: false,
        library: null,
        events,
        emit: (name, payload) => events.push([name, payload])
    }, extra);
};

const mediaCostume = (runtime, bytes, dataFormat, extra) => {
    const storage = runtime.storage;
    const asset = storage.createAsset(storage.AssetType.ImageBitmap, dataFormat, bytes, null, true);
    return Object.assign({name: 'm', asset, dataFormat, md5: `${asset.assetId}.${dataFormat}`, skinId: null}, extra);
};

test('装载视频造型：字节原样给渲染器，等尺寸出来才挂皮肤，size / 旋转中心以像素计', async t => {
    let release;
    const renderer = new MediaRenderer(() => new Promise(resolve => {
        release = resolve;
    }));
    const runtime = stubRuntime(renderer);
    const costume = mediaCostume(runtime, MP4, 'mp4', {bitmapResolution: 2, rotationCenterX: 100, rotationCenterY: 60});
    const asset = costume.asset;
    const loading = loadCostumeFromAsset(costume, runtime);
    await settle();
    t.equal(renderer.calls.length, 1);
    const [verb, skinId, source, resolution, center] = renderer.calls[0];
    t.equal(verb, 'create');
    t.equal(source.kind, 'video');
    t.equal(source.mime, 'video/mp4');
    t.equal(source.data, asset.data, '同一份字节，没有拷贝也没有重编码');
    t.equal(resolution, 2);
    t.same(center, [50, 30], '渲染器的旋转中心是舞台单位 = 像素 / 分辨率');
    t.equal(costume.skinId, null, '尺寸出来之前不挂皮肤（造型先穿空皮肤）');
    release({width: 640, height: 360});
    t.equal(await loading, costume);
    t.equal(costume.skinId, skinId);
    t.same(costume.size, [640, 360], 'size 与位图一样是像素');
    t.same([costume.rotationCenterX, costume.rotationCenterY], [100, 60], '给了旋转中心就不动');
    t.equal(costume.asset, asset, 'asset 保持原始字节');
    t.equal(costume.dataFormat, 'mp4');
    t.equal(costume.md5, `${md5(MP4)}.mp4`);
    t.equal(costume.assetId, md5(MP4));
    t.equal(costume.broken, void 0);
    t.same(runtime.events.map(event => event[0]), ['LOAD_ASSETS_PROGRESS'], '进度只报一次');
});

test('装载会动的 GIF：分辨率缺省 1，没给旋转中心取画面中心；打包运行时清掉 asset', async t => {
    const renderer = new MediaRenderer(() => Promise.resolve({width: 40, height: 30}));
    const runtime = stubRuntime(renderer);
    const costume = mediaCostume(runtime, ANIMATED, 'gif');
    await loadCostumeFromAsset(costume, runtime);
    const [, skinId, source, resolution, center] = renderer.calls[0];
    t.equal(source.kind, 'gif');
    t.equal(source.mime, 'image/gif');
    t.equal(resolution, 1);
    t.equal(center, void 0, '没有旋转中心就不给，渲染器取画面中心');
    t.equal(costume.skinId, skinId);
    t.equal(costume.bitmapResolution, 1);
    t.same(costume.size, [40, 30]);
    t.same([costume.rotationCenterX, costume.rotationCenterY], [20, 15]);
    t.equal(costume.dataFormat, 'gif', '没有重编码成 PNG');

    const packaged = stubRuntime(new MediaRenderer(), {isPackaged: true});
    const played = mediaCostume(packaged, MP4, 'mp4');
    await loadCostumeFromAsset(played, packaged);
    t.equal(played.asset, null, '和位图造型一样：打包运行时皮肤建好就不留字节');
    t.same(played.size, [320, 240]);
});

test('解不出来 / 超时 / 渲染器当场抛：销毁没人穿过的媒体皮肤，转入坏造型那条路', async t => {
    const failing = async (ready, shorten) => {
        const renderer = new MediaRenderer(ready);
        const runtime = stubRuntime(renderer);
        const costume = mediaCostume(runtime, MP4, 'mp4', {bitmapResolution: 2});
        const original = costume.asset;
        const realSetTimeout = global.setTimeout;
        // 超时是 15 秒：把这一次的长定时器压短，别的定时器不动
        if (shorten) global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms >= 10000 ? 5 : ms, ...rest);
        let outcome;
        try {
            // 换灰问号要解码默认位图，node 里没有 Image / bitmap adapter，最后那一步必然失败；看的是失败之前做了什么
            outcome = await loadCostumeFromAsset(costume, runtime).then(() => 'loaded', () => 'no-bitmap-decoder');
        } finally {
            global.setTimeout = realSetTimeout; // eslint-disable-line require-atomic-updates
        }
        t.equal(outcome, 'no-bitmap-decoder');
        t.same(renderer.calls.map(call => call[0]), ['create', 'destroy']);
        t.equal(renderer.calls[1][1], renderer.calls[0][1], '销毁的就是刚建的那张');
        t.same(runtime.events[0], ['LOAD_ASSET_FAILED', {assetType: 'costume', name: 'm', assetId: md5(MP4)}]);
        t.equal(costume.assetId, runtime.storage.defaultAssetId.ImageBitmap, '换成默认位图');
        t.not(costume.asset, original);
        t.equal(costume.dataFormat, costume.asset.dataFormat, '后缀跟着换，之后不会再被当视频');
        t.not(costume.dataFormat, 'mp4');
    };
    await failing(() => Promise.reject(new Error('decode')), false);
    await failing(() => new Promise(() => {}), true);
    await failing(() => {
        throw new Error('sync');
    }, false);
});

test('老渲染器（没有媒体接口）与无渲染器：不建皮肤、不抛错、字节不动', async t => {
    const old = {createBitmapSkin: () => t.fail('不能退回位图路径'), getSkinSize: () => [0, 0]};
    const runtime = stubRuntime(old);
    const costume = mediaCostume(runtime, ANIMATED, 'gif');
    const asset = costume.asset;
    await loadCostumeFromAsset(costume, runtime);
    t.equal(costume.skinId, null);
    t.equal(costume.asset, asset);
    t.equal(costume.dataFormat, 'gif');
    t.same(costume.size, [40, 30], 'GIF 尺寸从文件头读');
    t.same(runtime.events.map(event => event[0]), ['LOAD_ASSETS_PROGRESS']);

    const video = mediaCostume(runtime, WEBM, 'webm');
    await loadCostumeFromAsset(video, runtime);
    t.same(video.size, [0, 0]);
    t.equal(video.skinId, null);

    const headless = stubRuntime(null);
    const bare = mediaCostume(headless, MP4, 'mp4');
    await loadCostumeFromAsset(bare, headless);
    t.same(bare.size, [0, 0]);
    t.equal(bare.bitmapResolution, 1);
    t.equal(bare.dataFormat, 'mp4');
});

test('reloadCostumeSkin：有皮肤原地换成媒体，没皮肤新建并让克隆体重穿', async t => {
    const renderer = new MediaRenderer(() => Promise.resolve({width: 64, height: 48}));
    const runtime = stubRuntime(renderer);
    const costume = mediaCostume(runtime, WEBM, 'webm', {skinId: 7, rotationCenterX: 8, rotationCenterY: 6});
    renderer._allSkins[7] = {bitmap: true};
    await reloadCostumeSkin(costume, null, runtime);
    t.same(renderer.calls.map(call => call[0]), ['update']);
    t.equal(renderer.calls[0][1], 7, '皮肤 id 不变');
    t.equal(renderer.calls[0][2].kind, 'video');
    t.same(renderer.calls[0][4], [8, 6]);
    t.same(costume.size, [64, 48]);
    t.equal(costume.skinId, 7);

    // 没皮肤（撤销删除：造型上留着一个已经销毁的 id）
    const fresh = mediaCostume(runtime, ANIMATED, 'gif', {skinId: 99});
    let resynced = 0;
    const clone = {renderer: {}, currentCostume: 0, setCostume: () => resynced++};
    const sprite = {costumes: [fresh], clones: [clone]};
    renderer.calls.length = 0;
    await reloadCostumeSkin(fresh, sprite, runtime);
    t.same(renderer.calls.map(call => call[0]), ['create']);
    t.equal(fresh.skinId, renderer.calls[0][1]);
    t.equal(resynced, 1, '正穿着这张造型的克隆体重新 setCostume');
    t.same(fresh.size, [64, 48]);

    // 解不出来：reject，造型的字节不动，新建的皮肤销毁
    const bad = new MediaRenderer(() => Promise.reject(new Error('decode')));
    const badRuntime = stubRuntime(bad);
    const broken = mediaCostume(badRuntime, MP4, 'mp4');
    const kept = broken.asset;
    await t.rejects(reloadCostumeSkin(broken, {costumes: [broken], clones: []}, badRuntime));
    t.equal(broken.asset, kept);
    t.equal(broken.dataFormat, 'mp4');
    t.equal(broken.broken, void 0, '不变成坏造型');
    t.same(bad.calls.map(call => call[0]), ['create', 'destroy']);

    // 调用方给了现成的静态内容：不走媒体路径（这张造型已经被存成位图了）
    const still = new MediaRenderer();
    still.updateBitmapSkin = (...args) => still.calls.push(['bitmap', ...args]);
    still.getSkinSize = () => [5, 5];
    still._allSkins[3] = {};
    const stillRuntime = stubRuntime(still);
    const converted = mediaCostume(stillRuntime, MP4, 'mp4', {skinId: 3, rotationCenterX: 2, rotationCenterY: 2});
    await reloadCostumeSkin(converted, null, stillRuntime, {imageData: {width: 10, height: 10}, bitmapResolution: 2});
    t.same(still.calls.map(call => call[0]), ['bitmap']);
});

// ---------------------------------------------------------------- 换内容

const setupVM = async () => {
    const vm = makeTestVM();
    await vm.loadProject(readFileToBuffer(DEFAULT_SB3));
    const sprite = liveSprite(vm);
    const events = [];
    vm.runtime.on('TARGET_COSTUME_CHANGED', (id, data) => events.push({id, data}));
    return {vm, sprite, events};
};

test('updateCostumeMedia：换成会动的 GIF，记账与事件', async t => {
    const {vm, sprite, events} = await setupVM();
    const costume = sprite.sprite.costumes[0];
    const {id, skinId, libraryId, name} = costume;
    const editSeq = costume.editSeq || 0;
    let targetsUpdates = 0;
    vm.on('targetsUpdate', () => targetsUpdates++);
    const result = vm.updateCostumeMedia(0, ANIMATED, 'GIF', void 0, void 0, void 0, sprite.id);
    t.ok(result && typeof result.then === 'function', '返回 Promise');
    // 记账是同步做完的
    t.equal(costume.id, id);
    t.equal(costume.skinId, skinId);
    t.equal(costume.dataFormat, 'gif', '后缀转小写');
    t.equal(costume.assetId, md5(ANIMATED));
    t.equal(costume.md5, `${md5(ANIMATED)}.gif`);
    t.equal(costume.asset.dataFormat, 'gif');
    t.equal(costume.asset.assetType, vm.runtime.storage.AssetType.ImageBitmap);
    t.same(Array.from(costume.asset.data), Array.from(ANIMATED));
    t.equal(costume.bitmapResolution, 1);
    t.same(costume.size, [40, 30]);
    t.same([costume.rotationCenterX, costume.rotationCenterY], [20, 15]);
    t.equal(costume.editSeq, editSeq + 1);
    t.equal(costume.assetUnInit, false);
    t.equal(events.length, 1);
    t.equal(events[0].id, sprite.originalTargetId);
    t.same(events[0].data, ['update', id, {
        assetId: md5(ANIMATED),
        bitmapResolution: 1,
        dataFormat: 'gif',
        md5ext: `${md5(ANIMATED)}.gif`,
        name,
        rotationCenterX: 20,
        rotationCenterY: 15,
        libraryId: costume.libraryId,
        origin: 'editor'
    }]);
    t.equal(costume.libraryId, libraryId, '条目只有这一处在用：原地换内容，不分叉');
    t.ok(targetsUpdates >= 1);
    t.same(await result, {width: 40, height: 30});
    t.equal(events.length, 1, '旋转中心没变，不再发第二次造型事件');
    const entry = vm.runtime.library.list().find(one => one.id === costume.libraryId);
    t.equal(entry.dataFormat, 'gif');
    t.equal(entry.assetId, md5(ANIMATED));
    t.same(entry.meta, {width: 40, height: 30});
    // 存出去是 gif 文件本身
    const saved = vm.saveProjectSb3DontZip();
    t.same(Array.from(saved[`${md5(ANIMATED)}.gif`]), Array.from(ANIMATED));
});

test('updateCostumeMediaById：视频、给了旋转中心和分辨率、ArrayBuffer 输入', async t => {
    const {vm, sprite, events} = await setupVM();
    const costume = sprite.sprite.costumes[1];
    costume.size = [999, 999];
    costume.broken = {assetId: 'x'};
    const buffer = MP4.buffer.slice(MP4.byteOffset, MP4.byteOffset + MP4.byteLength);
    const result = vm.updateCostumeMediaById(sprite.id, costume.id, buffer, 'mp4', 30, 40, 2, {origin: 'agent'});
    t.equal(costume.dataFormat, 'mp4');
    t.equal(costume.md5, `${md5(MP4)}.mp4`);
    t.equal(costume.bitmapResolution, 2);
    t.same([costume.rotationCenterX, costume.rotationCenterY], [30, 40]);
    t.equal(costume.size, void 0, '旧内容的尺寸不留');
    t.equal(costume.broken, void 0);
    t.equal(events[0].data[2].origin, 'agent');
    t.equal(events[0].data[2].md5ext, `${md5(MP4)}.mp4`);
    t.equal(await result, null, '没有渲染器：视频尺寸未知');
    const json = JSON.parse(vm.toJSON());
    const saved = spriteOf(json).costumes.find(one => one.assetId === md5(MP4));
    t.equal(saved.dataFormat, 'mp4');
    t.equal(saved.md5ext, `${md5(MP4)}.mp4`);
    t.equal(saved.bitmapResolution, 2);
    t.same([saved.rotationCenterX, saved.rotationCenterY], [30, 40]);
    // 存出来的作品自己读得回来
    const [validated] = await validateProjectInput(JSON.stringify(json), false);
    t.equal(validated.projectVersion, 3);
});

test('updateCostumeMedia 有渲染器时：尺寸出来以后补 size / 旋转中心并再发一次；解不出来不弄坏造型', async t => {
    const {vm, sprite, events} = await setupVM();
    let settleReady;
    const renderer = new MediaRenderer(() => new Promise((resolve, reject) => {
        settleReady = {resolve, reject};
    }));
    // 角色是无头装进来的（没有 drawable），只给运行时挂上渲染器：换内容这条路只跟 runtime.renderer 打交道
    vm.runtime.renderer = renderer;
    const costume = sprite.sprite.costumes[0];
    let targetsUpdates = 0;
    vm.on('targetsUpdate', () => targetsUpdates++);

    const first = vm.updateCostumeMediaById(sprite.id, costume.id, MP4, 'mp4', void 0, void 0, 2);
    t.same(renderer.calls.map(call => call[0]), ['create'], '渲染器那一步是同步做的');
    t.equal(renderer.calls[0][2].data, costume.asset.data);
    t.equal(renderer.calls[0][3], 2);
    t.equal(renderer.calls[0][4], void 0, '没给旋转中心：让渲染器取画面中心');
    t.equal(events.length, 1);
    t.equal(events[0].data[2].rotationCenterX, void 0, '尺寸出来之前中心还不知道');
    t.equal(costume.size, void 0);
    const updatesBefore = targetsUpdates;
    await settle(); // 渲染器是在下一个微任务里被问尺寸的
    settleReady.resolve({width: 200, height: 100});
    t.same(await first, {width: 200, height: 100});
    t.equal(costume.skinId, renderer.calls[0][1]);
    t.same(costume.size, [200, 100]);
    t.same([costume.rotationCenterX, costume.rotationCenterY], [100, 50], '像素，不除以分辨率');
    t.equal(events.length, 2, '旋转中心补上了：再发一次造型事件');
    t.same([events[1].data[2].rotationCenterX, events[1].data[2].rotationCenterY], [100, 50]);
    t.equal(events[1].data[2].md5ext, `${md5(MP4)}.mp4`);
    t.ok(targetsUpdates > updatesBefore, '再发一次目标更新');
    t.same(vm.runtime.library.list().find(one => one.id === costume.libraryId).meta, {width: 200, height: 100});

    // 解不出来：有皮肤，原地换；造型留着新字节，不变成坏造型
    const skinId = costume.skinId;
    const failing = vm.updateCostumeMediaById(sprite.id, costume.id, WEBM, 'webm', 4, 4, 1);
    t.same(renderer.calls[renderer.calls.length - 1].slice(0, 2), ['update', skinId], '皮肤 id 不变');
    t.same(renderer.calls[renderer.calls.length - 1][4], [4, 4]);
    await settle();
    settleReady.reject(new Error('decode'));
    t.equal(await failing, null, '不 reject');
    t.equal(costume.md5, `${md5(WEBM)}.webm`);
    t.same(Array.from(costume.asset.data), Array.from(WEBM));
    t.equal(costume.broken, void 0);
    t.equal(costume.skinId, skinId);
    t.equal(events.length, 3);

    // 连着换两次：先发的那次迟到了也不回头改
    const stale = vm.updateCostumeMediaById(sprite.id, costume.id, MP4, 'mp4', void 0, void 0, 1);
    await settle();
    const staleReady = settleReady;
    const fresh = vm.updateCostumeMediaById(sprite.id, costume.id, ANIMATED, 'gif', void 0, void 0, 1);
    await settle();
    const eventsBefore = events.length;
    staleReady.resolve({width: 999, height: 999});
    t.equal(await stale, null);
    t.same(costume.size, [40, 30], '旧内容的尺寸没有盖上来');
    t.equal(events.length, eventsBefore);
    settleReady.resolve({width: 40, height: 30});
    t.same(await fresh, {width: 40, height: 30});
    t.equal(costume.dataFormat, 'gif');

    // 位图保存（先换皮肤、后换字节）插进来：迟到的媒体尺寸不能盖掉它刚写的旋转中心
    const pending = vm.updateCostumeMediaById(sprite.id, costume.id, MP4, 'mp4', void 0, void 0, 1);
    costume.editSeq += 1;
    costume.rotationCenterX = 7;
    costume.rotationCenterY = 8;
    await settle();
    settleReady.resolve({width: 640, height: 480});
    t.equal(await pending, null);
    t.same([costume.rotationCenterX, costume.rotationCenterY], [7, 8]);
});

test('updateCostumeMedia 的参数检查：当场抛，造型不动', async t => {
    const {vm, sprite, events} = await setupVM();
    const costume = sprite.sprite.costumes[0];
    const before = Object.assign({}, costume);
    t.throws(() => vm.updateCostumeMedia(0, STILL, 'gif', 0, 0, 1, sprite.id), /不是媒体造型/, '单帧 GIF');
    t.throws(() => vm.updateCostumeMedia(0, MP4, 'png', 0, 0, 1, sprite.id), /不是媒体造型/);
    t.throws(() => vm.updateCostumeMedia(0, new Uint8Array(0), 'mp4', 0, 0, 1, sprite.id), /空的/);
    t.throws(() => vm.updateCostumeMedia(0, null, 'mp4', 0, 0, 1, sprite.id), /空的/);
    t.throws(() => vm.updateCostumeMedia(99, MP4, 'mp4', 0, 0, 1, sprite.id), /造型已被删除/);
    t.throws(() => vm.updateCostumeMedia(0, MP4, 'mp4', 0, 0, 1, 'nobody'), /角色不存在/);
    t.throws(() => vm.updateCostumeMediaById(sprite.id, 'gone', MP4, 'mp4', 0, 0, 1), /造型已被删除/);
    t.same(Object.assign({}, costume), before);
    t.equal(events.length, 0);
});

test('资源库：缺省分叉、propagate 传播；媒体造型再存成 svg 记账正确', async t => {
    const {vm, sprite} = await setupVM();
    const library = vm.runtime.library;
    const first = sprite.sprite.costumes[0];
    const entryId = first.libraryId;
    const stage = vm.runtime.getTargetForStage();
    const {itemId} = await library.useIn(entryId, stage.id);
    const other = stage.sprite.costumes.find(costume => costume.id === itemId);
    const otherMd5 = other.md5;
    t.equal(other.libraryId, entryId, '两处共用一个条目');

    await vm.updateCostumeMediaById(sprite.id, first.id, MP4, 'mp4', 1, 1, 1);
    t.not(first.libraryId, entryId, '缺省：这一处分叉成自己的条目');
    t.equal(library.entries.get(first.libraryId).dataFormat, 'mp4', '分叉出来的条目后缀是 mp4');
    t.equal(library.entries.get(first.libraryId).assetId, md5(MP4));
    t.equal(other.md5, otherMd5, '另一处不动');

    const forked = first.libraryId;
    const {itemId: thirdId} = await library.useIn(forked, stage.id);
    const third = stage.sprite.costumes.find(costume => costume.id === thirdId);
    t.equal(third.dataFormat, 'mp4', '「用到角色」出来的也是视频造型');
    await vm.updateCostumeMediaById(sprite.id, first.id, ANIMATED, 'gif', void 0, void 0, 1, {propagate: true});
    t.equal(first.libraryId, forked);
    t.equal(third.md5, `${md5(ANIMATED)}.gif`, 'propagate：另一处跟着换');
    t.equal(third.dataFormat, 'gif');
    t.equal(third.asset, first.asset);

    // 库里直接换文件
    const storage = vm.runtime.storage;
    await library.replace(forked, storage.createAsset(storage.AssetType.ImageBitmap, 'webm', WEBM, null, true));
    t.equal(first.md5, `${md5(WEBM)}.webm`);
    t.equal(third.md5, `${md5(WEBM)}.webm`);
    t.equal(first.bitmapResolution, 1);
    const added = await library.add({name: '新片段', asset: storage.createAsset(storage.AssetType.ImageBitmap, 'mp4', MP4, null, true)});
    t.equal(library.entries.get(added).dataFormat, 'mp4', '库里也能直接导入视频');

    // 媒体造型在画板里存成矢量
    vm.updateSvgById(sprite.id, first.id, '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>', 2, 2, {propagate: true});
    t.equal(first.dataFormat, 'svg');
    t.equal(first.bitmapResolution, 1);
    t.equal(first.asset.assetType, storage.AssetType.ImageVector);
    t.match(first.md5, /^[0-9a-f]{32}\.svg$/);
    t.equal(third.dataFormat, 'svg');
    const saved = JSON.parse(vm.toJSON());
    t.notOk(JSON.stringify(saved.targets).includes('webm'), '存出去不再有视频的痕迹');
});

test('复制、删除后撤销：媒体造型照常', async t => {
    const {vm, sprite} = await setupVM();
    vm.setEditingTarget(sprite.id);
    await vm.updateCostumeMedia(0, MP4, 'mp4', 5, 5, 1, sprite.id);
    const count = sprite.sprite.costumes.length;
    await vm.duplicateCostume(0);
    t.equal(sprite.sprite.costumes.length, count + 1);
    const copy = sprite.sprite.costumes[1];
    t.equal(copy.md5, `${md5(MP4)}.mp4`);
    t.equal(copy.dataFormat, 'mp4');
    t.not(copy.id, sprite.sprite.costumes[0].id);
    const restore = vm.deleteCostume(1);
    t.equal(sprite.sprite.costumes.length, count);
    restore();
    t.equal(sprite.sprite.costumes.length, count + 1);
    t.ok(sprite.sprite.costumes.some(costume => costume.id === copy.id && costume.dataFormat === 'mp4'));

    const record4 = {name: '远端', assetId: md5(ANIMATED), md5ext: `${md5(ANIMATED)}.gif`, dataFormat: 'gif'};
    // 协作收到的造型：字节先进本地缓存，loadCostumeRecord 再按记录取
    vm.runtime.storage.builtinHelper._store(vm.runtime.storage.AssetType.ImageBitmap, 'gif', ANIMATED, md5(ANIMATED));
    const remote = await vm.loadCostumeRecord(record4, 'remote-id');
    t.equal(remote.dataFormat, 'gif');
    t.same(remote.size, [40, 30]);
    t.same(Array.from(remote.asset.data), Array.from(ANIMATED));
});
