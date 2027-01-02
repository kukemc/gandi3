import {createRigSync} from '@gandi-engine/fx-core/src/rig-sync.js';
import {createSceneSync} from '@gandi-engine/fx-core/src/scene-sync.js';
import {objectItemsOf} from '@gandi-engine/fx-core/src/host.js';
import {CHARACTER_DEFAULTS, CHARACTER_MODES} from './characters.js';

// 手感那二十几个数（模式另算）：和角色系统用同一张表，两边默认值才不会各说各的
const {mode: _mode, ...CHARACTER_FEEL} = CHARACTER_DEFAULTS;

/**
 * 物体上的物理 → 控制器里的刚体。
 *
 * 一个物体一个**身体**（`physics` 这一节：动态 / 静止、质量、摩擦……），身体上装任意多个
 * **碰撞体**（`hull` 这一列：方框、圆、胶囊、手绘多边形，各有各的位置）。一张地图就是一个
 * 静止的身体加几十个碰撞体。一个碰撞体都没装时，身体按当前造型的轮廓算。
 *
 * 这里每帧扫一遍角色和克隆体：该有身体的 `enableTarget`，配置变了 `updateBody`（换世界
 * 也走它），换到别的物体 `removeTarget`。隐藏不拆身体：隐藏时怎么办是身体自己的
 * `hiddenMode`（照常 / 暂停 / 不碰撞），控制器每步看 target.visible 处理。
 */

export const PHYSICS_NS = 'physics';

export const PHYSICS_DEFAULTS = {
    on: false,
    type: 'dynamic', // dynamic | static | kinematic | character
    world: 'default',
    massMode: 'mass',
    mass: 1,
    density: 1,
    friction: 0.3,
    restitution: 0.2,
    surfaceSpeed: 0,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 1,
    fixedRotation: false,
    bullet: false,
    allowSleep: true,
    layer: 1,
    collidesWith: 'all',
    // 隐藏时怎么办：keep 照常 / off 暂停（身体停用，不动也不撞）/ noCollision 照常动但不撞
    whenHidden: 'keep',
    oneWay: false,
    scriptMove: 'slide',
    footprint: 0,
    depthSort: true,
    depthOffset: 0,
    // 只检测：整个身体只报碰到了，不挡路（一个碰撞体都没画、按造型轮廓算的时候也管用）
    sensor: false,
    // 没开物理的角色也参与前后遮挡（不管世界是什么视角），偏移用上面那个 depthOffset
    sortAlone: false,
    // 类型是「角色」时：怎么走，和手感。键名、默认值和 characters.js 的 CHARACTER_DEFAULTS 一致
    charMode: 'auto',
    feel: 'default',
    ...CHARACTER_FEEL
};

/** 手感参数的键（不含模式）。 */
export const FEEL_KEYS = Object.keys(CHARACTER_FEEL);

/**
 * 几套现成的手感：选一套就是把这几项一起写进去，之后每一项照样能单独改。
 * 没列出来的项用默认值。
 */
export const FEEL_PRESETS = {
    default: {},
    // 起步和刹车都快，空中也听话，落得急：按哪儿走哪儿
    snappy: {
        maxSpeed: 260,
        acceleration: 4000,
        deceleration: 5000,
        airAcceleration: 3200,
        airDeceleration: 1500,
        jumpHeight: 110,
        jumpCut: 0.4,
        jumpBuffer: 0.14,
        fallGravity: 2.2,
        apexSpeed: 60,
        maxFallSpeed: 1000
    },
    // 起步慢、停不住，跑起来才快，跳得高：有惯性的老派平台跳跃
    heavy: {
        maxSpeed: 300,
        acceleration: 900,
        deceleration: 1200,
        airAcceleration: 700,
        airDeceleration: 200,
        jumpHeight: 140,
        jumpCut: 0.5,
        fallGravity: 1.6,
        apexGravity: 0.7,
        apexSpeed: 60
    },
    // 没有加减速：按下就是全速，松手就停
    instant: {
        maxSpeed: 200,
        acceleration: 100000,
        deceleration: 100000,
        airAcceleration: 100000,
        airDeceleration: 100000,
        jumpHeight: 110,
        fallGravity: 1.5,
        apexGravity: 1,
        apexSpeed: 0
    }
};

/** 选一套手感要写进去的那几项（每一项都写，上一套留下的才不会混进来）。 */
export const feelPatch = name => ({feel: name, ...CHARACTER_FEEL, ...(FEEL_PRESETS[name] || {})});

