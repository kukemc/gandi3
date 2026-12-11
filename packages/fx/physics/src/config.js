import {normalizePersistentId} from './target-reference.js';

// 扩展 id 只在 id.js 里写一次；别的文件照旧从这里拿
export {ID} from './id.js';

export const NAME = 'Gandi 物理系统',
    BUILD = 38,
    // 存档的版本号：作品配置（`configs.gandiPhysics.v`）和装配里「物理」那一节（`data.physics.v`）带它。
    // 没有 `v` 的是 2 之前的旧数据，读的时候转一次（见 controller.loadState、rig.js）。以后只加键，不改已有键的意思。
    // 另外几份各有各的版本号：场景公共节 `scene.world.v`（rig.js 的 SCENE_VERSION）、世界存档串的 `v`
    // （world-checkpoint.js）。碰撞体（`items.hull[]`）和场景的「物理世界」一节（`scene.physicsWorld`）自己不带 `v`：
    // 它们没有 `v` 就是第一版，哪天要改格式从 2 写起
    VERSION = 2,
    CONFIG_KEY = 'gandiPhysics';
/** 场景的视角：`side` 横版 / `topdown` 俯视 / `oblique` 斜俯视（俯视和角色走法的 `topdown` 是同一个词）。 */
export const VIEWS = ['side', 'topdown', 'oblique'];
export const viewOf = v => (v === 'top' ? 'topdown' : VIEWS.includes(v) ? v : 'side');
export const UNIT_SCALE = 100;
export const LIMITS = {
    worlds: 8,
    bodies: 2048,
    fixtures: 512,
    vertices: 8192,
    joints: 4096,
    points: 10000,
    events: 2048
};
// 「设速度」这类积木每帧每个物体都要 merge 一遍整份配置：别为每个键建 [k, v] 小数组、filter、fromEntries。
// 结果和原来逐项一致：自有可枚举键、原顺序，跳过三个危险键；数组照旧 map（保留空洞）。
const unsafeKey = k => k === '__proto__' || k === 'prototype' || k === 'constructor';
export const copy = v => {
    if (Array.isArray(v)) return v.map(copy);
    if (!v || typeof v !== 'object') return v;
    const result = {},
        keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (!unsafeKey(k)) result[k] = copy(v[k]);
    }
    return result;
};
export const merge = (base, patch) => {
    const result = copy(base);
    for (const [key, value] of Object.entries(patch || {})) {
        if (unsafeKey(key)) continue;
        result[key] =
            value &&
            typeof value === 'object' &&
            !Array.isArray(value) &&
            result[key] &&
            typeof result[key] === 'object' &&
            !Array.isArray(result[key])
                ? merge(result[key], value)
                : copy(value);
    }
    return result;
};
const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const choose = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
export const bool = (v, fallback = false) =>
    v === undefined ? fallback : v === true || v === 'true' || v === 1 || v === '1';
export const number = (v, def, min = -1e6, max = 1e6) => clamp(finite(v, def), min, max);
export const name = (v, def) =>
    String(v ?? def)
        .trim()
        .slice(0, 100) || def;
