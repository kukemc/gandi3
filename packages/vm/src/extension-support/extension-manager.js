const dispatch = require('../dispatch/central-dispatch');
const ExtensionCompile = require('../compiler/extension-compile');
const ExtensionExpression = require('../compiler/extension-expression');
const log = require('../util/log');
const maybeFormatMessage = require('../util/maybe-format-message');
const BlockType = require('./block-type');
const {withScratchAPI, createdScriptLoader, prepareExtensionScript,
    createExtensionLoadContext} = require('./extension-load-helper');
const SecurityManager = require('./tw-security-manager');
const {applyExpandable} = require('./expandable-blocks');

// These extensions are currently built into the VM repository but should not be loaded at startup.
// TODO: move these out into a separate repository?
// TODO: change extension spec so that library info, including extension ID, can be collected through static methods

const defaultBuiltinExtensions = {
    // This is an example that isn't loaded with the other core blocks,
    // but serves as a reference for loading core blocks as extensions.
    coreExample: () => require('../blocks/scratch3_core_example'),
    // These are the non-core built-in extensions.
    pen: () => require('../extensions/scratch3_pen'),
    wedo2: () => require('../extensions/scratch3_wedo2'),
    // Gandi moved this to its online extension library; kept built in here so
    // an editor running without one still has it.
    music: () => require('../extensions/scratch3_music'),
    microbit: () => require('../extensions/scratch3_microbit'),
    text2speech: () => require('../extensions/scratch3_text2speech'),
    translate: () => require('../extensions/scratch3_translate'),
    videoSensing: () => require('../extensions/scratch3_video_sensing'),
    ev3: () => require('../extensions/scratch3_ev3'),
    makeymakey: () => require('../extensions/scratch3_makeymakey'),
    boost: () => require('../extensions/scratch3_boost'),
    gdxfor: () => require('../extensions/scratch3_gdx_for'),
    // tw: core extension
    tw: () => require('../extensions/tw'),
    // Gandi: scene blocks; the state lives in runtime.scenes (engine/scene-manager.js)
    gandiScene: () => require('../extensions/gandi_scene'),
    // Gandi: tilemap blocks; the maps live on sprites, see engine/tilemap
    gandiTilemap: () => require('../extensions/gandi_tilemap'),
    // Gandi: animation blocks; clips and state machines live in the engine store, see engine/animation
    gandiAnimation: () => require('../extensions/gandi_animation'),
    gandiUI: () => require('../extensions/gandi_ui'),
    // Gandi: input actions; actions, bindings and groups live in runtime.input, see engine/input
    gandiInput: () => require('../extensions/gandi_input')
};

const scratchExtension = [
    'music',
    'pen',
    'videoSensing',
    'text',
    'faceSensing',
    'microbit',
    'text2speech',
    'translate'
];

/** from Gandi extension host */
const officialExtension = {};
/** Extensions loaded by the user */
const customExtension = {};

const reservedExtId = [
    'control', 'event', 'looks',
    'motion', 'operator', 'sound',
    'sensing', 'data', 'procedures',
    'argument', 'ccw', 'Gandi'];

/**
 * 「作品里在用哪些 opcode」要看所有场景：休眠场景的积木不在 runtime.targets 里。
 * @param {Runtime} runtime 运行时
 * @returns {Array.<Target>} 所有场景的原始 target
 */
const allProjectTargets = runtime => (runtime.scenes ? runtime.scenes.allOriginalTargets() : runtime.targets);

/**
 * 卸载过的场景用到的 opcode（去掉扩展 id 前缀的那一半）。它们的 target 已经释放了，
 * allProjectTargets() 一个都扫不到；不补这一份，用户就能把一个还有场景在用的扩展删掉或换掉。
 * @param {Runtime} runtime 运行时
 * @param {string} extensionId 扩展 id
 * @returns {Array.<string>} 这个扩展在卸载场景里被用到的 opcode 后缀
 */
const unloadedOpsOfExtension = (runtime, extensionId) => {
    const all = runtime.scenes && runtime.scenes.unloadedOpcodes ? runtime.scenes.unloadedOpcodes() : null;
    if (all === null) return [];
    const prefix = `${extensionId}_`;
    return Array.from(all)
        .filter(op => op.startsWith(prefix))
        .map(op => op.substring(prefix.length));
};

/**
 * @typedef {object} ArgumentInfo - Information about an extension block argument
 * @property {ArgumentType} type - the type of value this argument can take
 * @property {*|undefined} default - the default value of this argument (default: blank)
 */

/**
 * @typedef {object} ConvertedBlockInfo - Raw extension block data paired with processed data ready for scratch-blocks
 * @property {ExtensionBlockMetadata} info - the raw block info
 * @property {object} json - the scratch-blocks JSON definition for this block
 * @property {string} xml - the scratch-blocks XML definition for this block
 */

/**
 * @typedef {object} CategoryInfo - Information about a block category
 * @property {string} id - the unique ID of this category
 * @property {string} name - the human-readable name of this category
 * @property {string|undefined} blockIconURI - optional URI for the block icon image
 * @property {string} color1 - the primary color for this category, in '#rrggbb' format
 * @property {string} color2 - the secondary color for this category, in '#rrggbb' format
 * @property {string} color3 - the tertiary color for this category, in '#rrggbb' format
 * @property {Array.<ConvertedBlockInfo>} blocks - the blocks, separators, etc. in this category
 * @property {Array.<object>} menus - the menus provided by this category
 */

/**
 * @typedef {object} PendingExtensionWorker - Information about an extension worker still initializing
 * @property {string} extensionURL - the URL of the extension to be loaded by this worker
 * @property {Function} resolve - function to call on successful worker startup
 * @property {Function} reject - function to call on failed worker startup
 */

// 同一页面的多个 VM 共用 dispatch；本地服务名不能从各自的 0 开始撞名。
let nextExtensionManager = 0;

const createExtensionService = extensionManager => {
    const service = {};
    service.registerExtensionServiceSync =
        extensionManager.registerExtensionServiceSync.bind(extensionManager);
    service.allocateWorker =
        extensionManager.allocateWorker.bind(extensionManager);
    service.onWorkerInit = extensionManager.onWorkerInit.bind(extensionManager);
    service.registerExtensionService =
        extensionManager.registerExtensionService.bind(extensionManager);
    return service;
};

// check if func is a class
const isConstructor = value => {
    try {
        // eslint-disable-next-line no-new
        new new Proxy(value, {
            construct () {
                return {};
            }
        })();
        return true;
    } catch (err) {
        return false;
    }
};

class ExtensionManager {
    constructor (vm) {
        /**
         * The ID number to provide to the next extension worker.
         * @type {int}
         */
        this.nextExtensionWorker = 0;

        /**
         * Compile profiles by extension id (see addCompileProfile).
         * @type {Object.<string, {id: string, blocks: object}>}
         */
        this.compileProfiles = {};

        /**
         * FIFO queue of extensions which have been requested but not yet loaded in a worker,
         * along with promise resolution functions to call once the worker is ready or failed.
         *
         * @type {Array.<PendingExtensionWorker>}
         */
        this.pendingExtensions = [];

        /**
         * Map of worker ID to workers which have been allocated but have not yet finished initialization.
         * @type {Array.<PendingExtensionWorker>}
         */
        this.pendingWorkers = [];

        /**
         * Map of worker ID to the URL where it was loaded from.
         * @type {Array<string>}
         */
        this.workerURLs = [];

        /**
         * Map of loaded extension URLs/IDs (equivalent for built-in extensions) to service name.
         * @type {Map.<string,string>}
         * @private
         */
        this._loadedExtensions = new Map();
        this._managerId = nextExtensionManager++;
        this._ownedExtensionServices = new Map();
        this._profileCleanups = new Map();
        this._registeredExtensionInfo = new Map();
        this._projectGeneration = 0;
        this._extensionLoadController = new AbortController();

        /**
         * Responsible for determining security policies related to custom extensions.
         */
        this.securityManager = new SecurityManager();

        /**
         * @type {VirtualMachine}
         */
        this.vm = vm;

        /**
         * Whether to show a warning that extensions are officially incompatible with Scratch.
         * @type {boolean>}
         */
        this.showCompatibilityWarning = false;

        /**
         * Keep a reference to the runtime so we can construct internal extension objects.
         * @type {Runtime}
         */
        this.runtime = vm.runtime;

        /**
         * List of external extension service URLs that can be loaded remotely.
         * @type {Array.<string>}
         * @private
         */
        this._gandiExternalExtensionServices = [];

        /**
         * Boolean flag to indicate if the external extension services have been loaded.
         * @type {boolean}
         * @private
         */
        this._gandiExternalExtensionServicesLoaded = false;

        /**
         * The load in flight, if one is: the editor warms the services up before a
         * project is opened and installTargets asks for them again, and both must
         * share one download rather than inject the script twice.
         * @type {?Promise}
         * @private
         */
        this._gandiExternalExtensionServicesLoading = null;

        this.loadingAsyncExtensions = 0;
        this.asyncExtensionsLoadedCallbacks = [];

        this._customExtensionInfo = {};
        this._officialExtensionInfo = {};
        this.builtinExtensions = Object.assign({}, defaultBuiltinExtensions);

        dispatch.setService('extensions', createExtensionService(this)).catch(e => {
            log.error(`ExtensionManager was unable to register extension service: ${JSON.stringify(e)}`);
        });
    }

