import {
    Vec2,
    World,
    EdgeShape,
    CircleShape,
    BoxShape,
    AABB,
    testOverlap,
    Transform,
    Fixture,
    DistanceJoint,
    RopeJoint,
    RevoluteJoint,
    PrismaticJoint,
    WeldJoint,
    WheelJoint,
    MotorJoint,
    FrictionJoint,
    MouseJoint,
    ShapeCast,
    ShapeCastInput,
    ShapeCastOutput,
    WorldManifold,
    Distance,
    DistanceInput,
    DistanceOutput,
    SimplexCache
} from 'planck';
import {PhysicsPointSystem} from './point-system.js';
import {SoftSystem} from './soft-system.js';
import {
    validateWorld,
    LIMITS,
    merge,
    normalizeBody,
    radians,
    copy,
    maskBits,
    direction,
    normalizeJoint,
    UNIT_SCALE
} from './config.js';
import {FixedClock} from '@gandi-engine/fx-core/src/registry.js';
import {EventQueue} from './event-queue.js';
import {FieldSystem} from './fields.js';
import {shapePieces, planckShape, outlineOf} from './geometry.js';

const vector = (x, y) => Vec2(x / UNIT_SCALE, y / UNIT_SCALE);
// 存进作品的「不互相碰撞」配对用 JSON 数组当键（存档格式），不能改
export const pairKey = (a, b) => JSON.stringify(a < b ? [a, b] : [b, a]);
// 只在内存里用的接触配对键，走热路径，不序列化
const contactKey = (a, b) => (a < b ? a + '\u0000' + b : b + '\u0000' + a);
const MOTION_KEYS = ['x', 'y', 'direction', 'vx', 'vy', 'angularVelocity', 'awake', 'active'];
// 角色在 planck 里是运动学物体：不受力、不被推，位置由角色系统算
const nativeType = type => (type === 'character' ? 'kinematic' : type);
/**
 * 角色站着时碰撞形状（不算圆角外皮）离地面还有一层缝：planck 的形状投射在两边圆角外皮相碰之前就停下，
 * 再加上角色控制器留的 0.2 像素。缝的大小随地面形状变（地形轮廓链约 0.8 像素、方块约 1.2 像素），
 * 角色站稳后统一校正成这一层（Characters.settle），形状在内部也往上挪这么多：作者画的碰撞盒底边就是脚底，
 * 画面上正好贴地。不能比任何一种地面自然停下的缝更紧，不然下一步投射一开始就算重叠，会慢慢穿下去。
 */
export const CHARACTER_REST_GAP = 1.2;
const SKIN_DEPTH = 1.5 / UNIT_SCALE;
/**
 * 脚底碰撞（footprint > 0）：所有实体形状（不算传感器、线段）合起来，只留最底下 footprint 高的一截，
 * 换成一个矩形，宽度是这一截里形状实际占到的左右范围。斜俯视的树只有树干底下挡路，房子只有墙根。
 * 返回和 piecesByShape 一一对应的新列表；被合并掉的形状给空列表，矩形挂在第一个实体形状上。
 */
function footprintPieces(config, piecesByShape) {
    const h = config.footprint;
    if (!(h > 0)) return piecesByShape;
    const solid = (shape, piece) => !shape.sensor && (piece.kind === 'polygon' || piece.kind === 'circle');
    let bottom = Infinity;
    config.shapes.forEach((shape, i) => {
        for (const piece of piecesByShape[i])
            if (solid(shape, piece))
                bottom = Math.min(
                    bottom,
                    piece.kind === 'circle'
                        ? piece.center[1] - piece.radius
                        : Math.min(...piece.vertices.map(v => v[1]))
                );
    });
    if (!Number.isFinite(bottom)) return piecesByShape;
    const top = bottom + h;
    let left = Infinity,
        right = -Infinity;
    const take = x => {
        left = Math.min(left, x);
        right = Math.max(right, x);
    };
    config.shapes.forEach((shape, i) => {
        for (const piece of piecesByShape[i]) {
            if (!solid(shape, piece)) continue;
            if (piece.kind === 'circle') {
                const [cx, cy] = piece.center,
                    r = piece.radius,
                    // 圆在这一截里最宽的地方
                    dy = cy < bottom ? bottom - cy : cy > top ? cy - top : 0;
                if (dy >= r) continue;
                const half = Math.sqrt(r * r - dy * dy);
                take(cx - half);
                take(cx + half);
                continue;
            }
            // 凸多边形和这一截横带的交：带里的顶点，加上边和带的上下沿的交点
            const v = piece.vertices;
            for (let k = 0; k < v.length; k++) {
                const [x1, y1] = v[k],
                    [x2, y2] = v[(k + 1) % v.length];
                if (y1 >= bottom && y1 <= top) take(x1);
                for (const yy of [bottom, top])
                    if ((y1 - yy) * (y2 - yy) < 0) take(x1 + ((x2 - x1) * (yy - y1)) / (y2 - y1));
            }
        }
    });
    if (!(right - left > 0.01)) return piecesByShape;
    const first = config.shapes.findIndex((shape, i) => piecesByShape[i].some(p => solid(shape, p)));
    return config.shapes.map((shape, i) => {
        const kept = piecesByShape[i].filter(p => !solid(shape, p));
        if (i === first)
            kept.push({
                kind: 'polygon',
                vertices: [
                    [left, bottom],
                    [right, bottom],
                    [right, top],
                    [left, top]
                ]
            });
        return kept;
    });
}
const liftPiece = (piece, dy) =>
    piece.kind === 'circle'
        ? {...piece, center: [piece.center[0], piece.center[1] + dy]}
        : {...piece, vertices: piece.vertices.map(([x, y]) => [x, y + dy])};
const ONE_WAY_COS = 0.5; // 单向平台：法线和「上」夹角在 60° 以内才算从上面落下

/*
 * 每个 fixture 共用的碰撞过滤：
 * - 静止地形的「体积块」只给查询和粒子用，不和刚体产生接触（刚体撞的是它外面那圈链形状）；
 * - 世界里登记过「不互相碰撞」的一对物体。
 * planck 只调 fixtureB.shouldCollide(fixtureA)，所以每个 fixture 都要装。
 */
const baseShouldCollide = Fixture.prototype.shouldCollide;
const worldOf = new WeakMap();
function shouldCollide(other) {
    const a = this.m_userData,
        b = other.m_userData;
    if (a?.volume || b?.volume) return false;
    const world = worldOf.get(this);
    if (world?.excludedPairs.size && a && b && world.excludedPairs.has(pairKey(a.bodyId, b.bodyId))) return false;
    return baseShouldCollide.call(this, other);
}

