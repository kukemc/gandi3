import {getRegistry} from '@gandi-engine/fx-core/src/registry.js';
import {sceneViewOf} from '@gandi-engine/fx-core/src/host.js';
import {sceneClockOf} from '@gandi-engine/fx-core/src/scene-clock.js';
import {TilemapTerrain} from './tilemap-terrain.js';
import {ShapeCache} from './shape-cache.js';
import {LiquidQueries} from './liquid-queries.js';
import {LiquidEvents} from './liquid-events.js';
import {PointGroups} from './point-groups.js';
import {PointRenderer} from './point-renderer.js';
import {SoftRenderer} from './soft-renderer.js';
import {SoftTargets} from './soft-targets.js';
import {RopeRenderer} from './rope-renderer.js';
import {SoftRopes} from './ropes.js';
import {SoftNodes} from './soft-nodes.js';
import {ParticleCoupling} from './particle-coupling.js';
import {StageDrag} from './drag.js';
import {Platformer} from './platformer.js';
import {Characters} from './characters.js';
import {WaterBodies} from './water.js';
import {WaterRenderer} from './water-renderer.js';
import {WorldPrewarm} from './prewarm.js';
import {PhysicsCommands} from './structure-commands.js';
import {PhysicsScripts} from './script-runtime.js';
import {DeferredConfig, validateSavedShape} from './deferred-config.js';
import {acquireStepFrame} from '@gandi-engine/fx-core/src/step-frame.js';
import {PhysicsDebug} from './debug.js';
import {ForeignPoseControl} from './foreign-pose.js';
import {
    NAME,
    normalizeWorld,
    LIMITS,
    copy,
    CONFIG_KEY,
    normalizeBody,
    merge,
    VERSION,
    BUILD,
    maskBits,
    UNIT_SCALE
} from './config.js';
import {PhysicsWorld} from './world.js';
import {
    resolveTargetReference,
    rebaseBoundCostume,
    targetPersistentId,
    ensureTargetReference,
    resolveSoftTarget
} from './target-reference.js';
import {cameraMismatch, targetSpace} from './target-camera.js';
import {normalizeField} from './fields.js';
import {resolveCostume, costumeReference, costumeIs} from '@gandi-engine/fx-core/src/costume-sources.js';
import {captureWorldCheckpoint, restoreWorldCheckpoint} from './world-checkpoint.js';
import {worldRuntimeSnapshot} from './runtime-snapshot.js';
import {DepthSorter} from './depth-sort.js';

const uid = () =>
    globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const writable = (object, key) => {
    for (let at = object; at; at = Object.getPrototypeOf(at)) {
        const d = Object.getOwnPropertyDescriptor(at, key);
        if (d) return 'value' in d ? d.writable !== false : !!d.set;
    }
    return Object.isExtensible(object);
};
const wrap180 = angle => ((((angle + 180) % 360) + 360) % 360) - 180;
/** 世界配置里要存的那一份：视角不存（一个场景只有一份，在场景公共节 `scene.world.view`）。 */
const savedWorld = config => {
    const {view: _view, ...rest} = copy(config);
    return rest;
};
/** 世界设置里从场景那一节同步过来的几项（rig.js 的 createWorldSync）：不用物理自己再存一遍。 */
const SCENE_WORLD_KEYS = [
    'groundFriction',
    'gravityX',
    'gravityY',
    'timeScale',
    'boundary',
    'interpolate',
    'clock',
    'mouseDrag'
];
const worldBeyondScene = config => {
    const rest = savedWorld(config);
    for (const key of SCENE_WORLD_KEYS) delete rest[key];
    return JSON.stringify(rest);
};
/**
 * 存进作品之前收拾一遍：空的不写，能从别处重新得到的不写。
 *
 * 新作品里物理自己没有东西要存 —— 身体在角色的装配数据里，世界设置在场景上，积木建的东西不进
 * 作品 —— 剩下的就是一个版本号。老作品里存着的关节、液体、软体、另起的世界原样留着。存得少，
 * 以后要改内部的写法就不用背着存档；协作时这一块也不会两个人互相盖。
 */
const compactSaved = state => {
    const out = {v: state.v};
    if (state.on === false) out.on = false;
    const stock = worldBeyondScene(normalizeWorld({id: 'default'}));
    const worlds = (state.worlds || []).filter(w => w.id !== 'default' || worldBeyondScene(w) !== stock);
    if (worlds.length) out.worlds = worlds;
    for (const key of ['bodies', 'joints', 'fields', 'initials']) if (state[key]?.length) out[key] = state[key];
    const groups = (state.pointGroups || []).filter(g => g.groups?.length);
    if (groups.length) out.pointGroups = groups;
    const softs = (state.softBodies || []).filter(g => g.objects?.length);
    if (softs.length) out.softBodies = softs;
    if (state.scripts?.modules?.length || state.scripts?.bindings?.length) out.scripts = state.scripts;
    return out;
};
/**
 * 旧存档读进来转一次。没有 `v` 的是 2 之前的：
 * - 版本号原来叫 `version`，总开关原来叫 `enabled`（现在是 `on`，和别处的开关一个写法）；
 * - 世界里存着一份视角（和场景设置重复）：丢掉，视角只认场景公共节那一份；
 * - `particleBindings`（积木「把发射器接入物理」留下的）：那三块积木没有了，接不接物理是粒子效果
 *   自己的设置，这一份丢掉。
 */
const migrateSaved = state => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
    if (Number(state.v) >= VERSION) return state;
    const {version: _version, particleBindings: _bindings, enabled, ...next} = state;
    if (next.on === undefined && enabled !== undefined) next.on = enabled !== false;
    const stripView = config => (config && typeof config === 'object' ? savedWorld(config) : config);
    if (Array.isArray(next.worlds)) next.worlds = next.worlds.map(stripView);
    if (Array.isArray(next.initials))
        next.initials = next.initials.map(initial =>
            initial?.snapshot?.config
                ? {...initial, snapshot: {...initial.snapshot, config: stripView(initial.snapshot.config)}}
                : initial
        );
    return {...next, v: VERSION};
};

