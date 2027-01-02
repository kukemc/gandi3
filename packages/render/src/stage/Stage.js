import EventEmitter from 'events';
import {Engine} from '../core/Engine';
import {EVERY_VIEW, MAX_DEPTHS, SCALE_X, SCALE_Y, World} from '../core/World';
import {Camera, View, invert} from '../core/Camera';
import {Query} from '../core/Query';
import {Mesh, packColor} from '../core/Mesh';
import {Cloud, cloudLook} from '../core/Cloud';
import {Effect} from '../core/effect';
import {Field} from './Field';
import {Frames} from './Frames';
import {Drawable} from './Drawable';
import {Overlay} from './Overlay';
import {BitmapSkin} from './skins/BitmapSkin';
import {VectorSkin} from './skins/VectorSkin';
import {MediaSkin} from './skins/MediaSkin';
import {PenSkin} from './skins/PenSkin';
import {BubbleSkin, CanvasSkin} from './skins/CanvasSkin';
import {SceneSkin} from './skins/SceneSkin';
import {Skin, makeCanvas} from './skins/Skin';
import {engineSkin} from './skins/ExtensionSkin';
import {Tilemaps} from './tilemap/Tilemaps';
import {StageLighting} from './StageLighting';
import {Solids} from './solids';
import {Staging, TIERS, startingTier} from '../core/Staging';
import {Space} from '../core/Space';
import {StageMaterials} from './StageMaterials';
import {installLegacyDrawable, installLegacySkins, installLegacyStage} from './legacy';

const FENCE = 15; // 角色至少留这么多在舞台里
const AHEAD = 2; // 显卡手里最多压几帧。再多只会让画面越来越晚，压满了整个页面都会停住
const TRIAL = 90; // 每这么多步看一次跟不跟得上
const HEAVY = 11; // 显卡一帧要这么多毫秒就算吃力：还得给页面和别的程序留出空
const NONE = -1;

const rectangle = (left, bottom, right, top) => ({
    left, right, bottom, top, width: right - left, height: top - bottom
});

/**
 * 舞台：VM 和编辑器看到的渲染器。只做翻译 —— 编号换成对象、积木的单位换成引擎的单位，
 * 画面和查询都交给引擎。
 */
export class Stage extends EventEmitter {
    static get packColor () {
        return packColor;
    }

    static isSupported () {
        return typeof OffscreenCanvas === 'function' &&
            Boolean((typeof navigator !== 'undefined' && navigator.gpu) || new OffscreenCanvas(1, 1).getContext('webgl2'));
    }

    static forProject (canvas) {
        return new Stage(canvas, -240, 240, -180, 180, {deferBackend: true});
    }

    setRendererPreference (preference) {
        this.engine.setPreference(preference);
    }

    constructor (canvas, xLeft = -240, xRight = 240, yBottom = -180, yTop = 180, options = {}) {
        super();
        this.setMaxListeners(0);
        this.canvas = canvas;
        this.wantedDetail = null; // 指定的画质，见 detail
        this.paced = 0;
        this.strained = 0; // 连着几次吃力
        this.engine = new Engine(canvas, options);
        this.engine.onCanvasChanged = next => {
            this.canvas.replaceWith?.(next);
            this.canvas = next;
            this.dirty = true;
            this.emit('CanvasChanged', next);
        };
        this.engine.onGraphics = state => {
            if (state === 'ready' && this.wantedDetail !== null) this.engine.backend.tier = this.wantedDetail;
            this.emit('Graphics', state);
        };
        this.images = this.engine.images;
        this.skins = [];
        this.drawables = [];
        this.freeSkins = [];
        this.freeDrawables = [];
        this.groups = ['background', 'video', 'pen', 'sprite'];
        this.camera = new Camera(1, 1);
        this.jolt = this.camera.jolt;
        this.heldCamera = null; // 见 holdCamera
        this.background = [1, 1, 1, 1];
        this.density = 1; // 一个舞台单位占几个屏幕像素
        this.dirty = true;
        this.placements = 0; // 有角色换了行、跟上了别人、被删掉就加一，见 trackMotion
        this.useHighQualityRender = false;
        this.offscreenTouching = false;
        this.mediaDecoders = {gif: null};
        this.media = new Set();
        this.tilemap = new Tilemaps(this);
        this.solids = new Solids(this);
        this.scenes = new Set();
        this.preparers = new Set();
        this.surfaces = new Set(); // 跟着舞台尺寸走的造型：画笔、扩展的画布
        this.snapshots = [];
        this.targetGroup = null;
        this.budget = {maxRatio: Infinity, maxPixels: Infinity, minRatio: 0.5};
        this.empty = NONE;
        this.folders = null; // 「图层管理」扩展用的图层文件夹，见 Folders
        this.quake = null; // 「雷神」扩展的全屏特效，见 legacy/quake
        this.recorder = null; // 给扩展用的 gl 替身，见 legacy/gl
        this.unshaded = null; // 不受雷神特效影响的那些另画一遍，见 _divide
        this.world = this._makeWorld();
        this.worlds = new Map(); // 后台场景
        this.lighting = new StageLighting(this);
        this.world.lighting = this.lighting.core;
        this.view = new View(this.world, this.camera);
        this.view.background = this.background;
        this.overlay = new Overlay(this);
        this.frames = new Frames(this);
        this.materials = new StageMaterials(this);
        this.engine.views = [this.view];
        this.setStageSize(xLeft, xRight, yBottom, yTop);
        this.resize(xRight - xLeft, yTop - yBottom);
    }

    /** 用的哪种接口、什么显卡，给「关于」和性能面板看。还没连上是 null。 */
    get graphics () {
        const {backend} = this.engine;
        return backend && {api: backend.name === 'webgpu' ? 'WebGPU' : 'WebGL 2', gpu: backend.gpu};
    }

    /** 图集和单独的纹理一共占多少字节，估算。 */
    get textureBytes () {
        return this.images.bytes;
    }

    // ---- 尺寸

    setStageSize (xLeft, xRight, yBottom, yTop) {
        this.edges = {left: xLeft, right: xRight, bottom: yBottom, top: yTop};
        this.projection = null;
        const width = Math.abs(xRight - xLeft);
        const height = Math.abs(yTop - yBottom);
        this.camera.home = [(xLeft + xRight) / 2, (yBottom + yTop) / 2];
        Object.assign(this.camera, {width, height, x: (xLeft + xRight) / 2, y: (yBottom + yTop) / 2});
        this._remeasure();
        this.emit('NativeSizeChanged', {newSize: [width, height]});
    }