export class PhysicsWorld {
    get points() {
        return this._points || (this._points = new PhysicsPointSystem(this));
    }
    get softBodies() {
        return this._softBodies || (this._softBodies = new SoftSystem(this));
    }
    constructor(config = {}) {
        this.config = validateWorld(config);
        this.id = this.config.id;
        this.clock = new FixedClock({step: this.config.step, maxSteps: this.config.maxSteps});
        this.engine = new World({
            gravity: vector(this.gravity().x, this.gravity().y),
            allowSleep: this.config.allowSleep
        });
        this.bodies = new Map();
        this.joints = new Map();
        this.forces = new Map();
        // 积木「施加力」攒下的冲量：这一帧里调几次都算，到下一步物理时一次加上
        this.frameImpulses = new Map();
        this.excludedPairs = new Set();
        // 运行中被积木删掉的、作者建的对象（配置）：绿旗恢复和存作品时还要它们
        this.retired = {joints: [], fields: [], pointGroups: [], softBodies: []};
        this.contacts = new Map();
        this.impacts = new Map();
        this.oneWayPassing = new WeakSet();
        this.events = new EventQueue(LIMITS.events);
        this.time = 0;
        this.steps = 0;
        this.paused = false;
        this.commands = [];
        this.initial = null;
        this.lastMs = 0;
        this.disposed = false;
        this.prewarmTask = null;
        this.prewarmResult = null;
        this.prewarmStepping = false;
        this.prewarmSkipFrame = false;
        this.fields = new FieldSystem(this);
        this.participants = new Set();
        this.errors = new Map(); // 子系统出错：消息 → 次数，同一个错误只报一次
        this.ground = this.engine.createBody({type: 'static', userData: {id: '@world'}});
        this.contactsDirty = true;
        this.worldManifold = new WorldManifold();
        this.engine.on('begin-contact', contact => {
            this.contactsDirty = true;
            this.classifyOneWay(contact);
        });
        this.engine.on('end-contact', contact => {
            this.contactsDirty = true;
            this.oneWayPassing.delete(contact);
        });
        this.engine.on('pre-solve', contact => this.preSolve(contact));
        this.setBoundary();
    }
    /** 这个世界实际用的重力（舞台单位/秒²）：只有横版有重力，俯视、斜俯视里东西都「躺」在地面上。 */
    gravity() {
        return this.config.view === 'side' ? {x: this.config.gravityX, y: this.config.gravityY} : {x: 0, y: 0};
    }
    /** 俯视、斜俯视里没有重力就没有地面摩擦：推一下的箱子会一直滑下去。用阻尼代替地面把它拖停。 */
    floorDrag() {
        return this.config.view === 'side' ? 0 : this.config.groundFriction;
    }
    applyDamping(record) {
        record.native.setLinearDamping(record.config.linearDamping + this.floorDrag());
        record.native.setAngularDamping(record.config.angularDamping + this.floorDrag());
    }
    report(error) {
        const message = String(error?.message || error);
        const count = this.errors.get(message) || 0;
        this.errors.set(message, count + 1);
        if (!count) this.pointError?.(error);
    }
    // rebase 为假是运行时的改动（积木改重力之类）：生效，但作品里存的、绿旗恢复的还是作者那一份
    configure(patch, {rebase = true} = {}) {
        const next = validateWorld(merge(this.config, patch));
        if (next.id !== this.id) throw Error('不能修改现有世界 ID');
        if (!rebase) this.authoredConfig ||= copy(this.config);
        else if (this.authoredConfig) this.authoredConfig = validateWorld(merge(this.authoredConfig, patch));
        this.config = next;
        this.engine.setGravity(vector(this.gravity().x, this.gravity().y));
        if (Object.hasOwn(patch, 'view') || Object.hasOwn(patch, 'groundFriction'))
            for (const record of this.bodies.values()) this.applyDamping(record);
        this.engine.setAllowSleeping(next.allowSleep);
        this.clock.step = next.step;
        this.clock.maxSteps = next.maxSteps;
        if (Object.hasOwn(patch, 'boundary') || Object.hasOwn(patch, 'bounds')) this.setBoundary();
        return next;
    }
    /**
     * 地板、四面墙贴着舞台的边。边界范围还是老默认值（480×360 舞台的四边）时跟着舞台实际尺寸走，
     * 16:9 的舞台墙就在 ±320；作者改过的范围照用。
     */
    boundaryRect() {
        const b = this.config.bounds,
            s = this.stageSize;
        if (!s || b.left !== -240 || b.right !== 240 || b.bottom !== -180 || b.top !== 180) return b;
        return {left: -s.width / 2, right: s.width / 2, bottom: -s.height / 2, top: s.height / 2};
    }
    setStageSize(width, height) {
        if (!(width > 0 && height > 0)) return;
        if (this.stageSize?.width === width && this.stageSize?.height === height) return;
        this.stageSize = {width, height};
        this.setBoundary();
    }
    setBoundary() {
        if (this.boundaryBody) this.engine.destroyBody(this.boundaryBody);
        this.boundaryBody = null;
        const c = this.config,
            b = this.boundaryRect();
        if (c.boundary === 'none' || c.boundary === 'custom') return;
        const body = this.engine.createBody({type: 'static', userData: {id: '@boundary'}});
        this.boundaryBody = body;
        // 墙外的厚方块而不是一条线段：线段两面都算外面，被甩过去的点、软体节点会被卡在墙外
        // 那一侧，网格横跨着墙被扯住；厚方块里的东西总是从里侧的面推回舞台
        const T = 200,
            blocks = [[b.left - T, b.bottom - T, b.right + T, b.bottom]];
        if (c.boundary === 'box')
            blocks.push(
                [b.right, b.bottom - T, b.right + T, b.top + T],
                [b.left - T, b.top, b.right + T, b.top + T],
                [b.left - T, b.bottom - T, b.left, b.top + T]
            );
        blocks.forEach(([x0, y0, x1, y1], i) => {
            const shape = BoxShape(
                (x1 - x0) / 2 / UNIT_SCALE,
                (y1 - y0) / 2 / UNIT_SCALE,
                vector((x0 + x1) / 2, (y0 + y1) / 2),
                0
            );
            const fixture = body.createFixture(shape, {
                friction: 0.3,
                userData: {bodyId: '@boundary', shapeId: 'edge' + i}
            });
            this.adoptFixture(fixture);
        });
    }
    adoptFixture(fixture) {
        worldOf.set(fixture, this);
        fixture.shouldCollide = shouldCollide;
        return fixture;
    }

    /* ---------------- 刚体 ---------------- */