const poseOf = target => {
    const rendered = target._getRenderedDirectionAndScale?.(),
        scale = rendered?.scale || target._size2d || [target.size ?? 100, target.size ?? 100];
    return {
        x: target.x || 0,
        y: target.y || 0,
        direction: rendered?.direction ?? target.direction ?? 90,
        scaleX: scale[0] / 100,
        scaleY: scale[1] / 100
    };
};
export class PhysicsController {
    constructor(runtime, {now = () => performance.now()} = {}) {
        this.runtime = runtime;
        this.registry = getRegistry(runtime);
        this.registry.getCapability('physics')?.dispose?.();
        this.version = VERSION;
        this.build = BUILD;
        this.worlds = new Map();
        this.objects = new Map();
        this.targets = new Map();
        this.pending = new Map();
        this.cloneHooks = new Map();
        // 装配管着身体的那些角色（rig.js 记进来）：它们的身体不进物理自己的存档
        this.rigTargets = new WeakSet();
        this.cloneSource = null;
        this.cache = new ShapeCache(runtime);
        this.events = [];
        this.errors = [];
        this.now = now;
        this.lastTime = null;
        this.stopped = true;
        this.paused = false;
        this.disposed = false;
        this.writing = 0;
        this.revision = 0;
        this.persistTimer = null;
        this.cloneCounter = 0;
        this.state = {v: VERSION, enabled: true, worlds: [], bodies: [], joints: []};
        const on = (event, callback) => {
            runtime.on?.(event, callback);
            this.events.push([event, callback]);
        };
        on('AFTER_EXECUTE', () => this.tick());
        // 物理写完位置以后排前后遮挡；物理停着时脚本挪的角色也照排
        this.depth = new DepthSorter(this);
        on('AFTER_EXECUTE', () => {
            if (this.disposed) return;
            try {
                this.depth.sort();
            } catch (error) {
                this.error(error);
            }
        });
        on('PROJECT_START', () => {
            this.foreignPose?.reset();
            this.start();
        });
        on('PROJECT_STOP_ALL', () => this.stop());
        on('STAGE_SIZE_CHANGED', (width, height) => {
            for (const world of this.worlds.values()) world.setStageSize(width, height);
        });
        on('PROJECT_RUN_PAUSE', () => {
            this.paused = true;
            this.lastTime = null;
        });
        on('PROJECT_RUN_RESUME', () => {
            this.paused = false;
            this.lastTime = null;
        });
        on('PROJECT_LOADED', () => {
            this.ready = this.loadState();
        });
        on('RUNTIME_DISPOSED', () => this.dispose());
        on('targetWasCreated', (target, source) => this.targetCreated(target, source));
        on('targetWasRemoved', target => this.removeTarget(target));
        this.liquidQueries = new LiquidQueries();
        this.liquidEvents = new LiquidEvents(this);
        this.pointGroups = new PointGroups(this);
        this.pointRenderer = new PointRenderer(this);
        this.softRenderer = new SoftRenderer(this);
        this.softTargets = new SoftTargets(this);
        this.ropeRenderer = new RopeRenderer(this);
        this.ropes = new SoftRopes(this);
        this.softNodes = new SoftNodes(this);
        this.particleCoupling = new ParticleCoupling(this);
        this.stageDrag = new StageDrag(this);
        this.platformer = new Platformer(this);
        this.characters = new Characters(this);
        this.waters = new WaterBodies(this);
        this.waterRenderer = new WaterRenderer(this);
        this.prewarmer = new WorldPrewarm(this);
        this.tilemapTerrain = new TilemapTerrain(this);
        this.commands = new PhysicsCommands(this);
        this.scripts = new PhysicsScripts(this);
        this.deferred = new DeferredConfig();
        this.frameLease = acquireStepFrame(runtime);
        this.stepFrame = this.frameLease.context;
        // 按场景的引擎时钟（fx-core，光照和粒子也用它）：这里只拿它判断「这个场景是不是暂停了」
        this.sceneClock = sceneClockOf(runtime);
        this.debug = new PhysicsDebug(this);
        this.foreignPose = new ForeignPoseControl(this);
        on('EXTENSION_ADDED', () => this.foreignPose.sync());
        this.foreignPose.sync();
        this.poseOwnerName = NAME;
        this.unregister = this.registry.registerProvider(
            'physics',
            {physics: true, physicsWorldsVersion: 1, surfaces: true, targetPoseOwner: true},
            this
        );
        this.ready = this.loadState();
    }
    error(error) {
        // 创建途中被取消、还在创建：都是正常的时序，不当成错误
        if (error?.cancelled || error?.pending) return {ok: false, reason: String(error.message)};
        // 是哪个角色的哪块积木：错误只进调试面板时人还能对着积木找，交给 CLI 时没有这一句就无从查起
        const thread = this.runtime.sequencer?.activeThread,
            blockId = thread?.peekStack?.(),
            opcode = blockId ? thread.target?.blocks?.getBlock?.(blockId)?.opcode : undefined;
        const item = {
            time: Date.now(),
            message: String(error?.message || error),
            ...(thread?.target || this.blockTarget ? {target: (thread?.target ?? this.blockTarget).getName?.()} : {}),
            ...(opcode ? {opcode} : {}),
            ...(this.loadingConfiguration ? {source: 'configuration', generation: this.loading} : {})
        };
        this.errors.push(item);
        if (this.errors.length > 64) this.errors.shift();
        return {ok: false, reason: item.message};
    }
    currentErrors() {
        return this.errors.filter(e => !e.supersededBy);
    }
    latestError() {
        for (let i = this.errors.length - 1; i >= 0; i--) if (!this.errors[i].supersededBy) return this.errors[i];
        return null;
    }
    finishLoadDiagnostics(token) {
        for (const item of this.errors)
            if (item.source === 'configuration' && item.generation < token && !item.supersededBy)
                item.supersededBy = token;
    }
    createWorld(input = {}) {
        const config = normalizeWorld(input);
        if (this.worlds.has(config.id)) throw Error('世界 ID 已存在');
        if (this.worlds.size >= LIMITS.worlds) throw Error('物理世界数量超过预算');
        const world = new PhysicsWorld(config);
        world.setStageSize(this.runtime?.stageWidth, this.runtime?.stageHeight);
        world.pointError = error => this.error(error);
        world.stepFrame = this.stepFrame;
        world.participants.add(this.particleCoupling);
        world.participants.add(this.softTargets);
        world.participants.add(this.scripts);
        world.afterSuccessfulStep = () => this.commands.flush(world);
        world.events.onPush = event => this.scripts.events.queue(world, event);
        world.onSoftRemoved = record => {
            this.softTargets.recordRemoved(world, record);
            this.ropes.recordRemoved(world, record);
        };
        this.worlds.set(world.id, world);
        world.beforeStep = dt => this.beforeStep(world, dt);
        world.afterStep = dt => this.afterStep(world, dt);
        return world;
    }
    world(id = 'default') {
        const w = this.worlds.get(String(id));
        if (!w) throw Error('找不到物理世界：' + id);
        return w;
    }
    targetFor(reference) {
        try {
            return resolveTargetReference(this.runtime, reference);
        } catch (error) {
            this.error(error);
            return null;
        }
    }
    savedBody(config, target) {
        const next = copy(config);
        if (!next.target) return next;
        if (!target)
            try {
                target = resolveTargetReference(this.runtime, next.target);
            } catch {
                return next;
            }
        for (const shape of next.shapes || []) shape.source = rebaseBoundCostume(shape.source, next.target, target);
        for (const key of Object.keys(next.contourSources || {}))
            next.contourSources[key] = rebaseBoundCostume(next.contourSources[key], next.target, target);
        next.target = {
            ...next.target,
            name: target.getName?.() || target.sprite?.name || '',
            ...(targetPersistentId(target) ? {persistentId: targetPersistentId(target)} : {})
        };
        return next;
    }
    updateWorld(id, patch, {persist = true, rebase = true} = {}) {
        const c = this.world(id).configure(patch, {rebase});
        if (Object.hasOwn(patch, 'space')) {
            for (const entry of this.objects.values()) if (entry.world.id === id) this.syncTargetCamera(entry);
            this.softTargets.sync(this.world(id));
        }
        if (persist) this.changed();
        else this.touched();
        return c;
    }
    /**
     * 场景的视角 → 各个世界。
     *
     * 视角是作者定在场景上的（`scene.world.view`，光照也读这一份），世界配置里的 `view` 只是它的
     * 影子：每帧看一眼（几次属性读取），不一样才改；不标成「作者改了」，也不存进作品。恢复初始
     * 状态会把世界配置整份换回去，所以那之后也要跟一次。
     */
    followSceneView() {
        const view = sceneViewOf(this.runtime);
        for (const world of this.worlds.values())
            if (world.config.view !== view) this.updateWorld(world.id, {view}, {persist: false});
    }
    /**
     * 角色还在舞台上吗。每帧、每个物体都要问：runtime.targets 是数组，逐个 includes 在几百个
     * 克隆体时是平方级的，这里按数组身份和长度缓存成集合。
     */
    isLive(target) {
        const list = this.runtime.targets || [];
        if (this.liveList !== list || this.liveLength !== list.length) {
            this.liveList = list;
            this.liveLength = list.length;
            this.liveSet = new Set(list);
        }
        return this.liveSet.has(target);
    }
    /** 作品在跑（按过绿旗、没停）。 */
    get running() {
        return !this.stopped;
    }
    /*
     * 积木永远不写进作品（光照、粒子、瓦片地图同一条）：作品在跑也好、在编辑器里单击一块也好，
     * 积木建的、改的、删的都只管这一次，按下绿旗回到作品里存的样子。下面三个是这条规矩的落点。
     */