    /**
     * Check whether an extension is registered or is in the process of loading. This is intended to control loading or
     * adding extensions so it may return `true` before the extension is ready to be used. Use the promise returned by
     * `loadExtensionURL` if you need to wait until the extension is truly ready.
     * @param {string} extensionID - the ID of the extension.
     * @returns {boolean} - true if loaded, false otherwise.
     */
    isExtensionLoaded (extensionID) {
        return this._loadedExtensions.has(extensionID);
    }

    setLoadedExtension (extensionID, value) {
        const extInfo = this._customExtensionInfo[extensionID] || this._officialExtensionInfo[extensionID];
        if (extInfo && extInfo.url) {
            this.saveWildExtensionsURL(extensionID, extInfo.url);
        }
        this._loadedExtensions.set(extensionID, value);
    }

    registerExtension (extensionId, extension, shouldReplace = false, guard = () => {}) {
        guard();
        const loadedExtServiceName = this._loadedExtensions.get(extensionId);
        if (loadedExtServiceName && !shouldReplace) {
            const message = `Rejecting attempt to load a second extension with ID ${extensionId}`;
            log.warn(message);
            return;
        }
        const profile = this.compileProfiles[extensionId];
        const extensionInstance = isConstructor(extension) ?
            (profile && typeof profile.construct === 'function' ?
                profile.construct(extension, this.runtime) || new extension(this.runtime) : new extension(this.runtime)) : extension;
        this._runProfileOnInstance(extensionId, extensionInstance);
        try {
        guard();
        if (loadedExtServiceName && shouldReplace) {
            const incomingBlocks = extensionInstance.getInfo().blocks;//It only gets block from extension without the menus.
            const incomingMenus = Object.keys(extensionInstance.getInfo().menus || {});//This can get menus from extension. It's an array of menus' names.
            const incomingOpsSet = new Set(incomingBlocks.map(b => b.opcode).concat(incomingMenus.map(m =>`menu_${m}`)));
            const opsInUseSet = new Set(allProjectTargets(this.runtime)
                .map(({blocks}) => Object.values(blocks._blocks).map(b => b.opcode))
                .flat()
                .filter(op => op.startsWith(`${extensionId}_`))
                .map(op => op.substring(extensionId.length + 1))
            );
            unloadedOpsOfExtension(this.runtime, extensionId).forEach(op => opsInUseSet.add(op));

            const diff = opsInUseSet.difference(incomingOpsSet);
            if (diff.size > 0) {
                const detail = Array.from(diff);
                log.warn(
                    `Rejecting attempt to replace extension ${extensionId} with new extension that has conflicting opcodes: ${detail.join(',    ')}`
                );
                throw new Error('opcode not found', {
                    cause: {code: 'OPCODE_NOT_FOUND', values: detail}
                });
            }

            const oldBlocks = dispatch.callSync(loadedExtServiceName, 'getInfo').blocks;
            // block type check
            const typeChangedBlocks = oldBlocks.filter(a =>
                incomingBlocks.find(b => opsInUseSet.has(a.opcode) && a.opcode === b.opcode && a.blockType !== b.blockType));
            if (typeChangedBlocks.length > 0) {
                throw new Error(`extension replace fail id = ${extensionId}`, {
                    cause: {code: 'BLOCK_TYPE_CHANGED', values: typeChangedBlocks.map(b => b.opcode)}
                });
            }
            // replace the old extension
            guard();
            const previousInstance = this._ownedExtensionServices.get(loadedExtServiceName);
            if (previousInstance !== extensionInstance) this._disposeProfileInstance(previousInstance);
            guard(); // A trusted disposer may reenter and replace/clear the project.
            dispatch.setServiceSync(loadedExtServiceName, extensionInstance);
            this._ownedExtensionServices.set(loadedExtServiceName, extensionInstance);
            guard();
            this.setLoadedExtension(extensionId, loadedExtServiceName);
            this.refreshBlocks(extensionId);
        } else {
            // register new extension
            const serviceName = this._registerInternalExtension(extensionInstance, guard);
            guard();
            this.setLoadedExtension(extensionId, serviceName);
            guard();
            this.runtime.compilerRegisterExtension(
                extensionId,
                extensionInstance
            );
        }
        return extensionId;
        } catch (error) {
            this._disposeProfileInstance(extensionInstance);
            throw error;
        }
    }

    /**
     * Determine whether an extension with a given ID is built in to the VM, such as pen.
     * Note that "core extensions" like motion will return false here.
     * @param {string} extensionId
     * @returns {boolean}
     */
    isBuiltinExtension (extensionId) {
        return Object.prototype.hasOwnProperty.call(this.builtinExtensions, extensionId);
    }

    /**
     * Get the list of external extension service URLs.
     * @returns {Array.<string>} - The list of external extension service URLs.
     */
    getGandiExternalExtensionServices () {
        return this._gandiExternalExtensionServices;
    }

    /**
     * Set a new list of external extension service URLs.
     * This also resets the loaded flag to ensure the new services are loaded.
     * @param {Array.<string>} services - The list of new external extension service URLs.
     */
    setGandiExternalExtensionServices (services) {
        this._gandiExternalExtensionServices = services;
        this._gandiExternalExtensionServicesLoaded = false;
        this._gandiExternalExtensionServicesLoading = null;
    }

    /**
     * Load all external extension services from their URLs.
     * These services are added to the extension library but not loaded into the runtime.
     * @returns {Promise} - A promise that resolves once all external services are loaded.
     * @private
     */
    loadGandiExternalExtensionServers () {
        if (this._gandiExternalExtensionServicesLoaded) {
            return Promise.resolve();
        }
        if (!this._gandiExternalExtensionServicesLoading) {
            const generation = this._projectGeneration || 0;
            const allPromises = this._gandiExternalExtensionServices.map(url => this.loadExternalExtensionToLibrary(url));
            // A previous project's finally must not clear a replacement project's in-flight load.
            const pending = Promise.all(allPromises)
                .then(() => {
                    if (generation === (this._projectGeneration || 0)) this._gandiExternalExtensionServicesLoaded = true;
                })
                .finally(() => {
                    if (this._gandiExternalExtensionServicesLoading === pending) {
                        this._gandiExternalExtensionServicesLoading = null;
                    }
                });
            this._gandiExternalExtensionServicesLoading = pending;
        }
        return this._gandiExternalExtensionServicesLoading;
    }

