const RenderedTarget = require('./rendered-target');
const Blocks = require('../engine/blocks');
const {loadSoundFromAsset} = require('../import/load-sound');
const {loadCostumeFromAsset} = require('../import/load-costume');
const newBlockIds = require('../util/new-block-ids');
const {uniqueNameFor} = require('../util/folder-tree');
const StageLayering = require('../engine/stage-layering');
const Frames = require('../engine/frame');
const {indexOfFromEnds, removeAt} = require('../util/ordered-array');
const {bumpNameEpoch} = require('../engine/target-lookup');

/** Sprite#name 的取值器（各实例共用这一份描述）。 */
const NAME_DESCRIPTOR = {
    get () {
        return this._name;
    },
    set (name) {
        if (name === this._name) return;
        this._name = name;
        bumpNameEpoch();
    },
    enumerable: true,
    configurable: true
};

class Sprite {
    /**
     * Sprite to be used on the Scratch stage.
     * All clones of a sprite have shared blocks, shared costumes, shared variables,
     * shared sounds, etc.
     * @param {?Blocks} blocks Shared blocks object for all clones of sprite.
     * @param {Runtime} runtime Reference to the runtime.
     * @param {?Frames} frames Shared frames object for all clones of sprite.
     * @constructor
     */
    constructor (blocks, runtime, frames) {
        this.runtime = runtime;
        if (!blocks) {
            // Shared set of blocks for all clones.
            blocks = new Blocks(runtime);
        }
        this.blocks = blocks;

        /**
         * How this sprite's scripts are divided into files, or null for a
         * sprite that has never been filed; see util/code-files.  It belongs
         * to the sprite rather than to a target because the scripts do: every
         * clone is looking at the same code.
         * @type {?object}
         */
        this.codeFiles = null;
        /**
         * 这个角色放在舞台级命名空间的哪个文件夹里（路径用 / 分隔，空串是根）。名字是纯名字，
         * 文件夹是单独的字段；见 util/folder-tree。属于角色而不是 target：克隆体跟本体同一个位置。
         * @type {string}
         */
        this.folder = '';
        /**
         * 这个角色自己的文件夹清单（它的造型 / 声音 / 积木页放的那些），含空的；舞台的这份同时是舞台级
         * 命名空间的清单（含放角色的文件夹）。
         * @type {Array.<string>}
         */
        this.folders = [];
        /**
         * 还没建出来、等第一次用到再建的默认文件夹：'costume'（角色「造型」/ 舞台「背景」）、'sound'（「声音」）。
         * 只有新建路径会写它；建出来之后、或者用户删掉 / 改名 / 挪走之后就从这里拿掉，不再自动建。
         * 旧作品和导入的文件没有它，等于什么都不自动建。见 util/folder-tree 的 AUTO_FOLDER_KINDS。
         * @type {Array.<string>}
         */
        this.autoFolders = [];
        /**
         * 每一层的手动顺序：`{文件夹路径: [子项 key, …]}`，没有记录的层按默认规则排。
         * 舞台的这份同时管舞台级（角色、根目录的代码文件）。见 util/folder-tree 的 normalizeOrder。
         * @type {object}
         */
        this.order = {};
        /**
         * 文件夹的图标和颜色：`{文件夹路径: {icon?, colour?}}`。见 util/folder-tree 的 normalizeFolderStyles。
         * @type {object}
         */
        this.folderStyles = {};
        if (!frames) {
            // Shared set of frames for all clones.
            frames = new Frames(runtime);
        }
        this.frames = frames;
        /**
         * Human-readable name for this sprite (and all clones).
         *
         * 做成取值器是为了按名字找角色的缓存（engine/target-lookup.js）：改名的地方很多（场景复制 / 移动、
         * 改名、编辑器的智能体直接写），有的还在 VM 外面，只有在这里拦一下才不会漏。做成实例上可枚举的
         * （和 runtime.targets 一样），`Object.keys`、`JSON.stringify`、`hasOwnProperty('name')` 看到的和原来一样；
         * 背后的字段不可枚举。Sprite 只在加角色时建，每个实例一次 defineProperty 不要紧。
         * @type {string}
         */
        Object.defineProperty(this, '_name', {value: '', writable: true, enumerable: false, configurable: true});
        Object.defineProperty(this, 'name', NAME_DESCRIPTOR);
        /**
         * 这个角色出现在哪些场景里：'*' = 全部场景，Set.<sceneId> = 只在这些场景，
         * null = 没有名单，只在它所属的那个场景里（默认，今天的行为）。
         * 挂在 sprite 上而不是 target 上：克隆体要跟原始角色走，而复制出来的新 Sprite 不该继承名单。
         * @type {?(string|Set.<string>)}
         */
        this.sceneSet = null;
        /**
         * 这个角色名下的瓦片地图（图块集、地图、标志名），没有就是 null。克隆体共用。
         * 见 engine/tilemap/tilemap.js。
         * @type {?TilemapStore}
         */
        this.tilemap = null;
        /**
         * List of costumes for this sprite.
         * Each entry is an object, e.g.,
         * {
         *      skinId: 1,
         *      name: "Costume Name",
         *      bitmapResolution: 2,
         *      rotationCenterX: 0,
         *      rotationCenterY: 0
         * }
         * @type {Array.<!Object>}
         */
        this.costumes_ = [];
        /**
         * List of sounds for this sprite.
        */
        this.sounds = [];
        /**
         * List of clones for this sprite, including the original.
         * @type {Array.<!RenderedTarget>}
         */
        this.clones = [];
        this._collisionCloneIndex = null;

        this.soundBank = null;
        if (this.runtime && this.runtime.audioEngine) {
            this.soundBank = this.runtime.audioEngine.createBank();
        }
    }

