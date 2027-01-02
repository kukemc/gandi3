let _TextEncoder;
if (typeof TextEncoder === 'undefined') {
    _TextEncoder = require('text-encoding').TextEncoder;
} else {
    _TextEncoder = TextEncoder;
}
const EventEmitter = require('events');
const JSZip = require('@turbowarp/jszip');

const Buffer = require('buffer').Buffer;
const centralDispatch = require('./dispatch/central-dispatch');
const ExtensionManager = require('./extension-support/extension-manager');
const log = require('./util/log');
const MathUtil = require('./util/math-util');
const monitoredKeys = require('./util/monitored-keys');
const Runtime = require('./engine/runtime');
const RenderedTarget = require('./sprites/rendered-target');
const Sprite = require('./sprites/sprite');
const StringUtil = require('./util/string-util');
const formatMessage = require('format-message');

const Variable = require('./engine/variable');
const newBlockIds = require('./util/new-block-ids');

const {loadCostume, reloadCostumeSkin} = require('./import/load-costume.js');
const {loadSound} = require('./import/load-sound.js');
const {
    serializeSounds,
    serializeCostumes
} = require('./serialization/serialize-assets');
const {loadGandiAsset} = require('./import/gandi-load-asset');
const generateUid = require('./util/uid');
const {
    normalizePath, normalizeFolders, normalizeAutoFolders, normalizeOrder, normalizeFolderStyles, emptyAliases, DEFAULT_FOLDERS, AUTO_FOLDER_KINDS,
    ENGINE_STORE_KEY, defaultFoldersOf, pathNameOf, rekeyEngineCostumes, uniqueNameFor, displayNameOf, menuLabelsOf
} = require('./util/folder-tree');
const mutationAdapter = require('./engine/mutation-adapter.js');
const adapter = require('./engine/adapter.js');

require('canvas-toBlob');
const {exportCostume} = require('./serialization/tw-costume-import-export');
const Base64Util = require('./util/base64-util');
const sb3Serializer = require('./serialization/sb3');
const AssetLibrary = require('./engine/asset-library');
const {validateProjectInput} = require('./serialization/validate-project');
const {isPlaceholderCostume, padEmptyCostumes, padEmptyCostumesInText} = require('./serialization/empty-costume');
const {mediaKindOf, gifSize} = require('./util/media-costume');

const RESERVED_NAMES = ['_mouse_', '_stage_', '_edge_', '_myself_', '_random_'];

/**
 * 一个 target JSON 里要加载的资源数（造型 + 声音），用来预先算进度总数。
 * @param {object} target target JSON
 * @returns {number} 资源数
 */
const countTargetAssets = target => {
    if (!target || typeof target !== 'object') return 0;
    // 零造型角色的占位造型读档时会丢掉，不发加载请求，不能算进总数
    const costumes = Array.isArray(target.costumes) ?
        target.costumes.filter(costume => !isPlaceholderCostume(costume)).length : 0;
    const sounds = Array.isArray(target.sounds) ? target.sounds.length : 0;
    return costumes + sounds;
};

/**
 * 资源库里没被任何造型 / 声音引用的条目数：它们的字节要另外从 zip 读，loadOrphanAssets 每条发一次
 * LOAD_ASSETS_PROGRESS，总数得先把它们算进去，进度条才不会回跳。
 * 只数 loadTable 收得下的条目（同 id 只算一次），禁用模式下库什么都不读，算 0。
 * @param {object} projectJSON 作品 JSON
 * @param {Runtime} runtime 运行时
 * @returns {number} 未引用条目数
 */
const countOrphanLibraryEntries = (projectJSON, runtime) => {
    const library = projectJSON && projectJSON.gandi && projectJSON.gandi.library;
    if (!library || !Array.isArray(library.entries)) return 0;
    if (!runtime.library || runtime.library.disabled) return 0;
    const referenced = new Set();
    const collect = target => {
        if (!target || typeof target !== 'object') return;
        [].concat(target.costumes || [], target.sounds || []).forEach(item => {
            if (item && typeof item.assetId === 'string') referenced.add(item.assetId.toLowerCase());
        });
    };
    (Array.isArray(projectJSON.targets) ? projectJSON.targets : []).forEach(collect);
    (Array.isArray(projectJSON.scenes) ? projectJSON.scenes : []).forEach(scene => {
        if (scene && Array.isArray(scene.targets)) scene.targets.forEach(collect);
    });
    const seen = new Set();
    let count = 0;
    for (const entry of library.entries) {
        if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id) continue;
        if (entry.type !== 'image' && entry.type !== 'sound') continue;
        const assetId = typeof entry.assetId === 'string' ? entry.assetId.toLowerCase() : '';
        const dataFormat = typeof entry.dataFormat === 'string' ? entry.dataFormat.toLowerCase() : '';
        const formats = entry.type === 'sound' ? AssetLibrary.SOUND_FORMATS : AssetLibrary.IMAGE_FORMATS;
        if (!/^[0-9a-f]{32}$/.test(assetId) || !formats.has(dataFormat)) continue;
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        if (!referenced.has(assetId)) count++;
    }
    return count;
};

/**
 * 用 scratch-parser 校验一个场景的 targets。顶层校验只看顶层 targets，scenes 里的内容得单独过一遍，
 * 否则手改坏的场景 JSON 会在 parseScratchObject 里炸掉整个作品。
 * @param {Array.<object>} targets 场景的 target JSON
 * @returns {Promise} 通过 resolve，否则 reject 校验错误
 */
const validateSceneTargets = targets => {
    // 造型数组是空的 target 先补上占位造型，否则校验在 minItems 上整份拒收（见 empty-costume.js）
    padEmptyCostumes({targets});
    // 校验的是这份文本解析出来的副本，视频造型在副本上遮盖，targets 本身不动
    return validateProjectInput(JSON.stringify({targets, meta: {semver: '3.0.0'}}), false);
};

const CORE_EXTENSIONS = [
    // 'motion',
    // 'looks',
    // 'sound',
    // 'events',
    // 'control',
    // 'sensing',
    // 'operators',
    // 'variables',
    // 'myBlocks'
];

// Disable missing translation warnings in console
formatMessage.setup({
    missingTranslation: 'ignore'
});

const createRuntimeService = runtime => {
    const service = {};
    service._refreshExtensionPrimitives =
        runtime._refreshExtensionPrimitives.bind(runtime);
    service._registerExtensionPrimitives =
        runtime._registerExtensionPrimitives.bind(runtime);
    return service;
};

/**
 * @typedef {object} Progress - Information about the loading progress
 * @property {number} total - The total number of loaded things
 * @property {number} loaded - The number of loads completed
 */

/**
 * Handles connections between blocks, stage, and extensions.
 * @constructor
 */
class VirtualMachine extends EventEmitter {
    static get FIND_PYTHON_CODE () {
        return 'FIND_PYTHON_CODE';
    }

    constructor () {
        super();

        /**
         * VM runtime, to store blocks, I/O devices, sprites/targets, etc.
         * @type {!Runtime}
         */
        this.runtime = new Runtime();
        centralDispatch
            .setService('runtime', createRuntimeService(this.runtime))
            .catch(e => {
                log.error(
                    `Failed to register runtime service: ${JSON.stringify(e)}`
                );
            });

        /**
         * The "currently editing"/selected target ID for the VM.
         * Block events from any Blockly workspace are routed to this target.
         * @type {Target}
         */
        this.editingTarget = null;
        // 工程 id 可以跨重开复用，积木栏排队事件必须认本次对象与生命周期，而不是只认 id。
        this._flyoutEventGeneration = 0;

        /**
         * This variable indicates whether asynchronous loading of project resource files is supported
         */
        this.asyncLoadingProjectAssetsSupported = false;

        /**
         * The currently dragging target, for redirecting IO data.
         * @type {Target}
         */
        this._dragTarget = null;

        /**
         * The current project resource loading progress.
         * @type {Progress}
         */
        this._assetsLoadProgress = null;

        // Runtime emits are passed along as VM emits.
        this.runtime.on(Runtime.SCRIPT_GLOW_ON, glowData => {
            this.emit(Runtime.SCRIPT_GLOW_ON, glowData);
        });
        this.runtime.on(Runtime.SCRIPT_GLOW_OFF, glowData => {
            this.emit(Runtime.SCRIPT_GLOW_OFF, glowData);
        });
        this.runtime.on(Runtime.PROJECT_ASSETS_ASYNC_LOAD_DONE, () => {
            this.emit(Runtime.PROJECT_ASSETS_ASYNC_LOAD_DONE);
        });
        this.runtime.on(Runtime.BLOCK_GLOW_ON, glowData => {
            this.emit(Runtime.BLOCK_GLOW_ON, glowData);
        });
        this.runtime.on(Runtime.BLOCK_GLOW_OFF, glowData => {
            this.emit(Runtime.BLOCK_GLOW_OFF, glowData);
        });
        this.runtime.on(Runtime.PROJECT_START, () => {
            this.emit(Runtime.PROJECT_START);
        });
        this.runtime.on(Runtime.PROJECT_LOADED, () => {
            this.emit(Runtime.PROJECT_LOADED);
        });
        this.runtime.on(Runtime.PROJECT_RUN_START, () => {
            this.emit(Runtime.PROJECT_RUN_START);
        });
        this.runtime.on(Runtime.PROJECT_RUN_STOP, () => {
            this.emit(Runtime.PROJECT_RUN_STOP);
        });
        this.runtime.on(Runtime.PROJECT_RUN_PAUSE, status => {
            this.emit(Runtime.PROJECT_RUN_PAUSE, status);
        });
        this.runtime.on(Runtime.PROJECT_RUN_RESUME, () => {
            this.emit(Runtime.PROJECT_RUN_RESUME);
        });
        this.runtime.on(Runtime.PROJECT_CHANGED, () => {
            this.emit(Runtime.PROJECT_CHANGED);
        });
        this.runtime.on(Runtime.MOBILE_BUTTONS_VISIBLE_CHANGED, value => {
            this.emit(Runtime.MOBILE_BUTTONS_VISIBLE_CHANGED, value);
        });
        this.runtime.on(Runtime.TARGET_BLOCKS_CHANGED, (targetId, blocks, ext) => {
            this.emit(Runtime.TARGET_BLOCKS_CHANGED, targetId, blocks, ext);
        });
        this.runtime.on(Runtime.TARGET_COMMENTS_CHANGED, (targetId, data) => {
            this.emit(Runtime.TARGET_COMMENTS_CHANGED, targetId, data);
        });
        this.runtime.on(Runtime.TARGET_FRAMES_CHANGED, (targetId, data) => {
            this.emit(Runtime.TARGET_FRAMES_CHANGED, targetId, data);
        });
        this.runtime.on(Runtime.TARGET_COSTUME_CHANGED, (id, data) => {
            this.emit(Runtime.TARGET_COSTUME_CHANGED, id, data);
        });
        this.runtime.on(Runtime.TARGET_CURRENT_COSTUME_CHANGED, index => {
            this.emit(Runtime.TARGET_CURRENT_COSTUME_CHANGED, index);
        });
        this.runtime.on(Runtime.TARGET_VARIABLES_CHANGED, (id, data) => {
            this.emit(Runtime.TARGET_VARIABLES_CHANGED, id, data);
        });
        this.runtime.on(Runtime.MONITORS_CHANGED, data => {
            this.emit(Runtime.MONITORS_CHANGED, data);
        });
        this.runtime.on(Runtime.TARGETS_INDEX_CHANGED, data => {
            this.emit(Runtime.TARGETS_INDEX_CHANGED, data);
        });
        this.runtime.on(Runtime.TARGET_SIMPLE_PROPERTY_CHANGED, data => {
            this.emit(Runtime.TARGET_SIMPLE_PROPERTY_CHANGED, data);
        });
        this.runtime.on(Runtime.VISUAL_REPORT, visualReport => {
            this.emit(Runtime.VISUAL_REPORT, visualReport);
        });
        this.runtime.on(Runtime.TARGETS_UPDATE, emitProjectChanged => {
            this.emitTargetsUpdate(emitProjectChanged);
        });
        this.runtime.on(Runtime.SCENES_UPDATE, scenes => {
            this.emit(Runtime.SCENES_UPDATE, scenes);
        });
        // 进程状态（跑没跑、暂停没暂停、几条线程）。GUI 今天听的是 vm.runtime，
        // 这一条只是把它补齐成和 SCENES_UPDATE 一样两层都能听。
        this.runtime.on(Runtime.SCENE_STATE_UPDATE, states => {
            this.emit(Runtime.SCENE_STATE_UPDATE, states);
        });
        this.runtime.on(Runtime.SCENE_WILL_SWITCH, data => {
            // 拖到一半的角色马上要离开舞台，stopDrag 之后就找不到它了
            if (this._dragTarget) {
                this._dragTarget.stopDrag();
                this._dragTarget = null;
            }
            this.emit(Runtime.SCENE_WILL_SWITCH, data);
        });
        this.runtime.on(Runtime.SCENE_SWITCHED, data => {
            this.emit(Runtime.SCENE_SWITCHED, data);
        });
        this.runtime.on(Runtime.MONITORS_UPDATE, monitorList => {
            this.emit(Runtime.MONITORS_UPDATE, monitorList);
        });
        this.runtime.on(Runtime.SOUNDS_CHANGED, (targetId, data) => {
            this.emit(Runtime.SOUNDS_CHANGED, targetId, data);
        });
        this.runtime.on(Runtime.LIBRARY_UPDATE, data => {
            this.emit(Runtime.LIBRARY_UPDATE, data);
        });
        this.runtime.on(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui => {
            this.emit(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui);
        });
        this.runtime.on(Runtime.FRAME_DRAG_UPDATE, areBlocksOverGui => {
            this.emit(Runtime.FRAME_DRAG_UPDATE, areBlocksOverGui);
        });
        this.runtime.on(Runtime.BLOCK_DRAG_END, (blocks, topBlockId, newBatchElements) => {
            this.emit(Runtime.BLOCK_DRAG_END, blocks, topBlockId, newBatchElements);
        });
        this.runtime.on(Runtime.FRAME_DRAG_END, (frame, frameId, newBatchElements) => {
            this.emit(Runtime.FRAME_DRAG_END, frame, frameId, newBatchElements);
        });
        this.runtime.on(Runtime.EXTENSION_ADDED, categoryInfo => {
            this.emit(Runtime.EXTENSION_ADDED, categoryInfo);
        });
        this.runtime.on(Runtime.EXTENSION_DELETED, id => {
            this.emit(Runtime.EXTENSION_DELETED, id);
        });
        this.runtime.on(
            Runtime.EXTENSION_FIELD_ADDED,
            (fieldName, fieldImplementation) => {
                this.emit(
                    Runtime.EXTENSION_FIELD_ADDED,
                    fieldName,
                    fieldImplementation
                );
            }
        );
        this.runtime.on(Runtime.BLOCKSINFO_UPDATE, categoryInfo => {
            this.emit(Runtime.BLOCKSINFO_UPDATE, categoryInfo);
        });
        this.runtime.on(Runtime.BLOCKS_NEED_UPDATE, () => {
            this.emitWorkspaceUpdate();
        });
        this.runtime.on(Runtime.CUSTOM_BLOCK_ARGUMENTS_LENGTH_CHANGED, () => {
            this.emit(Runtime.CUSTOM_BLOCK_ARGUMENTS_LENGTH_CHANGED);
        });
        this.runtime.on(Runtime.TOOLBOX_EXTENSIONS_NEED_UPDATE, () => {
            this.extensionManager.refreshBlocks();
        });
        this.runtime.on(Runtime.PERIPHERAL_LIST_UPDATE, info => {
            this.emit(Runtime.PERIPHERAL_LIST_UPDATE, info);
        });
        this.runtime.on(Runtime.USER_PICKED_PERIPHERAL, info => {
            this.emit(Runtime.USER_PICKED_PERIPHERAL, info);
        });
        this.runtime.on(Runtime.PERIPHERAL_CONNECTED, () =>
            this.emit(Runtime.PERIPHERAL_CONNECTED)
        );
        this.runtime.on(Runtime.PERIPHERAL_REQUEST_ERROR, () =>
            this.emit(Runtime.PERIPHERAL_REQUEST_ERROR)
        );
        this.runtime.on(Runtime.PERIPHERAL_DISCONNECTED, () =>
            this.emit(Runtime.PERIPHERAL_DISCONNECTED)
        );
        this.runtime.on(Runtime.PERIPHERAL_CONNECTION_LOST_ERROR, data =>
            this.emit(Runtime.PERIPHERAL_CONNECTION_LOST_ERROR, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_SCAN_TIMEOUT, () =>
            this.emit(Runtime.PERIPHERAL_SCAN_TIMEOUT)
        );
        this.runtime.on(Runtime.MIC_LISTENING, listening => {
            this.emit(Runtime.MIC_LISTENING, listening);
        });
        this.runtime.on(Runtime.EXTENSION_DATA_LOADING, listening => {
            this.emit(Runtime.EXTENSION_DATA_LOADING, listening);
        });
        this.runtime.on(Runtime.RUNTIME_STARTED, () => {
            this.emit(Runtime.RUNTIME_STARTED);
        });
        this.runtime.on(Runtime.RUNTIME_STOPPED, () => {
            this.emit(Runtime.RUNTIME_STOPPED);
        });
        this.runtime.on(Runtime.HAS_CLOUD_DATA_UPDATE, hasCloudData => {
            this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, hasCloudData);
        });
        this.runtime.on(Runtime.RUNTIME_OPTIONS_CHANGED, runtimeOptions => {
            this.emit(Runtime.RUNTIME_OPTIONS_CHANGED, runtimeOptions);
        });
        this.runtime.on(Runtime.COMPILER_OPTIONS_CHANGED, compilerOptions => {
            this.emit(Runtime.COMPILER_OPTIONS_CHANGED, compilerOptions);
        });
        this.runtime.on(Runtime.FRAMERATE_CHANGED, framerate => {
            this.emit(Runtime.FRAMERATE_CHANGED, framerate);
        });
        this.runtime.on(Runtime.INTERPOLATION_CHANGED, framerate => {
            this.emit(Runtime.INTERPOLATION_CHANGED, framerate);
        });
        this.runtime.on(Runtime.ENHANCED_BLOCKS_CHANGED, enabled => {
            this.emit(Runtime.ENHANCED_BLOCKS_CHANGED, enabled);
        });
        this.runtime.on(Runtime.STAGE_SIZE_CHANGED, (width, height) => {
            this.emit(Runtime.STAGE_SIZE_CHANGED, width, height);
        });
        this.runtime.on(Runtime.COMPILE_ERROR, (target, error) => {
            this.emit(Runtime.COMPILE_ERROR, target, error);
        });
        this.runtime.on(Runtime.TURBO_MODE_ON, (target, error) => {
            this.emit(Runtime.TURBO_MODE_ON, target, error);
        });
        this.runtime.on(Runtime.TURBO_MODE_OFF, (target, error) => {
            this.emit(Runtime.TURBO_MODE_OFF, target, error);
        });
        this.runtime.on(Runtime.CCWAPI_CHANGED, (target, error) => {
            this.emit(Runtime.CCWAPI_CHANGED, target, error);
        });
        this.runtime.on(Runtime.GANDI_WILD_EXTENSIONS_CHANGED, data => {
            this.emit(Runtime.GANDI_WILD_EXTENSIONS_CHANGED, data);

        });
        this.runtime.on(Runtime.GANDI_ASSET_UPDATE, ({data, type}) => {
            // For collaborative editing
            const {id, assetId, dataFormat, name, asset} = data;
            const md5ext = `${assetId}.${dataFormat}`;
            this.emit(Runtime.GANDI_ASSET_UPDATE, {data: {assetId, dataFormat, name, md5ext, asset, id}, type, id});

        });

        this.runtime.on(Runtime.GANDI_CONFIGS_UPDATE, data => {
            this.emit(Runtime.GANDI_CONFIGS_UPDATE, data);
        });
        this.runtime.on(Runtime.GANDI_DYNAMIC_MENU_ITEMS_UPDATE, data => {
            this.emit(Runtime.GANDI_DYNAMIC_MENU_ITEMS_UPDATE, data);
        });
        this.runtime.on(Runtime.LOAD_ASSETS_PROGRESS, data => {
            if (data && Object.hasOwnProperty.call(data, 'total')) {
                const total = isNaN(data.total) ? 0 : Number(data.total);
                this._assetsLoadProgress = {total, loaded: 0};
                this.emit(Runtime.LOAD_ASSETS_PROGRESS, {...this._assetsLoadProgress});
            } else {
                const {total = 0, loaded = 0} = this._assetsLoadProgress || {};
                if (total > loaded) {
                    this._assetsLoadProgress.loaded++;
                    this.emit(Runtime.LOAD_ASSETS_PROGRESS, {...this._assetsLoadProgress});
                }
            }
        });
        this.runtime.on(Runtime.LOAD_ASSET_FAILED, info => {
            this.emit(Runtime.LOAD_ASSET_FAILED, info);
        });
        this.runtime.on(Runtime.ASSET_PROGRESS, (finished, total) => {
            this.emit(Runtime.ASSET_PROGRESS, finished, total);
        });
        this.runtime.on(Runtime.LOCALE_CHANGED, locale => {
            this.emit(Runtime.LOCALE_CHANGED, locale);
        });

        this.extensionManager = new ExtensionManager(this);
        this.securityManager = this.extensionManager.securityManager;
        this.runtime.extensionManager = this.extensionManager;

        // 切场景要换编辑目标：vm.editingTarget 和工作区更新都在 VM 这一层，运行时自己做不到
        this.runtime.scenes.editingTargetHook = target => {
            this.editingTarget = target;
            this.emitTargetsUpdate(false /* Don't emit project change */);
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(target);
        };

        // Load core extensions
        for (const id of CORE_EXTENSIONS) {
            this.extensionManager.loadExtensionIdSync(id);
        }

        this.blockListener = this.blockListener.bind(this);
        this.frameListener = this.frameListener.bind(this);
        this.flyoutBlockListener = this.flyoutBlockListener.bind(this);
        this.monitorBlockListener = this.monitorBlockListener.bind(this);
        this.variableListener = this.variableListener.bind(this);

        /**
         * Export some internal classes for extensions.
         */
        this.exports = {
            Sprite,
            RenderedTarget,
            JSZip,

            i_will_not_ask_for_help_when_these_break: () => {
                console.warn('You are using unsupported APIs. WHEN your code breaks, do not expect help.');
                return ({
                    JSGenerator: require('./compiler/jsgen.js'),
                    IRGenerator: require('./compiler/irgen.js').IRGenerator,
                    ScriptTreeGenerator: require('./compiler/irgen.js').ScriptTreeGenerator,
                    Thread: require('./engine/thread.js'),
                    execute: require('./engine/execute.js')
                });
            }
        };
        this._projectProcessingUniqueId = 0;

        /**
         * 多场景作品装载中的标记：入口场景装好时其它场景还没反序列化，这段时间里 emitWorkspaceUpdate
         * 不能回收广播，否则只有别的场景在用的广播会被当垃圾删掉。非空就是「正在推迟」。
         * @type {?object}
         */
        this._broadcastGCDeferredToken = null;
        /** 推迟期间有没有跳过一次回收；装完后要补一次工作区更新。 */
        this._broadcastGCPending = false;
    }

    /**
     * Start running the VM - do this before anything else.
     */
    start () {
        this.runtime.start();
    }

    /**
     * @deprecated Used by old versions of TurboWarp. Superceded by upstream's quit()
     */
    stop () {
        this.quit();
    }

    /**
     * Quit the VM, clearing any handles which might keep the process alive.
     * Do not use the runtime after calling this method. This method is meant for test shutdown.
     */
    quit () {
        this.runtime.quit();
    }

    /**
     * "Green flag" handler - start all threads starting with a green flag.
     * @param {{fromEntry?: boolean}} [options] fromEntry 为 false 时从当前场景开始，不切回入口
     */
    greenFlag (options) {
        this.runtime.greenFlag(options);
    }

    /**
     * Set whether the VM is in "turbo mode."
     * When true, loops don't yield to redraw.
     * @param {boolean} turboModeOn Whether turbo mode should be set.
     */
    setTurboMode (turboModeOn) {
        this.runtime.turboMode = !!turboModeOn;
        if (this.runtime.turboMode) {
            this.emit(Runtime.TURBO_MODE_ON);
        } else {
            this.emit(Runtime.TURBO_MODE_OFF);
        }
    }

    /**
     * Set whether the VM is in 2.0 "compatibility mode."
     * When true, ticks go at 2.0 speed (30 TPS).
     * @param {boolean} compatibilityModeOn Whether compatibility mode is set.
     */
    setCompatibilityMode (compatibilityModeOn) {
        this.runtime.setCompatibilityMode(!!compatibilityModeOn);
    }

    setFramerate (framerate) {
        this.runtime.setFramerate(framerate);
    }

    setInterpolation (interpolationEnabled) {
        this.runtime.setInterpolation(interpolationEnabled);
    }

    setRuntimeOptions (runtimeOptions) {
        this.runtime.setRuntimeOptions(runtimeOptions);
    }

    /**
     * ccw: Set ccw API to runtime support ccw block extensions
     * @param {*} ccwAPI ccw API
     */
    setCCWAPI (ccwAPI) {
        this.runtime.setCCWAPI(ccwAPI);
    }

    setCompilerOptions (compilerOptions) {
        this.runtime.setCompilerOptions(compilerOptions);
    }

    setIsPlayerOnly (isPlayerOnly) {
        this.runtime.setIsPlayerOnly(isPlayerOnly);
    }

    setStageSize (width, height) {
        this.runtime.setStageSize(width, height);
    }

    setInEditor (inEditor) {
        this.runtime.setInEditor(inEditor);
    }

    convertToPackagedRuntime () {
        this.runtime.convertToPackagedRuntime();
    }

    addAddonBlock (options) {
        this.runtime.addAddonBlock(options);
    }

    /**
     * Host opt-in for compiled releases (see release/compiled-program.js, TRUST): from now on this VM loads exactly the
     * compiled program whose digest is given, and refuses every other one. For a page that was built around one program
     * (a standalone export): the exporter wrote the digest into the page, the page calls this before loading.
     * @param {string} digest 64-digit SHA-256 hex digest, from programDigest().
     */
    trustCompiledProgramDigest (digest) {
        this.runtime.trustCompiledPrograms = require('./release/program-digest').trustDigest(digest);
    }

    /**
     * Can this VM run the compiled release in a project file? (see release/compiled-program.js, inspectRelease.)
     * Reads and evaluates nothing of the program; a player that was updated since the release was made answers
     * `compatible: false, code: 'E_VM_MISMATCH'`.
     * @param {string|object} project project.json text, or the parsed object.
     * @returns {object} {isRelease, ...}
     */
    inspectCompiledRelease (project) {
        const json = typeof project === 'string' ? JSON.parse(project) : project;
        return require('./release/compiled-program').inspectRelease(json, this.runtime);
    }

    /**
     * Precompiled release: compile every script of the loaded project into a program that can run without
     * the blocks (see release/compiled-program.js). The project itself is left untouched.
     * @param {object} [options] Compiler options to compile with.
     * @returns {object} The program, ready to be written under `gandiCompiledProgram` in project.json.
     */
    exportCompiledProgram (options) {
        return require('./release/compiled-program').exportProgram(this.runtime, options);
    }

    /**
     * Precompiled release: serialise the project the way it is released. Every target's blocks and comments
     * are left out and the compiled program is written instead; nothing else changes. The loaded project
     * keeps its blocks.
     * @param {object} [options] Compiler options to compile with.
     * @returns {string} project.json text.
     */
    toCompiledJSON (options) {
        const program = this.exportCompiledProgram(options);
        const json = JSON.parse(this.toJSON());
        const strip = target => {
            target.blocks = {};
            target.comments = {};
        };
        (json.targets || []).forEach(strip);
        (json.scenes || []).forEach(scene => (scene.targets || []).forEach(strip));
        json.gandiCompiledProgram = program;
        return JSON.stringify(json);
    }

    getAddonBlock (procedureCode) {
        return this.runtime.getAddonBlock(procedureCode);
    }