    /**
     * Whether a project being installed needs the Gandi extension services before its
     * extensions can be resolved.
     *
     * Only a bare id the VM cannot place -- not built in, not loaded, no URL recorded in
     * the project, not a wild extension the project carries -- has to be looked up in the
     * services' table. A project that uses no extensions, or only built-in ones, never
     * touches the network for this; before, every open waited on (and could fail on) the
     * services' download whether the project cared or not.
     * @param {ImportedExtensionsInfo} extensions - what deserialize said the project uses
     * @returns {boolean} true when the services have to be loaded first
     */
    needsGandiExtensionServices (extensions) {
        if (this._gandiExternalExtensionServicesLoaded || this._gandiExternalExtensionServices.length === 0) {
            return false;
        }
        const ids = extensions && extensions.extensionIDs ? Array.from(extensions.extensionIDs) : [];
        const urls = (extensions && extensions.extensionURLs) || new Map();
        const wild = (this.runtime.gandi && this.runtime.gandi.wildExtensions) || {};
        return ids.some(id =>
            !this.isBuiltinExtension(id) &&
            !this.isExtensionLoaded(id) &&
            !urls.get(id) &&
            !wild[id]
        );
    }

    /**
     * Load the Gandi extension services if they are not loaded yet, and never throw.
     *
     * Not reaching the services is not a reason to refuse the project: the extensions
     * that needed them fail one by one in installTargets, are reported together through
     * EXTENSIONS_FAILED_TO_LOAD, and their blocks stay in the project as placeholders.
     * GANDI_EXTENSION_SERVICES_FAILED is emitted so the editor can say why.
     * @returns {Promise} resolves either way
     */
    async ensureGandiExtensionServices () {
        try {
            await this.loadGandiExternalExtensionServers();
        } catch (error) {
            log.warn('Gandi extension services could not be loaded; official extensions will be missing', error);
            this.runtime.emit('GANDI_EXTENSION_SERVICES_FAILED', error);
        }
    }

    /**
     * Synchronously load an internal extension (core or non-core) by ID. This call will
     * fail if the provided id is not does not match an internal extension.
     * @param {string} extensionId - the ID of an internal extension
     */
    loadExtensionIdSync (extensionId) {
        if (!this.isBuiltinExtension(extensionId)) {
            log.warn(`Could not find extension ${extensionId} in the built in extensions.`);
            return;
        }
        /** @TODO dupe handling for non-builtin extensions. See commit 670e51d33580e8a2e852b3b038bb3afc282f81b9 */
        if (this.isExtensionLoaded(extensionId)) {
            const message = `Rejecting attempt to load a second extension with ID ${extensionId}`;
            log.warn(message);
            return;
        }
        const extension = this.builtinExtensions[extensionId]();
        return this.registerExtension(extensionId, extension);
    }

    addBuiltinExtension (extensionId, extensionClass) {
        this.builtinExtensions[extensionId] = () => extensionClass;
    }

    _isValidExtensionURL (extensionURL) {
        try {
            const parsedURL = new URL(extensionURL);
            return (
                parsedURL.protocol === 'https:' ||
                parsedURL.protocol === 'http:' ||
                parsedURL.protocol === 'data:' ||
                parsedURL.protocol === 'file:'
            );
        } catch (e) {
            return false;
        }
    }

    /**
     * Load an extension by URL or internal extension ID
     * @param {string} extensionURL - the URL for the extension to load OR the ID of an internal extension
     * @param {bool} shouldReplace - should replace extension that already loaded
     * @returns {Promise} resolved once the extension is loaded and initialized or rejected on failure
     */
    _extensionLoadContext (guard = () => {}, signal) {
        if (!this._extensionLoadController) this._extensionLoadController = new AbortController();
        const generation = this._projectGeneration || 0;
        return createExtensionLoadContext([this._extensionLoadController.signal, signal], () => {
            if (generation !== (this._projectGeneration || 0)) {
                throw Object.assign(new Error('Extension load belongs to an old project'), {code: 'E_PROJECT_CHANGED'});
            }
            guard();
        });
    }

    async loadExtensionURL (extensionURL, shouldReplace = false, options = {}) {
        const context = this._extensionLoadContext(options.guard, options.signal);
        const guard = context.guard;
        try {
            guard();
            if (!extensionURL) throw new Error('extension Id is null');
            if (this.isBuiltinExtension(extensionURL)) return this.loadExtensionIdSync(extensionURL);
            if (this.isExternalExtension(extensionURL)) {
                return await this.loadExternalExtensionById(extensionURL, shouldReplace, guard, context.signal);
            }
            let extFileURL = extensionURL;
            if (!this.isValidExtensionURL(extensionURL)) {
                const wildExt = this.runtime.gandi.wildExtensions[extensionURL];
                extFileURL = wildExt ? wildExt.url : '';
            }
            if (!extFileURL && this.runtime.ccwAPI.getExtensionURLById) {
                // The host lookup may not itself be abortable. Do not use a late answer or emit
                // failure/registration into a replacement project when that lookup finishes.
                extFileURL = await context.wait(this.runtime.ccwAPI.getExtensionURLById(extensionURL));
                guard();
            }
            guard();
            if (this.isValidExtensionURL(extFileURL)) {
                if (this.isExtensionURLLoaded(extensionURL) && !shouldReplace) return;
                const {onlyAdded, addedAndLoaded} = await context.wait(this.loadExternalExtensionToLibrary(
                    extFileURL, shouldReplace, false, guard, context.signal));
                guard();
                for (const extId of onlyAdded) {
                    guard();
                    await context.wait(this.loadExternalExtensionById(extId, shouldReplace, guard, context.signal));
                }
                guard();
                const ids = [...new Set([...onlyAdded, ...addedAndLoaded])].filter(id => this.isExtensionLoaded(id));
                if (!ids.length) throw new Error('Extension script registered no extensions');
                return ids;
            }
            guard();
            log.error(` load extension failed Id: ${extensionURL}, URL: `, extFileURL);
            this.runtime.emit('EXTENSION_NOT_FOUND', extensionURL);
            throw new Error(`Extension not found: ${extensionURL}`);
        } finally {
            context.dispose();
        }
    }

    /**
     * Loads an extension URL in a worker.
     *
     * @param {string} extensionURL - The URL of the extension to load.
     * @returns {Promise} A promise that resolves when the extension is loaded successfully, or rejects with an error if the extension is not found.
     */
    loadExtensionURLInWorker (extensionURL) {
        this.loadingAsyncExtensions++;
        return new Promise((resolve, reject) => {
            this.pendingExtensions.push({extensionURL, resolve, reject});
            this.createExtensionWorker()
                .then(worker => dispatch.addWorker(worker))
                .then(extensionURL)
                .catch(_error => {
                    this.runtime.emit('EXTENSION_NOT_FOUND', extensionURL);
                    log.error(_error);
                    return reject(_error);
                });
        }).finally(() => this.runtime.emit('EXTENSION_DATA_LOADING', false));
    }

    /**
     * Wait until all async extensions have loaded
     * @returns {Promise} resolved when all async extensions have loaded
     */
    async allAsyncExtensionsLoaded () {
        // The Gandi extension services used to be loaded (and, failing, to throw) here,
        // ahead of every project. They are now loaded on demand: see
        // needsGandiExtensionServices / ensureGandiExtensionServices and installTargets.
        if (this.loadingAsyncExtensions === 0) {
            return;
        }
        return new Promise((resolve, reject) => {
            this.asyncExtensionsLoadedCallbacks.push({
                resolve,
                reject
            });
        });
    }

    /**
     * Creates a new extension worker.
     * @returns {Promise}
     */
    createExtensionWorker () {
        if (this.workerMode === 'worker') {
            // eslint-disable-next-line max-len
            const ExtensionWorker = require('worker-loader?inline=true!./extension-worker');
            return Promise.resolve(new ExtensionWorker());
        } else if (this.workerMode === 'iframe') {
            return import(
                /* webpackChunkName: "iframe-extension-worker" */ './tw-iframe-extension-worker'
            ).then(mod => new mod.default());
        }
        return Promise.reject(new Error('Unknown extension worker mode'));
    }

    /**
     * Remove all extensions from services.
     * If we don't do so, this will cause memory leak on Single Page Application.
     */
    disposeExtensionServices () {
        // 销毁同样换代，尚在读取元数据的异步注册不能在 dispose 后复活。
        this.clearLoadedExtensions();
    }

