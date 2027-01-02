const MathUtil = require('../util/math-util');
const {normalizePath, resolveAlias, uniqueNameFor, findIndexByPath} = require('../util/folder-tree');
const Cast = require('../util/cast');
const Clone = require('../util/clone');
const Target = require('../engine/target');
const StageLayering = require('../engine/stage-layering');
const {hasStore} = require('../engine/collision-shapes');
const {FALLBACK} = require('../engine/collision-index');
const interpolate = require('../engine/tw-interpolate');
const {indexOfFromEnds} = require('../util/ordered-array');

/** 跨场景角色的场景归属，与 engine/scene-manager.js 的 SHARED_SCENE_ID 是同一个值。 */
const SHARED_SCENE_ID = '*';

/**
 * 换造型时往后预取几张（见 _prefetchNextCostumes）。一帧换一张、渲染器一帧至少交 2 张给浏览器，3 张让下一张
 * 总是提前两三帧排上；再多只是把后台预加载做的事挪到前台。
 */
const PREFETCH_AHEAD = 3;

/**
 * Copy a flat map of primitives. Graphic effects and edge-activated hat values are both of that
 * shape, and copying them with Clone.simple means a JSON round trip per clone, which is one of the
 * larger costs of creating a few thousand clones. Falls back to the deep copy if a value turns out
 * not to be a primitive, so an extension storing something richer still behaves as before.
 * @param {object} original Map to copy.
 * @returns {object} The copy.
 */
/*
 * Scratch space for values handed to the renderer. The renderer copies out of these immediately and
 * never keeps a reference, and every caller below finishes reading them before it can run any code
 * that might move a target again, so one shared copy is enough. Two of these were allocated per
 * moved sprite per frame, which is the largest source of per-frame garbage once a project has
 * thousands of clones, and garbage is what makes frame times spike.
 */
// 鼠标命中判断和扩展依赖 drawableID 是可枚举的自有属性。建、删、休眠、直接换 ID 都会使反查表失效。
const drawableDescriptor = {
    configurable: true,
    enumerable: true,
    get () {
        return this._drawableID;
    },
    set (id) {
        if (this.sprite && this.sprite._collisionCloneIndex) this.sprite._collisionCloneIndex = null;
        this._drawableID = id;
        if (this.runtime) this.runtime._motionEpoch++;
    }
};

const scratchPosition = [0, 0];
const scratchScale = [0, 0];
const scratchVisPosition = [0, 0];
const scratchDirectionAndScale = {direction: 90, scale: scratchScale};

const cloneFlatMap = original => {
    const copy = {};
    for (const key in original) {
        if (!Object.prototype.hasOwnProperty.call(original, key)) continue;
        const value = original[key];
        if (value !== null && typeof value === 'object') {
            return Clone.simple(original);
        }
        copy[key] = value;
    }
    return copy;
};

/**
 * Rendered target: instance of a sprite (clone), or the stage.
 */
class RenderedTarget extends Target {
    /**
     * @param {!Sprite} sprite Reference to the parent sprite.
     * @param {Runtime} runtime Reference to the runtime.
     * @constructor
     */
    constructor (sprite, runtime) {
        super(runtime, sprite.blocks, sprite.frames, sprite.id);
        /**
         * Reference to the sprite that this is a render of.
         * @type {!Sprite}
         */
        this.sprite = sprite;
        /**
         * Reference to the global renderer for this VM, if one exists.
         * @type {?RenderWebGL}
         */
        this.renderer = null;
        if (this.runtime) {
            this.renderer = this.runtime.renderer;
        }
        /**
         * ID of the drawable for this rendered target,
         * returned by the renderer, if rendered.
         * @type {?Number}
         */
        this._drawableID = null;
        Object.defineProperty(this, 'drawableID', drawableDescriptor);

        /**
         * Drag state of this rendered target. If true, x/y position can't be
         * changed by blocks.
         * @type {boolean}
         */
        this._dragging = false;

        /**
         * Map of current graphic effect values.
         * @type {!Object.<string, number>}
         */
        /*
         * 新特效必须加在这里：编译器靠 hasOwnProperty(target.effects, name) 判断特效
         * 存不存在，漏了的话编译模式会把这个特效悄悄丢掉，解释器却正常。
         */
        this.effects = {
            color: 0,
            fisheye: 0,
            whirl: 0,
            pixelate: 0,
            mosaic: 0,
            brightness: 0,
            ghost: 0,
            saturation: 0,
            lightness: 0
        };

        /**
         * Whether this represents an "original" non-clone rendered-target for a sprite,
         * i.e., created by the editor and not clone blocks.
         * @type {boolean}
         */
        this.isOriginal = true;

        /**
         * Whether this rendered target represents the Scratch stage.
         * @type {boolean}
         */
        this.isStage = false;

        /**
        * Scratch X coordinate. Currently should range from -240 to 240.
        * @type {Number}
        */
        this._motionPage = null;
        this._motionRow = 0;
        this._x = 0;

        /**
        * Scratch Y coordinate. Currently should range from -180 to 180.
        * @type {number}
        */
        this._y = 0;

        /**
         * Scratch direction. Currently should range from -179 to 180.
         * @type {number}
         */
        this.direction = 90;

        /**
         * Whether the rendered target is draggable on the stage
         * @type {boolean}
         */
        this.draggable = false;

        /**
        * Whether the rendered target is currently visible.
        * @type {boolean}
        */
        this._visible = true;

        /**
        * Size of rendered target as a percent of costume size.
        * @type {number}
        */
        this._size = 100;

        /**
         * Non-uniform scale dimensions of rendered target as a percent of original size.
         */
        this._size2d = [100, 100];

        /**
         * 拉伸，[横 %, 竖 %]（「将拉伸设为 x y」）。
         *
         * 不单独往渲染器送：它乘进 _size2d 里（_size2d = 大小 × 拉伸），这样碰撞索引、
         * 引擎扩展这些读 size2d 的地方不用改一行就认得拉伸。
         * @type {Array<number>}
         */
        this._stretch = [100, 100];

        /**
         * 旋转中心相对造型自身旋转中心的偏移，[x, y]，舞台单位、100% 大小下，y 向上。
         * 属于角色不属于造型：换造型不清零。
         * @type {Array<number>}
         */
        this.rotationCenterOffset = [0, 0];

        /**
         * 动画属性轨道叠在画面上的量（engine/animation 写，`setAnimVisual`）。null 是没有。
         * @type {?object}
         */
        this._animVisual = null;

        /**
         * 动画的播放状态（engine/animation/manager.js），只在内存里。
         * @type {?object}
         */
        this._anim = null;

        /**
         * 对话框样式（「将对话框样式设为」「将对话框 [ ] 颜色设为」）。
         * null 就是原版的样子；否则是 {preset, fill, text, stroke}，颜色为 null 时用预设的。
         * @type {?object}
         */
        this.bubbleStyle = null;

        /**
         * Currently selected costume index.
         * @type {number}
         */
        this.currentCostume = 0;

        /**
         * Current rotation style.
         * @type {!string}
         */
        this._rotationStyle = RenderedTarget.ROTATION_STYLE_ALL_AROUND;

        /**
         * Loudness for sound playback for this target, as a percentage.
         * @type {number}
         */
        this.volume = 100;

        /**
         * Current tempo (used by the music extension).
         * This property is global to the project and stored in the stage.
         * @type {number}
         */
        this.tempo = 60;

        /**
         * The transparency of the video (used by extensions with camera input).
         * This property is global to the project and stored in the stage.
         * @type {number}
         */
        this.videoTransparency = 50;

        /**
         * The state of the video input (used by extensions with camera input).
         * This property is global to the project and stored in the stage.
         *
         * Defaults to ON. This setting does not turn the video by itself. A
         * video extension once loaded will set the video device to this
         * setting. Set to ON when a video extension is added in the editor the
         * video will start ON. If the extension is loaded as part of loading a
         * saved project the extension will see the value set when the stage
         * was loaded from the saved values including the video state.
         *
         * @type {string}
         */
        this.videoState = RenderedTarget.VIDEO_STATE.ON;

        /**
         * The language to use for speech synthesis, in the text2speech extension.
         * It is initialized to null so that on extension load, we can check for
         * this and try setting it using the editor locale.
         * @type {string}
         */
        this.textToSpeechLanguage = null;

        // Node-style event emitters have non-zero performance overhead compared to function calls, so we
        // replace some very high frequency events with these specific methods that are overridden elsewhere.
        this._onTargetMoved = null;
        this._onTargetVisualChange = null;

        this.interpolationData = null;

        /**
         * 补帧此刻要不要管这个角色：`'auto'` 按引擎那套启发式猜，`'on'` 一直补，`'off'` 永不补。
         *
         * 这是**运行时**的值 —— 积木能改它。绿旗会把它拨回 interpolationSetting 那一档。
         * 克隆体建出来时继承本体当时的值，之后各改各的。
         * @type {string}
         */
        this.interpolationMode = 'auto';

        /**
         * 多大的位移算「瞬移」而不是「在走」（舞台格）。null = 按角色尺寸自动算。
         * 运行时值，同样绿旗归位。只在 `interpolationMode === 'auto'` 时有意义。
         * @type {?number}
         */
        this.interpolationTolerance = null;

        /**
         * 作者在作品设置里给这个角色定的档，null = 跟随它所在的文件夹。
         *
         * 和上面那个运行时值分开，是因为积木改过之后绿旗要能退回来 —— 配置是作品的初始
         * 状态，每次运行都从同一处开始才可预测。存进作品文件的是它。
         * @type {?string}
         */
        this.interpolationSetting = null;

        /**
         * 配置里的容差，null = 跟随文件夹 / 自动。
         * @type {?number}
         */
        this.interpolationToleranceSetting = null;

        /**
         * sceneId 访问器背后的字段；读写一律走 sceneId，跨场景角色那一档由它推导。
         * @type {?string}
         */
        this._sceneId = null;

        /**
         * 现在显示这个角色的第几张地图（见 engine/tilemap）。克隆体各记各的，和造型号一个道理。
         * @type {number}
         */
        this.currentTilemap = 0;

        /**
         * 地图层挂在 drawable 上的状态，runtime.tilemaps 维护；没有地图、不在前台时是 null。
         * @type {?object}
         */
        this.tilemapState = null;

        /**
         * 这个角色自己的那几份视频播放器：造型对象 → {skinId, …}，由外观积木（scratch3_looks 的视频那组）
         * 管。穿着这张造型时穿的是这里的皮肤，不是造型上那张共用的。没有用积木放过视频时是 null。
         * @type {?Map<object, object>}
         */
        this.videoInstances = null;

        /**
         * 场景画面：这个角色正穿着另一个场景的画面当造型（积木「把我的造型设为场景 [X] 的画面」）。
         * 运行时状态，不存进作品；记账在 runtime.scenes.views（engine/scene-view.js）。没在看是 null。
         * @type {?object}
         */
        this._sceneView = null;

        this.extractProperties = {};

        // CCW: module sprite
        this.isModule = sprite.name.startsWith('#modules/');
    }