    /**
     * 配置 → 要建的 fixture 列表。
     *
     * 静止 / 运动学物体：同材质的多边形块（几个方块拼的地图、凹多边形分解出来的块）先求
     * 并集，外轮廓建成链形状负责和刚体碰撞；原来的凸块标成「体积」，只给查询、液体和
     * 软体用。圆和胶囊滑过块与块的接缝时，会撞到接缝处的顶点被弹起来，整圈轮廓没有接缝。
     */
    prepare(config, contours = {}) {
        if (new Set(config.shapes.map(s => s.id)).size !== config.shapes.length) throw Error('碰撞形状 ID 不能重复');
        const fixtures = [],
            groups = new Map();
        const piecesOf = footprintPieces(
            config,
            config.shapes.map(shape => shapePieces(shape, config, contours[shape.id]))
        );
        config.shapes.forEach((shape, index) => {
            let pieces = piecesOf[index];
            if (config.type === 'character') pieces = pieces.map(piece => liftPiece(piece, CHARACTER_REST_GAP));
            const entries = pieces.map(piece => ({shape, piece, geometry: planckShape(piece)}));
            fixtures.push(...entries);
            if (config.type === 'dynamic' || config.type === 'character' || shape.sensor) return;
            const material = [shape.friction ?? config.friction, shape.restitution ?? config.restitution].join('|');
            if (!groups.has(material)) groups.set(material, []);
            groups.get(material).push(...entries.filter(e => e.piece.kind === 'polygon'));
        });
        for (const entries of groups.values()) {
            const loops = entries.length > 1 && outlineOf(entries.map(e => e.piece));
            if (!loops) continue;
            for (const e of entries) e.volume = true;
            const shapes = [...new Set(entries.map(e => e.shape))];
            for (const vertices of loops) {
                const piece = {kind: 'chain', vertices};
                fixtures.push({
                    shape: shapes[0],
                    shapeIds: shapes.map(s => s.id),
                    piece,
                    chain: true,
                    geometry: planckShape(piece)
                });
            }
        }
        if (fixtures.length > LIMITS.fixtures) throw Error('物体的碰撞形状超过预算');
        if (!fixtures.length) throw Error('碰撞外形为空');
        if (config.type === 'dynamic' && fixtures.every(f => f.piece.kind === 'edge'))
            throw Error('动态物体需要有面积的碰撞形状');
        return fixtures;
    }
    createBody(input, contours = {}) {
        const config = normalizeBody({...input, world: this.id});
        if (this.bodies.has(config.id)) throw Error('物理对象 ID 已存在');
        if (this.bodies.size >= this.config.maximum) throw Error('物理对象数量超过当前世界预算');
        const fixtures = this.prepare(config, contours);
        const native = this.engine.createBody({
            type: nativeType(config.type),
            position: vector(config.x, config.y),
            angle: radians(config.direction),
            linearVelocity: vector(config.vx, config.vy),
            angularVelocity: (-config.angularVelocity * Math.PI) / 180,
            fixedRotation: config.fixedRotation,
            bullet: config.bullet,
            allowSleep: config.allowSleep,
            awake: config.awake,
            active: config.active,
            gravityScale: config.gravityScale,
            linearDamping: config.linearDamping + this.floorDrag(),
            angularDamping: config.angularDamping + this.floorDrag(),
            userData: {id: config.id}
        });
        const record = {
            id: config.id,
            config,
            native,
            contours,
            fixtures: [],
            initial: copy(config),
            previous: {}
        };
        try {
            this.attachFixtures(record, fixtures);
            this.storePrevious(record);
            this.bodies.set(config.id, record);
            return record;
        } catch (error) {
            this.engine.destroyBody(native);
            throw error;
        }
    }
    filterOf(config) {
        return {categoryBits: 1 << (config.layer - 1), maskBits: maskBits(config.collidesWith), groupIndex: 0};
    }
    attachFixtures(record, fixtures) {
        const c = record.config,
            filter = this.filterOf(c);
        record.fixtures = [];
        for (const {shape, piece, geometry, volume, chain, shapeIds} of fixtures) {
            const fixture = record.native.createFixture(geometry, {
                density: shape.density ?? (shape.sensor || chain ? 0 : c.density),
                friction: shape.friction ?? c.friction,
                restitution: shape.restitution ?? c.restitution,
                isSensor: shape.sensor,
                filterCategoryBits: filter.categoryBits,
                filterMaskBits: filter.maskBits,
                userData: {
                    bodyId: record.id,
                    shapeId: shape.id,
                    piece,
                    ...(volume ? {volume} : {}),
                    ...(chain ? {chain, shapeIds} : {})
                }
            });
            this.adoptFixture(fixture);
            record.fixtures.push(fixture);
        }
        record.extent = this.extentOf(record);
        this.updateMass(record);
    }
    /** 物体外接圆半径（舞台单位）：脚本一次挪得比它还远，就当作瞬移。 */
    extentOf(record) {
        let radius = 0;
        const box = new AABB(),
            identity = Transform.identity();
        for (const f of record.fixtures) {
            const shape = f.getShape();
            for (let i = 0; i < shape.getChildCount(); i++) {
                shape.computeAABB(box, identity, i);
                radius = Math.max(
                    radius,
                    Math.hypot(
                        Math.max(-box.lowerBound.x, box.upperBound.x),
                        Math.max(-box.lowerBound.y, box.upperBound.y)
                    )
                );
            }
        }
        return radius * UNIT_SCALE;
    }
    updateMass(record) {
        const {native, config: c} = record;
        if (c.type !== 'dynamic') return;
        native.resetMassData();
        const massData = {mass: 0, center: Vec2(), I: 0};
        native.getMassData(massData);
        const mass = c.massMode === 'mass' ? c.mass : massData.mass,
            ratio = mass / Math.max(massData.mass, 1e-12);
        const center = Vec2(massData.center.x + c.centerX / UNIT_SCALE, massData.center.y + c.centerY / UNIT_SCALE);
        const centerInertia =
            Math.max(0, massData.I - massData.mass * Vec2.dot(massData.center, massData.center)) * ratio;
        native.setMassData({mass, center, I: centerInertia + mass * Vec2.dot(center, center)});
    }
    /**
     * `rebase: false` 是运行时改动（积木、脚本）：只改仿真，不动「初始状态」，位置速度这些
     * 瞬时量也不写进配置 —— 否则存作品时会把跑到一半的速度存进去。
     */
    updateBody(id, patch, contours, {rebase = true, resolved = null, from = null} = {}) {
        const record = this.requireBody(id),
            // 控制器已经按同一份底稿算好了就直接用（底稿对象没换才算数）
            c = resolved && from === record.config ? resolved : normalizeBody(merge(record.config, patch));
        if (c.id !== id) throw Error('不能修改现有物体 ID');
        if (c.world !== this.id) throw Error('跨世界移动需要物理控制器处理');
        const moving = t => t === 'dynamic' || t === 'character',
            typeFamilyChanged =
                moving(c.type) !== moving(record.config.type) ||
                (c.type === 'character') !== (record.config.type === 'character'),
            geometryChanged =
                typeFamilyChanged || ['shapes', 'scaleX', 'scaleY', 'footprint'].some(k => Object.hasOwn(patch, k)),
            geometry = geometryChanged ? this.prepare(c, contours || record.contours) : null;
        const b = record.native;
        record.config = rebase ? c : {...c, ...Object.fromEntries(MOTION_KEYS.map(k => [k, record.config[k]]))};
        if (contours) record.contours = contours;
        b.setType(nativeType(c.type));
        b.setFixedRotation(c.fixedRotation);
        b.setBullet(c.bullet);
        b.setSleepingAllowed(c.allowSleep);
        b.setGravityScale(c.gravityScale);
        b.setLinearDamping(c.linearDamping + this.floorDrag());
        b.setAngularDamping(c.angularDamping + this.floorDrag());
        if (Object.hasOwn(patch, 'awake')) b.setAwake(c.awake);
        if (Object.hasOwn(patch, 'active')) b.setActive(c.active);
        if (['x', 'y', 'direction'].some(k => Object.hasOwn(patch, k))) {
            const p = b.getPosition();
            b.setTransform(
                Vec2(
                    Object.hasOwn(patch, 'x') ? c.x / UNIT_SCALE : p.x,
                    Object.hasOwn(patch, 'y') ? c.y / UNIT_SCALE : p.y
                ),
                Object.hasOwn(patch, 'direction') ? radians(c.direction) : b.getAngle()
            );
            this.storePrevious(record);
        }
        if (Object.hasOwn(patch, 'vx') || Object.hasOwn(patch, 'vy')) {
            const v = b.getLinearVelocity();
            b.setLinearVelocity(
                Vec2(
                    Object.hasOwn(patch, 'vx') ? c.vx / UNIT_SCALE : v.x,
                    Object.hasOwn(patch, 'vy') ? c.vy / UNIT_SCALE : v.y
                )
            );
            b.setAwake(true);
        }
        if (Object.hasOwn(patch, 'angularVelocity')) {
            b.setAngularVelocity((-c.angularVelocity * Math.PI) / 180);
            b.setAwake(true);
        }
        if (geometry) {
            for (const f of record.fixtures) b.destroyFixture(f);
            this.attachFixtures(record, geometry);
        } else {
            const filter = this.filterOf(c);
            for (const f of record.fixtures) {
                const data = f.getUserData(),
                    shape = c.shapes.find(s => s.id === data.shapeId);
                f.setFriction(shape?.friction ?? c.friction);
                f.setRestitution(shape?.restitution ?? c.restitution);
                f.setDensity(shape?.density ?? (shape?.sensor || data.chain ? 0 : c.density));
                f.setFilterData(filter);
            }
            this.updateMass(record);
        }
        if (rebase) record.initial = copy(c);
        return record;
    }
    requireBody(id) {
        const record = this.bodies.get(String(id));
        if (!record) throw Error('找不到物理对象：' + id);
        return record;
    }
    motionOf(body) {
        const p = body.getPosition(),
            v = body.getLinearVelocity();
        return {
            x: p.x * UNIT_SCALE,
            y: p.y * UNIT_SCALE,
            direction: direction(body.getAngle()),
            vx: v.x * UNIT_SCALE,
            vy: v.y * UNIT_SCALE,
            angularVelocity: (-body.getAngularVelocity() * 180) / Math.PI,
            awake: body.isAwake(),
            active: body.isActive()
        };
    }
    /** 记下这一步开始时的位姿（画面插值的起点），原地改，不分配对象。 */
    storePrevious(record) {
        const b = record.native,
            p = b.getPosition(),
            v = b.getLinearVelocity(),
            out = record.previous || (record.previous = {});
        out.x = p.x * UNIT_SCALE;
        out.y = p.y * UNIT_SCALE;
        out.direction = direction(b.getAngle());
        out.vx = v.x * UNIT_SCALE;
        out.vy = v.y * UNIT_SCALE;
        out.angularVelocity = (-b.getAngularVelocity() * 180) / Math.PI;
        out.awake = b.isAwake();
        out.active = b.isActive();
    }
    motion(id) {
        return this.motionOf(this.requireBody(id).native);
    }
    /** 画面该显示的位姿：上一步和这一步之间按时钟余量插值。 */
    renderPose(record, alpha = this.interpolationAlpha()) {
        const b = record.native,
            p = b.getPosition(),
            now = {x: p.x * UNIT_SCALE, y: p.y * UNIT_SCALE, direction: direction(b.getAngle())},
            before = record.previous;
        if (!(alpha < 1) || !before || !b.isAwake()) return now;
        return {
            x: before.x + (now.x - before.x) * alpha,
            y: before.y + (now.y - before.y) * alpha,
            direction: before.direction + (now.direction - before.direction) * alpha
        };
    }
    interpolationAlpha() {
        if (!this.config.interpolate || this.paused || !this.config.enabled) return 1;
        return Math.min(1, Math.max(0, this.clock.remainder / this.clock.step));
    }
    teleport(id, x, y, angle, clearVelocity = false) {
        const record = this.requireBody(id),
            body = record.native;
        body.setTransform(vector(x, y), angle === undefined ? body.getAngle() : radians(angle));
        if (clearVelocity) {
            body.setLinearVelocity(Vec2());
            body.setAngularVelocity(0);
        }
        body.setAwake(true);
        this.storePrevious(record);
    }