    /**
     * Regenerate blockinfo for any loaded extensions
     * @returns {Promise} resolved once all the extensions have been reinitialized
     */
    refreshBlocks (targetServiceName) {
        const generation = this._projectGeneration;
        const refreshExtension = serviceName =>
            dispatch
                .call(serviceName, 'getInfo')
                .then(info => {
                    if (generation !== this._projectGeneration ||
                        !Array.from(this._loadedExtensions.values()).includes(serviceName)) return;
                    info = this._prepareExtensionInfo(serviceName, info);
                    // runtime 的全局 facade 可能已被后建的 VM 覆盖；元数据属于此管理器。
                    this._registeredExtensionInfo.set(info.id, info);
                    return this.runtime._refreshExtensionPrimitives(info);
                })
                .catch(e => {
                    log.error(
                        `Failed to refresh built-in extension primitives: ${JSON.stringify(
                            e
                        )}`
                    );
                });

        if (targetServiceName) {
            const serviceName = this._loadedExtensions.get(targetServiceName) ||
                Array.from(this._loadedExtensions.values()).find(name => name === targetServiceName);
            if (serviceName) {
                return refreshExtension(serviceName);
            }
        }

        const allPromises = Array.from(this._loadedExtensions.values()).map(
            serviceName => refreshExtension(serviceName)
        );
        return Promise.all(allPromises);
    }

    allocateWorker () {
        const id = this.nextExtensionWorker++;
        const workerInfo = this.pendingExtensions.shift();
        this.pendingWorkers[id] = workerInfo;
        this.workerURLs[id] = workerInfo.extensionURL;
        return [id, workerInfo.extensionURL];
    }

    /**
     * Synchronously collect extension metadata from the specified service and begin the extension registration process.
     * @param {string} serviceName - the name of the service hosting the extension.
     */
    registerExtensionServiceSync (serviceName) {
        const info = dispatch.callSync(serviceName, 'getInfo');
        this._ownedExtensionServices.set(serviceName, dispatch.services[serviceName]);
        this._registerExtensionInfo(serviceName, info);
    }

    /**
     * Collect extension metadata from the specified service and begin the extension registration process.
     * @param {string} serviceName - the name of the service hosting the extension.
     */
    registerExtensionService (serviceName) {
        const context = this._extensionLoadContext();
        // 等元数据时也已拥有此服务；clear/dispose 必须能释放仍在等待的服务。
        this._ownedExtensionServices.set(serviceName, dispatch.services[serviceName]);
        return context.wait(dispatch.call(serviceName, 'getInfo')).then(info => {
            context.guard();
            this.setLoadedExtension(info.id, serviceName);
            this._registerExtensionInfo(serviceName, info);
            this._finishedLoadingExtensionScript();
        }).finally(() => context.dispose());
    }

    _finishedLoadingExtensionScript () {
        this.loadingAsyncExtensions--;
        if (this.loadingAsyncExtensions === 0) {
            this.asyncExtensionsLoadedCallbacks.forEach(i => i.resolve());
            this.asyncExtensionsLoadedCallbacks = [];
        }
    }

    _failedLoadingExtensionScript (error) {
        // Don't set the current extension counter to 0, otherwise it will go negative if another
        // extension finishes or fails to load.
        this.loadingAsyncExtensions--;
        this.asyncExtensionsLoadedCallbacks.forEach(i => i.reject(error));
        this.asyncExtensionsLoadedCallbacks = [];
        // Re-throw error so the promise still rejects.
        throw error;
    }

    /**
     * Called by an extension worker to indicate that the worker has finished initialization.
     * @param {int} id - the worker ID.
     * @param {*?} e - the error encountered during initialization, if any.
     */
    onWorkerInit (id, e) {
        const workerInfo = this.pendingWorkers[id];
        delete this.pendingWorkers[id];
        if (e) {
            this.loadingAsyncExtensions = 0;
            workerInfo.reject(e);
        } else {
            workerInfo.resolve();
        }
    }

    /**
     * Register an internal (non-Worker) extension object
     * @param {object} extensionObject - the extension object to register
     * @returns {string} The name of the registered extension service
     */
    _registerInternalExtension (extensionObject, guard = () => {}) {
        guard();
        const extensionInfo = extensionObject.getInfo();
        guard();
        const fakeWorkerId = this.nextExtensionWorker++;
        const serviceName = `extension_${fakeWorkerId}_${extensionInfo.id}_vm${this._managerId}`;
        dispatch.setServiceSync(serviceName, extensionObject);
        this._ownedExtensionServices.set(serviceName, extensionObject);
        try {
            guard();
            // 内部扩展已在此进程，不能再经全局 extensions facade 路由到另一 VM。
            this.registerExtensionServiceSync(serviceName);
            guard();
            return serviceName;
        } catch (error) {
            if (dispatch.services[serviceName] === extensionObject) delete dispatch.services[serviceName];
            if (this._ownedExtensionServices.get(serviceName) === extensionObject) {
                this._ownedExtensionServices.delete(serviceName);
            }
            throw error;
        }
    }

    /**
     * Sanitize extension info then register its primitives with the VM.
     * @param {string} serviceName - the name of the service hosting the extension
     * @param {ExtensionInfo} extensionInfo - the extension's metadata
     * @private
     */
    _registerExtensionInfo (serviceName, extensionInfo) {
        extensionInfo = this._prepareExtensionInfo(serviceName, extensionInfo);
        // 注册必须同步落到拥有扩展的 runtime；loaded:true 才代表本 VM 有原语和 schema。
        this.runtime._registerExtensionPrimitives(extensionInfo);
        this._registeredExtensionInfo.set(extensionInfo.id, extensionInfo);
    }

    /**
     * Apply minor cleanup and defaults for optional extension fields.
     * TODO: make the ID unique in cases where two copies of the same extension are loaded.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {ExtensionInfo} extensionInfo - the extension info to be sanitized
     * @returns {ExtensionInfo} - a new extension info object with cleaned-up values
     * @private
     */
    _prepareExtensionInfo (serviceName, extensionInfo) {
        extensionInfo = Object.assign({}, extensionInfo);
        // Compiled templates refer to the extension object as `$$`; only an in-process one can be reached.
        if (!dispatch._isRemoteService(serviceName) && dispatch.services[serviceName]) {
            const instances = this.runtime.extensionInstances || (this.runtime.extensionInstances = {});
            instances[extensionInfo.id] = dispatch.services[serviceName];
            this._runProfileOnInstance(extensionInfo.id, dispatch.services[serviceName]);
        }
        // Allowed ID characters are those matching the regular expression [\w-.]: A-Z, a-z, 0-9, hyphen ("-") and dot (".") .
        if (/[^\w-.]/i.test(extensionInfo.id)) {
            throw new Error('Invalid extension id');
        }
        if (
            !scratchExtension.includes(extensionInfo.id) &&
            this.showCompatibilityWarning
        ) {
            const warningTipText =
                extensionInfo.warningTipText ||
                this.runtime.getFormatMessage()({
                    id: 'gui.extension.compatibilityWarning',
                    default:
                        'This extension is incompatible with Original Scratch.',
                    description:
                        'Give a warning when an extension is not official in Scratch.'
                });
            extensionInfo.warningTipText = warningTipText;
        } else {
            delete extensionInfo.warningTipText;
        }
        extensionInfo.name = extensionInfo.name || extensionInfo.id;
        extensionInfo.blocks = extensionInfo.blocks || [];
        extensionInfo.targetTypes = extensionInfo.targetTypes || [];
        // 整份配置依赖特定实现时，每次注册或刷新都要重新核对。未知版本仍使用扩展自己的声明。
        let profile = this.compileProfiles[extensionInfo.id];
        if (profile && typeof profile.matches === 'function') {
            try {
                if (dispatch._isRemoteService(serviceName) || !profile.matches(dispatch.services[serviceName])) {
                    profile = null;
                }
            } catch (e) {
                log.warn(`compile profile ${extensionInfo.id}: version check failed`, e);
                profile = null;
            }
        }
        extensionInfo.blocks = extensionInfo.blocks.reduce(
            (results, blockInfo) => {
                try {
                    let result;
                    if (
                        typeof blockInfo === 'string' &&
                        blockInfo.startsWith('---')
                    ) {
                        result = blockInfo;
                    } else {
                        result = this._prepareBlockInfo(serviceName, blockInfo, extensionInfo, profile);
                    }
                    results.push(result);
                } catch (e) {
                    // TODO: more meaningful error reporting
                    log.error(
                        `Error processing block: ${
                            e.message
                        }, Block:\n${JSON.stringify(blockInfo)}`
                    );
                }
                return results;
            },
            []
        );
        extensionInfo.menus = extensionInfo.menus || {};
        extensionInfo.menus = this._prepareMenuInfo(
            serviceName,
            extensionInfo.menus
        );
        return extensionInfo;
    }