/** 这份数据里的角色设置 → 角色系统认的那张表；类型不是「角色」返回 null。 */
export const characterOf = d => {
    if (d.type !== 'character') {
        return null;
    }
    const out = {mode: CHARACTER_MODES.includes(d.charMode) ? d.charMode : 'auto'};
    for (const key of FEEL_KEYS) {
        const n = Number(d[key]);
        if (Number.isFinite(n)) {
            out[key] = n;
        }
    }
    return out;
};

/**
 * 隐藏时怎么办。键和「照常」的写法跟光照的灯一样（whenHidden / keep）；旧数据里这一项叫
 * hiddenMode、暂停写作 pause，读的时候认一下。
 */
export const whenHiddenOf = d => {
    const old = d.hiddenMode === 'pause' ? 'off' : d.hiddenMode;
    const value = old !== undefined && (d.whenHidden === undefined || d.whenHidden === 'keep') ? old : d.whenHidden;
    return ['keep', 'off', 'noCollision'].includes(value) ? value : 'keep';
};
/** 上面那三档 → 控制器里身体配置的写法。 */
const HIDDEN_MODES = {keep: 'keep', off: 'pause', noCollision: 'noCollision'};

export const HULL_NS = 'hull';
/*
 * 碰撞体一件带不带 `v`：碰撞页新建的带 `v: 1`，更早建的没有。两种是同一种格式，下面的 shapeOf 一个键
 * 一个键地读，`v` 不碰。哪天格式要改（从 2 写起），就在 shapeOf 里按 `h.v` 分开读，没有 `v` 的当 1。
 */

export /**
 * 「撞哪些」：装配里是一串层号（勾了哪几层），一个都没勾就是全撞。
 * 老作品里存的是 'all' 或 '1,2,3' 这种字符串，照样认。
 */
const layersOf = v => {
    if (v === undefined || v === null || v === 'all' || v === '') {
        return 'all';
    }
    // 积木「把我与碰撞层 … 的碰撞设为 关」把最后一层也关掉时是 'none'：一层都不撞。
    // 装配里不选仍然是全撞，老作品不受影响
    if (v === 'none') {
        return 'none';
    }
    const list = Array.isArray(v) ? v : String(v).split(/[,，\s]+/);
    const out = list.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 16);
    return out.length ? out : 'all';
};

export const HULL_DEFAULTS = {
    on: true,
    name: '',
    source: 'box', // box | circle | capsule | polygon | costume
    dx: 0,
    dy: 0, // 碰撞体中心相对物体旋转中心（本地坐标，y 向下）
    width: 60,
    height: 60,
    radius: 30,
    /** 手绘多边形的顶点，相对碰撞体中心（本地坐标，y 向下） */
    polygon: [],
    /** 「按轮廓生成」的简化容差（本地单位）：只给编辑器那个按钮用，运行时不看 */
    simplify: 2,
    // 方框和胶囊的角度（度，顺时针为正；本地坐标 y 向下，物理世界 y 向上，所以传下去取反）
    angle: 0,
    sensor: false
};

/** 一个碰撞体 → 控制器里的一个形状（物理世界 y 向上）。 */
// 物理那边的单位方向是 90（config.js 的 radians(d) = (90 − d)），不是 0：
// 本地 y 向下顺时针 angle 度，到物理（y 向上）里是 −angle，所以 direction = 90 + angle
const shapeOf = h => {
    const base = {
        id: h.id || 'main',
        name: h.name || h.id,
        x: Number(h.dx || 0),
        y: -Number(h.dy || 0),
        sensor: Boolean(h.sensor)
    };
    switch (h.source) {
        case 'circle': {
            /*
             * 圆和椭圆是同一种：两个半径相等走仿真的圆（有闭式碰撞，最便宜），不等就在这里
             * 切成多边形交给它。
             *
             * 顶点数和取点方式跟 scratch-vm 那边判定用的那一套一致（4 的倍数，两个半径正好
             * 落在采样点上）—— 判定和仿真对同一个椭圆必须看到同一个形状，差一点就会出现
             * 「判定说碰上了，物理不弹」这种最难查的账。
             *
             * 角度直接烤进顶点里，和 polygon 那一路一样：`direction` 留给方框和胶囊，
             * 多边形在 shapePieces 里走的是 `radians(undefined)`，不能靠它转。
             */
            const rx = Math.abs(Number(h.radius) || 0);
            const ry = h.ry === undefined || h.ry === null ? rx : Math.abs(Number(h.ry) || 0);
            if (Math.abs(ry - rx) < 1e-9) {
                return {...base, type: 'circle', radius: rx};
            }
            const n = 24;
            const rad = (Number(h.angle || 0) * Math.PI) / 180;
            const c = Math.cos(rad);
            const sn = Math.sin(rad);
            const vertices = [];
            for (let i = 0; i < n; i++) {
                const th = (i / n) * Math.PI * 2;
                const ax = rx * Math.cos(th);
                const ay = ry * Math.sin(th);
                vertices.push([Number(h.dx || 0) + ax * c - ay * sn, -(Number(h.dy || 0) + ax * sn + ay * c)]);
            }
            return {...base, type: 'polygon', x: 0, y: 0, vertices};
        }
        case 'capsule':
            return {
                ...base,
                type: 'capsule',
                width: Number(h.width),
                height: Number(h.height),
                direction: 90 + Number(h.angle || 0)
            };
        case 'polygon': {
            const pts = h.polygon || [];
            if (pts.length < 3) {
                // 还在画：不到三个点不成形，先给个不碰的占位
                return {...base, type: 'rectangle', width: 1, height: 1, sensor: true};
            }
            return {
                ...base,
                type: 'polygon',
                x: 0,
                y: 0,
                vertices: pts.map(([x, y]) => [Number(x) + Number(h.dx || 0), -(Number(y) + Number(h.dy || 0))])
            };
        }
        case 'costume':
            return {...base, type: 'costume', followCostume: true, x: 0, y: 0};
        default:
            return {
                ...base,
                type: 'rectangle',
                width: Number(h.width),
                height: Number(h.height),
                direction: 90 + Number(h.angle || 0)
            };
    }
};