    /**
     * 沿直线把物体挪 (dx, dy) 舞台单位，路上碰到静止 / 运动学物体就停在表面，剩下的位移
     * 沿表面滑（最多拐 4 次）。动态物体不挡路，交给求解器互相推开。返回实际位移和最后撞到的法线。
     */
    moveAndSlide(id, dx, dy) {
        const record = this.requireBody(id),
            body = record.native,
            start = body.getPosition(),
            angle = body.getAngle();
        let x = start.x,
            y = start.y,
            rx = dx / UNIT_SCALE,
            ry = dy / UNIT_SCALE,
            normal = null;
        const skin = 0.005,
            normals = [];
        for (let turn = 0; turn < 4 && rx * rx + ry * ry > 1e-12; turn++) {
            const hit = this.castBody(record, x, y, angle, rx, ry);
            if (!hit) {
                x += rx;
                y += ry;
                break;
            }
            const length = Math.hypot(rx, ry),
                t = Math.max(0, hit.lambda - skin / length);
            x += rx * t;
            y += ry * t;
            normal = hit.normal;
            normals.push(normal);
            // 剩下的位移去掉朝障碍里的分量，沿表面继续走
            let lx = rx * (1 - t),
                ly = ry * (1 - t);
            for (const n of normals) {
                const into = lx * n.x + ly * n.y;
                if (into < 0) {
                    lx -= n.x * into;
                    ly -= n.y * into;
                }
            }
            rx = lx;
            ry = ly;
        }
        body.setTransform(Vec2(x, y), angle);
        if (normals.length) {
            // 撞到的方向上不再保留冲进去的速度，否则下一步又被推回来
            const v = body.getLinearVelocity();
            let vx = v.x,
                vy = v.y;
            for (const n of normals) {
                const into = vx * n.x + vy * n.y;
                if (into < 0) {
                    vx -= n.x * into;
                    vy -= n.y * into;
                }
            }
            body.setLinearVelocity(Vec2(vx, vy));
        }
        body.setAwake(true);
        this.storePrevious(record);
        return {
            dx: (x - start.x) * UNIT_SCALE,
            dy: (y - start.y) * UNIT_SCALE,
            blocked: !!normal,
            nx: normal?.x || 0,
            ny: normal?.y || 0
        };
    }
    /**
     * 两个形状的内核没碰到、圆角外皮叠在一起：返回从 a 指向 b 的法线和 a 上最近的点，否则 null。
     */
    skinContact(a, childA, transformA, b, childB, transformB) {
        const input = this.touchInput || (this.touchInput = new DistanceInput()),
            output = this.touchOutput || (this.touchOutput = new DistanceOutput());
        input.proxyA.set(a, childA);
        input.proxyB.set(b, childB);
        input.transformA.set(transformA);
        input.transformB.set(transformB);
        input.useRadii = false;
        Distance(output, new SimplexCache(), input);
        const d = output.distance;
        if (d < 1e-9 || d >= a.getRadius() + b.getRadius()) return null;
        return {
            distance: d,
            nx: (output.pointB.x - output.pointA.x) / d,
            ny: (output.pointB.y - output.pointA.y) / d,
            px: output.pointA.x,
            py: output.pointA.y
        };
    }
    /**
     * 斜着擦到外皮的那种接触平时不算挡路（见 castBody），但这一步走完要是陷进外皮超过 SKIN_DEPTH，就是真的
     * 撞上了：每步走得很短时（物理频率高、走得慢）一直报不出命中，形状会一点点钻进台阶里。站着时陷进外皮
     * 的深度小于它，走过砖块接缝不受影响。
     */
    skinClosing(a, childA, transformA, b, childB, x, y, angle, near) {
        const input = this.touchInput,
            output = this.touchOutput;
        input.proxyA.set(a, childA);
        input.proxyB.set(b, childB);
        input.transformA.set(transformA);
        input.transformB.set(Transform(Vec2(x, y), angle));
        input.useRadii = false;
        Distance(output, new SimplexCache(), input);
        return output.distance < near.distance - 0.05 / UNIT_SCALE && a.getRadius() + b.getRadius() - output.distance > SKIN_DEPTH;
    }
    /**
     * 物体从 (x, y) 平移 (rx, ry) 米，最先碰到的挡路 fixture。accept(fixture, body) 决定别的物体算不算
     * 挡路，默认动态物体不算（脚本挪动态物体时撞开它们）；单向平台、传感器、体积块照旧跳过。
     */
    castBody(record, x, y, angle, rx, ry, accept = null, {oneWay: respectOneWay = true, grazing = true, floor = 0.6} = {}) {
        const skipGrazing = !grazing;
        const body = record.native,
            transform = Transform(Vec2(x, y), angle),
            moving = record.fixtures.filter(f => !f.isSensor() && !f.getUserData()?.volume),
            input = this.castInput || (this.castInput = new ShapeCastInput()),
            output = this.castOutput || (this.castOutput = new ShapeCastOutput()),
            box = new AABB(),
            sweep = new AABB();
        let best = null;
        for (const f of moving) {
            const shape = f.getShape();
            for (let child = 0; child < shape.getChildCount(); child++) {
                shape.computeAABB(box, transform, child);
                sweep.lowerBound.set(
                    Math.min(box.lowerBound.x, box.lowerBound.x + rx),
                    Math.min(box.lowerBound.y, box.lowerBound.y + ry)
                );
                sweep.upperBound.set(
                    Math.max(box.upperBound.x, box.upperBound.x + rx),
                    Math.max(box.upperBound.y, box.upperBound.y + ry)
                );
                this.engine.queryAABB(sweep, other => {
                    const otherBody = other.getBody();
                    if (otherBody === body || other.isSensor()) return true;
                    if (accept ? !accept(other, otherBody) : otherBody.getType() === 'dynamic') return true;
                    const data = other.getUserData();
                    if (data?.volume || !f.shouldCollide(other) || !other.shouldCollide(f)) return true;
                    if (!otherBody.isActive()) return true;
                    const oneWay = this.bodies.get(data?.bodyId)?.config.oneWay;
                    // 从单向平台上往下跳：这一段完全不理单向平台
                    if (oneWay && !respectOneWay) return true;
                    const otherShape = other.getShape(),
                        otherTransform = otherBody.getTransform(),
                        otherBox = new AABB();
                    for (let k = 0; k < otherShape.getChildCount(); k++) {
                        otherShape.computeAABB(otherBox, otherTransform, k);
                        if (!AABB.testOverlap(otherBox, sweep)) continue;
                        input.proxyA.set(otherShape, k);
                        input.proxyB.set(shape, child);
                        input.transformA.set(otherTransform);
                        input.transformB.set(transform);
                        input.translationB.set(rx, ry);
                        let lambda, nx, ny, px, py;
                        if (ShapeCast(output, input)) {
                            lambda = output.lambda;
                            nx = output.normal.x;
                            ny = output.normal.y;
                            px = output.point.x;
                            py = output.point.y;
                        } else {
                            // 起点就叠在对方的圆角外皮里（形状内核没碰到）时 ShapeCast 报不出命中：刚好被放在
                            // 地面上的角色往下投射什么也打不到，会一点点漏穿地面。这时按一开始就碰上算——只算正面
                            // 顶上的（法线和运动方向夹角 25° 以内）：走过两块砖的接缝时脚底的角离下一块的顶角只有
                            // 一两像素，量出来的法线是斜的，那不是墙
                            const near = this.skinContact(otherShape, k, otherTransform, shape, child, transform);
                            // 正下方投射放宽到能站的最陡的坡：贴着坡面的角色往下探也要探得到，不然会穿过坡面落到下面的东西上
                            const facing = rx === 0 && ry < 0 ? Math.min(0.6, floor) : 0.9;
                            if (!near) continue;
                            if (
                                -(near.nx * rx + near.ny * ry) < facing * Math.hypot(rx, ry) &&
                                !this.skinClosing(otherShape, k, otherTransform, shape, child, x + rx, y + ry, angle, near)
                            )
                                continue;
                            lambda = 0;
                            nx = near.nx;
                            ny = near.ny;
                            px = near.px;
                            py = near.py;
                        }
                        // 法线统一成「从障碍指向移动物体」
                        if (nx * rx + ny * ry > 0) {
                            nx = -nx;
                            ny = -ny;
                        }
                        if (oneWay) {
                            const q = otherTransform.q,
                                upX = -q.s,
                                upY = q.c;
                            if (nx * upX + ny * upY < ONE_WAY_COS || rx * upX + ry * upY > 0) continue;
                            // 从下面穿上来、还没完全出来的时候开始往下落：还在平台里，不挡
                            if (box.lowerBound.y < otherBox.upperBound.y - 0.02) continue;
                        }
                        // 擦边：法线和运动方向几乎垂直（贴着墙往下落、贴着地走），不算挡路
                        if (skipGrazing && -(nx * rx + ny * ry) < 0.2 * Math.hypot(rx, ry)) continue;
                        // 碰到的点在运动方向的后面：起步时就贴着、叠着的东西（比如往上扫却碰到脚下的地面轮廓链，
                        // 链是两面的），不算挡路。「后面」按这块形状自己的中心算，不按物体原点：碰撞盒整个画在
                        // 原点上方时，往下扫碰到的地面也在原点上方，按原点算会被当成后面、直接穿过地面
                        const cx = (box.lowerBound.x + box.upperBound.x) / 2,
                            cy = (box.lowerBound.y + box.upperBound.y) / 2;
                        if (skipGrazing && (px - cx) * rx + (py - cy) * ry < 0) continue;
                        if (!best || lambda < best.lambda)
                            best = {lambda, normal: Vec2(nx, ny), fixture: other, child: k};
                    }
                    return true;
                });
            }
        }
        return best;
    }
    /**
     * 这个物体整个身体往 (dx, dy) 挪，最先碰到什么（「我往 x y 走会碰到的」）。只检测的、别的角色不算。
     * 没碰到时 object 是空的，x、y 是挪到底的位置。
     */
    sweep(record, dx, dy) {
        const p = record.native.getPosition(),
            rx = dx / UNIT_SCALE,
            ry = dy / UNIT_SCALE,
            length = Math.hypot(dx, dy),
            hit = length
                ? this.castBody(
                      record,
                      p.x,
                      p.y,
                      record.native.getAngle(),
                      rx,
                      ry,
                      fixture => this.bodies.get(fixture.getUserData()?.bodyId)?.config.type !== 'character',
                      {grazing: false}
                  )
                : null,
            t = hit ? hit.lambda : 1;
        return {
            object: hit ? (hit.fixture.getUserData()?.bodyId ?? '') : '',
            x: (p.x + rx * t) * UNIT_SCALE,
            y: (p.y + ry * t) * UNIT_SCALE,
            distance: length * t,
            nx: hit ? hit.normal.x : 0,
            ny: hit ? hit.normal.y : 0
        };
    }
    /** 物体脚下有没有托着它的东西：接触法线朝上（与重力反向）60° 以内。 */
    onGround(id) {
        const body = this.requireBody(id).native,
            g = this.engine.getGravity(),
            gl = Math.hypot(g.x, g.y),
            upX = gl ? -g.x / gl : 0,
            upY = gl ? -g.y / gl : 1;
        for (let edge = body.getContactList(); edge; edge = edge.next) {
            const contact = edge.contact;
            if (!contact.isTouching() || !contact.isEnabled()) continue;
            const fa = contact.getFixtureA(),
                fb = contact.getFixtureB();
            if (fa.isSensor() || fb.isSensor()) continue;
            const manifold = contact.getWorldManifold(this.worldManifold);
            if (!manifold) continue;
            // 世界流形的法线从 A 指向 B；要的是「从对方指向自己」
            const sign = fb.getBody() === body ? 1 : -1,
                nx = manifold.normal.x * sign,
                ny = manifold.normal.y * sign;
            if (nx * upX + ny * upY >= ONE_WAY_COS) return true;
        }
        // 站在果冻、绳子、沙堆上：上一步物理点对它的接触里有从下面托着的。液体不算，不然泡在水里能一直跳
        const points = this._points,
            contacts = points?.contactTracker.previous;
        if (contacts?.size)
            for (const c of contacts.values()) {
                const h = c.hit;
                if (h.kind !== 'body' || h.body !== id || h.sensor) continue;
                if (points.groups.get(c.group)?.config.mode === 'fluid') continue;
                // 法线从刚体指向点：点在下面托着时它朝下
                if (-(h.normalX * upX + h.normalY * upY) >= ONE_WAY_COS) return true;
            }
        return false;
    }
    impulse(id, x, y, point) {
        const b = this.requireBody(id).native;
        b.applyLinearImpulse(vector(x, y), point ? vector(...point) : b.getWorldCenter(), true);
    }
    /**
     * 「施加力」积木：力 × 这一帧的时长 = 冲量，攒到下一步物理时加上。帧率高就调得勤、
     * 每次的时长短，总冲量和帧率无关。
     */
    frameForce(id, x, y, torque, seconds) {
        this.requireBody(id);
        const entry = this.frameImpulses.get(id) || {x: 0, y: 0, torque: 0};
        entry.x += x * seconds;
        entry.y += y * seconds;
        entry.torque += torque * seconds;
        this.frameImpulses.set(id, entry);
    }
    applyFrameImpulses() {
        for (const [id, e] of this.frameImpulses) {
            const b = this.bodies.get(id)?.native;
            if (!b) continue;
            if (e.x || e.y) b.applyLinearImpulse(vector(e.x, e.y), b.getWorldCenter(), true);
            if (e.torque) b.applyAngularImpulse(e.torque / (UNIT_SCALE * UNIT_SCALE), true);
        }
        this.frameImpulses.clear();
    }
    setForce(id, name, x, y, {seconds = null, point = null, torque = 0} = {}) {
        this.requireBody(id);
        const key = JSON.stringify([id, name]);
        this.forces.set(key, {id, name, x, y, remaining: seconds, point, torque});
    }
    removeForce(id, name) {
        this.forces.delete(JSON.stringify([id, name]));
    }
    setPairCollision(a, b, enabled) {
        this.requireBody(a);
        this.requireBody(b);
        const key = pairKey(a, b);
        if (enabled) this.excludedPairs.delete(key);
        else this.excludedPairs.add(key);
        for (const id of [a, b]) for (const f of this.requireBody(id).fixtures) f.refilter();
    }
    removeBody(id) {
        this._softBodies?.detachBody(id);
        const record = this.bodies.get(id);
        if (!record) return false;
        for (const field of this.fields.entries.values())
            if (field.config.follow === id) {
                const transform = this.fields.transform(field);
                field.config.follow = '@world';
                field.config.x = transform.p.x * UNIT_SCALE;
                field.config.y = transform.p.y * UNIT_SCALE;
                field.config.direction = direction(transform.q.getAngle());
            }
        for (const [key, joint] of this.joints)
            if (joint.config.a === id || joint.config.b === id) this.removeJoint(key);
        for (const [key, force] of this.forces) if (force.id === id) this.forces.delete(key);
        this.frameImpulses.delete(id);
        for (const key of this.excludedPairs) if (JSON.parse(key).includes(id)) this.excludedPairs.delete(key);
        const ended = new Set();
        for (let edge = record.native.getContactList(); edge; edge = edge.next)
            ended.add(contactKey(id, edge.other.getUserData()?.id));
        this._points?.movingFixtures.forget(record.native);
        this.engine.destroyBody(record.native);
        this.bodies.delete(id);
        for (const key of ended) {
            const entry = this.contacts.get(key);
            if (entry) {
                this.contacts.delete(key);
                this.events.push({...entry.event, time: this.time, type: 'end'});
            }
        }
        return true;
    }