    /**
     * Prepare extension menus. e.g. setup binding for dynamic menu functions.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {Array.<MenuInfo>} menus - the menu defined by the extension.
     * @returns {Array.<MenuInfo>} - a menuInfo object with all preprocessing done.
     * @private
     */
    _prepareMenuInfo (serviceName, menus) {
        const menuNames = Object.getOwnPropertyNames(menus);
        for (let i = 0; i < menuNames.length; i++) {
            const menuName = menuNames[i];
            let menuInfo = menus[menuName];

            // If the menu description is in short form (items only) then normalize it to general form: an object with
            // its items listed in an `items` property.
            if (!menuInfo.items) {
                menuInfo = {
                    items: menuInfo
                };
                menus[menuName] = menuInfo;
            }
            // If `items` is a string, it should be the name of a function in the extension object. Calling the
            // function should return an array of items to populate the menu when it is opened.
            if (typeof menuInfo.items === 'string') {
                const menuItemFunctionName = menuInfo.items;
                const serviceObject = dispatch.services[serviceName];
                // Bind the function here so we can pass a simple item generation function to Scratch Blocks later.
                menuInfo.items = this._getExtensionMenuItems.bind(
                    this,
                    serviceObject,
                    menuItemFunctionName
                );
            }
        }
        return menus;
    }

    /**
     * Fetch the items for a particular extension menu, providing the target ID for context.
     * @param {object} extensionObject - the extension object providing the menu.
     * @param {string} menuItemFunctionName - the name of the menu function to call.
     * @returns {Array} menu items ready for scratch-blocks.
     * @private
     */
    _getExtensionMenuItems (extensionObject, menuItemFunctionName) {
        // Fetch the items appropriate for the target currently being edited. This assumes that menus only
        // collect items when opened by the user while editing a particular target.
        const editingTarget =
            this.runtime.getEditingTarget() || this.runtime.getTargetForStage();
        const editingTargetID = editingTarget ? editingTarget.id : null;
        const extensionMessageContext =
            this.runtime.makeMessageContextForTarget(editingTarget);

        // TODO: Fix this to use dispatch.call when extensions are running in workers.
        const menuFunc = extensionObject[menuItemFunctionName];
        const menuItems = menuFunc
            .call(extensionObject, editingTargetID)
            // add dynamic menu items from gandi, such as custom skeleton or async asset
            .concat(
                this.runtime.gandi.dynamicMenuItems[menuItemFunctionName] ?? []
            )
            .map(item => {
                item = maybeFormatMessage(item, extensionMessageContext);
                switch (typeof item) {
                case 'object':
                    return [
                        maybeFormatMessage(
                            item.text,
                            extensionMessageContext
                        ),
                        item.value
                    ];
                case 'string':
                    return [item, item];
                default:
                    return item;
                }
            });

        // 菜单常按编辑中的角色现算（造型、声音、克隆体……），没有造型的模块角色这类会算出空表。
        // Blockly 的下拉不收空选项表，原版在这里直接抛错，整个积木栏建到一半就断：只摆了一半、
        // 全叠在左上角。退回一个空占位项，积木照样建出来。
        if (!menuItems || menuItems.length < 1) {
            return [['', '']];
        }
        return menuItems;
    }

    /**
     * Apply defaults for optional block fields.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {ExtensionBlockMetadata} blockInfo - the block info from the extension
     * @param {ExtensionInfo} extensionInfo - the extension this block belongs to; supplies id and menus
     * @param {?object} profile 通过版本检查的编译配置
     * @returns {ExtensionBlockMetadata} - a new block info object which has values for all relevant optional fields.
     * @private
     */
    _prepareBlockInfo (serviceName, blockInfo, extensionInfo, profile) {
        if (blockInfo.blockType === BlockType.XML) {
            blockInfo = Object.assign({}, blockInfo);
            blockInfo.xml = String(blockInfo.xml) || '';
            return blockInfo;
        }

        blockInfo = Object.assign({}, {
            blockType: BlockType.COMMAND,
            terminal: false,
            blockAllThreads: false,
            arguments: {}
        }, blockInfo);
        blockInfo.text = blockInfo.text || blockInfo.opcode;

        /*
         * 可扩展参数段（积木上那对 ➕➖）。
         *
         * 声明写在 getInfo() 的积木上：`expandable`（W4a 的老写法 `variadic` 也
         * 认，翻成同一套）。这里把 `[EXPAND]` 就地展开成起始槽数那么多个具体参数，
         * 于是 `runtime._convertBlockForScratchBlocks` 之后什么都不用知道 —— 它照常
         * 生成积木 JSON 和积木栏 XML，积木栏里那一份自带 shadow 和默认值。
         *
         * 摆在 VM 侧而不是编辑器侧，是因为**远程扩展也要能用**：声明在这里被摊平成
         * 纯数据（函数求值成数组），过一次结构化克隆也活得下来。见
         * `expandable-blocks.js`。
         */
        if (blockInfo.expandable || blockInfo.variadic) {
            applyExpandable(blockInfo, extensionInfo);
        }

        switch (blockInfo.blockType) {
        case BlockType.EVENT:
            if (blockInfo.func) {
                log.warn(
                    `Ignoring function "${blockInfo.func}" for event block ${blockInfo.opcode}`
                );
            }
            break;
        case BlockType.BUTTON:
            if (blockInfo.opcode) {
                log.warn(
                    `Ignoring opcode "${blockInfo.opcode}" for button with text: ${blockInfo.text}`
                );
            }
            blockInfo.callFunc = () => {
                dispatch.call(serviceName, blockInfo.func);
            };
            break;
        case BlockType.LABEL:
            if (blockInfo.opcode) {
                log.warn(`Ignoring opcode "${blockInfo.opcode}" for label: ${blockInfo.text}`);
            }
            break;
        default: {
            if (!blockInfo.opcode) {
                throw new Error('Missing opcode for block');
            }

            const funcName = blockInfo.func || blockInfo.opcode;

            const getBlockInfo = blockInfo.isDynamic ?
                args => args && args.mutation && args.mutation.blockInfo :
                () => blockInfo;
            const callBlockFunc = (() => {
                if (dispatch._isRemoteService(serviceName)) {
                    return (args, util, realBlockInfo) =>
                        dispatch.call(serviceName, funcName, args, util, realBlockInfo)
                            .then(result => {
                                // Scratch is only designed to handle these types.
                                // If any other value comes in such as undefined, null, an object, etc.
                                // we'll convert it to a string to avoid undefined behavior.
                                if (
                                    typeof result === 'number' ||
                                    typeof result === 'string' ||
                                    typeof result === 'boolean'
                                ) {
                                    return result;
                                }
                                return `${result}`;
                            });
                }

                // avoid promise latency if we can call direct
                const serviceObject = dispatch.services[serviceName];
                if (!serviceObject[funcName]) {
                    // The function might show up later as a dynamic property of the service object
                    log.warn(
                        `Could not find extension block function called ${funcName}`
                    );
                }

                return (args, util, realBlockInfo) => {
                    if (serviceObject[funcName]) {
                        return serviceObject[funcName](
                            args,
                            util,
                            realBlockInfo
                        );
                    }
                    log.error(
                        `Warning: the method '${funcName}' in the ${serviceObject.constructor.name} has not been implemented yet.`
                    );
                };
            })();

            if (!blockInfo.isDynamic && !dispatch._isRemoteService(serviceName)) {
                // The common case -- an extension running in this page, a block with fixed info -- in one
                // function instead of three. This runs for every extension block the project executes, tens
                // of thousands of times a frame in extension-heavy projects, and each block gets a function of
                // its own with the method name written in: closures made in this loop would share one set of
                // inline caches, which a few dozen different blocks turn megamorphic, so nothing is inlined.
                // Same lookup on every call, same method-call `this`.
                const serviceObject = dispatch.services[serviceName];
                const name = JSON.stringify(funcName);
                // eslint-disable-next-line no-new-func
                blockInfo.func = new Function('serviceObject', 'blockInfo', 'missing', `return function (args, util) {
                    if (serviceObject[${name}]) return serviceObject[${name}](args, util, blockInfo);
                    missing();
                };`)(serviceObject, blockInfo, () => log.error(
                    `Warning: the method '${funcName}' in the ${serviceObject.constructor.name} has not been implemented yet.`
                ));
            } else {
                blockInfo.func = (args, util) => {
                    const realBlockInfo = getBlockInfo(args);
                    // TODO: filter args using the keys of realBlockInfo.arguments? maybe only if sandboxed?
                    return callBlockFunc(args, util, realBlockInfo);
                };
            }

            /*
             * What the compiler may assume about this block (see compiler/extension-compile.js).
             * The extension's own `compile` wins; a profile shipped with the editor fills in for
             * extensions nobody maintains any more.
             */
            const fromProfile = typeof blockInfo.compile === 'undefined' && profile && profile.blocks &&
                Object.prototype.hasOwnProperty.call(profile.blocks, blockInfo.opcode) &&
                (!profile.matches || (!blockInfo.isDynamic && funcName === blockInfo.opcode));
            if (fromProfile) {
                blockInfo.compile = profile.blocks[blockInfo.opcode];
            }
            const compileSpec = ExtensionCompile.normalize(blockInfo, extensionInfo.id);
            if (fromProfile && compileSpec && typeof profile.isCurrent === 'function') {
                const instance = dispatch.services[serviceName];
                compileSpec.isCurrent = block => profile.isCurrent(instance, funcName, block);
            }
            if (fromProfile && compileSpec && typeof blockInfo.compile.fuse === 'function') {
                compileSpec.fuse = blockInfo.compile.fuse;
            }
            if (compileSpec) blockInfo.compileSpec = compileSpec;
            this._installFastPath(profile, blockInfo, serviceName);
            // 编辑器只补了同步声明时，仍可针对原方法做热点优化。扩展自己的声明和替身优先。
            const syncOnly = fromProfile && compileSpec && compileSpec.sync && !compileSpec.js &&
                !compileSpec.fuse && !blockInfo.compile.fast;
            if ((typeof blockInfo.compile === 'undefined' || syncOnly) && !blockInfo.isDynamic && !dispatch._isRemoteService(serviceName) &&
                (blockInfo.blockType === BlockType.REPORTER || blockInfo.blockType === BlockType.BOOLEAN)) {
                ExtensionExpression.register(blockInfo.func, dispatch.services[serviceName], funcName);
            }
            break;
        }
        }

        return blockInfo;
    }