/** 身体 + 它的碰撞体 → 控制器的 patch。 */
export const bodyPatch = (d, hulls) => ({
    type: d.type,
    world: d.world || 'default',
    massMode: d.massMode,
    mass: Number(d.mass),
    density: Number(d.density),
    friction: Number(d.friction),
    restitution: Number(d.restitution),
    linearDamping: Number(d.linearDamping),
    angularDamping: Number(d.angularDamping),
    gravityScale: Number(d.gravityScale),
    surfaceSpeed: Number(d.surfaceSpeed) || 0,
    fixedRotation: Boolean(d.fixedRotation),
    bullet: Boolean(d.bullet),
    allowSleep: d.allowSleep !== false,
    layer: Number(d.layer),
    collidesWith: layersOf(d.collidesWith),
    hiddenMode: HIDDEN_MODES[whenHiddenOf(d)],
    oneWay: Boolean(d.oneWay),
    scriptMove: d.scriptMove,
    footprint: Number(d.footprint) || 0,
    depthSort: d.depthSort !== false,
    depthOffset: Number(d.depthOffset) || 0,
    shapes: (hulls.length ? hulls.map(shapeOf) : [{id: 'main', type: 'costume', followCostume: true}]).map(s =>
        d.sensor && !s.sensor ? {...s, sensor: true} : s
    )
});

/** 两份 patch 之间变了的那几项（数组、对象按内容比）。 */
const changedOnly = (before, after) => {
    const out = {};
    for (const key of Object.keys(after)) {
        const a = after[key],
            b = before[key];
        if (a === b || (a && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b))) {
            continue;
        }
        out[key] = a;
    }
    return out;
};