    /**
     * Add an array of costumes, taking care to avoid duplicate names.
     * @param {!Array<object>} costumes Array of objects representing costumes.
     */
    set costumes (costumes) {
        this.costumes_ = [];
        for (const costume of costumes) {
            this.addCostumeAt(costume, this.costumes_.length);
        }
    }

    /**
     * Get full costume list
     * @return {object[]} list of costumes. Note that mutating the returned list will not
     *     mutate the list on the sprite. The sprite list should be mutated by calling
     *     addCostumeAt, deleteCostumeAt, or setting costumes.
     */
    get costumes () {
        return this.costumes_;
    }

    /**
     * Add a costume at the given index, taking care to avoid duplicate names.
     * @param {!object} costumeObject Object representing the costume.
     * @param {!int} index Index at which to add costume
     * @param {string} [folderHint] 造型自己还没写 folder、但马上要放进的文件夹（默认文件夹）：撞名时按它判「同文件夹加序号、
     *     不同文件夹用 `文件夹//短名`」
     */
    addCostumeAt (costumeObject, index, folderHint) {
        if (!costumeObject.name) {
            costumeObject.name = '';
        }
        const usedNames = this.costumes_.map(costume => costume.name);
        costumeObject.name = uniqueNameFor(costumeObject.name, usedNames, false, false, {
            folder: typeof costumeObject.folder === 'string' ? costumeObject.folder : (folderHint || ''),
            folders: this.costumes_.map(costume => costume.folder)
        });
        this.costumes_.splice(index, 0, costumeObject);
        // 造型进出 sprite 的唯一入口：资源库的引用数从活对象重建，这里只标脏
        if (this.runtime && this.runtime.library) this.runtime.library.invalidate();
    }

    /**
     * Delete a costume by index.
     * @param {number} index Costume index to be deleted
     * @return {?object} The deleted costume
     */
    deleteCostumeAt (index) {
        const deleted = this.costumes.splice(index, 1)[0];
        if (this.runtime && this.runtime.library) this.runtime.library.invalidate();
        return deleted;
    }

    /**
     * Create a clone of this sprite.
     * @param {string=} optLayerGroup Optional layer group the clone's drawable should be added to
     * Defaults to the sprite layer group
     * @returns {!RenderedTarget} Newly created clone.
     */
    createClone (optLayerGroup, options = {}) {
        const newClone = new RenderedTarget(this, this.runtime);
        newClone.isOriginal = this.clones.length === 0;
        this.clones.push(newClone);
        if (options.detached) {
            newClone._agentDetachedLayer = typeof optLayerGroup === 'string' ? optLayerGroup : StageLayering.SPRITE_LAYER;
            return newClone;
        }
        // 碰撞索引按角色分格，克隆体表变了要重新登记
        if (this.runtime.collisionIndex) this.runtime.collisionIndex.onCloneAdded(this);
        newClone.initAudio();
        if (newClone.isOriginal) {
            // Default to the sprite layer group if optLayerGroup is not provided
            const layerGroup = typeof optLayerGroup === 'string' ? optLayerGroup : StageLayering.SPRITE_LAYER;
            newClone.initDrawable(layerGroup);
            this.runtime.fireTargetWasCreated(newClone);
        } else {
            this.runtime.fireTargetWasCreated(newClone, this.clones[0]);
        }
        return newClone;
    }

    /**
     * Disconnect a clone from this sprite. The clone is unmodified.
     * In particular, the clone's dispose() method is not called.
     * @param {!RenderedTarget} clone - the clone to be removed.
     */
    removeClone (clone) {
        this.runtime.fireTargetWasRemoved(clone);
        const cloneIndex = indexOfFromEnds(this.clones, clone);
        if (cloneIndex >= 0) {
            removeAt(this.clones, cloneIndex);
            this._collisionCloneIndex = null;
        }
    }

    cloneCount () {
        return this.clones.length;
    }