    /**
     * Register a compile profile: the `compile` fields for an extension's blocks, supplied by the
     * editor instead of the extension. Applies to extensions loaded after this call; a block whose
     * extension declares its own `compile` keeps that.
     * @param {{id: string, blocks: object}} profile Extension id and a map of opcode to `compile` value.
     */
    addCompileProfile (profile) {
        if (!profile || typeof profile.id !== 'string' || !profile.blocks) {
            throw new Error('compile profile needs an id and a blocks map');
        }
        this.compileProfiles[profile.id] = profile;
    }

    /**
     * A profile may have an `onInstance(extension, runtime)` hook: it is given the in-process extension object
     * once, when the extension registers -- before anything the extension defers (timers, the first frame) has
     * run. The editor uses it to swap a known extension's own slow helper for an equivalent one, under the
     * same kind of version check as a `fast` stand-in. Anything it throws is reported and ignored.
     * @param {string} extensionId The extension's id.
     * @param {object} serviceObject The extension object.
     */
    _runProfileOnInstance (extensionId, serviceObject) {
        const profile = this.compileProfiles[extensionId];
        if (!profile || typeof profile.onInstance !== 'function') return;
        if (!this._profiledInstances) this._profiledInstances = new WeakSet();
        if (this._profiledInstances.has(serviceObject)) return;
        this._profiledInstances.add(serviceObject);
        try {
            const cleanup = profile.onInstance(serviceObject, this.runtime);
            if (typeof cleanup === 'function') this._profileCleanups.set(serviceObject, cleanup);
        } catch (e) {
            log.warn(`compile profile ${extensionId}: onInstance failed`, e);
        }
    }

    /**
     * A profile may give a block a `fast` function: a stand-in the editor ships for a heavy block of an
     * extension it knows, which answers the common case itself and hands everything else to the block.
     * It is called exactly like the block -- `fast(args, util, extension, block)`, where `block(args,
     * util)` is the real one -- so it serves the interpreter and the compiler alike.
     *
     * A stand-in is a copy of the extension's logic, so it is only installed while the extension is the
     * version it was written against: the profile's `fastGuard(extension, runtime)` checks that (by
     * hashing the source of the methods the stand-in mirrors) and is asked once per extension instance.
     * @param {?object} profile The compile profile of the block's extension.
     * @param {object} blockInfo The block, with `func` already set up.
     * @param {string} serviceName The extension's service.
     */
    _installFastPath (profile, blockInfo, serviceName) {
        const entry = blockInfo.compile;
        if (!profile || !entry || typeof entry !== 'object' || typeof entry.fast !== 'function') return;
        if (profile.blocks[blockInfo.opcode] !== entry) return; // the extension's own compile field
        if (blockInfo.isDynamic || dispatch._isRemoteService(serviceName)) return;
        const serviceObject = dispatch.services[serviceName];
        if (!serviceObject || typeof profile.fastGuard !== 'function') return;
        if (!this._fastGuards) this._fastGuards = new WeakMap();
        let passes = this._fastGuards.get(serviceObject);
        if (typeof passes === 'undefined') {
            try {
                passes = Boolean(profile.fastGuard(serviceObject, this.runtime));
            } catch (e) {
                passes = false;
            }
            this._fastGuards.set(serviceObject, passes);
            if (!passes) log.warn(`compile profile ${profile.id}: extension differs from the known version, fast paths off`);
        }
        if (!passes) return;
        const fast = entry.fast;
        const block = blockInfo.func;
        blockInfo.func = (args, util) => fast(args, util, serviceObject, block);
    }

    /**
     * @description register gandi extension when developer load custom extension
     * @param {string} id extension id
     * @param {string} url extension url
     */
    saveWildExtensionsURL (id, url) {
        this.runtime.gandi.addWildExtension({id, url});
        // check if wild extension js is in sb3 assets
        if (this.runtime.gandi.isExtensionURLInGandiAssets(url)) {
            const extInfo = this._customExtensionInfo[id] || this._officialExtensionInfo[id];
            extInfo.replaceable = true;
        }
    }

    // Evaluate a trusted local file with the normal Scratch API, but defer registration to
    // the editor so collision checks run before the VM or project catalogue is changed.
    async readDevelopmentExtension (evaluate, guard = () => {}, signal) {
        let dispose;
        return withScratchAPI(this.vm, async () => {
            const mod = await evaluate();
            guard();
            const registrations = global.IIFEExtensionInfoList || [];
            if (registrations.length > 1) throw new Error('Upload one extension per file');
            let exported = mod.default || global.tempExt?.Extension;
            if (exported && typeof exported === 'function' && !isConstructor(exported)) {
                exported = await exported();
                guard();
            }
            const instance = registrations[0]?.extensionInstance ||
                (typeof exported === 'function' ? new exported(this.runtime) : exported);
            if (!instance || typeof instance.getInfo !== 'function') {
                throw new Error('Expected Scratch.extensions.register(instance) or an exported extension');
            }
            return {mod, instance, dispose: () => dispose && dispose()};
        }, {guard, signal, onRelease: release => { dispose = release; }});
    }