    /* ---------------- 接触、撞击、单向平台 ---------------- */

    eventFor(contact) {
        const fa = contact.getFixtureA(),
            fb = contact.getFixtureB(),
            a = fa.getUserData(),
            b = fb.getUserData();
        if (!a || !b) return null;
        const manifold = contact.getWorldManifold(this.worldManifold),
            point = manifold?.pointCount ? manifold.points[0] : null,
            centerA = fa.getBody().getWorldCenter(),
            centerB = fb.getBody().getWorldCenter();
        return {
            world: this.id,
            a: a.bodyId,
            b: b.bodyId,
            shapeA: a.chain ? this.shapeAt(fa, point) : a.shapeId,
            shapeB: b.chain ? this.shapeAt(fb, point) : b.shapeId,
            x: (point?.x ?? (centerA.x + centerB.x) / 2) * UNIT_SCALE,
            y: (point?.y ?? (centerA.y + centerB.y) / 2) * UNIT_SCALE,
            nx: manifold?.normal?.x || 0,
            ny: manifold?.normal?.y || 0,
            sensor: fa.isSensor() || fb.isSensor(),
            impulse: 0,
            time: this.time
        };
    }
    /** 合并轮廓上的接触点落在哪个碰撞体上：找离它最近的体积块。 */
    shapeAt(fixture, point) {
        const data = fixture.getUserData();
        if (!point || data.shapeIds.length < 2) return data.shapeId;
        let best = data.shapeId,
            distance = Infinity;
        for (let f = fixture.getBody().getFixtureList(); f; f = f.getNext()) {
            const d = f.getUserData();
            if (!d?.volume || !data.shapeIds.includes(d.shapeId)) continue;
            // 点在块里就是它；否则取外接框中心最近的块
            if (f.testPoint(point)) return d.shapeId;
            const box = f.getAABB(0),
                gap = Math.hypot(
                    point.x - (box.lowerBound.x + box.upperBound.x) / 2,
                    point.y - (box.lowerBound.y + box.upperBound.y) / 2
                );
            if (gap < distance) {
                distance = gap;
                best = d.shapeId;
            }
        }
        return best;
    }
    /** 一方是单向平台：接触开始时判一次方向，从下面 / 侧面进来的这次接触整段都不挡。 */
    classifyOneWay(contact) {
        // planck 会回收接触对象再用：上一次的标记先清掉
        this.oneWayPassing.delete(contact);
        const fa = contact.getFixtureA(),
            fb = contact.getFixtureB();
        const ra = this.bodies.get(fa.getUserData()?.bodyId),
            rb = this.bodies.get(fb.getUserData()?.bodyId);
        const platformIsA = !!ra?.config.oneWay,
            platformIsB = !!rb?.config.oneWay;
        if (platformIsA === platformIsB || fa.isSensor() || fb.isSensor()) return;
        const platform = (platformIsA ? fa : fb).getBody(),
            other = (platformIsA ? fb : fa).getBody(),
            manifold = contact.getWorldManifold(this.worldManifold);
        if (!manifold) return;
        const q = platform.getTransform().q,
            upX = -q.s,
            upY = q.c,
            // 法线从 A 指向 B，换成「从平台指向对方」
            sign = platformIsA ? 1 : -1,
            nx = manifold.normal.x * sign,
            ny = manifold.normal.y * sign;
        const point = manifold.points[0] || other.getWorldCenter(),
            va = platform.getLinearVelocityFromWorldPoint(point),
            vb = other.getLinearVelocityFromWorldPoint(point),
            rising = (vb.x - va.x) * upX + (vb.y - va.y) * upY > 0.01;
        if (nx * upX + ny * upY < ONE_WAY_COS || rising) this.oneWayPassing.add(contact);
    }
    /**
     * 求解前：穿过单向平台的接触关掉；接近速度超过阈值的记一次撞击。撞击的冲量按
     * 「把接近速度消掉（带弹性）所需的冲量」算，和物理步长无关；静止接触每步只有 g·dt 的
     * 接近速度，到不了阈值。
     */
    preSolve(contact) {
        if (this.oneWayPassing.has(contact)) {
            contact.setEnabled(false);
            return;
        }
        const fa = contact.getFixtureA(),
            fb = contact.getFixtureB();
        if (!fa.getUserData() || !fb.getUserData()) return;
        // 传送带：两边谁是传送带，这个符号都是「正数向右」（切向是法线转 -90°，法线从 A 指向 B）
        const belt =
            (this.bodies.get(fa.getUserData().bodyId)?.config.surfaceSpeed || 0) +
            (this.bodies.get(fb.getUserData().bodyId)?.config.surfaceSpeed || 0);
        if (belt) contact.setTangentSpeed(belt / UNIT_SCALE);
        const threshold = this.config.impactSpeed / UNIT_SCALE,
            manifold = contact.getWorldManifold(this.worldManifold);
        if (!manifold?.points.length) return;
        const A = fa.getBody(),
            B = fb.getBody(),
            n = manifold.normal,
            cA = A.getWorldCenter(),
            cB = B.getWorldCenter(),
            invMassA = A.getType() === 'dynamic' ? A.m_invMass : 0,
            invMassB = B.getType() === 'dynamic' ? B.m_invMass : 0,
            invIA = A.getType() === 'dynamic' ? A.m_invI : 0,
            invIB = B.getType() === 'dynamic' ? B.m_invI : 0;
        // 按接触点的中点算：两个点同时着地（平着落下）时，整体冲量 = 有效质量 × 接近速度；
        // 逐点各算一遍会把转动惯量算进去，只剩一半
        let px = 0,
            py = 0;
        for (let i = 0; i < manifold.pointCount; i++) {
            px += manifold.points[i].x / manifold.pointCount;
            py += manifold.points[i].y / manifold.pointCount;
        }
        const at = Vec2(px, py),
            va = A.getLinearVelocityFromWorldPoint(at),
            vb = B.getLinearVelocityFromWorldPoint(at),
            approach = -((vb.x - va.x) * n.x + (vb.y - va.y) * n.y);
        if (approach < threshold) return;
        const rnA = (px - cA.x) * n.y - (py - cA.y) * n.x,
            rnB = (px - cB.x) * n.y - (py - cB.y) * n.x,
            k = invMassA + invMassB + invIA * rnA * rnA + invIB * rnB * rnB;
        if (k <= 0) return;
        const best = ((1 + contact.getRestitution()) * approach) / k,
            bestX = px,
            bestY = py;
        const event = this.eventFor(contact);
        if (!event) return;
        const key = contactKey(event.a, event.b),
            value = best * UNIT_SCALE,
            previous = this.impacts.get(key);
        if (!previous || previous.impulse < value)
            this.impacts.set(key, {
                ...event,
                x: bestX * UNIT_SCALE,
                y: bestY * UNIT_SCALE,
                type: 'impact',
                impulse: value
            });
    }
    syncContacts() {
        if (!this.contactsDirty) return;
        this.contactsDirty = false;
        const next = new Map();
        for (let contact = this.engine.getContactList(); contact; contact = contact.getNext()) {
            if (!contact.isTouching() || this.oneWayPassing.has(contact)) continue;
            const a = contact.getFixtureA().getUserData(),
                b = contact.getFixtureB().getUserData();
            if (!a || !b) continue;
            const key = contactKey(a.bodyId, b.bodyId);
            let entry = next.get(key);
            if (!entry) {
                entry = {contacts: new Set(), event: this.contacts.get(key)?.event || this.eventFor(contact)};
                next.set(key, entry);
            }
            entry.contacts.add(contact);
        }
        for (const [key, entry] of next) if (!this.contacts.has(key)) this.events.push({...entry.event, type: 'begin'});
        for (const [key, entry] of this.contacts)
            if (!next.has(key)) this.events.push({...entry.event, time: this.time, type: 'end'});
        this.contacts = next;
    }
    touching(id, other) {
        for (const {event} of this.contacts.values())
            if ((event.a === id || event.b === id) && (!other || event.a === other || event.b === other)) return true;
        return false;
    }
    touchingObjects(id) {
        const out = new Set();
        for (const {event} of this.contacts.values()) {
            if (event.a === id) out.add(event.b);
            else if (event.b === id) out.add(event.a);
        }
        return [...out];
    }