export const radians = direction => ((90 - direction) * Math.PI) / 180;
export const direction = angle => 90 - (angle * 180) / Math.PI;
// 图层写法（'all'、'1,2'、[1, 2]）→ 位掩码。热路径里反复传同一个字符串，按字符串缓存
const maskCache = new Map();
export const maskBits = value => {
    if (value === undefined || value === null || value === 'all' || value === '全部') return 65535;
    if (typeof value === 'number') return Number.isInteger(value) && value >= 1 && value <= 16 ? 1 << (value - 1) : 0;
    const cacheKey = Array.isArray(value) ? null : String(value);
    if (cacheKey !== null && maskCache.has(cacheKey)) return maskCache.get(cacheKey);
    const values = Array.isArray(value) ? value : cacheKey.split(/[,，\s]+/);
    let bits = 0;
    for (const layer of values) {
        const n = Number(layer);
        if (Number.isInteger(n) && n >= 1 && n <= 16) bits |= 1 << (n - 1);
    }
    if (cacheKey !== null && maskCache.size < 256) maskCache.set(cacheKey, bits);
    return bits;
};
export const normalizeWorld = (v = {}) => ({
    id: name(v.id, 'default'),
    name: name(v.name, v.id === 'default' || !v.id ? '默认世界' : v.id),
    space: choose(v.space, ['world', 'screen'], 'world'),
    // 视角：side 横版（有重力）；topdown 俯视、oblique 斜俯视（宝可梦、星露谷）：没有重力，
    // 动态物体按 groundFriction 在地面上慢慢停下，角色默认按俯视角走；斜俯视另外按画面底边排前后遮挡。
    // 这一项不存：一个场景的视角只有一份，在场景公共节 `scene.world.view` 里，每帧从那儿同步过来（rig.js）
    view: viewOf(v.view),
    groundFriction: number(v.groundFriction, 8, 0, 100),
    gravityX: number(v.gravityX, 0),
    gravityY: number(v.gravityY, -980),
    timeScale: number(v.timeScale, 1, 0, 10),
    step: 1 / number(v.hz, 60, 15, 240),
    hz: number(v.hz, 60, 15, 240),
    maxSteps: Math.round(number(v.maxSteps, 5, 1, 20)),
    velocityIterations: Math.round(number(v.velocityIterations, 8, 1, 40)),
    positionIterations: Math.round(number(v.positionIterations, 3, 1, 30)),
    pointSubsteps: Math.round(number(v.pointSubsteps, 2, 1, 8)),
    liquidQueryBudget: Math.round(number(v.liquidQueryBudget, 2000000, 1000, 20000000)),
    initialDensityBudget: Math.round(number(v.initialDensityBudget, 2000000, 1000, 20000000)),
    enabled: bool(v.enabled, true),
    resetOnGreenFlag: bool(v.resetOnGreenFlag, true),
    allowSleep: bool(v.allowSleep, true),
    // 角色画在两步物理之间的插值位置上，帧率和物理频率不整除时不顿
    interpolate: bool(v.interpolate, true),
    // realtime：按真实时间追赶；frame：每个 VM 帧固定前进 1/帧率 秒，同样的输入得到同样的结果
    clock: choose(v.clock, ['realtime', 'frame'], 'realtime'),
    // 作品运行时在舞台上拖物体：editor 只在编辑器里，always 全屏和发布后也能拖，off 不能拖
    mouseDrag: choose(v.mouseDrag, ['editor', 'always', 'off'], 'editor'),
    // 两物体沿法线的接近速度超过它（舞台单位/秒）才算一次撞击；静止接触每步都有 g·dt 的接近速度
    impactSpeed: number(v.impactSpeed, 100, 0, 1e6),
    boundary: choose(v.boundary, ['none', 'floor', 'box', 'custom'], 'none'),
    bounds: {
        left: number(v.bounds?.left, -240),
        right: number(v.bounds?.right, 240),
        bottom: number(v.bounds?.bottom, -180),
        top: number(v.bounds?.top, 180)
    },
    maximum: Math.round(number(v.maximum, 1024, 1, LIMITS.bodies))
});
export const normalizeShape = (v = {}, id = 'main') => ({
    id: name(v.id, id),
    name: name(v.name, v.id || id),
    type: choose(v.type, ['rectangle', 'circle', 'capsule', 'polygon', 'costume', 'edge'], 'rectangle'),
    width: number(v.width, 40, 0.01, 100000),
    height: number(v.height, 40, 0.01, 100000),
    radius: number(v.radius, 20, 0.005, 50000),
    x: number(v.x, 0),
    y: number(v.y, 0),
    direction: number(v.direction, 90),
    sensor: bool(v.sensor),
    source: String(v.source || 'costume:current'),
    followCostume: bool(v.followCostume, true),
    threshold: number(v.threshold, 0.1, 0, 1),
    precision: number(v.precision, 1, 0, 20),
    vertices: Array.isArray(v.vertices)
        ? v.vertices.map(p => [finite(p[0]), finite(p[1])])
        : [
              [-20, -20],
              [20, -20],
              [20, 20],
              [-20, 20]
          ],
    holes: Array.isArray(v.holes) ? v.holes.map(loop => loop.map(p => [finite(p[0]), finite(p[1])])) : [],
    friction: v.friction == null ? null : number(v.friction, 0.3, 0, 10),
    restitution: v.restitution == null ? null : number(v.restitution, 0.2, 0, 1),
    density: v.density == null ? null : number(v.density, 1, 0, 1e9)
});
export const normalizeBody = (v = {}) => ({
    id: name(v.id, 'body'),
    name: name(v.name, v.id || '物体'),
    world: name(v.world, 'default'),
    // character：游戏角色（平台跳跃、俯视角的主角和敌人），由角色系统碰撞并沿表面滑，不被推、不弹
    type: choose(v.type, ['dynamic', 'static', 'kinematic', 'character'], 'dynamic'),
    x: number(v.x, 0),
    y: number(v.y, 0),
    direction: number(v.direction, 90),
    scaleX: number(v.scaleX, 1, -1000, 1000),
    scaleY: number(v.scaleY, 1, -1000, 1000),
    vx: number(v.vx, 0),
    vy: number(v.vy, 0),
    angularVelocity: number(v.angularVelocity, 0),
    massMode: choose(v.massMode, ['mass', 'density'], 'mass'),
    mass: number(v.mass, 1, 0.000001, 1e9),
    density: number(v.density, 1, 0.000001, 1e9),
    centerX: number(v.centerX, 0),
    centerY: number(v.centerY, 0),
    friction: number(v.friction, 0.3, 0, 10),
    restitution: number(v.restitution, 0.2, 0, 1),
    // 传送带：站在它上面的东西被带着走的速度（舞台单位/秒，正数向右）
    surfaceSpeed: number(v.surfaceSpeed, 0, -100000, 100000),
    linearDamping: number(v.linearDamping, 0, 0, 100),
    angularDamping: number(v.angularDamping, 0, 0, 100),
    gravityScale: number(v.gravityScale, 1, -100, 100),
    fixedRotation: bool(v.fixedRotation),
    bullet: bool(v.bullet),
    allowSleep: bool(v.allowSleep, true),
    awake: bool(v.awake, true),
    active: bool(v.active, true),
    layer: Math.round(number(v.layer, 1, 1, 16)),
    collidesWith: v.collidesWith === undefined ? 'all' : copy(v.collidesWith),
    inheritClones: bool(v.inheritClones, true),
    hiddenMode: choose(v.hiddenMode, ['keep', 'pause', 'noCollision'], 'keep'),
    // 单向平台：只挡从上面（物体自身的「上」）落下来的东西，从下面、侧面可以穿过
    oneWay: bool(v.oneWay),
    // 脚本用运动积木挪动角色时：slide 沿途碰撞并贴着障碍滑，teleport 直接放过去（旧行为）。
    // 一次挪得比身体还远的（「移到出生点」这类）两种模式都是瞬移
    scriptMove: choose(v.scriptMove, ['slide', 'teleport'], 'slide'),
    // 脚底碰撞：只用碰撞外形最底下这么高（舞台单位）的一截挡路，0 不裁。斜俯视里树、房子、角色只有
    // 脚底占地，人能走到树冠、屋檐后面去
    footprint: number(v.footprint, 0, 0, 100000),
    // 斜俯视按画面底边排前后：depthSort 关掉就不参与（地毯、影子另外处理）；depthOffset 加到排序用的
    // 底边上，正数往后排、负数往前排
    depthSort: bool(v.depthSort, true),
    depthOffset: number(v.depthOffset, 0),
    target: v.target
        ? {
              name: name(v.target.name, ''),
              stage: bool(v.target.stage),
              ...(v.target.persistentId !== undefined && v.target.persistentId !== ''
                  ? {persistentId: normalizePersistentId(v.target.persistentId)}
                  : {})
          }
        : null,
    shapes: (Array.isArray(v.shapes) ? v.shapes : [{}])
        .slice(0, LIMITS.fixtures)
        .map((s, i) => normalizeShape(s, i ? 'shape' + (i + 1) : 'main'))
});
export const validateWorld = v => {
    if (
        v.initialDensityBudget !== undefined &&
        (!Number.isInteger(Number(v.initialDensityBudget)) ||
            Number(v.initialDensityBudget) < 1000 ||
            Number(v.initialDensityBudget) > 20000000)
    )
        throw Error('液体初始化邻域预算需要 1000 到 20000000 的整数');
    const c = normalizeWorld(v);
    if (c.bounds.left >= c.bounds.right || c.bounds.bottom >= c.bounds.top)
        throw Error('世界边界的左/下限必须小于右/上限');
    return c;
};
export const JOINT_TYPES = [
    'distance',
    'spring',
    'rope',
    'revolute',
    'prismatic',
    'weld',
    'wheel',
    'motor',
    'friction',
    'mouse'
];
export function normalizeJoint(v = {}) {
    if (!JOINT_TYPES.includes(v.type)) throw Error('不支持的关节类型：' + v.type);
    if (!v.id || !v.a || !v.b) throw Error('关节需要 ID 和两个端点');
    const n = (key, def, min = -1e6, max = 1e6) => {
        if (v[key] === undefined) return def;
        const value = Number(v[key]);
        if (!Number.isFinite(value) || value < min || value > max) throw Error('关节参数无效：' + key);
        return value;
    };
    const c = {
        id: name(v.id, ''),
        name: name(v.name, v.id),
        a: String(v.a),
        b: String(v.b),
        type: v.type,
        ax: n('ax', 0),
        ay: n('ay', 0),
        bx: n('bx', 0),
        by: n('by', 0),
        axisX: n('axisX', 1),
        axisY: n('axisY', 0),
        frequency: n('frequency', {spring: 4, wheel: 4, mouse: 5}[v.type] ?? 0, 0, 1000),
        damping: n('damping', v.type === 'mouse' ? 0.7 : 0.5, 0, 1),
        // 马达、摩擦、拖拽关节用的力与扭矩上限（质量单位×舞台单位/秒²，扭矩再乘舞台单位）
        maxForce: n('maxForce', v.type === 'friction' ? 1000 : 100000, 0, 1e12),
        maxTorque: n('maxTorque', 100000, 0, 1e12),
        // 马达关节：每步修正相对位姿误差的比例
        correction: n('correction', 0.3, 0, 1),
        // 拖拽关节的目标点（舞台坐标）
        targetX: n('targetX', 0),
        targetY: n('targetY', 0),
        lower: n('lower', v.type === 'prismatic' ? -100 : -90),
        upper: n('upper', v.type === 'prismatic' ? 100 : 90),
        motorSpeed: n('motorSpeed', 0),
        maxMotorForce: n('maxMotorForce', 10000, 0, 1e12),
        breakForce: n('breakForce', 0, 0, 1e12),
        breakTorque: n('breakTorque', 0, 0, 1e12),
        collideConnected: bool(v.collideConnected),
        limit: bool(v.limit),
        motor: bool(v.motor)
    };
    for (const key of ['length', 'maxLength']) if (v[key] !== undefined) c[key] = n(key, undefined, 0.001);
    if (v.referenceDirection !== undefined) c.referenceDirection = n('referenceDirection', undefined);
    if (v.localAxisX !== undefined && v.localAxisY !== undefined) {
        c.localAxisX = n('localAxisX');
        c.localAxisY = n('localAxisY');
    }
    if (c.lower > c.upper) throw Error('关节下限必须小于或等于上限');
    if (Math.hypot(c.axisX, c.axisY) < 1e-9) throw Error('滑轨轴向不能为零');
    if (c.localAxisX !== undefined && Math.hypot(c.localAxisX, c.localAxisY) < 1e-9)
        throw Error('滑轨局部轴向不能为零');
    return c;
}
export const getPath = (obj, path) =>
    String(path)
        .split('.')
        .reduce((at, key) => at?.[key], obj);
export const pathPatch = (path, value) => {
    const keys = String(path).split('.');
    if (keys.some(k => !k || ['__proto__', 'prototype', 'constructor'].includes(k))) throw Error('参数路径无效');
    const result = {};
    let at = result;
    for (const key of keys.slice(0, -1)) at = at[key] = {};
    at[keys.at(-1)] = value;
    return result;
};