    getNativeSize () {
        const {left, right, bottom, top} = this.edges;
        return [Math.abs(right - left), Math.abs(top - bottom)];
    }

    /** 高清开着时扩展的画布按屏幕像素开，关着就是一格一个像素。画笔层不看这个，总是按屏幕像素画。 */
    getRenderQuality () {
        return this.useHighQualityRender ? Math.max(1, this.canvas.width / this.getNativeSize()[0]) : 1;
    }

    setUseHighQualityRender (on) {
        this.useHighQualityRender = Boolean(on);
        this._remeasure();
        this.emit('UseHighQualityRenderChanged', {enabled: this.useHighQualityRender});
    }

    setPixelBudget (budget, apply = true) {
        this.budget = {maxRatio: Infinity, maxPixels: Infinity, minRatio: 0.5, ...budget};
        if (apply && this.requested) this.resize(...this.requested);
    }

    effectivePixelRatio (width, height) {
        const device = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        const {maxRatio, maxPixels, minRatio} = this.budget;
        const ratio = Math.min(device, maxRatio, Math.sqrt(maxPixels / Math.max(1, width * height)));
        return ratio < device ? Math.max(ratio, Math.min(minRatio, device)) : device;
    }

    /** CSS 像素。 */
    resize (width, height) {
        this.requested = [width, height];
        const ratio = this.effectivePixelRatio(width, height);
        const pixels = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))];
        if (this.canvas.width === pixels[0] && this.canvas.height === pixels[1]) return;
        this.engine.resize(...pixels);
        this._remeasure();
        this.draw();
    }

    setBackgroundColor (red, green, blue) {
        this.background.splice(0, 3, red, green, blue);
        this.dirty = true;
    }

    // ---- 造型

    createBitmapSkin (source, resolution, center) {
        const skin = this.addSkin(BitmapSkin);
        skin.setBitmap(source, resolution, center);
        return skin.id;
    }

    updateBitmapSkin (id, source, resolution, center) {
        this._skinAs(id, BitmapSkin).setBitmap(source, resolution, center);
    }

    createSVGSkin (text, center) {
        const id = this._takeId(this.freeSkins, this.skins);
        this.updateSVGSkin(id, text, center);
        return id;
    }

    updateSVGSkin (id, text, center) {
        if (text.includes(' data-p2-media="')) this._skinAs(id, MediaSkin).setSource({kind: 'svg', svg: text}, 1, center);
        else this._skinAs(id, VectorSkin).setSVG(text, center);
    }

    createMediaSkin (source, resolution, center) {
        const skin = this.addSkin(MediaSkin);
        skin.setSource(source, resolution, center);
        return skin.id;
    }

    updateMediaSkin (id, source, resolution, center) {
        this._skinAs(id, MediaSkin).setSource(source, resolution, center);
    }

    createMediaInstance (id) {
        const skin = this.addSkin(MediaSkin);
        if (this.skins[id] instanceof MediaSkin && skin.adopt(this.skins[id])) return skin.id;
        this.destroySkin(skin.id);
        return null;
    }

    mediaSkinControl (id, op, value) {
        return this._media(id, skin => skin.control(op, value), false);
    }

    mediaSkinInfo (id) {
        return this._media(id, skin => skin.info(), null);
    }

    mediaSkinElement (id) {
        return this._media(id, skin => skin.video && skin.video.video, null);
    }

    mediaSkinReady (id) {
        return this._media(id, skin => skin.ready, null) || Promise.reject(new Error('不是媒体造型'));
    }

    mediaSkinPoster (id, maxSize) {
        return this._media(id, skin => skin.poster(maxSize), null) || Promise.reject(new Error('不是媒体造型'));
    }

    restartMediaSkins () {
        for (const skin of this.media) skin.restart();
    }

    createTextSkin (type, text, pointsLeft) {
        const skin = this.addSkin(BubbleSkin);
        skin.setText(type, text, pointsLeft);
        return skin.id;
    }

    updateTextSkin (id, type, text, pointsLeft) {
        this._skinAs(id, BubbleSkin).setText(type, text, pointsLeft);
    }

    updateTextSkinStyle (id, style) {
        this._skinAs(id, BubbleSkin).setStyle(style);
    }

    createPenSkin () {
        const skin = this.addSkin(PenSkin);
        this.surfaces.add(skin);
        return skin.id;
    }

    createCanvasSkin (sharp) {
        const skin = this.addSkin(CanvasSkin, sharp);
        this.surfaces.add(skin);
        return skin.id;
    }

    getCanvasSkin (id) {
        return this.skins[id] instanceof CanvasSkin ? this.skins[id] : null;
    }

    updateCanvasSkin (id) {
        const skin = this.getCanvasSkin(id);
        if (skin) skin.updateSkin();
    }

    resizeCanvasSkins (sharp) {
        let changed = false;
        for (const skin of this.surfaces) if (skin instanceof CanvasSkin && skin.setResolution(sharp)) changed = true;
        return changed;
    }

    getEmptySkinId () {
        if (this.empty === NONE) this.empty = this.addSkin(Skin).id;
        return this.empty;
    }

    destroySkin (id) {
        const skin = this.skins[id];
        if (!skin) return;
        const inner = engineSkin(skin);
        const wearers = [...inner.wearers];
        this.skins[id] = null;
        for (const drawable of wearers) drawable.lose(inner);
        skin.dispose();
        this.surfaces.delete(skin);
        this.freeSkins.push(id);
        this.dirty = true;
    }

    /** 只改旋转中心；坐标是皮肤自己的坐标（从画面左上角量起的舞台单位）。动画不重新加载。 */
    updateSkinRotationCenter (id, x, y) {
        const skin = this.skins[id];
        if (!skin) return false;
        if (skin instanceof MediaSkin) skin.center = [x, y];
        skin.recenter(x, y);
        skin.changed();
        this.dirty = true;
        return true;
    }

    getSkinSize (id) {
        return this.skins[id] ? this.skins[id].size : [0, 0];
    }

    /** 没有指定旋转中心时该放在哪：正中。 */
    getSkinRotationCenter (id) {
        const [width, height] = this.getSkinSize(id);
        return [width / 2, height / 2];
    }

    getCurrentSkinSize (id) {
        const drawable = this.drawables[id];
        return drawable && drawable.skin ? drawable.skin.size : [0, 0];
    }

    prefetchSkin (id) {
        if (this.skins[id] instanceof VectorSkin) this.skins[id].prefetch();
    }

    loadPictures (ids, {timeoutMs = 0} = {}) {
        const waits = ids.map(id => this.skins[id]).filter(skin => skin instanceof VectorSkin).map(skin => skin.whenReady());
        const all = Promise.all(waits).then(() => true);
        if (!timeoutMs) return all;
        return Promise.race([all, new Promise(resolve => setTimeout(resolve, timeoutMs, false))]);
    }

    loadAllPictures (options) {
        return this.loadPictures(this.skins.map((skin, id) => id).filter(id => this.skins[id]), options);
    }

    // ---- 可画对象

    createDrawable (group) {
        const id = this._takeId(this.freeDrawables, this.drawables);
        const world = this.targetGroup === null ? this.world : this.worldOf(this.targetGroup);
        this.drawables[id] = new Drawable(this, id, world, group);
        if (this.folders) this.folders.adopt(this.drawables[id]);
        this.dirty = true;
        return id;
    }

    destroyDrawable (id) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        drawable.dispose();
        this.lighting.drop(id);
        if (this.folders) this.folders.drop(id);
        // 「角色特效」用 Object.values(_allDrawables) 清理特效。保留编号空位，但不能枚举出 null。
        delete this.drawables[id];
        this.freeDrawables.push(id);
        this.dirty = true;
    }

    updateDrawableSkinId (id, skinId) {
        const drawable = this.drawables[id];
        if (drawable) drawable.wear(engineSkin(this.skins[skinId]) || null);
    }

    updateDrawablePosition (id, [x, y]) {
        const drawable = this.drawables[id];
        if (drawable) drawable.move(x, y);
    }

    updateDrawableDirection (id, direction) {
        const drawable = this.drawables[id];
        if (drawable) drawable.turn(direction);
    }

    updateDrawableScale (id, scale) {
        const drawable = this.drawables[id];
        if (drawable) this._resize(drawable, scale[0], scale[1]);
    }

    /** 扩展会换掉某个角色的 updateScale，在里面再乘上自己的倍数，所以要从它那里过。 */
    _resize (drawable, x, y) {
        if (drawable.updateScale === Drawable.prototype.updateScale) drawable.resize(x, y);
        else drawable.updateScale([x, y]);
    }

    updateDrawableDirectionScale (id, direction, scale) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        drawable.turn(direction);
        this._resize(drawable, scale[0], scale[1]);
    }

    updateDrawableRotationCenterOffset (id, [x, y]) {
        const drawable = this.drawables[id];
        if (drawable) drawable.pivot(x, y);
    }

    updateDrawableElevation (id, height) {
        const drawable = this.drawables[id];
        if (drawable) drawable.lift(Number.isFinite(height) ? height : 0);
    }

    updateDrawableVisible (id, visible) {
        const drawable = this.drawables[id];
        if (drawable) drawable.show(visible);
    }

    updateDrawableEffect (id, name, value) {
        const drawable = this.drawables[id];
        if (drawable) drawable.effect(name, value);
    }

    updateDrawableProperties (id, properties) {
        if ('skinId' in properties) this.updateDrawableSkinId(id, properties.skinId);
        if ('position' in properties) this.updateDrawablePosition(id, properties.position);
        if ('direction' in properties) this.updateDrawableDirection(id, properties.direction);
        if ('scale' in properties) this.updateDrawableScale(id, properties.scale);
        if ('visible' in properties) this.updateDrawableVisible(id, properties.visible);
        for (const name of Object.keys(properties)) this.updateDrawableEffect(id, name, properties[name]);
    }

    // ---- 网格和粒子：扩展自己造几何，挂在一个可画对象上，跟着它的层次、特效、光照一起画

    createMesh () {
        return new Mesh();
    }

    createCloud () {
        return new Cloud();
    }

    createField () {
        return new Field(this);
    }

    /** 一份 GLSL 写的效果，挂在网格或粒子团上，见 Effect。 */
    createEffect (shell, params, user) {
        return new Effect(shell, params, user);
    }

    /** 这一刻的太阳和光照，没开是 null。 */
    get sunlight () {
        return this.lighting.active ? this.lighting.core.sun : null;
    }

    /** @param {?Array} parts [{mesh, image, blend, material}] 或 [{cloud, look, blend, material}]，从后到前；null 是撤掉。 */
    dressDrawable (id, parts, options) {
        const drawable = this.drawables[id];
        if (drawable) drawable.dress(parts, options);
    }

    /** 几何就地改过了：碰撞的格子要重新登记，画面要重画。 */
    drawableMoved (id) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        if (drawable.world.watcher) drawable.world.watcher.note(drawable.row);
        this.dirty = true;
    }

    /** 造型此刻的像素 {data, width, height}，没有是 null。 */
    pictureOf (skinId, scale = this.density) {
        return this.world.query.picture(this.imageOf(skinId, scale));
    }

    /** 粒子团共用的样子，字段见 cloudLook。 */
    cloudLook (id, options) {
        return cloudLook({...options, owner: this.drawables[id].row});
    }

    /** 每次画之前叫一声，扩展在这时交几何。返回撤销用的函数。 */
    beforeDraw (callback) {
        this.preparers.add(callback);
        return () => this.preparers.delete(callback);
    }

    /** 固定在屏幕上，不跟镜头走。 */
    pinDrawable (id, on) {
        const drawable = this.drawables[id];
        if (drawable) drawable.world.pin(drawable.row, on);
    }

    /**
     * 把一批可画对象固定在组内的某些位置上：最后面、最前面、紧贴某个角色的后面和前面。
     * @param {string} group 图层组。
     * @param {{back: Array<number>, front: Array<number>, around: Map}} spots around 是 角色 → {before, after}。
     */
    arrangeAround (group, {back, front, around}) {
        const rowOf = id => this.drawables[id].row;
        const place = (world, ids, expected, put) => {
            const order = world.layers.get(group);
            if (ids.every((id, i) => order.rank(rowOf(id)) === expected(order, i))) return;
            put(order);
            world.version++;
        };
        const byWorld = ids => {
            const worlds = new Map();
            for (const id of ids) {
                const {world} = this.drawables[id];
                worlds.set(world, [...(worlds.get(world) || []), id]);
            }
            return worlds;
        };
        for (const [world, ids] of byWorld(back)) {
            place(world, ids, (order, i) => i, order => [...ids].reverse().forEach(id => order.toBack(rowOf(id))));
        }
        for (const [world, ids] of byWorld(front)) {
            place(world, ids, (order, i) => order.count - ids.length + i, order => ids.forEach(id => order.toFront(rowOf(id))));
        }
        for (const [target, {before, after}] of around) {
            const anchor = this.drawables[target];
            if (!anchor) continue;
            const here = id => this.drawables[id].world === anchor.world;
            const [behind, ahead] = [before.filter(here), after.filter(here)];
            place(anchor.world, [...behind, ...ahead], (order, i) => order.rank(anchor.row) + (i < behind.length ? i - behind.length : i - behind.length + 1), order => {
                // 先全挪到最前，再一个个插回去：剩下的相对位置就不用算了
                for (const id of [...behind, ...ahead]) order.toFront(rowOf(id));
                for (const id of behind) order.moveTo(rowOf(id), order.rank(anchor.row));
                [...ahead].reverse().forEach(id => order.moveTo(rowOf(id), order.rank(anchor.row) + 1));
            });
        }
    }

    /** 拿角色当区域用：它的图片、像素，以及世界坐标 → 图片 uv 的矩阵。没有图片是 null。 */
    regionOf (id) {
        const drawable = this.drawables[id];
        return drawable ? drawable.world.query.region(drawable.row) : null;
    }

    /** 造型此刻的图片编号，网格和粒子贴图用；还没准备好是 0。 */
    imageOf (skinId, scale = this.density) {
        const skin = engineSkin(this.skins[skinId]);
        return skin ? skin.imageFor(scale) : 0;
    }

    /** 给网格单独造一张有自己纹理的图。canvas 变了就再 write 一次。 */
    createTexture (canvas, nearest = false) {
        const {width, height} = canvas;
        const id = this.images.createSurface(width, height, {width, height, centerX: 0, centerY: 0, nearest, raw: nearest});
        this.images.writeSurface(id, canvas);
        return id;
    }

    writeTexture (id, canvas) {
        this.images.writeSurface(id, canvas);
        this.dirty = true;
    }

    destroyTexture (id) {
        this.images.destroy(id);
    }

    canBatchMotion (id) {
        const drawable = this.drawables[id];
        return Boolean(drawable) && drawable.followers === null;
    }

    /**
     * 认准一批角色，以后每帧整批移动。返回的 valid() 变假（有角色换了世界、挂了别的东西、被删了）就要重新认。
     * 不全在一个世界里时是 null。
     */
    trackMotion (count, ids) {
        const {world} = this.drawables[ids[0]];
        const rows = new Uint32Array(count);
        for (let i = 0; i < count; i++) {
            const drawable = this.drawables[ids[i]];
            if (!drawable || drawable.world !== world || drawable.followers !== null) return null;
            rows[i] = drawable.row;
        }
        const {placements} = this;
        return {
            valid: () => this.placements === placements,
            move: (xs, ys) => {
                world.moveRows(rows, xs, ys);
                this.dirty = true;
            }
        };
    }

    /** 一批角色一起走，直接写进角色表。 */
    updateMotionBatch (count, ids, xs, ys, directions, scaleX, scaleY) {
        for (let i = 0; i < count; i++) {
            const drawable = this.drawables[ids[i]];
            if (xs) drawable.world.move(drawable.row, xs[i], ys[i]);
            if (directions) {
                drawable.turn(directions[i]);
                this._resize(drawable, scaleX[i], scaleY[i]);
            }
        }
        this.dirty = true;
    }

    // ---- 次序

    setLayerGroupOrdering (groups) {
        this.groups = groups.slice();
        for (const world of this.allWorlds()) world.arrange(groups);
        this.dirty = true;
    }

    /** 在整个世界里从后往前数第几个。 */
    getDrawableOrder (id) {
        const drawable = this.drawables[id];
        if (!drawable) return NONE;
        if (this.folders) this.folders.settle();
        let before = 0;
        for (const order of drawable.world.layers.values()) {
            if (order === drawable.world.home[drawable.row]) return before + order.rank(drawable.row);
            before += order.count;
        }
        return NONE;
    }

    getDrawableOrderInGroup (id, group) {
        const drawable = this.drawables[id];
        return drawable && drawable.group === group ? drawable.world.home[drawable.row].rank(drawable.row) : NONE;
    }

    getLayerGroupSize (group) {
        return this.world.layers.has(group) ? this.world.layers.get(group).count : 0;
    }

    getLayerGroupOffset (group) {
        return this._offsetOf(this.world, group);
    }

    /**
     * @param {number} id 谁。
     * @param {number} order 整个世界里的位置；relative 时是前移几层。
     * @param {string} group 图层组。
     * @param {boolean} [relative] 相对现在的位置。
     * @param {number} [min] 组内最低到第几。
     * @returns {?number} 新位置。
     */
    setDrawableOrder (id, order, group, relative = false, min = 0) {
        const drawable = this.drawables[id];
        if (!drawable || drawable.group !== group) return null;
        const {world, row} = drawable;
        const offset = this._offsetOf(world, group);
        if (order === 0) return this.getDrawableOrder(id);
        const folder = this.folders && this.folders.layerSortingEnabled && this.folders.folderOf(id);
        if (folder) {
            folder.changeDrawableOrder(id, this.folders.order, relative ? order : order - offset, relative);
            return this.getDrawableOrder(id);
        }
        world.reorder(row, list => {
            if (order === Infinity) list.toFront(row);
            else if (order === -Infinity && min === 0) list.toBack(row);
            else list.moveTo(row, Math.max(min, relative ? list.rank(row) + order : order - offset));
        });
        this.dirty = true;
        return this.getDrawableOrder(id);
    }

    // ---- 场景

    worldOf (key) {
        if (key === null) return this.world;
        if (!this.worlds.has(key)) this.worlds.set(key, this._makeWorld());
        return this.worlds.get(key);
    }

    createOffstageGroup (key) {
        this.worldOf(key);
    }

    destroyOffstageGroup (key) {
        const world = this.worlds.get(key);
        if (!world) return;
        for (const drawable of world.owners.filter(Boolean)) this.destroyDrawable(drawable.id);
        this.worlds.delete(key);
        this.engine.releaseWorld(world);
        for (const skin of this.scenes) if (skin.key === key) skin.rebuild();
    }

    hasOffstageGroup (key) {
        return this.worlds.has(key);
    }

    setDrawableTargetGroup (key) {
        this.targetGroup = key;
    }

    offstageKeyOf (id) {
        const drawable = this.drawables[id];
        if (!drawable || drawable.world === this.world) return null;
        for (const [key, world] of this.worlds) if (world === drawable.world) return key;
        return null;
    }

    moveDrawableOffstage (id, key) {
        const drawable = this.drawables[id];
        if (drawable) drawable.transfer(this.worldOf(key));
    }

    moveDrawableOnstage (id) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        drawable.transfer(this.world);
        if (this.folders) this.folders.dirty = true;
    }

    offstageDrawablesOf (key) {
        const world = this.worlds.get(key);
        return world ? world.inOrder().map(row => world.owners[row].id) : [];
    }

    createSceneSkin (key, options) {
        const skin = this.addSkin(SceneSkin, key, options);
        this.scenes.add(skin);
        return skin.id;
    }

    updateSceneSkin (id, changes) {
        const skin = this.skins[id];
        if (skin instanceof SceneSkin) skin.configure(changes);
    }

    /**
     * 舞台上的一点对着某个穿着场景画面的角色里的哪里。
     * @returns {?{x: number, y: number, inside: boolean}} 那个场景的舞台坐标；inside 是在不在画面里。没穿场景画面是 null。
     */
    sceneSkinPoint (id, x, y) {
        const drawable = this.drawables[id];
        if (!drawable || !(drawable.skin instanceof SceneSkin)) return null;
        const [u, v] = drawable.world.query.toLocal(drawable.row, x, y);
        const [sx, sy] = drawable.skin.toScene(u, v);
        return {x: sx, y: sy, inside: drawable.visible && drawable.skin.contains(u, v)};
    }

    pickOffstage (key, x, y) {
        const world = key === null ? this.world : this.worlds.get(key);
        return world ? this._pickAt(world, x, y) : NONE;
    }

    // ---- 查询

    getBounds (id) {
        const drawable = this.drawables[id];
        const box = new Float64Array(4);
        if (!drawable) return rectangle(0, 0, 0, 0);
        if (!drawable.world.query.bounds(drawable.row, box)) return rectangle(drawable.x, drawable.y, drawable.x, drawable.y);
        return rectangle(...box);
    }

    /** 气泡贴着角色的头顶放：只看轮廓落在最上面 8 个单位里的那些角。 */
    getBoundsForBubble (id) {
        const drawable = this.drawables[id];
        const outline = drawable ? drawable.world.query.outline(drawable.row) : [];
        if (outline.length === 0) return this.getBounds(id);
        const top = Math.max(...outline.map(p => p[1]));
        const near = outline.filter(p => p[1] > top - 8);
        const xs = near.map(p => p[0]);
        return rectangle(Math.min(...xs), Math.min(...near.map(p => p[1])), Math.max(...xs), top);
    }

    isDrawableSurelyInside (id, left, right, bottom, top) {
        const bounds = this.getBounds(id);
        return bounds.left > left && bounds.right < right && bounds.bottom > bottom && bounds.top < top;
    }

    /** 走到舞台外时最多走到哪。答案写回 position。 */
    getFencedPositionOfDrawable (id, position) {
        const drawable = this.drawables[id];
        // 用了相机，世界就不止舞台这么大
        if (!drawable || !drawable.skin || this.frames.active) return position;
        const box = drawable.world.query.frame(drawable.row, drawable.skin);
        const inset = Math.floor(Math.min(box[2] - box[0], box[3] - box[1]) / 2);
        const {x, y} = drawable;
        const dx = position[0] - x;
        const dy = position[1] - y;
        const sx = this.edges.right - Math.min(FENCE, inset);
        const sy = this.edges.top - Math.min(FENCE, inset);
        if (box[2] + dx < -sx) position[0] = Math.ceil(x - (sx + box[2]));
        else if (box[0] + dx > sx) position[0] = Math.floor(x + (sx - box[0]));
        if (box[3] + dy < -sy) position[1] = Math.ceil(y - (sy + box[3]));
        else if (box[1] + dy > sy) position[1] = Math.floor(y + (sy - box[1]));
        return position;
    }

    isTouchingDrawables (id, candidates) {
        const drawable = this.drawables[id];
        if (!drawable) return false;
        const {world, row} = drawable;
        if (!candidates) return world.query.touching(row, () => true) !== 0;
        const wanted = new Set(candidates);
        return world.query.touching(row, other => wanted.has(world.owners[other].id)) !== 0;
    }

    /**
     * 给 id 画的碰撞体（不看它的造型）有没有压在别的角色的造型上。
     * @param {number} id 碰撞体是谁的。
     * @param {Array<object>} regions 一块块凸的区域，见 Query.covering。
     * @param {{has: function(number): boolean}} wanted 哪些可画对象算数。
     */
    isTouchingRegions (id, regions, wanted) {
        const drawable = this.drawables[id];
        if (!drawable) return false;
        const {world, row} = drawable;
        return world.query.covering(row, regions, other => wanted.has(world.owners[other].id)) !== 0;
    }

    /**
     * 一大群克隆体里，外框挨着 id 的那几个，给「碰到」先筛一遍。数量少时不值得，返回 null。
     * @param {{size: number, get: function(number): number}} byId 可画对象编号 → 调用方自己的下标。
     */
    nearbyCloneIndices (id, byId) {
        const drawable = this.drawables[id];
        if (!drawable || byId.size < 96) return null;
        const {owners, query} = drawable.world;
        const found = [];
        for (const row of query.around(drawable.row)) {
            const index = byId.get(owners[row].id);
            if (index !== undefined) found.push(index);
        }
        return found.sort((a, b) => a - b);
    }

    isTouchingColor (id, color, mask) {
        const drawable = this.drawables[id];
        return Boolean(drawable) &&
            drawable.world.query.touchingColor(drawable.row, color, mask || null, this.background.map(c => c * 255));
    }

    /** @param {number} x 相对画布左上角的 CSS 像素。 */
    pick (x, y, width, height, candidates) {
        const wanted = candidates && new Set(candidates);
        if (this.frames.active) {
            const spot = this.frames.at(x / (this.canvas.clientWidth || this.requested[0]), y / (this.canvas.clientHeight || this.requested[1]));
            const accept = this._pickable(this.world, wanted);
            const fixed = this.frames.onScreen(x / (this.canvas.clientWidth || this.requested[0]), y / (this.canvas.clientHeight || this.requested[1]));
            const row = this.world.query.pickThrough(fixed.camera, fixed.u, fixed.v, accept) ||
                (spot ? this._pickThrough(spot, accept) : 0);
            return row ? this.world.owners[row].id : NONE;
        }
        const [sx, sy] = this._toStage(x, y);
        return this._pickAt(this.world, sx, sy, wanted);
    }

    drawableTouching (id, x, y) {
        const drawable = this.drawables[id];
        if (drawable && this.frames.active) {
            const above = this.frames.fixed.has(drawable);
            const spot = this.frames[above ? 'onScreen' : 'at'](x / (this.canvas.clientWidth || this.requested[0]), y / (this.canvas.clientHeight || this.requested[1]));
            if (!spot) return false;
            if (!above && spot.camera.tilted) return Staging.pick(drawable.world, spot.camera, this.images, spot.u, spot.v, row => row === drawable.row) !== 0;
            return drawable.world.query.hits(drawable.row, ...invert(spot.camera.through(drawable.world, drawable.row, false), spot.u, spot.v));
        }
        const [sx, sy] = this._toStage(x, y);
        return Boolean(drawable) && Number.isFinite(sx) && drawable.world.query.hits(drawable.row, sx, sy);
    }

    clientSpaceToScratchBounds (x, y) {
        const [sx, sy] = this._toStage(x, y);
        return rectangle(Math.floor(sx), Math.ceil(sy), Math.floor(sx), Math.ceil(sy));
    }

    /** 取色器：鼠标处的颜色和周围一圈的放大图。 */
    extractColor (x, y, radius) {
        const [sx, sy] = this._toStage(x, y);
        const side = 2 * radius + 1;
        const data = new ImageData(side, side);
        const background = this.background.map(c => c * 255);
        let color = null;
        for (let row = 0; row < side; row++) {
            for (let column = 0; column < side; column++) {
                const rgb = this.world.query.colorAt(sx + column - radius, sy - row + radius, background);
                data.data.set([...rgb, 255], (row * side + column) * 4);
                if (row === radius && column === radius) color = rgb;
            }
        }
        return {data, width: side, height: side, color: {r: color[0], g: color[1], b: color[2], a: 255}};
    }

    /** 拖动角色时跟着鼠标的那张图。 */
    extractDrawableScreenSpace (id) {
        const drawable = this.drawables[id];
        if (!drawable) throw new Error(`没有编号为 ${id} 的角色`);
        const bounds = this.getBounds(id);
        const width = Math.max(1, Math.ceil(bounds.width * this.density));
        const height = Math.max(1, Math.ceil(bounds.height * this.density));
        const [canvas, context] = makeCanvas(width, height);
        drawable.world.query.paint(drawable.row, context, bounds.left, bounds.top, this.density);
        const css = (this.canvas.clientWidth || this.requested[0]) / this.getNativeSize()[0];
        return {
            imageData: context.getImageData(0, 0, canvas.width, canvas.height),
            x: (bounds.left - this.edges.left) * css,
            y: (this.edges.top - bounds.top) * css,
            width: bounds.width * css,
            height: bounds.height * css
        };
    }

    // ---- 画笔

    penClear (id) {
        this._skinAs(id, PenSkin).clear();
    }

    /** by：落笔的可画对象，它的裁剪框和混合方式对画出来的线也算数。 */
    penPoint (id, attributes, x, y, by) {
        this.penLine(id, attributes, x, y, x, y, by);
    }

    penLine (id, attributes, x0, y0, x1, y1, by) {
        const skin = this._skinAs(id, PenSkin);
        skin.follow(this.drawables[by]);
        skin.line(attributes, x0, y0, x1, y1);
    }

    penLines (id, diameter, x, y, commands, start, end, by) {
        const skin = this._skinAs(id, PenSkin);
        skin.follow(this.drawables[by]);
        skin.ink.strokeBatch(x, y, commands, start, end, diameter);
        this.dirty = true;
    }

    penStamp (id, drawableId) {
        const drawable = this.drawables[drawableId];
        if (drawable) this._skinAs(id, PenSkin).stamp(drawable);
    }

    // ---- 画

    /** 游戏界面：盖在整个画面上的一张画布，null 是撤掉。 */
    setUIOverlay (canvas) {
        this.overlay.set(canvas);
        this.refreshOverlay();
    }

    refreshOverlay () {
        this.arrangeViews();
        this.materials.arrange();
        this.dirty = true;
    }

    arrangeViews () {
        const views = this.unshaded ? [this.view, this.unshaded] : this.frames.views;
        this.engine.views = this.overlay.active ? [...views, this.overlay.view] : views;
    }

    /** 有全屏特效、又有东西不受它影响时，分界线以上的另画一遍，盖在特效上面。 */
    _divide () {
        const first = this.quake && this.quake.layers.length > 0 && !this.frames.active && this.folders ? this.folders.firstUnshaded : null;
        const row = first && first.world === this.world ? first.row : 0;
        if (Boolean(row) !== Boolean(this.unshaded)) {
            this.unshaded = row ? Object.assign(new View(this.world, this.camera), {plain: true}) : null;
            this.arrangeViews();
            this.materials.arrange();
        }
        this.view.cut = row ? {row, above: false} : null;
        if (row) this.unshaded.cut = {row, above: true};
    }

    // ---- 相机

    /**
     * 借用镜头：编辑器拿舞台当画布时，不管作品里的镜头怎么动，都按这张投影画。null 是还回去。
     * @param {?Array<number>} matrix 4×4 投影矩阵，列主序。
     */
    holdCamera (matrix) {
        const was = this.heldCamera;
        this.heldCamera = matrix;
        if (Boolean(was) !== Boolean(matrix)) this.frames.rest(Boolean(matrix));
        this.dirty = true;
    }

    /**
     * 屏幕上放哪几块画面，从后到前。null 是不用相机，和以前一样整屏画一遍。
     * @param {?Array<object>} specs {id: 'main' 是主画面, bit: 可见层里占第几位, camera: {x, y, zoom, rotation, shakeX, shakeY},
     *     x, y, w, h: 舞台坐标里的中心和大小, shape: 'rect' | 'circle' | 'polygon' | 'costume', points: 多边形的点（0 到 1，左上角起）,
     *     radius: 圆角, maskSkin: 当蒙版的造型, opacity, border, borderColor}。
     */
    setViews (specs) {
        this.frames.set(specs);
    }

    /** 屏幕上的一点（舞台坐标）在哪个画面里、对着世界的哪里 {id, x, y}。 */
    lookAt (x, y) {
        const [width, height] = this.getNativeSize();
        const spot = this.frames.at(x / width + 0.5, 0.5 - y / height);
        if (!spot) return null;
        const [wx, wy] = this._land(spot.camera, spot.u, spot.v);
        return {id: spot.id, x: wx, y: wy};
    }

    /**
     * 角色跟着镜头走几成。null 是正常跟着世界。一样的设置共用一层，最多 31 层。
     * @param {number} id 可画对象。
     * @param {?object} depth {moveX, moveY, lens, driftX, driftY, loopX, loopY}；screen: true 是固定在屏幕上、盖在所有画面上面。
     */
    setDrawableDepth (id, depth) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        drawable.depth = depth;
        drawable.sink();
        this.dirty = true;
    }

    /** 哪几个画面看得见它，一位一个。 */
    setDrawableSeen (id, bits) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        drawable.seen = bits & EVERY_VIEW;
        drawable.sink();
        this.dirty = true;
    }

    _pickThrough ({camera, u, v}, accept) {
        const {backend} = this.engine;
        // 变透的墙点得穿：看得见谁就点得到谁
        const faded = camera.tilted && backend ? backend.faded(camera) : new Set();
        return camera.tilted ? Staging.pick(this.world, camera, this.images, u, v, id => !faded.has(id) && accept(id)) : this.world.query.pickThrough(camera, u, v, accept);
    }

    /** 画面上的一点对着地面的哪里。 */
    _land (camera, u, v) {
        return camera.tilted ? new Space(camera, true, false).land(u, v, this.world.ground) : camera.unproject(u, v);
    }

    /** 世界里的一点（离地 up 高）在屏幕的哪里，舞台坐标；在镜头后面是 null。 */
    screenOf (x, y, up = 0) {
        const {camera, rect: [left, top, width, height] = [0, 0, 1, 1]} = this.frames.active ? this.frames.list[0] : {camera: this.camera};
        const [a, b, c, d, tx, ty] = camera.transform(false);
        const space = camera.tilted && new Space(camera, true, false);
        const spot = space ? space.show(x, y, (this.world.ground.at(x, y) + up) * space.lean[1]) : [a * x + c * (y + up) + tx, b * x + d * (y + up) + ty];
        const [wide, tall] = this.getNativeSize();
        return spot && [(left + (spot[0] + 1) / 2 * width - 0.5) * wide, (0.5 - top - (1 - spot[1]) / 2 * height) * tall];
    }

    /** 有没有哪个画面是平着看的。 */
    get flatViews () {
        return !this.frames.active || this.frames.list.some(({camera}) => !camera.tilted);
    }

    /** 这一点的地面有多高。 */
    groundAt (x, y) {
        return this.world.ground.at(x, y);
    }

    /** 换成有体积的样子，形状见 stage/solids.js；null 是变回一张图。平面画面里仍画造型。 */
    setDrawableSolid (id, shapes) {
        const drawable = this.drawables[id];
        if (drawable) this.solids.set(drawable, shapes);
    }

    /**
     * 镜头斜着看时怎么摆。null 是立着。
     * @param {number} id 可画对象。
     * @param {?object} posture {lie: 贴着地面, of: 站在哪个可画对象的脚下, shadow: false 不投影子}。
     */
    setDrawablePosture (id, posture) {
        const drawable = this.drawables[id];
        if (!drawable) return;
        drawable.posture = posture && {...posture, of: posture.of === undefined ? null : this.drawables[posture.of]};
        drawable.settle();
    }

    /** 立体画面的画质：0 流畅 1 均衡 2 精细，设成 null 是照显卡挑。 */
    get detail () {
        const {backend} = this.engine;
        return backend ? backend.tier : TIERS.length - 1;
    }

    set detail (tier) {
        this.wantedDetail = tier;
        const {backend} = this.engine;
        if (backend) backend.tier = tier === null ? startingTier(backend.gpu) : Math.max(0, Math.min(TIERS.length - 1, tier));
        this.dirty = true;
    }

    /** 镜头盖住的那些世界坐标的点，几个画面的都算。row 给了就按那个角色所在的层算。 */
    corners (world = this.world, row = 0) {
        const cameras = this.frames.active ? this.frames.list.map(frame => frame.camera) : [this.camera];
        return cameras.flatMap(camera => this._cornersOf(camera, world, row));
    }

    _cornersOf (camera, world, row) {
        if (camera.tilted && !(row && (world.isPinned(row) || world.depthOf(row)))) return new Space(camera, true, false).corners();
        const matrix = row ? camera.through(world, row, false) : camera.transform(false);
        return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([u, v]) => invert(matrix, u, v));
    }

    /**
     * 正看着 world 的每个镜头，盖住 row 自己坐标里的哪一片、放大了几倍。
     * @returns {Array<{zoom: number, box: Array<number>, middle: Array<number>}>} box 是 [左, 下, 右, 上]。
     */
    sightsOf (world, row) {
        const cameras = [...this.scenes].map(skin => skin.lensOn(world)).filter(Boolean);
        if (world === this.world) cameras.unshift(...(this.frames.active ? this.frames.list.map(({camera}) => camera) : [this.camera]));
        const scale = Math.max(Math.abs(world.get(row, SCALE_X)), Math.abs(world.get(row, SCALE_Y)));
        return cameras.map(camera => {
            const points = this._cornersOf(camera, world, row).map(([x, y]) => world.query.toLocal(row, x, y));
            const xs = points.map(([x]) => x);
            const ys = points.map(([, y]) => y);
            const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            return {zoom: camera.pose().zoom * scale, box, middle: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]};
        }).filter(({box}) => box.every(Number.isFinite));
    }

    /** 盖在最上面的一张画布：物理的调试线条。null 是撤掉。 */
    setTopCanvas (canvas) {
        this.overlay.setTop(canvas);
        this.refreshOverlay();
    }

    // ---- 作者写的着色器

    checkGameMaterial (layer) {
        return this.materials.check(layer);
    }

    /** @param {?Map} bindings 可画对象编号或 'world' | 'ui' | 'final' → 从下到上的效果。 */
    setGameMaterials (bindings) {
        this.materials.set(bindings);
    }

    applyUIMaterials (canvas, layers) {
        return this.materials.applyTo(canvas, layers);
    }

    addUIBackdrop (canvas, layers, transform) {
        return this.materials.addPanel(canvas, layers, transform);
    }

    clearUIBackdrops () {
        this.materials.clearPanels();
    }

    /** 双点轨迹的底图：横向从尾到头，纵向从刀根到刀尖。颜色变了要重画。 */
    createTrailTexture ([r, g, b]) {
        const size = 64;
        const picture = new ImageData(size, size);
        const smooth = (from, to, x) => {
            const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
            return t * t * (3 - 2 * t);
        };
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const u = (x + 0.5) / size;
                const v = (y + 0.5) / size;
                const core = smooth(0.6, 0.92, v) * 0.65;
                const alpha = smooth(0, 0.14, v) * (1 - smooth(0.96, 1, v)) * u * u * (0.28 + 0.72 * v);
                picture.data.set([r, g, b].map(c => (c + (1 - c) * core) * 255).concat(alpha * 255), (y * size + x) * 4);
            }
        }
        const [canvas, context] = makeCanvas(size, size);
        context.putImageData(picture, 0, 0);
        return this.createTexture(canvas);
    }

    /** 从后往前第几个画，从 1 起；不在台上是 0。 */
    getMaterialOrder (id) {
        const drawable = this.drawables[id];
        return drawable && drawable.world === this.world ? this.getDrawableOrder(id) + 1 : 0;
    }

    updateWorldShake (x, y) {
        this.jolt[0] = x;
        this.jolt[1] = y;
        this.dirty = true;
    }

    /**
     * 画一帧。
     * @param {boolean} paced 作品自己一步步在走：显卡还没做完前面的就先不画，下一步再说。截图、预览不给，要的就是现在这一张。
     */
    draw (paced = false) {
        if (paced === true && this.snapshots.length === 0 && this._lags()) return;
        const now = performance.now();
        for (const skin of this.media) skin.tick(now);
        for (const skin of this.scenes) skin.tick();
        this._adoptProjection();
        for (const prepare of [...this.preparers]) prepare();
        if (this.folders) this.folders.settle();
        this.solids.update();
        this.tilemap.update();
        this.materials.update();
        if (this.recorder) this.recorder.replay();
        if (this.quake) {
            this.quake.update();
            this._divide();
        }
        this.lighting.update();
        // 有人说脏就真画：截图、录屏要的是「现在就有一张新画面」
        if (this.dirty) this.engine.invalidate();
        const drawn = this.engine.draw();
        this.dirty = false;
        if (this.listenerCount('CanvasRenderReady') > 0) this.emit('CanvasRenderReady', this.canvas);
        if (this.snapshots.length > 0 && drawn) {
            const picture = this.canvas.toDataURL();
            this.snapshots.splice(0).forEach(callback => callback(picture));
        }
    }

    /** 显卡手里还压着没做完的，这一步就不画。自动画质时，一直吃力就降一档。 */
    _lags () {
        const {backend} = this.engine;
        if (!backend) return false;
        const late = backend.backlog >= AHEAD;
        if (++this.paced < TRIAL) return late;
        this.paced = 0;
        const tilted = this.frames.list.some(({camera}) => camera.tilted);
        // 刚打开时在编着色器，慢一次不算
        this.strained = tilted && this.wantedDetail === null && backend.spent > HEAVY ? this.strained + 1 : 0;
        if (this.strained >= 2 && backend.tier > 0) {
            backend.tier--;
            this.strained = 0;
        }
        return late;
    }

    requestSnapshot (callback) {
        this.engine.invalidate();
        this.dirty = true;
        this.snapshots.push(callback);
    }

    destroy () {
        for (let id = 0; id < this.skins.length; id++) this.destroySkin(id);
        this.engine.destroy();
    }

    // ---- 内部

    allWorlds () {
        return [this.world, ...this.worlds.values()];
    }

    _makeWorld () {
        const world = new World(this.groups);
        world.owners = [];
        world.query = new Query(world, this.images);
        return world;
    }

    _takeId (free, list) {
        return free.length > 0 ? free.pop() : list.length;
    }

    addSkin (Type, ...rest) {
        const id = this._takeId(this.freeSkins, this.skins);
        return (this.skins[id] = new Type(this, id, ...rest));
    }

    /** 编号 id 上的造型，不是这一种就原地换成这一种，穿着它的角色跟着换。 */
    _skinAs (id, Type) {
        const old = this.skins[id];
        if (old instanceof Type) return old;
        const skin = this.skins[id] = new Type(this, id);
        if (old) {
            for (const drawable of [...old.wearers]) if (drawable.skin === old) drawable.wear(skin);
            for (const drawable of [...old.wearers]) drawable.lose(old);
            old.dispose();
        }
        return skin;
    }

    _media (id, use, otherwise) {
        return this.skins[id] instanceof MediaSkin ? use(this.skins[id]) : otherwise;
    }

    _offsetOf (world, group) {
        let before = 0;
        for (const [name, order] of world.layers) {
            if (name === group) return before;
            before += order.count;
        }
        return before;
    }

    _toStage (x, y) {
        const width = this.canvas.clientWidth || this.requested[0];
        const height = this.canvas.clientHeight || this.requested[1];
        return this.camera.unproject(2 * x / width - 1, 1 - 2 * y / height);
    }

    _pickAt (world, x, y, wanted = null) {
        const row = world.query.pick(x, y, this._pickable(world, wanted));
        return row ? world.owners[row].id : NONE;
    }

    _pickable (world, wanted) {
        return row => {
            const drawable = world.owners[row];
            return !(drawable.skin instanceof PenSkin) && (!wanted || wanted.has(drawable.id));
        };
    }

    /** 舞台或画布的尺寸变了：跟着它走的都重新量一遍。 */
    _remeasure () {
        this.density = this.canvas.width / this.getNativeSize()[0];
        for (const skin of this.surfaces) {
            if (skin instanceof PenSkin) skin.resize();
            else skin.setResolution();
        }
        for (const skin of this.scenes) skin.rebuild();
        for (const drawable of this.drawables) if (drawable) drawable.refresh();
        if (this.frames) this.frames.rebuild();
        this.dirty = true;
    }

    /** 这个世界里和 depth 一样的那一层，没有就加一层，满了就用最后一层。 */
    depthIn (world, {moveX = 1, moveY = 1, lens = 1, driftX = 0, driftY = 0, group = ''}) {
        const key = [moveX, moveY, lens, group].join();
        const known = world.depths.findIndex(depth => depth && depth.key === key);
        const at = known > 0 ? known : Math.min(world.depths.length, MAX_DEPTHS - 1);
        const old = world.depths[at];
        if (known < 0 || old.driftX !== driftX || old.driftY !== driftY) {
            world.depths[at] = {key, moveX, moveY, lens, driftX, driftY};
            world.version++;
        }
        return at;
    }
}

installLegacySkins();
installLegacyDrawable(Drawable);
installLegacyStage(Stage);