    /* ---------------- 查询 ---------------- */

    raycast(x1, y1, x2, y2, {layers = 'all', sensors = false, ignore = null} = {}) {
        const hits = [],
            mask = maskBits(layers);
        this.engine.rayCast(vector(x1, y1), vector(x2, y2), (fixture, point, normal, fraction) => {
            const data = fixture.getUserData();
            if (
                !data ||
                data.volume || // 地形外圈有链形状，体积块里的内部边不算命中
                data.bodyId === ignore ||
                (!sensors && fixture.isSensor()) ||
                !(fixture.getFilterCategoryBits() & mask)
            )
                return -1;
            hits.push({
                object: data.bodyId,
                shape: data.shapeId,
                x: point.x * UNIT_SCALE,
                y: point.y * UNIT_SCALE,
                nx: normal.x,
                ny: normal.y,
                fraction,
                distance: Math.hypot(x2 - x1, y2 - y1) * fraction
            });
            return 1;
        });
        return hits.sort((a, b) => a.fraction - b.fraction);
    }
    queryRegion({
        type = 'rectangle',
        x = 0,
        y = 0,
        width = 100,
        height = 100,
        radius = 50,
        layers = 'all',
        sensors = true
    } = {}) {
        const w = type === 'circle' ? radius : width / 2,
            h = type === 'circle' ? radius : height / 2,
            mask = maskBits(layers);
        const query =
            type === 'circle'
                ? CircleShape(vector(x, y), radius / UNIT_SCALE)
                : BoxShape(w / UNIT_SCALE, h / UNIT_SCALE, vector(x, y));
        const result = new Set(),
            identity = Transform.identity();
        this.engine.queryAABB(new AABB(vector(x - w, y - h), vector(x + w, y + h)), fixture => {
            const data = fixture.getUserData();
            if (!data || data.chain || (!sensors && fixture.isSensor()) || !(fixture.getFilterCategoryBits() & mask))
                return true;
            if (result.has(data.bodyId)) return true;
            const shape = fixture.getShape();
            for (let index = 0; index < shape.getChildCount(); index++)
                if (testOverlap(query, 0, shape, index, identity, fixture.getBody().getTransform())) {
                    result.add(data.bodyId);
                    break;
                }
            return true;
        });
        return [...result];
    }

    /* ---------------- 关节 ---------------- */