    /** 积木建的对象：不进作品、绿旗时不恢复。读作品时建的那些是作品里存着的，不标。 */
    markRuntime(object) {
        if (object && !this.loadingConfiguration) object.runtime = true;
        return object;
    }
    /** 积木要改一个作品里存着的对象：先记下它原来的配置，存作品和绿旗恢复都用那一份。 */
    noteAuthored(object) {
        if (object && !object.runtime && !object.authored) object.authored = copy(object.config);
        return object;
    }
    /** 积木删掉一个作品里存着的对象：把它原来的样子留给绿旗恢复和存作品。kind 是 world.retired 的键。 */
    retire(world, kind, saved) {
        if (saved) world.retired[kind].push(copy(saved));
    }
    /** 世界里哪些东西是作品里存着的（不是积木建的），和它们被积木改之前的配置。 */
    authoredMarks(world) {
        const pick = list => new Map([...list].filter(o => !o.runtime).map(o => [o.id, o.authored]));
        return {
            joints: pick(world.joints.values()),
            fields: pick(world.fields.entries.values()),
            groups: pick(world._points?.groups.values() || []),
            softs: pick(world._softBodies?.entries.values() || [])
        };
    }
    /**
     * 世界被整批换过之后（恢复到积木记下的样子、读取世界存档）：换出来的东西里，原来就是作品里
     * 存着的照旧，别的都算这一次运行的 —— 不然它们会被当成作者建的，停下来之后存进作品。
     */
    remark(world, marks) {
        const apply = (list, known) => {
            for (const o of list) {
                if (known.has(o.id)) {
                    if (known.get(o.id)) o.authored = known.get(o.id);
                } else o.runtime = true;
            }
        };
        apply(world.joints.values(), marks.joints);
        apply(world.fields.entries.values(), marks.fields);
        apply([...(world._points?.groups.values() || [])].filter(g => !g.external && !g.structure), marks.groups);
        apply(world._softBodies?.entries.values() || [], marks.softs);
    }
    /** 这次运行里用积木记下的重置基准不要了：回到作品里存的那一份（没有就是没有）。 */
    dropRuntimeInitial(world) {
        if (!world.runtimeInitial) return;
        world.initial = world.authoredInitial ?? null;
        world.authoredInitial = null;
        world.runtimeInitial = false;
    }
    removeWorld(id) {
        if (this.loadingConfiguration) throw Error('请等待配置加载完成');
        const w = this.world(id);
        this.commands.cancelWorld(w);
        this.prewarmer.cancel(id, 'world-removed');
        this.scripts.releaseTarget(w);
        this.particleCoupling.releaseWorld(w);
        for (const objectId of [...w.bodies.keys()]) this.removeBody(objectId, false);
        w.dispose();
        this.softTargets.sync();
        this.softRenderer.sync();
        this.worlds.delete(id);
        this.debug.forget(w);
        this.deferred.removeWorld(id);
        if (!this.worlds.size) this.createWorld({id: 'default'});
        this.changed();
    }
    async loadState(saved = this.runtime.gandi?.configs?.[CONFIG_KEY]) {
        let state;
        try {
            state = migrateSaved(copy(saved === undefined ? {} : saved));
            validateSavedShape(state);
        } catch (error) {
            if (!this.worlds.size && !this.loadingConfiguration) this.configurationLoadError = error.message;
            return this.error(error);
        }
        this.configurationLoadError = '';
        this.loading = (this.loading || 0) + 1;
        const token = this.loading;
        this.loadingConfiguration = true;
        this.targetReferenceMigrationPending = false;
        this.commands.clear();
        this.scripts.clear();
        this.prewarmer.cancelAll('project-loaded');
        this.softTargets.clear();
        this.ropes.clear();
        this.particleCoupling.releaseAll();
        this.liquidQueries.clear();
        this.liquidEvents.clear();
        this.deferred.clear();
        this.pending.clear();
        for (const id of [...this.objects.keys()]) this.removeBody(id, false);
        for (const w of this.worlds.values()) w.dispose();
        this.worlds.clear();
        this.debug.reset();
        this.stopped = true;
        this.lastTime = null;
        this.state = {
            v: VERSION,
            enabled: state.on !== false,
            worlds: [],
            bodies: [],
            joints: []
        };
        this.deferred.seed(state);
        try {
            for (const config of state.worlds || [])
                try {
                    this.createWorld(config);
                    this.deferred.settle('worlds', config);
                } catch (error) {
                    this.deferred.settle('worlds', config, error);
                    this.error(error);
                }
            if (!this.worlds.size) this.createWorld({id: 'default'});
            for (const config of state.bodies || []) {
                if (token !== this.loading || this.disposed) return;
                try {
                    const target = config.target && resolveTargetReference(this.runtime, config.target);
                    if (target && !config.target.persistentId) this.targetReferenceMigrationPending = true;
                    if (target && this.targets.has(target.id)) throw Error('保存的角色已绑定其他物理对象');
                    const created = target
                        ? this.enableTarget(target, this.savedBody(config, target), {
                              persist: false,
                              initialPose: false
                          })
                        : this.createBody(config, {persist: false});
                    if (created?.then) await created;
                    if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
                    this.deferred.settle('bodies', config);
                } catch (error) {
                    if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
                    this.deferred.settle('bodies', config, error);
                    this.error(error);
                }
            }
            for (const config of state.joints || [])
                try {
                    this.world(config.world).createJoint(config);
                    this.deferred.settle('joints', config);
                } catch (error) {
                    this.deferred.settle('joints', config, error);
                    this.error(error);
                }
            for (const config of state.fields || [])
                try {
                    const created = this.createField(config.world, config, {persist: false});
                    if (created?.then) await created;
                    if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
                    this.deferred.settle('fields', config);
                } catch (error) {
                    if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
                    this.deferred.settle('fields', config, error);
                    this.error(error);
                }
            for (const [kind, child, system] of [
                ['pointGroups', 'groups', 'points'],
                ['softBodies', 'objects', 'softBodies']
            ]) {
                const batches = new Map();
                for (const container of state[kind] || []) {
                    const id = container.world ?? 'default';
                    if (!batches.has(id)) batches.set(id, []);
                    batches.get(id).push(...container[child]);
                }
                for (const [world, items] of batches)
                    try {
                        this.world(world)[system].restore(items);
                        for (const item of items) this.deferred.settle(kind, item, null, world);
                    } catch (error) {
                        for (const item of items) this.deferred.settle(kind, item, error, world);
                        this.error(error);
                    }
            }
            for (const initial of state.initials || [])
                try {
                    const world = this.world(initial.world),
                        snapshot = copy(initial.snapshot);
                    if (world.initial) throw Error('世界初始状态重复');
                    snapshot.bodies = await Promise.all(
                        snapshot.bodies.map(async body => {
                            const target = body.target && resolveTargetReference(this.runtime, body.target);
                            if (target && !body.target.persistentId) this.targetReferenceMigrationPending = true;
                            body = this.savedBody(body, target);
                            const geometry = {
                                ...body,
                                shapes: body.shapes.map(s => ({...s, source: body.contourSources?.[s.id] || s.source}))
                            };
                            return {...body, contours: await this.cache.prepare(geometry, target)};
                        })
                    );
                    snapshot.fields = await Promise.all(
                        (snapshot.fields || []).map(async field => ({
                            ...field,
                            contours: await this.cache.prepare({shapes: [field.shape]}, null)
                        }))
                    );
                    if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
                    world.initial = snapshot;
                    this.deferred.settle('initials', initial);
                } catch (error) {
                    if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
                    this.deferred.settle('initials', initial, error);
                    this.error(error);
                }
            if (token !== this.loading || this.disposed) return {ok: false, reason: 'load-cancelled'};
            for (const world of this.worlds.values()) this.softTargets.reset(world);
            // 粒子接进来的那些不在物理的存档里（粒子系统自己挂、自己记）：世界换了一批，重新接一遍
            this.particleCoupling.reset();
            this.scripts.load(state.scripts || {}, {
                onResult: (kind, value, error) => this.deferred.settle(kind, value, error)
            });
            /*
             * 老存档里按名字认回来的角色引用，以前会在这里补上 id 再存一次。现在 id 只在内存里
             * （见 target-reference.js），存了下次也对不上、还会让作品每次打开都变成「已修改」：
             * 不存了，下次照旧按名字认。
             */
            this.targetReferenceMigrationPending = false;
            this.registry.notify();
            return {
                ok: this.deferred.records.size === 0,
                partial: this.deferred.records.size > 0,
                unresolved: this.deferred.records.size
            };
        } catch (error) {
            return this.error(error);
        } finally {
            if (token === this.loading) {
                this.loadingConfiguration = false;
                this.deferred.finish();
                this.finishLoadDiagnostics(token);
            }
        }
    }
    createBody(input, {persist = true, contours} = {}) {
        const config = normalizeBody({...input, id: input.id || 'body:' + uid()});
        if (this.objects.has(config.id)) throw Error('物理对象 ID 已存在');
        const world = this.world(config.world);
        const commit = resolved => {
            if (this.disposed || this.worlds.get(config.world) !== world) throw Error('物理对象创建已取消');
            const record = world.createBody(config, resolved);
            const entry = {id: record.id, world, record, target: null, transient: false, source: 'scene'};
            this.objects.set(entry.id, entry);
            if (persist) this.changed();
            return entry;
        };
        const prepared = contours || this.cache.prepare(config, null);
        return prepared?.then ? prepared.then(commit) : commit(prepared);
    }
    enableTarget(target, input = {}, options = {}) {
        this.foreignPose.assertAvailable(target);
        if (this.softTargets.entries.has(target?.id)) throw Error('请先解除角色软体绑定');
        if (!target || target.isStage) throw Error('请在角色或克隆体上启用物理');
        const existing = this.targets.get(target.id);
        if (existing) return this.updateBody(existing.id, input, {persist: options.persist !== false});
        for (const key of ['setXY', 'setDirection'])
            if (typeof target[key] !== 'function' || !writable(target, key))
                throw Error('宿主未提供可同步的角色坐标接口');
        const isClone = target.isOriginal === false;
        const config = normalizeBody({
            name: target.getName?.() || target.sprite?.name || '角色',
            shapes: [{type: 'costume'}],
            ...input,
            ...(options.initialPose === false ? {} : poseOf(target)),
            id: input.id || 'body:' + uid(),
            target: isClone ? null : {name: target.getName?.() || target.sprite?.name, stage: false}
        });
        if (this.objects.has(config.id)) throw Error('物理对象 ID 已存在');
        const request = {};
        this.pending.set(target.id, request);
        const commit = contours => {
            if (
                this.disposed ||
                this.pending.get(target.id) !== request ||
                (!(this.runtime.targets || []).includes(target) && !options.pendingClone)
            )
                throw Object.assign(Error('角色物理创建已取消'), {cancelled: true});
            this.foreignPose.assertAvailable(target);
            this.pending.delete(target.id);
            // 角色的内部 id（只在内存里，见 target-reference.js）只有老式的、要存进作品的身体才用得着
            if (!isClone && options.reference !== false) {
                const reference = ensureTargetReference(target, this.runtime);
                if (options.persist === false && config.target?.persistentId !== reference.persistentId)
                    this.targetReferenceMigrationPending = true;
                config.target = reference;
            }
            const world = this.world(config.world),
                record = world.createBody(config, contours);
            const entry = {
                id: record.id,
                world,
                record,
                target,
                transient: isClone,
                source: 'target',
                hooks: [],
                lastPose: poseOf(target),
                kinematicPending: null,
                kinematicExternal: false,
                cameraPending: !!options.pendingClone
            };
            if (isClone) record.config.name = `${target.getName?.() || '角色'} · 克隆${++this.cloneCounter}`;
            this.objects.set(entry.id, entry);
            this.targets.set(target.id, entry);
            this.hookTarget(entry);
            this.syncRotationStyle(entry);
            this.syncTargetCamera(entry);
            try {
                entry.costumeSignature = this.cache.signature(config, target);
            } catch {
                entry.costumeSignature = '';
            }
            if (options.initialPose === false) this.writeTarget(entry);
            if (options.persist !== false && !isClone) this.changed();
            return entry;
        };
        const prepared = options.contours || this.cache.prepare(config, target);
        if (!prepared?.then) return commit(prepared);
        // 记在请求上：积木碰上「身体还在建」时等的就是它（见 blocks.js 的 afterBody）
        request.promise = prepared.then(commit).catch(error => {
            if (this.pending.get(target.id) === request) this.pending.delete(target.id);
            throw error;
        });
        return request.promise;
    }
    hookTarget(entry) {
        const target = entry.target,
            controller = this;
        for (const method of [
            'setXY',
            'setDirection',
            'setSize',
            'setRotationStyle',
            'setCostume',
            'setVisible',
            'makeClone'
        ]) {
            if (typeof target[method] !== 'function' || !writable(target, method)) continue;
            const original = target[method],
                own = Object.hasOwn(target, method);
            const wrapper = function (...args) {
                // A camera installed later wraps the prototype, not this own
                // wrapper. Resolve that live prototype to preserve its hooks.
                const inherited = !own && Object.getPrototypeOf(target)?.[method],
                    invoke = typeof inherited === 'function' && inherited !== wrapper ? inherited : original;
                if (method === 'makeClone') {
                    const previous = controller.cloneSource;
                    controller.cloneSource = entry;
                    try {
                        const result = invoke.apply(this, args),
                            clone = result && controller.targets.get(result.id);
                        if (clone) {
                            clone.cameraPending = false;
                            controller.syncTargetCamera(clone);
                        }
                        return result;
                    } finally {
                        controller.cloneSource = previous;
                    }
                }
                const result = invoke.apply(this, args);
                if (!controller.disposed && !controller.writing && controller.targets.get(target.id) === entry)
                    controller.targetChanged(entry, method);
                return result;
            };
            target[method] = wrapper;
            entry.hooks.push({method, original, own, wrapper});
        }
    }
    targetCreated(target, source) {
        this.liveList = null;
        this.depth.inherit(target, source);
        this.softTargets.cloneCreated(target, source);
        const parent = this.cloneSource || (source && this.targets.get(source.id));
        if (!parent || !parent.record.config.inheritClones || target.isOriginal !== false) return;
        const inherit = () => {
            if (this.disposed || this.objects.get(parent.id) !== parent) return;
            try {
                const script = this.scripts.cloneDefinition(parent);
                const child = this.enableTarget(
                    target,
                    {...copy(parent.record.config), id: 'clone:' + uid(), target: null},
                    {persist: false, contours: parent.record.contours, pendingClone: true}
                );
                child?.catch?.(error => this.error(error));
                if (script) this.scripts.bind({...script, target: child.id});
            } catch (error) {
                this.error(error);
            }
        };
        // Gandi fires targetWasCreated before makeClone copies position, and
        // starts clone hats inside initDrawable before runtime.addTarget.
        // This one-shot boundary gets the final pose and binds before the hats.
        if (
            !(this.runtime.targets || []).includes(target) &&
            typeof target.initDrawable === 'function' &&
            writable(target, 'initDrawable')
        ) {
            const original = target.initDrawable,
                own = Object.hasOwn(target, 'initDrawable'),
                controller = this;
            const wrapper = function (...args) {
                controller.restoreCloneHook(target);
                inherit();
                return original.apply(this, args);
            };
            this.cloneHooks.set(target, {original, own, wrapper});
            target.initDrawable = wrapper;
        } else inherit();
    }
    restoreCloneHook(target) {
        const hook = this.cloneHooks.get(target);
        if (!hook) return;
        if (target.initDrawable === hook.wrapper) {
            if (hook.own) target.initDrawable = hook.original;
            else delete target.initDrawable;
        }
        this.cloneHooks.delete(target);
    }
    // 旋转方式不是「任意旋转」时锁住刚体的转动，并把它摆正；已经锁好、摆正了就什么都不做（不唤醒）
    syncRotationStyle(entry) {
        if (!entry.target) return;
        const style = entry.target.rotationStyle,
            locked = !!style && style !== 'all around',
            b = entry.record.native,
            fixed = locked || entry.record.config.fixedRotation;
        if (b.isFixedRotation() !== fixed) b.setFixedRotation(fixed);
        if (locked && (b.getAngle() !== 0 || b.getAngularVelocity() !== 0)) {
            const p = entry.world.motion(entry.id);
            entry.world.teleport(entry.id, p.x, p.y, 90);
            b.setAngularVelocity(0);
        }
    }
    syncTargetCamera(entry) {
        if (!entry.target) return true;
        if (entry.cameraPending && this.isLive(entry.target)) entry.cameraPending = false;
        const error = cameraMismatch(this.runtime, entry),
            previous = entry.cameraError || '',
            control = this.foreignPose.error(entry.target),
            oldControl = entry.controlError || '';
        entry.cameraError = error;
        entry.controlError = control;
        if (oldControl && control !== oldControl && entry.controlDiagnostic && !entry.controlDiagnostic.supersededBy)
            entry.controlDiagnostic.supersededBy = Date.now();
        if (error || control) {
            if (error && error !== previous) this.error(Error(error));
            if (control && control !== oldControl) {
                this.error(Error(control));
                entry.controlDiagnostic = this.errors.at(-1);
            }
            entry.record.native.setActive(false);
        } else if (previous || oldControl) {
            if (oldControl) {
                const pose = poseOf(entry.target);
                entry.world.teleport(entry.id, pose.x, pose.y, pose.direction);
                if (pose.scaleX !== entry.record.config.scaleX || pose.scaleY !== entry.record.config.scaleY) {
                    const initial = entry.record.initial;
                    entry.world.updateBody(entry.id, {scaleX: pose.scaleX, scaleY: pose.scaleY});
                    entry.record.initial = initial;
                }
                entry.lastPose = pose;
                entry.kinematicPending = null;
                entry.kinematicExternal = false;
            }
            entry.record.native.setActive(
                entry.record.config.active &&
                    !(entry.target.visible === false && entry.record.config.hiddenMode === 'pause')
            );
        }
        if (previous !== error || oldControl !== control) {
            this.revision++;
            this.requestDraw();
        }
        return !error && !control;
    }
    foreignPoseChanged(target) {
        if (this.disposed) return;
        const entry = this.targets.get(target.id);
        if (entry?.target === target) this.syncTargetCamera(entry);
        const soft = this.softTargets.entries.get(target.id);
        if (soft?.target === target) this.softTargets.syncCamera(soft);
    }
    controlStatus(entry) {
        this.syncTargetCamera(entry);
        return {
            owner: this.foreignPose.owner(entry.target),
            conflict: !!entry.controlError,
            error: entry.controlError || ''
        };
    }
    ownsTarget(target) {
        return (
            this.targets.get(target?.id)?.target === target ||
            this.softTargets.entries.get(target?.id)?.target === target
        );
    }
    cameraStatus(id) {
        const entry = this.body(id),
            space = entry.cameraPending
                ? entry.world.config.space
                : entry.target
                  ? targetSpace(this.runtime, entry.target)
                  : entry.world.config.space,
            error = cameraMismatch(this.runtime, entry);
        return {
            space,
            worldSpace: entry.world.config.space,
            mode: space === 'screen' ? 'unfollow' : 'follow',
            compatible: !error,
            error,
            pending: !!entry.cameraPending,
            installed: !!this.runtime.ext_GandiKamera
        };
    }
    /**
     * 角色被别的积木改了位置 / 方向 / 大小 / 造型。
     *
     * 作品没在跑：这是作者在摆场景，物体直接放过去，并记成初始状态。
     * 作品在跑：按「相对上一次画出来的位置挪了多少」处理，而不是绝对坐标 —— 画面上显示的是
     * 插值位置，和物体真实位置差零点几步；用绝对坐标会把物体往回拽。一次挪得比身体还远的
     * （「移到出生点」）照旧瞬移；小步挪动按物体的 scriptMove：slide 沿途碰撞、贴着墙滑，
     * teleport 直接放过去。运动学物体换成速度，下一步走到。
     */
    targetChanged(entry, method) {
        try {
            this.syncTargetCamera(entry);
            if (entry.controlError) return;
            const target = entry.target,
                pose = poseOf(target),
                config = entry.record.config,
                last = entry.lastPose || pose;
            if (method === 'setXY' || method === 'setDirection' || method === 'setRotationStyle') {
                const dx = pose.x - last.x,
                    dy = pose.y - last.y,
                    turn = wrap180(pose.direction - last.direction);
                if (this.stopped || this.paused) {
                    entry.world.teleport(entry.id, pose.x, pose.y, pose.direction);
                    // 挪过的东西起跑时是醒着的（原来在地上睡着了，现在可能悬在半空）
                    Object.assign(config, {x: pose.x, y: pose.y, direction: pose.direction, awake: true});
                    entry.record.initial = copy(config);
                    this.changed();
                } else if (dx || dy || turn) {
                    const body = entry.world.motion(entry.id),
                        far = Math.hypot(dx, dy) > Math.max(entry.record.extent || 0, 1);
                    if (far) {
                        entry.world.teleport(entry.id, pose.x, pose.y, pose.direction);
                        entry.kinematicPending = null;
                    } else if (config.type === 'kinematic') {
                        const pending = entry.kinematicPending || {dx: 0, dy: 0, turn: 0};
                        pending.dx += dx;
                        pending.dy += dy;
                        pending.turn += turn;
                        entry.kinematicPending = pending;
                        entry.kinematicExternal = true;
                    } else {
                        // 角色不跟着造型转：朝左朝右只是换个样子
                        if (turn && config.type !== 'character')
                            entry.world.teleport(entry.id, body.x, body.y, body.direction + turn);
                        if (dx || dy) {
                            if (config.type === 'dynamic' && config.scriptMove === 'slide')
                                entry.world.moveAndSlide(entry.id, dx, dy);
                            else entry.world.teleport(entry.id, body.x + dx, body.y + dy);
                        }
                    }
                    // 被墙挡住时角色要显示在挡住的位置上，不是脚本想去的位置
                    if (config.type !== 'kinematic' || far) this.writeTarget(entry, 1, true);
                }
            }
            if (pose.scaleX !== config.scaleX || pose.scaleY !== config.scaleY)
                entry.world.updateBody(entry.id, {scaleX: pose.scaleX, scaleY: pose.scaleY}, undefined, {
                    rebase: this.stopped || this.paused
                });
            this.syncRotationStyle(entry);
            if (method === 'setCostume' && config.shapes.some(s => s.type === 'costume' && s.followCostume))
                this.refreshShape(entry);
            entry.lastPose = poseOf(target);
        } catch (error) {
            this.error(error);
        }
    }
    refreshShape(entry) {
        if (entry.shapePending) return entry.shapePending;
        const config = copy(entry.record.config);
        let signature;
        try {
            signature = this.cache.signature(config, entry.target);
        } catch (error) {
            this.error(error);
            return;
        }
        if (signature === entry.costumeSignature) return;
        const revision = entry.shapeRevision || 0;
        const promise = Promise.resolve(this.cache.prepare(config, entry.target))
            .then(contours => {
                if (
                    this.objects.get(entry.id) !== entry ||
                    this.disposed ||
                    (entry.shapeRevision || 0) !== revision ||
                    this.cache.signature(entry.record.config, entry.target) !== signature
                )
                    return;
                entry.world.updateBody(entry.id, {shapes: config.shapes}, contours);
                this.syncRotationStyle(entry);
                this.syncTargetCamera(entry);
                entry.costumeSignature = signature;
            })
            .catch(error => this.error(error))
            .finally(() => {
                entry.shapePending = null;
                if (this.objects.get(entry.id) !== entry || this.disposed) return;
                try {
                    if (this.cache.signature(entry.record.config, entry.target) !== signature) this.refreshShape(entry);
                } catch (error) {
                    this.error(error);
                }
            });
        entry.shapePending = promise;
        return promise;
    }
    body(id, target) {
        const entry = id === 'self' || !id ? this.targets.get(target?.id) : this.objects.get(String(id));
        // 刚克隆出来、物理身体还在建：这一帧的积木先跳过，不算出错
        if (!entry && (id === 'self' || !id) && this.pending.has(target?.id))
            throw Object.assign(Error('物理对象还在创建'), {pending: true});
        if (!entry) throw Error('找不到物理对象');
        return entry;
    }
    createField(worldId, input, {persist = true, target = null, contours} = {}) {
        const world = this.world(worldId),
            config = normalizeField({...input, id: input.id || 'field:' + uid()});
        if (config.shape.type === 'costume' && config.shape.source.startsWith('costume:')) {
            const ref = resolveCostume(this.runtime, config.shape.source, target);
            config.shape.source = costumeReference(ref.target, ref.costume);
        }
        const commit = contours => {
            if (this.worlds.get(world.id) !== world || this.disposed) throw Error('作用区域创建已取消');
            const e = this.markRuntime(world.fields.create(config, contours));
            if (persist) this.changed();
            return e;
        };
        const prepared = contours ?? this.cache.prepare({shapes: [config.shape]}, target);
        return prepared?.then ? prepared.then(commit) : commit(prepared);
    }
    updateField(worldId, id, patch, target = null, {contours} = {}) {
        const world = this.world(worldId),
            entry = world.fields.require(id),
            config = normalizeField(merge(entry.config, patch)),
            revision = (entry.request = (entry.request || 0) + 1);
        if (config.shape.type === 'costume' && config.shape.source.startsWith('costume:')) {
            const ref = resolveCostume(this.runtime, config.shape.source, target);
            config.shape.source = costumeReference(ref.target, ref.costume);
            patch = {...patch, shape: config.shape};
        }
        const commit = contours => {
            if (world.fields.entries.get(id) !== entry || entry.request !== revision) throw Error('作用区域更新已取消');
            this.noteAuthored(entry);
            const e = world.fields.update(id, patch, contours);
            this.changed();
            return e;
        };
        const prepared =
            contours ??
            (Object.hasOwn(patch, 'shape') ? this.cache.prepare({shapes: [config.shape]}, target) : entry.contours);
        return prepared?.then ? prepared.then(commit) : commit(prepared);
    }
    /**
     * persist：要不要存进作品；rebase：要不要当成新的初始状态（绿旗恢复到它）。
     * 编辑器、装配都是两者皆真；作品运行中积木的改动两者皆假 —— 见 blocks.js 的 runtimeOptions。
     */
    updateBody(id, patch, {persist = true, rebase = true, contours} = {}) {
        const entry = this.body(id),
            config = normalizeBody(merge(entry.record.config, patch));
        this.world(config.world);
        if (config.id !== id) throw Error('不能修改现有物体 ID');
        if (Object.hasOwn(patch, 'target')) {
            const before = entry.record.config.target,
                after = config.target,
                same =
                    (!before && !after) ||
                    (before &&
                        after &&
                        before.stage === after.stage &&
                        before.persistentId === after.persistentId &&
                        (before.persistentId || before.name === after.name));
            if (!same) throw Error('不能通过物体配置更换角色持久引用，请先解除绑定再为目标角色启用物理');
        }
        const shapesChanged = Object.hasOwn(patch, 'shapes'),
            revision = shapesChanged ? (entry.shapeRevision = (entry.shapeRevision || 0) + 1) : null;
        const signature = shapesChanged ? this.cache.signature(config, entry.target) : null;
        // 「设速度」每帧每个物体都来：同步提交时底稿没换，就别把整份配置再 merge + 规整一遍（结果一样）
        const base = entry.record.config;
        const commit = contours => {
            if (this.objects.get(id) !== entry) throw Error('物理对象已删除');
            if (shapesChanged && revision !== entry.shapeRevision) return entry;
            const current = entry.record.config === base ? config : normalizeBody(merge(entry.record.config, patch)),
                world = this.world(current.world);
            if (world !== entry.world) {
                const motion = entry.world.motion(id),
                    next = world.createBody(
                        {
                            ...current,
                            ...motion,
                            active: current.active,
                            ...Object.fromEntries(
                                Object.keys(motion)
                                    .filter(k => Object.hasOwn(patch, k))
                                    .map(k => [k, current[k]])
                            )
                        },
                        contours
                    );
                entry.world.removeBody(id);
                this.scripts.moveBody(entry.world, entry.record, world, next);
                entry.world = world;
                entry.record = next;
            } else entry.record = world.updateBody(id, patch, contours, {rebase, resolved: current, from: entry.record.config});
            this.syncRotationStyle(entry);
            this.syncTargetCamera(entry);
            if (shapesChanged) {
                entry.costumeSignature = signature;
                if (this.cache.signature(current, entry.target) !== signature) this.refreshShape(entry);
            }
            if (Object.hasOwn(patch, 'vx') || Object.hasOwn(patch, 'vy')) entry.kinematicExternal = false;
            if (entry.target && ['x', 'y', 'direction'].some(k => Object.hasOwn(patch, k))) this.writeTarget(entry);
            if (persist && !entry.transient) this.changed();
            return entry;
        };
        const prepared =
            contours ??
            (Object.hasOwn(patch, 'shapes') ? this.cache.prepare(config, entry.target) : entry.record.contours);
        return prepared?.then ? prepared.then(commit) : commit(prepared);
    }
    removeTarget(target) {
        this.liveList = null;
        this.waters.removeTarget(target);
        this.softTargets.remove(target);
        this.pending.delete(target.id);
        this.restoreCloneHook(target);
        const entry = this.targets.get(target.id);
        if (entry) this.removeBody(entry.id, !entry.transient);
        this.foreignPose.forget(target);
    }
    removeBody(id, persist = true) {
        const entry = this.objects.get(id);
        if (!entry) return false;
        if (entry.target) {
            this.pending.delete(entry.target.id);
            this.targets.delete(entry.target.id);
            for (const {method, original, own, wrapper} of entry.hooks)
                if (entry.target[method] === wrapper) {
                    if (own) entry.target[method] = original;
                    else delete entry.target[method];
                }
        }
        this.scripts.releaseTarget(entry.world, 'body', id);
        entry.world.removeBody(id);
        this.objects.delete(id);
        if (persist && !entry.transient) this.changed();
        return true;
    }
    beforeStep(world, dt) {
        this.softTargets.sync(world);
        for (const entry of this.objects.values()) {
            if (entry.world !== world || !entry.target || entry.cameraError || entry.controlError) continue;
            const {record, target} = entry,
                c = record.config,
                b = record.native;
            if (target.visible === false && c.hiddenMode === 'pause') {
                if (!entry.hiddenSaved) entry.hiddenSaved = {active: b.isActive(), motion: world.motion(entry.id)};
                b.setActive(false);
                continue;
            }
            if (entry.hiddenSaved) {
                b.setActive(c.active);
                entry.hiddenSaved = null;
            }
            const filter = target.visible === false && c.hiddenMode === 'noCollision' ? 0 : null;
            if (filter !== entry.hiddenFilter) {
                entry.hiddenFilter = filter;
                for (const f of record.fixtures) f.setFilterMaskBits(filter ?? maskBits(c.collidesWith));
            }
            // 没经过挂钩的改动（别的扩展直接改 target.x 这类）在这里补上
            const last = entry.lastPose,
                pose = poseOf(target);
            if (
                pose.x !== last.x ||
                pose.y !== last.y ||
                pose.direction !== last.direction ||
                pose.scaleX !== c.scaleX ||
                pose.scaleY !== c.scaleY
            )
                this.targetChanged(entry, 'setXY');
            if (c.type === 'kinematic' && entry.kinematicExternal) {
                // 脚本这一帧挪的量在第一步里走完，之后停住
                const pending = entry.kinematicPending;
                b.setLinearVelocity(
                    pending ? {x: pending.dx / UNIT_SCALE / dt, y: pending.dy / UNIT_SCALE / dt} : {x: 0, y: 0}
                );
                b.setAngularVelocity(pending ? (-pending.turn * Math.PI) / 180 / dt : 0);
                if (pending) b.setAwake(true);
                entry.kinematicPending = null;
            }
            // 播放器的拖法（全屏、发布页，作品把角色设成可拖动）是舞台直接挪角色本身：拖着的时候物体钉在
            // 角色所在处、不带速度，也不往回写角色（writeTarget 跳过）。不然每一步重力都把它往下拽，
            // 鼠标停着不动时角色照样往下掉。编辑器的拖法由 drag.js 用拖拽关节接手，不走这里。
            if (target.dragging && c.type !== 'static') world.teleport(entry.id, pose.x, pose.y, undefined, true);
        }
        this.platformer.step(world, dt);
        this.characters.step(world, dt);
        this.waters.step(world, dt);
    }
    afterStep(world) {
        this.softTargets.afterStep(world);
    }
    /**
     * 物体 → 角色。alpha 是两步物理之间的插值比例；位置、方向都没变（睡着的物体）就不写，
     * 省掉角色的重绘和 TARGET_MOVED 事件。
     */
    writeTarget(entry, alpha = 1, force = false) {
        if (!force && (entry.cameraError || entry.controlError)) return;
        // 正被鼠标拖着的角色由舞台摆位置，物体跟着它（见 beforeStep）
        if (entry.target.dragging) return;
        if (force && !this.syncTargetCamera(entry)) return;
        const target = entry.target,
            pose = entry.world.renderPose(entry.record, alpha),
            rotate = target.rotationStyle === 'all around' || !target.rotationStyle;
        if (
            !force &&
            target.x === pose.x &&
            target.y === pose.y &&
            (!rotate || Math.abs(wrap180((target.direction ?? 90) - pose.direction)) < 1e-9)
        )
            return;
        const options = this.runtime.runtimeOptions,
            oldFence = options?.fencing;
        const cameraLimit = target.__limitedByBoundary,
            ownCameraLimit = Object.hasOwn(target, '__limitedByBoundary'),
            canBypass =
                !!(this.runtime.ext_GandiKamera || Object.getPrototypeOf(target)?.GandiKamera_origFun?.setXY) &&
                writable(target, '__limitedByBoundary');
        this.writing++;
        try {
            // Physical boundaries belong to the physics world. The host fence
            // must not clip a physical position and desynchronize the body.
            if (options) options.fencing = false;
            if (canBypass) target.__limitedByBoundary = false;
            target.setXY(pose.x, pose.y, true);
            if (rotate) target.setDirection(pose.direction);
            entry.lastPose = poseOf(target);
        } finally {
            if (options) options.fencing = oldFence;
            if (canBypass) {
                if (ownCameraLimit) target.__limitedByBoundary = cameraLimit;
                else delete target.__limitedByBoundary;
            }
            this.writing--;
        }
    }
    writeTargets(world, alpha) {
        for (const entry of this.objects.values())
            if (entry.world === world && entry.target) this.writeTarget(entry, alpha);
    }
    /** 积木「施加力」用：这一帧对应多少秒物理时间。 */
    frameSeconds(world) {
        const seconds =
            world.config.clock === 'frame'
                ? (this.runtime.currentStepTime || 1000 / 30) / 1000
                : this.frameDelta || 1 / 30;
        return Math.min(seconds, world.clock.maxDelta ?? 0.25) * world.config.timeScale;
    }
    tick() {
        return this.stepFrame.run(() => this.tickFrame());
    }
    tickFrame() {
        if (this.disposed) return;
        const now = this.now(),
            delta =
                this.lastTime === null
                    ? (this.runtime.currentStepTime || 1000 / 60) / 1000
                    : (now - this.lastTime) / 1000;
        this.lastTime = now;
        this.frameDelta = Math.min(delta, 0.25);
        if (!this.loadingConfiguration) this.followSceneView();
        this.foreignPose.sync();
        this.commands.flush();
        this.particleCoupling.sync();
        this.softTargets.sync();
        this.ropes.sync();
        // 瓦片地图的实心瓦片 → 静止地形（tilemap-terrain.js）。配置还在读的时候不动，读完再建
        if (!this.loadingConfiguration) {
            try {
                this.tilemapTerrain.sync();
            } catch (error) {
                this.error(error);
            }
        }
        for (const entry of this.objects.values()) if (entry.target) this.syncTargetCamera(entry);
        /*
         * 场景暂停了（做暂停菜单的正路）物理也不走：和光照、粒子读同一只按场景的引擎时钟，它在这个
         * 场景暂停时一步走 0 秒。作品整个暂停时 VM 不步进，根本到不了这里。时钟还没为这个场景走过
         * （刚装上、头一步）时读数也是 0，那不算暂停：走过了再认。
         */
        const scenePaused = this.sceneClock.now() > 0 && this.sceneClock.delta() === 0;
        if (this.stopped || this.paused || scenePaused || !this.state.enabled) {
            for (const world of this.worlds.values()) world.clock.reset();
            return;
        }
        for (const entry of [...this.objects.values()])
            if (entry.target && !this.isLive(entry.target)) this.removeBody(entry.id, !entry.transient);
        let steps = 0;
        for (const world of this.worlds.values()) {
            if (world.prewarmTask || world.prewarmSkipFrame) {
                world.clock.reset();
                world.prewarmSkipFrame = false;
                continue;
            }
            const frame = world.config.clock === 'frame' ? (this.runtime.currentStepTime || 1000 / 30) / 1000 : delta;
            let advanced = 0;
            try {
                advanced = world.advance(frame);
                world.failure = '';
            } catch (error) {
                // 出错的这一步已经回滚。不停世界：下一帧照常再试；同一个错误只记一次
                world.clock.reset();
                if (world.failure !== error.message) this.error(error);
                world.failure = error.message;
            }
            steps += advanced;
            if (advanced && !world.prewarmStepping) this.liquidEvents.poll(world);
            // 这一帧没走物理步也按时钟余量插值：余量在涨，画面就接着往前走
            this.writeTargets(world, world.interpolationAlpha());
        }
        if (steps) {
            this.revision++;
            this.dispatchEvents();
            this.requestDraw();
        }
    }
    start() {
        for (const job of [...this.prewarmer.jobs.values()]) this.prewarmer.finish(job, false, 'project-started');
        this.waters.clear();
        this.stopped = false;
        this.paused = false;
        this.lastTime = null;
        for (const world of this.worlds.values()) {
            world.clock.reset();
            world.paused = false;
            // 上一次运行里积木记下的重置基准到此为止：绿旗回到作品里存的样子
            this.dropRuntimeInitial(world);
            if (world.config.resetOnGreenFlag) this.resetWorld(world.id);
        }
        this.requestDraw();
    }
    stop() {
        this.prewarmer.cancelAll('project-stopped');
        this.stageDrag.cancel();
        this.platformer.clear();
        this.characters.clear();
        this.waters.clear();
        this.stopped = true;
        this.lastTime = null;
        this.liquidEvents.clear();
        for (const world of this.worlds.values()) {
            this.commands.cancelWorld(world);
            world.clock.reset();
            world.forces.clear();
            world.frameImpulses.clear();
            world.events.clear();
            this.scripts.events.reset(world);
            world._points?.contactTracker.clear();
            this.dropRuntimeInitial(world);
        }
        // 运行中作者在编辑器里改过的东西停下后补存（导出的是作者那一份，运行时的改动不会带进去）
        if (this.persistAfterStop) {
            this.persistAfterStop = false;
            this.changed();
        }
    }
    recordWorldInitial(id) {
        const world = this.world(id),
            snapshot = world.snapshot(),
            originals = new Set(
                [...this.objects.values()].filter(e => e.world === world && !e.transient).map(e => e.id)
            );
        snapshot.bodies = snapshot.bodies.filter(b => originals.has(b.id));
        // 「睡着了」不记：恢复出来一律醒着，该睡的几步之后自己会睡。记了的话，停着时把它挪到半空，
        // 下一次绿旗它是睡着建出来的，就那么浮在半空
        for (const body of snapshot.bodies) body.awake = true;
        snapshot.joints = snapshot.joints.filter(j => [j.a, j.b].every(id => id === '@world' || originals.has(id)));
        snapshot.fields = snapshot.fields.filter(f => f.follow === '@world' || originals.has(f.follow));
        snapshot.excludedPairs = snapshot.excludedPairs.filter(key => JSON.parse(key).every(id => originals.has(id)));
        snapshot.softBodies = (
            world._softBodies?.serialize({
                runtime: true,
                includeBody: id => originals.has(id),
                includeSoft: e => !e.binding?.transient
            }) || []
        ).map(v => this.softTargets.savedDefinition(v));
        snapshot.targetStates = [];
        for (const body of snapshot.bodies) {
            const target = this.objects.get(body.id)?.target;
            if (!target) continue;
            snapshot.targetStates.push({
                id: body.id,
                size: target.size,
                size2d: copy(target.size2d || target._size2d),
                direction: target.direction,
                rotationStyle: target.rotationStyle,
                visible: target.visible,
                costume: target.getCostumes?.()[target.currentCostume]?.name
            });
            // Resolve current-costume references for saved snapshots without
            // serializing duplicated contour arrays into the project config.
            body.contourSources = {};
            for (const shape of body.shapes)
                if (shape.type === 'costume' && shape.source.startsWith('costume:')) {
                    const ref = resolveCostume(this.runtime, shape.source, target);
                    body.contourSources[shape.id] = costumeReference(ref.target, ref.costume);
                }
        }
        // 积木「记住现在的样子」：只改这一次运行里「重置」回到哪儿，不写进作品。作品里原来存着的那一份
        // 先放到一边，停止、绿旗时换回来（见 dropRuntimeInitial）
        if (!world.runtimeInitial) world.authoredInitial = world.initial;
        world.runtimeInitial = true;
        world.initial = snapshot;
        this.touched();
        return snapshot;
    }
    resetWorld(id, {checkpointTargets = null, checkpointSoftTargets = null} = {}) {
        this.commands.cancelWorld(this.world(id));
        this.prewarmer.cancel(id, 'world-reset');
        this.softTargets.cancelWorld(this.world(id));
        this.liquidEvents.reset(this.world(id));
        const world = this.world(id);
        let snapshot = world.initial && copy(world.initial);
        if (snapshot) {
            snapshot.bodies = snapshot.bodies.filter(b => !b.target || this.targetFor(b.target));
            const allowed = new Set(snapshot.bodies.map(b => b.id));
            snapshot.joints = snapshot.joints.filter(j =>
                [j.a, j.b].every(key => key === '@world' || allowed.has(key))
            );
            snapshot.fields = (snapshot.fields || []).filter(f => f.follow === '@world' || allowed.has(f.follow));
            snapshot.softBodies = (snapshot.softBodies || [])
                .map(v => this.softTargets.savedDefinition(v))
                .filter(s => {
                    if (s.binding?.transient) return !!checkpointSoftTargets?.has(s.config.id);
                    if (!s.binding) return true;
                    try {
                        return !!resolveSoftTarget(this.runtime, s.binding);
                    } catch (error) {
                        this.error(error);
                        return false;
                    }
                })
                .map(s => ({
                    ...s,
                    pins: s.pins.filter(p => p.body === '@world' || allowed.has(p.body)),
                    ...(s.initialDefinition
                        ? {
                              initialDefinition: {
                                  ...s.initialDefinition,
                                  pins: s.initialDefinition.pins.filter(p => p.body === '@world' || allowed.has(p.body))
                              }
                          }
                        : {})
                }));
            for (const e of [...this.objects.values()])
                if (e.world === world && !allowed.has(e.id)) this.removeBody(e.id, false);
        }
        // 恢复到的是积木记下的样子（或者读进来的世界存档）：换出来的东西不能就此变成「作品里存着的」
        const swapped =
                this.swapMarks?.get(world.id) || (world.runtimeInitial && snapshot ? this.authoredMarks(world) : null),
            retired = world.retired,
            authoredConfig = world.authoredConfig || (swapped ? copy(world.config) : null);
        world.reset(snapshot || undefined);
        if (swapped) {
            this.remark(world, swapped);
            // 被积木删掉、留着等绿旗恢复的那些照旧留着；这一下又换回来了的就不用留了
            const live = {
                joints: world.joints,
                fields: world.fields.entries,
                pointGroups: world._points?.groups,
                softBodies: world._softBodies?.entries
            };
            for (const kind of Object.keys(retired))
                world.retired[kind] = retired[kind].filter(saved => !live[kind]?.has(saved.config?.id ?? saved.id));
            world.authoredConfig = authoredConfig;
        }
        this.followSceneView();
        // 换回来的身体里可能有装配说「关」的（记下之后才用积木关掉的）：交给装配那边对一遍
        if (swapped) this.afterSwap?.(world);
        this.softTargets.sync(world);
        for (const record of world.bodies.values()) {
            let entry = this.objects.get(record.id);
            if (entry && entry.world !== world) {
                world.removeBody(record.id);
                this.error(Error('初始状态中的对象已属于另一个世界'));
                continue;
            }
            if (!entry) {
                const target =
                    checkpointTargets?.get(record.id) || (record.config.target && this.targetFor(record.config.target));
                if (record.config.target && !target) {
                    world.removeBody(record.id);
                    continue;
                }
                if (target && this.targets.has(target.id)) {
                    world.removeBody(record.id);
                    this.error(Error('初始状态中的角色已绑定另一个物理对象'));
                    continue;
                }
                entry = {
                    id: record.id,
                    world,
                    record,
                    target: target || null,
                    transient: target?.isOriginal === false,
                    source: target ? 'target' : 'scene',
                    // 装配管着的角色，身体的登记换了新的也还是装配管着的（不进物理自己的存档）
                    rig: Boolean(target && this.rigTargets.has(target))
                };
                this.objects.set(entry.id, entry);
                if (target) {
                    Object.assign(entry, {
                        hooks: [],
                        lastPose: poseOf(target),
                        kinematicPending: null,
                        kinematicExternal: false
                    });
                    this.targets.set(target.id, entry);
                    this.hookTarget(entry);
                }
            } else entry.record = record;
            if (entry.target) {
                const saved = snapshot?.targetStates?.find(s => s.id === entry.id);
                if (saved) this.restoreTargetState(entry.target, saved);
                this.syncRotationStyle(entry);
                this.syncTargetCamera(entry);
                this.writeTarget(entry);
                try {
                    entry.costumeSignature = this.cache.signature(record.config, entry.target);
                } catch {
                    entry.costumeSignature = '';
                }
            }
        }
        this.registry.notify();
        this.requestDraw();
    }
    restoreTargetState(target, state) {
        if (this.foreignPose.conflict(target)) return;
        this.writing++;
        try {
            if (state.costume) {
                const index = target.getCostumes?.().findIndex(c => costumeIs(c, state.costume));
                if (index >= 0) target.setCostume?.(index);
            }
            if (state.rotationStyle) target.setRotationStyle?.(state.rotationStyle);
            target.setSize?.(state.size);
            if (state.size2d) target.size2d = copy(state.size2d);
            target.setDirection(state.direction);
            target.setVisible?.(state.visible);
        } finally {
            this.writing--;
        }
    }
    worldCheckpoint(id) {
        return captureWorldCheckpoint(this, id);
    }
    /**
     * 积木「读取世界存档」：把世界换成存档串里的样子。
     *
     * 换进来的只管这一次运行。作品里存着的那些（老作品里才有）先各留一份等绿旗恢复，换完之后
     * 又回来了的照旧算作品里的，别的都算这一次运行的；重置基准、世界配置同理，存作品时还是原来那份。
     */
    restoreCheckpoint(input) {
        const before = new Map();
        for (const world of this.worlds.values()) {
            const kept = {joints: [], fields: [], pointGroups: [], softBodies: []};
            for (const j of world.joints.values()) if (!j.runtime) kept.joints.push(copy(j.authored || j.config));
            for (const f of world.fields.entries.values())
                if (!f.runtime) kept.fields.push({...copy(f.authored || f.config), contours: f.contours});
            kept.pointGroups = world._points?.serialize() || [];
            kept.softBodies = (world._softBodies?.serialize() || []).map(v => this.softTargets.savedDefinition(v));
            before.set(world.id, {
                marks: this.authoredMarks(world),
                kept,
                initial: world.runtimeInitial ? world.authoredInitial : world.initial
            });
            for (const kind of Object.keys(kept)) world.retired[kind].push(...kept[kind]);
        }
        this.swapMarks = new Map([...before].map(([id, b]) => [id, b.marks]));
        const undo = () => {
            // 没换成：刚才留的那几份撤掉（它们还好好地在世界里）
            for (const [id, b] of before) {
                const world = this.worlds.get(id);
                if (world)
                    for (const kind of Object.keys(b.kept))
                        world.retired[kind] = world.retired[kind].filter(saved => !b.kept[kind].includes(saved));
            }
        };
        const settle = result => {
            for (const [id, b] of before) {
                const world = this.worlds.get(id);
                // 存档串里带着的重置基准也只管这一次运行
                if (world && !world.runtimeInitial && world.initial !== b.initial) {
                    world.authoredInitial = b.initial;
                    world.runtimeInitial = true;
                }
            }
            return result;
        };
        try {
            return settle(restoreWorldCheckpoint(this, input));
        } catch (error) {
            undo();
            throw error;
        } finally {
            this.swapMarks = null;
        }
    }
    runtimeSnapshot(id, options) {
        return worldRuntimeSnapshot(this, id, options);
    }
    discardDeferred(id) {
        const result = this.deferred.discard(String(id));
        this.changed();
        return result;
    }
    async retryDeferred() {
        if (this.loadingConfiguration) throw Error('请等待配置加载完成');
        if (this.configurationLoadError) throw Error('原始配置格式无效，请先修正或显式导入有效配置');
        const result = await this.loadState(this.exportState());
        this.changed();
        return result;
    }
    exportInitials() {
        // 存的是作品里的那一份；积木在这次运行里记下的基准不存
        const authored = w => (w.runtimeInitial ? w.authoredInitial : w.initial);
        return [...this.worlds.values()]
            .filter(w => authored(w))
            .map(w => {
                const {bodies, fields, ...snapshot} = authored(w);
                return {
                    world: w.id,
                    snapshot: {
                        ...copy(snapshot),
                        ...(snapshot.config ? {config: savedWorld(snapshot.config)} : {}),
                        softBodies: (snapshot.softBodies || []).map(v => this.softTargets.savedDefinition(v)),
                        bodies: bodies.map(({contours, ...body}) => this.savedBody(body)),
                        fields: (fields || []).map(({contours, ...field}) => copy(field))
                    }
                };
            });
    }
    prewarmWorld(id, seconds) {
        return this.prewarmer.start(id, seconds);
    }
    cancelPrewarmWorld(id) {
        return this.prewarmer.cancel(id);
    }
    stepWorld(id) {
        const world = this.world(id);
        this.commands.flush(world);
        if (world.prewarmTask) throw Error('请先完成或取消世界预热');
        world.advance(0, {single: true});
        this.dispatchEvents();
        this.requestDraw();
    }
    dispatchEvents() {
        for (const world of this.worlds.values()) for (const event of world.events.take()) this.onEvent?.(event);
    }
    requestDraw() {
        this.runtime.requestRedraw?.();
        if (this.runtime.renderer) this.runtime.renderer.dirty = true;
    }
    /** 状态变了但不需要存作品（运行时的改动）：刷新界面和画面。 */
    touched() {
        this.revision++;
        this.registry.notify();
        this.requestDraw();
    }
    /**
     * 作者改了东西：刷新并在 180ms 后把配置写进作品。作品运行中不写 —— 运行中的积木改动
     * 不是作者的意图；作者在编辑器里改的东西各有各的存处（装配数据在角色上，场景设置在舞台上）。
     */
    changed({force = false} = {}) {
        if (this.running && !force) {
            this.persistAfterStop = true;
            return this.touched();
        }
        this.revision++;
        this.registry.notify();
        this.requestDraw();
        if (!this.persistTimer) this.persistTimer = setTimeout(() => this.flush(), 180);
    }
    exportState() {
        return compactSaved(this.exportFull());
    }
    /** 没收拾过的整份（每一类都在、空的也在）。 */
    exportFull() {
        return this.deferred.merge({
            v: VERSION,
            on: this.state.enabled,
            // 存的都是作品里的那一份：积木建的不存，积木改过的存改之前的
            worlds: [...this.worlds.values()].map(w => savedWorld(w.authoredConfig || w.config)),
            // 装配管着的身体不存：它们每次都从装配数据重新建（角色身上的「物理」一节才是真相），
            // 积木「把我的物理设为」临时开出来的更不该进作品
            bodies: [...this.objects.values()]
                .filter(e => !e.transient && !e.rig)
                .map(e => this.savedBody(e.record.initial || e.record.config, e.target)),
            joints: [...this.worlds.values()].flatMap(w => [
                ...[...w.joints.values()]
                    .filter(
                        j =>
                            !j.runtime &&
                            !this.objects.get(j.config.a)?.transient &&
                            !this.objects.get(j.config.b)?.transient
                    )
                    .map(j => ({...copy(j.authored || j.config), world: w.id})),
                ...w.retired.joints.map(j => ({...copy(j), world: w.id}))
            ]),
            fields: [...this.worlds.values()].flatMap(w => [
                ...[...w.fields.entries.values()]
                    .filter(e => !e.runtime && !this.objects.get(e.config.follow)?.transient)
                    .map(e => ({...copy(e.authored || e.config), world: w.id})),
                ...w.retired.fields.map(({contours, ...f}) => ({...copy(f), world: w.id}))
            ]),
            pointGroups: [...this.worlds.values()]
                .filter(w => w._points || w.retired.pointGroups.length)
                .map(w => ({world: w.id, groups: [...(w._points?.serialize() || []), ...copy(w.retired.pointGroups)]})),
            softBodies: [...this.worlds.values()]
                .filter(w => w._softBodies || w.retired.softBodies.length)
                .map(w => ({
                    world: w.id,
                    objects: [
                        ...(w._softBodies
                            ?.serialize({
                                includeBody: id => this.objects.get(id)?.world === w && !this.objects.get(id)?.transient
                            })
                            .map(v => this.softTargets.savedDefinition(v)) || []),
                        ...copy(w.retired.softBodies)
                    ]
                })),
            initials: this.exportInitials(),
            scripts: this.scripts.serialize()
        });
    }
    surfaces() {
        return [...this.pointRenderer.surfaces(), ...this.ropeRenderer.surfaces()];
    }
    // 内容和上次写进作品的一样就不写，也不把作品标成「已修改」
    flush() {
        clearTimeout(this.persistTimer);
        this.persistTimer = null;
        if (!this.configurationLoadError && this.runtime.gandi) {
            const state = this.exportState(),
                text = JSON.stringify(state);
            this.runtime.gandi.configs ||= {};
            const stored = this.runtime.gandi.configs[CONFIG_KEY];
            if (text === this.lastFlushed && stored) return;
            // 刚打开的作品：算出来的和作品里存着的一样，就不写、不把作品标成「已修改」
            if (stored && JSON.stringify(stored) === text) {
                this.lastFlushed = text;
                return;
            }
            this.lastFlushed = text;
            this.runtime.gandi.configs[CONFIG_KEY] = state;
            this.runtime.emitProjectChanged?.();
        }
    }
    inspect() {
        return {
            foreignPose: this.foreignPose.inspect(),
            debug: this.debug.inspect(),
            deferredConfiguration: this.deferred.inspect(),
            configurationLoadError: this.configurationLoadError || '',
            version: this.version,
            build: this.build,
            enabled: this.state.enabled,
            stopped: this.stopped,
            paused: this.paused,
            worlds: [...this.worlds.values()].map(w => w.inspect()),
            objects: [...this.objects.values()].map(e => ({
                id: e.id,
                name: e.record.config.name,
                target: e.target?.id || null,
                isClone: e.transient,
                world: e.world.id,
                camera: this.cameraStatus(e.id),
                control: this.controlStatus(e),
                ...e.world.motion(e.id)
            })),
            pointGroups: [...this.worlds.values()]
                .filter(w => w._points)
                .map(w => ({world: w.id, ...w.points.inspect()})),
            softBodies: [...this.worlds.values()]
                .filter(w => w._softBodies)
                .map(w => ({world: w.id, ...w.softBodies.inspect()})),
            softTargets: this.softTargets.inspect(),
            softRenderer: this.softRenderer.inspect(),
            ropes: this.ropes.inspect(),
            ropeRenderer: this.ropeRenderer.inspect(),
            liquidRenderer: this.pointRenderer.inspect(),
            liquidQueries: this.liquidQueries.inspect(),
            liquidEvents: this.liquidEvents.inspect(),
            particleCoupling: this.particleCoupling.inspect(),
            scripts: this.scripts.inspect(),
            commands: this.commands.inspect(),
            pending: this.pending.size,
            geometry: this.cache.inspect(),
            errors: this.currentErrors().slice(-8),
            errorHistory: this.errors.slice(-64)
        };
    }
    dispose() {
        if (this.disposed) return;
        this.prewarmer.cancelAll('disposed');
        this.flush();
        this.commands.clear();
        this.scripts.clear();
        this.disposed = true;
        this.waterRenderer.dispose();
        this.foreignPose.dispose();
        this.stageDrag.dispose();
        this.debug.dispose();
        this.frameLease.release();
        this.particleCoupling.releaseAll();
        this.liquidQueries.clear();
        this.liquidEvents.clear();
        this.softTargets.clear();
        this.ropes.clear();
        this.ropeRenderer.dispose();
        this.softRenderer.dispose();
        this.pointRenderer.dispose();
        this.pending.clear();
        for (const target of this.cloneHooks.keys()) this.restoreCloneHook(target);
        this.loading++;
        for (const [event, fn] of this.events) this.runtime.off?.(event, fn);
        for (const id of [...this.objects.keys()]) this.removeBody(id, false);
        for (const w of this.worlds.values()) w.dispose();
        this.worlds.clear();
        this.debug.reset();
        this.cache.dispose();
        this.unregister?.();
    }
}