    storeProjectOptions () {
        this.runtime.storeProjectOptions();
        if (this.editingTarget.isStage) {
            this.emitWorkspaceUpdate();
        }
    }

    enableDebug () {
        this.runtime.enableDebug();
        return 'enabled debug mode';
    }

    handleExtensionButtonPress (button) {
        this.runtime.handleExtensionButtonPress(button);
    }

    /**
     * Stop all threads and running activities.
     */
    stopAll () {
        // Stopping while paused would leave the project stopped but still
        // refusing to step, so the next green flag would do nothing.
        this.runtime.setPaused(false);
        this.runtime.stopAll();
    }

    /**
     * Suspend the project without stopping it.
     * @param {boolean} [paused] True to pause, false to resume; omit to toggle.
     * @returns {boolean} Whether the project is now paused.
     */
    setPaused (paused) {
        return this.runtime.setPaused(paused);
    }

    /** 性能探针（见 engine/probe.js）。 */
    get probe () {
        return this.runtime.probe;
    }

    /** 调试器（见 engine/debugger.js）。 */
    get debugger () {
        return this.runtime.debugger;
    }

    /**
     * @returns {boolean} Whether the project is paused.
     */
    isPaused () {
        return this.runtime.isPaused();
    }

    disposeAll () {
        this._invalidateFlyoutEvents();
        this.stopAll();
        this.runtime.disposeAll();
        this.editingTarget = null;
        this.extensionManager.disposeExtensionServices();
    }
    /**
     * Clear out current running project data.
     */
    clear (preserveLoadToken = false) {
        if (!preserveLoadToken) this._projectProcessingUniqueId++;
        this._invalidateFlyoutEvents();
        // 工具必须在旧作品消失前失效，不能等 PROJECT_LOADED 才换代。
        this.emit('PROJECT_LOADING');
        this.runtime.dispose();
        this.runtime.ioDevices.video._deferEnable = false;
        // 旧作品迁移留下的别名表属于旧作品
        this.runtime.treeAliases = emptyAliases();
        this.runtime.treeMigrationFailed = false;
        this.editingTarget = null;
        this.emitTargetsUpdate(false /* Don't emit project change */);

        // clear extensions
        this.extensionManager.clearLoadedExtensions();
    }

    /**
     * Get data for playground. Data comes back in an emitted event.
     */
    getPlaygroundData () {
        const instance = this;
        // Only send back thread data for the current editingTarget.
        const threadData = this.runtime.threads.filter(
            thread => thread.target === instance.editingTarget
        );
        // Remove the target key, since it's a circular reference.
        const filteredThreadData = JSON.stringify(
            threadData,
            (key, value) => {
                if (key === 'target' || key === 'blockContainer' || key.startsWith('_')) return;
                return value;
            },
            2
        );
        this.emit('playgroundData', {
            blocks: this.editingTarget.blocks,
            threads: filteredThreadData
        });
    }

    /**
     * Post I/O data to the virtual devices.
     * @param {?string} device Name of virtual I/O device.
     * @param {object} data Any data object to post to the I/O device.
     */
    postIOData (device, data) {
        if (this.runtime.ioDevices[device]) {
            this.runtime.ioDevices[device].postData(data);
        }
    }

    setVideoProvider (videoProvider) {
        this.runtime.ioDevices.video.setProvider(videoProvider);
    }

    setCloudProvider (cloudProvider) {
        this.runtime.ioDevices.cloud.setProvider(cloudProvider);
    }

    /**
     * Tell the specified extension to scan for a peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    scanForPeripheral (extensionId) {
        this.runtime.scanForPeripheral(extensionId);
    }

    /**
     * Connect to the extension's specified peripheral.
     * @param {string} extensionId - the id of the extension.
     * @param {number} peripheralId - the id of the peripheral.
     */
    connectPeripheral (extensionId, peripheralId) {
        this.runtime.connectPeripheral(extensionId, peripheralId);
    }

    /**
     * Disconnect from the extension's connected peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    disconnectPeripheral (extensionId) {
        this.runtime.disconnectPeripheral(extensionId);
    }

    /**
     * Returns whether the extension has a currently connected peripheral.
     * @param {string} extensionId - the id of the extension.
     * @return {boolean} - whether the extension has a connected peripheral.
     */
    getPeripheralIsConnected (extensionId) {
        return this.runtime.getPeripheralIsConnected(extensionId);
    }

    /**
     * Load a Scratch project from a .sb, .sb2, .sb3 or json string.
     * @param {string | object} input A json string, object, or ArrayBuffer representing the project to load.
     * @param {?function} jsonFormatter A function to format the project json.
     * @return {!Promise} Promise that resolves after targets are installed.
     */
    /**
     * 取走上一次打开作品时自动修复的记录（取一次就清空）。编辑器打开作品后据此提示「自动修复了 N 处」。
     * @returns {Array.<{path: string, fix: string}>} 修了哪些地方
     */
    takeProjectRepairs () {
        const repairs = Array.isArray(this._projectRepairs) ? this._projectRepairs : [];
        this._projectRepairs = [];
        return repairs;
    }

    validateProject (input) {
        if (typeof input === 'object' && !(input instanceof ArrayBuffer) && !ArrayBuffer.isView(input)) input = JSON.stringify(input);
        return validateProjectInput(input, false);
    }

    loadProject (input, jsonFormatter, options) {
        // If assets are being loaded non-blockingly, they can all be aborted at once.
        if (this.runtime.asyncLoadingProjectAssets) {
            this.runtime.disposeFireWaitingLoadCallbackQueue();
        }
        // Support non-blocking loading of project assets.
        if (this.asyncLoadingProjectAssetsSupported) {
            this.runtime.asyncLoadingProjectAssets = true;
            this.runtime.isLoadProjectAssetsNonBlocking = true;
        }
        const _projectProcessingUniqueId = (this._projectProcessingUniqueId =
            Math.random());
        if (
            typeof input === 'object' &&
            !(input instanceof ArrayBuffer) &&
            !ArrayBuffer.isView(input)
        ) {
            // If the input is an object and not any ArrayBuffer
            // or an ArrayBuffer view (this includes all typed arrays and DataViews)
            // turn the object into a JSON string, because we suspect
            // this is a project.json as an object
            // validate expects a string or buffer as input
            // TODO not sure if we need to check that it also isn't a data view
            input = JSON.stringify(input);
        }
        // 造型数组是空的 target 先补上占位造型，否则校验整份拒收；只管 JSON 文本，zip 原样
        input = padEmptyCostumesInText(input);

        // The second argument of false below indicates to the validator that the
        // input should be parsed/validated as an entire project (and not a single sprite)
        const validationPromise = validateProjectInput(input, false).catch(error => {
            const {
                SB1File,
                ValidationError
            } = require('scratch-sb1-converter');

            try {
                const sb1 = new SB1File(input);
                const json = sb1.json;
                json.projectVersion = 2;
                return Promise.resolve([json, sb1.zip]);
            } catch (sb1Error) {
                if (
                    sb1Error instanceof ValidationError ||
                    `${sb1Error}`.includes(
                        'Non-ascii character in FixedAsciiString'
                    )
                ) {
                    // The input does not validate as a Scratch 1 file.
                } else {
                    // The project appears to be a Scratch 1 file but it
                    // could not be successfully translated into a Scratch 2
                    // project.
                    return Promise.reject(sb1Error);
                }
            }
            // Throw original error since the input does not appear to be
            // an SB1File.
            return Promise.reject(error);
        });

        return (
            validationPromise
                // 只装了 project.json 的 sb3（Gandi 2 导出过这种）：zip 里没有素材，当成一份 JSON 作品来装
                .then(validatedInput => {
                    if (this._projectProcessingUniqueId !== _projectProcessingUniqueId) {
                        throw new Error('Project load was superseded before validation completed');
                    }
                    // 清理之前的python代码
                    this.emit(VirtualMachine.FIND_PYTHON_CODE, '');
                    let [json, zip] = validatedInput;
                    // 校验前自动修好的地方（见 serialization/repair-project.js），编辑器装完来取，告诉用户
                    this._projectRepairs = Array.isArray(validatedInput[2]) ? validatedInput[2].slice() : [];
                    if (
                        zip &&
                        zip.files &&
                        // 这里存在两种情况，scratch-python课程sb3里会多包含一个main.py文件
                        ((Object.keys(zip.files).length === 1 &&
                            Object.hasOwnProperty.call(zip.files, 'project.json')) ||
                        (Object.keys(zip.files).length === 2 &&
                            Object.hasOwnProperty.call(zip.files, 'project.json') &&
                            Object.hasOwnProperty.call(zip.files, 'main.py')))
                    ) {
                        if (Object.hasOwnProperty.call(zip.files, 'main.py')) {
                            zip.files['main.py']
                                .async('string')
                                .then(pythonCode => {
                                    if (this._projectProcessingUniqueId !== _projectProcessingUniqueId) return;
                                    this.emit(
                                        VirtualMachine.FIND_PYTHON_CODE,
                                        pythonCode
                                    );
                                });
                        }

                        zip = null;
                    }
                    if (typeof jsonFormatter === 'function') {
                        jsonFormatter(json);
                    }
                    if (this._projectProcessingUniqueId !== _projectProcessingUniqueId) {
                        throw new Error('Project load was superseded during preparation');
                    }
                    return this.deserializeProject(
                        json,
                        zip,
                        _projectProcessingUniqueId,
                        options,
                    );
                })
                .then(() => {
                    if (this._projectProcessingUniqueId === _projectProcessingUniqueId) this.runtime.handleProjectLoaded();
                })
                .then(() => {
                    if (this._projectProcessingUniqueId !== _projectProcessingUniqueId) return;
                    this.runtime.isLoadProjectAssetsNonBlocking = false;
                    this.runtime.fireWaitingLoadCallbackQueue();
                })
                .catch(error => {
                    if (this._projectProcessingUniqueId === _projectProcessingUniqueId) {
                        if (this.runtime.ioDevices.video._deferEnable) {
                            this.runtime.ioDevices.video._deferEnable = false;
                            this.runtime.ioDevices.video.release();
                        }
                        this.emit('PROJECT_LOAD_FAILED');
                    }
                    // Intentionally rejecting here (want errors to be handled by caller)
                    if (Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                        return Promise.reject(JSON.stringify(error));
                    }
                    return Promise.reject(error);
                })
        );
    }

    /**
     * Load a project from the Scratch web site, by ID.
     * @param {string} id - the ID of the project to download, as a string.
     */
    downloadProjectId (id) {
        const storage = this.runtime.storage;
        if (!storage) {
            log.error('No storage module present; cannot load project: ', id);
            return;
        }
        const vm = this;
        const promise = storage.load(storage.AssetType.Project, id);
        promise.then(projectAsset => {
            if (!projectAsset) {
                log.error(`Failed to fetch project with id: ${id}`);
                return null;
            }
            return vm.loadProject(projectAsset.data);
        });
    }

    /**
     * @returns {JSZip} JSZip zip object representing the sb3.
     */
    _saveProjectZip () {
        const projectJson = this.toJSON();

        // TODO want to eventually move zip creation out of here, and perhaps
        // into scratch-storage
        const zip = new JSZip();

        // Put everything in a zip file
        zip.file('project.json', projectJson);
        const assets = this.serializeAssets();
        this._checkCollaborativeAssets(assets);
        this._addFileDescsToZip(assets, zip);

        return zip;
    }

    _checkCollaborativeAssets (assets) {
        const required = this.runtime.scenes && this.runtime.scenes.requiredCollaborativeAssets;
        if (!required) return;
        const names = new Set(assets.map(asset => asset.fileName));
        const missing = required().filter(name => !names.has(name));
        if (missing.length) throw new Error(`Missing collaborative assets: ${missing.join(', ')}`);
    }

    /**
     * @param {JSZip.OutputType} [type] JSZip output type. Defaults to 'blob' for Scratch compatibility.
     * @returns {Promise<unknown>} Compressed sb3 file in a type determined by the type argument.
     */
    saveProjectSb3 (type) {
        const prepare = this.runtime.scenes && this.runtime.scenes.prepareCollaborativeAssets;
        const ready = prepare ? Promise.resolve(prepare()) : Promise.resolve();
        return ready.then(() => this._saveProjectZip().generateAsync({
            type: type || 'blob',
            mimeType: 'application/x.scratch.sb3',
            compression: 'DEFLATE'
        }));
    }

    /**
     * @param {JSZip.OutputType} [type] JSZip output type. Defaults to 'arraybuffer'.
     * @returns {StreamHelper} JSZip StreamHelper object generating the compressed sb3.
     * See: https://stuk.github.io/jszip/documentation/api_streamhelper.html
     */
    saveProjectSb3Stream (type) {
        return this._saveProjectZip().generateInternalStream({
            type: type || 'arraybuffer',
            mimeType: 'application/x.scratch.sb3',
            compression: 'DEFLATE'
        });
    }

    /**
     * tw: Serialize the project into a map of files without actually zipping the project.
     * The buffers returned are the exact same ones used internally, not copies. Avoid directly
     * manipulating them (except project.json, which is created by this function).
     * @returns {Record<string, Uint8Array>} Map of file name to the raw data for that file.
     */
    saveProjectSb3DontZip () {
        const projectJson = this.toJSON();

        const files = {
            'project.json': new _TextEncoder().encode(projectJson)
        };
        const assets = this.serializeAssets();
        this._checkCollaborativeAssets(assets);
        for (const fileDesc of assets) {
            files[fileDesc.fileName] = fileDesc.fileContent;
        }

        return files;
    }

    /**
     * Serialize project.
     * @param {object} whetherSerialize
     * @param {boolean} whetherSerialize.isSerializeSounds whether to serialize sound
     * @param {boolean} whetherSerialize.isSerializeCostumes whether to serialize costumes
     * @param {boolean} whetherSerialize.isSerializeJson whether to serialize json
     * @returns {Object} Serialized state of the runtime.
     */
    serializeProject ({isSerializeSounds = false, isSerializeCostumes = false, isSerializeJson = false} = {}) {
        // 老接口没有第三个数组：没被引用的库条目文件按类型并进声音 / 造型两组，老调用方照旧写 zip 就不会丢文件
        return {
            ...(isSerializeSounds && {soundDescs: serializeSounds(this.runtime).concat(this._orphanLibraryDescs('sound'))}),
            ...(isSerializeCostumes && {costumeDescs: serializeCostumes(this.runtime).concat(this._orphanLibraryDescs('image'))}),
            ...(isSerializeJson && {projectJson: this.toJSON()})
        };
    }

    /**
     * 资源库里没有任何用法、但字节就绪的条目的文件描述（形状同 gandiDescs）。
     * JSON 里写了这些条目，zip 里就得有它们的文件，否则重开一次就成「缺失」。pending / broken 的条目没有字节，跳过。
     * @param {string=} type 'image' | 'sound'；缺省全部
     * @returns {Array<{fileName: string, fileContent: Uint8Array}>} 文件描述
     */
    _orphanLibraryDescs (type) {
        const library = this.runtime.library;
        if (!library) return [];
        return library.orphanAssets()
            .filter(asset => !type || (AssetLibrary.SOUND_FORMATS.has(asset.dataFormat) === (type === 'sound')))
            .map(asset => ({
                fileName: `${asset.assetId}.${asset.dataFormat}`,
                fileContent: asset.data
            }));
    }

    /**
     * @type {Array<object>} Array of all assets currently in the runtime
     */
    get assets () {
        const gandiAssets = this.runtime.gandi ?
            this.runtime.gandi.assets.map(obj => obj.asset).filter(obj => obj) : [];

        // 休眠场景的造型和声音也是作品的一部分
        const targets = this.runtime.scenes ? this.runtime.scenes.allOriginalTargets() : this.runtime.targets;
        const allAssets = targets.reduce(
            (acc, target) => {
                if (target.isOriginal) {
                    return acc
                        .concat(target.sprite.sounds.filter(sound => !sound.isRuntimeAsyncLoad).map(sound => sound.asset))
                        .concat(
                            target.sprite.costumes.filter(costume => !costume.isRuntimeAsyncLoad).map(costume => costume.asset)
                        );
                }
                return acc;
            },
            []
        ).concat(gandiAssets);
        // 没被任何角色引用的库条目也是作品的一部分（导入了还没用的素材）
        const libraryAssets = this.runtime.library ? this.runtime.library.orphanAssets() : [];
        // 卸载过的场景的 target 已经没了，它钉住的 Asset 只能从场景记录里拿。
        // 不并进来就只剩资源库孤儿条目那条旁路，而播放器模式下库是 disabled 的 —— 保存直接丢文件
        const unloadedAssets = this.runtime.scenes ? this.runtime.scenes.unloadedAssets() : [];
        /*
         * 按 md5ext 去重：卸载会把场景里那张造型同时变成「资源库孤儿条目」和「场景钉住的资源」，
         * 两条路都会把它交出来，不去重的话同一份字节在清单里出现两次。
         */
        const merged = allAssets.concat(libraryAssets, this.runtime.fontManager.serializeAssets());
        const seen = new Set(merged.map(asset => (asset ? `${asset.assetId}.${asset.dataFormat}` : '')));
        return merged.concat(unloadedAssets.filter(asset => {
            const key = asset ? `${asset.assetId}.${asset.dataFormat}` : '';
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        }));

    }

    generateUid () {
        return generateUid();
    }

    getSb3Utils () {
        const sb3 = require('./serialization/sb3');
        return sb3;
    }

    /**
     * 新建一个文件。
     * @param {string} name 名字（不带扩展名）
     * @param {object} assetType 资源类型
     * @param {string|Uint8Array} [data] 内容：文本，或者原样的字节（上传 mp4、png 这类文件时用）
     * @param {{owner?: string, folder?: string, commitGuard?: object}} [options] 放在哪（owner + folder，不给就是
     *     根目录）；`commitGuard` 是 AI 事务提交用的守卫，进来先检查、建好后报告
     * @param {string} [dataFormat] 后缀。通用文件（`File` 类型）的后缀是用户起的，不是类型自带的，要从这里给
     * @returns {object} 建好的文件
     */
    createGandiAssetFile (name, assetType, data = '', options = {}, dataFormat = '') {
        options.commitGuard?.();
        const place = options;
        const format = String(dataFormat || assetType.runtimeFormat).toLowerCase();
        const fileName = `${name}.${format}`;
        const gandi = this.runtime.gandi;
        if (gandi.findAtPlace(name, format, place)) {
            throw new Error(`Asset with name ${fileName} already exists`);
        }        const storage = this.runtime.storage;
        const obj = {name};
        const at = gandi.placeOf(place);
        if (at.owner) {
            obj.owner = at.owner;
            obj.folder = at.folder;
        }
        obj.dataFormat = format;
        obj.asset = storage.createAsset(
            assetType,
            obj.dataFormat,
            typeof data === 'string' ? new _TextEncoder().encode(data) : data,
            null,
            true // generate md5
        );
        obj.assetType = assetType;
        obj.id = generateUid(); // unique id for this asset, used in cloud project
        obj.assetId = obj.asset.assetId;
        obj.md5 = `${obj.assetId}.${obj.dataFormat}`;

        this.runtime.gandi.addAsset(obj);
        options.commitGuard?.committed(obj.id);
        this.emitGandiAssetsUpdate({type: 'add', data: obj});
        return obj;
    }

    /**
     * 文件的资源类型：照加载器的判法，后缀定类型，.js 再看是不是叫 extension。
     * 恢复、改名（含改后缀）共用这一处，几条路径推出来的类型才不会各说各话。
     * @param {string} name 名字（不带后缀）
     * @param {string} format 小写后缀
     * @returns {object} 资源类型
     */
    _gandiAssetTypeFor (name, format) {
        const AssetType = this.runtime.storage.AssetType;
        if (format === AssetType.Python.runtimeFormat) {
            return AssetType.Python;
        }
        if (format === AssetType.Json.runtimeFormat) {
            return AssetType.Json;
        }
        if (format === AssetType.JavaScript.runtimeFormat) {
            return String(name).toLowerCase() === AssetType.Extension.name.toLowerCase() ?
                AssetType.Extension : AssetType.JavaScript;
        }
        if (format === AssetType.GLSL.runtimeFormat) {
            return AssetType.GLSL;
        }
        return AssetType.File || AssetType.Json;
    }

    /**
     * 把一个删掉的文件原样放回来：id、名字、位置、内容都和删之前一样（撤销删除用）。
     * 和 createGandiAssetFile 的区别只有 id —— 那边总是新生成，打开着的面板、协作里的位置表、
     * 最近文件都是按 id 认的，换了 id 就全对不上。
     * @param {{id: string, name: string, dataFormat: string, owner?: string, folder?: string,
     *     bytes: string|Uint8Array}} snapshot 删之前记下的样子
     * @returns {object} 放回来的文件
     */
    restoreGandiAsset (snapshot) {
        const {id, name, owner = '', folder = '', bytes} = snapshot || {};
        const format = String((snapshot && snapshot.dataFormat) || '').toLowerCase();
        if (!id || !name || !format) {
            throw new Error('restoreGandiAsset needs id, name and dataFormat');
        }
        const gandi = this.runtime.gandi;
        if (this.getGandiAssetIndexAndFileById(id).index !== -1) {
            throw new Error(`Asset with id ${id} already exists`);
        }
        const place = {owner, folder};
        if (gandi.findAtPlace(name, format, place)) {
            throw new Error(`Asset with name ${name}.${format} already exists`);
        }
        const assetType = this._gandiAssetTypeFor(name, format);
        const obj = {name};
        const at = gandi.placeOf(place);
        if (at.owner) {
            obj.owner = at.owner;
            obj.folder = at.folder;
        }
        obj.dataFormat = format;
        obj.asset = this.runtime.storage.createAsset(
            assetType,
            format,
            typeof bytes === 'string' ? new _TextEncoder().encode(bytes) : bytes,
            null,
            true // generate md5
        );
        obj.assetType = assetType;
        obj.id = id;
        obj.assetId = obj.asset.assetId;
        obj.md5 = `${obj.assetId}.${obj.dataFormat}`;
        gandi.addAsset(obj);
        this.emitGandiAssetsUpdate({type: 'add', data: obj});
        return obj;
    }

    getGandiAssetsList (typesArray) {
        return this.runtime.getGandiAssetsList(typesArray);
    }

    getGandiAssetContent (fileName) {
        return this.runtime.getGandiAssetContent(fileName);
    }

    getGandiAssetsFileList (type) {
        return this.runtime.getGandiAssetsFileList(type);
    }

    getGandiAssetFile (fileName) {
        return this.runtime.getGandiAssetFile(fileName);
    }

    getGandiAssetById (id) {
        return this.runtime.getGandiAssetById(id);
    }

    getGandiAssetIndexAndFileById (id) {
        for (let index = 0; index < this.runtime.gandi.assets.length; index++) {
            const file = this.runtime.gandi.assets[index];
            if (file.id === id) {
                return {file, index};
            }
        }
        return {file: null, index: -1};
    }

    /**
     * @param {string} targetId Optional ID of target to export
     * @returns {Array<{fileName: string; fileContent: Uint8Array;}} list of file descs
     */
    serializeAssets (targetId) {
        // 整个作品时把所有场景的 target 都交出去，休眠场景的资源文件才会进 zip
        const targets = (!targetId && this.runtime.scenes) ? this.runtime.scenes.allOriginalTargets() : null;
        const costumeDescs = serializeCostumes(this.runtime, targetId, targets);
        const soundDescs = serializeSounds(this.runtime, targetId, targets);
        const fontDescs = this.runtime.fontManager.serializeAssets().map(asset => ({
            fileName: `${asset.assetId}.${asset.dataFormat}`,
            fileContent: asset.data
        }));
        /*
         * Gandi's loose files -- the JavaScript, Python, JSON and GLSL a project
         * carries -- have to go into the zip like everything else.
         *
         * Without this the project json lists them by name and md5 but the bytes
         * are nowhere: saving to a file and opening it again left every one of
         * them empty, because the loader asks storage for the md5, storage does
         * not have it, and Gandi's asset host has never heard of a file that was
         * written on this machine and never uploaded.
         *
         * Only for a whole project.  A .sprite3 has no gandi section, so a
         * sprite export must not drag the project's files along with it.
         */
        const gandiDescs = targetId ? [] : (this.runtime.gandi.assets || [])
            .filter(file => file.asset && file.asset.data)
            .map(file => ({
                fileName: `${file.asset.assetId}.${file.asset.dataFormat}`,
                fileContent: file.asset.data
            }));
        // 资源库里没被引用的条目：同样只在整作品时带上，.sprite3 只带该角色引用到的条目
        const libraryDescs = targetId ? [] : this._orphanLibraryDescs();
        /*
         * 卸载过的场景的造型和声音。它们的 target 已经不在 allOriginalTargets() 里了，
         * 上面两行一个都收不到；漏掉的话作品 JSON 里写着这些文件名，zip 里却没有字节，
         * 重开一次那个场景的造型全变灰问号。**不要**指望资源库的孤儿条目兜底：
         * 播放器 / 打包模式下库是 disabled 的，用户也可能把条目删了。
         */
        const unloadedDescs = (!targetId && this.runtime.scenes) ?
            this.runtime.scenes.unloadedAssets()
                .filter(asset => asset && asset.data)
                .map(asset => ({
                    fileName: `${asset.assetId}.${asset.dataFormat}`,
                    fileContent: asset.data
                })) :
            [];
        const descs = [
            ...costumeDescs,
            ...soundDescs,
            ...fontDescs,
            ...gandiDescs,
            ...libraryDescs
        ];
        // 按 md5ext 去重：孤儿条目那条旁路和场景钉住的资源会指向同一份字节，两边都收就会写重
        const seen = new Set(descs.map(desc => desc.fileName));
        return descs.concat(unloadedDescs.filter(desc => {
            if (seen.has(desc.fileName)) return false;
            seen.add(desc.fileName);
            return true;
        }));
    }

    _addFileDescsToZip (fileDescs, zip) {
        // TODO: sort files, smallest first
        for (let i = 0; i < fileDescs.length; i++) {
            const currFileDesc = fileDescs[i];
            zip.file(currFileDesc.fileName, currFileDesc.fileContent);
        }
    }

    /**
     * Exports a sprite in the sprite3 format.
     * @param {string} targetId ID of the target to export
     * @param {string=} optZipType Optional type that the resulting
     * zip should be outputted in. Options are: base64, binarystring,
     * array, uint8array, arraybuffer, blob, or nodebuffer. Defaults to
     * blob if argument not provided.
     * See https://stuk.github.io/jszip/documentation/api_jszip/generate_async.html#type-option
     * for more information about these options.
     * @return {object} A generated zip of the sprite and its assets in the format
     * specified by optZipType or blob by default.
     */
    exportSprite (targetId, optZipType) {
        const spriteJson = this.toJSON(targetId);

        const zip = new JSZip();
        zip.file('sprite.json', spriteJson);
        this._addFileDescsToZip(this.serializeAssets(targetId), zip);

        return zip.generateAsync({
            type: typeof optZipType === 'string' ? optZipType : 'blob',
            mimeType: 'application/x.scratch.sprite3',
            compression: 'DEFLATE',
            compressionOptions: {
                level: 6
            }
        });
    }

    /**
     * Export project or sprite as a Scratch 3.0 JSON representation.
     * @param {string=} optTargetId - Optional id of a sprite to serialize
     * @param {*} serializationOptions Options to pass to the serializer
     * @return {string} Serialized state of the runtime.
     */
    toJSON (optTargetId, serializationOptions) {
        const sb3 = require('./serialization/sb3');
        return StringUtil.stringify(sb3.serialize(this.runtime, optTargetId, serializationOptions));
    }