    createJoint(input, {replace = false} = {}) {
        if (!replace && this.joints.size >= LIMITS.joints) throw Error('关节数量超过预算');
        const c = normalizeJoint(input);
        let a = c.a === '@world' ? this.ground : this.requireBody(c.a).native,
            b = c.b === '@world' ? this.ground : this.requireBody(c.b).native;
        if (a === b) throw Error('关节需要两个不同的对象');
        // 拖拽关节拉的是 B；「拖拽 我 和 世界」这种写法把世界换到 A 那头
        if (c.type === 'mouse' && b === this.ground) [a, b] = [b, a];
        if (this.joints.has(c.id) && !replace) throw Error('关节 ID 已经存在');
        c.referenceDirection ??= (-(b.getAngle() - a.getAngle()) * 180) / Math.PI;
        if ((c.type === 'prismatic' || c.type === 'wheel') && c.localAxisX === undefined) {
            const axis = Vec2(c.axisX, c.axisY);
            axis.normalize();
            const local = a.getLocalVector(axis);
            c.localAxisX = local.x;
            c.localAxisY = local.y;
        }
        const opts = {
            bodyA: a,
            bodyB: b,
            collideConnected: !!c.collideConnected,
            localAnchorA: vector(c.ax || 0, c.ay || 0),
            localAnchorB: vector(c.bx || 0, c.by || 0),
            userData: {id: c.id}
        };
        const distance = Vec2.distance(a.getWorldPoint(opts.localAnchorA), b.getWorldPoint(opts.localAnchorB)),
            torque = value => value / (UNIT_SCALE * UNIT_SCALE),
            angle = value => (-value * Math.PI) / 180;
        if (c.type === 'distance' || c.type === 'spring') c.length ??= Math.max(0.001, distance * UNIT_SCALE);
        if (c.type === 'rope') c.maxLength ??= Math.max(0.001, distance * UNIT_SCALE);
        if (c.type === 'mouse' && input.targetX === undefined && input.targetY === undefined) {
            const p = b.getWorldPoint(opts.localAnchorB);
            c.targetX = p.x * UNIT_SCALE;
            c.targetY = p.y * UNIT_SCALE;
        }
        let joint;
        switch (c.type) {
            case 'distance':
            case 'spring':
                joint = new DistanceJoint({
                    ...opts,
                    length: c.length / UNIT_SCALE,
                    frequencyHz: c.type === 'spring' ? c.frequency : 0,
                    dampingRatio: c.damping
                });
                break;
            case 'rope':
                joint = new RopeJoint({...opts, maxLength: c.maxLength / UNIT_SCALE});
                break;
            case 'revolute':
                joint = new RevoluteJoint({
                    ...opts,
                    referenceAngle: angle(c.referenceDirection),
                    enableLimit: c.limit,
                    lowerAngle: angle(c.upper),
                    upperAngle: angle(c.lower),
                    enableMotor: c.motor,
                    motorSpeed: angle(c.motorSpeed),
                    maxMotorTorque: torque(c.maxMotorForce)
                });
                break;
            case 'prismatic':
                joint = new PrismaticJoint({
                    ...opts,
                    referenceAngle: angle(c.referenceDirection),
                    localAxisA: Vec2(c.localAxisX, c.localAxisY),
                    enableLimit: c.limit,
                    lowerTranslation: c.lower / UNIT_SCALE,
                    upperTranslation: c.upper / UNIT_SCALE,
                    enableMotor: c.motor,
                    motorSpeed: c.motorSpeed / UNIT_SCALE,
                    maxMotorForce: c.maxMotorForce / UNIT_SCALE
                });
                break;
            case 'weld':
                joint = new WeldJoint({
                    ...opts,
                    referenceAngle: angle(c.referenceDirection),
                    frequencyHz: c.frequency,
                    dampingRatio: c.damping
                });
                break;
            case 'wheel':
                // 轮子：沿轴向是弹簧悬挂，绕锚点自由转，可以开电机驱动
                joint = new WheelJoint({
                    ...opts,
                    localAxisA: Vec2(c.localAxisX, c.localAxisY),
                    frequencyHz: c.frequency,
                    dampingRatio: c.damping,
                    enableMotor: c.motor,
                    motorSpeed: angle(c.motorSpeed),
                    maxMotorTorque: torque(c.maxMotorForce)
                });
                break;
            case 'motor':
                // 马达：把 B 相对 A 的位姿拉回建立时的样子，力和扭矩有上限
                joint = new MotorJoint({
                    ...opts,
                    maxForce: c.maxForce / UNIT_SCALE,
                    maxTorque: torque(c.maxTorque),
                    correctionFactor: c.correction
                });
                break;
            case 'friction':
                // 摩擦：俯视角游戏里的「地面摩擦」，把相对运动按上限拖慢
                joint = new FrictionJoint({...opts, maxForce: c.maxForce / UNIT_SCALE, maxTorque: torque(c.maxTorque)});
                break;
            case 'mouse':
                // 拖拽：把 B 的锚点弹簧式地拉向目标点，拽东西、抓取用。planck 把建立时的目标
                // 当成抓取点，所以先在锚点处抓住，再把目标挪过去
                joint = new MouseJoint(
                    {
                        ...opts,
                        maxForce: c.maxForce / UNIT_SCALE,
                        frequencyHz: c.frequency || 5,
                        dampingRatio: c.damping
                    },
                    a,
                    b,
                    b.getWorldPoint(opts.localAnchorB)
                );
                joint.setTarget(vector(c.targetX, c.targetY));
                break;
            default:
                throw Error('不支持的关节类型：' + c.type);
        }
        this.engine.createJoint(joint);
        if (replace) this.removeJoint(c.id);
        const record = {id: c.id, config: c, native: joint};
        this.joints.set(c.id, record);
        return record;
    }
    removeJoint(id) {
        const j = this.joints.get(id);
        if (j) {
            this.engine.destroyJoint(j.native);
            this.joints.delete(id);
        }
        return !!j;
    }
    updateJoint(id, patch) {
        const record = this.joints.get(id);
        if (!record) throw Error('找不到关节');
        const next = merge(record.config, patch);
        if (next.id !== id) throw Error('不能修改现有关节 ID');
        // 拖拽目标和电机速度常常每帧都改：原地改，不重建关节（重建会丢掉求解器的热启动）
        const keys = Object.keys(patch),
            j = record.native;
        if (keys.length && keys.every(k => ['targetX', 'targetY', 'motorSpeed', 'name'].includes(k))) {
            const c = normalizeJoint(next);
            if (c.type === 'mouse') j.setTarget(vector(c.targetX, c.targetY));
            if (Object.hasOwn(patch, 'motorSpeed')) {
                if (c.type === 'prismatic') j.setMotorSpeed(c.motorSpeed / UNIT_SCALE);
                else if (c.type === 'revolute' || c.type === 'wheel') j.setMotorSpeed((-c.motorSpeed * Math.PI) / 180);
            }
            j.getBodyA().setAwake(true);
            j.getBodyB().setAwake(true);
            Object.assign(record.config, c);
            return record;
        }
        if (['axisX', 'axisY'].some(k => Object.hasOwn(patch, k))) {
            delete next.localAxisX;
            delete next.localAxisY;
        }
        const replaced = this.createJoint(next, {replace: true});
        // 运行时建的 / 运行前的配置这两个标记跟着换下来的关节走（见 controller.markRuntime）
        if (record.runtime) replaced.runtime = true;
        if (record.authored) replaced.authored = record.authored;
        return replaced;
    }
    jointState(id) {
        const j = this.joints.get(id);
        if (!j) return null;
        const invDt = 1 / (this.lastSubstep || this.config.step),
            a = j.native.getAnchorA(),
            b = j.native.getAnchorB();
        // Planck 1.4.2 initializes some reaction axes only when a joint enters
        // a solver island. A new or sleeping joint with zero cached impulses
        // has zero reaction; querying it must not require a simulation step.
        const impulse = j.native.m_impulse,
            linear = j.native.m_linearImpulse,
            zeroImpulse =
                (impulse === undefined ||
                    (typeof impulse === 'number'
                        ? impulse === 0
                        : impulse &&
                          impulse.x === 0 &&
                          impulse.y === 0 &&
                          (impulse.z === undefined || impulse.z === 0))) &&
                (!linear || (linear.x === 0 && linear.y === 0)) &&
                !j.native.m_angularImpulse &&
                !j.native.m_motorImpulse &&
                !j.native.m_springImpulse;
        const force = zeroImpulse ? Vec2() : j.native.getReactionForce(invDt),
            torque = zeroImpulse
                ? 0
                : j.native.getReactionTorque(invDt) +
                  (typeof j.native.getMotorTorque === 'function' ? j.native.getMotorTorque(invDt) : 0);
        return {
            id,
            name: j.config.name || id,
            type: j.config.type,
            length: Vec2.distance(a, b) * UNIT_SCALE,
            angle: (-(j.native.getJointAngle?.() || 0) * 180) / Math.PI,
            force: force.length() * UNIT_SCALE,
            torque: torque * UNIT_SCALE * UNIT_SCALE,
            anchorA: [a.x * UNIT_SCALE, a.y * UNIT_SCALE],
            anchorB: [b.x * UNIT_SCALE, b.y * UNIT_SCALE]
        };
    }
    /** 每个子步都查一次：受力峰值常常只在某一个子步里出现。 */
    checkJointBreaks(broken) {
        for (const [id, j] of this.joints) {
            const c = j.config;
            if (!(c.breakForce > 0 || c.breakTorque > 0) || broken.has(id)) continue;
            const s = this.jointState(id);
            if (
                (c.breakForce > 0 && s.force > c.breakForce) ||
                (c.breakTorque > 0 && Math.abs(s.torque) > c.breakTorque)
            )
                broken.set(id, {joint: j, state: s});
        }
    }
    enqueue(fn) {
        if (this.engine.isLocked()) this.commands.push(fn);
        else fn();
    }

    /* ---------------- 步进 ---------------- */