    async loadExternalExtensionById (extensionId, shouldReplace = false, guard = () => {}, signal, construct) {
        const context = this._extensionLoadContext(guard, signal);
        try {
            context.guard();
            if (this.isExtensionLoaded(extensionId) && !shouldReplace) return;
            return await withScratchAPI(this.vm, async () => {
                context.guard();
                const extension = await context.wait(this.getExternalExtensionConstructor(extensionId, context.guard));
                context.guard();
                const instance = construct && isConstructor(extension) ? construct(extension) : extension;
                this.registerExtension(extensionId, instance, shouldReplace, context.guard);
                return extensionId;
            }, {guard: context.guard, signal: context.signal});
        } finally {
            context.dispose();
        }
    }

    isValidExtensionURL (extensionURL) {
        try {
            const parsedURL = new URL(extensionURL);
            return (
                parsedURL.protocol === 'https:' ||
                parsedURL.protocol === 'http:' ||
                // Local extension files are installed from a data: URL built by
                // the editor. Only explicit user actions reach this path; remote
                // and project-saved extensions still use the normal load path.
                parsedURL.protocol === 'data:'
            );
        } catch (e) {
            return false;
        }
    }

    injectExtension (extensionId, extension) {
        this.builtinExtensions[extensionId] = () => extension;
    }

    isExternalExtension (extensionId) {
        return (
            Object.hasOwnProperty.call(officialExtension, extensionId) ||
            Object.hasOwnProperty.call(customExtension, extensionId)
        );
    }

    _disposeProfileInstance (instance) {
        const cleanup = this._profileCleanups.get(instance);
        this._profileCleanups.delete(instance);
        if (cleanup) {
            try { cleanup(); } catch (error) { log.warn('Trusted extension profile cleanup failed', error); }
        }
    }

    clearLoadedExtensions () {
        this._projectGeneration = (this._projectGeneration || 0) + 1;
        if (this._extensionLoadController) {
            this._extensionLoadController.abort(Object.assign(
                new Error('Project changed during extension load'), {code: 'E_PROJECT_CHANGED'}));
        }
        this._extensionLoadController = new AbortController();
        // Do not share a cancelled service preparation with the next project.
        this._gandiExternalExtensionServicesLoading = null;
        // 后台 VM 换作品只清自己的服务、schema 和实例，不动别的 VM。
        this._registeredExtensionInfo.forEach((info, id) => {
            if (this.runtime._blockInfo.some(category => category.id === id)) this.runtime.removeExtensionPrimitives(id);
            // runtime.dispose 已清分类表但未清原语；使用本管理器保存的精确 opcode，不猜 id 前缀。
            info.blocks.forEach(block => {
                if (block.opcode) {
                    const opcode = `${id}_${block.opcode}`;
                    delete this.runtime._primitives[opcode];
                    delete this.runtime._hats[opcode];
                }
            });
            if (this.runtime.extensionInstances) delete this.runtime.extensionInstances[id];
        });
        for (const instance of [...this._profileCleanups.keys()]) this._disposeProfileInstance(instance);
        this._ownedExtensionServices.forEach((provider, serviceName) => {
            if (dispatch.services[serviceName] === provider) delete dispatch.services[serviceName];
        });
        this._ownedExtensionServices.clear();
        this._registeredExtensionInfo.clear();
        this._loadedExtensions.clear();
    }

    addOfficialExtensionInfo (obj) {
        const {Extension, ...ext} = obj;
        const extensionId = ext.info && ext.info.extensionId;
        if (!extensionId) {
            throw new Error('extensionId not found, add extensionInfo failed');
        }

        this._officialExtensionInfo[extensionId] = ext;
        officialExtension[extensionId] = Extension;
    }

    addCustomExtensionInfo (obj, url) {
        const {Extension, ...ext} = obj;
        const extensionId = ext.info && ext.info.extensionId;
        if (!extensionId) {
            throw new Error('extensionId is null in extensionInfo');
        }
        if (this.isExtensionIdReserved(extensionId)) {
            throw new Error(`extensionId: '${extensionId}' is reserved in Scratch, please change another one.`);
        }
        if (url) {
            ext.url = url;
        }
        this._customExtensionInfo[extensionId] = ext;
        if (isConstructor(Extension)) {
            customExtension[extensionId] = () => Extension;
        } else {
            customExtension[extensionId] = Extension;
        }
    }

    updateExternalExtensionConstructor (extensionId, func) {
        // only exts from gandi ext service need update constructor when it is a IIFE
        if (officialExtension[extensionId]) {
            officialExtension[extensionId] = func;
        }
    }

    async getExternalExtensionConstructor (extensionId, guard = () => {}) {
        guard();
        const externalExt = {
            ...officialExtension,
            ...customExtension
        };
        const func = externalExt[extensionId];
        if (typeof func === 'function') {
            // all extension is warp in a function, so we need to call it to get the extension class
            // it returns has three possibility by different extension source or template
            const extClass = await func();
            guard();
            if (
                extClass &&
                extClass.__esModule &&
                extClass.default &&
                isConstructor(extClass.default)
            ) {
                // 1. return a es modules which from gandi ext lib
                // cache the constructor
                externalExt[extensionId] = () => extClass.default;
                return extClass.default;
            } else if (isConstructor(extClass)) {
                // 2. return a constructor
                return extClass;
            }
            // 3. return a IIFE which called global Scratch.extensions.register to register
            //      extension obj will be added in IIFEExtensionInfoList
            const needRegister = global.IIFEExtensionInfoList &&
            global.IIFEExtensionInfoList.find(({extensionObject}) => extensionObject.info.extensionId === extensionId);
            if (needRegister) {
                // update extension constructor
                this.updateExternalExtensionConstructor(extensionId, needRegister.extensionObject.Extension);
                return needRegister.extensionInstance;
            }
        }
        throw new Error(`Extension not found: ${extensionId}`);
    }

    /**
     * Loads an external extension to the library.
     *
     * @param {string} url - The URL of the external extension.
     * @param {boolean} [shouldReplace=false] - Whether to replace existing extensions with the same ID.
     * @param {boolean} [disallowIIFERegister=false] - Whether to disallow registering extensions using IIFE.
     * @returns {Promise<{onlyAdded: string[], addedAndLoaded: string[]}>} - A promise that resolves with an object containing two arrays: `onlyAdded` and `addedAndLoaded`.
     * - `onlyAdded` contains the IDs of the extensions that were only added to the library.
     * - `addedAndLoaded` contains the IDs of the extensions that were both added to the library and loaded.
     * @throws {Error} - If an error occurs while loading the extension.
     */
    async loadExternalExtensionToLibrary (url, shouldReplace = false, disallowIIFERegister = false,
        guard = () => {}, signal) {
        const context = this._extensionLoadContext(guard, signal);
        const current = context.guard;
        const onlyAdded = [];
        const addedAndLoaded = [];
        try {
            current();
            const rewritten = await context.wait(this.securityManager.rewriteExtensionURL(url));
            current();
            // Preparation has no Scratch globals and no executable DOM nodes. Cancelled fetches
            // settle even if a platform/mock fetch ignores AbortSignal and completes much later.
            const prepared = await context.wait(prepareExtensionScript(rewritten, {
                guard: current, signal: context.signal
            }));
            current();
            return await withScratchAPI(this.vm, () => new Promise((resolve, reject) => {
                current();
                createdScriptLoader({
                    url: rewritten,
                    prepared,
                    guard: current,
                    signal: context.signal,
                    onSuccess: async () => {
                        current();
                        // Read records before awaits; never pick up a subsequent scope's globals.
                        const iife = global.IIFEExtensionInfoList;
                        const extensionLib = global.ExtensionLib;
                        const tempExt = global.tempExt;
                        const service = global.scratchExtensions;
                        if (iife) {
                            for (const {extensionObject, extensionInstance} of iife) {
                                current();
                                this.addCustomExtensionInfo(extensionObject, url);
                                current();
                                if (disallowIIFERegister) onlyAdded.push(extensionObject.info.extensionId);
                                else {
                                    this.registerExtension(extensionObject.info.extensionId, extensionInstance, shouldReplace, current);
                                    current();
                                    addedAndLoaded.push(extensionObject.info.extensionId);
                                }
                            }
                        }
                        if (extensionLib) {
                            const lib = await context.wait(extensionLib);
                            current();
                            for (const obj of Object.values(lib)) {
                                current();
                                this.addCustomExtensionInfo(obj, url);
                                onlyAdded.push(obj.info.extensionId);
                            }
                        }
                        if (tempExt) {
                            current();
                            this.addCustomExtensionInfo(tempExt, url);
                            onlyAdded.push(tempExt.info.extensionId);
                        }
                        if (service) {
                            current();
                            const {default: lib} = await context.wait(service.default());
                            current();
                            for (const [key, obj] of Object.entries(lib)) {
                                current();
                                if (!(obj.info && obj.info.extensionId)) {
                                    obj.info = obj.info || {};
                                    obj.info.extensionId = key;
                                }
                                this.addOfficialExtensionInfo(obj);
                                onlyAdded.push(obj.info.extensionId);
                            }
                        }
                        current();
                        if (onlyAdded.length || addedAndLoaded.length) this.runtime.emit('EXTENSION_LIBRARY_UPDATED');
                        resolve({onlyAdded, addedAndLoaded});
                    },
                    onError: reject
                }).catch(reject);
            }), {guard: current, signal: context.signal});
        } finally {
            // Global cleanup is owned by withScratchAPI before it releases the next queued load.
            context.dispose();
        }
    }