    restoreCollaborativeMonitor (record) {
        const sb3 = require('./serialization/sb3');
        const runtime = this.runtime;
        const xOffset = (runtime.stageWidth - 480) / 2;
        const yOffset = (runtime.stageHeight - 360) / 2;
        const targets = runtime.scenes ? runtime.scenes.allOriginalTargets() : runtime.targets;
        sb3.deserializeMonitor({
            ...record,
            x: record.x - xOffset,
            y: record.y - yOffset,
            value: record.mode === 'list' ? [] : 0
        }, runtime, targets, {extensionIDs: new Set(), extensionURLs: new Map()});
    }
    /**
     * Serialize a sprite in the sprite3 format.
     * @param {string} targetId ID of the target to export
     * @param {?Boolean} saveVarId Whether to save the variable ID or not
     * @returns {Object} Serialized state of the runtime.
     */
    serializeSprite (targetId, saveVarId) {
        const sb3 = require('./serialization/sb3');
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            return sb3.serializeTarget(target.toJSON(), new Set(), saveVarId);
        }
    }

    /**
     * Serialize sprite assets for gui
     * @param {string} targetId ID of the target to export
     * @returns {Object} sound & costume & spriteJson result of serialize
     */
    serializeSpriteAssets (targetId) {
        const sb3 = require('./serialization/sb3');
        const soundDescs = serializeSounds(this.runtime, targetId);
        const costumeDescs = serializeCostumes(this.runtime, targetId);
        const spriteJson = StringUtil.stringify(
            sb3.serialize(this.runtime, targetId)
        );
        return {
            soundDescs,
            costumeDescs,
            spriteJson
        };
    }

    // TODO do we still need this function? Keeping it here so as not to introduce
    // a breaking change.
    /**
     * Load a project from a Scratch JSON representation.
     * @param {string} json JSON string representing a project.
     * @returns {Promise} Promise that resolves after the project has loaded
     */
    fromJSON (json) {
        log.warn('fromJSON is now just a wrapper around loadProject, please use that function instead.');
        return this.loadProject(json);
    }

    /**
     * Load a project from a Scratch JSON representation.
     * @param {string} projectJSON JSON string representing a project.
     * @param {?JSZip} zip Optional zipped project containing assets to be loaded.
     * @param {number} _projectProcessingUniqueId 加载project的Id
     * @param {object} [options] 透传给 installTargets 的装载选项
     * @returns {Promise} Promise that resolves after the project has loaded
     */
    deserializeProject (projectJSON, zip, _projectProcessingUniqueId, options) {
        // Clear the current runtime without cancelling this load's own token.
        this.clear(true);
        // The extension's initial defaults must not open the camera for a project saved with video off.
        this.runtime.ioDevices.video._deferEnable = true;
        this.runtime.autoRenamedAssets = 0;
        // 紧跟 clear()（那里已经 library.clear() 换代）：装载期间库只记账不发 LIBRARY_UPDATE，
        // 所有场景装好后 _deserializeLibrary 结算一次。sb2 也走这里，表为空
        if (this.runtime.library) this.runtime.library.beginLoad();

        this.emit(Runtime.START_DESERIALIZE_PROJECT, projectJSON);

        if (typeof performance !== 'undefined') {
            performance.mark('scratch-vm-deserialize-start');
        }
        const runtime = this.runtime;
        const projectVersion = projectJSON.projectVersion;
        // 多场景作品：scenes 里带 targets 的项是休眠场景，顶层 targets 是入口场景
        const scenesJson = (projectVersion === 3 && Array.isArray(projectJSON.scenes)) ? projectJSON.scenes : null;
        const dormantScenesJson = scenesJson ?
            scenesJson.filter(scene => scene && typeof scene === 'object' && Array.isArray(scene.targets)) :
            [];
        const deserializePromise = function () {
            if (projectVersion === 2) {
                const sb2 = require('./serialization/sb2');
                return sb2.deserialize(projectJSON, runtime, false, zip);
            }
            if (projectVersion === 3) {
                // Ensure that there is at least one sprite in the project.
                if (projectJSON.targets.length === 0) {
                    return Promise.reject(new Error(
                        'Project deserialization failed because there are no sprite in the project.'
                    ));
                }
                // 进度条是整个作品一条：其它场景的资源、资源库里没被引用的条目先算进总数，进度才不会回跳
                const extraAssetTotal = dormantScenesJson.reduce((sum, scene) =>
                    sum + scene.targets.reduce((count, target) => count + countTargetAssets(target), 0), 0) +
                    countOrphanLibraryEntries(projectJSON, runtime);
                return sb3Serializer.deserialize(projectJSON, runtime, zip, false, {
                    extraAssetTotal,
                    // sb3.deserialize 在 clear() 之后还要 await 一次平台兼容确认，期间换了作品就不该再读旧表
                    libraryGeneration: runtime.library ? runtime.library.generation : null
                });
            }
            // TODO: reject with an Error (possible breaking API change!)
            // eslint-disable-next-line prefer-promise-reject-errors
            return Promise.reject('Unable to verify Scratch Project version.');
        };
        // A compiled release has no blocks to edit: it only runs in a player.
        const compiledProgram = projectJSON.gandiCompiledProgram || null;
        if (compiledProgram && !this.runtime.isPlayerOnly) {
            return Promise.reject(new Error('This file is a compiled release without its original blocks; it cannot be opened as an editable project.'));
        }
        // A compiled release carries code. Ask the host before anything of the project is installed or fetched.
        if (compiledProgram) {
            try {
                const release = require('./release/compiled-program');
                release.assertTrusted(this.runtime, compiledProgram);
                release.validateProgram(compiledProgram, this.runtime);
            } catch (error) {
                return Promise.reject(error);
            }
        }
        return deserializePromise().then(({targets, extensions, gandi}) => {
            if (typeof performance !== 'undefined') {
                performance.mark('scratch-vm-deserialize-end');
                try {
                    performance.measure(
                        'scratch-vm-deserialize',
                        'scratch-vm-deserialize-start',
                        'scratch-vm-deserialize-end'
                    );
                } catch (e) {
                    // performance.measure() will throw an error if the start deserialize
                    // marker was removed from memory before we finished deserializing
                    // the project. We've seen this happen a couple times when loading
                    // very large projects.
                    log.error(e);
                }
            }
            if (scenesJson) {
                // 扩展只在 installTargets 里装一次，其它场景用到的要先扫出来并进集合（只看 opcode，不反序列化）
                dormantScenesJson.forEach(scene => {
                    scene.targets.forEach(target => {
                        if (!target || typeof target !== 'object' || !target.blocks) return;
                        Object.values(target.blocks).forEach(block => {
                            if (!block || typeof block.opcode !== 'string') return;
                            const extensionId = sb3Serializer.getExtensionIdForOpcode(block.opcode);
                            if (extensionId) extensions.extensionIDs.add(extensionId);
                        });
                    });
                    // 只被监视器用到的扩展也算：场景的监视器要等 installTargets 之后才反序列化，那时已经装不上了
                    (Array.isArray(scene.monitors) ? scene.monitors : []).forEach(monitor => {
                        if (!monitor || !monitor.visible || typeof monitor.opcode !== 'string') return;
                        const extensionId = sb3Serializer.getExtensionIdForOpcode(monitor.opcode);
                        if (extensionId) extensions.extensionIDs.add(extensionId);
                    });
                });
                // 有多个场景就得有场景积木栏，哪怕一块场景积木都还没用
                if (scenesJson.length > 1) extensions.extensionIDs.add('gandiScene');
            }
            // installTargets 会发工作区更新并回收广播，而其它场景要等它装完才反序列化：先推迟回收
            const loadToken = {};
            // 等资源期间被新的装载取代了的话，标记是人家的，不能改写
            if (!_projectProcessingUniqueId || this._projectProcessingUniqueId === _projectProcessingUniqueId) {
                this._broadcastGCDeferredToken = dormantScenesJson.length > 0 ? loadToken : null;
            }
            return this.installTargets(
                targets,
                extensions,
                gandi,
                true,
                _projectProcessingUniqueId,
                false,
                compiledProgram ? {...options, playback: compiledProgram.playback} : options
            ).then(installed => {
                if (_projectProcessingUniqueId && this._projectProcessingUniqueId !== _projectProcessingUniqueId) {
                    // 已经被新的装载取代
                    this._releaseBroadcastGC(loadToken);
                    return installed;
                }
                return this._deserializeScenes(
                    projectJSON, scenesJson, zip, extensions, _projectProcessingUniqueId, loadToken)
                    .then(() => this._healBroadcastFieldNames())
                    .then(() => this._deserializeLibrary(projectJSON, zip, _projectProcessingUniqueId))
                    .then(() => {
                        if (compiledProgram && (!_projectProcessingUniqueId ||
                            this._projectProcessingUniqueId === _projectProcessingUniqueId)) {
                            require('./release/compiled-program').installProgram(this.runtime, compiledProgram);
                        }
                        return installed;
                    });
            }, error => {
                this._releaseBroadcastGC(loadToken);
                throw error;
            });
        })
            .catch(error => {
                // 装载失败也要关掉库的装载窗口，否则到下一次装载之前面板收不到任何 LIBRARY_UPDATE；
                // 被新的装载取代了就不动：窗口是人家的
                const superseded = Boolean(_projectProcessingUniqueId) &&
                    this._projectProcessingUniqueId !== _projectProcessingUniqueId;
                if (this.runtime.library && this.runtime.library.loading && !superseded) {
                    this.runtime.library.finishLoad();
                }
                throw error;
            });
    }

    /**
     * 所有场景装好之后建资源库：给每个用法接上条目（此后每个非 isRuntimeAsyncLoad 的造型 / 声音都有 libraryId）、
     * 把没被引用的条目的字节从 zip 读进来，再结束装载窗口，这时才发第一次 LIBRARY_UPDATE。
     * 挂在 _deserializeScenes 之后、deserializeProject resolve 之前：放 installTargets 末尾的话休眠场景还没反序列化，
     * 引用数和条目全是错的；GUI 以 PROJECT_LOADED 为「作品换了」的信号，那时库必须已经就绪。
     * @param {object} projectJSON 作品 JSON（条目表已在 sb3.deserialize 顶部读入；参数与 _deserializeScenes 对齐）
     * @param {?JSZip} zip 资源所在的 sb3 包，从服务器打开时为 null（zip 里没有的条目标 pending，PROJECT_LOADED 之后后台拉）
     * @param {number} _projectProcessingUniqueId 本次装载的 id，被新的装载取代就什么都不做
     * @returns {Promise} 库就绪后 resolve
     */
    async _deserializeLibrary (projectJSON, zip, _projectProcessingUniqueId) {
        const library = this.runtime.library;
        if (!library) return;
        const superseded = () =>
            Boolean(_projectProcessingUniqueId) && this._projectProcessingUniqueId !== _projectProcessingUniqueId;
        if (superseded()) return;
        library.indexProject();
        await library.loadOrphanAssets(zip);
        // 等 zip 期间换了作品：新装载已经 clear() 并开了自己的窗口，不能替它关
        if (superseded()) return;
        library.finishLoad();
    }

    /**
     * 广播积木字段里存的名字和它 id 指向的那条消息对不上时，改成消息现在的名字。
     *
     * 广播按**名字**派发：发送方按 id 查到消息、拿消息的名字去点火，接收帽子比的是自己字段里的字符串。
     * 以前改消息名只改了 `name` 没改 `value`、存盘写的是 `value`（#579），这样存下的作品重开后消息是旧名、
     * 帽子字段是新名，编辑器里看着一样（下拉按 id 显示消息名），却一个都收不到。以消息为准：
     * 那是界面上显示的名字，也是发送方实际喊出的名字。
     */
    _healBroadcastFieldNames () {
        const runtime = this.runtime;
        const targets = runtime.scenes ? runtime.scenes.allOriginalTargets() : runtime.targets;
        targets.forEach(target => {
            if (!target || !target.blocks) return;
            const blocks = target.blocks._blocks;
            let changed = false;
            for (const blockId in blocks) {
                const field = blocks[blockId].fields && blocks[blockId].fields.BROADCAST_OPTION;
                if (!field || !field.id) continue;
                const msg = target.lookupVariableById(field.id);
                if (msg && msg.type === Variable.BROADCAST_MESSAGE_TYPE && msg.name !== field.value) {
                    field.value = msg.name;
                    changed = true;
                }
            }
            if (changed) target.blocks.resetCache();
        });
    }

    /**
     * 结束一次装载对广播回收的推迟。只认自己那次装载的标记，被取代的旧装载不能清掉新装载的。
     * @param {object} loadToken deserializeProject 里那次装载的标记
     */
    _releaseBroadcastGC (loadToken) {
        if (this._broadcastGCDeferredToken === loadToken) {
            this._broadcastGCDeferredToken = null;
        }
    }

    /**
     * 入口场景装好之后，把其它场景反序列化成休眠 target，最后建立场景记录。
     * 每个场景单独校验、单独 try/catch：一个坏场景不该让整个作品打不开。
     * 必须在 deserializeProject 的 promise resolve 之前完成，PROJECT_LOADED 才意味着所有场景都在。
     * @param {object} projectJSON 作品 JSON
     * @param {?Array.<object>} scenesJson 顶层 scenes；老作品和 sb2 是 null
     * @param {?JSZip} zip 资源所在的 sb3 包
     * @param {ImportedExtensionsInfo} extensions 扩展累加器（扩展已经装过，这里只是继续收集）
     * @param {number} _projectProcessingUniqueId 本次装载的 id，用来发现自己已被新的装载取代
     * @param {object} loadToken 本次装载推迟广播回收的标记，场景记录建立前解除
     * @returns {Promise} 场景记录建立后 resolve
     */
    async _deserializeScenes (projectJSON, scenesJson, zip, extensions, _projectProcessingUniqueId, loadToken) {
        const runtime = this.runtime;
        const superseded = () =>
            Boolean(_projectProcessingUniqueId) && this._projectProcessingUniqueId !== _projectProcessingUniqueId;
        const discard = targets => targets.forEach(target => {
            try {
                target.dispose();
            } catch (error) {
                log.warn('failed to dispose a dormant target', error);
            }
        });
        const dormantScenes = [];
        try {
            if (scenesJson) {
                const entryStage = runtime.getTargetForStage();
                const sharedStageVariables = entryStage ? entryStage.variables : null;
                /*
                 * 场景私有变量的 id。新格式（version 2）里每个场景的舞台 JSON 带着它自己
                 * 那一份，**不能并进共享表** —— 并进去等于让第一个读到的场景独占它，别的
                 * 场景那一份值当场丢掉。老格式（version 1）的非入口舞台写的是空表，值在
                 * gandi.sceneVars.values 里，由 SceneManager.loadSceneVars 迁移。
                 */
                const savedSceneVars = (projectJSON.gandi && projectJSON.gandi.sceneVars) || null;
                const sceneVarIds = (savedSceneVars && Number(savedSceneVars.version) >= 2 &&
                    Array.isArray(savedSceneVars.ids)) ? new Set(savedSceneVars.ids) : null;
                for (const sceneJson of scenesJson) {
                    if (!sceneJson || typeof sceneJson !== 'object' || !Array.isArray(sceneJson.targets)) continue;
                    if (superseded()) break;
                    const label = typeof sceneJson.name === 'string' ? sceneJson.name : String(sceneJson.id);
                    let targets = null;
                    let sceneVariables = null;
                    try {
                        // 顶层校验不看 scenes 里的内容，手改坏的场景要在这里拦住；修得好的就用修好的那份
                        // （校验的是副本，不换回来的话修复白做，场景照样被跳过、下次保存就没了）
                        const [checked, , sceneRepairs] = await validateSceneTargets(sceneJson.targets);
                        if (sceneRepairs && sceneRepairs.length) {
                            sceneJson.targets = checked.targets;
                            if (Array.isArray(this._projectRepairs)) {
                                sceneRepairs.forEach(r => this._projectRepairs.push({path: `「${label}」${r.path}`, fix: r.fix}));
                            }
                        }
                        ({targets, sceneVariables} = await sb3Serializer.deserializeSceneTargets(
                            sceneJson.targets, runtime, zip, extensions,
                            {sharedStageVariables, sceneVarIds}));
                    } catch (error) {
                        log.warn(`场景「${label}」加载失败，已跳过`, error);
                        continue;
                    }
                    if (superseded()) {
                        discard(targets);
                        break;
                    }
                    // 与全局同名的局部变量改名为「角色名: 变量名」，和导入角色一致
                    targets.forEach(target => {
                        if (!target.isStage) target.fixUpVariableReferences();
                    });
                    dormantScenes.push({id: sceneJson.id, name: sceneJson.name, targets, sceneVariables,
                        monitors: Array.isArray(sceneJson.monitors) ? sceneJson.monitors : []});
                }
            }
            if (superseded()) {
                // 新的装载已经 clear 过运行时，这批 target 没有地方登记，只能就地释放
                dormantScenes.forEach(scene => discard(scene.targets));
                return;
            }
            // initAfterLoad 先登记场景再切换，切换时发的工作区更新已经看得到所有场景，可以照常回收了
            this._releaseBroadcastGC(loadToken);
            runtime.scenes.initAfterLoad({
                scenesJson,
                entryScene: projectJSON.entryScene,
                currentScene: projectJSON.currentScene,
                dormantScenes,
                sceneVars: (projectJSON.gandi && projectJSON.gandi.sceneVars) || null
            });
            dormantScenes.forEach(scene => {
                scene.monitors.forEach(monitorData => {
                    try {
                        sb3Serializer.deserializeMonitor(monitorData, runtime, scene.targets, extensions);
                    } catch (error) {
                        log.warn(`场景「${scene.name}」的监视器加载失败，已跳过`, error);
                    }
                });
            });
            // 装载期间跳过的那次回收补上（没有切换场景时不会有别的工作区更新来做这件事）
            if (this._broadcastGCPending && this.editingTarget) {
                this.emitWorkspaceUpdate();
            }
        } finally {
            this._releaseBroadcastGC(loadToken);
        }
    }

    /**
     * Install `deserialize` results: zero or more targets after the extensions (if any) used by those targets.
     * @param {Array.<Target>} targets - the targets to be installed
     * @param {ImportedExtensionsInfo} extensions - metadata about extensions used by these targets
     * @param {Gandi} gandiObject - the gandi Object to be merged
     * @param {boolean} wholeProject - set to true if installing a whole project, as opposed to a single sprite.
     * @param {number} _projectProcessingUniqueId 加载project的Id
     * @param {boolean} isRemoteOperation - set to true if this is a remote operation
     * @returns {Promise<{addedTargets:Target[], addedGandiObject:Gandi}>} resolved once targets and Gandi object have been installed
     */
    async installTargets (
        targets,
        extensions,
        gandiObject,
        wholeProject,
        _projectProcessingUniqueId,
        isRemoteOperation,
        options,
    ) {
        await this.extensionManager.allAsyncExtensionsLoaded();
        options?.signal?.throwIfAborted?.();
        options?.commitGuard?.();
        let addedGandiObject = options?.commitGuard ? null : this.runtime.gandi.merge(gandiObject);
        // Gandi 官方扩展的目录（扩展服务）只在作品真用到了裸 id 的官方扩展时才去拉，而且拉不到
        // 也不拦着作品：那些扩展会走下面逐个失败、集中报告的路。没用扩展的作品不碰网络。
        // 放在 merge 之后：作品自带的野扩展（wildExtensions）在 gandi 对象里，得先合进来才知道
        // 哪些 id 不需要目录。
        if (options && options.prepareExtensions) {
            await options.prepareExtensions([...extensions.extensionIDs]);
        } else if (this.extensionManager.needsGandiExtensionServices(extensions)) {
            await this.extensionManager.ensureGandiExtensionServices();
        }
        options?.signal?.throwIfAborted?.();
        const extensionPromises = [];
        // 可选的确认非官方扩展安装回调
        // 在加载扩展前，收集即将加载的非官方扩展信息并等待确认
        const confirmExtensionsCallBack = options?.confirmExtensionsCallBack;
        if (confirmExtensionsCallBack) {
            /**
             * @type {[{id: string; url?: string}]}
             */
            const extInfo = [];
            extensions.extensionIDs.forEach(extensionID => {
                // 跳过已加载
                if (this.extensionManager.isExtensionLoaded(extensionID)) return;
                // 跳过 builtin
                if (this.extensionManager.isBuiltinExtension(extensionID)) return;
                // 检查是否记录了URL
                let url = extensions.extensionURLs.get(extensionID);
                if (!url) {
                    // 检查 wildExtensions 是否有记录
                    url = this.runtime.gandi?.wildExtensions?.[extensionID]?.url;
                }
                // 记录了 URL
                if (url) {
                    extInfo.push({id: extensionID, url});
                    return;
                }
                // 跳过官方扩展
                if (this.extensionManager._officialExtensionInfo[extensionID]) return;
                // 剩余情况 - 非官方扩展ID
                extInfo.push({id: extensionID});
            });
            if (extInfo.length > 0) {
                // 等待确认
                await confirmExtensionsCallBack(extInfo);
                options?.signal?.throwIfAborted?.();
            }
        }
        /*
         * An extension that will not load is not a reason to refuse the
         * project.
         *
         * These promises used to go straight into a Promise.all, so one
         * extension out of forty -- gone from its host, throwing on a browser
         * it did not expect, reaching for an editor internal that is not there
         * -- rejected the lot. No sprites, no costumes, no scripts: the whole
         * project simply would not open, and what the user was told was
         * whatever the extension happened to throw.
         *
         * So each one is caught. What loaded, loaded; the blocks belonging to
         * anything that did not are left in the project untouched -- they are
         * still in the file and still saved back -- and the failures are
         * announced together, once, for the editor to show.
         */
        const failedExtensions = [];
        extensions.extensionIDs.forEach(extensionID => {
            if (!this.extensionManager.isExtensionLoaded(extensionID)) {
                let extensionURL = extensionID;
                if (!this.extensionManager.isBuiltinExtension(extensionID) && extensions.extensionURLs.get(extensionID)) {
                    extensionURL = extensions.extensionURLs.get(extensionID);
                }
                extensionPromises.push(
                    this.extensionManager.loadExtensionURL(extensionURL, false, {guard: options?.commitGuard, signal: options?.signal})
                        .catch(error => {
                            log.warn(`extension failed to load: ${extensionID}`, error);
                            failedExtensions.push({
                                id: extensionID,
                                url: extensionURL === extensionID ? null : extensionURL,
                                message: (error && error.message) || String(error)
                            });
                        })
                );
            }
        });

        targets = targets.filter(target => !!target);

        if (
            _projectProcessingUniqueId &&
            this._projectProcessingUniqueId !== _projectProcessingUniqueId
        ) {
            return Promise.resolve();
        }

        return Promise.all(extensionPromises).then(() => {
            options?.signal?.throwIfAborted?.();
            if (_projectProcessingUniqueId && this._projectProcessingUniqueId !== _projectProcessingUniqueId) return;
            options?.commitGuard?.();
            if (failedExtensions.length > 0) {
                // Once, with all of them, rather than one event per failure:
                // a project that has lost its extension host loses every
                // extension at the same moment, and forty separate notices
                // tell the user nothing forty times.
                this.runtime.emit('EXTENSIONS_FAILED_TO_LOAD', failedExtensions);
            }
            const commitTargets = () => {
            if (options?.commitGuard) addedGandiObject = this.runtime.gandi.merge(gandiObject);
            const addedTargets = targets.map(target => {
                this.runtime.addTarget(target);
                if (target._agentDetachedLayer) {
                    target.initAudio();
                    target.initDrawable(target._agentDetachedLayer);
                    delete target._agentDetachedLayer;
                    this.runtime.fireTargetWasCreated(target);
                    this.runtime.collisionIndex?.onCloneAdded(target.sprite);
                }
                /** @type RenderedTarget */ target.updateAllDrawableProperties();
                // Ensure unique sprite name
                if (target.isSprite()) {
                    // Do not send the 'name changed' event here
                    // because the target has not completed installation yet.
                    this.renameSprite(target.id, target.getName(), false);
                }

                if (options?.extractProperties?.shouldMarkLockDeleteAbility){
                    target.extractProperties.lockDeleteAbility = true;
                }

                return target;
            });
            // Sort the executable targets by layerOrder.
            // Remove layerOrder property after use.
            this.runtime.executableTargets.sort(
                (a, b) => a.layerOrder - b.layerOrder
            );
            targets.forEach(target => {
                delete target.layerOrder;
            });

            if (!isRemoteOperation) {
                // Select the first target for editing, e.g., the first sprite.
                if (wholeProject && targets.length > 1) {
                    this.editingTarget = targets[1];
                } else {
                    this.editingTarget = targets[0];
                }
            }

            if (!wholeProject) {
                this.editingTarget.fixUpVariableReferences();
            }

            if (wholeProject) {
                // 原版增强只有作品明说了才开，换作品先复位（配置注释里没有这一项就是关）
                this.runtime.setEnhancedBlocks(false);
                if (options?.playback) {
                    this.runtime.applyReleaseOptions(options.playback);
                } else {
                    this.runtime.parseProjectOptions();
                }
                // 角色自己存的档 + 文件夹那一层，合成每个角色此刻的补帧模式
                this.runtime.applyInterpolationConfig();
                // gandi.stage 里带的舞台尺寸（sb3.js deserialize 记的）
                const stored = this.runtime.projectStageSize;
                this.runtime.projectStageSize = null;
                if (stored && (stored.width !== this.runtime.stageWidth || stored.height !== this.runtime.stageHeight)) {
                    this.runtime.setStageSize(stored.width, stored.height);
                }
                // 作品自己说了尺寸就别再猜（编辑器那边会按背景比例猜 2.0 作品的屏幕比例）
                this.runtime.stageSizeFromProject = !!stored || !!options?.playback ||
                    !!this.runtime.findProjectOptionsComment();
            }

            if (options?.beforeCommitReceipt) options.beforeCommitReceipt(addedTargets);
            // Update the VM user's knowledge of targets and blocks on the workspace.
            if (!isRemoteOperation) {
                this.emitTargetsUpdate(false /* Don't emit project change */);
                this.emitWorkspaceUpdate();
            }
            if (!isRemoteOperation) {
                this.runtime.setEditingTarget(this.editingTarget);
            }
            this.runtime.ioDevices.cloud.setStage(
                this.runtime.getTargetForStage()
            );
            // Facilitating subsequent operations to update these targets.
            return {addedTargets, addedGandiObject};
            };
            return require('./util/guarded-commit')(this, options?.commitGuard, commitTargets,
                result => result.addedTargets[0]?.id);
        });
    }

    /**
     * Add a sprite, this could be .sprite2 or .sprite3. Unpack and validate
     * such a file first.
     * @param {string | object} input A json string, object, or ArrayBuffer representing the project to load.
     * @param {?string} isRemoteOperation - set to true if this is a remote operation
     * @param {{defaultFolders?: boolean}} [options] defaultFolders：新建的角色，有造型 / 声音的那一类建默认文件夹并放进去，
     *     没有的那一类等第一次加进来时再建
     * @return {!Promise} Promise that resolves after targets are installed.
     */
    addSprite (input, isRemoteOperation, options = {}) {
        options.commitGuard?.();
        const errorPrefix = 'Sprite Upload Error:';
        if (
            typeof input === 'object' &&
            !(input instanceof ArrayBuffer) &&
            !ArrayBuffer.isView(input)
        ) {
            // If the input is an object and not any ArrayBuffer
            // or an ArrayBuffer view (this includes all typed arrays and DataViews)
            // turn the object into a JSON string, because we suspect
            // this is a project.json as an object
            // validate expects a string or buffer as input
            // TODO not sure if we need to check that it also isn't a data view
            input = JSON.stringify(input);
        }
        // 同 loadProject：零造型的角色 JSON 先补占位造型再校验
        input = padEmptyCostumesInText(input);

        // The second argument of true below indicates to the parser/validator
        // that the given input should be treated as a single sprite and not
        // an entire project
        const validationPromise = validateProjectInput(input, true);

        // 资源库：.sprite3 里随角色带来的条目（gandi.library.entries）要在库第一次重建之前交给 adoptSprite，
        // 否则 installTargets 里 addTarget 排下的重建会先按用法名新建条目，随角色来的名字、文件夹、id 就丢了。
        // 所以导入期间开一个装载窗口（重建与 LIBRARY_UPDATE 都推迟到 finishLoad）；已经在装作品或另一个导入
        // 正拿着窗口时不再开（窗口是人家的），但 adoptSprite 照样要跑：同时拖进两个 .sprite3，第二个不能丢掉带来的名字
        const library = this.runtime.library;
        let carriedLibrary = null;
        let libraryHeld = false;
        let libraryGeneration = -1;
        const releaseLibrary = () => {
            if (!libraryHeld) return;
            libraryHeld = false;
            // 等待期间换了作品：窗口已经被新装载接管
            if (library.generation === libraryGeneration) library.finishLoad();
        };

        // 这次给了默认文件夹的那几个角色：只有它们的造型 / 声音要归进去
        const fresh = new Set();
        // 新建角色的造型、声音归进默认文件夹（名字不动，只设 folder）。必须在库接管 / 重建**之后**做：
        // 库按用法的 folder 当条目的初始文件夹，先设会把「造型」「声音」两个文件夹带进资源库
        const placeDefaultAssets = targets => {
            const [costumeDir, soundDir] = DEFAULT_FOLDERS;
            targets.forEach(target => {
                if (!target.isSprite() || !fresh.has(target)) return;
                if (target.sprite.folders.includes(costumeDir)) {
                    // 引擎存档里逐造型的数据按全名（文件夹//名字）存，造型进了文件夹键要跟着改
                    const renamed = [];
                    target.sprite.costumes.forEach((costume, idx) => {
                        if (costume.folder) return;
                        const before = pathNameOf(costume);
                        if (target.setCostumeFolder(idx, costumeDir)) renamed.push([before, pathNameOf(costume)]);
                    });
                    rekeyEngineCostumes(target.extensionStorage && target.extensionStorage[ENGINE_STORE_KEY], renamed);
                }
                if (target.sprite.folders.includes(soundDir)) {
                    target.sprite.sounds.forEach((sound, idx) => {
                        if (!sound.folder) target.setSoundFolder(idx, soundDir);
                    });
                }
            });
        };
        const installOptions = {...options, beforeCommitReceipt: targets => {
            // 新建的角色（不是导入作品 / 角色文件）：有造型就建「造型」、有声音才建「声音」，没有的那一类记成
            // 「等第一次用到再建」，不摆一个空文件夹在那儿。角色自己带了文件夹清单的（别的编辑器导出的）保持它自己的
            if (options.defaultFolders) {
                targets.forEach(target => {
                    if (!target.isSprite() || target.sprite.folders.length !== 0) return;
                    const have = [target.sprite.costumes.length > 0, target.sprite.sounds.length > 0];
                    target.sprite.folders = DEFAULT_FOLDERS.filter((dir, which) => have[which]);
                    target.sprite.autoFolders = AUTO_FOLDER_KINDS.filter((kind, which) => !have[which]);
                    fresh.add(target);
                });
            }
            if (options.commitGuard && library && !library.disabled && library.generation === libraryGeneration) {
                library.adoptSprite(targets, carriedLibrary);
                releaseLibrary();
            }
            if (options.defaultFolders && options.commitGuard) placeDefaultAssets(targets);
            options.beforeCommitReceipt?.(targets);
        }};
        return validationPromise
            .then(validatedInput => {
                options.commitGuard?.();
                const projectVersion = validatedInput[0].projectVersion;
                if (library && !library.disabled) {
                    const carried = projectVersion === 3 ? validatedInput[0].gandi : null;
                    carriedLibrary = carried && typeof carried === 'object' ? carried.library || null : null;
                    libraryGeneration = library.generation;
                    if (!library.loading) {
                        library.beginLoad();
                        libraryHeld = true;
                    }
                }
                if (projectVersion === 2) {
                    return this._addSprite2(
                        validatedInput[0],
                        validatedInput[1], isRemoteOperation, installOptions
                    );
                }
                if (projectVersion === 3) {
                    return this._addSprite3(
                        validatedInput[0],
                        validatedInput[1], isRemoteOperation, installOptions
                    );
                }
                return Promise.reject(
                    `${errorPrefix} Unable to verify sprite version.`
                );
            })
            .then(({addedTargets: targets, addedGandiObject}) => {
                for (let index = 0; index < targets.length; index++) {
                    /** @type RenderedTarget */
                    const target = targets[index];
                    // Ensure unique costume name
                    target.sprite.costumes.forEach((costume, idx) => {
                        target.renameCostume(idx, costume.name, false);
                    });
                    // Ensure unique sound name
                    target.sprite.sounds.forEach((sound, idx) => {
                        target.renameSound(idx, sound.name, false);
                    });
                    // target.extractProperties.canDelete = false;
                }

                // 新角色的用法接上条目：本作品已有同 id 同 md5 的沿用，同 md5 的改写，都没有才按带来的名字 / 文件夹新建。
                // gandi.merge 会丢掉 library 键，所以条目表是从校验后的 JSON 里直接拿的
                if (!options.commitGuard && library && !library.disabled && library.generation === libraryGeneration) {
                    library.adoptSprite(targets, carriedLibrary);
                }
                releaseLibrary();
                if (options.defaultFolders && !options.commitGuard) {
                    placeDefaultAssets(targets);
                    this.emitTargetsUpdate(false);
                }

                if (!isRemoteOperation) {
                    if (addedGandiObject) {
                        if (typeof addedGandiObject.wildExtensions === 'object') {
                            for (const [id, {url}] of Object.entries(addedGandiObject.wildExtensions)) {
                                this.runtime.gandi.addWildExtension({id, url});
                            }
                        }
                        if (Array.isArray(addedGandiObject.assets)) {
                            addedGandiObject.assets.forEach(obj => {
                                if (this.runtime.gandi.addAsset(obj)) {
                                    this.runtime.emitGandiAssetsUpdate({type: 'add', data: obj});
                                }
                            });
                        }
                    }
                    if (targets) {
                        targets.forEach(target => {
                            this.emit('ADD_SPRITE', target.id);
                        });
                    }
                }
                this.runtime.emitProjectChanged();
            })
            .catch(error => {
                releaseLibrary();
                // Intentionally rejecting here (want errors to be handled by caller)
                if (Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                    return Promise.reject(JSON.stringify(error));
                }
                // TODO: reject with an Error (possible breaking API change!)
                // eslint-disable-next-line prefer-promise-reject-errors
                return Promise.reject(`${errorPrefix} ${error}`);
            });
    }

    /**
     * Add a single sprite from the "Sprite2" (i.e., SB2 sprite) format.
     * @param {object} sprite Object representing 2.0 sprite to be added.
     * @param {?ArrayBuffer} zip Optional zip of assets being referenced by json
     * @param {?boolean} isRemoteOperation Whether to change editing target
     * @returns {Promise} Promise that resolves after the sprite is added
     */
    _addSprite2 (sprite, zip, isRemoteOperation, options = {}) {
        // Validate & parse

        const sb2 = require('./serialization/sb2');
        return sb2
            .deserialize(sprite, this.runtime, true, zip)
            .then(({targets, extensions, gandi}) =>
                this.installTargets(targets, extensions, gandi, false, null, isRemoteOperation, options));
    }

    /**
     * Add a single sb3 sprite.
     * @param {object} sprite Object rperesenting 3.0 sprite to be added.
     * @param {?ArrayBuffer} zip Optional zip of assets being referenced by target json
     * @param {?boolean} isRemoteOperation Whether to change editing target
     * @returns {Promise} Promise that resolves after the sprite is added
     */
    _addSprite3 (sprite, zip, isRemoteOperation, options = {}) {
        // Validate & parse
        const sb3 = require('./serialization/sb3');
        return sb3
            .deserialize(sprite, this.runtime, zip, true, {guard: options.commitGuard, detached: !!options.commitGuard})
            .then(({targets, extensions, gandi}) =>
                this.installTargets(targets, extensions, gandi, false, null, isRemoteOperation, options)
            );
    }

    /**
     * 协作：按记录把一个造型装好（取字节、建皮肤），但不放进任何角色 —— 放在哪、放第几个、
     * 换掉谁由同步引擎决定。
     * @param {object} record 造型记录 {name, assetId, md5ext, dataFormat, rotationCenterX/Y, bitmapResolution}
     * @param {string} id 造型 id（各端一致）
     * @returns {Promise<object>} 装好的造型对象
     */
    loadCostumeRecord (record, id) {
        const costume = {
            id,
            name: record.name,
            assetId: record.assetId,
            md5: record.md5ext,
            dataFormat: record.dataFormat,
            rotationCenterX: record.rotationCenterX,
            rotationCenterY: record.rotationCenterY,
            bitmapResolution: record.bitmapResolution || 1
        };
        // 资源库条目的身份跟着走（见 loadSoundRecord）
        if (typeof record.libraryId === 'string') costume.libraryId = record.libraryId;
        if (record.solid) costume.solid = record.solid;
        return loadCostume(record.md5ext, costume, this.runtime, 3).then(() => costume);
    }

    /**
     * 协作：同 loadCostumeRecord，声音。
     * @param {object} target 放进哪个角色的声音库（解码后的 player 挂在角色的 soundBank 上）
     * @param {object} record 声音记录 {name, assetId, md5ext, dataFormat, rate, sampleCount, format}
     * @param {string} id 声音 id
     * @returns {Promise<object>} 装好的声音对象
     */
    loadSoundRecord (target, record, id) {
        const sound = {
            id,
            name: record.name,
            assetId: record.assetId,
            md5: record.md5ext,
            dataFormat: record.dataFormat,
            format: record.format,
            rate: record.rate,
            sampleCount: record.sampleCount
        };
        /*
         * 资源库条目的身份跟着走：记录里带着它就挂回同一个条目。不挂的话每换一次音频（别人在声音
         * 编辑器里改曲子，每次存回都换一份 md5），资源库都按新 md5 新建一个条目，旧的变成未使用，
         * 越积越多。
         */
        if (typeof record.libraryId === 'string') sound.libraryId = record.libraryId;
        return loadSound(sound, this.runtime, target.sprite.soundBank).then(() => sound);
    }

    /**
     * Add a costume to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @param {string} target - the target to add to.
     * @param {?int} index Index at which to add costume
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostumeFromRemote (md5ext, costumeObject, target, index) {
        if (target) {
            return loadCostume(
                md5ext,
                costumeObject,
                this.runtime,
                3
            ).then(() => {
                target.addCostume(costumeObject, index, true);
                target.setCostume(target.getCostumes().length - 1);
                this.runtime.emitProjectChanged();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        return Promise.reject();
    }

    /**
     * Add a costume to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @property {int} skinId - the ID of the costume's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the costume's origin.
     * @property {number} rotationCenterY - the Y component of the costume's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap costume.
     * @param {string} optTargetId - the id of the target to add to, if not the editing target.
     * @param {string} optVersion - if this is 2, load costume as sb2, otherwise load costume as sb3.
     * @param {boolean} isRemoteOperation Whether this is a remote operation.
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostume (md5ext, costumeObject, optTargetId, optVersion, isRemoteOperation, options = {}) {
        options.commitGuard?.();
        const target = optTargetId ?
            this._anyTarget(optTargetId) :
            this.editingTarget;
        if (target) {
            return loadCostume(
                md5ext,
                costumeObject,
                this.runtime,
                optVersion
            ).then(() => {
                options.commitGuard?.();
                const dir = costumeObject.folder === undefined && !isRemoteOperation ? this._defaultAssetFolder(target, 0) : '';
                target.addCostume(costumeObject, null, isRemoteOperation, options.origin || 'editor', options.commitGuard, dir);
                if (dir) this._placeInDefaultFolder(target, target.getCostumeIndexById(costumeObject.id), dir, 0);
                target.setCostume(target.getCostumeIndexById(costumeObject.id));
                this.runtime.emitProjectChanged();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        // TODO: reject with an Error (possible breaking API change!)
        // eslint-disable-next-line prefer-promise-reject-errors
        return Promise.reject();
    }

    /**
     * 往角色 / 舞台里新加的造型 / 声音没说放哪个文件夹时的默认落点：清单里还留着默认文件夹（角色是
     * 「造型」/「声音」，舞台是「背景」/「声音」）就放进去，用户删掉了就返回空串（放根下）。
     * 调用方明确要放根下的写 `folder: ''`。旧作品和导入的 sb3 清单里没有这两个名字，所以不受影响。
     * @param {RenderedTarget} target 角色或舞台
     * @param {number} which 默认文件夹里的下标：0 造型 / 背景，1 声音
     * @returns {string} 文件夹路径或空串
     */
    _defaultAssetFolder (target, which) {
        const sprite = target.sprite;
        if (!sprite || !Array.isArray(sprite.folders)) return '';
        const dir = defaultFoldersOf(target)[which];
        // 这个名字的文件夹还在就放进去；不在的话，只有「还没建过」（autoFolders 里记着）才建，
        // 用户删掉 / 改名 / 挪走过的、旧作品和导入的文件都没有这个记号，放根下。真正建是在 _placeInDefaultFolder 里
        const pending = Array.isArray(sprite.autoFolders) && sprite.autoFolders.includes(AUTO_FOLDER_KINDS[which]);
        if (!sprite.folders.includes(dir) && !pending) return '';
        // 舞台的文件夹同时装角色：已经放了角色的文件夹不收舞台自己的背景 / 声音（见 gandi-gui 的 vm/tree canHold）
        if (target.isStage && this._stageFolderHasSprites(target, dir)) return '';
        return dir;
    }

    /**
     * 舞台的某个顶层文件夹里（含子孙层）有没有角色。
     * @param {RenderedTarget} stage 舞台
     * @param {string} dir 顶层文件夹名
     * @returns {boolean} 有角色
     */
    _stageFolderHasSprites (stage, dir) {
        const scenes = this.runtime.scenes;
        const peers = scenes && typeof scenes.peerTargets === 'function' ? scenes.peerTargets(stage) : this.runtime.targets;
        return (peers || []).some(peer => {
            if (!peer || peer.isStage || peer.isOriginal === false) return false;
            const folder = (peer.sprite && peer.sprite.folder) || '';
            return folder === dir || folder.startsWith(`${dir}/`);
        });
    }

    /**
     * 「等第一次用到再建」的记号改了（或者清单跟着一起改了）：写回去并通知。
     * @param {RenderedTarget} target 角色或舞台
     * @param {Array.<string>} kinds 还没建的种类
     * @param {?Array.<string>} folders 同时换掉的文件夹清单；不换就不给
     */
    _setAutoFolders (target, kinds, folders) {
        const sprite = target.sprite;
        const props = {autoFolders: normalizeAutoFolders(kinds)};
        sprite.autoFolders = props.autoFolders;
        if (folders) {
            sprite.folders = normalizeFolders(folders);
            props.folders = sprite.folders;
        }
        this.runtime.emitTargetSimplePropertyChanged([[target.originalTargetId || target.id, props]]);
    }

    /**
     * 「等第一次用到再建」的清单整份换掉（协作落地、编辑器里撤销用）。
     * @param {string} targetId 角色或舞台的 id
     * @param {Array.<string>} kinds 'costume' / 'sound'
     * @returns {boolean} 有没有改
     */
    setTargetAutoFolders (targetId, kinds) {
        const target = this._anyTarget(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        }
        const next = normalizeAutoFolders(kinds);
        const current = normalizeAutoFolders(target.sprite.autoFolders);
        if (next.length === current.length && next.every((kind, index) => kind === current[index])) return false;
        this._setAutoFolders(target, next, null);
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * 刚加进来的造型 / 声音挪进默认文件夹。先让资源库重建一次再设：库按用法的 folder 当条目的初始文件夹，
     * 先设会把「造型」「声音」带进资源库的文件夹。
     * 默认文件夹还没建过的（autoFolders 里记着）在这里建出来，记号同时拿掉：之后用户再删它，就不会又冒出来。
     * @param {RenderedTarget} target 角色或舞台
     * @param {number} index 下标
     * @param {string} dir 文件夹
     * @param {number} which 0 造型 / 背景，1 声音
     */
    _placeInDefaultFolder (target, index, dir, which) {
        if (index < 0) return;
        const sprite = target.sprite;
        const kind = AUTO_FOLDER_KINDS[which];
        const pending = normalizeAutoFolders(sprite.autoFolders);
        const missing = !sprite.folders.includes(dir);
        if (missing || pending.includes(kind)) {
            this._setAutoFolders(target, pending.filter(one => one !== kind), missing ? sprite.folders.concat(dir) : null);
        }
        if (this.runtime.library && !this.runtime.library.disabled) this.runtime.library.flushNow();
        if (which === 0) target.setCostumeFolder(index, dir);
        else target.setSoundFolder(index, dir);
    }

    /**
     * Add a costume loaded from the library to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @property {int} skinId - the ID of the costume's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the costume's origin.
     * @property {number} rotationCenterY - the Y component of the costume's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap costume.
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostumeFromLibrary (md5ext, costumeObject) {
        // TODO: reject with an Error (possible breaking API change!)
        // eslint-disable-next-line prefer-promise-reject-errors
        if (!this.editingTarget) return Promise.reject();
        return this.addCostume(
            md5ext,
            costumeObject,
            this.editingTarget.id,
            2 /* optVersion */
        );
    }

    /**
     * Duplicate the costume at the given index. Add it at that index + 1.
     * @param {!int} costumeIndex Index of costume to duplicate
     * @returns {?Promise} - a promise that resolves when the costume has been decoded and added
     */
    duplicateCostume (costumeIndex) {
        const originalCostume = this.editingTarget.getCostumes()[costumeIndex];
        const clone = Object.assign({}, originalCostume);
        clone.id = generateUid();
        // 副本的名字取显示名（老造型 `A//1` 的副本是 `1`，folder 仍是 A）：Gandi 3 自己产生的名字不带 `//`
        clone.name = displayNameOf(clone.name);
        const md5ext = `${clone.assetId}.${clone.dataFormat}`;
        return loadCostume(md5ext, clone, this.runtime).then(() => {
            clone.id = generateUid();
            this.editingTarget.addCostume(clone, costumeIndex + 1);
            // 复制出来的是独立副本：用户复制造型多半是为了改，共用会让下次画板保存多问一句
            this.runtime.library.forkUse(this.editingTarget.id, 'costume', clone.id);
            this.editingTarget.setCostume(costumeIndex + 1);
            this.emitTargetsUpdate();
        });
    }

    /**
     * Duplicate the sound at the given index. Add it at that index + 1.
     * @param {!int} soundIndex Index of sound to duplicate
     * @returns {?Promise} - a promise that resolves when the sound has been decoded and added
     */
    duplicateSound (soundIndex) {
        const originalSound = this.editingTarget.getSounds()[soundIndex];
        const clone = Object.assign({}, originalSound);
        clone.id = generateUid();
        clone.name = displayNameOf(clone.name);
        return loadSound(
            clone,
            this.runtime,
            this.editingTarget.sprite.soundBank
        ).then(() => {
            const target = this.editingTarget;
            const index = soundIndex + 1;
            target.addSound(clone, index);
            // 同 duplicateCostume：副本独立
            this.runtime.library.forkUse(target.id, 'sound', clone.id);

            this.runtime.emitTargetSoundsChanged(
                target.originalTargetId, ['add', clone.id, Object.assign({}, clone, {origin: 'editor'})]
            );
            this.emitTargetsUpdate();
        });
    }

    /**
     * Rename a costume on the current editing target.
     * @param {int} costumeIndex - the index of the costume to be renamed.
     * @param {string} newName - the desired new name of the costume (will be modified if already in use).
     */
    renameCostume (costumeIndex, newName) {
        this.editingTarget.renameCostume(costumeIndex, newName);
        this.emitTargetsUpdate();
    }

    /**
     * Delete a costume from the current editing target.
     * @param {int} costumeIndex - the index of the costume to be removed.
     * @return {?function} A function to restore the deleted costume, or null,
     * if no costume was deleted.
     */
    deleteCostume (costumeIndex) {
        const deletedCostume = this.editingTarget.deleteCostume(costumeIndex);
        if (deletedCostume) {
            const target = this.editingTarget;
            this.runtime.emitProjectChanged();
            return () => {
                target.addCostume(deletedCostume);
                // 中间条目可能被「清理未使用」删掉、皮肤可能已不在：让资源库接回去
                this.runtime.library.reviveItem(target, deletedCostume, 'costume');
                this.emitTargetsUpdate();
            };
        }
        return null;
    }

    /**
     * Add a sound to the current editing target.
     * @param {!object} soundObject Object representing the sound.
     * @param {string} optTargetId - the id of the target to add to, if not the editing target.
     * @returns {?Promise} - a promise that resolves when the sound has been decoded and added
     */
    addSound (soundObject, optTargetId, options = {}) {
        options.commitGuard?.();
        const target = optTargetId ?
            this._anyTarget(optTargetId) :
            this.editingTarget;
        if (target) {
            return loadSound(
                soundObject,
                this.runtime,
                target.sprite.soundBank
            ).then(() => {
                options.commitGuard?.();
                const dir = soundObject.folder === undefined && options.origin !== 'remote' ?
                    this._defaultAssetFolder(target, 1) : '';
                target.addSound(soundObject, null, dir);
                options.commitGuard?.committed(soundObject.id);
                if (dir) this._placeInDefaultFolder(target, target.sprite.sounds.indexOf(soundObject), dir, 1);
                this.runtime.emitTargetSoundsChanged(target.originalTargetId,
                    ['add', soundObject.id, Object.assign({}, soundObject, {origin: 'editor'})]);
                this.emitTargetsUpdate();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        return Promise.reject(new Error(`No target with ID: ${optTargetId}`));
    }

    /**
     * Rename a sound on the current editing target.
     * @param {int} soundIndex - the index of the sound to be renamed.
     * @param {string} newName - the desired new name of the sound (will be modified if already in use).
     */
    renameSound (soundIndex, newName) {
        this.editingTarget.renameSound(soundIndex, newName);
        this.emitTargetsUpdate();
    }

    /**
     * Get a sound buffer from the audio engine.
     * @param {int} soundIndex - the index of the sound to be got.
     * @return {AudioBuffer} the sound's audio buffer.
     */
    getSoundBuffer (soundIndex) {
        const id = this.editingTarget.sprite.sounds[soundIndex].soundId;
        if (id && this.runtime && this.runtime.audioEngine) {
            return this.editingTarget.sprite.soundBank.getSoundPlayer(id)
                .buffer;
        }
        return null;
    }

    /**
     * Sets a configuration property in the Gandi runtime.
     *
     * @param {string} key - The key of the configuration property to set.
     * @param value - The value to set for the configuration property.
     */
    setGandiConfigProperty (key, value) {
        this.runtime.gandi.setConfig(key, value);
    }

    /**
     * Gets a configuration property from the Gandi runtime.
     *
     * @param {string}  key - The key of the configuration property to retrieve.
     * @returns The value of the configuration property.
     */
    getGandiConfigProperty (key) {
        return this.runtime.gandi.getConfig(key);
    }

    getMonitoredKeys () {
        return monitoredKeys(this.runtime.targets);
    }

    /**
     * Updates global procedure call mutations in the project.
     *
     * @param {string} oldProccode - The old procedure code to be replaced.
     * @param {string} newMutationText - The new mutation text to replace the old mutation.
     * @returns {void}
     */
    updateGlobalProcedureCallMutation (oldProccode, newMutationText) {
        const targets = this.runtime.targets.filter(t => t.isOriginal);
        const newMutation = mutationAdapter(newMutationText);
        targets.forEach(target => {
            if (target !== this.editingTarget) {
                const targetId = target.id;
                const blocksIds = Object.keys(target.blocks._blocks);
                for (let index = 0; index < blocksIds.length; index++) {
                    const block = target.blocks._blocks[blocksIds[index]];
                    // A block may not exist, as there are operations to delete blocks below.
                    if (!block) continue;
                    // Including procedures_call, procedures_call_with_return
                    if (block.opcode.startsWith('procedures_call') && block.mutation.isglobal === 'true' && block.mutation.proccode === oldProccode) {
                        const oldArgIds = JSON.parse(block.mutation.argumentids);
                        block.mutation = newMutation;
                        this.runtime.emitTargetBlocksChanged(targetId, ['update', {[block.id]: {mutation: newMutation}}]);
                        const newArgIds = JSON.parse(block.mutation.argumentids);
                        Object.keys(block.inputs).forEach(key => {
                            if (!newArgIds.includes(key)) {
                                // If it's null, the block in this input moved away.
                                if (block.inputs[key].block !== null) {
                                    target.blocks.deleteBlock(block.inputs[key].block, {source: 'default'});
                                }
                                // Delete obscured shadow blocks.
                                if (block.inputs[key].shadow !== null &&
                                    block.inputs[key].shadow !== block.inputs[key].block) {
                                    target.blocks.deleteBlock(block.inputs[key].shadow, {source: 'default'});
                                }
                                delete block.inputs[key];
                                this.runtime.emitTargetBlocksChanged(targetId, ['deleteInput', {id: block.id, inputName: key}]);
                            }
                        });
                        const newArgTypes = block.mutation.proccode.match(/ %[b|s]/g) || [];
                        newArgIds.forEach((argId, idx) => {
                            // add new input block except boolean
                            if (!oldArgIds.includes(argId) && newArgTypes[idx] !== ' %b') {
                                const textBlockId = generateUid();
                                // Add new input block
                                const shadowBlock = {
                                    id: textBlockId,
                                    opcode: 'text',
                                    inputs: {},
                                    fields: {TEXT: {name: 'TEXT', value: ''}},
                                    next: null,
                                    parent: block.id,
                                    shadow: true,
                                    topLevel: true,
                                    x: 0,
                                    y: 0
                                };
                                target.blocks.createBlock(shadowBlock, 'default');
                                this.runtime.emitTargetBlocksChanged(targetId, ['add', [shadowBlock]]);
                                // Move the shadow block to parent
                                setTimeout(() => {
                                    target.blocks.moveBlock({
                                        id: textBlockId,
                                        oldCoordinate: {x: 0, y: 0},
                                        newParent: block.id,
                                        newInput: argId,
                                        targetId: targetId,
                                        source: 'default'
                                    });
                                }, 0);
                            }
                        });
                    }
                }
            }
        });
    }

    /**
     * 造型 / 声音编辑要找的角色：给了 id 就按 id 找（休眠场景的也认），否则是编辑目标。
     * 以前 updateSvg / updateBitmap 只从编辑目标取造型，targetId 形同虚设，画板每次保存都得换一次编辑目标。
     * @param {?string} targetId 角色 id
     * @returns {?RenderedTarget} 角色
     */
    _targetForAssetEdit (targetId) {
        if (!targetId) return this.editingTarget;
        return this.runtime.getTargetById(targetId) ||
            (this.runtime.scenes ? this.runtime.scenes.getTargetInAnyScene(targetId) : null);
    }

    /**
     * Update a sound buffer.
     * @param {int} soundIndex - the index of the sound to be updated.
     * @param {AudioBuffer} newBuffer - new audio buffer for the audio engine.
     * @param {ArrayBuffer} soundEncoding - the new (wav) encoded sound to be stored
     * @param {string} targetId - the id of the target to be updated.
     * @param {object} [options] {propagate, origin}：propagate 缺省 false = 条目还有别的用法就分叉
     */
    updateSoundBuffer (soundIndex, newBuffer, soundEncoding, targetId, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        }
        return this._updateSoundBuffer(target.sprite.sounds[soundIndex], newBuffer, soundEncoding, target, options);
    }

    /**
     * 按声音 id 更新，声音条被别的面板增删过也不会写错对象。
     * @param {string} targetId 角色 id
     * @param {string} soundId 声音 id
     * @param {AudioBuffer} newBuffer 新的音频缓冲
     * @param {ArrayBuffer} soundEncoding 新的 wav 字节
     * @param {object} [options] {propagate, origin}
     */
    updateSoundBufferById (targetId, soundId, newBuffer, soundEncoding, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const index = target.getSoundIndexById(soundId);
        if (index === -1) throw new Error('声音已被删除');
        return this._updateSoundBuffer(target.sprite.sounds[index], newBuffer, soundEncoding, target, options);
    }

    _updateSoundBuffer (sound, newBuffer, soundEncoding, target, options = {}) {
        options.commitGuard?.();
        const propagate = Boolean(options && options.propagate);
        const origin = (options && options.origin) || 'editor';
        if (sound && sound.broken) delete sound.broken;
        const id = sound ? sound.soundId : null;
        if (id && this.runtime && this.runtime.audioEngine && target.sprite.soundBank) {
            target.sprite.soundBank.getSoundPlayer(id).buffer =
                newBuffer;
        }
        // Update sound in runtime
        if (soundEncoding) {
            // Now that we updated the sound, the format should also be updated
            // so that the sound can eventually be decoded the right way.
            // Sounds that were formerly 'adpcm', but were updated in sound editor
            // will not get decoded by the audio engine correctly unless the format
            // is updated as below.
            sound.format = '';
            const storage = this.runtime.storage;
            sound.asset = storage.createAsset(
                storage.AssetType.Sound,
                storage.DataFormat.WAV,
                soundEncoding,
                null,
                true // generate md5
            );
            sound.assetId = sound.asset.assetId;
            sound.dataFormat = storage.DataFormat.WAV;
            sound.md5 = `${sound.assetId}.${sound.dataFormat}`;
            sound.sampleCount = newBuffer.length;
            sound.rate = newBuffer.sampleRate;
            // 只有真的写了新字节才通知资源库：soundEncoding 为空是 GUI 编码失败，没有内容可分叉或传播
            this.runtime.library.onContentChanged(target, sound, 'sound', {
                propagate,
                origin,
                content: {buffer: newBuffer}, committed: options.commitGuard?.committed
            });
        }
        this.runtime.emitTargetSoundsChanged(target.originalTargetId,
            ['update', sound.id, Object.assign({}, sound, {libraryId: sound.libraryId, origin})]);
        // If soundEncoding is null, it's because gui had a problem
        // encoding the updated sound. We don't want to store anything in this
        // case, and gui should have logged an error.

        this.emitTargetsUpdate();
    }

    /**
     * Delete a sound from the current editing target.
     * @param {int} soundIndex - the index of the sound to be removed.
     * @return {?Function} A function to restore the sound that was deleted,
     * or null, if no sound was deleted.
     */
    deleteSound (soundIndex) {
        const target = this.editingTarget;
        const deletedSound = this.editingTarget.deleteSound(soundIndex);
        if (deletedSound) {
            this.runtime.emitTargetSoundsChanged(target.originalTargetId,
                ['delete', deletedSound.id, {libraryId: deletedSound.libraryId, origin: 'editor'}]);

            this.runtime.emitProjectChanged();
            const restoreFun = () => {
                target.addSound(deletedSound);
                // 中间条目可能被「清理未使用」删掉：让资源库接回去
                this.runtime.library.reviveItem(target, deletedSound, 'sound');
                this.runtime.emitTargetSoundsChanged(target.originalTargetId,
                    ['add', deletedSound.id, Object.assign({}, deletedSound, {origin: 'editor'})]);
                this.emitTargetsUpdate();
            };
            return restoreFun;
        }
        return null;
    }

    /**
     * Get a string representation of the image from storage.
     * @param {int} costumeIndex - the index of the costume to be got.
     * @return {string} the costume's SVG string if it's SVG,
     *     a dataURI if it's a PNG or JPG, or null if it couldn't be found or decoded.
     */
    getCostume (costumeIndex) {
        const costume = this.editingTarget.getCostumes()[costumeIndex];
        const asset = costume && costume.asset;
        if (!asset || !this.runtime || !this.runtime.storage) return null;
        const format = asset.dataFormat;
        if (format === this.runtime.storage.DataFormat.SVG) {
            return asset.decodeText();
        } else if (
            format === this.runtime.storage.DataFormat.PNG ||
            format === this.runtime.storage.DataFormat.JPG
        ) {
            return asset.encodeDataURI();
        }
        log.error(`Unhandled format: ${asset.dataFormat}`);
        return null;
    }

    updateCostumeById (target, id, newCostume) {
        if (target) {
            loadCostume(
                newCostume.md5,
                newCostume,
                this.runtime,
            ).then(() => {
                const index = target.getCostumeIndexById(id);
                if (index !== -1) {
                    target.sprite.costumes.splice(index, 1, newCostume);
                    // 绕过了 addCostumeAt：远端对象带 libraryId 就按它，否则重建按 md5 绑
                    this.runtime.library.invalidate();
                    if (target.renderer) {
                        // 地图角色的本体显示的是地图，不换成造型
                        if (!target.tilemapState) {
                            target.renderer.updateDrawableSkinId(target.drawableID, newCostume.skinId);
                        }
                        target.emitVisualChange();
                        target.runtime.requestTargetsUpdate(target);
                    }
                    this.runtime.emitProjectChanged();
                    this.emitTargetsUpdate();
                }
            });
        }
    }

    updateSoundById (target, id, newSound) {
        if (target) {
            loadSound(
                newSound,
                this.runtime,
                target.sprite.soundBank
            ).then(() => {
                const index = target.getSoundIndexById(id);
                if (index !== -1) {
                    target.sprite.sounds.splice(index, 1, newSound);
                    this.runtime.library.invalidate();
                    this.runtime.emitProjectChanged();
                    this.emitTargetsUpdate();
                }
            });
        }
    }

    /**
     * TW: Get the raw binary data to use when exporting a costume to the user's local file system.
     * @param {Costume} costumeObject scratch-vm costume object
     * @returns {Uint8Array}
     */
    getExportedCostume (costumeObject) {
        return exportCostume(costumeObject);
    }

    /**
     * TW: Get a base64 string to use when exporting a costume to the user's local file system.
     * @param {Costume} costumeObject scratch-vm costume object
     * @returns {string} base64 string. Not a data: URI.
     */
    getExportedCostumeBase64 (costumeObject) {
        const binaryData = this.getExportedCostume(costumeObject);
        return Base64Util.uint8ArrayToBase64(binaryData);
    }

    /**
     * Update a costume with the given bitmap
     * @param {!int} costumeIndex - the index of the costume to be updated.
     * @param {!ImageData} bitmap - new bitmap for the renderer.
     * @param {!number} rotationCenterX x of point about which the costume rotates, relative to its upper left corner
     * @param {!number} rotationCenterY y of point about which the costume rotates, relative to its upper left corner
     * @param {!number} bitmapResolution 1 for bitmaps that have 1 pixel per unit of stage,
     *     2 for double-resolution bitmaps
     * @param {string} targetId ID of a target.
     * @param {object} [options] {propagate, origin}：propagate 缺省 false = 条目还有别的用法就分叉
     */
    updateBitmap (costumeIndex, bitmap, rotationCenterX, rotationCenterY, bitmapResolution, targetId, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        return this._updateBitmap(
            target.getCostumes()[costumeIndex],
            bitmap,
            rotationCenterX,
            rotationCenterY,
            bitmapResolution,
            target,
            options
        );
    }

    /**
     * 按造型 id 更新位图，造型条被别的面板增删过也不会写错对象。
     * @param {string} targetId 角色 id
     * @param {string} costumeId 造型 id
     * @param {!ImageData} bitmap 新位图
     * @param {!number} rotationCenterX 旋转中心 x
     * @param {!number} rotationCenterY 旋转中心 y
     * @param {!number} bitmapResolution 位深
     * @param {object} [options] {propagate, origin}
     */
    updateBitmapById (targetId, costumeId, bitmap, rotationCenterX, rotationCenterY, bitmapResolution, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const index = target.getCostumeIndexById(costumeId);
        if (index === -1) throw new Error('造型已被删除');
        return this._updateBitmap(
            target.getCostumes()[index],
            bitmap,
            rotationCenterX,
            rotationCenterY,
            bitmapResolution,
            target,
            options
        );
    }

    /**
     * 按造型 id 换成一张编码好的 PNG，字节原样入库。
     *
     * 位图编辑器把图层存在 PNG 自己的附加数据块里，走 updateBitmapById 会重新编码、图层就没了。
     * bitmapResolution 必须是 2：装载时会把 1 的放大一倍重新编码，同样会丢。
     * @param {string} targetId 角色 id
     * @param {string} costumeId 造型 id
     * @param {!Uint8Array} bytes PNG 文件
     * @param {!HTMLCanvasElement} canvas 同一张图的像素，直接给皮肤用，不再解码一次
     * @param {!number} rotationCenterX 旋转中心 x，像素
     * @param {!number} rotationCenterY 旋转中心 y，像素
     * @param {!number} bitmapResolution 一个舞台单位几个像素
     * @param {object} [options] {propagate, origin}
     */
    updateBitmapBytesById (targetId, costumeId, bytes, canvas, rotationCenterX, rotationCenterY, bitmapResolution, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const costume = target.getCostumes()[target.getCostumeIndexById(costumeId)];
        if (!costume) throw new Error('造型已被删除');
        const {storage, renderer, library} = this.runtime;
        const origin = options.origin || 'editor';
        const asset = storage.createAsset(storage.AssetType.ImageBitmap, storage.DataFormat.PNG, bytes, null, true);
        // 还在路上的旧保存、旧装载一律作废
        costume.editSeq = (costume.editSeq || 0) + 1;
        costume.loadSeq = (costume.loadSeq || 0) + 1;
        costume.assetUnInit = false;
        delete costume.broken;
        Object.assign(costume, {
            dataFormat: storage.DataFormat.PNG, bitmapResolution, rotationCenterX, rotationCenterY,
            size: [canvas.width, canvas.height], asset, assetId: asset.assetId,
            md5: `${asset.assetId}.${storage.DataFormat.PNG}`
        });
        if (renderer && typeof costume.skinId === 'number') {
            renderer.updateBitmapSkin(costume.skinId, canvas, bitmapResolution,
                [rotationCenterX / bitmapResolution, rotationCenterY / bitmapResolution]);
        }
        library.onContentChanged(target, costume, 'costume', {
            propagate: Boolean(options.propagate),
            origin,
            content: {imageData: canvas, rotationCenter: [rotationCenterX, rotationCenterY], bitmapResolution}
        });
        this.runtime.emitTargetCostumeChanged(target.originalTargetId, ['update', costume.id, {
            assetId: costume.assetId,
            bitmapResolution,
            dataFormat: costume.dataFormat,
            md5ext: costume.md5,
            name: costume.name,
            rotationCenterX,
            rotationCenterY,
            libraryId: costume.libraryId,
            origin
        }]);
        this.emitTargetsUpdate();
    }

    /**
     * 换掉一张造型的立体造型。内容当不可变的：改一次给一份新的，舞台靠引用认出变没变。
     * 只改立体，不动造型那张图；图由编辑器停手后用 updateBitmapBytesById 另存。
     * @param {string} targetId 角色 id
     * @param {string} costumeId 造型 id
     * @param {?object} solid {version: 1, parts}，null 是变回普通造型
     * @param {object} [options] {origin}
     */
    updateSolidById (targetId, costumeId, solid, options = {}) {
        options.commitGuard?.();
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const costume = target.getCostumes()[target.getCostumeIndexById(costumeId)];
        if (!costume) throw new Error('造型已被删除');
        if (solid) costume.solid = solid;
        else delete costume.solid;
        this.runtime.emitTargetCostumeChanged(target.originalTargetId, ['update', costume.id, {solid: solid || null, libraryId: costume.libraryId, origin: options.origin || 'editor'}]);
        options.commitGuard?.committed();
        this.runtime.emitProjectChanged();
        this.runtime.requestRedraw();
    }

    /**
     * 把一张立体造型给别的角色之前，先把它用到的贴图带过去：名字、图都一样的沿用，没有的复制一份。
     * @returns {Promise<object>} 贴图换成新角色造型 id 的立体造型
     */
    async _carrySolid (solid, fromTarget, target) {
        const ids = new Map();
        const layers = solid.parts.flatMap(part => Object.values(part.faces || {}).flatMap(face => face.layers || []));
        const used = new Set(layers.flatMap(({costume, map, glow}) => [costume, map, glow]).filter(id => id && id !== 'self'));
        for (const id of used) {
            const source = fromTarget.getCostumes()[fromTarget.getCostumeIndexById(id)];
            if (!source) continue;
            const name = displayNameOf(source.name);
            const same = target.getCostumes().find(costume => costume.md5 === source.md5 && displayNameOf(costume.name) === name);
            if (same) {
                ids.set(id, same.id);
                continue;
            }
            const copy = {...source, id: generateUid(), name};
            delete copy.folder;
            delete copy.solid;
            // 按次序一张张来：重名要看前一张叫了什么
            // eslint-disable-next-line no-await-in-loop
            await loadCostume(`${copy.assetId}.${copy.dataFormat}`, copy, this.runtime);
            target.addCostume(copy);
            ids.set(id, copy.id);
        }
        const change = id => (id && id !== 'self' ? ids.get(id) : id);
        const layerOf = layer => ({...layer, costume: change(layer.costume), map: change(layer.map), glow: change(layer.glow)});
        const faceOf = face => (face.layers ? {...face, layers: face.layers.map(layerOf).filter(layer => layer.costume)} : face);
        return {...solid, parts: solid.parts.map(part => ({...part, faces: Object.fromEntries(Object.entries(part.faces || {}).map(([name, face]) => [name, faceOf(face)]))}))};
    }

    _updateBitmap (costume, bitmap, rotationCenterX, rotationCenterY, bitmapResolution, targetOrId, options = {}) {
        if (options.commitGuard) {
            // Agent 先完成编码，再在同一同步边界校验并提交；不能先改皮肤/中心后等待 toBlob。
            return new Promise((resolve, reject) => {
                const target = (targetOrId && typeof targetOrId === 'object') ? targetOrId : this._targetForAssetEdit(targetOrId);
                const canvas = document.createElement('canvas');
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
                canvas.getContext('2d').putImageData(bitmap, 0, 0);
                let expired = false;
                const timeout = setTimeout(() => { expired = true; reject(new Error('Bitmap encoding timed out')); }, 15000);
                // 给了现成的字节就原样存：图层在 PNG 的附加块里，重新编码会丢。
                const encoded = options.bytes ? done => done(new Blob([options.bytes])) : done => canvas.toBlob(done);
                encoded(async blob => {
                    try {
                        if (expired) return;
                        if (!blob) throw new Error('Bitmap encoding failed');
                        const bytes = new Uint8Array(await blob.arrayBuffer());
                        if (expired) return;
                        const storage = this.runtime.storage;
                        const asset = storage.createAsset(storage.AssetType.ImageBitmap, storage.DataFormat.PNG, bytes, null, true);
                        options.commitGuard();
                        if (!target || this._targetForAssetEdit(target.id) !== target || !target.getCostumes().includes(costume))
                            throw new Error('Costume owner changed during encoding');
                        costume.editSeq = (costume.editSeq || 0) + 1;
                        costume.loadSeq = (costume.loadSeq || 0) + 1;
                        costume.assetUnInit = false;
                        delete costume.broken;
                        Object.assign(costume, {dataFormat: storage.DataFormat.PNG, bitmapResolution,
                            rotationCenterX, rotationCenterY, size: [bitmap.width, bitmap.height], asset,
                            assetId: asset.assetId, md5: `${asset.assetId}.${storage.DataFormat.PNG}`});
                        if (this.runtime.renderer) this.runtime.renderer.updateBitmapSkin(costume.skinId, canvas,
                            bitmapResolution, [rotationCenterX / bitmapResolution, rotationCenterY / bitmapResolution]);
                        this.runtime.library.onContentChanged(target, costume, 'costume', {propagate: !!options.propagate,
                            origin: options.origin || 'agent', content: {imageData: bitmap,
                                rotationCenter: [rotationCenterX, rotationCenterY], bitmapResolution},
                            committed: options.commitGuard.committed});
                        this.runtime.emitTargetCostumeChanged(target.originalTargetId, ['update', costume.id,
                            {...costume, md5ext: costume.md5, origin: options.origin || 'agent'}]);
                        this.emitTargetsUpdate();
                        resolve();
                    } catch (error) { reject(error); }
                    finally { clearTimeout(timeout); }
                });
            });
        }
        if (!(costume && this.runtime && this.runtime.renderer)) return;
        const target = (targetOrId && typeof targetOrId === 'object') ?
            targetOrId : this._targetForAssetEdit(targetOrId);
        if (!target) throw new Error('角色不存在');
        const propagate = Boolean(options && options.propagate);
        const origin = (options && options.origin) || 'editor';
        const library = this.runtime.library;
        // 位图的字节要等 toBlob 回调才有：记下编辑序号与库的代次，连续两次保存乱序到达、
        // 或回调触发时作品已经换了，迟到的那份就作废
        const editSeq = costume.editSeq = (costume.editSeq || 0) + 1;
        const generation = library.generation;
        if (costume && costume.broken) delete costume.broken;

        costume.rotationCenterX = rotationCenterX;
        costume.rotationCenterY = rotationCenterY;

        // If the bitmap originally had a zero width or height, use that value
        const bitmapWidth = bitmap.sourceWidth === 0 ? 0 : bitmap.width;
        const bitmapHeight = bitmap.sourceHeight === 0 ? 0 : bitmap.height;
        // @todo: updateBitmapSkin does not take ImageData
        const canvas = document.createElement('canvas');
        canvas.width = bitmapWidth;
        canvas.height = bitmapHeight;
        const context = canvas.getContext('2d');
        context.putImageData(bitmap, 0, 0);

        // Divide by resolution because the renderer's definition of the rotation center
        // is the rotation center divided by the bitmap resolution
        this.runtime.renderer.updateBitmapSkin(
            costume.skinId,
            canvas,
            bitmapResolution,
            [
                rotationCenterX / bitmapResolution,
                rotationCenterY / bitmapResolution
            ]
        );

        // @todo there should be a better way to get from ImageData to a decodable storage format
        canvas.toBlob(blob => {
            const reader = new FileReader();
            reader.addEventListener('loadend', () => {
                if (costume.editSeq !== editSeq || library.generation !== generation) return;
                const storage = this.runtime.storage;
                costume.dataFormat = storage.DataFormat.PNG;
                costume.bitmapResolution = bitmapResolution;
                costume.size = [bitmapWidth, bitmapHeight];
                costume.asset = storage.createAsset(
                    storage.AssetType.ImageBitmap,
                    costume.dataFormat,
                    Buffer.from(reader.result),
                    null, // id
                    true // generate md5
                );
                costume.assetId = costume.asset.assetId;
                costume.md5 = `${costume.assetId}.${costume.dataFormat}`;
                // 传入的 ImageData 直接给其它用法的皮肤用，不再解码一次
                library.onContentChanged(target, costume, 'costume', {
                    propagate,
                    origin,
                    content: {imageData: bitmap, rotationCenter: [rotationCenterX, rotationCenterY], bitmapResolution}
                });
                this.runtime.emitTargetCostumeChanged(target.originalTargetId,
                    ['update', costume.id, {
                        assetId: costume.assetId,
                        bitmapResolution: costume.bitmapResolution,
                        dataFormat: costume.dataFormat,
                        md5ext: costume.md5,
                        name: costume.name,
                        rotationCenterX: costume.rotationCenterX,
                        rotationCenterY: costume.rotationCenterY,
                        libraryId: costume.libraryId,
                        origin
                    }]);
                this.emitTargetsUpdate();
            });
            // Bitmaps with a zero width or height return null for their blob
            if (blob) {
                reader.readAsArrayBuffer(blob);
            }
        });
    }

    /**
     * Update a costume with the given SVG
     * @param {int} costumeIndex - the index of the costume to be updated.
     * @param {string} svg - new SVG for the renderer.
     * @param {number} rotationCenterX x of point about which the costume rotates, relative to its upper left corner
     * @param {number} rotationCenterY y of point about which the costume rotates, relative to its upper left corner
     * @param {string} targetId ID of a target.
     * @param {object} [options] {propagate, origin}：propagate 缺省 false = 条目还有别的用法就分叉
     */
    updateSvg (costumeIndex, svg, rotationCenterX, rotationCenterY, targetId, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        return this._updateSvg(
            target.getCostumes()[costumeIndex],
            svg,
            rotationCenterX,
            rotationCenterY,
            target,
            options
        );
    }

    /**
     * 按造型 id 更新 SVG，造型条被别的面板增删过也不会写错对象。
     * @param {string} targetId 角色 id
     * @param {string} costumeId 造型 id
     * @param {string} svg 新 SVG
     * @param {number} rotationCenterX 旋转中心 x
     * @param {number} rotationCenterY 旋转中心 y
     * @param {object} [options] {propagate, origin}
     */
    updateSvgById (targetId, costumeId, svg, rotationCenterX, rotationCenterY, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const index = target.getCostumeIndexById(costumeId);
        if (index === -1) throw new Error('造型已被删除');
        return this._updateSvg(target.getCostumes()[index], svg, rotationCenterX, rotationCenterY, target, options);
    }

    _updateSvg (costume, svg, rotationCenterX, rotationCenterY, targetOrId, options = {}) {
        options.commitGuard?.();
        const target = (targetOrId && typeof targetOrId === 'object') ?
            targetOrId : this._targetForAssetEdit(targetOrId);
        if (!target) throw new Error('角色不存在');
        const propagate = Boolean(options && options.propagate);
        const origin = (options && options.origin) || 'editor';
        if (costume && costume.broken) delete costume.broken;
        costume.editSeq = (costume.editSeq || 0) + 1;
        costume.loadSeq = (costume.loadSeq || 0) + 1;
        costume.assetUnInit = false;
        // 旋转中心是造型自己的数据，跟有没有渲染器无关 —— 下面那份 SVG 资源也是
        // 无条件更新的。以前这两行在 renderer 的 if 里面：舞台面板没开时（3.0 的
        // 面板都可以关掉，画板可以单独开着）就只存了新图形、没存新中心，于是图形
        // 挪了而中心留在原处，角色在舞台上纹丝不动，逐帧动画和移动补间全都失效。
        if (costume) {
            costume.rotationCenterX = rotationCenterX;
            costume.rotationCenterY = rotationCenterY;
        }
        if (costume && this.runtime && this.runtime.renderer) {
            this.runtime.renderer.updateSVGSkin(costume.skinId, svg, [
                rotationCenterX,
                rotationCenterY
            ]);
            costume.size = this.runtime.renderer.getSkinSize(costume.skinId);
        }
        const storage = this.runtime.storage;
        // If we're in here, we've edited an svg in the vector editor,
        // so the dataFormat should be 'svg'
        costume.dataFormat = storage.DataFormat.SVG;
        costume.bitmapResolution = 1;
        costume.asset = storage.createAsset(
            storage.AssetType.ImageVector,
            costume.dataFormat,
            new _TextEncoder().encode(svg),
            null,
            true // generate md5
        );
        costume.assetId = costume.asset.assetId;
        costume.md5 = `${costume.assetId}.${costume.dataFormat}`;
        if (Object.prototype.hasOwnProperty.call(options, 'gandiUI')) {
            if (options.gandiUI) costume.gandiUI = options.gandiUI;
            else delete costume.gandiUI;
        }
        // 资源库：缺省有别的用法就分叉；propagate 时把新图连旋转中心一起推给其它用法
        this.runtime.library.onContentChanged(target, costume, 'costume', {
            propagate,
            origin,
            content: {svg, rotationCenter: [rotationCenterX, rotationCenterY]},
            committed: options.commitGuard?.committed
        });
        const {assetId, bitmapResolution, dataFormat, md5, name, id, libraryId} = costume;
        this.runtime.emitTargetCostumeChanged(target.originalTargetId, ['update', id, {
            assetId,
            bitmapResolution,
            dataFormat,
            md5ext: md5,
            name,
            rotationCenterX,
            rotationCenterY,
            libraryId,
            origin
        }]);
        this.emitTargetsUpdate();
    }

    /**
     * 只改造型的旋转中心，保留原来的图像、格式和位图分辨率。
     * 位图带图层时，编辑器可以传入只改了内嵌中心的新资源。
     */
    updateCostumeRotationCenterById (targetId, costumeId, rotationCenterX, rotationCenterY, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const costume = target.getCostumes().find(c => String(c.id) === String(costumeId));
        if (!costume) throw new Error('造型已被删除');
        const restoring = Boolean(options.restore);
        const valid = value => typeof value === 'number' && isFinite(value);
        if (!restoring && (!valid(rotationCenterX) || !valid(rotationCenterY))) {
            throw new Error('旋转中心必须是有效的数值');
        }
        const runtime = this.runtime;
        const origin = options.origin || 'batch';
        costume.editSeq = (costume.editSeq || 0) + 1;
        if (valid(rotationCenterX)) costume.rotationCenterX = rotationCenterX;
        else delete costume.rotationCenterX;
        if (valid(rotationCenterY)) costume.rotationCenterY = rotationCenterY;
        else delete costume.rotationCenterY;

        if (options.bytes) {
            const storage = runtime.storage;
            const asset = storage.createAsset(storage.AssetType.ImageBitmap, costume.dataFormat, options.bytes, null, true);
            costume.asset = asset;
        } else if (options.asset) {
            costume.asset = options.asset;
        }
        if (options.bytes || options.asset) {
            costume.assetId = costume.asset.assetId;
            costume.md5 = `${costume.assetId}.${costume.dataFormat}`;
        }

        const {renderer, library} = runtime;
        if (renderer && typeof costume.skinId === 'number') {
            const center = options.rendererCenter;
            if (Array.isArray(center) && typeof renderer.updateSkinRotationCenter === 'function') {
                renderer.updateSkinRotationCenter(costume.skinId, center[0], center[1]);
            } else {
                Promise.resolve(reloadCostumeSkin(costume, target.sprite, runtime)).catch(() => {});
            }
        }
        library.onContentChanged(target, costume, 'costume', {
            propagate: false,
            origin,
            content: null
        });
        runtime.emitTargetCostumeChanged(target.originalTargetId, ['update', costume.id, {
            assetId: costume.assetId,
            bitmapResolution: costume.bitmapResolution,
            dataFormat: costume.dataFormat,
            md5ext: costume.md5,
            name: costume.name,
            rotationCenterX: costume.rotationCenterX,
            rotationCenterY: costume.rotationCenterY,
            libraryId: costume.libraryId,
            origin,
            rotationCenterOnly: true
        }]);
        runtime.requestRedraw?.();
        runtime.emitProjectChanged?.();
        this.emitTargetsUpdate();
    }

    /**
     * 把一张造型的内容换成媒体文件：会动的 GIF 或一段视频（mp4 / webm）。字节原样存下，不取帧、不重编码；
     * 造型原来是位图、矢量还是媒体都行，皮肤 id 不变。
     *
     * 造型上的 asset / md5 / dataFormat 当场换好并发事件；画面的像素尺寸要等渲染器解出来才知道，
     * 到时候补上 size（没给旋转中心的还有旋转中心）再发一次。解不出来不动造型：新文件留着，只记一条日志。
     * @param {!int} costumeIndex 造型下标
     * @param {!Uint8Array|ArrayBuffer} bytes 文件字节
     * @param {!string} dataFormat 后缀：gif / mp4 / webm
     * @param {?number} rotationCenterX 旋转中心 x（像素，从画面左上角量）；x、y 有一个不给就取画面中心
     * @param {?number} rotationCenterY 旋转中心 y
     * @param {?number} bitmapResolution 一个舞台单位几个像素，缺省 1
     * @param {string} targetId 角色 id，不给就是编辑目标
     * @param {object} [options] {propagate, origin}：propagate 缺省 false = 条目还有别的用法就分叉
     * @returns {Promise<?{width: number, height: number}>} 画面尺寸定下来之后 resolve；解不出来、没有渲染器
     *     又读不出尺寸、或者等的工夫造型又被改了，resolve null。不会 reject；参数不对当场抛
     */
    updateCostumeMedia (costumeIndex, bytes, dataFormat, rotationCenterX, rotationCenterY, bitmapResolution, targetId, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        return this._updateCostumeMedia(
            target.getCostumes()[costumeIndex],
            bytes,
            dataFormat,
            rotationCenterX,
            rotationCenterY,
            bitmapResolution,
            target,
            options
        );
    }

    /**
     * 按造型 id 换成媒体文件，造型条被别的面板增删过也不会写错对象。
     * @param {string} targetId 角色 id
     * @param {string} costumeId 造型 id
     * @param {!Uint8Array|ArrayBuffer} bytes 文件字节
     * @param {!string} dataFormat 后缀：gif / mp4 / webm
     * @param {?number} rotationCenterX 旋转中心 x
     * @param {?number} rotationCenterY 旋转中心 y
     * @param {?number} bitmapResolution 一个舞台单位几个像素，缺省 1
     * @param {object} [options] {propagate, origin}
     * @returns {Promise<?{width: number, height: number}>} 同 updateCostumeMedia
     */
    updateCostumeMediaById (targetId, costumeId, bytes, dataFormat, rotationCenterX, rotationCenterY, bitmapResolution, options = {}) {
        const target = this._targetForAssetEdit(targetId);
        if (!target) throw new Error('角色不存在');
        const index = target.getCostumeIndexById(costumeId);
        if (index === -1) throw new Error('造型已被删除');
        return this._updateCostumeMedia(
            target.getCostumes()[index],
            bytes,
            dataFormat,
            rotationCenterX,
            rotationCenterY,
            bitmapResolution,
            target,
            options
        );
    }

    _updateCostumeMedia (costume, bytes, dataFormat, rotationCenterX, rotationCenterY, bitmapResolution, targetOrId, options = {}) {
        options.commitGuard?.();
        const target = (targetOrId && typeof targetOrId === 'object') ?
            targetOrId : this._targetForAssetEdit(targetOrId);
        if (!target) throw new Error('角色不存在');
        if (!costume) throw new Error('造型已被删除');
        const format = String(dataFormat || '').toLowerCase();
        let data = bytes;
        if (data instanceof ArrayBuffer) {
            data = new Uint8Array(data);
        } else if (ArrayBuffer.isView(data) && !(data instanceof Uint8Array)) {
            data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        }
        if (!(data instanceof Uint8Array) || data.length === 0) throw new Error('媒体文件是空的');
        // 单帧的 GIF、别的图片格式都是静态图，该走 updateBitmap：在这里存下就成了一张不会被当位图处理的「位图」
        const kind = mediaKindOf(format, data);
        if (!kind) throw new Error('不是媒体造型：只收 mp4、webm 和多于一帧的 gif');

        const propagate = Boolean(options && options.propagate);
        const origin = (options && options.origin) || 'editor';
        const runtime = this.runtime;
        const storage = runtime.storage;
        const library = runtime.library;
        const isNumber = value => typeof value === 'number' && !isNaN(value);
        const asset = storage.createAsset(
            storage.AssetType.ImageBitmap,
            format,
            data,
            null,
            true // generate md5
        );

        if (costume.broken) delete costume.broken;
        // 尺寸要等渲染器异步报出来：记下编辑序号与库的代次，等的工夫造型又被改了、或者作品已经换了，
        // 迟到的那份就不再回头发事件
        const editSeq = costume.editSeq = (costume.editSeq || 0) + 1;
        const generation = library.generation;
        costume.loadSeq = (costume.loadSeq || 0) + 1;
        costume.assetUnInit = false;
        costume.dataFormat = format;
        costume.bitmapResolution = isNumber(bitmapResolution) && bitmapResolution > 0 ? bitmapResolution : 1;
        costume.asset = asset;
        costume.assetId = asset.assetId;
        costume.md5 = `${costume.assetId}.${costume.dataFormat}`;

        // GIF 的画面尺寸在文件头里，当场就有；视频的要等渲染器。旧内容的尺寸不能留着冒充新内容的
        const known = kind === 'gif' ? gifSize(data) : null;
        const hasKnownSize = Boolean(known && known.width > 0 && known.height > 0);
        if (hasKnownSize) costume.size = [known.width, known.height];
        else delete costume.size;
        if (isNumber(rotationCenterX) && isNumber(rotationCenterY)) {
            costume.rotationCenterX = rotationCenterX;
            costume.rotationCenterY = rotationCenterY;
        } else if (hasKnownSize) {
            costume.rotationCenterX = known.width / 2;
            costume.rotationCenterY = known.height / 2;
        } else {
            // 没给中心、尺寸也还不知道：先空着，渲染器按画面中心放，尺寸出来以后补上
            delete costume.rotationCenterX;
            delete costume.rotationCenterY;
        }

        const emitUpdate = () => {
            runtime.emitTargetCostumeChanged(target.originalTargetId, ['update', costume.id, {
                assetId: costume.assetId,
                bitmapResolution: costume.bitmapResolution,
                dataFormat: costume.dataFormat,
                md5ext: costume.md5,
                name: costume.name,
                rotationCenterX: costume.rotationCenterX,
                rotationCenterY: costume.rotationCenterY,
                libraryId: costume.libraryId,
                origin
            }]);
        };

        // 皮肤：有就同 id 原地换成媒体皮肤，没有就新建；没有渲染器、或者渲染器放不了媒体时只改数据。
        // 渲染器那几步是同步做完的，返回的 promise 等的只是画面尺寸
        const skinReady = reloadCostumeSkin(costume, target.sprite, runtime);

        // 资源库：缺省有别的用法就分叉；propagate 时其它用法各自拿新字节重建皮肤
        library.onContentChanged(target, costume, 'costume', {
            propagate,
            origin,
            content: null,
            committed: options.commitGuard?.committed
        });
        const emittedCenterX = costume.rotationCenterX;
        const emittedCenterY = costume.rotationCenterY;
        emitUpdate();
        this.emitTargetsUpdate();

        return skinReady.then(() => {
            if (costume.editSeq !== editSeq || library.generation !== generation) return null;
            if (!target.getCostumes().includes(costume)) return null;
            if (!Array.isArray(costume.size) || !(costume.size[0] > 0) || !(costume.size[1] > 0)) return null;
            // 条目上记的尺寸是从用法抄的，刚才还没有
            library.invalidate();
            if (costume.rotationCenterX !== emittedCenterX || costume.rotationCenterY !== emittedCenterY) emitUpdate();
            this.emitTargetsUpdate();
            return {width: costume.size[0], height: costume.size[1]};
        }, error => {
            if (costume.editSeq === editSeq) log.warn('媒体造型解不出来，新文件已保留', error);
            return null;
        });
    }

    /**
     * 「改为独立副本」：这处用法从共用条目分叉成自己的条目。
     * @param {string} targetId 角色 id
     * @param {string} costumeId 造型 id
     * @returns {?string} 此后指向的条目 id
     */
    forkCostumeUse (targetId, costumeId) {
        return this.runtime.library.forkUse(targetId, 'costume', costumeId);
    }

    /**
     * @param {string} targetId 角色 id
     * @param {string} soundId 声音 id
     * @returns {?string} 此后指向的条目 id
     */
    forkSoundUse (targetId, soundId) {
        return this.runtime.library.forkUse(targetId, 'sound', soundId);
    }

    /**
     * 给一张造型重建 / 更新皮肤（渲染器晚到、上下文丢失时 GUI 用它补皮肤）。
     * @param {object} costume 造型
     * @param {Sprite} sprite 造型所属的 sprite
     * @returns {Promise<object>} 皮肤就绪
     */
    reloadCostumeSkin (costume, sprite) {
        return reloadCostumeSkin(costume, sprite, this.runtime);
    }

    /**
     * Update a Gandi asset with the value
     * @param {string} assetMd5 - the md5 of the asset to be updated.
     * @param {string} newValue - new Value for the asset.
     */
    updateGandiAssetData (fileName, newValue, options = {}) {
        options.commitGuard?.();
        const file = this.getGandiAssetFile(fileName);
        if (!file) {
            throw new Error(`Could not find asset with file name ${fileName}`);
        }
        file.asset.encodeTextData(newValue, file.dataFormat, true);
        file.assetId = file.asset.assetId;
        file.md5 = `${file.asset.assetId}.${file.asset.dataFormat}`;
        options.commitGuard?.committed();
        this.emitGandiAssetsUpdate({type: 'update', data: file});
    }

    /**
     * Replace a binary file by its stable id, without ever treating its bytes as UTF-8 text.
     * Create a fresh storage asset: mutating the old asset in place would also alter every
     * other usage sharing that content and could leave an in-flight upload with stale bytes.
     * The file id, place and dataFormat stay unchanged for dock tabs and collaboration.
     * @param {string} id the Gandi file id
     * @param {Uint8Array} bytes encoded media content
     * @param {object} [options] transaction guard used by AI edits
     * @returns {object} updated file
     */
    updateGandiAssetBytesById (id, bytes, options = {}) {
        options.commitGuard?.();
        if (!(bytes instanceof Uint8Array)) {
            throw new TypeError('Binary file contents must be Uint8Array');
        }
        const {file} = this.getGandiAssetIndexAndFileById(id);
        if (!file) {
            throw new Error(`Could not find asset with id ${id}`);
        }
        const assetType = this._gandiAssetTypeFor(file.name, file.dataFormat);
        const asset = this.runtime.storage.createAsset(assetType, file.dataFormat, bytes, null, true);
        file.asset = asset;
        file.assetType = assetType;
        file.assetId = asset.assetId;
        file.md5 = `${asset.assetId}.${file.dataFormat}`;
        options.commitGuard?.committed();
        this.emitGandiAssetsUpdate({type: 'update', data: file});
        return file;
    }

    updateGandiAssetFromRemote (id, newAsset) {
        const file = {
            asset: null,
            id,
            assetId: newAsset.assetId,
            name: newAsset.name,
            md5: newAsset.md5ext,
            dataFormat: newAsset.dataFormat,
            owner: newAsset.owner || '',
            folder: newAsset.folder || ''
        };
        loadGandiAsset(newAsset.md5ext, file, this.runtime).then(gandiAssetObj => {
            if (id && this.runtime.gandi.assets.length > 0) {
                this.runtime.gandi.assets.forEach((asset, index) => {
                    if (asset.id === gandiAssetObj.id) {
                        this.runtime.gandi.assets[index] = gandiAssetObj;
                    }
                });
                this.runtime.emitGandiAssetsUpdateFromServer({type: 'update', data: gandiAssetObj});
            }
        });
    }

    addGandiAssetFromRemote (id, newAsset) {
        const file = {
            asset: null,
            id,
            assetId: newAsset.assetId,
            name: newAsset.name,
            md5: newAsset.md5ext,
            dataFormat: newAsset.dataFormat,
            owner: newAsset.owner || '',
            folder: newAsset.folder || ''
        };
        loadGandiAsset(newAsset.md5ext, file, this.runtime).then(gandiAssetObj => {
            if (this.runtime.gandi.addAsset(gandiAssetObj)) {
                this.runtime.emitGandiAssetsUpdateFromServer({type: 'add', data: gandiAssetObj});
            }
        });
    }

    deleteGandiAssetFromRemote (id) {
        if (id && this.runtime.gandi.assets.length > 0) {
            const index = this.runtime.gandi.assets.findIndex(asset => asset.id === id);
            if (index > -1) {
                const deleted = this.runtime.gandi.assets.splice(index, 1);
                if (deleted.length > 0) {
                    this.runtime.emitGandiAssetsUpdateFromServer({type: 'delete', data: deleted[0]});
                }
            } else {
                log.warn(`deleteGandiAssetFromRemote: id:${id} not found`);
            }
        } else {
            log.warn(`deleteGandiAssetFromRemote: id:${id} or no assets`);
        }
    }

    /**
     * rename a Gandi asset
     * @param {string} id - The id of the asset to rename.
     * @param {string} newName - new name for the asset.
     * @param {{dataFormat?: string}} [options] dataFormat：同时改后缀（1~8 个字母数字）。id 和字节不变，
     *     类型按新名字 + 新后缀重新推导（见 _gandiAssetTypeFor）。
     *     规则：改成 `extension.js`（成为扩展）等同新建扩展——只能在根目录、作品里已有别的扩展文件时拒绝；
     *     把扩展文件改成别的名字 / 后缀则允许，它自然变回普通文件。
     * @returns {object} 文件
     */
    renameGandiAssetById (id, newName, options = {}) {
        const file = this.getGandiAssetById(id);
        if (!file) {
            throw new Error(`Could not find asset with id ${id}`);
        }
        const gandi = this.runtime.gandi;
        const format = options && options.dataFormat ? String(options.dataFormat).toLowerCase() : file.dataFormat;
        if (!/^[a-z0-9]{1,8}$/.test(format)) {
            throw new Error(`Invalid file extension: ${format}`);
        }
        const newFileFullName = `${newName}.${format}`;
        // 只和同一个位置里的文件比；改名不能撞上自己以外的同名文件。
        if (gandi.findAtPlace(newName, format, file, file.id)) {
            throw new Error(`Asset with name ${newFileFullName} already exists`);
        }
        const AssetType = this.runtime.storage.AssetType;
        const assetType = this._gandiAssetTypeFor(newName, format);
        const wasExtension = Boolean(file.asset && file.asset.assetType && file.asset.assetType.name === AssetType.Extension.name);
        if (assetType.name === AssetType.Extension.name && !wasExtension) {
            if (gandi.placeOf(file).owner) {
                throw new Error('Extension file must stay at the root');
            }
            if (gandi.assets.some(other => other !== file && other.dataFormat === 'js' &&
                !gandi.placeOf(other).owner && String(other.name).toLowerCase() === 'extension')) {
                throw new Error('Project already has an extension file');
            }
        }
        const formatChanged = format !== file.dataFormat;
        file.name = newName;
        if (formatChanged) {
            file.dataFormat = format;
            if (file.asset) {
                // Asset 的 dataFormat 决定存档里的 md5ext，原地改会和别处缓存的对象脱节：用同样的字节重建一个。
                file.asset = this.runtime.storage.createAsset(assetType, format, file.asset.data, null, true);
                file.assetId = file.asset.assetId;
            }
            file.md5 = `${file.assetId}.${format}`;
        } else if (file.asset) {
            file.asset.assetType = assetType;
        }
        file.assetType = assetType;
        this.emitGandiAssetsUpdate({type: 'update', data: file});
        return file;
    }

    /**
     * 把文件挪到另一个位置（别的角色、文件夹，或根目录）。id 和内容都不变。
     * 扩展文件（`extension`）按名字认，只能留在根目录；目标位置有同名文件就抛错。
     * @param {string} id 文件 id
     * @param {{owner?: string, folder?: string}} place 新位置；空对象 = 根目录
     * @returns {object} 文件
     */
    moveGandiAssetById (id, place) {
        const file = this.getGandiAssetById(id);
        if (!file) {
            throw new Error(`Could not find asset with id ${id}`);
        }
        const gandi = this.runtime.gandi;
        const at = gandi.placeOf(place || {});
        // 扩展文件按名字认（`extension.js`，不分大小写），和加载器、重命名里的判法一致。
        const isExtension = file.dataFormat === 'js' && String(file.name).toLowerCase() === 'extension';
        if (isExtension && at.owner) {
            throw new Error('Extension file must stay at the root');
        }
        const before = gandi.placeOf(file);
        if (before.owner === at.owner && before.folder === at.folder) {
            return file;
        }
        if (gandi.findAtPlace(file.name, file.dataFormat, at, file.id)) {
            throw new Error(`Asset with name ${file.name}.${file.dataFormat} already exists`);
        }
        file.owner = at.owner;
        file.folder = at.folder;
        this.emitGandiAssetsUpdate({type: 'update', data: file});
        return file;
    }

    /**
     * Delete a sprite and all its clones.
     * @param {string} fileName name of a asset.
     */
    deleteGandiAsset (fileName, options = {}) {
        options.commitGuard?.();
        const file = this.getGandiAssetFile(fileName);
        if (!file) {
            throw new Error(`Could not find asset with file name ${fileName}`);
        }
        const index = this.runtime.gandi.assets.indexOf(file);
        this.runtime.gandi.assets.splice(index, 1);
        options.commitGuard?.committed();
        this.emitGandiAssetsUpdate({type: 'delete', data: file});
    }

    /**
     * Delete a file from the Gandi assets.
     * @param {string} id The id of the asset to delete.
     */
    deleteGandiAssetById (id, options = {}) {
        options.commitGuard?.();
        const {file, index} = this.getGandiAssetIndexAndFileById(id);
        if (index === -1) {
            throw new Error(`Could not find asset with id ${id}`);
        }
        this.runtime.gandi.assets.splice(index, 1);
        options.commitGuard?.committed();
        this.emitGandiAssetsUpdate({type: 'delete', data: file});
    }

    /**
     * Add a backdrop to the stage.
     * @param {string} md5ext - the MD5 and extension of the backdrop to be loaded.
     * @param {!object} backdropObject Object representing the backdrop.
     * @property {int} skinId - the ID of the backdrop's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the backdrop's origin.
     * @property {number} rotationCenterY - the Y component of the backdrop's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap backdrop.
     * @returns {?Promise} - a promise that resolves when the backdrop has been added
     */
    addBackdrop (md5ext, backdropObject) {
        return loadCostume(md5ext, backdropObject, this.runtime).then(() => {
            const stage = this.runtime.getTargetForStage();
            stage.addCostume(backdropObject);
            stage.setCostume(stage.getCostumes().length - 1);
            this.runtime.emitProjectChanged();
        });
    }

    /**
     * Rename a sprite.
     * @param {string} targetId ID of a target whose sprite to rename.
     * @param {string} newName New name of the sprite.
     * @param {boolean} [sendNameChangedEvent = true] whether to send an event when the sprite name changes.
     */
    updateSpriteProperties (targetId, spec, options = {}) {
        const target = this.runtime.scenes?.getTargetInAnyScene(targetId) || this.runtime.getTargetById(targetId);
        if (!target) throw new Error('No target with the provided id.');
        for (const key of ['x', 'y', 'direction', 'size']) {
            if (spec[key] !== undefined && !Number.isFinite(Number(spec[key]))) throw new Error(`Invalid ${key}`);
        }
        if (spec.rotationStyle !== undefined && !['all around', 'left-right', "don't rotate"].includes(spec.rotationStyle))
            throw new Error('Invalid rotation style');
        return require('./util/guarded-commit')(this, options.commitGuard, () => {
            if (spec.name !== undefined && !target.isStage) this.renameSprite(targetId, String(spec.name), false, {notify: false});
            if (spec.x !== undefined || spec.y !== undefined) target.setXY(Number(spec.x ?? target.x), Number(spec.y ?? target.y), true);
            if (spec.direction !== undefined) target.setDirection(Number(spec.direction));
            if (spec.size !== undefined) target.setSize(Number(spec.size));
            if (spec.visible !== undefined) target.setVisible(Boolean(spec.visible));
            if (spec.draggable !== undefined) target.setDraggable(Boolean(spec.draggable));
            if (spec.rotationStyle !== undefined) target.setRotationStyle(spec.rotationStyle);
            if (spec.currentCostume !== undefined) target.setCostume(Number(spec.currentCostume));
            if (spec.extractProperties !== undefined) target.extractProperties = {...target.extractProperties, ...spec.extractProperties};
            this.emitTargetsUpdate();
        });
    }

    renameSprite (targetId, newName, sendNameChangedEvent = true, options = {}) {
        if (typeof sendNameChangedEvent === 'object') { options = sendNameChangedEvent; sendNameChangedEvent = true; }
        if (options.commitGuard) return require('./util/guarded-commit')(this, options.commitGuard,
            () => this.renameSprite(targetId, newName, sendNameChangedEvent, {...options, commitGuard: undefined}));
        // 编辑场景可能是休眠的，它的角色不在 runtime.targets 里
        const target = this.runtime.scenes ?
            this.runtime.scenes.getTargetInAnyScene(targetId) :
            this.runtime.getTargetById(targetId);
        if (target) {
            if (!target.isSprite()) {
                throw new Error('Cannot rename non-sprite targets.');
            }
            const sprite = target.sprite;
            if (!sprite) {
                throw new Error('No sprite associated with this target.');
            }
            if (newName && RESERVED_NAMES.indexOf(newName) === -1) {
                /*
                 * 在场的那些，加上这个角色自己那个场景里的（它可能整个休眠着）。
                 * 并集而不是替换：单场景作品与今天逐条相同，多场景时只是多看见了休眠那一批。
                 */
                const scope = this.runtime.targets.slice();
                if (this.runtime.scenes) {
                    this.runtime.scenes.peerTargets(target).forEach(t => {
                        if (scope.indexOf(t) === -1) scope.push(t);
                    });
                }
                const others = scope.filter(
                    runtimeTarget =>
                        runtimeTarget.isSprite() &&
                        runtimeTarget.id !== target.id
                );
                const names = others.map(runtimeTarget => runtimeTarget.sprite.name);
                const oldName = sprite.name;
                const newUnusedName = uniqueNameFor(newName, names, true, false, {
                    folder: sprite.folder,
                    folders: others.map(runtimeTarget => runtimeTarget.sprite.folder)
                });
                sprite.name = newUnusedName;
                if (oldName === newUnusedName || newUnusedName.startsWith('#modules/')) {
                    options.commitGuard?.committed();
                    return;
                }
                const allTargets = scope;
                for (let i = 0; i < allTargets.length; i++) {
                    const currTarget = allTargets[i];
                    currTarget.blocks.updateAssetName(
                        oldName,
                        newUnusedName,
                        'sprite',
                        currTarget.originalTargetId
                    );
                }
                options.commitGuard?.committed();
                if (newUnusedName !== oldName && options.notify !== false) {
                    if (sendNameChangedEvent) {
                        this.runtime.emitTargetSimplePropertyChanged([[targetId, {name: newUnusedName}]]);
                    }
                    this.emitTargetsUpdate();
                }
            }
        } else {
            throw new Error('No target with the provided id.');
        }
    }

    /**
     * Delete a sprite and all its clones.
     * @param {string} targetId ID of a target whose sprite to delete.
     * @param {boolean} isRemoteOperation Whether this is a remote operation.
     * @return {Function} Returns a function to restore the sprite that was deleted
     */
    deleteSprite (targetId, isRemoteOperation, options = {}) {
        if (typeof isRemoteOperation === 'object') { options = isRemoteOperation; isRemoteOperation = false; }
        if (options.commitGuard) {
            return require('./util/guarded-commit')(this, options.commitGuard,
                () => this.deleteSprite(targetId, isRemoteOperation, {...options, commitGuard: undefined}));
        }
        // 跨场景角色、以及休眠场景里的角色都不在 runtime.targets 里，getTargetById 找不到它
        const target = this.runtime.scenes ?
            this.runtime.scenes.getTargetInAnyScene(targetId) :
            this.runtime.getTargetById(targetId);

        if (target) {
            /**
             * 删完之后接替编辑目标的那一批。
             *
             * 编辑场景休眠时 runtime.targets 里装的是**别的场景**的角色，接过去等于把用户
             * 甩到另一个场景；只有这一种情况才改判据，在场时与从前逐条相同。
             * @returns {Array.<Target>} 候选
             */
            const editingPeers = () => {
                const scenes = this.runtime.scenes;
                const editing = scenes ? scenes.editingScene() : null;
                return (editing && editing.state !== 'live') ?
                    scenes.editingPanelTargets() :
                    this.runtime.targets;
            };
            const targetIndexBeforeDelete = editingPeers()
                .map(t => t.id)
                .indexOf(target.id);
            if (!target.isSprite()) {
                throw new Error('Cannot delete non-sprite targets.');
            }
            const sprite = target.sprite;
            if (!sprite) {
                throw new Error('No sprite associated with this target.');
            }
            const spritePromise = this.exportSprite(targetId, 'uint8array');
            const restoreSprite = () =>
                spritePromise.then(spriteBuffer =>
                    this.addSprite(spriteBuffer)
                );
            // Remove monitors from the runtime state and remove the
            // target-specific monitored blocks (e.g. local variables)
            target.deleteMonitors();
            const spriteClones = [...sprite.clones];
            for (let i = 0; i < spriteClones.length; i++) {
                const clone = spriteClones[i];
                this.runtime.stopForTarget(clone);
                if (this.runtime.targets.indexOf(clone) === -1) {
                    /*
                     * 不在场上：disposeTarget 只认 runtime.targets 里的，碰不到它。
                     * 休眠场景里的角色还要从场景记录的两份名单里划掉，不然那个场景一装回来它又在了。
                     */
                    if (this.runtime.scenes && !this.runtime.scenes.removeDormantTarget(clone)) {
                        this.runtime.scenes.forgetSharedTarget(clone);
                        clone.dispose();
                    } else if (!this.runtime.scenes) {
                        clone.dispose();
                    }
                } else {
                    this.runtime.disposeTarget(clone);
                }
                // Ensure editing target is switched if we are deleting it.
                if (clone === this.editingTarget) {
                    const panel = editingPeers();
                    const nextTargetIndex = Math.max(0, Math.min(
                        panel.length - 1,
                        targetIndexBeforeDelete
                    ));
                    if (panel.length > 0) {
                        this.setEditingTarget(panel[nextTargetIndex].id);
                    } else {
                        this.editingTarget = null;
                    }
                }
            }
            options.commitGuard?.committed();
            if (options.notify !== false) {
                if (!isRemoteOperation) this.emit('DELETE_SPRITE', targetId, target.sprite.name);
                // Sprite object should be deleted by GC.
                this.emitTargetsUpdate();
            }
            // 角色名下的代码文件挪到根目录，不跟着角色一起删：文件是用户写的东西，
            // 而且删角色的人不一定有改文件的权限（协作里）。
            for (const file of this.runtime.gandi.releaseOwner(targetId)) {
                this.emitGandiAssetsUpdate({type: 'update', data: file});
            }
            return restoreSprite;
        }

        throw new Error('No target with the provided id.');
    }

    /**
     * Duplicate a sprite.
     * @param {string} targetId ID of a target whose sprite to duplicate.
     * @returns {Promise} Promise that resolves when duplicated target has
     *     been added to the runtime.
     */
    duplicateSprite (targetId) {
        const target = this.runtime.scenes ?
            this.runtime.scenes.getTargetInAnyScene(targetId) :
            this.runtime.getTargetById(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        } else if (!target.isSprite()) {
            throw new Error('Cannot duplicate non-sprite targets.');
        } else if (!target.sprite) {
            throw new Error('No sprite associated with this target.');
        }
        return target.duplicate().then(newTarget => {
            this.runtime.addTarget(newTarget);
            // 迁移留下的别名表按原始角色的 id 记造型和声音的旧名字，副本的脚本里写死的旧名字也要找得到
            const aliases = this.runtime.treeAliases;
            if (aliases) {
                for (const kind of ['costume', 'sound']) {
                    const own = aliases[kind][target.originalTargetId];
                    if (own) aliases[kind][newTarget.id] = Object.assign({}, own);
                }
            }
            this.emit('ADD_SPRITE', newTarget.id);
            newTarget.goBehindOther(target);
            this.setEditingTarget(newTarget.id);
        });
    }

    /**
     * 编辑场景可能是休眠的，它的角色不在 runtime.targets 里。
     * @param {string} targetId 角色或舞台的 id
     * @returns {?RenderedTarget} 找到的 target
     * @private
     */
    _anyTarget (targetId) {
        return this.runtime.scenes ?
            this.runtime.scenes.getTargetInAnyScene(targetId) :
            this.runtime.getTargetById(targetId);
    }

    /**
     * 把角色放进舞台级命名空间里的另一个文件夹。只改字段，名字不动，脚本里按名字引用它的地方不受影响。
     * @param {string} targetId 角色 id
     * @param {string} folder 路径（空串是根）
     * @returns {boolean} 有没有改
     */
    setSpriteFolder (targetId, folder) {
        const target = this._anyTarget(targetId);
        if (!target || target.isStage) {
            throw new Error('No sprite with the provided id.');
        }
        const next = normalizePath(folder);
        if ((target.sprite.folder || '') === next) return false;
        target.sprite.folder = next;
        this.runtime.emitTargetSimplePropertyChanged([[targetId, {folder: next}]]);
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * 整份换掉一个 target 的文件夹清单（含空文件夹）。
     * @param {string} targetId 角色或舞台的 id
     * @param {Array.<string>} folders 路径清单；补齐祖先、去重、排序后存
     * @returns {boolean} 有没有改
     */
    setTargetFolders (targetId, folders) {
        const target = this._anyTarget(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        }
        const next = normalizeFolders(folders);
        const current = target.sprite.folders || [];
        if (next.length === current.length && next.every((path, index) => path === current[index])) return false;
        target.sprite.folders = next;
        const props = {folders: next};
        // 默认文件夹已经在清单里了（用户自己建了同名的、整理菜单建的）：它就不再是「还没建过」，
        // 之后被删掉也不会自动回来
        const pending = normalizeAutoFolders(target.sprite.autoFolders);
        const names = defaultFoldersOf(target);
        const left = pending.filter(kind => !next.includes(names[AUTO_FOLDER_KINDS.indexOf(kind)]));
        if (left.length !== pending.length) {
            target.sprite.autoFolders = left;
            props.autoFolders = left;
        }
        this.runtime.emitTargetSimplePropertyChanged([[targetId, props]]);
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * 整份换掉一个 target 的「每层手动顺序」（见 Sprite#order）。只是显示顺序，不动造型 / 声音 / 角色的数组。
     * @param {string} targetId 角色或舞台的 id
     * @param {object} order `{文件夹路径: [子项 key, …]}`；空对象 = 全部回到默认规则
     * @returns {boolean} 有没有改
     */
    setTargetOrder (targetId, order) {
        const target = this._anyTarget(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        }
        const next = normalizeOrder(order);
        if (JSON.stringify(next) === JSON.stringify(normalizeOrder(target.sprite.order))) return false;
        target.sprite.order = next;
        this.runtime.emitTargetSimplePropertyChanged([[targetId, {order: next}]]);
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * 整份换掉一个 target 的文件夹样式（见 Sprite#folderStyles）。
     * @param {string} targetId 角色或舞台的 id
     * @param {object} styles `{文件夹路径: {icon?, colour?}}`
     * @returns {boolean} 有没有改
     */
    setTargetFolderStyles (targetId, styles) {
        const target = this._anyTarget(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        }
        const next = normalizeFolderStyles(styles);
        if (JSON.stringify(next) === JSON.stringify(normalizeFolderStyles(target.sprite.folderStyles))) return false;
        target.sprite.folderStyles = next;
        this.runtime.emitTargetSimplePropertyChanged([[targetId, {folderStyles: next}]]);
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * 把一个造型放进它所在角色（或舞台）的另一个文件夹。按造型 id 找，下标会因为排序而变。
     * @param {string} targetId 造型所属的角色 id
     * @param {string} costumeId 造型 id
     * @param {string} folder 路径（空串是根）
     * @returns {boolean} 有没有改
     */
    setCostumeFolder (targetId, costumeId, folder) {
        const target = this._anyTarget(targetId);
        const index = target ? target.getCostumeIndexById(costumeId) : -1;
        if (index < 0) {
            throw new Error('No costume with the provided id.');
        }
        const changed = target.setCostumeFolder(index, folder);
        if (changed) this.emitTargetsUpdate();
        return changed;
    }

    /**
     * 同 setCostumeFolder，声音。
     * @param {string} targetId 声音所属的角色 id
     * @param {string} soundId 声音 id
     * @param {string} folder 路径（空串是根）
     * @returns {boolean} 有没有改
     */
    setSoundFolder (targetId, soundId, folder) {
        const target = this._anyTarget(targetId);
        const index = target ? target.sprite.sounds.findIndex(sound => sound.id === soundId) : -1;
        if (index < 0) {
            throw new Error('No sound with the provided id.');
        }
        const changed = target.setSoundFolder(index, folder);
        if (changed) this.emitTargetsUpdate();
        return changed;
    }

    // ------------------------------------------------------------------
    // 场景（见 engine/scene-manager.js）
    // ------------------------------------------------------------------

    /**
     * @returns {Array.<object>} 场景列表，见 SceneManager.list()
     */
    getScenes () {
        return this.runtime.scenes.list();
    }

    /**
     * 有了第二个场景就得有场景积木，哪怕作品里一块都还没放。
     * @returns {Promise} 扩展就绪
     */
    _ensureSceneExtension () {
        if (this.runtime.scenes.scenes.length >= 2 && !this.extensionManager.isExtensionLoaded('gandiScene')) {
            return this.extensionManager.loadExtensionURL('gandiScene');
        }
        return Promise.resolve();
    }

    /**
     * 新建一个空场景，不切换。
     * @param {string} name 场景名
     * @param {object} stageJson 一个 sb3 舞台 target 对象
     * @returns {Promise.<string>} 新场景 id
     */
    addScene (name, stageJson) {
        return this.runtime.scenes.add(name, [stageJson])
            .then(id => this._ensureSceneExtension().then(() => id));
    }

    /**
     * @param {string} id 源场景 id
     * @returns {Promise.<string>} 副本 id
     */
    duplicateScene (id) {
        return this.runtime.scenes.duplicate(id)
            .then(newId => this._ensureSceneExtension().then(() => newId));
    }

    /**
     * 把一个场景导出成 .sb3。
     *
     * 导出的就是一个标准 sb3 作品：这个场景的舞台当作品舞台，它的角色当作品角色。
     * 所以它既能被这个编辑器导回来（新建一个场景，或替换掉某个场景），也能直接丢进
     * Scratch 或别的编辑器打开 —— 一个场景本来就是一个小作品。
     *
     * **跨场景角色不写进去。** 它们属于整个作品而不是某一个场景，跟着导出会在目标作品里
     * 变成一个多余的副本；导入方那边本来就有自己的常驻角色。
     *
     * 卸载着的场景会先装回来，否则导出的是一个连舞台都没有的空壳。
     * @param {string} id 场景 id
     * @param {JSZip.OutputType} [type] 输出类型，默认 blob
     * @returns {Promise.<*>} 打包好的 sb3
     */
    exportSceneSb3 (id, type) {
        const scenes = this.runtime.scenes;
        const scene = scenes && scenes.get(id);
        if (!scene) return Promise.reject(new Error('找不到这个场景'));
        const ready = scenes.isSceneLoaded(scene.id) ?
            Promise.resolve() : Promise.resolve(scenes.loadScene(scene.id));
        return ready.then(() => {
            const live = scenes.get(id);
            if (!live) throw new Error('场景已经不在了');
            const targets = scenes.targetsOfScene(live)
                .filter(target => target && !scenes.isSharedTarget(target));
            if (!targets.some(target => target.isStage)) throw new Error('这个场景里没有舞台');
            const sb3 = require('./serialization/sb3');
            const extensions = new Set();
            const json = {
                targets: targets.map(target => sb3.serializeTarget(target.toJSON(), extensions, false)),
                // 监视器是作品级的、按 target id 记的，跟着一个场景走没有意义
                monitors: [],
                extensions: Array.from(extensions),
                meta: {
                    semver: '3.0.0',
                    vm: '0.2.0',
                    agent: '',
                    platform: Object.assign({}, this.runtime.platform)
                }
            };
            const zip = new JSZip();
            zip.file('project.json', JSON.stringify(json));
            this._addFileDescsToZip(
                serializeCostumes(this.runtime, null, targets)
                    .concat(serializeSounds(this.runtime, null, targets)),
                zip
            );
            return zip.generateAsync({
                type: type || 'blob',
                mimeType: 'application/x.scratch.sb3',
                compression: 'DEFLATE',
                compressionOptions: {level: 6}
            });
        });
    }

    /**
     * 从一个 .sb3 导入场景。
     *
     * 两种去处，由 `options.replaceId` 决定：不给就**新建一个场景**装它，给了就**替换**那个
     * 场景的内容（名字、顺序、是不是入口场景都留着，换的只是里面的东西）。
     *
     * 反序列化时把 zip 一起交下去：外来文件的造型和声音不在这个作品的 storage 里，只有从
     * 包里现取。同名的全局变量会按名字并进这个作品的全局表，和导入角色是一样的规矩。
     * @param {ArrayBuffer|Uint8Array|Blob} data sb3 文件内容
     * @param {object} [options] 选项
     * @param {string} [options.name] 新建时用的场景名
     * @param {string} [options.replaceId] 给了就替换这个场景，而不是新建
     * @returns {Promise.<string>} 场景 id
     */
    importSceneSb3 (data, options) {
        const opts = options || {};
        const scenes = this.runtime.scenes;
        if (!scenes) return Promise.reject(new Error('这个作品还没有场景'));
        /*
         * 和打开作品走同一套：同一个校验（sb3 结构、媒体造型、空造型），同一套就地整理（prepareProjectForScenes），
         * 作品自带的文件、扩展地址、扩展数据一起带进来。区别只在不清空当前作品、targets 进新场景。
         */
        const input = (typeof data === 'object' && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) ?
            JSON.stringify(data) : data;
        return validateProjectInput(input, false)
            .catch(() => {
                throw new Error('打不开这个文件，它可能不是 sb3');
            })
            .then(([json, zip]) => {
                if (json.projectVersion !== 3) {
                    throw new Error('Scratch 1 / 2 的作品要先打开、另存为 sb3，再导入成场景');
                }
                const parts = sb3Serializer.prepareProjectForScenes(json);
                if (parts.length === 0) throw new Error('这个文件里没有舞台，装不成一个场景');
                return sb3Serializer.deserializeGandiForScene(json.gandi, this.runtime, zip)
                    .then(gandiObject => {
                        if (gandiObject) this._mergeImportedGandi(gandiObject);
                        this._mergeImportedExtensionStorage(json.extensionStorage);
                        const base = opts.name || '导入的场景';
                        const nameOf = (part, index) => {
                            if (parts.length === 1) return base;
                            return `${base} · ${part.name || String(index + 1)}`;
                        };
                        // 一个一个建：add 里有 await，并发建会抢同一张共享变量表
                        let firstId = null;
                        return parts.reduce((chain, part, index) => chain.then(() => {
                            const done = (index === 0 && opts.replaceId) ?
                                scenes.replaceWith(opts.replaceId, part.targets, zip) :
                                scenes.add(nameOf(part, index), part.targets, zip);
                            return done.then(id => {
                                if (firstId === null) firstId = id;
                            });
                        }), Promise.resolve()).then(() => firstId);
                    });
            })
            .then(newId => this._ensureSceneExtension().then(() => newId));
    }

    /**
     * 导入场景带来的作品级扩展数据（`extensionStorage`）：当前作品没有的键补进来，已有的不动（那是当前作品自己的）。
     * @param {?object} storage 那个作品的 extensionStorage
     */
    _mergeImportedExtensionStorage (storage) {
        if (!storage || typeof storage !== 'object') return;
        const own = this.runtime.extensionStorage || (this.runtime.extensionStorage = {});
        Object.keys(storage).forEach(key => {
            if (!Object.prototype.hasOwnProperty.call(own, key)) own[key] = storage[key];
        });
    }

    /**
     * 导入场景带来的文件、扩展地址并进作品，并通知编辑器（文件列表、协作）。
     * 同一个位置里重名的文件由 merge 改名（`名字_2`），内容完全相同的不重复加。
     * @param {object} gandiObject deserializeGandiForScene 的结果
     */
    _mergeImportedGandi (gandiObject) {
        const added = this.runtime.gandi.merge(gandiObject);
        if (!added) return;
        if (added.wildExtensions && typeof added.wildExtensions === 'object') {
            for (const [id, ext] of Object.entries(added.wildExtensions)) {
                if (ext && ext.url) this.runtime.gandi.addWildExtension({id, url: ext.url});
            }
        }
        (added.assets || []).forEach(asset => this.runtime.emitGandiAssetsUpdate({type: 'add', data: asset}));
        this.runtime.emitProjectChanged();
    }

    /**
     * 删除场景；作品会先停下来。只剩一个时抛错。
     * @param {string} id 场景 id
     * @returns {boolean} 是否删除了
     */
    deleteScene (id) {
        return this.runtime.scenes.remove(id);
    }

    /**
     * @param {string} id 场景 id
     * @param {string} name 新名字，重名抛错
     * @returns {boolean} 是否改了
     */
    renameScene (id, name) {
        return this.runtime.scenes.rename(id, name);
    }

    /**
     * @param {string} id 场景 id
     * @returns {boolean} 是否改了
     */
    setEntryScene (id) {
        return this.runtime.scenes.setEntry(id);
    }

    /**
     * @param {string} id 场景 id
     * @param {number} newIndex 新位置
     * @returns {boolean} 是否移动了
     */
    reorderScene (id, newIndex) {
        return this.runtime.scenes.reorder(id, newIndex);
    }

    /**
     * 编辑器切换：作品在跑就等于把游戏传送过去（运行「当场景开始」），停着就只换编辑内容。
     * @param {string} id 场景 id
     * @returns {boolean} 是否会切换
     */
    switchScene (id) {
        /*
         * 目标场景正在后台跑（「在后台运行场景」或场景画面拉起来的）：用户点它是想看它在跑的样子，
         * 换到前台就好，原来的前台转到后台接着跑 —— 和「显示场景」积木一样。停掉重来是「切换到场景」积木的语义。
         */
        const scenes = this.runtime.scenes;
        const target = scenes.get(id);
        if (target && target.state === 'live' && target.id !== scenes.currentId) {
            scenes.showScene(target.id);
            scenes.setEditingScene(target.id);
            return true;
        }
        // 先采样：监视器线程不算「在跑」
        const running = this.runtime._nonMonitorThreadCount > 0;
        return this.runtime.scenes.switchTo(id, {source: 'editor', fireHats: running});
    }

    /**
     * 重新开始当前场景。
     * @returns {boolean} 是否会重启
     */
    restartScene () {
        return this.runtime.scenes.restartCurrent();
    }

    /**
     * 编辑器在看哪个场景。它与「舞台在演哪个场景」（getScenes() 里的 isCurrent）是两个概念：
     * 积木、绿旗、红旗切场景只动后者。
     * @returns {?string} 场景 id
     */
    getEditingSceneId () {
        return this.runtime.scenes.editingId;
    }

    /**
     * 只换编辑场景，舞台在演什么一点不动。用户点角色面板 / 场景卡片上的「在此编辑」走它。
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 是否换了
     */
    setEditingScene (id) {
        return this.runtime.scenes.setEditingScene(id);
    }

    /**
     * 「跟到舞台正在演的那个」：把编辑场景对齐前台。
     * @returns {boolean} 是否动了
     */
    followStageScene () {
        return this.runtime.scenes.followStage();
    }

    // ------------------------------------------------------------------
    // 场景进程管理（多个场景可以同时在场，恰有一个是前台）
    // ------------------------------------------------------------------

    /**
     * 每个场景的运行状态。对外那六种字符串（未加载 / 加载中 / 休眠 / 已暂停 / 运行中 / 就绪）
     * 由扩展按 state + paused + threadCount 翻译，VM 这层只给机器可读的字段。
     * @returns {Array.<{id: string, name: string, state: string, paused: boolean, foreground: boolean,
     *     receivesInput: boolean, threadCount: number, cloneCount: number, spriteCount: number}>} 状态表
     */
    getSceneStates () {
        return this.runtime.scenes.states();
    }

    /**
     * 让一个场景开始跑。默认在后台跑：它的脚本照跑、声音照响，但没有 drawable，画不出来。
     * @param {string} id 场景 id 或名字
     * @param {{background?: boolean, fireHats?: boolean}} [options] background 默认 true，
     *     false 时顺带换到前台；fireHats 默认 true（发「当场景开始」）
     * @returns {boolean} 场景存在就是 true
     */
    startScene (id, options) {
        return this.runtime.scenes.startScene(id, options);
    }

    /**
     * 停一个场景：线程、克隆体、声音、气泡全部收掉。不是前台的顺带收回休眠。
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 是否动了
     */
    stopScene (id) {
        return this.runtime.scenes.stopScene(id);
    }

    /**
     * 暂停一个场景：它的线程原地不动，声音停掉（恢复不续播）。
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 是否动了
     */
    pauseScene (id) {
        return this.runtime.scenes.pauseScene(id);
    }

    /**
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 是否动了
     */
    resumeScene (id) {
        return this.runtime.scenes.resumeScene(id);
    }

    /**
     * 换前台。老前台继续在后台跑，只是不再画出来——这与 switchScene（停旧场景再切）不同。
     * 目标场景必须已经在场（先 startScene）。
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 是否换了
     */
    showScene (id) {
        return this.runtime.scenes.showScene(id);
    }

    /**
     * 让一个后台场景收键盘 / 摇杆 / 滚轮。前台恒收，不受这个开关影响。
     * @param {string} id 场景 id 或名字
     * @param {boolean} on 开关
     * @returns {boolean} 是否改了
     */
    setSceneReceivesInput (id, on) {
        return this.runtime.scenes.setSceneReceivesInput(id, on);
    }

    // ------------------------------------------------------------------
    // 场景的卸载与懒加载
    // ------------------------------------------------------------------

    /**
     * 卸载一个场景：先照一张快照存住内容、钉住它的资源，再把 target 全部释放。省下的是纹理、
     * 解码后的音频、积木图与 JIT 产物；压缩后的资源字节在编辑器里省不掉（资源库钉着它）。
     * 前台场景与入口场景不能卸载（抛错）；还在跑的场景会先停下来。
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 是否卸载了
     */
    unloadScene (id) {
        return this.runtime.scenes.unloadScene(id);
    }

    /**
     * 把所有闲着的场景卸掉：不是前台、不是入口、休眠着、一条线程都没有。
     * @returns {number} 卸了几个
     */
    unloadIdleScenes () {
        return this.runtime.scenes.unloadIdleScenes();
    }

    /**
     * 把一个卸载过的场景装回来。已经装着的直接 resolve；正在装的返回同一个 Promise。
     * @param {string} id 场景 id 或名字
     * @returns {Promise.<boolean>} 装好了
     */
    loadScene (id) {
        return this.runtime.scenes.loadScene(id);
    }

    /**
     * @param {string} id 场景 id 或名字
     * @returns {boolean} 这个场景装载着吗（休眠和在场都算装着）
     */
    isSceneLoaded (id) {
        return this.runtime.scenes.isSceneLoaded(id);
    }

    /**
     * 切场景并等它落地。switchScene 的同步返回值语义不能改（老调用点都在读它），
     * 要等切换真的完成的用这个。
     * @param {string} id 场景 id 或名字
     * @returns {Promise.<boolean>} 是否会切换
     */
    switchSceneAsync (id) {
        const running = this.runtime._nonMonitorThreadCount > 0;
        return this.runtime.scenes.switchToAsync(id, {source: 'editor', fireHats: running});
    }

    /**
     * @param {string} targetId 源角色，任一场景
     * @param {string} sceneId 目标场景
     * @returns {Promise.<string>} 新角色 id
     */
    copySpriteToScene (targetId, sceneId) {
        return this.runtime.scenes.copySpriteToScene(targetId, sceneId);
    }

    /**
     * @param {string} targetId 角色，任一场景
     * @param {string} sceneId 目标场景
     * @returns {string} 角色 id
     */
    moveSpriteToScene (targetId, sceneId) {
        return this.runtime.scenes.moveSpriteToScene(targetId, sceneId);
    }

    /**
     * 配置角色出现在哪些场景里。
     * @param {string} targetId 角色 id，任一场景
     * @param {?(string|Array.<string>)} spec '*' = 全部场景；场景 id 数组 = 只在这些场景；
     *     null = 归当前场景，变回单场景角色
     * @returns {boolean} 是否改了
     */
    setSpriteScenes (targetId, spec) {
        return this.runtime.scenes.setSpriteScenes(targetId, spec);
    }

    /**
     * @param {string} targetId 角色 id，任一场景
     * @returns {?(string|Array.<string>)} '*'、场景 id 数组，或 null（单场景角色）
     */
    getSpriteScenes (targetId) {
        return this.runtime.scenes.getSpriteScenes(targetId);
    }

    /**
     * 角色面板顶上那一组。跨场景角色可能不在 runtime.targets 里，targetsUpdate 报不出它们。
     * @returns {Array.<{id: string, name: string, sceneSet: (string|Array.<string>), inCurrentScene: boolean}>} 名单
     */
    getSharedSprites () {
        return this.runtime.scenes.sharedList();
    }

    /**
     * 舞台变量的作用域。
     *
     * `'scene'`（仅本场景）= 这个变量**只存在于当前场景**：别的场景的积木栏、监视器里都没有
     * 它，别的场景里原本引用它的积木会变成「未定义」。`'global'` = 所有场景共用一份，
     * 别的场景各自那一份值会被丢掉。先问 `getVariableScopeImpact` 能知道会波及哪几个场景。
     * `'local'`（仅本角色）把变量搬到一个角色身上（`opts.targetId`，不给就是当前编辑的那个），
     * 反过来也一样：id 和值都不变，别的角色引用它的积木会变成「未定义」。
     * @param {string} varId 变量 id
     * @param {string} scope 'scene'（仅本场景）、'global'（所有场景共用）或 'local'（仅本角色）
     * @param {object=} opts 选项：`targetId` 改成「仅本角色」时归谁
     * @returns {boolean} 是否生效（云变量、广播返回 false）
     */
    setVariableScope (varId, scope, opts) {
        const changed = this.runtime.scenes.setVariableScope(varId, scope, opts);
        if (changed) this.runtime.emitProjectChanged();
        return changed;
    }

    /**
     * 换作用域之前先问一句：这一下会波及哪几个场景。GUI 据此提示用户。
     * @param {string} varId 变量 id
     * @param {string} scope 要换成的作用域
     * @param {object=} opts 选项：`targetId` 改成「仅本角色」时归谁
     * @returns {{ok: boolean, scenes: Array.<string>, losesValues: Array.<string>,
     *     sprites: Array.<string>, blocked: ?string}} 受影响的场景名字、其中「自己那一份值会没掉」
     *     的（改回全局时才有）、积木会变成「未定义」的角色，以及这一步做不了的原因
     */
    getVariableScopeImpact (varId, scope, opts) {
        return this.runtime.scenes.scopeChangeImpact(varId, scope, opts);
    }

    /**
     * @param {string} varId 变量 id
     * @returns {string} 'scene' | 'global' | 'local'
     */
    getVariableScope (varId) {
        return this.runtime.scenes.getVariableScope(varId);
    }

    /**
     * 变量现在归谁 —— 「仅本角色」的那一档要说得出是哪个角色。
     * @param {string} varId 变量 id
     * @returns {?{targetId: string, name: string, isStage: boolean}} 主人；变量不存在时 null
     */
    getVariableOwner (varId) {
        const owner = this.runtime.scenes.variableOwner(varId);
        if (!owner) return null;
        return {
            targetId: owner.originalTargetId || owner.id,
            name: owner.getName(),
            isStage: !!owner.isStage
        };
    }

    /**
     * Set the audio engine for the VM/runtime
     * @param {!AudioEngine} audioEngine The audio engine to attach
     */
    attachAudioEngine (audioEngine) {
        this.runtime.attachAudioEngine(audioEngine);
    }

    /**
     * Set the renderer for the VM/runtime
     * @param {!RenderWebGL} renderer The renderer to attach
     */
    attachRenderer (renderer) {
        this.runtime.attachRenderer(renderer);
    }

    /**
     * @returns {RenderWebGL} The renderer attached to the vm
     */
    get renderer () {
        return this.runtime && this.runtime.renderer;
    }

    /**
     * 作品级资源库（engine/asset-library.js）。GUI 一律 vm.library.<方法>。
     * @returns {AssetLibrary} 资源库
     */
    get library () {
        return this.runtime.library;
    }

    // @deprecated
    attachV2SVGAdapter () { }

    /**
     * Set the bitmap adapter for the VM/runtime, which converts scratch 2
     * bitmaps to scratch 3 bitmaps. (Scratch 3 bitmaps are all bitmap resolution 2)
     * @param {!function} bitmapAdapter The adapter to attach
     */
    attachV2BitmapAdapter (bitmapAdapter) {
        this.runtime.attachV2BitmapAdapter(bitmapAdapter);
    }

    /**
     * Set the storage module for the VM/runtime
     * @param {!ScratchStorage} storage The storage module to attach
     */
    attachStorage (storage) {
        this.runtime.attachStorage(storage);
    }

    /**
     * set the current locale and builtin messages for the VM
     * @param {!string} locale       current locale
     * @param {!object} messages     builtin messages map for current locale
     * @returns {Promise} Promise that resolves when all the blocks have been
     *     updated for a new locale (or empty if locale hasn't changed.)
     */
    setLocale (locale, messages) {
        // The locale of formatMessage defaults to 'en'. If the locale of the GUI is also 'en', the translations will always be an empty object.
        // Therefore, it should be changed to compare using messages instead.
        if (locale !== formatMessage.setup().locale || messages !== formatMessage.setup().translations[locale]) {
            formatMessage.setup({
                locale: locale,
                translations: {[locale]: messages}
            });
        }
        this.runtime.emit(Runtime.LOCALE_CHANGED, locale);
        return this.extensionManager.refreshBlocks();
    }

    /**
     * get the current locale for the VM
     * @returns {string} the current locale in the VM
     */
    getLocale () {
        return formatMessage.setup().locale;
    }

    /**
     * Handle a Blockly event for the current editing target.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    frameListener (e) {
        if (this.editingTarget && typeof e === 'object' && e.type.startsWith('frame_')) {
            this.editingTarget.frames.blocklyListen(e);
        }
    }

    /**
     * Handle a Blockly event for the current editing target.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    blockListener (e) {
        if (this.editingTarget) {
            this.editingTarget.blocks.blocklyListen(e, 'default');
        }
    }

    /**
     * A block listener tied to one target rather than to whichever is being
     * edited.
     *
     * An editor that shows one workspace at a time can route every Blockly
     * event to the editing target and always be right.  One that shows several
     * sprites' workspaces side by side cannot: events from the sprite that is
     * merely visible would be applied to the sprite that is selected.  Each
     * workspace gets its own listener from here instead.
     *
     * @param {!string} targetId Id of the target whose workspace this is.
     * @return {!function} Listener to hand to a Blockly workspace.
     */
    blockListenerForTarget (targetId) {
        return e => {
            const target = this.runtime.scenes ?
                this.runtime.scenes.getTargetInAnyScene(targetId) :
                this.runtime.getTargetById(targetId);
            if (target) {
                target.blocks.blocklyListen(e, 'default', target);
            }
        };
    }

    /**
     * 跟 blockListenerForTarget 一样，只是收代码框（frame_*）的事件。
     *
     * frameListener 一律记到编辑目标名下；3.0 同时开着好几个角色的工作区，
     * 哪个工作区发的事件就该记到哪个角色，否则 A 的代码框会记到 B 头上、
     * 或者根本没人记 —— 存盘时 target.frames 是空的。
     *
     * @param {!string} targetId Id of the target whose workspace this is.
     * @return {!function} Listener to hand to a Blockly workspace.
     */
    frameListenerForTarget (targetId) {
        return e => {
            if (typeof e !== 'object' || typeof e.type !== 'string' || !e.type.startsWith('frame_')) {
                return;
            }
            const target = this.runtime.scenes ?
                this.runtime.scenes.getTargetInAnyScene(targetId) :
                this.runtime.getTargetById(targetId);
            if (target) {
                target.frames.blocklyListen(e, target);
            }
        };
    }

    /** 旧容器也换掉，不能让新工程的 checkbox 命中上次工程留下的 flyout block。 */
    _invalidateFlyoutEvents () {
        this._flyoutEventGeneration++;
        const Blocks = require('./engine/blocks');
        this.runtime.flyoutBlocks = new Blocks(this.runtime, true);
        this.runtime.monitorBlocks = new Blocks(this.runtime, true);
        this.runtime.setPaletteTarget(null);
        this.editingTarget = null;
        this.runtime.setEditingTarget(null);
    }

    /**
     * 在 Blockly 入队时保存归属；交付时才取当前角色会把旧事件写到新工程。
     * @param {?string} targetId 独立/钉住的积木栏所属角色；省略时沿用运行时积木栏。
     * @returns {?object} 可校验的上下文，未装载时为 null。
     */
    captureFlyoutEventContext (targetId) {
        const target = targetId ? this.runtime.scenes.getTargetInAnyScene(targetId) : this.runtime.getPaletteTarget();
        if (!target || this.runtime.scenes.getTargetInAnyScene(target.id) !== target) return null;
        const stage = this.runtime.withSceneContext(null, () => this.runtime.getStageForTarget(target));
        if (!stage) return null;
        return {generation: this._flyoutEventGeneration, target, stage, editingSceneId: this.runtime.scenes.editingId};
    }

    /**
     * @param {?object} context 入队时的上下文。
     * @returns {boolean} 对象仍在本工程/编辑场景里；休眠不等于卸载。
     */
    isFlyoutEventContextCurrent (context) {
        if (!context || context.generation !== this._flyoutEventGeneration) return false;
        const {target, stage, editingSceneId} = context;
        if (this.runtime.scenes.getTargetInAnyScene(target.id) !== target ||
            this.runtime.scenes.getTargetInAnyScene(stage.id) !== stage) return false;
        if (target.sceneId === '*' && editingSceneId !== this.runtime.scenes.editingId) return false;
        return this.runtime.withSceneContext(null, () => this.runtime.getStageForTarget(target)) === stage;
    }

    /**
     * Handle a Blockly event for the flyout.
     * @param {!Blockly.Event} e Any Blockly event.
     * @param {?object} context 入队时的归属；旧单工作区调用保留同步兼容。
     */
    flyoutBlockListener (e, context = this.captureFlyoutEventContext()) {
        if (!this.isFlyoutEventContextCurrent(context)) return;
        this.runtime.withSceneContext(null, () => this.runtime.flyoutBlocks.blocklyListen(e, 'flyout', context.target));
    }

    /**
     * Handle a Blockly event for the flyout to be passed to the monitor container.
     * @param {!Blockly.Event} e Any Blockly event.
     * @param {?object} context 与 flyout 使用同一份入队上下文。
     */
    monitorBlockListener (e, context = this.captureFlyoutEventContext()) {
        if (!e || !this.isFlyoutEventContextCurrent(context)) return;
        // Filter events by type, since monitor blocks only need to listen to these events.
        // Monitor blocks shouldn't be destroyed when flyout blocks are deleted.
        if (['create', 'change'].indexOf(e.type) !== -1) {
            this.runtime.withSceneContext(null, () => this.runtime.monitorBlocks.blocklyListen(e, 'monitor', context.target));
        }
    }

    /**
     * Handle a Blockly event for the variable map.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    variableListener (e) {
        // Filter events by type, since blocks only needs to listen to these
        // var events.
        if (['var_create', 'var_rename', 'var_delete'].indexOf(e.type) !== -1) {
            this.runtime.getTargetForStage().blocks.blocklyListen(e, 'variable');
        }
    }

    /**
     * Delete all of the flyout blocks.
     */
    clearFlyoutBlocks () {
        this.runtime.flyoutBlocks.deleteAllBlocks();
    }

    /**
     * Set an editing target. An editor UI can use this function to switch
     * between editing different targets, sprites, etc.
     * After switching the editing target, the VM may emit updates
     * to the list of targets and any attached workspace blocks
     * (see `emitTargetsUpdate` and `emitWorkspaceUpdate`).
     * @param {string} targetId Id of target to set as editing.
     */
    setEditingTarget (targetId) {
        // Has the target id changed? If not, exit.
        if (this.editingTarget && targetId === this.editingTarget.id) {
            return;
        }
        /*
         * 编辑场景可以不在场上（积木把舞台切走了、它一直在休眠）。它的 target 不在
         * runtime.targets 里，但积木、造型、声音都在 target 上，编辑本来就不需要它在场。
         */
        const target = this.runtime.scenes ?
            this.runtime.scenes.getTargetInAnyScene(targetId) :
            this.runtime.getTargetById(targetId);
        if (target) {
            this.editingTarget = target;
            // 点了别的场景里的角色就等于要去那儿编辑；跨场景角色不属于任何场景，不动编辑场景
            if (this.runtime.scenes) this.runtime.scenes.noteEditingTarget(target);
            // Emit appropriate UI updates.
            this.emitTargetsUpdate(false /* Don't emit project change */);
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(target);
        }
    }

    /**
     * @param {Block[]} blockObjects
     * @returns {object}
     */
    exportStandaloneBlocks (blockObjects) {
        const sb3 = require('./serialization/sb3');
        const serialized = sb3.serializeStandaloneBlocks(blockObjects, this.runtime);
        return serialized;
    }

    /**
     * Called when blocks are dragged from one sprite to another. Adds the blocks to the
     * workspace of the given target.
     * @param {!Array<object>} blocks Blocks to add.
     * @param {!string} targetId Id of target to add blocks to.
     * @param {?string} optFromTargetId Optional target id indicating that blocks are being
     * shared from that target. This is needed for resolving any potential variable conflicts.
     * @return {!Promise} Promise that resolves when the extensions and blocks have been added.
     */
    /**
     * Make copied procedure calls work on the target they are going to: a call the
     * target already has a definition for is rewired to that definition's argument ids
     * (inputs are named after them), and a missing definition comes along, including
     * whatever it calls. Same rules as the editor's blocks/carryProcedures.ts.
     * @param {!Array.<object>} copied The blocks being copied; added to and edited in place.
     * @param {!Target} from Target they come from.
     * @param {!Target} to Target they go to.
     */
    _carryProceduresToTarget (copied, from, to) {
        const internalOf = (blocks, defId) => blocks._getCustomBlockInternal(blocks.getBlock(defId));
        const have = new Set(copied.map(block => block.id));
        const anchor = copied.find(block => block.topLevel) || copied[0];
        let carriedCount = 0;
        for (let i = 0; i < copied.length; i++) {
            const call = copied[i];
            if (!call.opcode.startsWith('procedures_call') || !call.mutation ||
                call.mutation.isglobal === 'true') continue;
            const procCode = call.mutation.proccode;
            const localId = to.blocks.getProcedureDefinition(procCode);
            if (localId) {
                const local = internalOf(to.blocks, localId);
                const oldIds = JSON.parse(call.mutation.argumentids || '[]');
                const newIds = JSON.parse((local && local.mutation.argumentids) || '[]');
                if (!local || oldIds.length !== newIds.length) continue;
                const inputs = {};
                for (const name of Object.keys(call.inputs)) {
                    const at = oldIds.indexOf(name);
                    const renamed = at < 0 ? name : newIds[at];
                    inputs[renamed] = Object.assign({}, call.inputs[name], {name: renamed});
                }
                call.inputs = inputs;
                call.mutation = Object.assign({}, call.mutation, {argumentids: local.mutation.argumentids});
                continue;
            }
            const defId = from.blocks.getProcedureDefinition(procCode);
            const internal = defId && internalOf(from.blocks, defId);
            if (!internal || internal.mutation.argumentids !== call.mutation.argumentids ||
                have.has(defId)) continue;
            // Definition and everything under it; the loop then reaches the calls inside.
            const pending = [defId];
            while (pending.length) {
                const source = from.blocks.getBlock(pending.pop());
                if (!source || have.has(source.id)) continue;
                have.add(source.id);
                const copy = JSON.parse(JSON.stringify(source));
                // The comment stays behind: comments are not part of what this method copies.
                delete copy.comment;
                if (source.id === defId) {
                    copy.x = (anchor.x || 0);
                    copy.y = (anchor.y || 0) + (200 * ++carriedCount);
                }
                copied.push(copy);
                if (source.next) pending.push(source.next);
                for (const name of Object.keys(source.inputs)) {
                    const input = source.inputs[name];
                    if (input.block) pending.push(input.block);
                    if (input.shadow && input.shadow !== input.block) pending.push(input.shadow);
                }
            }
        }
    }

    shareBlocksToTarget (blocks, targetId, optFromTargetId) {
        const sb3 = require('./serialization/sb3');
        // TODO: support any remote extensions in block
        const {blocks: copiedBlocks, extensionURLs} = sb3.deserializeStandaloneBlocks(blocks);
        const target = this.runtime.getTargetById(targetId);
        const fromTarget = optFromTargetId ? this.runtime.getTargetById(optFromTargetId) : null;
        if (fromTarget && fromTarget !== target) {
            this._carryProceduresToTarget(copiedBlocks, fromTarget, target);
        }
        const blockIdOldToNewMap = newBlockIds(copiedBlocks);

        if (optFromTargetId) {
            // If the blocks are being shared from another target,
            // resolve any possible variable conflicts that may arise.
            fromTarget.resolveVariableSharingConflictsWithTarget(
                copiedBlocks,
                target
            );
        } else {
            // From use bag or asset store
            target.resolveVariableSharingConflicts(copiedBlocks);
        }

        // Create a unique set of extensionIds that are not yet loaded
        const extensionIDs = new Set(
            copiedBlocks
                .map(b => sb3.getExtensionIdForOpcode(b.opcode))
                .filter(id => !!id) // Remove ids that do not exist
                .filter(id => !this.extensionManager.isExtensionLoaded(id)) // and remove loaded extensions
        );

        // Create an array promises for extensions to load
        const extensionPromises = Array.from(extensionIDs, id =>
            // Only support builtin extension for now, so not using extensionURLs to load
            this.extensionManager.loadExtensionURL(id)
        );

        return Promise.all(extensionPromises).then(() => {
            copiedBlocks.forEach(block => {
                target.blocks.createBlock(block, 'default');
            });
            if (copiedBlocks.length) {
                this.runtime.emitTargetBlocksChanged(targetId, ['add', copiedBlocks]);
            }
            target.blocks.updateTargetSpecificBlocks(target.isStage);
            return blockIdOldToNewMap;
        });
    }

    /**
     * Called when frame are dragged from one sprite to another. Adds the frame to the
     * workspace of the given target.
     * @param {!Array<object>} frame Frame to add.
     * @param {!string} targetId Id of target to add frame to.
     * @param {?string} optFromTargetId Optional target id indicating that frame are being
     * shared from that target. This is needed for resolving any potential variable conflicts.
     * @return {!Promise} Promise that resolves when the extensions and frame have been added.
     */
    async shareFrameToTarget (frame, targetId, optFromTargetId) {
        const clone = JSON.parse(JSON.stringify(frame));
        const blocks = clone.blockElements || {};
        clone.id = generateUid();
        const target = this.runtime.getTargetById(targetId);
        let blockIdOldToNewMap = {};
        if (Object.keys(blocks).length > 0) {
            blockIdOldToNewMap = await this.shareBlocksToTarget(Object.values(blocks), targetId, optFromTargetId) || {};
            clone.blocks = (Array.isArray(clone.blocks) ? clone.blocks : [])
                .map(blockId => blockIdOldToNewMap[blockId])
                .filter(Boolean);
        } else {
            clone.blocks = [];
        }
        target.createFrame(clone);
        this.runtime.emitTargetFramesChanged(targetId, ['add', clone.id, clone]);
        target.blocks.updateTargetSpecificBlocks(target.isStage);
        return {frameId: clone.id, blockIdMap: blockIdOldToNewMap};
    }

    /**
     * Called when costumes are dragged from editing target to another target.
     * Sets the newly added costume as the current costume.
     * @param {!number} costumeIndex Index of the costume to share.
     * @param {!string} targetId Id of target to add the costume.
     * @param {?string} optFromTargetId Id of the target the costume comes from.
     *     Defaults to the target being edited, which is the right answer only
     *     while one sprite's costumes are on screen at a time.  An editor
     *     showing two sprites' costumes at once has to say which one was
     *     dragged from, or it copies the wrong picture.
     * @return {Promise} Promise that resolves when the new costume has been loaded.
     */
    shareCostumeToTarget (costumeIndex, targetId, optFromTargetId) {
        const fromTarget = optFromTargetId ?
            this.runtime.getTargetById(optFromTargetId) : this.editingTarget;
        if (!fromTarget) {
            return Promise.resolve();
        }
        const originalCostume = fromTarget.getCostumes()[costumeIndex];
        const clone = Object.assign({}, originalCostume);
        clone.id = generateUid();
        // 文件夹是原角色那边的，到了另一个角色就没有这个文件夹；名字同样取显示名，前缀不跟过去
        delete clone.folder;
        clone.name = displayNameOf(clone.name);
        const md5ext = `${clone.assetId}.${clone.dataFormat}`;
        return loadCostume(md5ext, clone, this.runtime).then(async () => {
            const target = this.runtime.getTargetById(targetId);
            if (target) {
                if (clone.solid) clone.solid = await this._carrySolid(clone.solid, fromTarget, target);
                target.addCostume(clone);
                target.setCostume(target.getCostumes().length - 1);
                // 以前这里既不发 targetsUpdate 也不标脏，全靠 GUI 包装层补发
                this.emitTargetsUpdate();
            }
        });
    }

    /**
     * Called when sounds are dragged from editing target to another target.
     * @param {!number} soundIndex Index of the sound to share.
     * @param {!string} targetId Id of target to add the sound.
     * @param {?string} optFromTargetId Id of the target the sound comes from.
     *     Defaults to the target being edited, for the same reason and with
     *     the same caveat as shareCostumeToTarget.
     * @return {Promise} Promise that resolves when the new sound has been loaded.
     */
    shareSoundToTarget (soundIndex, targetId, optFromTargetId) {
        const fromTarget = optFromTargetId ?
            this.runtime.getTargetById(optFromTargetId) : this.editingTarget;
        if (!fromTarget) {
            return Promise.resolve();
        }
        const originalSound = fromTarget.getSounds()[soundIndex];
        const clone = Object.assign({}, originalSound);
        clone.id = generateUid();
        delete clone.folder;
        clone.name = displayNameOf(clone.name);
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            return loadSound(clone, this.runtime, target.sprite.soundBank).then(
                () => {
                    if (this.runtime.getTargetById(targetId)) {
                        target.addSound(clone);
                        this.runtime.emitTargetSoundsChanged(target.originalTargetId,
                            ['add', clone.id, Object.assign({}, clone, {origin: 'editor'})]
                        );
                        this.emitTargetsUpdate();
                    }
                }
            );
        }
    }

    /**
     * Repopulate the workspace with the blocks of the current editingTarget. This
     * allows us to get around bugs like gui#413.
     */
    refreshWorkspace () {
        if (this.editingTarget) {
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(this.editingTarget);
            this.emitTargetsUpdate(false /* Don't emit project change */);
        }
    }

    /**
     * Emit metadata about available targets.
     * An editor UI could use this to display a list of targets and show
     * the currently editing one.
     * @param {boolean} triggerProjectChange If true, also emit a project changed event.
     * Disabled selectively by updates that don't affect project serialization.
     * Defaults to true.
     */
    emitTargetsUpdate (triggerProjectChange = true, updatedTargets) {
        if (typeof triggerProjectChange === 'undefined') {
            triggerProjectChange = true;
        }
        let lazyTargetList;
        const getTargetListLazily = () => {
            if (!lazyTargetList) {
                /*
                 * 名单按**编辑场景**出，不是按 runtime.targets。
                 *
                 * runtime.targets 是「在场上的」：后台跑着的场景的角色也在里面，而正在编辑的
                 * 场景可能一个 target 都不在里面（休眠着）。角色列表要的是「用户在改哪一份」。
                 * 没有场景管理器（裸 Runtime、老路径）时照旧给 runtime.targets。
                 */
                const source = (this.runtime.scenes && this.runtime.scenes.editingScene()) ?
                    this.runtime.scenes.editingPanelTargets() :
                    this.runtime.targets;
                lazyTargetList = source
                    .filter(
                        // Don't report clones.
                        target => !Object.prototype.hasOwnProperty.call(target, 'isOriginal') || target.isOriginal
                    ).map(
                        target => target.toJSON()
                    );
            }
            return lazyTargetList;
        };
        this.emit('targetsUpdate', {
            // [[target id, human readable target name], ...].
            get targetList () {
                return getTargetListLazily();
            },
            // Currently editing target id.
            editingTarget: this.editingTarget ? this.editingTarget.id : null,
            updatedTargets
        });
        if (triggerProjectChange) {
            this.runtime.emitProjectChanged();
        }
    }

    /**
     * Emit an Blockly/scratch-blocks compatible XML representation
     * of the current editing target's blocks.
     */
    emitWorkspaceUpdate () {
        /*
         * 舞台变量按**编辑场景**那一份取，不是前台那一份。
         *
         * 场景私有变量只存在于所属场景的舞台表里；在 A 编辑时走前台（B）的舞台，用户会在
         * 积木栏里看到 B 的变量、还能拿它建积木 —— 直接串味。全局变量、广播在各表里是同一个
         * 实例，取哪张表都一样，所以这一改只影响场景变量。
         */
        const editingStage = this.runtime.getStageForTarget(this.editingTarget);
        // Create a list of broadcast message Ids according to the stage variables
        const stageVariables = editingStage.variables;
        let messageIds = [];
        for (const varId in stageVariables) {
            if (
                stageVariables[varId].type === Variable.BROADCAST_MESSAGE_TYPE
            ) {
                messageIds.push(varId);
            }
        }
        // Go through all blocks on all targets, removing referenced
        // broadcast ids from the list.
        // 广播表跨场景共享：只扫活动场景会把别的场景在用的广播当垃圾删掉
        const allTargets = this.runtime.scenes ? this.runtime.scenes.allOriginalTargets() : this.runtime.targets;
        for (let i = 0; i < allTargets.length; i++) {
            const currTarget = allTargets[i];
            const currBlocks = currTarget.blocks._blocks;
            for (const blockId in currBlocks) {
                if (currBlocks[blockId].fields.BROADCAST_OPTION) {
                    const id = currBlocks[blockId].fields.BROADCAST_OPTION.id;
                    const index = messageIds.indexOf(id);
                    if (index !== -1) {
                        messageIds = messageIds
                            .slice(0, index)
                            .concat(messageIds.slice(index + 1));
                    }
                }
            }
        }
        /*
         * 卸载过的场景的积木扫不到（它们的 target 已经释放了），只能查卸载那一刻算好的影子索引。
         * 漏掉这一步，只被那个场景用的广播会在下一次换编辑目标时被当垃圾删掉，
         * 而快照里非入口舞台的 broadcasts 写的是空表，重载时也补不回来。
         */
        const keepAlive = this.runtime.scenes ? this.runtime.scenes.unloadedBroadcastIds() : null;
        if (keepAlive !== null) {
            messageIds = messageIds.filter(id => !keepAlive.has(id));
        }
        // Anything left in messageIds is not referenced by a block, so delete it.
        // 多场景作品装载中其它场景还没反序列化，这时删会误伤它们在用的广播；装完再补一次
        if (this._broadcastGCDeferredToken) {
            this._broadcastGCPending = true;
        } else {
            this._broadcastGCPending = false;
            for (let i = 0; i < messageIds.length; i++) {
                const id = messageIds[i];
                delete editingStage.variables[id];
            }
            // 这里绕开了变量事件，别的场景的舞台表要单独收拾一次
            if (messageIds.length > 0 && this.runtime.scenes) {
                this.runtime.scenes.syncStageVariables();
            }
        }
        const globalVarMap = Object.assign(
            {},
            editingStage.variables
        );
        const localVarMap = this.editingTarget.isStage ?
            Object.create(null) :
            Object.assign({}, this.editingTarget.variables);

        const globalVariables = Object.keys(globalVarMap).map(
            k => globalVarMap[k]
        );
        const localVariables = Object.keys(localVarMap).map(
            k => localVarMap[k]
        );
        const frames = Object.values(this.editingTarget.frames._frames);

        const workspaceComments = Object.keys(this.editingTarget.comments)
            .map(k => this.editingTarget.comments[k])
            .filter(c => c.blockId === null);

        /*
         * The XML is written only if somebody reads it.
         *
         * Writing out a sprite's every block is seconds of work once a sprite
         * holds tens of thousands of them, and this fires whenever the sprite
         * being edited changes.  An editor that builds its own workspace --
         * one that shows part of a sprite, say -- never looks at this, and
         * should not pay for it; one that does look at it gets exactly what it
         * got before, built at the moment it asks.
         */
        const target = this.editingTarget;
        const buildXml = () => `<xml xmlns="http://www.w3.org/1999/xhtml">
                            <variables>
                                ${globalVariables.map(v => v.toXML()).join()}
                                ${localVariables.map(v => v.toXML(true)).join()}
                            </variables>

                            <procedures>
                                ${this.getWorkspaceGlobalProcedures().join()}
                            </procedures>
                            ${workspaceComments.map(c => c.toXML()).join()}
                            ${target.blocks.toXML(target.comments)}
                            <custom-frameset>
                                ${frames.map(i => target.frames.frameToXML(i)).join()}
                            </custom-frameset>
                        </xml>`;

        const update = {};
        let written = null;
        Object.defineProperty(update, 'xml', {
            configurable: true,
            enumerable: true,
            get: () => {
                if (written === null) {
                    written = buildXml();
                }
                return written;
            }
        });

        this.emit('workspaceUpdate', update);
    }

    /**
     * Emit metadata about Gandi assets file.
     * An editor UI could use this to display a list of files and show
     * the currently editing one.
     * @param {{data:object, type: 'add'|'update'|'delete', isFromRemote:bool}} action If true, also emit a project changed event.
     * Defaults to true.
     */
    emitGandiAssetsUpdate ({data, type}) {
        this.runtime.emitGandiAssetsUpdate({data, type});
        this.runtime.emitProjectChanged();
    }

    /**
     * Get a target id for a drawable id. Useful for interacting with the renderer
     * @param {number} drawableId The drawable id to request the target id for
     * @returns {?string} The target id, if found. Will also be null if the target found is the stage.
     */
    getTargetIdForDrawableId (drawableId) {
        const target = this.runtime.getTargetByDrawableId(drawableId);
        if (target &&
            Object.prototype.hasOwnProperty.call(target, 'id') &&
            Object.prototype.hasOwnProperty.call(target, 'isStage') &&
            !target.isStage) {
            return target.id;
        }
        return null;
    }

    /**
     * CCW: Get all global procedures and pass to target
     * @returns {Array} Array of XML strings
     */
    getWorkspaceGlobalProcedures () {
        let globalProcedures = [];
        for (let i = 0; i < this.runtime.targets.length; i++) {
            const target = this.runtime.targets[i];
            if (target === this.editingTarget) {
                // skip self avoid duplicate procedure
                continue;
            }
            globalProcedures = globalProcedures.concat(target.blocks.getGlobalProceduresXML());
        }
        return globalProcedures;
    }

    /**
     * Reorder target by index. Return whether a change was made.
     * @param {!string} targetIndex Index of the target.
     * @param {!number} newIndex index that the target should be moved to.
     * @param {!boolean} isRemoteOperation - set to true if this is a remote operation
     * @returns {boolean} Whether a target was reordered.
     */
    reorderTarget (targetIndex, newIndex, isRemoteOperation) {
        const scenes = this.runtime.scenes;
        const editingScene = scenes ? scenes.editingScene() : null;
        if (editingScene && editingScene.state !== 'live') {
            // 编辑场景休眠着：它的角色不在 runtime.targets 里，顺序记在场景记录上
            const moved = scenes.reorderDormantTarget(editingScene, targetIndex, newIndex);
            if (moved) this.emitTargetsUpdate();
            return moved;
        }
        const targets = [...this.runtime.targets];
        // 下标是角色面板里的下标 —— 也就是编辑场景那一批，不是 runtime.targets 里混着的所有场景
        const originalTargets = scenes ? scenes.editingPanelTargets() : targets.filter(t => t.isOriginal);
        const processedData = MathUtil.moveArrayElement(originalTargets, targetIndex, newIndex);
        if (processedData.array === originalTargets) return false;

        const target = originalTargets[processedData.fromIndex];
        const newIndexTarget = originalTargets[processedData.toIndex];
        const fromIndex = targets.findIndex(t => t.id === target.id);
        const toIndex = targets.findIndex(t => t.id === newIndexTarget.id);
        this.runtime.targets = MathUtil.moveArrayElement(targets, fromIndex, toIndex).array;

        if (!isRemoteOperation) {
            this.runtime.emitTargetsIndexChanged([{id: target.id, currentIndex: processedData.toIndex}]);
        }
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * Reorder the costumes of a target if it exists. Return whether it succeeded.
     * @param {!string} targetId ID of the target which owns the costumes.
     * @param {!number} costumeIndex index of the costume to move.
     * @param {!number} newIndex index that the costume should be moved to.
     * @returns {boolean} Whether a costume was reordered.
     */
    reorderCostume (targetId, costumeIndex, newIndex) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const reorderSuccessful = target.reorderCostume(
                costumeIndex,
                newIndex
            );
            if (reorderSuccessful) {
                this.runtime.emitProjectChanged();
            }
            return reorderSuccessful;
        }
        return false;
    }

    /**
     * Reorder the sounds of a target if it exists. Return whether it occured.
     * @param {!string} targetId ID of the target which owns the sounds.
     * @param {!number} soundIndex index of the sound to move.
     * @param {!number} newIndex index that the sound should be moved to.
     * @returns {boolean} Whether a sound was reordered.
     */
    reorderSound (targetId, soundIndex, newIndex) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const reorderSuccessful = target.reorderSound(soundIndex, newIndex);
            if (reorderSuccessful) {
                this.runtime.emitProjectChanged();
            }
            return reorderSuccessful;
        }
        return false;
    }

    /**
     * Put a target into a "drag" state, during which its X/Y positions will be unaffected
     * by blocks.
     * @param {string} targetId The id for the target to put into a drag state
     */
    startDrag (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this._dragTarget = target;
            target.startDrag();
        }
    }

    /**
     * Remove a target from a drag state, so blocks may begin affecting X/Y position again
     * @param {string} targetId The id for the target to remove from the drag state
     */
    stopDrag (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this._dragTarget = null;
            target.stopDrag();
            this.setEditingTarget(
                target.sprite && target.sprite.clones[0] ?
                    target.sprite.clones[0].id :
                    target.id
            );
        }
    }

    /**
     * Post/edit sprite info for the current editing target or the drag target.
     * @param {object} data An object with sprite info data to set.
     * @param {?string} targetId The id for the target to set info.
     */
    postSpriteInfo (data, targetId) {
        const target = targetId ? this.runtime.getTargetById(targetId) : this.editingTarget;

        if (this._dragTarget) {
            this._dragTarget.postSpriteInfo(data);
        } else {
            target.postSpriteInfo(data);
        }
        // Post sprite info means the gui has changed something about a sprite,
        // either through the sprite info pane fields (e.g. direction, size) or
        // through dragging a sprite on the stage
        // Emit a project changed event.
        this.runtime.emitProjectChanged();
    }

    /**
     * Set a target's variable's value. Return whether it succeeded.
     * @param {!string} targetId ID of the target which owns the variable.
     * @param {!string} variableId ID of the variable to set.
     * @param {!*} value The new value of that variable.
     * @returns {boolean} whether the target and variable were found and updated.
     */
    setVariableValue (targetId, variableId, value) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const variable = target.lookupVariableById(variableId);
            if (variable) {
                variable.value = value;
                // 标脏：监视器重取，列表的写入版本号（Variable#version）也跟着换
                variable._monitorUpToDate = false;

                if (variable.isCloud) {
                    this.runtime.ioDevices.cloud.requestUpdateVariable(
                        variable.name,
                        variable.value
                    );
                }

                return true;
            }
        }
        return false;
    }

    /**
     * Get a target's variable's value. Return null if the target or variable does not exist.
     * @param {!string} targetId ID of the target which owns the variable.
     * @param {!string} variableId ID of the variable to set.
     * @returns {?*} The value of the variable, or null if it could not be looked up.
     */
    getVariableValue (targetId, variableId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const variable = target.lookupVariableById(variableId);
            if (variable) {
                return variable.value;
            }
        }
        return null;
    }

    /**
     * Allow VM consumer to configure the ScratchLink socket creator.
     * @param {Function} factory The custom ScratchLink socket factory.
     */
    configureScratchLinkSocketFactory (factory) {
        this.runtime.configureScratchLinkSocketFactory(factory);
    }

    /**
     * Adapts a given XML element for blocks or frames.
     *
     * @param {Element} xml - The XML element to be adapted.
     * @returns {Array.<object> | null} A list of block or frame from the adapted XML.
     */
    xmlAdapter (xml) {
        if (!xml || !(xml instanceof Element)) {
            log.error('A valid XML DOM element must be provided.');
            return null;
        }
        return adapter({xml});
    }
}

/**
 * 显示名的共用函数：编辑器（gandi-gui-3.0 的 src/vm/displayName.ts）和 VM 内部走同一份实现，
 * 不另抄一份。name 是运行名，界面上显示的名字一律现算，见 util/folder-tree 的 displayNameOf。
 */
VirtualMachine.displayNameOf = displayNameOf;
VirtualMachine.menuLabelsOf = menuLabelsOf;
VirtualMachine.pathNameOf = pathNameOf;

module.exports = VirtualMachine;