    // 出错时回滚用的刚体快照。液体点、软体的回滚由它们自己的子系统负责（point-system.step）
    _captureStepState() {
        const bodies = new Map();
        for (const [id, record] of this.bodies) {
            const body = record.native,
                p = body.getPosition(),
                v = body.getLinearVelocity();
            bodies.set(id, {
                x: p.x,
                y: p.y,
                angle: body.getAngle(),
                vx: v.x,
                vy: v.y,
                w: body.getAngularVelocity(),
                awake: body.isAwake(),
                active: body.isActive(),
                forceX: body.m_force.x,
                forceY: body.m_force.y,
                torque: body.m_torque,
                sleepTime: body.m_sleepTime,
                previous: {...record.previous}
            });
        }
        const events = {
            values: this.events.values.slice(),
            start: this.events.start,
            count: this.events.count,
            dropped: this.events.dropped
        };
        const contacts = new Map();
        for (const [key, value] of this.contacts)
            contacts.set(key, {contacts: new Set(value.contacts), event: value.event});
        const forces = new Map([...this.forces].map(([key, value]) => [key, copy(value)]));
        const frameImpulses = new Map([...this.frameImpulses].map(([key, value]) => [key, {...value}]));
        const tracker = this._points?.contactTracker,
            pointContacts = tracker && {previous: tracker.previous, groups: tracker.groups, error: tracker.error};
        return {
            time: this.time,
            steps: this.steps,
            lastSubstep: this.lastSubstep,
            previousContacts: contacts,
            impacts: new Map(this.impacts),
            events,
            bodies,
            forces,
            frameImpulses,
            pointContacts
        };
    }
    _restoreStepState(snapshot) {
        if (!snapshot) return;
        this.time = snapshot.time;
        this.steps = snapshot.steps;
        this.lastSubstep = snapshot.lastSubstep;
        for (const [id, state] of snapshot.bodies) {
            const record = this.bodies.get(id);
            if (!record) continue;
            const body = record.native;
            body.setTransform(Vec2(state.x, state.y), state.angle);
            body.setLinearVelocity(Vec2(state.vx, state.vy));
            body.setAngularVelocity(state.w);
            body.setAwake(state.awake);
            body.setActive(state.active);
            // Planck keeps force accumulators and its sleep timer outside the
            // public pose API. Restore these after setters which may clear them.
            body.m_force.x = state.forceX;
            body.m_force.y = state.forceY;
            body.m_torque = state.torque;
            body.m_sleepTime = state.sleepTime;
            record.previous = {...state.previous};
        }
        this.forces.clear();
        for (const [key, value] of snapshot.forces) this.forces.set(key, copy(value));
        this.frameImpulses = snapshot.frameImpulses;
        this.contacts = snapshot.previousContacts;
        this.contactsDirty = true;
        this.impacts = new Map(snapshot.impacts);
        this.events.values = snapshot.events.values.slice();
        this.events.start = snapshot.events.start;
        this.events.count = snapshot.events.count;
        this.events.dropped = snapshot.events.dropped;
        if (snapshot.pointContacts && this._points) Object.assign(this._points.contactTracker, snapshot.pointContacts);
    }
    substep(dt) {
        return this.stepFrame ? this.stepFrame.run(() => this.integrateStep(dt)) : this.integrateStep(dt);
    }
    integrateStep(dt) {
        this.integrating = true;
        try {
            return this._transactionStep(dt);
        } finally {
            this.integrating = false;
        }
    }
    _transactionStep(dt) {
        const snapshot = this._captureStepState();
        const participants = [];
        for (const p of this.participants)
            if (p.captureStep && p.restoreStep) participants.push([p, p.captureStep(this)]);
        let result;
        try {
            result = this._integrateStep(dt);
        } catch (error) {
            this._restoreStepState(snapshot);
            for (const [p, state] of participants) p.restoreStep(this, state);
            throw error;
        }
        this.afterSuccessfulStep?.();
        return result;
    }
    applyForces(h) {
        for (const [key, force] of this.forces) {
            const body = this.bodies.get(force.id)?.native;
            if (!body) {
                this.forces.delete(key);
                continue;
            }
            const fraction = force.remaining === null ? 1 : Math.max(0, Math.min(1, force.remaining / h));
            if (force.x || force.y)
                body.applyForce(
                    vector(force.x * fraction, force.y * fraction),
                    force.point ? vector(...force.point) : body.getWorldCenter(),
                    true
                );
            if (force.torque) body.applyTorque((force.torque * fraction) / (UNIT_SCALE * UNIT_SCALE), true);
            if (force.remaining !== null) {
                force.remaining -= h;
                if (force.remaining <= 1e-10) this.forces.delete(key);
            }
        }
    }
    _integrateStep(dt) {
        for (const fn of this.commands.splice(0)) fn();
        for (const r of this.bodies.values()) this.storePrevious(r);
        this.beforeStep?.(dt);
        for (const participant of this.participants) participant.beginStep?.(this, dt);
        this.impacts.clear();
        this.applyFrameImpulses();
        const points = this._points,
            // 软体和绳在 1/60 秒一步时不稳：落地一步走 8 像素，会穿过薄平台、网格被拉散。有它们时至少两步
            count = points?.pool.count
                ? Math.max(this.config.pointSubsteps, this._softBodies?.entries.size ? 2 : 1)
                : 1,
            h = dt / count,
            broken = new Map();
        this.lastSubstep = h;
        for (let step = 0; step < count; step++) {
            for (const participant of this.participants) participant.beforeIntegrate?.(this, h);
            this.applyForces(h);
            this.fields.apply(h);
            // 液体、软体这一侧出错只停它们自己：点位回滚到这一子步开始，刚体照常走
            let pointsReady = true;
            try {
                points?.initialDensity.prepare(h);
                this._softBodies?.preflight();
                this._softBodies?.contacts.captureBodies();
                points?.movingFixtures.capture();
            } catch (error) {
                pointsReady = false;
                this.report(error);
            }
            this.engine.step(h, this.config.velocityIterations, this.config.positionIterations);
            this.syncContacts();
            if (points)
                try {
                    if (!pointsReady) points.emptyStep(h);
                    else if (points.pool.count) {
                        if (!points.asleep()) points.step(h);
                    } else points.emptyStep(h);
                } catch (error) {
                    this.report(error);
                }
            this.time += h;
            this.checkJointBreaks(broken);
            for (const participant of this.participants) participant.afterIntegrate?.(this, h);
        }
        this.steps++;
        for (const e of this.impacts.values()) this.events.push({...e, time: this.time});
        for (const [id, {joint: j, state: s}] of broken)
            this.events.push({
                type: 'jointBreak',
                joint: id,
                // 关节断了就没了：名字现在带上，帽子按名字认
                name: j.config.name,
                a: j.config.a,
                b: j.config.b,
                world: this.id,
                time: this.time,
                force: s.force,
                torque: s.torque
            });
        for (const participant of this.participants) participant.afterEvents?.(this, dt);
        this.afterStep?.(dt);
        for (const participant of this.participants) participant.endStep?.(this, dt);
        for (const fn of this.commands.splice(0)) fn();
        for (const [id, {joint: j}] of broken) if (this.joints.get(id) === j) this.removeJoint(id);
    }
    advance(delta, {single = false} = {}) {
        if (this.disposed) return 0;
        if (!single && (this.prewarmTask || this.paused || !this.config.enabled)) {
            this.clock.reset();
            return 0;
        }
        const start = performance.now();
        let steps;
        if (single) steps = (this.substep(this.config.step), 1);
        else {
            // 每帧的物理时间预算：一步很贵时，帧一慢就要追好几步，追得越多帧越慢（死亡螺旋）。
            // 追到这一帧时长的 60% 就停，欠下的时间丢掉，宁可慢动作也不让帧率崩。
            // 「按帧」时钟要可复现，不受预算限制
            const limit = this.clock.maxSteps;
            if (this.config.clock !== 'frame' && this.stepCost > 0) {
                const budget = Math.min(40, Math.max(4, delta * 1000 * 0.6));
                this.clock.maxSteps = Math.max(1, Math.min(limit, Math.floor(budget / this.stepCost)));
            }
            try {
                steps = this.clock.advance(delta * this.config.timeScale, dt => this.substep(dt));
            } finally {
                this.clock.maxSteps = limit;
            }
        }
        this.lastMs = performance.now() - start;
        if (steps) {
            const cost = this.lastMs / steps;
            this.stepCost = this.stepCost ? this.stepCost * 0.8 + cost * 0.2 : cost;
        }
        return steps;
    }
    snapshot() {
        return {
            config: copy(this.config),
            time: this.time,
            bodies: [...this.bodies.values()].map(r => ({
                ...copy(r.config),
                ...this.motion(r.id),
                active: r.config.active,
                contours: copy(r.contours)
            })),
            joints: [...this.joints.values()].map(j => copy(j.config)),
            fields: this.fields.snapshot(),
            excludedPairs: [...this.excludedPairs],
            pointGroups: this._points?.serialize({runtime: true}) || [],
            softBodies: this._softBodies?.serialize({runtime: true}) || []
        };
    }
    recordInitial() {
        this.initial = this.snapshot();
    }
    reset(snapshot = this.initial) {
        const saved = snapshot || {
            config: copy(this.authoredConfig || this.config),
            bodies: [...this.bodies.values()].map(r => ({...copy(r.initial), contours: copy(r.contours)})),
            joints: [
                ...[...this.joints.values()].filter(j => !j.runtime).map(j => copy(j.authored || j.config)),
                ...copy(this.retired.joints)
            ],
            fields: [...this.fields.snapshot({authored: true}), ...copy(this.retired.fields)],
            excludedPairs: [...this.excludedPairs],
            pointGroups: [...(this._points?.serialize() || []), ...copy(this.retired.pointGroups)],
            softBodies: [...(this._softBodies?.serialize() || []), ...copy(this.retired.softBodies)]
        };
        this.retired = {joints: [], fields: [], pointGroups: [], softBodies: []};
        if (this._points || saved.pointGroups?.length) this.points.validateSaved(saved.pointGroups || []);
        if (this._softBodies || saved.softBodies?.length)
            this.softBodies.validateSaved(
                saved.softBodies || [],
                (saved.pointGroups || []).reduce((n, g) => n + g.points.length, 0),
                new Set(saved.bodies.map(b => b.id)),
                (saved.pointGroups || []).map(g => g.config.id)
            );
        this._softBodies?.clear();
        for (const id of [...this.bodies.keys()]) this.removeBody(id);
        for (const id of [...this.joints.keys()]) this.removeJoint(id);
        this.configure(saved.config);
        this.authoredConfig = null;
        for (const {contours, ...body} of saved.bodies) this.createBody(body, contours);
        for (const joint of saved.joints) this.createJoint(joint);
        this.fields.clear();
        for (const {contours, ...field} of saved.fields || []) this.fields.create(field, contours);
        this.excludedPairs = new Set(saved.excludedPairs || []);
        this.time = saved.time || 0;
        this.steps = 0;
        this.clock.reset();
        this.forces.clear();
        this.frameImpulses.clear();
        this.events.clear();
        this.contacts.clear();
        this.impacts.clear();
        this.errors.clear();
        if (this._points || saved.pointGroups?.length) this.points.restore(saved.pointGroups || []);
        if (this._softBodies || saved.softBodies?.length) this.softBodies.restore(saved.softBodies || []);
        for (const participant of this.participants) participant.reset?.(this);
    }
    prewarmStatus() {
        return {
            prewarming: !!this.prewarmTask,
            prewarmProgress: this.prewarmTask
                ? this.prewarmTask.done / this.prewarmTask.total
                : (this.prewarmResult?.progress ?? 1),
            prewarmSeconds: this.prewarmTask
                ? Math.max(0, this.time - this.prewarmTask.startTime)
                : this.prewarmResult?.seconds || 0,
            prewarmResult: this.prewarmResult || null
        };
    }
    inspect() {
        let active = 0;
        for (const r of this.bodies.values()) if (r.native.isAwake() && r.native.isActive()) active++;
        return {
            id: this.id,
            name: this.config.name,
            time: this.time,
            steps: this.steps,
            paused: this.paused,
            enabled: this.config.enabled,
            ...this.prewarmStatus(),
            bodies: this.bodies.size,
            joints: this.joints.size,
            fields: this.fields.entries.size,
            points: this._points?.pool.count || 0,
            pointGroups: this._points?.groups.size || 0,
            softBodies: this._softBodies?.entries.size || 0,
            softConstraints: this._softBodies?.constraints || 0,
            pointSimulationMs: this._points?.lastMs || 0,
            active,
            contacts: this.contacts.size,
            events: this.events.count,
            droppedEvents: this.events.dropped,
            droppedTime: this.clock.droppedTime,
            step: this.config.step,
            simulationMs: this.lastMs,
            errors: [...this.errors.keys()]
        };
    }
    dispose() {
        this.disposed = true;
        this._softBodies?.dispose();
        for (const id of [...this.bodies.keys()]) this.removeBody(id);
        this._points?.dispose();
        this.fields.clear();
        this.forces.clear();
        this.frameImpulses.clear();
        this.events.clear();
        this.contacts.clear();
        this.commands = [];
    }
}