    /**
     * Checks if an extension ID is reserved.
     *
     * @param {string} extensionId - The extension ID to check.
     * @returns {boolean} - Returns `false` if the extension ID is not reserved, `true` otherwise.
     */
    isExtensionIdReserved (extensionId) {
        if (reservedExtId.includes(extensionId)) {
            return true;
        }
        if (reservedExtId.find(prefix => extensionId.startsWith(`${prefix}_`))) {
            return true;
        }
        return false;
    }

    getLoadedExtensionURLs () {
        const loadURLs = {};
        Array.from(this._loadedExtensions.keys()).forEach(extId => {
            const ext = this._customExtensionInfo[extId] || this._officialExtensionInfo[extId];
            if (ext && ext.url) {
                loadURLs[extId] = ext.url;
            }
        })
        return loadURLs;
    }

    deleteExtensionById (extensionId) {
        if (extensionId === 'gandiScene' && this.runtime.scenes && this.runtime.scenes.hasMultipleScenes()) {
            // 场景积木栏是多场景作品的一部分：卸了它场景之间就没法切换
            throw new Error('有多个场景时不能卸载', {
                cause: {code: 'SCENES_IN_USE', values: this.runtime.scenes.scenes.map(scene => scene.name)}
            });
        }
        const inUseBlockOps = new Set(allProjectTargets(this.runtime)
            .map(({blocks}) => Object.values(blocks._blocks).map(b => b.opcode))
            .flat()
            .filter(op => op.startsWith(`${extensionId}_`))
            .map(op => op.substring(extensionId.length + 1))
        );
        unloadedOpsOfExtension(this.runtime, extensionId).forEach(op => inUseBlockOps.add(op));
        if (inUseBlockOps.size > 0) {
            throw new Error(`delete extension failed id=${extensionId}`, {
                cause: {code: 'OPCODE_IN_USE', values: Array.from(inUseBlockOps)}
            });
        }

        // delete extension service
        const serviceName = this._loadedExtensions.get(extensionId);
        this._disposeProfileInstance(this._ownedExtensionServices.get(serviceName));
        if (dispatch.services[serviceName] === this._ownedExtensionServices.get(serviceName)) {
            delete dispatch.services[serviceName];
        }
        this._ownedExtensionServices.delete(serviceName);
        this._loadedExtensions.delete(extensionId);
        // delete extension info
        delete this._customExtensionInfo[extensionId];
        delete customExtension[extensionId];
        // delete as wild extension if it is
        this.runtime.gandi.deleteWildExtension(extensionId);
        // delete extension in runtime
        this.runtime.removeExtensionPrimitives(extensionId);
        this._registeredExtensionInfo.delete(extensionId);
        if (this.runtime.extensionInstances) delete this.runtime.extensionInstances[extensionId];

        // delete monitor if extension has
        this.runtime.getMonitorState()
            .filter(monitorData => monitorData.opcode.startsWith(`${extensionId}_`))
            .forEach(monitorData => {
                this.runtime.monitorBlocks.deleteBlock(monitorData.id);
                this.runtime.requestRemoveMonitor(monitorData.id);
            });
        // delete a extension should change project to unsaved
        this.runtime.emitProjectChanged();
    }

    getReplaceableExtensionInfo () {
        const allExtInfo = {...this._customExtensionInfo,
            ...this._officialExtensionInfo};
        const allReplaceable = Object.values(allExtInfo).filter(ext => ext.replaceable);
        const allLoaded = Array.from((this._loadedExtensions.keys()));
        return allReplaceable.filter(elem => allLoaded.includes(elem.info.extensionId));
    }

    getExtensionInfoById (extensionId) {
        return this._customExtensionInfo[extensionId] || this._officialExtensionInfo[extensionId];
    }

    replaceExtensionWithId (newId, oldId) {
        const runtime = this.runtime;
        const incomingExt = runtime._blockInfo.find(block => block.id === newId);
        const incomingBlocks = incomingExt.blocks;
        const incomingOpsSet = new Set(incomingBlocks.map(b => b.info.opcode).filter(Boolean));

        const oldExt = runtime._blockInfo.find(block => block.id === oldId);

        /*
         * 替换扩展会就地把活 target 的 opcode 从 oldId_ 改写成 newId_，而卸载场景的快照 JSON
         * 改不到：换完那个场景一重载全是未知积木。先装回来再换。
         */
        const blockedScenes = runtime.scenes && runtime.scenes.unloadedScenesUsingExtension ?
            runtime.scenes.unloadedScenesUsingExtension(oldExt.id) : [];
        if (blockedScenes.length > 0) {
            throw new Error(`extension ${oldExt.id} is used by unloaded scenes`, {
                cause: {code: 'SCENES_UNLOADED', values: blockedScenes}
            });
        }

        const currOpsSet = new Set(
            allProjectTargets(runtime)
                .map(({blocks}) => Object.values(blocks._blocks).map(b => b.opcode))
                .flat()
                .filter(op => op.startsWith(`${oldExt.id}_`))
                .map(op => op.substring(oldExt.id.length + 1))
        );
        const diff = currOpsSet.difference(incomingOpsSet);
        if (diff.size > 0) {
            // opcode in use are not fully match,revert replacement
            this.deleteExtensionById(incomingExt.id);
            throw new Error(`opcodes are not fully covered in new extension ${incomingExt.id}`, {
                cause: {code: 'OPCODE_NOT_FOUND', values: Array.from(diff)}
            });
        } else {
            // TODO: allow type change, auto fix all block connection error cause by type change
            const typeChangedBlocks = oldExt.blocks.filter(a => incomingBlocks.find(b => {
                if (a.info && b.info) {
                    return a.info.opcode === b.info.opcode && a.info.blockType !== b.info.blockType;
                }
                return false;
            }));
            if (typeChangedBlocks.length > 0) {
                throw new Error(`extension replace fail new = ${newId} old=${oldId}`, {
                    cause: {code: 'BLOCK_TYPE_CHANGED', values: typeChangedBlocks.map(b => b.info.opcode)}
                });
            }
            // do fully replace
            allProjectTargets(runtime).forEach(
                ({blocks}) => Object.values(blocks._blocks).forEach(
                    b => {
                        if (b.opcode.startsWith(`${oldExt.id}_`)) {
                            b.opcode = `${incomingExt.id}_${b.opcode.substring(oldExt.id.length + 1)}`;
                        }
                    }
                )
            );
            // reset cache
            runtime.resetAllCaches();
            this.deleteExtensionById(oldExt.id);
        }
    }

    isExtensionURLLoaded (extensionURL) {
        const all = this.getLoadedExtensionURLs()
        return Object.values(all).includes(extensionURL);
    }
    getExtensionURLs () {
        return this.getLoadedExtensionURLs();
    }
}

module.exports = ExtensionManager;