    /**
     * How this sprite's scripts are divided into files; see util/code-files.
     * The sprite owns them, as it owns the scripts.
     * @type {?object}
     */
    get codeFiles () {
        return this.sprite.codeFiles;
    }

    set codeFiles (codeFiles) {
        this.sprite.codeFiles = codeFiles;
    }

    /**
     * 角色所在的文件夹（舞台级命名空间里的路径，空串是根），见 util/folder-tree。
     * @type {string}
     */
    get folder () {
        return this.sprite.folder;
    }

    set folder (folder) {
        this.sprite.folder = folder;
    }

    /**
     * 这个角色自己的文件夹清单（舞台的同时是舞台级命名空间的清单）。
     * @type {Array.<string>}
     */
    get folders () {
        return this.sprite.folders;
    }

    set folders (folders) {
        this.sprite.folders = folders;
    }

    /**
     * 等第一次用到再建的默认文件夹（'costume' / 'sound'），见 Sprite#autoFolders。
     * @type {Array.<string>}
     */
    get autoFolders () {
        return this.sprite.autoFolders;
    }

    set autoFolders (kinds) {
        this.sprite.autoFolders = kinds;
    }

    /**
     * 每一层的手动顺序，见 Sprite#order。
     * @type {object}
     */
    get order () {
        return this.sprite.order;
    }

    set order (order) {
        this.sprite.order = order;
    }

    /**
     * 文件夹的图标和颜色，见 Sprite#folderStyles。
     * @type {object}
     */
    get folderStyles () {
        return this.sprite.folderStyles;
    }

    set folderStyles (styles) {
        this.sprite.folderStyles = styles;
    }

    get size () {
        return this.isModule ? 0 : this._size;
    }
    set size (size) {
        this._size = size;
        const s = this.size;
        this._size2d = [s * this._stretch[0] / 100, s * this._stretch[1] / 100];
    }
    get stretch () {
        return this._stretch;
    }
    get size2d () {
        return this.isModule ? [0, 0] : this._size2d;
    }
    set size2d ([width, height]) {
        this._size2d = [width, height];
        // 两个轴各缩各的也会改变碰撞体在舞台上的形状（圆会被拉成椭圆），
        // 和挪位置、转方向一样要让碰撞索引重算 —— 这一路不走 setSize，没人替它打记号
        this._collisionMoved();
    }

    // 下面这几项一变，角色就可能不能再和别人一起整批移动（见 Runtime._motionEpoch）
    get dragging () {
        return this._dragging;
    }

    set dragging (value) {
        if (this._dragging === value) return;
        this._dragging = value;
        if (this.runtime) this.runtime._motionEpoch++;
    }

    get _animVis () {
        return this._animVisual;
    }

    set _animVis (value) {
        if (this._animVisual === value) return;
        this._animVisual = value;
        if (this.runtime) this.runtime._motionEpoch++;
    }

    get rotationStyle () {
        return this._rotationStyle;
    }

    set rotationStyle (value) {
        if (this._rotationStyle === value) return;
        this._rotationStyle = value;
        if (this.runtime) this.runtime._motionEpoch++;
    }

    get onTargetMoved () {
        return this._onTargetMoved;
    }

    set onTargetMoved (value) {
        if (this._onTargetMoved === value) return;
        this._onTargetMoved = value;
        if (this.runtime) this.runtime._motionEpoch++;
    }

    get onTargetVisualChange () {
        return this._onTargetVisualChange;
    }

    set onTargetVisualChange (value) {
        if (this._onTargetVisualChange === value) return;
        this._onTargetVisualChange = value;
        if (this.runtime) this.runtime._motionEpoch++;
    }

    get visible () {
        return this.isModule ? false : this._visible;
    }

    set visible (visible) {
        if (this._visible !== visible && this.runtime) this.runtime._motionEpoch++;
        this._visible = visible;
    }

    get x () {
        if (this.isModule) return 0;
        return this._motionPage ? this._motionPage.x[this._motionRow] : this._x;
    }

    set x (x) {
        if (this._motionPage) {
            if (typeof x === 'number') {
                this._motionPage.x[this._motionRow] = x;
                return;
            }
            // 扩展可直接写非数字，脱离数值列，保留另一个坐标。
            this._y = this._motionPage.y[this._motionRow];
            this._motionPage = null;
            this.runtime._motionEpoch++;
        }
        this._x = x;
    }

    get y () {
        if (this.isModule) return 0;
        return this._motionPage ? this._motionPage.y[this._motionRow] : this._y;
    }

    set y (y) {
        if (this._motionPage) {
            if (typeof y === 'number') {
                this._motionPage.y[this._motionRow] = y;
                return;
            }
            this._x = this._motionPage.x[this._motionRow];
            this._motionPage = null;
            this.runtime._motionEpoch++;
        }
        this._y = y;
    }

    get originalTargetId () {
        return this.isOriginal ? this.id : this.sprite.clones[0].id;
    }

    /**
     * 场景归属，见 engine/scene-manager.js。舞台永远没有名单；模块角色恒为「全部场景」，
     * 因为全局自制积木在每个场景里都要能用。
     * @type {?(string|Set.<string>)}
     */
    get sceneSet () {
        if (this.isStage) return null;
        if (this.isModule) return '*';
        return (this.sprite && this.sprite.sceneSet) || null;
    }

    /**
     * 这个 target 属于哪个场景。SceneManager 是唯一的写入者（「_claimTargets」），克隆体在
     * makeClone 时继承；跨场景角色由 「sceneSet」 推导出恒定的 '*'，与任何场景互通，
     * 所以那一档不可能写错、也不用维护。没有场景记录时是 null，表示「不定域」。
     * @type {?string}
     */
    get sceneId () {
        return this.sceneSet ? SHARED_SCENE_ID : (this._sceneId || null);
    }

    set sceneId (id) {
        this._sceneId = (typeof id === 'string' && id) ? id : null;
    }

    /**
     * Create a drawable with the this.renderer.
     * @param {boolean} layerGroup The layer group this drawable should be added to
     */
    initDrawable (layerGroup) {
        if (this.renderer) {
            this.drawableID = this.renderer.createDrawable(layerGroup);
            // 已经在表里的（编辑器挂上渲染器时补建）：按 drawable 找角色的缓存要跟上
            if (this.runtime) this.runtime._targetDrawableChanged(this);
        }
        // If we're a clone, start the hats.
        if (!this.isOriginal) {
            this.runtime.startHats(
                'control_start_as_clone', null, this
            );
        }
    }

    get audioPlayer () {
        /* eslint-disable no-console */
        console.warn('get audioPlayer deprecated, please update to use .sprite.soundBank methods');
        console.warn(new Error('stack for debug').stack);
        /* eslint-enable no-console */
        const bank = this.sprite.soundBank;
        const audioPlayerProxy = {
            playSound: soundId => bank.play(this, soundId)
        };

        Object.defineProperty(this, 'audioPlayer', {
            configurable: false,
            enumerable: true,
            writable: false,
            value: audioPlayerProxy
        });

        return audioPlayerProxy;
    }

    /**
     * Initialize the audio player for this sprite or clone.
     */
    initAudio () {
    }

    /**
     * Rotation style for "all around"/spinning.
     * @type {string}
     */
    static get ROTATION_STYLE_ALL_AROUND () {
        return 'all around';
    }

    /**
     * Rotation style for "left-right"/flipping.
     * @type {string}
     */
    static get ROTATION_STYLE_LEFT_RIGHT () {
        return 'left-right';
    }

    /**
     * Rotation style for "no rotation."
     * @type {string}
     */
    static get ROTATION_STYLE_NONE () {
        return "don't rotate";
    }

    /**
     * Available states for video input.
     * @enum {string}
     */
    static get VIDEO_STATE () {
        return {
            OFF: 'off',
            ON: 'on',
            ON_FLIPPED: 'on-flipped'
        };
    }

    emitVisualChange () {
        if (this.onTargetVisualChange) {
            this.onTargetVisualChange(this);
            this.emit('EVENT_TARGET_VISUAL_CHANGE', this);
        }
    }