    duplicate () {
        const newSprite = new Sprite(null, this.runtime);

        const blocksContainer = this.blocks._blocks;
        const originalBlocks = Object.keys(blocksContainer).map(key => blocksContainer[key]);
        const copiedBlocks = JSON.parse(JSON.stringify(originalBlocks));
        const blockIdOldToNewMap = newBlockIds(copiedBlocks);
        copiedBlocks.forEach(block => {
            newSprite.blocks.createBlock(block);
        });

        /*
         * The copy is filed the way the original was.
         *
         * Its pages, its folders and which script is on which page are as much
         * a part of the sprite as the scripts themselves; a copy that lost them
         * would arrive as one heap.  The scripts have new ids, so what is
         * filed under them has to be looked up through the same map.
         */
        if (this.codeFiles && this.codeFiles.files) {
            const copied = JSON.parse(JSON.stringify(this.codeFiles));
            const assign = {};
            for (const oldId in (copied.assign || {})) {
                if (!Object.prototype.hasOwnProperty.call(copied.assign, oldId)) continue;
                // A comment id is not in the map and keeps its own id, since
                // comments are copied elsewhere and not renumbered here.
                const id = blockIdOldToNewMap[oldId] || oldId;
                assign[id] = copied.assign[oldId];
            }
            copied.assign = assign;
            newSprite.codeFiles = copied;
        }

        // 角色放在哪个文件夹、自己有哪些文件夹，副本跟原件一样（造型和声音的 folder 字段随对象复制）
        newSprite.folder = this.folder;
        newSprite.folders = this.folders.slice();
        newSprite.autoFolders = this.autoFolders.slice();
        // 手动顺序也是：造型、声音、积木页在副本里的 id 和原件一样，所以原样带过去就对得上
        newSprite.order = JSON.parse(JSON.stringify(this.order || {}));
        newSprite.folderStyles = JSON.parse(JSON.stringify(this.folderStyles || {}));

        const framesContainer = this.frames._frames;
        const originalFrames = Object.keys(framesContainer).map(key => framesContainer[key]);
        const copiedFrames = JSON.parse(JSON.stringify(originalFrames));
        copiedFrames.forEach(frame => {
            frame.blocks = frame.blocks.map(blockId => blockIdOldToNewMap[blockId]);
            newSprite.frames.createFrame(frame);
        });


        // 不在场上的跨场景角色随时会回到当前场景，名字也不能撞上
        const shared = (this.runtime.scenes && this.runtime.scenes.sharedTargets()) || [];
        const allNames = this.runtime.targets.concat(shared).map(t => t.sprite.name);
        newSprite.name = uniqueNameFor(this.name, allNames, true, true, {
            folder: this.folder,
            folders: this.runtime.targets.concat(shared).map(t => t.sprite.folder)
        });

        const assetPromises = [];

        newSprite.costumes = this.costumes_.map(costume => {
            const newCostume = Object.assign({}, costume);
            assetPromises.push(loadCostumeFromAsset(newCostume, this.runtime));
            return newCostume;
        });

        newSprite.sounds = this.sounds.map(sound => {
            const newSound = Object.assign({}, sound);
            const soundAsset = sound.asset;
            assetPromises.push(loadSoundFromAsset(newSound, soundAsset, this.runtime, newSprite.soundBank));
            return newSound;
        });

        // 地图一起复制：先按原来的规则找到瓦片集实际用的造型，再接到副本自己的那张造型上。
        // 造型改过名时，瓦片集里记的名字可能是旧的，不能只按名字找。
        const bindTilesets = [];
        if (this.tilemap) {
            newSprite.tilemap = this.tilemap.clone();
            newSprite.tilemap.tilesets.forEach((tileset, i) => {
                const original = this.tilemap.tilesets[i];
                let index = this.costumes_.findIndex(costume => costume.id && costume.id === original.costumeId);
                if (index < 0) index = this.costumes_.findIndex(costume => costume.name === original.costumeName);
                const copied = index >= 0 ? newSprite.costumes_[index] : null;
                tileset.costumeId = null;
                if (copied) {
                    const bind = () => {
                        tileset.costumeId = copied.id || null;
                        tileset.costumeName = copied.name;
                    };
                    bind();
                    bindTilesets.push(bind);
                }
            });
        }

        return Promise.all(assetPromises).then(() => {
            for (const bind of bindTilesets) bind();
            return newSprite;
        });
    }

    dispose () {
        if (this.soundBank) {
            this.soundBank.dispose();
        }

        this.costumes_.forEach(costume => {
            /*
             * 还没装载完的造型 skinId 是 null（非阻塞装载的占位造型就是这样），
             * destroySkin(null) 在渲染器里直接 this._allSkins[null].dispose() 抛 TypeError。
             * 抛在 forEach 里会**中断整个循环**，这个角色后面所有造型的纹理就都留在显存里了。
             */
            if (typeof costume.skinId !== 'number') return;
            if (this.runtime.renderer) this.runtime.renderer.destroySkin(costume.skinId);
        });
        if (this.tilemap && this.runtime.tilemaps) this.runtime.tilemaps.disposeStore(this.tilemap);
    }
}

module.exports = Sprite;