export function createPhysicsRig(runtime, controller) {
    // target → {hulls, data, sig}：上一次同步进去的是什么
    const applied = new WeakMap();
    // 编辑时攒着的改动：target → patch，作品没在跑时不必每帧重建刚体
    const pending = new Map();
    let flushing = 0;

    /*
     * 作品在跑的时候立刻应用；没在跑（作者正在编辑器里拖碰撞体）就攒一下。
     *
     * 改一件碰撞体，`updateBody` 会把这个身体的**全部**形状重建一遍。拖动时每帧都改，
     * 一百个碰撞体就是每帧重建一百个 —— 实测装配编辑器掉到 27 帧。作品没在跑时这些
     * 形状没人用，晚 120 毫秒再建没有任何区别；绿旗一按会先冲掉攒着的，起跑状态是对的。
     */
    const running = () =>
        (runtime.threads || []).length > 0 || Boolean(runtime._steppingInterval && runtime.threads?.length);
    const applyEdit = (target, patch) => {
        const entry = controller.targets.get(target.id);
        if (!entry || entry.target !== target) return;
        const failed = error => {
            if (controller.targets.get(target.id) === entry) forget(target);
            controller.error(error);
        };
        try {
            controller.updateBody(entry.id, patch, {persist: false})?.catch?.(failed);
        } catch (error) {
            failed(error);
        }
    };
    const flush = () => {
        flushing = 0;
        for (const [target, patch] of pending) {
            applyEdit(target, patch);
        }
        pending.clear();
    };
    const editIdle = (target, patch) => {
        // 攒着的是「改了哪几项」，一项一项往上叠
        pending.set(target, {...(pending.get(target) || {}), ...patch});
        // 一直在拖就一直往后推：中途建出来的那些形状没人看得到，只会吃掉这一帧
        if (flushing) {
            clearTimeout(flushing);
        }
        flushing = setTimeout(flush, 120);
    };
    // 绿旗按下去之前把攒着的都应用掉，起跑时形状是最新的
    const onRunStart = () => {
        if (flushing) {
            clearTimeout(flushing);
        }
        flush();
    };
    runtime.on('PROJECT_RUN_START', onRunStart);

    /** 这一次没发成：忘掉「上一次发的是什么」，下一次整份重发。 */
    const forget = target => {
        const was = applied.get(target);
        if (was) {
            was.patch = null;
        }
    };

    /** 装配里配的角色模式和手感交给角色系统（类型不是「角色」就撤掉）。 */
    const setCharacter = (entry, d) => {
        if (entry?.id) {
            controller.characters.base(entry.id, characterOf(d));
        }
    };
    // 「没开物理也参与前后遮挡」的那些：target → 上次交给排序器的偏移
    const sorted = new WeakMap();

    const sync = createRigSync(runtime, {
        ns: PHYSICS_NS,
        defaults: PHYSICS_DEFAULTS,
        hiddenPolicy: 'keep',
        // 没开物理、只开了前后遮挡的也要过一遍 apply：排序器得知道它
        active: d => d.on === true || d.sortAlone === true,
        apply(target, d, at, {fresh}) {
            if (d.on !== true) {
                // 只参与前后遮挡：身体（刚从「开」改过来的话）拆掉
                if (controller.targets.get(target.id) || controller.pending.has(target.id)) {
                    applied.delete(target);
                    pending.delete(target);
                    controller.removeTarget(target);
                }
                const offset = Number(d.depthOffset) || 0;
                if (sorted.get(target) !== offset) {
                    sorted.set(target, offset);
                    controller.depth.set(target, true, offset);
                }
                return;
            }
            if (sorted.has(target)) {
                sorted.delete(target);
                controller.depth.clear(target);
            }
            // objectItemsOf 和 d 都是按版本缓存的同一个引用：没变就到此为止。要拿未过滤的那份比 ——
            // filter 出来的每次都是新数组，拿它比引用永远不相等，每帧每个角色都得重拼一遍配置
            const items = objectItemsOf(target, HULL_NS, HULL_DEFAULTS);
            const was = applied.get(target);
            const entry = controller.targets.get(target.id);
            // 数据没变、身体也还在（或者正在建）：到此为止。身体被别处清掉了（重新读配置）就得重建 ——
            // 装配管着的身体不进物理的存档，没人替它建回来
            if (was && was.hulls === items && was.data === d && !fresh && (entry || controller.pending.has(target.id))) {
                return;
            }
            const hulls = items.filter(h => h.on !== false);
            const patch = bodyPatch(d, hulls);
            const sig = JSON.stringify([patch, characterOf(d)]);
            if (fresh || !entry) {
                /*
                 * 装配管着的身体不进物理自己的存档（persist: false、entry.rig）：身上的「物理」一节才是
                 * 真相，每次打开作品都从它重新建。积木「把我的物理设为」临时开出来的也走这里，更不该存。
                 */
                const adopt = e => {
                    if (e) {
                        e.rig = true;
                    }
                    setCharacter(e, d);
                };
                controller.rigTargets.add(target);
                // 克隆体在身体建好之前就被删了：创建会被取消（异步的那一半），也要接住
                try {
                    const made = controller.enableTarget(target, patch, {persist: false, reference: false});
                    if (made?.then) {
                        made.then(adopt).catch(error => controller.error(error));
                    } else {
                        adopt(made);
                    }
                } catch (error) {
                    controller.error(error);
                }
                applied.set(target, {hulls: items, data: d, sig, patch});
                pending.delete(target);
                return;
            }
            if (was?.sig === sig) {
                applied.set(target, {hulls: items, data: d, sig, patch: was.patch});
                return;
            }
            setCharacter(entry, d);
            /*
             * 只发改了的那几项。带着 shapes 的更新会把这个身体的形状全部重建一遍；积木
             * 每帧改一下摩擦，不该每帧重建一遍碰撞体。上一次发的是什么不知道（刚建、或者
             * 上一次没发成）就整份发。
             */
            const changed = was?.patch ? changedOnly(was.patch, patch) : patch;
            applied.set(target, {hulls: items, data: d, sig, patch});
            if (Object.keys(changed).length === 0) {
                return;
            }
            if (running()) {
                const queued = pending.get(target);
                pending.delete(target);
                try {
                    const done = controller.updateBody(entry.id, {...(queued || {}), ...changed}, {persist: false});
                    done?.catch?.(() => forget(target));
                } catch (error) {
                    forget(target);
                    throw error;
                }
            } else {
                editIdle(target, changed);
            }
        },
        remove(target) {
            applied.delete(target);
            pending.delete(target);
            if (sorted.has(target)) {
                sorted.delete(target);
                controller.depth.clear(target);
            }
            // 还在建的也要撤：不然等它建好，就多出一个没人管的身体
            if (controller.targets.get(target.id) || controller.pending.has(target.id)) {
                controller.removeTarget(target);
            }
        }
    });
    /*
     * 世界被整批换过（恢复到积木记下的样子、读世界存档）：换回来的身体里，装配现在说「关」的要拆掉
     * （记下的时候它还开着，后来用积木关了），别的下一步照现在的设置重新对一遍。
     */
    controller.afterSwap = world => {
        for (const entry of [...controller.targets.values()]) {
            if (entry.world !== world || !entry.rig || !entry.target) {
                continue;
            }
            applied.delete(entry.target);
            pending.delete(entry.target);
            if (sync.dataFor(entry.target).on !== true) {
                controller.removeTarget(entry.target);
            }
        }
    };
    return {
        ...sync,
        // PROJECT_START 先于绿旗帽子，此时 threads 仍为空。先对齐当前造型，
        // 再把这轮及之前暂存的编辑一起提交，不能等到 PROJECT_RUN_START。
        start() {
            sync.refresh();
            onRunStart();
        },
        /*
         * 监听要摘掉：运行时比扩展活得久（编辑器每开一次作品就重装一遍扩展），留着的这一个闭包
         * 会把上一份扩展连同整个包的源码和编译产物一起攥住，每开一次作品多留几 MB。
         */
        dispose() {
            runtime.off('PROJECT_RUN_START', onRunStart);
            if (flushing) {
                clearTimeout(flushing);
                flushing = 0;
            }
            pending.clear();
            sync.dispose();
        },
        /**
         * 只同步这一只，而且马上生效：积木改了设置、下一块就要用到结果。
         * 作品没在跑时改动本来是攒着晚点发的（见 editIdle），这里把这一只攒着的也冲掉。
         */
        refreshTarget(target) {
            sync.refreshTarget(target);
            const patch = pending.get(target);
            if (patch) {
                pending.delete(target);
                applyEdit(target, patch);
            }
        }
    };
}