    /**
     * Set the X and Y coordinates.
     * @param {!number} x New X coordinate, in Scratch coordinates.
     * @param {!number} y New Y coordinate, in Scratch coordinates.
     * @param {?boolean} force Force setting X/Y, in case of dragging
     */
    setXY (x, y, force) { // used by compiler
        if (this.isStage) return;
        if (this.dragging && !force) return;
        const oldX = this.x;
        const oldY = this.y;
        if (this.renderer) {
            scratchPosition[0] = x;
            scratchPosition[1] = y;
            const position = this.runtime.runtimeOptions.fencing ?
                this.renderer.getFencedPositionOfDrawable(this.drawableID, scratchPosition) :
                scratchPosition;
            this.x = position[0];
            this.y = position[1];

            this.renderer.updateDrawablePosition(this.drawableID, this._animVis ? this._visPosition() : position);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        } else {
            this.x = x;
            this.y = y;
        }
        if (this.onTargetMoved) {
            this.onTargetMoved(this, oldX, oldY, force);
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Get the rendered direction and scale, after applying rotation style.
     * @return {object<string, number>} Direction and scale to render.
     */
    _getRenderedDirectionAndScale () {
        // Default: no changes to `this.direction` or `this.scale`.
        let finalDirection = this.direction;
        let scaleFlip = 1;
        if (this.rotationStyle === RenderedTarget.ROTATION_STYLE_NONE) {
            // Force rendered direction to be 90.
            finalDirection = 90;
        } else if (this.rotationStyle === RenderedTarget.ROTATION_STYLE_LEFT_RIGHT) {
            // Force rendered direction to be 90, and flip drawable if needed.
            finalDirection = 90;
            scaleFlip = (this.direction < 0) ? -1 : 1;
        }
        // Every caller reads this before running anything else; see the note at the top of the file.
        scratchScale[0] = scaleFlip * this._size2d[0];
        scratchScale[1] = this._size2d[1];
        // 动画属性轨道叠在画面上（只改画面，不改 direction / size）
        const vis = this._animVis;
        if (vis) {
            finalDirection += vis.rot;
            scratchScale[0] *= vis.sx;
            scratchScale[1] *= vis.sy;
        }
        scratchDirectionAndScale.direction = finalDirection;
        return scratchDirectionAndScale;
    }

    /**
     * 画面上的位置：坐标加上动画属性轨道的偏移。
     * @returns {Array.<number>} [x, y]（同一个数组，别存）
     */
    _visPosition () {
        const vis = this._animVis;
        scratchVisPosition[0] = this.x + (vis ? vis.ox : 0);
        scratchVisPosition[1] = this.y + (vis ? vis.oy : 0);
        return scratchVisPosition;
    }

    /**
     * 画面上的特效值：积木设的加上动画属性轨道的。
     * @param {string} name 特效名
     * @returns {number} 值
     */
    _visEffect (name) {
        const base = this.effects[name] || 0;
        const vis = this._animVis;
        return vis && vis.fx[name] ? base + vis.fx[name] : base;
    }

    /**
     * 动画属性轨道这一步的结果交给渲染器（engine/animation 每一步调）。null 是撤掉。
     * 偏移、旋转、缩放、特效、显示都只改画面：x / y / direction / size / effects / visible 不变，
     * 积木读到的和存档存的都是原来的值。
     * @param {?{ox: number, oy: number, rot: number, sx: number, sy: number, fx: object, hide: boolean}} vis 叠加量
     */
    setAnimVisual (vis) {
        const before = this._animVis;
        if (!vis && !before) return;
        this._animVis = vis;
        if (!this.renderer || this.drawableID === null) return;
        this.renderer.updateDrawablePosition(this.drawableID, this._visPosition());
        const {direction, scale} = this._getRenderedDirectionAndScale();
        this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale);
        const names = new Set([...Object.keys(before ? before.fx : {}), ...Object.keys(vis ? vis.fx : {})]);
        for (const name of names) {
            if (Object.prototype.hasOwnProperty.call(this.effects, name)) {
                this.renderer.updateDrawableEffect(this.drawableID, name, this._visEffect(name));
            }
        }
        this.renderer.updateDrawableVisible(this.drawableID, this.visible && !this._uiCostumeActive && !(vis && vis.hide));
        if (this.visible) {
            this.emitVisualChange();
            this.runtime.requestRedraw();
        }
    }

    /**
     * Set the direction.
     * @param {!number} direction New direction.
     */
    setDirection (direction) { // used by compiler
        if (this.isStage) {
            return;
        }
        if (!isFinite(direction)) {
            return;
        }
        // Keep direction between -179 and +180.
        this.direction = MathUtil.wrapClamp(direction, -179, 180);
        if (this.renderer) {
            const {direction: renderedDirection, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, renderedDirection, scale);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set draggability; i.e., whether it's able to be dragged in the player
     * @param {!boolean} draggable True if should be draggable.
     */
    setDraggable (draggable) {
        if (this.isStage) return;
        this.draggable = !!draggable;
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set visibility; i.e., whether it's shown or hidden.
     * @param {!boolean} visible True if should be shown.
     */
    setVisible (visible) { // used by compiler
        if (this.isStage || this.isModule) {
            return;
        }
        this.visible = !!visible;
        if (this.renderer) {
            this.renderer.updateDrawableVisible(this.drawableID, this.visible && !this._uiCostumeActive && !(this._animVis && this._animVis.hide));
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set size, as a percentage of the costume size.
     * @param {!number} size Size of rendered target, as % of costume size.
     */
    setSize (size) { // used by compiler
        if (this.isStage) {
            return;
        }
        if (this.renderer) {
            // Clamp to scales relative to costume and stage size.
            // See original ScratchSprite.as:setSize.
            const costumeSize = this.renderer.getCurrentSkinSize(this.drawableID);
            const origW = costumeSize[0];
            const origH = costumeSize[1];
            // 一张造型都没有时没有「造型尺寸」可比，钳制不做：否则 5 / 0 会把大小顶到至少 100%，
            // 之后加回造型时用户设的大小就丢了
            const noCostume = this.sprite.costumes.length === 0 && origW === 0 && origH === 0;
            const fencing = this.runtime.runtimeOptions.fencing && !noCostume;
            const minScale = fencing ? Math.min(1, Math.max(5 / origW, 5 / origH)) : 0;
            const maxScale = fencing ? Math.min(
                (1.5 * this.runtime.stageWidth) / origW,
                (1.5 * this.runtime.stageHeight) / origH
            ) : Infinity;
            this.size = MathUtil.clamp(size / 100, minScale, maxScale) * 100;
            const {direction, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        } else {
            // tw: setSize should update size even without a renderer
            // needed by tw-change-size-does-not-use-rounded-size.sb3 test
            this.size = size;
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * 设置拉伸（横、竖两个百分比）。
     * @param {number} x 横向 %。
     * @param {number} y 纵向 %。
     */
    setStretch (x, y) { // used by compiler
        if (this.isStage) return;
        if (!isFinite(x) || !isFinite(y)) return;
        if (this._stretch[0] === x && this._stretch[1] === y) return;
        this._stretch = [x, y];
        // 走 size 的 setter 把拉伸乘进 _size2d，并且不经过 setSize 的钳制
        this.size = this._size;
        if (this.renderer) {
            const {direction, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * 设置旋转中心偏移。
     * @param {number} x 向右为正。
     * @param {number} y 向上为正。
     */
    setRotationCenterOffset (x, y) { // used by compiler
        if (this.isStage) return;
        if (!isFinite(x) || !isFinite(y)) return;
        const offset = this.rotationCenterOffset;
        if (offset[0] === x && offset[1] === y) return;
        this.rotationCenterOffset = [x, y];
        if (this.renderer) {
            this.renderer.updateDrawableRotationCenterOffset(this.drawableID, this.rotationCenterOffset);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set a particular graphic effect value.
     * @param {!string} effectName Name of effect (see `RenderedTarget.prototype.effects`).
     * @param {!number} value Numerical magnitude of effect.
     */
    setEffect (effectName, value) { // used by compiler
        if (!Object.prototype.hasOwnProperty.call(this.effects, effectName)) return;
        this.effects[effectName] = value;
        if (this.renderer) {
            this.renderer.updateDrawableEffect(this.drawableID, effectName, this._animVis ? this._visEffect(effectName) : value);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
    }

    /**
     * Clear all graphic effects on this rendered target.
     */
    clearEffects () { // used by compiler
        for (const effectName in this.effects) {
            if (!Object.prototype.hasOwnProperty.call(this.effects, effectName)) continue;
            this.effects[effectName] = 0;
        }
        if (this.renderer) {
            for (const effectName in this.effects) {
                if (!Object.prototype.hasOwnProperty.call(this.effects, effectName)) continue;
                this.renderer.updateDrawableEffect(this.drawableID, effectName, this._animVis ? this._visEffect(effectName) : 0);
            }
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
    }

    /**
     * 此刻该穿哪张皮肤。一张造型都没有时穿渲染器那张共享的空皮肤：什么都不画、不参与碰撞和拾取、
     * 包围盒是角色位置上的一个点。别的渲染器没有空皮肤，给 undefined（它们对没皮肤的 drawable 是跳过不画）。
     * @returns {number|undefined} 皮肤 id
     * @private
     */
    _costumeSkinId () {
        // 穿着场景画面：换造型照样换下标（裁切用的是新造型），drawable 上还是那张画面
        if (this._sceneView !== null) return this.runtime.scenes.views.skinFor(this, this._ownCostumeSkinId());
        return this._ownCostumeSkinId();
    }

    /**
     * 告诉渲染器接下来大概要换哪几张造型，让它们的图提前转好。
     *
     * 矢量造型用到才转成图（打开作品快），第一次换上的那一帧图还没到，逐帧动画开头几轮就一闪一闪。逐帧动画
     * 几乎都是「下一个造型」，倒着播的是上一个，所以换到第 N 张时把 N+1…N+PREFETCH_AHEAD 和 N-1 先排上队；
     * 已经转好的渲染器那边直接跳过，一次几个属性读取。
     * @private
     */
    _prefetchNextCostumes () {
        const renderer = this.renderer;
        if (!renderer || renderer.hasSkinsToPrefetch === false ||
            typeof renderer.prefetchSkin !== 'function' || this._sceneView !== null) return;
        const costumes = this.sprite.costumes;
        const count = costumes.length;
        if (count < 2) return;
        const at = this.currentCostume;
        const ahead = Math.min(PREFETCH_AHEAD, count - 1);
        for (let k = 1; k <= ahead; k++) {
            const skinId = costumes[(at + k) % count].skinId;
            if (typeof skinId === 'number') renderer.prefetchSkin(skinId, k);
        }
        if (count > ahead + 1) {
            const back = costumes[(at - 1 + count) % count].skinId;
            if (typeof back === 'number') renderer.prefetchSkin(back, ahead + 1);
        }
    }

    /**
     * 造型本身的皮肤，不管场景画面。
     * @returns {number|undefined} 皮肤 id
     * @private
     */
    _ownCostumeSkinId () {
        const costume = this.sprite.costumes[this.currentCostume];
        const own = costume && this.videoInstances !== null ? this.videoInstances.get(costume) : null;
        if (own) return own.skinId;
        const skinId = costume ? costume.skinId : null;
        // 造型有了但皮肤还没建好（图还在装）时也先穿空皮肤：没皮肤的 drawable 一问包围盒就抛。
        // 皮肤建好以后由装图的那一方再 setCostume / updateAllDrawableProperties 一次，和原来一样
        if (skinId !== null && typeof skinId !== 'undefined') return skinId;
        const renderer = this.renderer;
        return renderer && typeof renderer.getEmptySkinId === 'function' ? renderer.getEmptySkinId() : void 0;
    }

    /**
     * 造型表从有变没、从没变有之后，让这个角色的本体和所有克隆体重新对一次下标和皮肤。
     * 造型表是 sprite 上共用的，而 currentCostume 和 drawable 各管各的。
     * @private
     */
    _resyncCostumeOfClones () {
        const clones = this.sprite.clones;
        for (let i = 0; i < clones.length; i++) {
            clones[i].setCostume(clones[i].currentCostume);
        }
    }

    /**
     * Set the current costume.
     * @param {number} index New index of costume.
     */
    setCostume (index) {
        // 不是动画自己换的（积木、编辑器、扩展）：这只角色的动画让位，停在这一帧，直到下一次播放
        if (this._anim && !this._anim.applying) this.runtime.animation.yieldTo(this);
        // Keep the costume index within possible values.
        index = Math.round(index);
        if (index === Infinity || index === -Infinity || !index) {
            index = 0;
        }

        // 一张造型都没有是合法状态，下标恒为 0（wrapClamp 对空区间算出来是 NaN）
        const costumeCount = this.sprite.costumes.length;
        this.currentCostume = costumeCount === 0 ? 0 : MathUtil.wrapClamp(index, 0, costumeCount - 1);
        if (this.renderer) {
            // 地图角色的本体显示的是地图的第一层，换造型不动它
            if (this.tilemapState === null) {
                this.renderer.updateDrawableSkinId(this.drawableID, this._costumeSkinId());
                this._prefetchNextCostumes();
            }

            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Add a costume, taking care to avoid duplicate names.
     * @param {!object} costumeObject Object representing the costume.
     * @param {?int} index Index at which to add costume
     * @param {?boolean} isRemoteOperation Whether this is a remote operation
     * @param {string} [origin='editor'] 事件来源：'editor' | 'library' | 'remote'，编辑器据此忽略自己的回声
     */
    addCostume (costumeObject, index, isRemoteOperation, origin = 'editor', commitGuard, folderHint) {
        commitGuard?.();
        if (!(typeof index === 'number' && !isNaN(index))) {
            index = this.sprite.costumes.length;
        }
        const wasEmpty = this.sprite.costumes.length === 0;
        this.sprite.addCostumeAt(costumeObject, index, folderHint);
        // 零造型的角色收到第一张：本体和克隆体都换上它（之前穿的是空皮肤）
        if (wasEmpty) this._resyncCostumeOfClones();
        commitGuard?.committed(costumeObject.id);

        if (!isRemoteOperation) {
            const {
                id,
                assetId,
                bitmapResolution,
                dataFormat,
                md5,
                name,
                rotationCenterX,
                rotationCenterY,
                libraryId,
                folder
            } = costumeObject;
            this.runtime.emitTargetCostumeChanged(this.originalTargetId, ['add', id,
                {
                    id,
                    assetId,
                    bitmapResolution,
                    dataFormat,
                    md5ext: md5 ? md5 : `${assetId}.${dataFormat}`,
                    name,
                    rotationCenterX,
                    rotationCenterY,
                    libraryId,
                    folder,
                    origin
                }
            ]);
        }
    }

    /**
     * Rename a costume, taking care to avoid duplicate names.
     * @param {int} costumeIndex - the index of the costume to be renamed.
     * @param {string} newName - the desired new name of the costume (will be modified if already in use).
     * @param {boolean} [sendNameChangedEvent = true] whether to send an event when the name changes.
     */
    renameCostume (costumeIndex, newName, sendNameChangedEvent = true) {
        if (!this.getCostumes()[costumeIndex]) return;
        const others = this.sprite.costumes.filter((costume, index) => costumeIndex !== index);
        const usedNames = others.map(costume => costume.name);
        const oldName = this.getCostumes()[costumeIndex].name;
        const newUnusedName = uniqueNameFor(newName, usedNames, false, false, {
            folder: this.getCostumes()[costumeIndex].folder,
            folders: others.map(costume => costume.folder)
        });
        if (oldName === newUnusedName) {
            return;
        }
        const costume = this.getCostumes()[costumeIndex];
        costume.name = newUnusedName;
        if (sendNameChangedEvent) {
            this.runtime.emitTargetCostumeChanged(this.originalTargetId, ['update', costume.id,
                {name: newUnusedName, libraryId: costume.libraryId, origin: 'editor'}]);
        }

        if (this.isStage) {
            // Since this is a backdrop, go through all targets and
            // update any blocks referencing the old backdrop name
            const targets = this.runtime.targets;
            for (let i = 0; i < targets.length; i++) {
                const currTarget = targets[i];
                currTarget.blocks.updateAssetName(oldName, newUnusedName, 'backdrop', currTarget.originalTargetId);
            }
        } else {
            this.blocks.updateAssetName(oldName, newUnusedName, 'costume', this.originalTargetId);
        }
    }

    /**
     * Delete a costume by index.
     * @param {number} index Costume index to be deleted
     * @param {?boolean} isRemoteOperation Whether this is a remote operation
     * @param {string} [origin='editor'] 事件来源：'editor' | 'library' | 'remote'
     * @return {?object} The costume that was deleted or null
     * if the index was out of bounds of the costumes list.
     * 最后一张也能删：一张造型都没有的角色是合法状态（见 CLAUDE.md「零造型」）。
     */
    deleteCostume (index, isRemoteOperation, origin = 'editor') {
        const originalCostumeCount = this.sprite.costumes.length;

        if (index < 0 || index >= originalCostumeCount) {
            return null;
        }

        const deletedCostume = this.sprite.deleteCostumeAt(index);

        if (index === this.currentCostume && index === originalCostumeCount - 1) {
            this.setCostume(index - 1);
        } else if (index < this.currentCostume) {
            this.setCostume(this.currentCostume - 1);
        } else {
            this.setCostume(this.currentCostume);
        }
        // 删到一张不剩：克隆体也要换成空皮肤，它们手里那个下标已经指不到东西了
        if (this.sprite.costumes.length === 0) this._resyncCostumeOfClones();

        if (!isRemoteOperation) {
            this.runtime.emitTargetSimplePropertyChanged([[this.originalTargetId, {currentCostume: this.currentCostume}]]);
            this.runtime.emitTargetCostumeChanged(this.originalTargetId, ['delete', deletedCostume.id,
                {libraryId: deletedCostume.libraryId, origin}]);
        }

        this.runtime.requestTargetsUpdate(this);
        return deletedCostume;
    }

    /**
     * Add a sound, taking care to avoid duplicate names.
     * @param {!object} soundObject Object representing the sound.
     * @param {?int} index Index at which to add costume
     */
    addSound (soundObject, index, folderHint) {
        const usedNames = this.sprite.sounds.map(sound => sound.name);
        soundObject.name = uniqueNameFor(soundObject.name, usedNames, false, false, {
            folder: typeof soundObject.folder === 'string' ? soundObject.folder : (folderHint || ''),
            folders: this.sprite.sounds.map(sound => sound.folder)
        });
        if (typeof index === 'number' && !isNaN(index)) {
            this.sprite.sounds.splice(index, 0, soundObject);
        } else {
            this.sprite.sounds.push(soundObject);
        }
        // 资源库的引用数从活对象重建，这里只标脏
        if (this.runtime && this.runtime.library) this.runtime.library.invalidate();
    }

    /**
     * Rename a sound, taking care to avoid duplicate names.
     * @param {int} soundIndex - the index of the sound to be renamed.
     * @param {string} newName - the desired new name of the sound (will be modified if already in use).
     * @param {boolean} [sendNameChangedEvent = true] whether to send an event when the name changes.
     * @return {string} The new name of the sound.
     */
    renameSound (soundIndex, newName, sendNameChangedEvent = true) {
        const others = this.sprite.sounds.filter((sound, index) => soundIndex !== index);
        const usedNames = others.map(sound => sound.name);
        const oldName = this.sprite.sounds[soundIndex].name;
        const newUnusedName = uniqueNameFor(newName, usedNames, false, false, {
            folder: this.sprite.sounds[soundIndex].folder,
            folders: others.map(sound => sound.folder)
        });
        if (oldName === newUnusedName) {
            return;
        }
        this.sprite.sounds[soundIndex].name = newUnusedName;
        this.blocks.updateAssetName(oldName, newUnusedName, 'sound', this.originalTargetId);
        if (sendNameChangedEvent) {
            this.runtime.emitTargetSoundsChanged(
                this.originalTargetId, ['update', this.sprite.sounds[soundIndex].id,
                    {name: newUnusedName, libraryId: this.sprite.sounds[soundIndex].libraryId, origin: 'editor'}]
            );
        }
    }

    /**
     * 把一个造型放进另一个文件夹。只改 folder 字段：名字不动，所以脚本里按名字引用它的地方不受影响。
     * @param {number} costumeIndex 造型下标
     * @param {string} folder 路径（空串是根）
     * @param {string} [origin='editor'] 事件来源
     * @returns {boolean} 有没有改
     */
    setCostumeFolder (costumeIndex, folder, origin = 'editor') {
        const costume = this.getCostumes()[costumeIndex];
        const next = normalizePath(folder);
        if (!costume || (costume.folder || '') === next) return false;
        if (next) costume.folder = next;
        else delete costume.folder;
        this.runtime.emitTargetCostumeChanged(this.originalTargetId, ['update', costume.id,
            {folder: next, libraryId: costume.libraryId, origin}]);
        this.runtime.requestTargetsUpdate(this);
        return true;
    }

    /**
     * 同 setCostumeFolder，声音。
     * @param {number} soundIndex 声音下标
     * @param {string} folder 路径（空串是根）
     * @param {string} [origin='editor'] 事件来源
     * @returns {boolean} 有没有改
     */
    setSoundFolder (soundIndex, folder, origin = 'editor') {
        const sound = this.sprite.sounds[soundIndex];
        const next = normalizePath(folder);
        if (!sound || (sound.folder || '') === next) return false;
        if (next) sound.folder = next;
        else delete sound.folder;
        this.runtime.emitTargetSoundsChanged(this.originalTargetId, ['update', sound.id,
            {folder: next, libraryId: sound.libraryId, origin}]);
        this.runtime.requestTargetsUpdate(this);
        return true;
    }

    /**
     * Delete a sound by index.
     * @param {number} index Sound index to be deleted
     * @return {object} The deleted sound object, or null if no sound was deleted.
     */
    deleteSound (index) {
        // Make sure the sound index is not out of bounds
        if (index < 0 || index >= this.sprite.sounds.length) {
            return null;
        }
        // Delete the sound at the given index
        const deletedSound = this.sprite.sounds.splice(index, 1)[0];
        if (this.runtime && this.runtime.library) this.runtime.library.invalidate();
        this.runtime.requestTargetsUpdate(this);
        return deletedSound;
    }

    /**
     * Update the rotation style.
     * @param {!string} rotationStyle New rotation style.
     */
    setRotationStyle (rotationStyle) { // used by compiler
        if (rotationStyle === RenderedTarget.ROTATION_STYLE_NONE) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_NONE;
        } else if (rotationStyle === RenderedTarget.ROTATION_STYLE_ALL_AROUND) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_ALL_AROUND;
        } else if (rotationStyle === RenderedTarget.ROTATION_STYLE_LEFT_RIGHT) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_LEFT_RIGHT;
        }
        if (this.renderer) {
            const {direction, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this._collisionMoved();
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * 只按完整 name 精确匹配的造型下标。内部（改名、排序后找回当前造型……）一律用它，不受路径 / 短名后备查找影响。
     * @param {?string} costumeName 造型的 name。
     * @return {number} 下标，没有是 -1。
     */
    getCostumeIndexByExactName (costumeName) {
        const costumes = this.getCostumes();
        for (let i = 0; i < costumes.length; i++) {
            if (costumes[i].name === costumeName) {
                return i;
            }
        }
        return -1;
    }

    /**
     * 脚本里按名字找造型（含背景）：完整 name → `文件夹//短名` 路径 → 唯一的短名 → 别名表。规则见 folder-tree 的 findIndexByPath。
     * @param {?string} costumeName Name of a costume.
     * @return {number} Index of the named costume, or -1 if not present.
     */
    getCostumeIndexByName (costumeName) {
        const costumes = this.getCostumes();
        for (let i = 0; i < costumes.length; i++) {
            if (costumes[i].name === costumeName) {
                return i;
            }
        }
        const byPath = findIndexByPath(costumes, costumeName);
        if (byPath !== -1) return byPath;
        // 精确匹配失败才查别名表：老作品迁移时去掉了名字里的文件夹前缀，写在字符串或变量里的旧全名靠它找得到
        const aliases = this.runtime.treeAliases;
        if (aliases && costumeName !== null && costumeName !== undefined) {
            const fresh = resolveAlias(aliases, 'costume', this.originalTargetId, costumeName);
            if (fresh !== null && fresh !== costumeName) {
                for (let i = 0; i < costumes.length; i++) {
                    if (costumes[i].name === fresh) {
                        return i;
                    }
                }
            }
        }
        return -1;
    }

    /**
     * Get a costume index of this rendered target, by id of the costume.
     * @param {?string} costumeId Id of a costume.
     * @return {number} Index of the named costume, or -1 if not present.
     */
    getCostumeIndexById (costumeId) {
        const costumes = this.getCostumes();
        for (let i = 0; i < costumes.length; i++) {
            if (costumes[i].id === costumeId) {
                return i;
            }
        }
        return -1;
    }

    getCostumeById (id) {
        const costumes = this.getCostumes();
        for (let i = 0; i < costumes.length; i++) {
            if (costumes[i].id === id) {
                return costumes[i];
            }
        }
        return null;
    }

    /**
     * Get a costume of this rendered target by id.
     * @return {object} current costume
     */
    getCurrentCostume () {
        // 一张造型都没有时是 null
        return this.getCostumes()[this.currentCostume] || null;
    }

    /**
     * Get full costume list
     * @return {object[]} list of costumes
     */
    getCostumes () { // used by compiler
        return this.sprite.costumes;
    }

    /**
     * Reorder costume list by moving costume at costumeIndex to newIndex.
     * @param {!number} costumeIndex Index of the costume to move.
     * @param {!number} newIndex New index for that costume.
     * @returns {boolean} If a change occurred (i.e. if the indices do not match)
     */
    reorderCostume (costumeIndex, newIndex) {
        newIndex = MathUtil.clamp(newIndex, 0, this.sprite.costumes.length - 1);
        costumeIndex = MathUtil.clamp(costumeIndex, 0, this.sprite.costumes.length - 1);

        if (newIndex === costumeIndex) return false;

        const currentCostume = this.getCurrentCostume();
        const costume = this.sprite.costumes[costumeIndex];

        // Use the sprite method for deleting costumes because setCostume is handled manually
        this.sprite.deleteCostumeAt(costumeIndex);
        this.addCostume(costume, newIndex, true);
        const oldCurrentCostume = this.currentCostume;
        this.currentCostume = this.getCostumeIndexByExactName(currentCostume.name);
        if (oldCurrentCostume !== this.currentCostume) {
            this.runtime.emitTargetSimplePropertyChanged([
                [this.originalTargetId, {currentCostume: this.currentCostume}]
            ]);
        }
        this.runtime.emitTargetCostumeChanged(this.originalTargetId, ['reorder', [{id: currentCostume.id, currentIndex: newIndex}]]);
        return true;
    }

    /**
     * Reorder sound list by moving sound at soundIndex to newIndex.
     * @param {!number} soundIndex Index of the sound to move.
     * @param {!number} newIndex New index for that sound.
     * @returns {boolean} If a change occurred (i.e. if the indices do not match)
     */
    reorderSound (soundIndex, newIndex) {
        newIndex = MathUtil.clamp(newIndex, 0, this.sprite.sounds.length - 1);
        soundIndex = MathUtil.clamp(soundIndex, 0, this.sprite.sounds.length - 1);

        if (newIndex === soundIndex) return false;

        const sound = this.sprite.sounds[soundIndex];
        this.deleteSound(soundIndex);
        this.addSound(sound, newIndex);
        this.runtime.emitTargetSoundsChanged(this.originalTargetId, ['reorder', [{id: sound.id, currentIndex: newIndex}]]);
        return true;
    }

    /**
     * Get full sound list
     * @return {object[]} list of sounds
     */
    getSounds () {
        return this.sprite.sounds;
    }

    /**
     * Get a sound index of this rendered target, by id of the sound.
     * @param {?string} soundId Id of a sound.
     * @return {number} Index of the named sound, or -1 if not present.
     */
    getSoundIndexById (soundId) {
        const sounds = this.getSounds();
        for (let i = 0; i < sounds.length; i++) {
            if (sounds[i].id === soundId) {
                return i;
            }
        }
        return -1;
    }

    getSoundById (id) {
        const sounds = this.getSounds();
        for (let i = 0; i < sounds.length; i++) {
            if (sounds[i].id === id) {
                return sounds[i];
            }
        }
        return null;
    }

    /**
     * Update all drawable properties for this rendered target.
     * Use when a batch has changed, e.g., when the drawable is first created.
     */
    updateAllDrawableProperties () {
        this._collisionMoved();
        if (this.renderer) {
            const {direction, scale} = this._getRenderedDirectionAndScale();
            // 渲染器当场抄走两个数（Drawable.updatePosition），暂存数组不用再复制一份；每个克隆体建出来都走这里
            this.renderer.updateDrawablePosition(this.drawableID, this._visPosition());
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale);
            this.renderer.updateDrawableVisible(this.drawableID, this.visible && !this._uiCostumeActive && !(this._animVis && this._animVis.hide));
            if (this.renderer.updateDrawableRotationCenterOffset) {
                this.renderer.updateDrawableRotationCenterOffset(this.drawableID, this.rotationCenterOffset);
            }

            // 有地图的角色：本体显示地图的第一层，其余各层的 drawable 在这里建好、跟上
            const mapSkin = this.sprite.tilemap ? this.runtime.tilemaps.bodySkinId(this) : null;
            this.renderer.updateDrawableSkinId(this.drawableID, mapSkin === null ? this._costumeSkinId() : mapSkin);
            if (mapSkin === null) this._prefetchNextCostumes();

            for (const effectName in this.effects) {
                if (!Object.prototype.hasOwnProperty.call(this.effects, effectName)) continue;
                this.renderer.updateDrawableEffect(this.drawableID, effectName, this._visEffect(effectName));
            }

            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Return the human-readable name for this rendered target, e.g., the sprite's name.
     * @override
     * @returns {string} Human-readable name.
     */
    getName () {
        return this.sprite.name;
    }

    /**
     * Return whether this rendered target is a sprite (not a clone, not the stage).
     * @return {boolean} True if not a clone and not the stage.
     */
    isSprite () {
        return !this.isStage && this.isOriginal;
    }

    /**
     * Return the rendered target's tight bounding box.
     * Includes top, left, bottom, right attributes in Scratch coordinates.
     * @return {?object} Tight bounding box, or null.
     */
    getBounds () {
        if (this.renderer) {
            return this.runtime.renderer.getBounds(this.drawableID);
        }
        return null;
    }

    /**
     * Return the bounding box around a slice of the top 8px of the rendered target.
     * Includes top, left, bottom, right attributes in Scratch coordinates.
     * @return {?object} Tight bounding box, or null.
     */
    getBoundsForBubble () {
        if (this.renderer) {
            return this.runtime.renderer.getBoundsForBubble(this.drawableID);
        }
        return null;
    }

    /**
     * Return whether this target is touching the mouse, an edge, or a sprite.
     * @param {string} requestedObject an id for mouse or edge, or a sprite name.
     * @return {boolean} True if the sprite is touching the object.
     */
    isTouchingObject (requestedObject) { // used by compiler
        if (requestedObject === '_mouse_') {
            if (!this.runtime.ioDevices.mouse) return false;
            // getClientX / Y 在被看着的后台场景里给的是换算过的位置（见 io/mouse.js 与 engine/scene-view.js）
            const mouseX = this.runtime.ioDevices.mouse.getClientX();
            const mouseY = this.runtime.ioDevices.mouse.getClientY();
            return this.isTouchingPoint(mouseX, mouseY);
        } else if (requestedObject === '_edge_') {
            return this.isTouchingEdge();
        }
        return this.isTouchingSprite(requestedObject);
    }

    /**
     * 画布上的像素坐标 → 舞台坐标。
     *
     * `isTouchingPoint` 收的是**画布像素**（鼠标设备的 clientX / clientY：左上角是原点、
     * y 向下、跟着画布实际显示的大小走），这是渲染器 `drawableTouching` 的约定，它自己在
     * 里面换算。碰撞索引用的是舞台坐标，交过去之前得先换 —— 不换的话，舞台正中的角色要
     * 鼠标停在画布左上角那一小块才算「碰到鼠标」。
     *
     * 公式和渲染器的 `clientSpaceToScratchBounds` 一样，全屏、画中画、自定义舞台尺寸下
     * 两条路判出来的是同一个点。没有渲染器时按「画布就是舞台那么大」换。
     * @param {number} x 画布像素 x。
     * @param {number} y 画布像素 y。
     * @return {Array<number>} 舞台坐标 [x, y]。
     */
    _clientToStage (x, y) {
        const renderer = this.renderer;
        const canvas = renderer && renderer.canvas;
        if (canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0 && renderer._nativeSize) {
            return [
                renderer._xLeft + (x * renderer._nativeSize[0] / canvas.clientWidth),
                renderer._yTop - (y * renderer._nativeSize[1] / canvas.clientHeight)
            ];
        }
        const width = this.runtime.stageWidth || 480;
        const height = this.runtime.stageHeight || 360;
        return [x - (width / 2), (height / 2) - y];
    }

    /**
     * Return whether touching a point.
     * @param {number} x X coordinate of test point.
     * @param {number} y Y coordinate of test point.
     * @return {boolean} True iff the rendered target is touching the point.
     */
    isTouchingPoint (x, y) {
        // 有形状的角色是一次点在不在形状里，比让渲染器去取一个像素便宜得多
        if (hasStore(this)) {
            let stage = this._clientToStage(x, y);
            const {camera} = this.runtime;
            if (camera && camera.active && !camera.depths.has(this)) {
                const spot = camera.toWorld(stage[0], stage[1]);
                stage = [spot.x, spot.y];
            }
            const answer = this.runtime.getCollisionIndex().touchingPoint(this, stage[0], stage[1]);
            if (answer !== FALLBACK) return answer;
        }
        if (this.renderer) {
            return this.renderer.drawableTouching(this.drawableID, x, y);
        }
        return false;
    }

    /**
     * 位姿变了：给碰撞索引留个记号。
     *
     * 索引是懒建的，纯像素的作品里 `collisionIndex` 一直是 null，这里只有一次属性读取。
     * 建过之后也只是把这一只推进「脏表」，真正重算形状要等到下一次问句 —— 动一万次
     * 只重算一次。
     * @returns {void}
     */
    _collisionMoved () {
        const index = this.runtime.collisionIndex;
        if (index !== null && index !== undefined) index.markMoved(this);
    }

    /**
     * Return whether touching a stage edge.
     * @return {boolean} True iff the rendered target is touching the stage edge.
     */
    isTouchingEdge () {
        if (this.renderer) {
            const stageWidth = this.runtime.stageWidth;
            const stageHeight = this.runtime.stageHeight;
            const bounds = this.getBounds();
            const {camera} = this.runtime;
            if (camera && camera.active && !camera.depths.has(this)) {
                // 镜头会动：跟着世界走的角色按主画面此刻的边缘判断
                const [left, bottom, right, top] = camera.bounds();
                return bounds.left < left || bounds.right > right || bounds.top > top || bounds.bottom < bottom;
            }
            if (bounds.left < -stageWidth / 2 ||
                bounds.right > stageWidth / 2 ||
                bounds.top > stageHeight / 2 ||
                bounds.bottom < -stageHeight / 2) {
                return true;
            }
        }
        return false;
    }

    /**
     * Return whether touching any of a named sprite's clones.
     * @param {string} spriteName Name of the sprite.
     * @return {boolean} True iff touching a clone of the sprite.
     */
    isTouchingSprite (spriteName) {
        spriteName = Cast.toString(spriteName);
        const firstClone = this.runtime.getSpriteTargetByName(spriteName);
        if (!firstClone || !this.renderer) {
            return false;
        }
        // Filter out dragging targets. This means a sprite that is being dragged
        // can detect other sprites using touching <sprite>, but cannot be detected
        // by other sprites while it is being dragged. This matches Scratch 2.0 behavior.
        // 作者画过碰撞体的角色走形状判定：问格子要邻居，**不摊候选表**。
        // 原来这一行 filter().map().filter() 在 800 只克隆体时占整次查询的 15%。
        // 只有一边画了也算：那一边按碰撞体，另一边按造型。
        if (hasStore(this) || hasStore(firstClone)) {
            const answer = this.runtime.getCollisionIndex().touchingSprite(this, firstClone.sprite);
            if (answer !== FALLBACK) return answer;
        }
        // 对方全部克隆体的 drawable id 一趟收齐交给渲染器，「谁在附近」由渲染器的空间网格筛
        // （原来是 filter().map().filter() 三个中间数组）。次序和原来一样，按克隆体表。
        // 休眠场景里的克隆体 drawableID 是 null，渲染器会拿它去查 _allDrawables[null] 然后读 .skin
        const clones = firstClone.sprite.clones;
        if (clones.length >= 96 && !firstClone.sprite.tilemap && this.renderer.nearbyCloneIndices) {
            const sprite = firstClone.sprite;
            let index = sprite._collisionCloneIndex;
            if (!index || index.clones !== clones || index.length !== clones.length) {
                const byId = new Map();
                let unique = true;
                for (let i = 0; i < clones.length; i++) {
                    const id = clones[i].drawableID;
                    if (id === null) continue;
                    if (byId.has(id)) unique = false;
                    byId.set(id, i);
                }
                index = sprite._collisionCloneIndex = {clones, length: clones.length, byId, unique};
            }
            const near = index.unique ? this.renderer.nearbyCloneIndices(this.drawableID, index.byId) : null;
            if (near && sprite._collisionCloneIndex === index) {
                let n = 0;
                for (let i = 0; i < near.length; i++) {
                    const clone = clones[near[i]];
                    if (!clone.dragging && clone.drawableID !== null) near[n++] = clone.drawableID;
                }
                if (!n) return false;
                near.length = n;
                return this.renderer.isTouchingDrawables(this.drawableID, near);
            }
        }
        const drawableCandidates = [];
        if (firstClone.sprite.tilemap) {
            // 对方是地图：它的每个层各有一个 drawable，都要问到
            for (const clone of clones) {
                if (clone.dragging) continue;
                for (const id of this.runtime.tilemaps.drawableIdsOf(clone)) drawableCandidates.push(id);
            }
        } else {
            for (let i = 0; i < clones.length; i++) {
                const clone = clones[i];
                if (clone.dragging || clone.drawableID === null) continue;
                drawableCandidates.push(clone.drawableID);
            }
        }
        if (drawableCandidates.length === 0) return false;
        return this.renderer.isTouchingDrawables(
            this.drawableID, drawableCandidates);
    }

    /**
     * Return whether touching a color.
     * @param {Array.<number>} rgb [r,g,b], values between 0-255.
     * @return {Promise.<boolean>} True iff the rendered target is touching the color.
     */
    isTouchingColor (rgb) { // used by compiler
        if (this.renderer) {
            return this.renderer.isTouchingColor(this.drawableID, rgb);
        }
        return false;
    }

    /**
     * Return whether rendered target's color is touching a color.
     * @param {object} targetRgb {Array.<number>} [r,g,b], values between 0-255.
     * @param {object} maskRgb {Array.<number>} [r,g,b], values between 0-255.
     * @return {Promise.<boolean>} True iff the color is touching the color.
     */
    colorIsTouchingColor (targetRgb, maskRgb) { // used by compiler
        if (this.renderer) {
            return this.renderer.isTouchingColor(
                this.drawableID,
                targetRgb,
                maskRgb
            );
        }
        return false;
    }

    getLayerOrder () {
        if (this.renderer) {
            return this.renderer.getDrawableOrder(this.drawableID);
        }
        return null;
    }

    /**
     * 在角色层里排第几（「图层」积木）：1 是最底下的角色，舞台是 0。
     * 没有渲染器（后台场景）时按执行顺序答，和渲染顺序是同一个次序。
     * @returns {number} 图层号。
     */
    getSpriteLayer () { // used by compiler
        if (this.isStage) return 0;
        if (this.renderer && this.renderer.getDrawableOrderInGroup) {
            const index = this.renderer.getDrawableOrderInGroup(this.drawableID, StageLayering.SPRITE_LAYER);
            if (index >= 0) return index + 1;
        }
        const index = this.runtime.executableTargets.indexOf(this);
        return index < 0 ? 0 : index;
    }

    /**
     * 移到第 n 层（「移到第 () 层」）。超出范围的夹到两端。
     * @param {number} layer 图层号，1 是最底下。
     */
    goToLayer (layer) { // used by compiler
        if (this.isStage) return;
        const n = Math.round(layer);
        if (!isFinite(n)) {
            if (n > 0) this.goToFront();
            else this.goToBack();
            return;
        }
        const current = this.getSpriteLayer();
        const delta = Math.max(1, n) - current;
        if (delta === 0) return;
        // 和「前移 / 后移 n 层」同一条路：渲染器和执行顺序一起挪，超出范围各自夹住
        this.goForwardLayers(delta);
    }

    /**
     * Move to the front layer.
     */
    goToFront () { // This should only ever be used for sprites // used by compiler
        // 地图角色：它的各层一起动，相对顺序不变（下面几个图层方法同理）
        if (this.renderer && !(this.tilemapState !== null && this.runtime.tilemaps.moveGroup(this, 'front'))) {
            // Let the renderer re-order the sprite based on its knowledge
            // of what layers are present
            this.renderer.setDrawableOrder(this.drawableID, Infinity, StageLayering.SPRITE_LAYER);
        }

        this.runtime.setExecutablePosition(this, Infinity);
    }

    /**
     * Move to the back layer.
     */
    goToBack () { // This should only ever be used for sprites // used by compiler
        if (this.renderer && !(this.tilemapState !== null && this.runtime.tilemaps.moveGroup(this, 'back'))) {
            // Let the renderer re-order the sprite based on its knowledge
            // of what layers are present
            this.renderer.setDrawableOrder(this.drawableID, -Infinity, StageLayering.SPRITE_LAYER, false);
        }

        this.runtime.setExecutablePosition(this, -Infinity);
    }

    /**
     * Move forward a number of layers.
     * @param {number} nLayers How many layers to go forward.
     */
    goForwardLayers (nLayers) { // used by compiler
        if (this.renderer && !(this.tilemapState !== null && this.runtime.tilemaps.moveGroup(this, 'forward', nLayers))) {
            this.renderer.setDrawableOrder(this.drawableID, nLayers, StageLayering.SPRITE_LAYER, true);
        }

        this.runtime.moveExecutable(this, nLayers);
    }

    /**
     * Move backward a number of layers.
     * @param {number} nLayers How many layers to go backward.
     */
    goBackwardLayers (nLayers) { // used by compiler
        if (this.renderer && !(this.tilemapState !== null && this.runtime.tilemaps.moveGroup(this, 'backward', nLayers))) {
            this.renderer.setDrawableOrder(this.drawableID, -nLayers, StageLayering.SPRITE_LAYER, true);
        }

        this.runtime.moveExecutable(this, -nLayers);
    }

    /**
     * Move behind some other rendered target.
     * @param {!RenderedTarget} other Other rendered target to move behind.
     */
    goBehindOther (other) {
        if (this.renderer && !(this.tilemapState !== null && this.runtime.tilemaps.moveGroup(this, 'behind', other))) {
            const otherLayer = this.renderer.setDrawableOrder(
                other.drawableID, 0, StageLayering.SPRITE_LAYER, true);
            this.renderer.setDrawableOrder(this.drawableID, otherLayer, StageLayering.SPRITE_LAYER);
        }

        // 新克隆体刚进执行序、在末尾，本体多半也在末尾附近：两头找，不用扫一遍全部克隆体
        const executionPosition = indexOfFromEnds(this.runtime.executableTargets, other);
        this.runtime.setExecutablePosition(this, executionPosition);
    }

    /**
     * Keep a desired position within a fence.
     * @param {number} newX New desired X position.
     * @param {number} newY New desired Y position.
     * @param {object=} optFence Optional fence with left, right, top bottom.
     * @return {Array.<number>} Fenced X and Y coordinates.
     */
    keepInFence (newX, newY, optFence) {
        let fence = optFence;
        if (!fence) {
            fence = {
                left: -this.runtime.stageWidth / 2,
                right: this.runtime.stageWidth / 2,
                top: this.runtime.stageHeight / 2,
                bottom: -this.runtime.stageHeight / 2
            };
        }
        const bounds = this.getBounds();
        if (!bounds) return;
        // Adjust the known bounds to the target position.
        bounds.left += (newX - this.x);
        bounds.right += (newX - this.x);
        bounds.top += (newY - this.y);
        bounds.bottom += (newY - this.y);
        // Find how far we need to move the target position.
        let dx = 0;
        let dy = 0;
        if (bounds.left < fence.left) {
            dx += fence.left - bounds.left;
        }
        if (bounds.right > fence.right) {
            dx += fence.right - bounds.right;
        }
        if (bounds.top > fence.top) {
            dy += fence.top - bounds.top;
        }
        if (bounds.bottom < fence.bottom) {
            dy += fence.bottom - bounds.bottom;
        }
        return [newX + dx, newY + dy];
    }

    /**
     * Make a clone, copying any run-time properties.
     * If we've hit the global clone limit, returns null.
     * @return {RenderedTarget} New clone.
     */
    /**
     * 把帧初快照对齐到此刻的状态 —— 起点等于终点，这一帧这几项就不补了。
     *
     * 「瞬移到 x y」和「我的 [ ] 本帧不插值」都走这里。角色不在补帧里（隐藏、模式为
     * off、总闸关着）时什么都不做。
     * @param {string} [what] 'all' | 'position' | 'direction' | 'size' | 'effects'
     */
    snapInterpolation (what) {
        interpolate.snapToCurrent(this, what);
    }

    makeClone () {
        const sceneId = this.sceneId;
        if (!this.runtime.clonesAvailable(sceneId) || this.isStage) {
            return null; // Hit max clone limit, or this is the stage.
        }
        this.runtime.changeCloneCounter(1, sceneId);
        const newClone = this.sprite.createClone();
        // 克隆体和本体同场景：定域查询、克隆计数、场景暂停都按它走
        newClone.sceneId = sceneId;
        // Copy all properties.
        newClone.x = this.x;
        newClone.y = this.y;
        newClone.direction = this.direction;
        newClone.cloneLayerSide = this.cloneLayerSide;
        newClone.draggable = this.draggable;
        newClone.visible = this.visible;
        newClone._stretch = this._stretch.slice();
        newClone.rotationCenterOffset = this.rotationCenterOffset.slice();
        newClone.bubbleStyle = this.bubbleStyle ? Object.assign({}, this.bubbleStyle) : null;
        // 原来是 `size = this.size` 再 `size2d = this.size2d`：两个设值器各新建一个 _size2d 数组，前一个白建。
        // 值照旧取取值器的结果（模块角色读出来是 0 和 [0, 0]），碰撞索引的记号照旧打一次。
        newClone._size = this.size;
        const size2d = this.size2d;
        newClone._size2d = [size2d[0], size2d[1]];
        newClone._collisionMoved();
        newClone.currentCostume = this.currentCostume;
        newClone.currentTilemap = this.currentTilemap;
        if (this.tilemapBox) newClone.tilemapBox = this.tilemapBox;
        if (this.tilemapUse) newClone.tilemapUse = this.tilemapUse;
        if (this.tilemapDiagonal) newClone.tilemapDiagonal = true;
        if (this.tilemapJump) newClone.tilemapJump = {up: this.tilemapJump.up, across: this.tilemapJump.across};
        newClone.rotationStyle = this.rotationStyle;
        newClone.interpolationMode = this.interpolationMode;
        newClone.interpolationTolerance = this.interpolationTolerance;
        newClone.effects = cloneFlatMap(this.effects);
        newClone.variables = this.duplicateVariables(newClone.id);
        newClone._edgeActivatedHatValues = cloneFlatMap(this._edgeActivatedHatValues);
        // 动画的播放状态：克隆体从本体正在播的那一帧接着播
        if (this._anim) this.runtime.animation.onClone(this, newClone);
        // 场景画面：克隆体接着看同一个场景（要在建 drawable 之前，updateAllDrawableProperties 才穿得上）
        if (this._sceneView !== null) this.runtime.scenes.views.onClone(this, newClone);
        if (this.renderer) {
            // 本体在离屏组里（它的场景正被别的角色当画面看着）：克隆体也建在那里，不能画到前台画面上
            const offstage = typeof this.renderer.offstageKeyOf === 'function' && this.drawableID !== null ?
                this.renderer.offstageKeyOf(this.drawableID) : null;
            if (offstage !== null) this.renderer.setDrawableTargetGroup(offstage);
            try {
                newClone.initDrawable(StageLayering.SPRITE_LAYER);
            } finally {
                if (offstage !== null) this.renderer.setDrawableTargetGroup(null);
            }
            newClone.updateAllDrawableProperties();
            // 本体用积木放着的视频：克隆体照当时的进度各抄一份，之后各放各的
            const looks = this.videoInstances !== null && this.runtime.ext_scratch3_looks;
            if (looks && looks._cloneVideos) looks._cloneVideos(newClone, this);
        } else {
            // 后台场景的本体没有 drawable，它的克隆体也不能有：不然会画到前台场景的画面上，
            // 而且 renderer 非空而 drawableID 为 null 会让 setXY / setSize 直接对渲染器抛错。
            // 「当作为克隆体启动」照发（initDrawable 顺手做的就是这件事）。
            newClone.renderer = null;
            newClone.drawableID = null;
            this.runtime.startHats('control_start_as_clone', null, newClone);
        }
        return newClone;
    }

    /**
     * Make a duplicate using a duplicate sprite.
     * @return {RenderedTarget} New clone.
     */
    duplicate () {
        return this.sprite.duplicate().then(newSprite => {
            const newTarget = newSprite.createClone();
            // Copy all properties.
            // @todo refactor with clone methods
            newTarget.x = (Math.random() - 0.5) * 400 / 2;
            newTarget.y = (Math.random() - 0.5) * 300 / 2;
            newTarget.direction = this.direction;
            newTarget.draggable = this.draggable;
            newTarget.visible = this.visible;
            newTarget._stretch = this._stretch.slice();
            newTarget.rotationCenterOffset = this.rotationCenterOffset.slice();
            newTarget.bubbleStyle = this.bubbleStyle ? Object.assign({}, this.bubbleStyle) : null;
            newTarget.size = this.size;
            newTarget.size2d = this.size2d;
            newTarget.currentCostume = this.currentCostume;
            newTarget.rotationStyle = this.rotationStyle;
            newTarget.effects = JSON.parse(JSON.stringify(this.effects));
            newTarget.variables = this.duplicateVariables(newTarget.id, newTarget.blocks);
            newTarget.updateAllDrawableProperties();
            return newTarget;
        });
    }

    /**
     * Called when the project receives a "green flag."
     * For a rendered target, this clears graphic effects.
     */
    onGreenFlag () {
        this.clearEffects();
        // 「设置接下来克隆体克隆在我 [前面/后面]」点绿旗回到默认的后面
        this.cloneLayerSide = 'behind';
    }

    /**
     * Called when the project receives a "stop all"
     * Stop all sounds and clear graphic effects.
     */
    onStopAll () {
        this.clearEffects();
    }

    /**
     * Post/edit sprite info.
     * @param {object} data An object with sprite info data to set.
     */
    postSpriteInfo (data) {
        const force = Object.prototype.hasOwnProperty.call(data, 'force') ? data.force : null;
        const isXChanged = Object.prototype.hasOwnProperty.call(data, 'x');
        const isYChanged = Object.prototype.hasOwnProperty.call(data, 'y');
        if (isXChanged || isYChanged) {
            this.setXY(isXChanged ? data.x : this.x, isYChanged ? data.y : this.y, force);
        }
        if (Object.prototype.hasOwnProperty.call(data, 'direction')) {
            this.setDirection(data.direction);
        }
        if (Object.prototype.hasOwnProperty.call(data, 'draggable')) {
            this.setDraggable(data.draggable);
        }
        if (Object.prototype.hasOwnProperty.call(data, 'rotationStyle')) {
            this.setRotationStyle(data.rotationStyle);
        }
        if (Object.prototype.hasOwnProperty.call(data, 'visible')) {
            this.setVisible(data.visible);
        }
        if (Object.prototype.hasOwnProperty.call(data, 'size')) {
            this.setSize(data.size);
        }
    }

    /**
     * Put the sprite into the drag state. While in effect, setXY must be forced
     */
    startDrag () {
        this.dragging = true;
    }

    /**
     * Remove the sprite from the drag state.
     */
    stopDrag () {
        this.dragging = false;
    }

    /**
     * 休眠：离开舞台，但位置、造型、变量、特效、积木缓存全部保留。
     * 只解除和渲染器 / 音频的实时联系。不 removeClone、不发 targetWasRemoved（社区扩展会据此永久丢状态）、不清特效。
     * 不变量：renderer 与 drawableID 要么同时为 null，要么同时有效——renderer 非空而 drawableID 无效时
     * setXY / setSize 会直接对渲染器抛错。
     *
     * 气泡任何时候都要收：它是独立的 drawable，留着就会飘在前台场景的画面上。
     * @param {boolean} [optSilence] 是否顺手停掉这个 target 正在响的声音。默认 true（休眠场景的
     *     行为）；转到后台但仍在跑的场景传 false——它的声音要继续响。
     */
    detachFromStage (optSilence) {
        const runtime = this.runtime;
        // 气泡是独立的 drawable，不随本 target 的 drawable 销毁
        const looks = runtime && runtime.ext_scratch3_looks;
        if (looks && looks._onTargetWillExit) looks._onTargetWillExit(this);
        // 自己那几份视频播放器是渲染器里的皮肤，离开舞台就收掉（回来时穿回共用的那张）
        if (looks && looks._releaseVideos) looks._releaseVideos(this, false);
        // stopForTarget 只停「播放直到结束」的等待，正在响的声音要单独停
        const sound = runtime && runtime.ext_scratch3_sound;
        if (optSilence === false) {
            // 后台场景不静音：什么都不做
        } else if (sound && sound._stopAllSoundsForTarget) {
            sound._stopAllSoundsForTarget(this);
        } else if (this.sprite && this.sprite.soundBank) {
            this.sprite.soundBank.stopAllSounds(this);
        }
        // 拖到一半被切走的角色回来后不能永远拒绝移动积木
        this.dragging = false;
        // 地图的各层是另外的 drawable，留着就会画在前台场景上
        if (this.tilemapState !== null && runtime) runtime.tilemaps.release(this);
        if (this.renderer && this.drawableID !== null) {
            this.renderer.destroyDrawable(this.drawableID, this.isStage ?
                StageLayering.BACKGROUND_LAYER :
                StageLayering.SPRITE_LAYER);
            if (runtime) runtime.requestRedraw();
        }
        this.drawableID = null;
        this.renderer = null;
        if (runtime) runtime._targetDrawableChanged(this);
        // 插值会按它反写 drawable，留着会让回来的第一帧用离开时的起点
        this.interpolationData = null;
    }

    /**
     * 唤醒：重新拿到渲染器、建 drawable、把全部属性推给渲染器。
     * 没有渲染器（无头运行、舞台面板没挂）时保持 renderer / drawableID 都为 null。
     * 积木缓存与边沿 hat 的旧值一并重置：休眠期间全局积木 / 变量可能变了，全局重置不会照顾到休眠 target。
     * @param {boolean} [optResetState] 是否做那次重置。默认 true（从休眠回来）；
     *     后台场景转到前台时传 false——它一直在跑，全局重置一次都没落下，
     *     重置边沿 hat 的旧值反而会让「当计时器 > x」凭空再响一次。
     */
    attachToStage (optResetState) {
        if (!(this.renderer && this.drawableID !== null)) {
            this.renderer = (this.runtime && this.runtime.renderer) || null;
            if (this.renderer) {
                const id = this.renderer.createDrawable(this.isStage ?
                    StageLayering.BACKGROUND_LAYER :
                    StageLayering.SPRITE_LAYER);
                if (typeof id === 'number') {
                    this.drawableID = id;
                } else {
                    this.drawableID = null;
                    this.renderer = null;
                }
                if (this.runtime) this.runtime._targetDrawableChanged(this);
            }
        }
        if (this.renderer) this.updateAllDrawableProperties();
        if (optResetState !== false) this.refreshAfterDormancy();
    }

    /**
     * 休眠期间落下的那些：积木缓存、边沿 hat 的旧值。全局重置照顾不到不在场上的 target，
     * 所以回到场上时要自己补一次。与 drawable 无关，休眠场景进场（哪怕进的是后台）就要做。
     */
    refreshAfterDormancy () {
        this.blocks.resetCache();
        this.clearEdgeActivatedValues();
    }

    /**
     * Serialize sprite info, used when emitting events about the sprite
     * @returns {object} Sprite data as a simple object
     */
    toJSON () {
        const costumes = this.getCostumes();
        const json = {
            id: this.id,
            name: this.getName(),
            isStage: this.isStage,
            x: this.x,
            y: this.y,
            size: this.size,
            direction: this.direction,
            draggable: this.draggable,
            frames: this.frames._frames,
            currentCostume: this.currentCostume,
            costume: costumes[this.currentCostume],
            costumeCount: costumes.length,
            visible: this.visible,
            rotationStyle: this.rotationStyle,
            comments: this.comments,
            blocks: this.blocks._blocks,
            // How the scripts are divided into files; see util/code-files.
            codeFiles: this.codeFiles,
            folder: this.folder,
            folders: this.folders,
            autoFolders: this.autoFolders,
            order: this.order,
            folderStyles: this.folderStyles,
            variables: this.variables,
            costumes: costumes,
            sounds: this.getSounds(),
            textToSpeechLanguage: this.textToSpeechLanguage,
            extractProperties: this.extractProperties,
            tempo: this.tempo,
            volume: this.volume,
            videoTransparency: this.videoTransparency,
            videoState: this.videoState

        };
        /*
         * 地图不在这里编码：这个方法每次刷新角色列表都会被调，而一张地图编码一次是毫秒级的。
         * 只留一个不可枚举的引用（JSON.stringify 和展开都看不见它），真正存档时
         * sb3.serializeTarget 顺着它来取。
         */
        if (this.sprite.tilemap) {
            Object.defineProperty(json, 'tilemapOwner', {value: this, enumerable: false});
        }
        return json;
    }

    /**
     * Dispose, destroying any run-time properties.
     */
    dispose () {
        if (!this.isOriginal) {
            this.runtime.changeCloneCounter(-1, this.sceneId);
        }
        this.runtime.stopForTarget(this);
        this.runtime.removeExecutable(this);
        // 先从碰撞索引里摘掉：留在格子里的死角色会继续参与判定
        if (this.runtime.collisionIndex) this.runtime.collisionIndex.onTargetRemoved(this);
        if (this.tilemapState !== null) this.runtime.tilemaps.release(this);
        if (this._anim) this.runtime.animation.onDispose(this);
        this.sprite.removeClone(this);
        if (this.sprite.cloneCount() === 0) {
            // last target who own sprite should release sprite;
            this.sprite.dispose();
        }

        if (this.renderer && this.drawableID !== null) {
            this.renderer.destroyDrawable(this.drawableID, this.isStage ?
                StageLayering.BACKGROUND_LAYER :
                StageLayering.SPRITE_LAYER);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
    }
}

/*
 * 没被扩展改过的 onStopAll。社区扩展（裁剪与混合）会改写原型上的这个方法、里面直接摸 this.renderer；
 * 后台场景、休眠场景的角色 renderer 是 null，改写版一抛，原来的清理就整个没做。runtime.stopAll 抛了就退回这一份。
 */
RenderedTarget.baseOnStopAll = RenderedTarget.prototype.onStopAll;

module.exports = RenderedTarget;