/* ---------- 世界：场景分节 ---------- */

export const WORLD_NS = 'physicsWorld';
/**
 * 「物理世界」这一节的格式版本：头一回写的时候宿主把 `v: 1` 一起写进去（节的定义里带着 `version`）。
 * 没有 `v` 的是更早存的：那时里面还可能有一份 `view`，现在不读它了（视角在场景公共节）。
 * createWorldSync 一个键一个键地取，`v` 不会进世界的配置。
 */
export const WORLD_VERSION = 1;
/**
 * 场景公共节：几个扩展共用的场景设置。现在只有视角（`scene.world = {v: 1, view}`），光照、物理
 * 都读这一份；读用 fx-core 的 sceneViewOf（旧存档里各存各的那两份它也认）。
 */
export const SCENE_NS = 'world';
export const SCENE_VERSION = 1;
/** 视角不在这里：一个场景只存一份，在 `scene.world.view`。 */
export const WORLD_DEFAULTS = {
    groundFriction: 8,
    gravityX: 0,
    gravityY: -980,
    timeScale: 1,
    boundary: 'floor',
    interpolate: true,
    clock: 'realtime',
    mouseDrag: 'editor'
};

/**
 * 舞台上那节「物理世界」改了，默认世界立刻跟着改。
 * 视角不走这里：控制器每帧自己从场景公共节跟（controller.followSceneView）。
 */
export function createWorldSync(runtime, controller) {
    return createSceneSync(runtime, {
        ns: WORLD_NS,
        defaults: WORLD_DEFAULTS,
        apply(d) {
            controller.updateWorld('default', {
                groundFriction: Number(d.groundFriction ?? 8),
                gravityX: Number(d.gravityX),
                gravityY: Number(d.gravityY),
                timeScale: Number(d.timeScale),
                boundary: d.boundary,
                interpolate: d.interpolate !== false,
                clock: d.clock,
                mouseDrag: d.mouseDrag
            });
        }
    });
}
