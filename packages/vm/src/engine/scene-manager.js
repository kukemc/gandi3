/**
 * @fileoverview
 * 场景管理器。一个作品 = 1..N 个场景，每个场景是一个完整的「小项目」（舞台 + 角色）。
 *
 * 「在不在场上」「看不看得见」「在不在改它」是三件事：
 *
 * - **在场（`scene.state === 'live'`）**：这个场景的 target 在 `runtime.targets` /
 *   `executableTargets` 里，脚本照跑、声音照响。可以同时有好几个。
 * - **前台（`scene.id === currentId`）**：只有它的 target 有 drawable，恰有一个，而且永远是 live 的。
 *
 * - **在编辑（`scene.id === editingId`）**：角色列表、工作区、积木栏、造型 / 声音面板看的是它。
 *   它**跟前台是两个东西**：积木切场景、绿旗、红旗只动前台，用户正在改的那个场景原地不动
 *   （不然作品一跑起来就没法编辑了）。只有用户在编辑器里的动作才动 editingId。
 *   编辑场景可以是休眠的：编辑本来就不需要它在场上。
 *
 * 于是「场景 A 在后台继续跑」= A 在场、不是前台。休眠（`dormant`）的场景 target 对象还在内存里
 * （积木、造型、声音都已加载），但 `renderer === null && drawableID === null`，没有线程，
 * 不在 runtime.targets 里。切换 = 停旧场景 + 装新场景 + 换前台。
 *
 * 每个场景的舞台各持有一张自己的 `variables` 表：全局变量、列表、广播在各表里是**同一个**
 * `Variable` 实例（改一处到处都改）；**场景变量（「仅本场景」的舞台变量）只存在于它所属场景
 * 那一张表里** —— 别的场景看不见它，积木栏、监视器、存盘里都没有，和「仅本角色」完全对称。
 * 两个场景同时读写同一个变量对象是并行下的硬伤，所以不能靠切换时换值。
 *
 * 不变式：**每张表 `hasOwnProperty` 的 id 集合完全相同。** 编译器只用「这个 id 在不在舞台表里」
 * 判它是不是舞台变量，编译产物按 Blocks 容器缓存、同一个跨场景角色在各场景复用同一份产物，
 * 判据一分叉就会在别的场景里读到 `undefined.value`。所以别处的场景变量在这张表里也占一个键，
 * 放的是**不可枚举**的占位实例（`Variable.makeSceneGhost`：读出来是空、写进去不落地）——
 * `Object.keys` / `for...in` / `Object.assign` / 序列化一律看不见它，
 * 只有 `hasOwnProperty` 和按 id 取值看得见。维护这一切的是 syncStageVariables。
 */

const StageLayering = require('./stage-layering');
const StateManager = require('./state-manager');
const Thread = require('./thread');
const StringUtil = require('../util/string-util');
const {uniqueNameFor} = require('../util/folder-tree');
const Variable = require('./variable');
const uid = require('../util/uid');
const log = require('../util/log');
const SceneDrawables = require('./scene-drawables');
const SceneViews = require('./scene-view');

/*
 * 事件名字面量。runtime.js 的 static getter 返回同样的字符串；
 * 这里不能 require runtime，因为 runtime 会 require 本文件。
 */
const SCENES_UPDATE = 'SCENES_UPDATE';
/** 只报运行状态（谁在跑、谁暂停了），不带场景列表；进程面板靠它刷新。 */
const SCENE_STATE_UPDATE = 'SCENE_STATE_UPDATE';
const SCENE_WILL_SWITCH = 'SCENE_WILL_SWITCH';
const SCENE_SWITCHED = 'SCENE_SWITCHED';
const PROJECT_STOP_ALL = 'PROJECT_STOP_ALL';
const TARGETS_UPDATE = 'TARGETS_UPDATE';
const MONITORS_UPDATE = 'MONITORS_UPDATE';
const PROJECT_ASSETS_ASYNC_LOAD_DONE = 'PROJECT_ASSETS_ASYNC_LOAD_DONE';

/** 「当离开本场景」脚本最多能拖住切换多久。 */
const LEAVE_TIMEOUT_MS = 3000;
/** 预加载等待异步资源队列的兜底时限。 */
const PRELOAD_TIMEOUT_MS = 10000;
/**
 * 等一个场景装回来最多等多久。**绝不能复用 LEAVE_TIMEOUT_MS**：一个大场景解码资源要好几秒，
 * 拿离开脚本那 3 秒当加载超时，就会在场景还没装好的时候强行切过去（舞台是空的）。
 */
const LOAD_TIMEOUT_MS = 30000;
/** 老作品（没有 scenes 字段）的那个隐式场景叫这个名字。 */
const DEFAULT_SCENE_NAME = '主场景';
/** 场景扩展所有菜单 shadow 的 opcode 前缀；删场景时靠它找引用。 */
const SCENE_MENU_OPCODE_PREFIX = 'gandiScene_menu_';
/**
 * 「当场景开始」那两块 hat，以及带参数那块上的参数名。
 *
 * 写死在这里而不是回头问扩展：扩展可能压根没装（老作品、播放器只装用到的那几个），
 * 而 startHats 对没注册的 opcode 直接 return，白发一次不要钱。参数名要与
 * `extensions/gandi_scene` 的 HAT_PARAMS_KEY 一致。
 */
const SCENE_STARTED_HAT = 'gandiScene_whenSceneStarts';
const SCENE_STARTED_PARAM_HAT = 'gandiScene_whenSceneStartsWithParam';
/**
 * 「当场景开始，参数 (关卡) (难度)」——每颗椭圆是一个具名参数的那块 hat。
 *
 * 它和上面那块老 hat 只差在**参数怎么送**：老的送一个键叫 `PARAMS` 的 JSON 字符串，
 * 这一块把随行参数**原样**当 `parameters` 送。椭圆上写的字就是 `thread.hatParam` 的
 * 键（`ccw_hat_parameter`），所以「(关卡)」这颗椭圆拖出来读到的正是 `params.关卡`，
 * 解释器和编译器两条路都不用改一个字。
 * @type {string}
 */
const SCENE_STARTED_NAMED_HAT = 'gandiScene_whenSceneStartsWithParams';
const SCENE_HAT_PARAMS_KEY = 'PARAMS';
/**
 * 跨场景角色的 「target.sceneId」。它是全局单例，定域时与任何场景互通：
 * 按场景派发 hat、按名字找角色、按场景过滤监视器时，'*' 一律算命中。
 *
 * 它**不参与定域**：角色本地变量本来就跟着角色走；读舞台变量读的是**前台场景**那一份
 * （sceneOf 对它返回 null，执行期上下文也就是 null，getTargetForStage 回落到前台舞台）。
 */
const SHARED_SCENE_ID = '*';

/**
 * 这个场景的内容此刻只存在快照里吗。**加载中也算**：那时 targets 还是空的，
 * 序列化、广播回收、扩展检查照样只能靠快照与影子索引；漏掉 'loading' 的话，
 * 恰好在加载途中存一次盘，那个场景就写出 targets: [] —— 下次打开它就没了。
 * @param {?Scene} scene 场景记录
 * @returns {boolean} 是不是快照态
 */
/**
 * deserializeSceneTargets 从一个场景的舞台 JSON 里拆出来的「它自己那一份场景变量」，
 * 转成 _forkStageTable 要的 id → 值。
 * @param {?object} result deserializeSceneTargets 的返回值
 * @returns {?Map.<string, *>} 值表；一个都没有时 null
 */
const ownSceneVars = result => {
    const own = result && result.sceneVariables;
    if (!own) return null;
    const ids = Object.keys(own);
    if (ids.length === 0) return null;
    const out = new Map();
    ids.forEach(id => out.set(id, own[id].value));
    return out;
};

const isSnapshotted = scene =>
    !!scene && (scene.state === 'unloaded' || scene.state === 'loading') && typeof scene.json === 'string';

/**
 * @typedef {object} Scene
 * @property {string} id
 * @property {string} name
 * @property {string} state 'dormant'（不在场上）或 'live'（在 runtime.targets 里）。
 *     判「在不在场上」一律看它，**不要**看 `targets === null`：那个哨兵在多个场景同时在场之后就不够用了。
 * @property {boolean} paused 只在 live 时有意义；sequencer 据此跳过这个场景的线程
 * @property {number} pausedAt 进入暂停那一刻的 currentMSecs，0 表示没暂停
 * @property {number} pausedTotal 这个场景累计暂停了多久，per-scene 的 wait / glide 计时要扣掉它
 * @property {boolean} receivesInput 后台场景默认不收键盘 / 摇杆 / 滚轮；前台恒为真
 * @property {?Array.<RenderedTarget>} targets 休眠时：原始 target，角色面板顺序；live 时 null
 * @property {?Array.<RenderedTarget>} layerOrder 休眠时：同一批 target 按图层顺序（舞台第一）；live 时 null
 * @property {?string} editingTargetId 会话内记忆的编辑目标，不持久化
 * @property {?string} json 卸载态：卸载那一刻照的快照（**字符串**，不是 parsed object——
 *     对象图在 V8 里是文本的 3–10 倍，那就白卸载了）。序列化时原样回填
 * @property {?Array.<string>} targetIds 卸载态：快照里每个 target 的 id，重载时按它还原
 *     （sb3 的 target JSON 里没有 id 这个键，不还原的话面板布局、监视器、_watchedTargets 全部指空）
 * @property {?Map.<string, object>} assets 卸载态：md5ext -> Asset，只存引用不复制字节。
 *     保存与重载都靠它，**不要**依赖资源库的孤儿条目（播放器模式库是 disabled 的）
 * @property {?Set.<string>} extensionIds 卸载态影子索引：用到的扩展 id
 * @property {?Set.<string>} broadcastIds 卸载态影子索引：用到的广播 id
 * @property {?Set.<string>} variableIds 卸载态影子索引：用到的变量 id
 * @property {?Set.<string>} opcodes 卸载态影子索引：用到的 opcode
 * @property {?Map.<string, *>} sceneVarValues 卸载态：这个场景的场景变量值（舞台一 dispose 就没了）
 * @property {?object} summary 卸载态：给面板用的 {spriteCount, targets}，targets 只有 id/name/isStage
 */

/**
 * 场景记录的运行态字段。单独抽出来是因为场景记录有六个建法（新建、复制、装载、隐式基线……），
 * 漏掉一处 state 就会让那个场景被当成休眠的，它的 target 从此扫不到。
 * @param {object} scene 场景记录
 * @param {string} state 'dormant' 或 'live'
 * @returns {object} 同一个场景记录
 */
const initRunState = (scene, state) => {
    scene.state = state;
    scene.paused = false;
    scene.pausedAt = 0;
    scene.pausedTotal = 0;
    scene.receivesInput = false;
    // 卸载态的那一份东西。**在这里统一置空**：场景记录有六个建法，漏掉一处，
    // 那个场景一旦被卸载就会带着上一份快照走，保存时写出去的是别人的内容。
    scene.json = null;
    scene.targetIds = null;
    scene.assets = null;
    scene.extensionIds = null;
    scene.broadcastIds = null;
    scene.variableIds = null;
    scene.opcodes = null;
    scene.sceneVarValues = null;
    scene.summary = null;
    scene.loadPromise = null;
    return scene;
};

class SceneManager {
    /**
     * @param {Runtime} runtime 所属运行时
     */
    constructor (runtime) {
        /** @type {Runtime} */
        this.runtime = runtime;

        /**
         * 场景脚本自己建的 drawable（扩展画布这类）：跟着场景藏起、放回。见 scene-drawables.js。
         * @type {SceneDrawables}
         */
        this.drawables = new SceneDrawables(this);

        /**
         * 顺序即 UI 顺序。
         * @type {Array.<Scene>}
         */
        this.scenes = [];

        /**
         * 跨场景角色：有场景名单的原始 target，顺序即角色面板里那一组的顺序。
         * 它们不进任何 scene.targets，切场景时按名单决定去留。
         * @type {Array.<RenderedTarget>}
         */
        this.shared = [];

        /**
         * 跨场景角色的图层次序（靠后 = 靠前显示）。切场景要保持它们的相对次序，
         * 而场景自己的 layerOrder 里没有它们，只能单独记一份。
         * @type {Array.<RenderedTarget>}
         */
        this.sharedLayerOrder = [];

        /**
         * 被标成「仅本场景」的舞台变量 id。它只存在于所属场景的舞台表里；值也在那张表里，
         * 不存在这里。老作品迁移过来时同一个 id 可能被好几个场景各持一份（见 loadSceneVars）。
         * @type {Set.<string>}
         */
        this.sceneVarIds = new Set();

        /**
         * 每个场景变量的名字与类型。卸载过的场景把实例带走之后，占位实例还得照着它建。
         * @type {Map.<string, {name: string, type: string, targetId: ?string}>}
         */
        this._sceneVarShapes = new Map();

        /**
         * 每个场景变量的占位实例（一个 id 一个，各场景共用 —— 它没有状态）。
         * @type {Map.<string, Variable>}
         */
        this._sceneVarGhosts = new Map();

        /**
         * 删掉的场景变量，等着被撤销找回来。
         *
         * 删变量会把「仅本场景」的标记一并去掉。可 Ctrl+Z 撤销时编辑器只是照原来的
         * id 和名字把变量重建一遍 —— 标记没人还它，找回来的变量就成了全局的。所以
         * 删的时候把 id 记在这儿，同一个 id 再被建出来就把标记还回去。
         *
         * 只记 id：值和名字是重建时带回来的，这里只补一个「它本来只属于这个场景」。
         * @type {Set.<string>}
         */
        this._deletedSceneVars = new Set();

        /** @type {?string} */
        this.currentId = null;
        /**
         * 编辑器在看哪个场景。**只有用户在编辑器里的动作改得动它**（面板上「切换到此场景」、
         * 顶栏胶囊里选一个、「跟过去」）；积木、绿旗、红旗一律不动它。
         * 恒指向一个装载着的场景（休眠也算）；没有场景记录时是 null。
         * @type {?string}
         */
        this.editingId = null;
        /** @type {?string} */
        this.entryId = null;
        /** @type {?string} */
        this.previousId = null;

        /**
         * 当前场景收到的参数。
         * @type {Object.<string, *>}
         */
        this.params = {};

        /**
         * 下次切换随行的参数。
         * @type {Object.<string, *>}
         */
        this.pendingParams = {};

        /**
         * 等目标场景下次开始时派发的广播。sceneId -> Set<消息名>
         * @type {Map.<string, Set.<string>>}
         */
        this._queuedBroadcasts = new Map();

        /**
         * 积木「把 [角色] 移到场景 [X]」搬过的角色，各自第一次被搬之前在哪儿。targetId -> 记录。
         * 停止 / 绿旗时照它搬回去（`_restoreScriptMoves`）：那是运行时的事，不能让「跑一遍再保存」
         * 悄悄改掉角色属于哪个场景。编辑器里搬（右键菜单）是作品改动，不进这里，还会把记录划掉。
         * @type {Map.<string, object>}
         */
        this._scriptMoves = new Map();

        /**
         * 停止时原场景已经卸载、要等它装回来才能搬回去的那几条。targetId -> 记录。
         * @type {Map.<string, object>}
         */
        this._pendingMoveRestores = new Map();

        /** 正在替积木搬角色：`moveSpriteToScene` 据此不把这一次算作作品改动。 */
        this._movingByScript = false;

        /**
         * 待执行的切换。
         * @type {?{sceneId: string, source: string, leaveThreads: Array.<Thread>, startedAt: number, fireHats: boolean}}
         */
        this._pending = null;

        /** `_performSwitch` 进行中；期间到来的同步切换会被排到下个钩子。 */
        this._switching = false;

        /**
         * 同时在场（live）的场景数——它们的 target 都在 runtime.targets 里。
         * 执行期场景上下文（enterThreadContext）与输入定域只在它大于 1 时才做事，
         * 所以今天的单场景作品逐字节零开销。由 _recountLive 维护。
         * @type {number}
         */
        this.liveCount = 1;

        /**
         * 暂停中的场景 id；一个都没有时是 null。sequencer 每帧对每条线程问一次
         * （isThreadPaused），所以这里用「null 就短路」而不是空 Set。由 _recountLive 维护。
         * @type {?Set.<string>}
         */
        this._pausedIds = null;

        /**
         * 有没有场景暂停过（pausedTotal 不为 0）。真值时 sequencer 每步一条线程要把
         * runtime.currentMSecs 顶成那个场景的时钟；从来没人暂停过的作品靠它零开销短路。
         * @type {boolean}
         */
        this.pausedClock = false;

        /**
         * VM 装上的回调：换编辑目标要同时改 vm.editingTarget 并发工作区更新，运行时层做不到。
         * @type {?function(RenderedTarget): void}
         */
        this.editingTargetHook = null;

        this._onStopAll = this._onStopAll.bind(this);
        runtime.on(PROJECT_STOP_ALL, this._onStopAll);

        /**
         * 场景画面：角色把别的场景的实时画面当造型穿。被看着的后台场景的 drawable 在渲染器的离屏组里。
         * 见 scene-view.js。排在 _onStopAll 之后注册：停止时先把搬过的角色搬回去，再穿回造型。
         * @type {SceneViews}
         */
        this.views = new SceneViews(this);
    }

    static get SHARED_SCENE_ID () {
        return SHARED_SCENE_ID;
    }

    static get SCENES_UPDATE () {
        return SCENES_UPDATE;
    }

    static get SCENE_STATE_UPDATE () {
        return SCENE_STATE_UPDATE;
    }

    static get SCENE_WILL_SWITCH () {
        return SCENE_WILL_SWITCH;
    }

    static get SCENE_SWITCHED () {
        return SCENE_SWITCHED;
    }

    // ------------------------------------------------------------------
    // 查询
    // ------------------------------------------------------------------

    /**
     * @returns {Array.<{id: string, name: string, isEntry: boolean, isCurrent: boolean, isEditing: boolean,
     *     loaded: boolean,
     *     spriteCount: number, sharedCount: number,
     *     targets: Array.<{id: string, name: string, isStage: boolean}>}>} 给 UI 用的场景列表。
     *     spriteCount 只数这个场景自己的角色；sharedCount 是另外出现在这个场景里的跨场景角色数。
     *     卸载过的场景没有 target 对象了，角色数与名单从卸载那一刻记下的 summary 里给（面板不该变成空的）。
     */
    list () {
        return this.scenes.map(scene => {
            const summary = (isSnapshotted(scene) && scene.summary) ? scene.summary : null;
            const targets = summary ? summary.targets : this._targetsOf(scene);
            return {
                id: scene.id,
                name: scene.name,
                isEntry: scene.id === this.entryId,
                isCurrent: scene.id === this.currentId,
                isEditing: scene.id === this.editingId,
                loaded: scene.state !== 'unloaded' && scene.state !== 'loading',
                spriteCount: summary ? summary.spriteCount : targets.filter(t => !t.isStage).length,
                sharedCount: this.shared.filter(t => this.isInScene(t, scene.id)).length,
                targets: summary ?
                    targets.slice() :
                    targets.map(t => ({id: t.id, name: t.getName(), isStage: !!t.isStage}))
            };
        });
    }

    /**
     * 跨场景角色一览，给角色面板顶上那一组用（它们可能不在 runtime.targets 里，targetsUpdate 看不到）。
     * @returns {Array.<{id: string, name: string, sceneSet: (string|Array.<string>), inCurrentScene: boolean}>} 名单
     */
    sharedList () {
        return this.shared.map(target => ({
            id: target.id,
            name: target.getName(),
            sceneSet: this.sceneSetOf(target),
            inCurrentScene: this.currentId !== null && this.isInScene(target, this.currentId),
            inEditingScene: this.editingId !== null && this.isInScene(target, this.editingId)
        }));
    }

    /**
     * @returns {Array.<RenderedTarget>} 跨场景角色（面板顺序）。序列化时它们写进入口场景的 targets。
     */
    sharedTargets () {
        return this.shared.slice();
    }

    /**
     * @param {RenderedTarget} target target
     * @returns {boolean} 是不是跨场景角色
     */
    isSharedTarget (target) {
        return this.shared.indexOf(target) !== -1;
    }

    /**
     * 序列化时写进 target JSON 的 `scenes` 键。
     * @param {RenderedTarget} target target
     * @returns {?(string|Array.<string>)} '*'、场景 id 数组，或 null（不是跨场景角色，不写这个键）
     */
    sceneSetOf (target) {
        if (!this.isSharedTarget(target)) return null;
        const set = target.sceneSet;
        if (set === '*' || !set) return '*';
        return Array.from(set);
    }

    /**
     * 角色在不在某个场景里。没有名单的角色看它在不在那个场景的 targets 里。
     * @param {RenderedTarget} target target
     * @param {string} sceneId 场景 id
     * @returns {boolean} 在不在
     */
    isInScene (target, sceneId) {
        if (!target) return false;
        const set = target.sceneSet;
        if (set === '*') return true;
        if (set) return set.has(sceneId);
        const scene = this._byId(sceneId);
        if (!scene) return false;
        return this._targetsOf(scene).indexOf(target) !== -1;
    }

    /**
     * 先按 id 找，再按名字找。
     * @param {string} idOrName 场景 id 或名字
     * @returns {?Scene} 找不到返回 null
     */
    get (idOrName) {
        if (idOrName === null || typeof idOrName === 'undefined') return null;
        const key = String(idOrName);
        if (key === '') return null;
        return this.scenes.find(s => s.id === key) || this.scenes.find(s => s.name === key) || null;
    }

    /**
     * @returns {?Scene} 活动场景
     */
    current () {
        return this.currentId === null ? null : this._byId(this.currentId);
    }

    /**
     * 用户正在编辑哪个场景。它可能不是前台（积木切走了、后台跑着别的），也可能是休眠的。
     * 还没有 editingId（老路径建的 runtime）时退回前台，行为与从前逐条相同。
     * @returns {?Scene} 编辑场景
     */
    editingScene () {
        return (this.editingId === null ? null : this._byId(this.editingId)) || this.current();
    }

    /**
     * 编辑场景的舞台。积木栏里的舞台变量、工作区更新里的全局变量都要它——走前台那一份
     * 就会在 A 里看到 B 的变量，还能拿它建积木。
     * @returns {?RenderedTarget} 舞台
     */
    editingStage () {
        return this.stageOfScene(this.editingScene());
    }

    /**
     * 在不在编辑场景里。角色列表、工作区按它过滤（前台是舞台画面的事，与编辑无关）。
     * @param {?Target} target target
     * @returns {boolean} 跨场景角色恒为 true；没有场景记录时也算 true（不过滤）
     */
    isEditing (target) {
        const sceneId = this.sceneIdOf(target);
        if (sceneId === null || sceneId === SHARED_SCENE_ID) return true;
        return sceneId === (this.editingId === null ? this.currentId : this.editingId);
    }

    /**
     * 角色面板该列的那一批：**编辑场景**自己的原始 target，加上出现在它里面的跨场景角色。
     *
     * 不能用 runtime.targets：那是「在场上的」，后台跑着的场景的角色也在里面，而编辑场景
     * 可能一个 target 都不在里面（休眠着）。emitTargetsUpdate 的载荷就是它。
     * @returns {Array.<RenderedTarget>} 原始 target，面板顺序
     */
    editingPanelTargets () {
        return this.panelTargetsOf(this.editingScene());
    }

    /**
     * 某个场景在角色面板里的那一批：它自己的原始 target，加上出现在它里面的跨场景角色。
     * @param {?Scene} scene 场景；null 时退回 runtime.targets（裸 Runtime、装载中）
     * @returns {Array.<RenderedTarget>} 原始 target，面板顺序
     */
    panelTargetsOf (scene) {
        const runtime = this.runtime;
        if (!scene) return runtime.targets.filter(t => t.isOriginal);
        const shared = this.shared.filter(t => this.isInScene(t, scene.id));
        if (scene.state === 'live') {
            // 在场：连跨场景角色一起按 runtime.targets 的次序来，面板顺序与从前逐条相同
            const mine = new Set(this._pickScene(runtime.targets, scene, true));
            const sharedSet = new Set(shared);
            return runtime.targets.filter(t => t.isOriginal && (mine.has(t) || sharedSet.has(t)));
        }
        // 休眠：它的 target 只在场景记录里；跨场景角色不属于任何场景记录，接在后面
        const own = this._targetsOf(scene).filter(t => t.isOriginal);
        return own.concat(shared);
    }

    /**
     * 跟这个 target 同处一个场景的那一批（含它自己）。改名查重名、改名时改写引用它的积木要它——
     * 编辑场景休眠时 runtime.targets 里一个都没有。
     * @param {?Target} target 参照的 target
     * @returns {Array.<RenderedTarget>} 原始 target
     */
    peerTargets (target) {
        return this.panelTargetsOf(this.sceneOf(target) || this.editingScene());
    }

    /**
     * 休眠场景里给角色换个位置。在场的场景走 runtime.targets（vm.reorderTarget），
     * 休眠的场景顺序记在场景记录上，只能在这里动。
     * @param {Scene} scene 休眠场景
     * @param {number} fromIndex 面板里的旧下标
     * @param {number} toIndex 面板里的新下标
     * @returns {boolean} 是否动了
     */
    reorderDormantTarget (scene, fromIndex, toIndex) {
        if (!scene || scene.state === 'live') return false;
        const list = scene.targets || [];
        const originals = list.filter(t => t.isOriginal);
        if (fromIndex < 0 || fromIndex >= originals.length) return false;
        const to = Math.max(0, Math.min(toIndex, originals.length - 1));
        if (to === fromIndex) return false;
        const moving = originals[fromIndex];
        const anchor = originals[to];
        const next = list.filter(t => t !== moving);
        next.splice(next.indexOf(anchor) + (to > fromIndex ? 1 : 0), 0, moving);
        scene.targets = next;
        this._afterEdit(false);
        return true;
    }

    /**
     * 删掉一个休眠场景里的角色：从场景记录的两份名单里划掉，然后释放。
     * 在场的角色走 runtime.disposeTarget，那条路碰不到休眠的。
     * @param {RenderedTarget} target 角色
     * @returns {boolean} 是否删了
     */
    removeDormantTarget (target) {
        if (!target || this.runtime.targets.indexOf(target) !== -1) return false;
        const scene = this.sceneOf(target);
        if (!scene || scene.state === 'live') return false;
        scene.targets = (scene.targets || []).filter(t => t !== target);
        scene.layerOrder = (scene.layerOrder || []).filter(t => t !== target);
        if (scene.editingTargetId === target.id) scene.editingTargetId = null;
        this._disposeDormant(target);
        return true;
    }

    /**
     * 编辑目标换到了别的场景的角色上：编辑场景跟过去。用户点角色面板里的一行就是这个意思。
     *
     * 跨场景角色（不属于任何场景）与还没标过归属的 target 不动编辑场景。
     * **不发事件**：调用方（vm.setEditingTarget）紧接着自己会发 targetsUpdate 与工作区更新。
     * @param {?Target} target 新的编辑目标
     * @returns {boolean} 编辑场景是否变了
     */
    noteEditingTarget (target) {
        const scene = this.sceneOf(target);
        if (!scene || scene.id === this.editingId) return false;
        this._rememberEditingTarget();
        this.editingId = scene.id;
        scene.editingTargetId = target.id;
        this._emitScenesUpdate();
        return true;
    }

    /**
     * 入口场景的舞台，活动或休眠都能给。
     * @returns {?RenderedTarget} 舞台 target
     */
    entryStage () {
        const scene = this.entryId === null ? null : this._byId(this.entryId);
        if (!scene) return null;
        return this._targetsOf(scene).find(t => t.isStage) || null;
    }

    /**
     * 所有场景的原始 target，按场景顺序拼接。作品装载中（还没有场景记录）时退回活动 target，
     * 这样装载期间的工作区更新、绿旗等扫描照常工作。
     * @returns {Array.<RenderedTarget>} 原始 target
     */
    allOriginalTargets () {
        const active = this.runtime.targets.filter(t => t.isOriginal);
        if (this.scenes.length === 0) return active;
        // 从前这里假定「恰好一个场景的 targets 是 null」。多个场景可以同时在场之后那个假定就崩了，
        // 改成按 target.sceneId 分组：每个场景各拿自己那一批，谁都不认领的单独兜住。
        const claimed = new Set();
        let result = [];
        for (const scene of this.scenes) {
            const targets = this._targetsOf(scene);
            targets.forEach(t => claimed.add(t));
            result = result.concat(targets);
        }
        // 跨场景角色不属于任何场景记录；装载中还没标过场景的 target 也在这里兜住
        const rest = active.filter(t => !claimed.has(t));
        const offstage = this.shared.filter(t => !claimed.has(t) && active.indexOf(t) === -1);
        if (rest.length === 0 && offstage.length === 0) return result;
        return result.concat(rest, offstage);
    }

    /**
     * @param {?Scene} scene 场景
     * @returns {boolean} 它的 target 在不在 runtime.targets 里
     */
    isLive (scene) {
        return !!scene && scene.state === 'live';
    }

    /**
     * 场景的原始 target，在场或休眠都能给。sb3 序列化、资源库扫描用它，
     * 免得在自己那边再写一份「怎么判在不在场上」。
     * @param {?Scene} scene 场景
     * @returns {Array.<RenderedTarget>} target
     */
    targetsOfScene (scene) {
        return scene ? this._targetsOf(scene).slice() : [];
    }

    /**
     * @returns {Array.<Scene>} 在场的场景，按场景顺序
     */
    liveScenes () {
        return this.scenes.filter(scene => scene.state === 'live');
    }

    /**
     * @param {string} targetId target id
     * @returns {?RenderedTarget} 活动或休眠场景里的 target
     */
    getTargetInAnyScene (targetId) {
        const active = this.runtime.getTargetById(targetId);
        if (active) return active;
        const shared = this.shared.find(t => t.id === targetId);
        if (shared) return shared;
        for (const scene of this.scenes) {
            // 在场的场景上面那句 getTargetById 已经覆盖了
            if (scene.state === 'live') continue;
            const found = (scene.targets || []).find(t => t.id === targetId);
            if (found) return found;
        }
        return null;
    }

    /**
     * @param {?Target} target target
     * @returns {?string} 它属于哪个场景。跨场景角色恒为 '*'；还没标过（作品装载中）是 null
     */
    sceneIdOf (target) {
        return (target && target.sceneId) || null;
    }

    /**
     * 按 target 取场景记录，读字段，与场景数无关。手里有 target 的地方都用它。
     * @param {?Target} target target
     * @returns {?Scene} 场景；跨场景角色（不属于任何一个场景）与没标过的 target 返回 null
     */
    sceneOf (target) {
        const sceneId = this.sceneIdOf(target);
        if (sceneId === null || sceneId === SHARED_SCENE_ID) return null;
        return this._byId(sceneId);
    }

    /**
     * 按 id 取场景记录。语义与从前一样：跨场景角色返回 null（序列化依赖这一条），找不到也返回 null。
     * 找 target 本身仍要过一遍列表（VM 没有 id 索引），但场景归属现在是读字段，不再逐个场景扫。
     * @param {string} targetId target id
     * @returns {?Scene} 该 target 所在的场景
     */
    sceneOfTarget (targetId) {
        const target = this.getTargetInAnyScene(targetId);
        if (!target || this.isSharedTarget(target)) return null;
        const sceneId = target.sceneId;
        if (sceneId && sceneId !== SHARED_SCENE_ID) return this._byId(sceneId);
        // 还没标过场景（作品正在装载）：在场上就算当前场景，和从前一样
        return this.runtime.targets.indexOf(target) === -1 ? null : this.current();
    }

    /**
     * 一个场景的舞台，在场或休眠都能给。
     * @param {?Scene} scene 场景记录
     * @returns {?RenderedTarget} 舞台
     */
    stageOfScene (scene) {
        if (!scene) return null;
        if (scene.state !== 'live') return (scene.targets || []).find(t => t.isStage) || null;
        // 在场上：绝大多数时候就是 runtime 缓存的那个，按 sceneId 核一下才能容纳多个场景同时在场
        const cached = this.runtime._stageTarget;
        if (cached && cached.sceneId === scene.id) return cached;
        return this.runtime.targets.find(t => t.isStage && t.sceneId === scene.id) || null;
    }

    /**
     * @param {?Target} target target
     * @returns {?RenderedTarget} 这个 target 该看的舞台；跨场景角色与没标过的返回 null（由调用方回落到前台）
     */
    stageOfTarget (target) {
        return this.stageOfScene(this.sceneOf(target));
    }

    /**
     * 在不在前台场景里。监视器、画笔这类「只画给用户看」的东西按它过滤。
     * @param {?Target} target target
     * @returns {boolean} 跨场景角色恒为 true（全局单例）；没有场景记录时也算 true（不过滤）
     */
    isForeground (target) {
        const sceneId = this.sceneIdOf(target);
        if (sceneId === null || sceneId === SHARED_SCENE_ID) return true;
        return sceneId === this.currentId;
    }

    // ------------------------------------------------------------------
    // 执行期场景上下文
    // ------------------------------------------------------------------

    /**
     * 进入一条线程的场景上下文：期间 runtime.getTargetForStage() / getSpriteTargetByName()
     * 看到的是这条线程所属的场景。sequencer 每步一条线程调一次，建线程时也调一次
     * （编译产物的工厂头在那一刻求值舞台）。
     *
     * 只有一个场景在场时是纯粹的空操作——连属性写都不做，所以今天的单场景作品零开销。
     * @param {?Thread} thread 线程
     * @returns {?object|undefined} 外层上下文，原样交回给 exitThreadContext；空操作时是 undefined
     */
    enterThreadContext (thread) {
        if (this.liveCount <= 1) return;
        const previous = this.runtime._sceneCtx;
        const target = thread ? thread.target : null;
        this.runtime._sceneCtx = this.sceneOf(target);
        return previous;
    }

    /**
     * 退出场景上下文，恢复外层的那一份（嵌套安全）。
     * @param {?object|undefined} previous enterThreadContext 交回来的值
     */
    exitThreadContext (previous) {
        if (typeof previous === 'undefined') {
            /*
             * enter 那一刻只有一个场景在场，所以什么都没写。但这条线程 step 途中场景数可能变了
             * （脚本里 startScene / stopScene / unloadScene），别人写下的上下文会留在这里，
             * 下一条线程就带着它跑。外层本来就是「没有上下文」，清成 null 才对称。
             * 常态是一次比较、零写入，单场景作品照旧零开销。
             */
            if (this.runtime._sceneCtx !== null) this.runtime._sceneCtx = null;
            return;
        }
        this.runtime._sceneCtx = previous;
    }

    /**
     * 开发期自检：sceneId 是缓存，写错了定域就会指向别的场景，而且很难从现象倒推。
     * 遍历所有场景记录与 runtime.targets，把对不上的列出来。不要在热路径里调。
     * @returns {Array.<{id: string, name: string, expected: ?string, actual: ?string, why: string}>} 不一致清单
     */
    _auditSceneIds () {
        const problems = [];
        const check = (target, expected, why) => {
            const actual = target.sceneId || null;
            if (actual !== expected) {
                problems.push({
                    id: target.id,
                    name: target.getName ? target.getName() : '',
                    expected,
                    actual,
                    why
                });
            }
        };
        const seen = new Set();
        this.scenes.forEach(scene => {
            this._targetsOf(scene).forEach(target => {
                seen.add(target);
                check(target, scene.id, '场景记录里的原始 target');
                const clones = (target.sprite && target.isOriginal) ? target.sprite.clones : [];
                clones.forEach(clone => {
                    seen.add(clone);
                    check(clone, scene.id, '克隆体应当跟着本体');
                });
            });
        });
        this.shared.forEach(target => {
            seen.add(target);
            check(target, SHARED_SCENE_ID, '跨场景角色');
            (target.sprite ? target.sprite.clones : []).forEach(clone => {
                seen.add(clone);
                check(clone, SHARED_SCENE_ID, '跨场景角色的克隆体');
            });
        });
        // 在场上却谁也不认领的 target：定域的 startHats 会漏掉它
        if (this.currentId !== null) {
            this.runtime.targets.forEach(target => {
                if (seen.has(target)) return;
                problems.push({
                    id: target.id,
                    name: target.getName ? target.getName() : '',
                    expected: this.currentId,
                    actual: target.sceneId || null,
                    why: '在 runtime.targets 里但不属于任何场景记录'
                });
            });
        }
        return problems;
    }

    /**
     * 场景的每个造型都有皮肤、每个声音都解码好了。没有渲染器 / 音频引擎时对应的一半不作要求。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否就绪
     */
    isSceneReady (idOrName) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        // 卸载 / 加载中的场景没有 target 可查。**这一句必须在前面**：_targetsOf 对它们返回空数组，
        // every 对空数组恒为 true，「场景 X 已加载好？」就会对一个根本没装的场景回答「好了」。
        if (scene.state === 'unloaded' || scene.state === 'loading') return false;
        const runtime = this.runtime;
        return this._targetsOf(scene).every(target => {
            const costumes = target.sprite ? target.sprite.costumes : [];
            const sounds = target.sprite ? target.sprite.sounds : [];
            const costumesReady = costumes.every(costume =>
                costume.assetUnInit !== true && (!runtime.renderer || typeof costume.skinId === 'number'));
            const soundsReady = sounds.every(sound => !runtime.audioEngine || typeof sound.soundId === 'string');
            return costumesReady && soundsReady;
        });
    }

    /**
     * @returns {boolean} 是否不止一个场景
     */
    hasMultipleScenes () {
        return this.scenes.length > 1;
    }

    // ------------------------------------------------------------------
    // 切换
    // ------------------------------------------------------------------

    /**
     * 脚本请求切换。本场景其它脚本立即停止；「当离开本场景」跑完（或最多 3 秒）后才真正切换。
     * 已经有待执行的切换时只改道，不再停线程、不再发离开 hat——同一帧两个角色都切场景时才不会互相杀掉离开脚本。
     * @param {string} idOrName 目标场景
     * @param {{fireHats?: boolean}} [options] fireHats 默认 true
     * @returns {boolean} 是否接受了请求
     */
    requestSwitch (idOrName, options) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        const fireHats = !(options && options.fireHats === false);
        if (this._pending) {
            this._pending.sceneId = scene.id;
            this._pending.fireHats = this._pending.fireHats || fireHats;
            this._armPendingLoad(this._pending);
            return true;
        }
        const runtime = this.runtime;
        // 含克隆、含发起者自己：compat 层看到线程 DONE 会 yield，switch 之后的积木不再执行。
        // 例外是留在场上的跨场景角色（HUD、背景音乐这类），「常驻」就是说它们的脚本不该被打断。
        const staying = this._stayingShared(scene.id);
        // **只停要离开的那个场景**。v1 里 runtime.targets 只装得下当前场景，一把梭是对的；
        // v2 里后台 live 场景的 target 也在这张表里，照旧一把梭就等于「一切场景，后台全断」——
        // 而「切走了别的场景照跑」正是并行的全部意义。sceneId 为空的按前台算，与 _pickScene 一致。
        const leavingId = this.currentId;
        runtime.targets.slice().forEach(target => {
            const original = target.isOriginal ? target : target.sprite.clones[0];
            if (this.isSharedTarget(original)) {
                if (staying.has(original)) return;
            } else if (target.sceneId && target.sceneId !== leavingId) {
                return;
            }
            runtime.stopForTarget(target);
        });
        // 同样只发给要离开的那个场景：后台跑着的场景没有在离开，不该被叫醒一条离开脚本
        const leaveThreads = runtime.startHats(
            'gandiScene_whenSceneEnds', null, null, null, leavingId) || [];
        this._pending = {
            sceneId: scene.id,
            source: 'script',
            leaveThreads,
            startedAt: runtime.projectMSecs,
            fireHats,
            waitingLoad: false,
            loadStartedAt: 0
        };
        this._armPendingLoad(this._pending);
        return true;
    }

    /**
     * 待执行的切换指向一个还没装载的场景：先把它装回来，装好之前 stepPending 一直等。
     * 加载计时**与离开脚本那 3 秒分开算**——一个大场景解码资源要好几秒，
     * 拿离开超时当加载超时就会切到一个还空着的场景上去。
     * @param {object} pending 待执行的切换
     */
    _armPendingLoad (pending) {
        const scene = this._byId(pending.sceneId);
        if (!scene || (scene.state !== 'unloaded' && scene.state !== 'loading')) {
            pending.waitingLoad = false;
            return;
        }
        pending.waitingLoad = true;
        pending.loadStartedAt = this.runtime.projectMSecsNow();
        this.loadScene(scene.id).then(() => {
            // 等待期间可能又改道了：只有还在等这个场景时才清标记
            if (this._pending === pending && pending.sceneId === scene.id) pending.waitingLoad = false;
        }, err => {
            log.warn('SceneManager: 场景加载失败，切换取消', err);
            if (this._pending === pending) this._pending = null;
        });
    }

    /**
     * 由 runtime._step 在 AFTER_EXECUTE 之后、_updateGlows 之前调用：离开脚本结束了就落地切换。
     * 放在这个位置，新场景的线程当帧就计入运行状态、当帧就画出来，不会有空白帧或 RUN_STOP/RUN_START 闪烁。
     */
    stepPending () {
        const pending = this._pending;
        if (!pending) return;
        const wanted = this._byId(pending.sceneId);
        if (!wanted) {
            this._pending = null;
            return;
        }
        const runtime = this.runtime;
        if (wanted.state === 'unloaded' || wanted.state === 'loading') {
            /*
             * 目标还没装回来：**绝不能切过去**（那是一个没有舞台的空场景，之后处处出问题）。
             * 挂上等待标记的路径没走到（比如排好队之后这个场景才被卸载）就在这里补上。
             */
            if (!pending.waitingLoad) {
                this._armPendingLoad(pending);
                return;
            }
            // 加载计时与「离开脚本 3 秒」分开算：大场景解码资源要好几秒，混着算就会切到空场景上去
            if (runtime.projectMSecsNow() - pending.loadStartedAt <= LOAD_TIMEOUT_MS) return;
            log.warn('SceneManager: 场景加载超时，切换取消');
            this._pending = null;
            return;
        }
        // 装完了（清标记的回调可能还排在微任务里）
        pending.waitingLoad = false;
        const alive = pending.leaveThreads.some(thread => runtime.hasThread(thread) && !thread.isKilled);
        if (alive && runtime.projectMSecs - pending.startedAt <= LEAVE_TIMEOUT_MS) return;
        this._pending = null;
        this._performSwitch(pending.sceneId, pending.source);
        if (pending.fireHats) this._fireEnterHats();
    }

    /**
     * 同步切换（编辑器 / 绿旗 / 装载 / 删场景 / restart）。不发离开 hat。
     * 正在执行积木或正在切换时不能原地换 target，转成下个钩子执行。
     *
     * **同步返回值的语义保住了**：目标已经装载时行为与从前逐条相同。目标还没装载时同样返回 true，
     * 只是切换要等它装回来才落地——老调用点读的是「会不会切」，这一条没变。
     * 要等切换真的完成用 switchToAsync。
     * @param {string} idOrName 目标场景
     * @param {{source?: string, fireHats?: boolean}} [options] 来源与是否触发进入 hat
     * @returns {boolean} 是否会切换（同步完成或已排队）
     */
    switchTo (idOrName, options) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        const source = (options && options.source) || 'editor';
        const fireHats = Boolean(options && options.fireHats);
        // 只有 restart 会重新进入当前场景；其它来源对当前场景是空操作（绿旗停在入口时必须保持原有行为）。
        if (scene.id === this.currentId && source !== 'restart') {
            /*
             * 舞台已经在演它了 —— 积木刚把场景切过去，而编辑器按设计留在原处。
             * 这时用户点「切换到此场景」要的是**把编辑器也带过去**，不能当成空操作。
             * 积木 / 绿旗那几个来源照旧什么都不做。
             */
            if (source === 'editor' || source === 'load') return this.setEditingScene(scene.id);
            return false;
        }
        const runtime = this.runtime;
        const needsLoad = scene.state === 'unloaded' || scene.state === 'loading';
        if (needsLoad || runtime.sequencer.activeThread !== null || this._switching) {
            this._pending = {
                sceneId: scene.id,
                source,
                leaveThreads: [],
                startedAt: runtime.projectMSecs,
                fireHats,
                waitingLoad: false,
                loadStartedAt: 0
            };
            if (needsLoad) this._armPendingLoad(this._pending);
            return true;
        }
        this._pending = null;
        this._performSwitch(scene.id, source);
        if (fireHats) this._fireEnterHats();
        return true;
    }

    /**
     * 重新开始本场景：克隆体删除、线程与声音停止、画笔层清空，然后再发「当场景开始」。不发离开 hat。
     * @returns {boolean} 是否会重启
     */
    restartCurrent () {
        if (this.currentId === null) return false;
        return this.switchTo(this.currentId, {source: 'restart', fireHats: true});
    }

    /**
     * 真正的切换。全程同步，不自己触发任何 hat（由调用方决定），不把作品标脏。
     * @param {string} toId 目标场景 id
     * @param {string} source 'script' | 'editor' | 'greenflag' | 'load' | 'restart'
     */
    _performSwitch (toId, source) {
        const runtime = this.runtime;
        const from = this.currentId;
        const fromScene = from === null ? null : this._byId(from);
        const toScene = this._byId(toId);
        if (!toScene) return;
        if (toScene.state === 'unloaded' || toScene.state === 'loading') {
            // 最后一道守卫：切进一个没装载的场景 = runtime.targets 里没有舞台，
            // getTargetForStage() 之后全线出问题。谁把它漏到这里都不放行。
            log.warn('SceneManager: refusing to switch to a scene that is not loaded');
            return;
        }
        const sceneChanged = from !== toId;
        if (sceneChanged && !fromScene && runtime.targets.length > 0) {
            // 还没建立场景记录就有 target 在跑：没有地方安置它们，切换会让它们凭空消失。
            log.warn('SceneManager: no current scene record, refusing to switch');
            return;
        }
        this._switching = true;
        try {
            // 旧 target 仍在 runtime.targets：VM 借此取消拖拽，GUI 借此抓缩略图。
            runtime.emit(SCENE_WILL_SWITCH, {from, to: toId, source});
            // 变量表的自愈：协同的远程操作、广播回收、编译期补建变量这几条路径只改前台那张表
            // 而且不发变量事件。趁前台还没换，先把每个场景的舞台表对齐一次。
            this.syncStageVariables();
            if (sceneChanged) {
                // 目标场景可能正在后台跑着。切换的语义是「把游戏传送过去、那个场景从头开始」，
                // 所以先把它停掉收回休眠，再照常走一遍进场流程——不论它之前在不在场上，结果都一样。
                if (toScene.state === 'live') this._stopScene(toScene, true);
                // 三个动词的组合：停旧场景（含离场）→ 新场景进场 → 换前台。语义与从前逐条相同。
                // 进场与换前台分成两步，是因为回来的跨场景角色必须在新场景的 drawable 之后才建自己的
                // （它们显示在新场景之上，这是老行为）。
                this._parkActiveScene(fromScene, toId);
                this._enter(toScene);
                this._showScene(toScene);
                this._enterSharedTargets(toId);
            } else {
                this._resetActiveScene();
                this._clearPenLayer();
            }
            // 监视器缓存里存着 target 对象引用；休眠 target 的条目由 runAllMonitored 跳过。
            runtime.monitorBlocks.resetCache();
            this.params = Object.assign({}, this.pendingParams);
            this.pendingParams = {};
            // 绿旗是一次全新的运行，不带历史：「返回上一个场景」「当从场景 X 进入」都不该记得上一轮
            if (sceneChanged) this.previousId = source === 'greenflag' ? null : from;
            this.currentId = toId;
            this._syncEditingScene(toScene, sceneChanged, source);
            runtime.requestRedraw();
            this._emitScenesUpdate();
            runtime.emit(SCENE_SWITCHED, {from, to: toId, source, params: Object.assign({}, this.params)});
        } finally {
            this._switching = false;
        }
    }

    // ------------------------------------------------------------------
    // 四个内部动作：在不在场上、看不看得见，互相独立
    // ------------------------------------------------------------------

    /**
     * 给这个场景在场的 target 建 drawable。渲染器把新 drawable 追加到组尾，
     * 创建顺序就是图层顺序，所以按执行序走一遍。
     * @param {Scene} scene 在场的场景
     */
    _attachDrawables (scene) {
        if (scene.state !== 'live') return;
        // 只建 drawable：这个场景可能一直在后台跑着，积木缓存和边沿 hat 的旧值都不该重置
        // （那是从休眠回来才要做的，见 _enter）
        this._executablesOf(scene).forEach(t => t.attachToStage(false));
        // 扩展画布这类在角色之后放回：要压回原来那个角色的上面
        this.drawables.showScene(scene);
    }

    /**
     * 销毁这个场景的 drawable。**不停线程、不静音、不删克隆**——转到后台的场景脚本照跑、
     * 声音照响，只是画不出来。气泡是要收的：它是独立的 drawable，留着会飘在前台场景的画面上。
     * @param {Scene} scene 在场的场景
     */
    _detachDrawables (scene) {
        if (scene.state !== 'live') return;
        const targets = this.runtime.targets.filter(t => t.sceneId === scene.id);
        // 扩展画布这类先藏：图层位置按「压在哪个角色上面」记，角色的 drawable 一销毁就记不了了
        this.drawables.hideScene(scene, targets);
        targets.forEach(t => t.detachFromStage(false));
    }

    /**
     * 进场：把休眠场景的 target 装进 runtime.targets / executableTargets。
     * **不建 drawable**——那是「成为前台」才做的事（_attachDrawables）。
     * @param {Scene} scene 休眠场景
     */
    _enter (scene) {
        if (scene.state === 'live') return;
        const runtime = this.runtime;
        const targets = (scene.targets || []).slice();
        const layerOrder = this._withStageFirst(targets, scene.layerOrder || []);
        this._claimTargets(scene, targets);
        // 多个场景同时在场时各家的 target 在 executableTargets 里混着排，但**同一场景内部的
        // 相对次序就是图层顺序**，必须原样保住：整段插在最前面，中间谁也不插进来。
        runtime.targets = targets.concat(runtime.targets);
        runtime.executableTargets = layerOrder.concat(runtime.executableTargets);
        // 休眠期间全局积木 / 变量可能变了，全局重置照顾不到不在场上的 target
        targets.forEach(t => t.refreshAfterDormancy());
        scene.targets = null;
        scene.layerOrder = null;
        scene.state = 'live';
        scene.paused = false;
        scene.pausedAt = 0;
        this._recountLive();
        // 监视器缓存里存着 target 引用，还按「在不在 runtime.targets 里」筛过一遍
        runtime.monitorBlocks.resetCache();
    }

    /**
     * 离场：把这个场景的 target 从 runtime 里收回来休眠。调用方要先 _stopScene 停脚本，
     * 否则线程会指着不在场上的 target。**前台场景不许离场**（前台永远是 live 的）。
     * @param {Scene} scene 在场的场景
     */
    _exit (scene) {
        if (scene.state !== 'live') return;
        const runtime = this.runtime;
        const targets = this._targetsOf(scene).slice();
        const layerOrder = this._layerOf(scene).slice();
        // sceneId 是下面每一步的判据，装载路径上还没标过的现在补上
        this._claimTargets(scene, targets);
        const mine = new Set();
        targets.forEach(t => {
            mine.add(t);
            if (t.sprite && t.isOriginal) t.sprite.clones.forEach(c => mine.add(c));
        });
        // 正常路径上克隆体已由 _stopScene 释放；漏下的在这里补一刀，否则它会从 targets 里
        // 消失而不被回收（drawable 和 soundBank 都还挂着）
        runtime.targets.filter(t => !t.isOriginal && mine.has(t)).forEach(t => runtime.disposeTarget(t));
        this._detachDrawables(scene);
        runtime.targets = runtime.targets.filter(t => !mine.has(t));
        runtime.executableTargets = runtime.executableTargets.filter(t => !mine.has(t));
        scene.targets = targets;
        scene.layerOrder = this._withStageFirst(targets, layerOrder);
        scene.state = 'dormant';
        scene.paused = false;
        scene.pausedAt = 0;
        this._recountLive();
        this._refreshStageCache();
        // 监视器缓存里存着刚摘下来的那些 target，不重建就会给不在场上的 target 推监视器线程
        runtime.monitorBlocks.resetCache();
    }

    /**
     * getTargetForStage() 没有缓存时会扫 runtime.targets 拿第一个舞台——多个场景同时在场时
     * 那可能是后台场景的舞台。所以缓存必须始终指着前台那一个。
     */
    _refreshStageCache () {
        const runtime = this.runtime;
        runtime._stageTarget = null;
        const scene = this.current();
        if (scene && scene.state === 'live') runtime._stageTarget = this.stageOfScene(scene);
    }

    /**
     * 画笔层是全作品共享的一张。不清就会把上一个场景画的东西盖在新场景上，这与 v1
     * 「切换清画笔」的行为一致。没用过画笔的作品不要为了清空而分配一整张画笔皮肤。
     */
    _clearPenLayer () {
        const pen = this.runtime.ext_pen;
        if (pen && pen._penSkinId >= 0) pen.clear();
    }

    // ------------------------------------------------------------------
    // 五个动词
    // ------------------------------------------------------------------

    /**
     * 让一个场景进场开始跑，默认在后台（不换前台）。已经在场的只补发一次「当场景开始」。
     * 场景还没装载时先把它装回来，装好之后再照常起——返回值仍然是同步的「这个场景在不在」。
     * @param {string} idOrName 场景
     * @param {{background?: boolean, fireHats?: boolean, greenFlag?: boolean}} [options] background 默认 true，
     *     false 时顺带换到前台；fireHats 默认 true；greenFlag 为 true 时在这个场景里也发「当绿旗被点击」
     * @returns {boolean} 场景存在就是 true
     */
    startScene (idOrName, options) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        if (scene.state === 'unloaded' || scene.state === 'loading') {
            this.loadScene(scene.id).then(() => {
                // 装载期间可能被删了、被切成前台了，或者又被卸了一次
                if (this._byId(scene.id) === scene && scene.state === 'dormant') this.startScene(scene.id, options);
            }, err => log.warn('SceneManager: 场景加载失败，没能起来', err));
            return true;
        }
        const opts = options || {};
        const background = opts.background !== false;
        if (scene.state !== 'live') this._enter(scene);
        scene.paused = false;
        this._recountLive();
        if (!background) this._showScene(scene);
        if (opts.fireHats !== false) this._fireStartHats(scene.id, {greenFlag: Boolean(opts.greenFlag)});
        // 进场改了 list() 看到的东西（这个场景的 target 从 scene.targets 换成了在场的那一批，
        // 换前台还改了 isCurrent），只发 SCENE_STATE_UPDATE 的话认 SCENES_UPDATE 的面板会一直是旧的
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 停一个场景：线程、克隆体、声音、气泡全部收掉。不是前台的顺带离场回休眠；
     * 前台场景**只停脚本**（前台永远是 live 的，离场了就没人画了）。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否动了
     */
    stopScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene || scene.state !== 'live') return false;
        this._stopScene(scene, scene.id !== this.currentId);
        // 离场同样改了 list()（target 收回了 scene.targets）
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * @param {Scene} scene 在场的场景
     * @param {boolean} exit 停完是否离场
     */
    _stopScene (scene, exit) {
        const runtime = this.runtime;
        const targets = this._targetsOf(scene);
        const looks = runtime.ext_scratch3_looks;
        const clones = [];
        targets.forEach(t => {
            if (t.sprite && t.isOriginal) {
                t.sprite.clones.forEach(c => {
                    if (c !== t) clones.push(c);
                });
            }
        });
        // 克隆体走 disposeTarget 会发 targetWasRemoved，外观扩展据此收掉它们的气泡
        clones.forEach(t => runtime.disposeTarget(t));
        targets.forEach(target => {
            runtime.stopForTarget(target);
            // 气泡是独立的 drawable，线程停了它不会自己消失
            if (looks && looks._onTargetWillExit) {
                if (looks._getBubbleState) looks._getBubbleState(target).text = '';
                looks._onTargetWillExit(target);
            }
        });
        // 停止与暂停共用同一条静音路径（audioContext 是全作品一份的，per-scene 只能逐 target 停）
        this._silenceScene(scene);
        // 计数泄漏会让这个场景下次一进来就「克隆已满」
        runtime.clearCloneCounter(scene.id);
        this._clearPauseState(scene);
        // 地图：这个场景里积木改过的格子、换过的地图、挪过的层都还原 —— 停掉一个场景就是让它
        // 下次从头开始，挖掉的格子不该还空着（全局停止时地图管理器自己会还原，这里管单个场景）
        if (runtime.tilemaps && typeof runtime.tilemaps.resetScene === 'function') {
            runtime.tilemaps.resetScene(targets.filter(t => t.isOriginal));
        }
        // 它自己的画笔层（后台时画的）一起扔掉：再进场是从头开始
        if (scene.id !== this.currentId) this.views.dropPen(scene.id);
        if (exit) this._exit(scene);
        this._recountLive();
    }

    /**
     * 把一个场景的暂停状态清干净。**凡是「这个场景从头开始」的路径都要调**：
     * 线程都停了以后还挂着「已暂停」，绿旗按下去什么都不动，而且从现象上看不出为什么。
     * pausedTotal 也要清——它是场景时钟相对作品时钟的偏移，重开之后没有在飞的 wait 需要它。
     * @param {?Scene} scene 场景
     */
    _clearPauseState (scene) {
        if (!scene) return;
        scene.paused = false;
        scene.pausedAt = 0;
        scene.pausedTotal = 0;
    }

    /**
     * 换前台。老前台丢掉 drawable 但**线程、声音、克隆体一样不动**——它继续在后台跑，
     * 这是本轮需求的核心。目标场景必须已经在场（先 startScene）。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否换了
     */
    showScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene || scene.state !== 'live' || scene.id === this.currentId) return false;
        this._showScene(scene);
        // 前台变了就等于 list() 里的 isCurrent 变了，顶栏那个胶囊认的是 SCENES_UPDATE。
        // switchTo 自己在末尾发，所以只在这个公开动词里发，不放进 _showScene，免得发两次。
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * @param {Scene} scene 在场的场景
     */
    _showScene (scene) {
        const runtime = this.runtime;
        // 场景画面：它要是正被当造型看着（drawable 在离屏组里），先收掉，下面照常在主绘制表里建
        this.views.beforeShow(scene);
        const previous = this.current();
        // 老前台还在场（showScene）：drawable 挪进离屏组、不销毁，扩展记在上面的东西留着；挪不了才照老路销毁
        if (previous && previous !== scene && !this.views.sendOffstage(previous)) this._detachDrawables(previous);
        // 画笔层也一样：老前台还在场就带走舞台那张，新前台换上它在后台画的那张；否则照老规矩清空
        const penKept = this.views.swapPenForForeground(previous, scene);
        this.currentId = scene.id;
        this._attachDrawables(scene);
        this._refreshStageCache();
        if (!penKept) this._clearPenLayer();
        const cloud = runtime.ioDevices && runtime.ioDevices.cloud;
        const stage = this.stageOfScene(scene);
        if (cloud && stage) cloud.setStage(stage);
        // 监视器只显示前台那一份
        runtime.monitorBlocks.resetCache();
        // 场景画面：转到后台的老前台要是有人看着，给它在离屏组里重建 drawable；画面改画哪一组
        this.views.reconcile();
        runtime.requestRedraw();
    }

    /**
     * 暂停一个场景：只置标志，线程原地不动（sequencer 每帧据此跳过它们）。
     * 暂停等于静音，不是挂起——per-scene 没法 suspend 整个 audioContext，恢复不续播。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否动了
     */
    pauseScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene || scene.state !== 'live' || scene.paused) return false;
        scene.paused = true;
        scene.pausedAt = this.runtime.projectMSecsNow();
        this._silenceScene(scene);
        this._recountLive();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * @param {string} idOrName 场景
     * @returns {boolean} 是否动了
     */
    resumeScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene || scene.state !== 'live' || !scene.paused) return false;
        scene.paused = false;
        // 暂停期间在飞的 wait / glide 不该在恢复的一瞬间集体到期：把这段时间扣掉
        if (scene.pausedAt) scene.pausedTotal += Math.max(0, this.runtime.projectMSecsNow() - scene.pausedAt);
        scene.pausedAt = 0;
        this._recountLive();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 逐 target 停声。audioContext 是全作品一份的，per-scene 只能这么做。
     * @param {Scene} scene 场景
     */
    _silenceScene (scene) {
        const sound = this.runtime.ext_scratch3_sound;
        this._targetsOf(scene).forEach(target => {
            const family = (target.sprite && target.isOriginal) ? target.sprite.clones : [target];
            family.forEach(t => {
                if (sound && sound._stopAllSoundsForTarget) {
                    sound._stopAllSoundsForTarget(t);
                } else if (t.sprite && t.sprite.soundBank) {
                    t.sprite.soundBank.stopAllSounds(t);
                }
            });
        });
    }

    /**
     * sequencer 每帧对每条线程问一次。跨场景角色是全局单例，永远不受单个场景的暂停影响。
     * @param {?Thread} thread 线程
     * @returns {boolean} 这条线程该不该原地不动
     */
    isThreadPaused (thread) {
        if (this._pausedIds === null) return false;
        const target = thread && thread.target;
        const sceneId = target && target.sceneId;
        if (!sceneId || sceneId === SHARED_SCENE_ID) return false;
        return this._pausedIds.has(sceneId);
    }

    /**
     * @returns {?Set.<string>} 暂停中的场景 id；一个都没有时是 null（热路径靠这一下短路）
     */
    pausedSceneIds () {
        return this._pausedIds;
    }

    /**
     * 前台场景是不是正暂停着。监视器据此停止求值——暂停是「冻住」，最后那个值要留在屏幕上。
     * @returns {boolean} 前台在暂停中
     */
    isForegroundPaused () {
        return this._pausedIds !== null && this.currentId !== null && this._pausedIds.has(this.currentId);
    }

    /**
     * 一条线程所属场景累计暂停过多久。它的场景时钟就是作品时钟减掉这个数，
     * 于是 wait / glide 只按「这个场景真正在跑的时间」计时。
     * 跨场景角色是全局单例，永远按作品时钟走。
     * @param {?Thread} thread 线程
     * @returns {number} 毫秒
     */
    pausedTotalOf (thread) {
        if (!this.pausedClock) return 0;
        const target = thread && thread.target;
        const sceneId = target && target.sceneId;
        if (!sceneId || sceneId === SHARED_SCENE_ID) return 0;
        const scene = this._byId(sceneId);
        return scene ? scene.pausedTotal : 0;
    }

    /**
     * 这一刻该收键盘 / 摇杆 / 滚轮的场景。前台恒收；后台要显式打开 receivesInput
     * （键盘是全局设备，没有焦点概念，后台场景偷收按键几乎一定是 bug）。
     * @returns {?Array.<string>} 场景 id；null = 不过滤（只有一个场景在场，与从前逐字节相同）
     */
    inputSceneIds () {
        if (this.liveCount <= 1) return null;
        const ids = [];
        this.scenes.forEach(scene => {
            if (scene.state !== 'live' || scene.paused) return;
            if (scene.id === this.currentId || scene.receivesInput) ids.push(scene.id);
        });
        return ids;
    }

    /**
     * @param {string} idOrName 场景
     * @param {boolean} on 开关
     * @returns {boolean} 是否改了
     */
    setSceneReceivesInput (idOrName, on) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        const next = Boolean(on);
        if (scene.receivesInput === next) return false;
        scene.receivesInput = next;
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 绿旗专用：把不是前台的在场场景全部停掉并收回休眠。绿旗 = 从头开始整个作品，
     * 所以之后只剩入口场景在跑（runtime.greenFlag 紧接着会切到入口场景）。
     * @returns {number} 停了几个
     */
    stopBackgroundScenes () {
        const stopped = this.scenes.filter(scene => scene.state === 'live' && scene.id !== this.currentId);
        stopped.forEach(scene => this._stopScene(scene, true));
        if (stopped.length > 0) this._emitSceneStateUpdate();
        return stopped.length;
    }

    // ------------------------------------------------------------------
    // 卸载与懒加载
    // ------------------------------------------------------------------

    /**
     * 卸载一个场景：把它序列化成快照存住，钉住它的资源，然后把 target 全部释放。
     * 省下来的是纹理、解码后的音频、积木图和 JIT 产物；压缩后的资源字节在编辑器里省不掉
     * （资源库钉着它，那正是保存不丢文件的依赖）。
     *
     * **顺序不能动**，每一步漏掉都是丢用户内容：
     * 1. 先快照（不快照就等于删场景）；2. 钉住 Asset（不钉重载只能走网络，本会话新建的素材必然 404）；
     * 3. 影子索引（卸载后 allOriginalTargets() 扫不到它，广播回收、扩展集合、变量冲突检查全靠那个扫描）；
     * 4. 监视器（**舞台绝不能 deleteMonitors**，它按共享变量表删，会清掉所有场景的全局变量监视器）；
     * 5. dispose；6. 置 unloaded；7. 资源库重建（不重建一个字节都释放不掉）；8. 发事件。
     *
     * 卸载**不是**作品改动，所以不发 emitProjectChanged——否则一卸载作品就变「未保存」。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否卸载了（已经是卸载态返回 false）
     */
    unloadScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        if (scene.state === 'unloaded') return false;
        if (scene.state === 'loading') throw new Error('场景正在加载，稍后再卸载');
        if (scene.id === this.currentId) throw new Error('前台场景不能卸载，先切到别的场景');
        if (scene.id === this.editingId) throw new Error('正在编辑的场景不能卸载，先切到别的场景');
        /*
         * 入口场景的舞台持有的是所有舞台共享的那张全局变量表，快照会把它整个写进去；
         * 而那张表在卸载之后还会继续变，保存时写出去的就是一份过期的全局变量。
         * 顶层 targets / monitors、跨场景角色也都挂在入口场景名下。所以入口场景一律不卸。
         */
        if (scene.id === this.entryId) throw new Error('入口场景不能卸载');
        const runtime = this.runtime;
        // 还在后台跑着：先停线程、删克隆、静音、收回休眠，否则线程会继续跑在已 dispose 的 target 上
        if (scene.state === 'live') this._stopScene(scene, true);
        // 快照要读舞台那张表，先自愈一次（协同的远程操作、广播回收、编译期补建变量都不发变量事件）
        this.syncStageVariables();

        const sb3 = require('../serialization/sb3');
        let snapshot = null;
        try {
            snapshot = sb3.serializeOneScene(runtime, scene);
        } catch (err) {
            // 快照失败还往下走就是把这个场景删掉。宁可不卸载。
            log.warn('SceneManager: 场景快照失败，放弃卸载', err);
            return false;
        }
        const targets = (scene.targets || []).slice();
        scene.json = JSON.stringify(snapshot.json);
        scene.targetIds = snapshot.targetIds;
        scene.extensionIds = snapshot.extensions;
        // 它自己那些私有变量跟着舞台一起走，值先记下来，重载 / 存盘时再放回去
        scene.sceneVarValues = this._snapshotSceneVars(scene.id);
        this._buildShadowIndex(scene, targets);

        targets.forEach(target => {
            if (target.isStage) {
                // 舞台的 deleteMonitors 按共享变量表删，会清掉**所有场景**的全局变量监视器
                runtime.requestRemoveMonitorByTargetId(target.id);
            } else {
                target.deleteMonitors();
            }
        });
        targets.forEach(target => this._disposeDormant(target));

        scene.targets = [];
        scene.layerOrder = [];
        scene.state = 'unloaded';
        scene.editingTargetId = null;
        // 卸载也让 liveCount 变了；pausedTotal 不清的话 scenes.pausedClock 会永远为真
        this._clearPauseState(scene);
        this._recountLive();
        runtime.clearCloneCounter(scene.id);
        if (runtime.library) {
            try {
                // _records 强引用 target 和场景记录，**不重建一个字节都释放不掉**；
                // invalidate 只是标脏 + 排一次微任务，这里要它当场换掉
                runtime.library.invalidate();
                runtime.library.flushNow();
            } catch (err) {
                // 重建失败只是没省下内存；场景已经卸完、快照也存住了，不该把异常抛给调用方
                log.warn('SceneManager: 资源库重建失败，内存暂时释放不掉', err);
            }
        }
        // 监视器缓存里存的是 target 对象引用，刚被 dispose 掉了
        runtime.monitorBlocks.resetCache();
        runtime.emit(MONITORS_UPDATE, runtime.getMonitorState());
        // 正等着切到这个场景：重新排一次加载，否则 stepPending 会切进一个空场景
        if (this._pending && this._pending.sceneId === scene.id) this._armPendingLoad(this._pending);
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 把所有闲着的场景卸掉：不是前台、不是入口、休眠着、而且一条线程都没有。
     * 在场（live）的场景不碰——它们正在跑，卸掉就是把用户的进度扔了。
     * @returns {number} 卸了几个
     */
    unloadIdleScenes () {
        const busy = new Set();
        this.runtime.threads.forEach(thread => {
            if (thread.status === Thread.STATUS_DONE) return;
            const sceneId = thread.target && thread.target.sceneId;
            if (sceneId && sceneId !== SHARED_SCENE_ID) busy.add(sceneId);
        });
        let count = 0;
        this.scenes.slice().forEach(scene => {
            if (scene.state !== 'dormant') return;
            if (scene.id === this.currentId || scene.id === this.entryId) return;
            // 用户正在编辑的那个场景不算闲着，哪怕它一条线程都没有
            if (scene.id === this.editingId) return;
            if (busy.has(scene.id)) return;
            try {
                if (this.unloadScene(scene.id)) count++;
            } catch (err) {
                log.warn('SceneManager: 卸载闲置场景失败', err);
            }
        });
        return count;
    }

    /**
     * 把一个卸载过的场景装回来。已经装着的直接 resolve（幂等）；正在装的返回**同一个** Promise
     * （重入会把同一份 JSON 反序列化两遍，多出来的那一批 target 谁都不认领）。
     * @param {string} idOrName 场景
     * @returns {Promise.<boolean>} 装好了 resolve true；找不到场景 resolve false
     */
    loadScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene) return Promise.resolve(false);
        if (scene.state !== 'unloaded' && scene.state !== 'loading') return Promise.resolve(true);
        if (scene.loadPromise) return scene.loadPromise;
        if (typeof scene.json !== 'string') {
            return Promise.reject(new Error('场景没有快照，装不回来'));
        }
        const prepare = this.prepareCollaborativeScene;
        const promise = prepare ? Promise.resolve()
            .then(() => prepare(scene.id))
            .then(() => {
                if (!this.scenes.includes(scene)) throw new Error('场景已随作品清空');
                return this._loadScene(scene);
            }) : this._loadScene(scene);
        scene.loadPromise = promise;
        const clear = () => {
            if (scene.loadPromise === promise) scene.loadPromise = null;
        };
        promise.then(clear, clear);
        return promise;
    }

    /**
     * 真正的重载。反序列化中间有 await，回来要检查作品还是不是同一份（换代守卫），
     * 不然这批 target 是照旧作品的共享变量表建的，新作品谁都不认识它们。
     * @param {Scene} scene 卸载态的场景记录
     * @returns {Promise.<boolean>} 装好了
     */
    async _loadScene (scene) {
        const runtime = this.runtime;
        const sb3 = require('../serialization/sb3');
        const scenesAtStart = this.scenes;
        const snapshot = JSON.parse(scene.json);
        const json = typeof this.exportUnloadedScene === 'function' ?
            this.exportUnloadedScene(scene, snapshot, sb3.serializeTarget, new Set()) : snapshot;
        const targetsJson = Array.isArray(json.targets) ? json.targets : [];
        const savedIds = typeof this.exportUnloadedScene === 'function' ?
            targetsJson.map(object => object.id) : (scene.targetIds || []);
        /*
         * 把卸载前的 target id 塞回 JSON：parseScratchObject 认 object.id，原样用它建 target。
         * 不还原的话面板布局、监视器、_watchedTargets 这些按 id 记住的东西回来全部指空。
         */
        targetsJson.forEach((object, index) => {
            if (object && typeof savedIds[index] === 'string' && savedIds[index]) object.id = savedIds[index];
        });
        // 资源钉进本地缓存：storage.load 在 builtinHelper 上命中，**零网络**
        this._pinAssets(scene);

        scene.state = 'loading';
        this._emitSceneStateUpdate();

        const stage = runtime.getTargetForStage() || this.entryStage();
        const sharedStageVariables = stage ? stage.variables : null;
        const extensions = {extensionIDs: new Set(), extensionURLs: new Map()};
        let targets = [];
        try {
            const result = await sb3.deserializeSceneTargets(
                targetsJson, runtime, null, extensions, {sharedStageVariables, sceneVarIds: this.sceneVarIds});
            targets = (result.targets || []).filter(t => t);
        } catch (err) {
            // 装不回来就退回卸载态：快照和资源都还在，作品内容一个字节都没丢，下次还能再试
            if (this.scenes === scenesAtStart && scene.state === 'loading') {
                scene.state = 'unloaded';
                this._emitSceneStateUpdate();
            }
            throw err;
        }
        if (this.scenes !== scenesAtStart || this.scenes.indexOf(scene) === -1) {
            targets.forEach(t => this._disposeDormant(t));
            throw new Error('场景已随作品清空');
        }
        if (scene.state !== 'loading') {
            // 等待期间被别人接手了（又卸了一次 / 装载路径重建了记录）
            targets.forEach(t => this._disposeDormant(t));
            throw new Error('场景加载已被取代');
        }
        if (!targets.some(t => t.isStage)) {
            targets.forEach(t => this._disposeDormant(t));
            scene.state = 'unloaded';
            this._emitSceneStateUpdate();
            throw new Error('场景必须包含一个舞台');
        }

        const rebuilt = this._makeScene(scene.id, scene.name, targets);
        scene.targets = rebuilt.targets;
        scene.layerOrder = rebuilt.layerOrder;
        scene.state = 'dormant';
        this._clearPauseState(scene);
        this._claimTargets(scene, scene.targets);
        // 与全局同名的局部变量改名为「角色名: 变量名」，和装载 / 新建场景一致
        targets.forEach(t => {
            if (!t.isStage) t.fixUpVariableReferences();
        });
        // 这个场景的舞台重新拿一份自己的变量表；它自己那些私有变量的值取卸载那一刻记下的那份
        this._forkSceneStage(scene, scene.sceneVarValues);
        this.syncStageVariables();
        (Array.isArray(json.monitors) ? json.monitors : []).forEach(monitorData => {
            try {
                sb3.deserializeMonitor(monitorData, runtime, targets, extensions);
            } catch (err) {
                log.warn('SceneManager: 重载场景的监视器失败，已跳过', err);
            }
        });
        // 装回来了，快照该扔了；影子索引也一样——现在 allOriginalTargets() 又扫得到它了
        scene.json = null;
        scene.targetIds = null;
        scene.assets = null;
        scene.extensionIds = null;
        scene.broadcastIds = null;
        scene.variableIds = null;
        scene.opcodes = null;
        scene.sceneVarValues = null;
        scene.summary = null;
        this._recountLive();
        await this._loadExtensions(extensions);
        // 等扩展期间可能换了作品；那时 disposeAll 已经把这批 target 释放过了
        if (this.scenes !== scenesAtStart || this.scenes.indexOf(scene) === -1) {
            throw new Error('场景已随作品清空');
        }
        if (runtime.library) runtime.library.invalidate();
        runtime.monitorBlocks.resetCache();
        runtime.emit(MONITORS_UPDATE, runtime.getMonitorState());
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 确保装载 + 等切换落地。switchTo 的同步返回值语义不能改（老调用点都在读它），
     * 要等切换真的完成的用这个。
     * @param {string} idOrName 目标场景
     * @param {{source?: string, fireHats?: boolean}} [options] 与 switchTo 相同
     * @returns {Promise.<boolean>} 是否会切换
     */
    switchToAsync (idOrName, options) {
        const scene = this.get(idOrName);
        if (!scene) return Promise.resolve(false);
        return this.loadScene(scene.id).then(() => this.switchTo(scene.id, options));
    }

    /**
     * 这个场景装载着吗（dormant / live 都算装载着）。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否装载着
     */
    isSceneLoaded (idOrName) {
        const scene = this.get(idOrName);
        return !!scene && scene.state !== 'unloaded' && scene.state !== 'loading';
    }

    /**
     * 把这个场景的 Asset 逐个塞进 storage 的本地缓存：重载时 deserializeCostume 因为 zip 为 null
     * 直接 resolve，字节改由 storage.load 取，本地命中就**永不碰网**。
     * 本会话新建、画板改过、还没上传的素材在服务器上根本不存在，走网络必然 404 变灰问号。
     * @param {Scene} scene 卸载态的场景
     */
    _pinAssets (scene) {
        const storage = this.runtime.storage;
        const helper = storage && storage.builtinHelper;
        if (!helper || !scene.assets) return;
        scene.assets.forEach(asset => {
            if (!asset || !asset.assetType || !asset.dataFormat || !asset.data) return;
            try {
                helper._store(asset.assetType, asset.dataFormat, asset.data, asset.assetId);
            } catch (err) {
                log.warn('SceneManager: 资源钉入本地缓存失败', err);
            }
        });
    }

    /**
     * 卸载那一刻一次算好的影子索引。卸载后 allOriginalTargets() 扫不到这个场景，而广播回收、
     * 扩展集合、变量冲突检查全靠那个扫描——不留一份，这个场景独用的广播、扩展、全局变量
     * 就会在下一次工作区更新时被当垃圾删掉。每次扫描现解析 JSON 太慢，所以一次算好存住。
     * @param {Scene} scene 场景记录
     * @param {Array.<RenderedTarget>} targets 还没 dispose 的 target
     */
    _buildShadowIndex (scene, targets) {
        const broadcastIds = new Set();
        const variableIds = new Set();
        const opcodes = new Set();
        const assets = new Map();
        const summaryTargets = [];
        const pin = item => {
            const asset = item && item.asset;
            if (!asset || !asset.assetId || !asset.dataFormat) return;
            // 只存引用，不复制字节
            assets.set(`${asset.assetId}.${asset.dataFormat}`, asset);
        };
        targets.forEach(target => {
            summaryTargets.push({id: target.id, name: target.getName(), isStage: !!target.isStage});
            const blocks = (target.blocks && target.blocks._blocks) || {};
            Object.keys(blocks).forEach(blockId => {
                const block = blocks[blockId];
                if (!block) return;
                if (typeof block.opcode === 'string') opcodes.add(block.opcode);
                const fields = block.fields || {};
                Object.keys(fields).forEach(name => {
                    const field = fields[name];
                    if (!field || typeof field.id !== 'string' || !field.id) return;
                    if (name === 'BROADCAST_OPTION') {
                        broadcastIds.add(field.id);
                    } else {
                        variableIds.add(field.id);
                    }
                });
            });
            const sprite = target.sprite;
            if (sprite) {
                (sprite.costumes || []).forEach(pin);
                (sprite.sounds || []).forEach(pin);
            }
        });
        scene.assets = assets;
        scene.broadcastIds = broadcastIds;
        scene.variableIds = variableIds;
        scene.opcodes = opcodes;
        scene.summary = {
            spriteCount: summaryTargets.filter(t => !t.isStage).length,
            targets: summaryTargets
        };
    }

    /**
     * 卸载过的场景在用的广播 id。广播回收（virtual-machine 的 emitWorkspaceUpdate）只认
     * allOriginalTargets()，看不到卸载的场景，不查这一份就会把它独用的广播删掉。
     * @returns {?Set.<string>} 一个卸载的场景都没有时是 null（热路径靠这一下短路）
     */
    unloadedBroadcastIds () {
        return this._collectShadow('broadcastIds');
    }

    /**
     * 卸载过的场景在用的 opcode。扩展的「还有人在用吗」检查靠它，不查就能把一个还在用的扩展删掉。
     * @returns {?Set.<string>} 没有卸载的场景时是 null
     */
    unloadedOpcodes () {
        return this._collectShadow('opcodes');
    }

    /**
     * @param {string} varId 变量 id
     * @returns {boolean} 有没有卸载过的场景在用它
     */
    isVariableUsedByUnloaded (varId) {
        const ids = this._collectShadow('variableIds');
        return ids !== null && ids.has(String(varId));
    }

    /**
     * 全局变量改名之后，把卸载场景快照里的 `sensing_of` 一起改掉。
     *
     * `sensing_of` 是**按名字**引用变量的（`fields.PROPERTY` 存的是变量名，不是 id），
     * 而 `Target.renameVariable` 只扫得到 allOriginalTargets()，卸载的场景不在里面。
     * 不补这一下，卸载 → 改名 → 重载回来，那些积木就指着一个不存在的变量名了。
     *
     * 这里改的是快照字符串本身（`scene.json`），判据与 `Blocks.updateSensingOfReference`
     * 逐条对齐，只是换成了 sb3 的紧凑形状：`fields.PROPERTY` 是 `[值]`，
     * `inputs.OBJECT` 是 `[1, 菜单积木 id]`（1 = block 与 shadow 是同一块，正好对应活着那条
     * `block === shadow` 的判断；插了别的积木进去是 `[3, …]`，两条都跳过）。
     *
     * **选的是「改掉」而不是「有卸载场景就禁止改名」**：卸载是为了省内存，不该顺带把改变量名
     * 这种日常操作也锁上；而且禁止的话得从 VM 一路把拒绝理由送回 Blockly 的改名对话框，
     * 那条路今天不存在。解析失败或没有命中就原样不动，绝不回写一份可能坏掉的快照。
     *
     * @param {string} oldName 旧变量名
     * @param {string} newName 新变量名
     * @param {string} targetName `sensing_of` 菜单里那个角色名（舞台是 '_stage_'）
     * @returns {number} 改掉了几块积木
     */
    renameSensingOfInUnloaded (oldName, newName, targetName) {
        let total = 0;
        this.scenes.forEach(scene => {
            if (scene.state !== 'unloaded' || typeof scene.json !== 'string') return;
            let json = null;
            try {
                json = JSON.parse(scene.json);
            } catch (err) {
                log.warn('SceneManager: 场景快照读不出来，sensing_of 改名跳过', err);
                return;
            }
            let changed = 0;
            (json.targets || []).forEach(target => {
                const blocks = target && target.blocks;
                if (!blocks) return;
                Object.keys(blocks).forEach(blockId => {
                    const block = blocks[blockId];
                    // 压缩过的基本类型积木序列化成数组；sensing_of 不在那一批里
                    if (!block || Array.isArray(block) || block.opcode !== 'sensing_of') return;
                    const property = block.fields && block.fields.PROPERTY;
                    if (!Array.isArray(property) || property[0] !== oldName) return;
                    const input = block.inputs && block.inputs.OBJECT;
                    if (!Array.isArray(input) || input[0] !== 1 || typeof input[1] !== 'string') return;
                    const menu = blocks[input[1]];
                    if (!menu || Array.isArray(menu)) return;
                    const object = menu.fields && menu.fields.OBJECT;
                    if (!Array.isArray(object) || object[0] !== targetName) return;
                    property[0] = newName;
                    changed++;
                });
            });
            if (changed === 0) return;
            try {
                scene.json = JSON.stringify(json);
                total += changed;
            } catch (err) {
                // 回写不了就当没改过：快照坏了这个场景就再也回不来
                log.warn('SceneManager: 场景快照写不回去，sensing_of 改名跳过', err);
            }
        });
        return total;
    }

    /**
     * 卸载过的场景钉住的 Asset。保存要靠它——serializeAssets 走 allOriginalTargets()，
     * 卸载的场景不在里面；今天能不丢文件全靠资源库孤儿条目那条旁路，而播放器模式下库是 disabled 的。
     * @returns {Array.<object>} Asset，按 md5ext 去重
     */
    unloadedAssets () {
        const out = new Map();
        this.scenes.forEach(scene => {
            if (!isSnapshotted(scene) || !scene.assets) return;
            scene.assets.forEach((asset, key) => {
                if (asset && !out.has(key)) out.set(key, asset);
            });
        });
        return Array.from(out.values());
    }

    /**
     * 哪些卸载过的场景用到了这个扩展。扩展替换会就地改写活 target 的 opcode，而卸载场景的
     * 快照 JSON 改不到，改完那个场景一重载就全是未知积木。
     * @param {string} extensionId 扩展 id
     * @returns {Array.<string>} 场景名
     */
    unloadedScenesUsingExtension (extensionId) {
        const prefix = `${extensionId}_`;
        return this.scenes
            .filter(scene => isSnapshotted(scene) && scene.opcodes &&
                Array.from(scene.opcodes).some(op => op.indexOf(prefix) === 0))
            .map(scene => scene.name);
    }

    /**
     * @param {string} key 影子索引字段名
     * @returns {?Set.<string>} 各卸载场景那一份的并集；一个都没有时 null
     */
    _collectShadow (key) {
        let out = null;
        this.scenes.forEach(scene => {
            if (!isSnapshotted(scene) || !scene[key]) return;
            if (out === null) out = new Set();
            scene[key].forEach(id => out.add(id));
        });
        return out;
    }

    /**
     * 每个场景的运行状态。对外那六种字符串（未加载/加载中/休眠/已暂停/运行中/就绪）由扩展去翻译，
     * 这一层只给机器可读的 state + paused + threadCount。
     * @returns {Array.<object>} 状态表
     */
    states () {
        const runtime = this.runtime;
        const threadCount = new Map();
        runtime.threads.forEach(thread => {
            /*
             * 停一个场景只是把它的线程置成 STATUS_DONE，真正从 runtime.threads 里摘掉要等下一帧。
             * 不滤掉的话 stopScene 之后立刻读状态，界面上会闪一下「休眠 · 3 条线程」。
             */
            if (thread.status === Thread.STATUS_DONE) return;
            /*
             * 监视器线程不算「这个场景在跑」——判据与 runtime._nonMonitorThreadCount 那条一致。
             * 一个会 yield 的监视器报告器足以让卡片永远停在「运行中」。
             */
            if (thread.updateMonitor) return;
            const sceneId = thread.target && thread.target.sceneId;
            // 跨场景角色的线程不计入任何场景：它是全局单例，不受单场景的运行控制
            if (!sceneId || sceneId === SHARED_SCENE_ID) return;
            threadCount.set(sceneId, (threadCount.get(sceneId) || 0) + 1);
        });
        return this.scenes.map(scene => ({
            id: scene.id,
            name: scene.name,
            state: scene.state,
            paused: Boolean(scene.paused),
            foreground: scene.id === this.currentId,
            editing: scene.id === this.editingId,
            receivesInput: scene.id === this.currentId || Boolean(scene.receivesInput),
            threadCount: threadCount.get(scene.id) || 0,
            cloneCount: runtime.cloneCountForScene(scene.id),
            spriteCount: this._targetsOf(scene).filter(t => !t.isStage).length
        }));
    }

    /**
     * 在场场景数与暂停名单。liveCount <= 1 时执行期场景上下文与输入定域都是空操作，
     * 单场景作品因此零开销，所以每次进出场、每次暂停都要重算。
     */
    _recountLive () {
        let live = 0;
        let paused = null;
        this.scenes.forEach(scene => {
            if (scene.state !== 'live') return;
            live++;
            if (scene.paused) {
                if (paused === null) paused = new Set();
                paused.add(scene.id);
            }
        });
        this.liveCount = live === 0 ? 1 : live;
        this._pausedIds = paused;
        // pausedTotal 在恢复时才累加，而恢复之后那个场景的时钟要一直比作品时钟慢这么多，
        // 所以这里看的是「暂停过」而不是「正暂停着」。休眠 / 停掉的场景 pausedTotal 已清零。
        this.pausedClock = this.scenes.some(scene => scene.pausedTotal > 0);
    }

    /**
     * 把活动场景的 target 摘下来休眠。两边都在的跨场景角色原地不动：不 detach、不停线程、
     * 克隆体也留着，drawable 一次都不重建。
     * @param {?Scene} scene 活动场景的记录
     * @param {?string} toId 目标场景 id
     */
    _parkActiveScene (scene, toId) {
        const runtime = this.runtime;
        this._rememberEditingTarget();
        const staying = this._stayingShared(toId);
        const stays = t => staying.has(t.isOriginal ? t : t.sprite.clones[0]);
        this._captureSharedLayerOrder();
        // 跨场景角色不属于任何场景记录，_stopScene 管不到它们：名单里没有新场景的要在这里离场
        const leaving = runtime.targets.filter(t =>
            this.isSharedTarget(t.isOriginal ? t : t.sprite.clones[0]) && !stays(t));
        leaving.filter(t => !t.isOriginal).forEach(t => runtime.disposeTarget(t));
        const leavingOriginals = leaving.filter(t => t.isOriginal);
        leavingOriginals.forEach(t => runtime.stopForTarget(t));
        // 场景自己那一批：停线程、删克隆、静音、清气泡，然后离场
        if (scene) this._stopScene(scene, true);
        runtime.targets = runtime.targets.filter(t => leaving.indexOf(t) === -1);
        runtime.executableTargets = runtime.executableTargets.filter(t => leaving.indexOf(t) === -1);
        leavingOriginals.forEach(t => t.detachFromStage());
    }

    /**
     * 重新进入当前场景：克隆体删除，线程、正在播放的声音和说话气泡都停掉；位置、造型、变量、特效保留。
     * 只作用在前台场景和在场的跨场景角色上（重开本场景一直是连它们一起重来的），后台场景不受影响。
     */
    _resetActiveScene () {
        const runtime = this.runtime;
        const scene = this.current();
        const isShared = t => this.isSharedTarget(t.isOriginal ? t : t.sprite.clones[0]);
        const mine = scene ? this._pickScene(runtime.targets, scene, false) : [];
        const involved = mine.concat(runtime.targets.filter(t => isShared(t)));
        // 克隆体走 disposeTarget 会发 targetWasRemoved，外观扩展据此收掉它们的气泡
        involved.filter(t => !t.isOriginal).forEach(t => runtime.disposeTarget(t));
        const sound = runtime.ext_scratch3_sound;
        const looks = runtime.ext_scratch3_looks;
        involved.filter(t => runtime.targets.indexOf(t) !== -1).forEach(target => {
            runtime.stopForTarget(target);
            // 气泡是独立的 drawable，线程停了它不会自己消失；切换会清气泡，重开也一样
            if (looks && looks._onTargetWillExit) {
                if (looks._getBubbleState) looks._getBubbleState(target).text = '';
                looks._onTargetWillExit(target);
            }
            if (sound && sound._stopAllSoundsForTarget) {
                sound._stopAllSoundsForTarget(target);
            } else if (target.sprite && target.sprite.soundBank) {
                target.sprite.soundBank.stopAllSounds(target);
            }
        });
        // 地图跟着重来：「重新开始本场景」之后，运行中改过的格子回到画好的样子
        if (runtime.tilemaps && typeof runtime.tilemaps.resetScene === 'function') {
            runtime.tilemaps.resetScene(involved.filter(t => t.isOriginal && runtime.targets.indexOf(t) !== -1));
        }
        if (scene) {
            runtime.clearCloneCounter(scene.id);
            this._clearPauseState(scene);
            this._recountLive();
        }
    }

    /**
     * 把当前编辑目标记在**它自己那个场景**名下（不是记在正在离开的场景上）。
     * 编辑场景与前台分家之后，离开的场景与正在编辑的场景经常不是同一个。
     */
    _rememberEditingTarget () {
        const target = this.runtime._editingTarget;
        if (!target) return;
        const scene = this.sceneOf(target);
        if (scene) scene.editingTargetId = target.id;
    }

    /**
     * 选出编辑场景的编辑目标：上次离开时的那个，否则第一个角色，否则舞台。
     * 停在同一个场景时编辑目标不动。
     *
     * **按场景自己那一批 target 挑，不是按 runtime.targets**：编辑场景可以是休眠的，
     * 它的 target 不在 runtime.targets 里，可积木、造型、声音都在 target 上，编辑不需要它在场。
     * @param {Scene} scene 编辑场景
     * @param {boolean} sceneChanged 是否真的换了场景
     */
    _restoreEditingTarget (scene, sceneChanged) {
        const runtime = this.runtime;
        const editing = runtime._editingTarget;
        // 正在编辑一个留场的跨场景角色：它没走，工作区就不该被换掉
        if (editing && this.isSharedTarget(editing) && runtime.targets.indexOf(editing) !== -1) return;
        const targets = this._targetsOf(scene);
        if (targets.length === 0) return;
        if (!sceneChanged && editing && targets.indexOf(editing) !== -1) return;
        let target = null;
        if (scene.editingTargetId) {
            target = targets.find(t => t.isOriginal && t.id === scene.editingTargetId) || null;
        }
        if (!target) target = targets.find(t => t.isOriginal && !t.isStage) || null;
        if (!target) target = targets.find(t => t.isStage) || null;
        if (!target) return;
        if (this.editingTargetHook) {
            this.editingTargetHook(target);
        } else {
            runtime.setEditingTarget(target);
        }
    }

    /**
     * 切完场景之后，编辑场景要不要跟着动。
     *
     * **积木（source 'script'）、绿旗、红旗一律不跟**——那正是用户抱怨的行为：作品一跑起来
     * 一秒切好几次场景，跟着动就等于没法编辑。用户在编辑器里明确要去那儿（'editor'）才跟，
     * 装载作品（'load'）也跟（那是一份全新的作品）。
     *
     * 编辑场景已经不在了（被删、被卸载）时无条件跟过去，否则编辑器指着一份空的。
     * @param {Scene} toScene 新的前台场景
     * @param {boolean} sceneChanged 前台是否真的换了
     * @param {string} source 切换来源
     */
    _syncEditingScene (toScene, sceneChanged, source) {
        const editing = this.editingId === null ? null : this._byId(this.editingId);
        const stale = !editing || editing.state === 'unloaded' || editing.state === 'loading';
        if (!stale && source !== 'editor' && source !== 'load') {
            // 编辑场景原地不动。它可能刚被收回休眠，编辑目标还指着它的 target，工作区照旧。
            return;
        }
        this.editingId = toScene.id;
        this._restoreEditingTarget(toScene, sceneChanged || stale);
    }

    /**
     * 换编辑场景。**只给用户在编辑器里的动作用**（面板「切换到此场景」的编辑那一半、
     * 顶栏胶囊、「跟过去」）；舞台在演哪个场景一点不动。
     * @param {string} idOrName 场景
     * @returns {boolean} 是否换了
     */
    setEditingScene (idOrName) {
        const scene = this.get(idOrName);
        if (!scene) return false;
        if (scene.state === 'unloaded' || scene.state === 'loading') {
            throw new Error('场景还没加载，先加载它再编辑');
        }
        if (scene.id === this.editingId) return false;
        this._rememberEditingTarget();
        this.editingId = scene.id;
        this._restoreEditingTarget(scene, true);
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 「跟到舞台正在演的那个」：把编辑场景对齐前台。
     * @returns {boolean} 是否动了
     */
    followStage () {
        if (this.currentId === null || this.currentId === this.editingId) return false;
        return this.setEditingScene(this.currentId);
    }

    /**
     * 进入场景后的 hat：「当场景开始」「当从场景 X 进入本场景」，然后派发排队的广播。
     */
    _fireEnterHats () {
        const runtime = this.runtime;
        // 定域到前台场景自己：多个场景同时在场时不定域就会打到别人的脚本上
        const sceneId = this.currentId;
        // 地图上摆的角色（标记带角色名的）：这个场景开始了，摆出来。实际在这一帧的脚本跑完之后才出克隆体
        if (runtime.tilemaps && typeof runtime.tilemaps.placeScene === 'function') runtime.tilemaps.placeScene(sceneId);
        runtime.startHats(SCENE_STARTED_HAT, null, null, null, sceneId);
        // 带参数那块跟着一起起；参数就是这次切换带过去的那一份（_performSwitch 已经落进 this.params）
        this._fireStartedWithParams(sceneId, this.params);
        // 谓词 hat：不传字段，由扩展函数比较 previousId。
        runtime.startHats('gandiScene_whenEnteredFrom', null, null, null, sceneId);
        this._fireQueuedBroadcasts(sceneId);
    }

    /**
     * 后台起一个场景时的 hat：发「当场景开始」（带参数与不带参数两块）和排队的广播。
     * 不发「当从场景 X 进入」——那是切换语义，后台启动不是从谁那里进来的。
     * @param {string} sceneId 场景 id
     */
    _fireStartHats (sceneId, options) {
        if (this.runtime.tilemaps && typeof this.runtime.tilemaps.placeScene === 'function') {
            this.runtime.tilemaps.placeScene(sceneId);
        }
        /*
         * 「像点了绿旗一样启动」：被拉起来的场景多半是单独做好的一个完整作品（导入的整部游戏），
         * 它的脚本全挂在「当绿旗被点击」上，只发「当场景开始」它一动不动。只在这个场景里发，
         * 别的场景收不到；入口场景那次真绿旗不走这里。
         */
        if (options && options.greenFlag) {
            this.runtime.startHats('event_whenflagclicked', null, null, null, sceneId);
        }
        this.runtime.startHats(SCENE_STARTED_HAT, null, null, null, sceneId);
        // 后台起来的场景不是从谁那儿切过来的，没有随行参数，给一个空对象
        this._fireStartedWithParams(sceneId, null);
        this._fireQueuedBroadcasts(sceneId);
    }

    /**
     * 起「当场景开始，带参数」。它与不带参数那块**永远同进同出**：从前这块是扩展自己监听
     * SCENE_SWITCHED / SCENE_STATE_UPDATE 补出来的，扩展看不到 fireHats，只能拿 source 和
     * 「作品在不在跑」去猜，两块 hat 的触发条件与时序因此对不齐。
     * @param {?string} sceneId 场景 id
     * @param {?object} params 随行参数
     */
    _fireStartedWithParams (sceneId, params) {
        this.runtime.startHatsWithParams(
            SCENE_STARTED_PARAM_HAT,
            {parameters: {[SCENE_HAT_PARAMS_KEY]: JSON.stringify(params || {})}},
            null,
            sceneId
        );
        /*
         * 具名参数那块：同一处发出，所以两块 hat 与不带参数那块**永远同进同出**。
         *
         * 传的是随行参数本身，一个键一个椭圆。`startHats` 只读它、不改它，但它就是
         * `this.params`，别的地方还要用，所以还是复制一份再交出去。
         */
        this.runtime.startHatsWithParams(
            SCENE_STARTED_NAMED_HAT,
            {parameters: Object.assign({}, params)},
            null,
            sceneId
        );
    }

    /**
     * 派发等这个场景开始时才送到的广播。
     * @param {?string} sceneId 场景 id
     */
    _fireQueuedBroadcasts (sceneId) {
        const queued = this._queuedBroadcasts.get(sceneId);
        if (!queued) return;
        this._queuedBroadcasts.delete(sceneId);
        // startHats 会就地大写字段值，每次都要新建对象。
        queued.forEach(name =>
            this.runtime.startHats('event_whenbroadcastreceived', {BROADCAST_OPTION: name}, null, null, sceneId));
    }

    /**
     * 红旗 / 绿旗 / 「停止全部」：放弃待执行的切换、随行参数和排队广播，留在当前场景。
     */
    _onStopAll () {
        this._pending = null;
        this.pendingParams = {};
        this._queuedBroadcasts.clear();
        // 积木搬过的角色搬回原处：绿旗也走这里（greenFlag 先 stopAll），再切到入口场景
        this._restoreScriptMoves();
        // 一条线程都不剩了，谁也不该还挂着「已暂停」——下一次绿旗要能直接跑起来
        this.scenes.forEach(scene => this._clearPauseState(scene));
        this._recountLive();
    }

    // ------------------------------------------------------------------
    // 参数与广播
    // ------------------------------------------------------------------

    /**
     * @param {string} key 参数名
     * @param {*} value 参数值，随下次切换带过去
     */
    setParam (key, value) {
        this.pendingParams[String(key)] = value;
    }

    /**
     * @param {string} key 参数名
     * @returns {*} 当前场景收到的参数，没有则 ''
     */
    getParam (key) {
        const name = String(key);
        return Object.prototype.hasOwnProperty.call(this.params, name) ? this.params[name] : '';
    }

    /**
     * @param {string} key 参数名
     * @returns {boolean} 当前场景是否收到了这个参数
     */
    hasParam (key) {
        return Object.prototype.hasOwnProperty.call(this.params, String(key));
    }

    /**
     * @returns {Object.<string, *>} 当前场景收到的全部参数（浅拷贝）
     */
    getParams () {
        return Object.assign({}, this.params);
    }

    /**
     * 清空待传的参数。
     */
    clearPendingParams () {
        this.pendingParams = {};
    }

    /**
     * 给休眠场景排一条广播，它下次开始后派发。同名只排一次。
     * @param {string} sceneId 目标场景 id
     * @param {string} message 消息名
     */
    queueBroadcast (sceneId, message) {
        let queue = this._queuedBroadcasts.get(sceneId);
        if (!queue) {
            queue = new Set();
            this._queuedBroadcasts.set(sceneId, queue);
        }
        queue.add(String(message));
    }

    /**
     * 广播给某个场景：是当前场景就立刻派发，否则排队。
     * 从积木函数里调用请改用 util.startHats 做「立刻派发」那一半，它会保住调用者的线程上下文；
     * 本方法给运行时侧用。
     * @param {string} idOrName 目标场景
     * @param {string} message 消息名
     * @returns {Array.<Thread>} 立刻启动的线程（排队时为空）
     */
    broadcastTo (idOrName, message) {
        const scene = this.get(idOrName);
        if (!scene) return [];
        const name = String(message);
        // 在场的场景（前台或后台）现在就收得到。v1 里「不是当前场景」等于「不在场上」，所以只能排队；
        // v2 里后台 live 的场景正跑着，把消息压到下次上场才送 = 消息丢了、而且下次上场还会诈尸一条。
        if (scene.state === 'live') {
            return this.runtime.startHats(
                'event_whenbroadcastreceived', {BROADCAST_OPTION: name}, null, null, scene.id) || [];
        }
        this.queueBroadcast(scene.id, name);
        return [];
    }

    /**
     * 广播给所有场景：在场的（前台与后台）立刻派发，休眠 / 未加载的排队等上场。
     * @param {string} message 消息名
     * @returns {Array.<Thread>} 当前场景立刻启动的线程
     */
    broadcastAll (message) {
        const name = String(message);
        const threads = this.broadcastTo(this.currentId, name);
        // 每个场景各走一遍 broadcastTo：在场的立刻收到，休眠 / 未加载的照旧排队等上场
        this.scenes.forEach(scene => {
            if (scene.id !== this.currentId) this.broadcastTo(scene.id, name);
        });
        return threads;
    }

    /**
     * 预加载 = 确保装载 + 等这个场景的资源解码完。卸载过的场景在这里装回来（反序列化本身就等
     * 造型光栅化与音频解码），装载着但走了非阻塞装载的，再等一次那条全局队列。
     * @param {string} idOrName 场景
     * @returns {Promise} 场景就绪、找不到场景或超时都 resolve；装载失败会 reject
     */
    preload (idOrName) {
        const scene = this.get(idOrName);
        if (!scene) return Promise.resolve();
        return this.loadScene(scene.id).then(() => this._awaitAssetQueue(scene));
    }

    /**
     * 非阻塞装载窗口里造型先拿的是 0 字节占位，真字节排在全局队列里按帧补。等它跑完。
     * @param {Scene} scene 场景
     * @returns {Promise} 就绪或超时
     */
    _awaitAssetQueue (scene) {
        if (this.isSceneReady(scene.id)) return Promise.resolve();
        const runtime = this.runtime;
        // 队列已经跑完还没就绪（比如没有渲染器），再等也不会有事件来。
        if (!runtime.asyncLoadingProjectAssets) return Promise.resolve();
        return new Promise(resolve => {
            let timer = null;
            const finish = () => {
                runtime.removeListener(PROJECT_ASSETS_ASYNC_LOAD_DONE, finish);
                clearTimeout(timer);
                resolve();
            };
            timer = setTimeout(finish, PRELOAD_TIMEOUT_MS);
            runtime.on(PROJECT_ASSETS_ASYNC_LOAD_DONE, finish);
        });
    }

    // ------------------------------------------------------------------
    // 增删改
    // ------------------------------------------------------------------

    /**
     * 新建一个休眠场景，不切换。
     * @param {string} name 场景名（重名自动加后缀）
     * @param {Array.<object>} targetsJson sb3 target 对象数组，必须含一个舞台
     * @param {?JSZip} optZip 从 sb3 文件导入时的那个 zip：造型和声音要从里面取，
     *     不给的话反序列化只能按 md5 去 storage 里找 —— 外来文件的资源不在那儿。
     * @returns {Promise.<string>} 新场景 id
     */
    async add (name, targetsJson, optZip, opts) {
        const runtime = this.runtime;
        this._ensureBaseline();
        // sb3 在模块顶层 require runtime，而 runtime require 本文件：只能在这里惰性加载。
        const sb3 = require('../serialization/sb3');
        // 全局变量以前台舞台那张表为准（编辑器建变量、fixUpVariableReferences 用的都是它），
        // 新场景舞台上的同名变量按 mergeStageVariablesIntoShared 并进这张表
        const stage = runtime.getTargetForStage() || this.entryStage();
        const sharedStageVariables = stage ? stage.variables : null;
        const extensions = {extensionIDs: new Set(), extensionURLs: new Map()};
        // disposeAll / initAfterLoad 都会换掉整个数组：等待期间换了作品，靠它认出来
        const scenesAtStart = this.scenes;
        /*
         * sb3 现在写角色 id（协作要它不变），于是"照着现有舞台建新场景"传进来的 JSON 带着
         * 那个舞台的 id。作品里已经有的 id 一律不用，让反序列化各造一个新的 —— 同一个 id
         * 出现在两个场景里，按 id 找角色就找错人了。
         */
        const inUse = new Set(this.allOriginalTargets().map(t => t.id));
        targetsJson = (targetsJson || []).map(obj => {
            if (obj && typeof obj.id === 'string' && inUse.has(obj.id)) {
                const copy = Object.assign({}, obj);
                delete copy.id;
                return copy;
            }
            return obj;
        });
        /*
         * 先装扩展、再建角色，和打开作品一个顺序。扩展常在构造时给已有角色装状态、之后只听 targetWasCreated
         * （「角色拉伸」就是：没装上的角色拉伸是 undefined，它的克隆体缩放成 NaN、整个画不出来）。
         * 反过来做的话，角色建好时扩展还没来，事件没人听；扩展来了只看 runtime.targets，休眠的新场景不在里面。
         */
        const early = {extensionIDs: new Set(), extensionURLs: new Map()};
        targetsJson.forEach(obj => {
            if (!obj || typeof obj !== 'object' || !obj.blocks || typeof obj.blocks !== 'object') return;
            Object.values(obj.blocks).forEach(block => {
                if (!block || typeof block.opcode !== 'string') return;
                const extensionId = sb3.getExtensionIdForOpcode(block.opcode);
                if (extensionId) early.extensionIDs.add(extensionId);
            });
        });
        if (early.extensionIDs.size !== 0) {
            await this._loadExtensions(early);
            if (this.scenes !== scenesAtStart) throw new Error('场景已随作品清空');
        }
        const result = await sb3.deserializeSceneTargets(targetsJson, runtime, optZip || null, extensions,
            {sharedStageVariables, sceneVarIds: this.sceneVarIds});
        const targets = (result.targets || []).filter(t => t);
        if (this.scenes !== scenesAtStart) {
            // 这批 target 是照旧作品的共享变量表建的，新作品谁都不认识它们，只能就地释放
            targets.forEach(t => this._disposeDormant(t));
            throw new Error('场景已随作品清空');
        }
        if (!targets.some(t => t.isStage)) {
            targets.forEach(t => t.dispose());
            throw new Error('场景必须包含一个舞台');
        }
        // 协作：别处建的场景按原 id 建出来，两边说的是同一个场景
        const wantId = opts && typeof opts.id === 'string' && !this._byId(opts.id) ? opts.id : uid();
        const scene = this._makeScene(wantId, this._freeName(name), targets);
        this._claimTargets(scene, targets);
        // 与全局同名的局部变量改名为「角色名: 变量名」，和导入角色一致；需要活动舞台持有共享变量表。
        targets.forEach(t => {
            if (!t.isStage) t.fixUpVariableReferences();
        });
        // 先登记再等扩展：deserializeSceneTargets 已把这个场景的广播并进共享表，
        // 等待期间若有工作区更新做广播回收，看不到这个场景就会把它们当垃圾删掉。
        this.scenes.push(scene);
        /*
         * 导入的作品里的模块角色（`#modules/` 开头，装着全局自制积木）是跨场景角色，要收进 shared。
         * 漏了的话它留在这个场景的记录里，场景一进场就被当成跨场景角色拿出来、却哪张表都不在：
         * 运行时还在，存盘哪儿都不写，下次打开就没了（导入的 PVZ 靠它摆按钮，按钮全偏）。
         */
        this._adoptImportedModules(scene);
        /*
         * 新场景的舞台先拆出属于自己的一张表，再把刚并进来的全局变量铺到每个场景的表上。
         * 新场景**不继承**别的场景的私有变量（那正是「仅本场景」的意思）；只有它自己那份
         * 舞台 JSON 里带着的才归它 —— 从快照重载一个卸载过的场景走的就是这条。
         */
        this._forkSceneStage(scene, ownSceneVars(result));
        this.syncStageVariables();
        await this._loadExtensions(extensions);
        // 等待期间换了作品的话记录已经没了，target 也已由 disposeAll 释放
        if (this.scenes.indexOf(scene) === -1) throw new Error('场景已随作品清空');
        this._afterEdit(true);
        return scene.id;
    }

    /**
     * 复制场景，副本插在源场景之后，不切换。
     * 不走 RenderedTarget.duplicate()：它会随机化位置、丢掉 isStage，还会给舞台的共享变量重编 id。
     * @param {string} id 源场景
     * @returns {Promise.<string>} 副本 id
     */
    async duplicate (id, opts) {
        this._ensureBaseline();
        const source = this.get(id);
        if (!source) throw new Error('找不到要复制的场景');
        // 卸载态的 targets 是空的，照着复制会得到一个没有舞台的场景，存盘时那个场景直接消失
        if (source.state === 'unloaded' || source.state === 'loading') {
            throw new Error('还没加载的场景不能复制，先加载它');
        }
        const targets = this._targetsOf(source).slice();
        const layerOrder = this._layerOf(source).slice();
        const copies = await Promise.all(targets.map(t => this._cloneTarget(t)));
        // 等待期间源场景被删了或换了作品（disposeAll 清空列表）：副本谁都不认识，只能就地释放
        const index = this.scenes.indexOf(source);
        if (index === -1) {
            copies.forEach(c => this._disposeDormant(c));
            throw new Error('要复制的场景已经不存在');
        }
        const copyOf = new Map();
        targets.forEach((t, i) => copyOf.set(t, copies[i]));
        const newLayer = layerOrder.map(t => copyOf.get(t)).filter(t => t);
        const scene = initRunState({
            id: (opts && typeof opts.id === 'string' && !this._byId(opts.id)) ? opts.id : uid(),
            name: StringUtil.unusedName(source.name, this.scenes.map(s => s.name)),
            targets: copies,
            layerOrder: this._withStageFirst(copies, newLayer),
            editingTargetId: null
        }, 'dormant');
        this.scenes.splice(index + 1, 0, scene);
        this._claimTargets(scene, copies);
        // 在原场景名单里的跨场景角色，副本里也该出现
        this.shared.forEach(target => {
            const set = target.sprite ? target.sprite.sceneSet : null;
            if (set && set !== '*' && set.has(source.id)) set.add(scene.id);
        });
        // 副本持有源场景那些私有变量的**副本**（同一个 id、各自的实例），初值 = 源场景此刻的值
        this._forkSceneStage(scene, this._snapshotSceneVars(source.id));
        this._afterEdit(true);
        return scene.id;
    }

    /**
     * 删除场景。作品会先停下来；引用它的场景积木改成显示它的名字（变成可读的空操作）。
     * @param {string} id 场景 id
     * @returns {boolean} 是否删除了
     */
    remove (id) {
        const scene = this.get(id);
        if (!scene) return false;
        if (this.scenes.length <= 1) throw new Error('至少要保留一个场景');
        if (this._switching) throw new Error('正在切换场景，稍后再删除');
        const runtime = this.runtime;
        runtime.stopAll();
        this._replaceSceneMenuValues(scene.id, scene.name);
        if (scene.id === this.currentId) {
            const index = this.scenes.indexOf(scene);
            const neighbour = this.scenes[index + 1] || this.scenes[index - 1];
            const fallbackId = (this.entryId !== scene.id && this._byId(this.entryId)) ? this.entryId : neighbour.id;
            // 切过去是同步的，目标必须已经装载着；空场景一切过去就没有舞台，之后处处出问题
            const fallback = this._byId(fallbackId);
            if (!fallback || fallback.state === 'unloaded' || fallback.state === 'loading') {
                throw new Error('要切过去的场景还没加载，先加载它再删除');
            }
            this._pending = null;
            this._performSwitch(fallbackId, 'editor');
        }
        if (this.entryId === scene.id) {
            const remaining = this.scenes.find(s => s !== scene);
            this.entryId = remaining ? remaining.id : null;
        }
        // 删的正好是用户在编辑的那个（它可以不是前台）：编辑跟到前台去，不然编辑器指着一份空的
        if (scene.id === this.editingId && this.currentId !== null && this.currentId !== scene.id) {
            this.editingId = this.currentId;
            this._restoreEditingTarget(this._byId(this.currentId), true);
        }
        // 在后台跑着的场景：先停下来收回休眠，不然 scene.targets 还是 null，下面一个都释放不掉
        if (scene.state === 'live' && scene.id !== this.currentId) this._stopScene(scene, true);
        const targets = scene.targets || [];
        targets.forEach(target => {
            if (target.isStage) {
                // 舞台的 deleteMonitors 会按共享变量表删掉所有全局变量监视器，绝不能调。
                runtime.requestRemoveMonitorByTargetId(target.id);
            } else {
                target.deleteMonitors();
            }
        });
        targets.forEach(target => this._disposeDormant(target));
        scene.targets = null;
        scene.layerOrder = null;
        // 卸载态的场景没有 target 可释放，但快照与钉住的 Asset 要跟着走
        scene.json = null;
        scene.assets = null;
        scene.loadPromise = null;
        this.scenes.splice(this.scenes.indexOf(scene), 1);
        if (this.previousId === scene.id) this.previousId = null;
        this._queuedBroadcasts.delete(scene.id);
        // 计数泄漏会让同名场景重新加载后一进来就「克隆已满」
        this.runtime.clearCloneCounter(scene.id);
        this._forgetSceneFromSceneSets(scene.id);
        // 只属于这个场景的私有变量跟着它走了；没有别的场景持有的 id 不再算场景变量
        this._pruneSceneVars();
        if (this._pending && this._pending.sceneId === scene.id) this._pending = null;
        this._afterEdit(true);
        return true;
    }

    /**
     * @param {string} id 场景 id
     * @param {string} name 新名字
     * @returns {boolean} 是否改了
     */
    rename (id, name) {
        const scene = this.get(id);
        if (!scene) throw new Error('找不到场景');
        const trimmed = typeof name === 'string' ? name.trim() : '';
        if (!trimmed) throw new Error('场景名不能为空');
        if (trimmed === scene.name) return false;
        if (this.scenes.some(s => s !== scene && s.name === trimmed)) {
            throw new Error(`已经有叫「${trimmed}」的场景了`);
        }
        scene.name = trimmed;
        this._afterEdit(true);
        return true;
    }

    /**
     * @param {string} id 场景 id
     * @returns {boolean} 是否改了
     */
    setEntry (id) {
        const scene = this.get(id);
        if (!scene || scene.id === this.entryId) return false;
        // 入口场景写的是顶层 targets / monitors 与共享的全局变量表，快照里没有这些；
        // 让一个卸载的场景当入口，存出去的作品顶层就是空的
        if (scene.state === 'unloaded' || scene.state === 'loading') {
            throw new Error('还没加载的场景不能设为入口场景');
        }
        this.entryId = scene.id;
        this._afterEdit(false);
        return true;
    }

    /**
     * 用一批新的 target 换掉某个场景的内容。
     *
     * 不在原地替换 target，而是**先按新建走一遍完整的 add**，再把新场景挪到旧场景的位置、
     * 接过它的名字和入口身份，最后删掉旧的。理由是 add 那条路已经把最难的几件事都办妥了：
     * 变量表合并、局部变量改名、广播回收、扩展加载、以及「等待期间作品被换掉」的兜底。
     * 在原地拆装 target 等于把这些再写一遍，而且每一处都得再验一次。
     *
     * 旧场景正在画面上时，先把画面切到新的那个再删 —— 否则 remove 会去删一个「当前场景」。
     * @param {string} id 要被替换的场景
     * @param {Array.<object>} targetsJson 新内容（sb3 target 数组，必须含一个舞台）
     * @param {?JSZip} optZip 从 sb3 文件来的话，那个 zip
     * @returns {Promise.<string>} 新场景 id
     */
    async replaceWith (id, targetsJson, optZip) {
        const old = this.get(id);
        if (!old) throw new Error('找不到要替换的场景');
        if (this.scenes.length === 0) throw new Error('还没有场景');
        const oldName = old.name;
        const oldIndex = this.scenes.indexOf(old);
        const wasEntry = this.entryId === old.id;
        const wasCurrent = this.currentId === old.id;

        // 先用一个临时名字建，免得和旧场景重名被自动加后缀
        const tempName = this._freeName(`${oldName} (导入中)`);
        const newId = await this.add(tempName, targetsJson, optZip);
        const fresh = this.get(newId);
        if (!fresh) throw new Error('导入的场景已经不在了');

        // 旧场景还在画面上：先把画面交给新的，再删旧的
        if (wasCurrent) {
            await this.switchToAsync(newId, {source: 'replace'});
        }
        if (wasEntry) {
            // setEntry 拒绝没加载的场景，而 add 出来的一定是 dormant/live，这里安全
            this.entryId = fresh.id;
        }
        // 删旧的之前先把入口挪走，否则 remove 会拒绝删入口场景
        this.remove(old.id);
        this.rename(fresh.id, oldName);
        const target = Math.min(oldIndex, this.scenes.length - 1);
        if (target >= 0) this.reorder(fresh.id, target);
        this._afterEdit(true);
        return fresh.id;
    }

    /**
     * @param {string} id 场景 id
     * @param {number} newIndex 新位置
     * @returns {boolean} 是否移动了
     */
    reorder (id, newIndex) {
        const scene = this.get(id);
        if (!scene) return false;
        const from = this.scenes.indexOf(scene);
        const wanted = Math.round(Number(newIndex)) || 0;
        const to = Math.max(0, Math.min(this.scenes.length - 1, wanted));
        if (from === to) return false;
        this.scenes.splice(from, 1);
        this.scenes.splice(to, 0, scene);
        this._afterEdit(true);
        return true;
    }

    /**
     * 把角色复制到另一个场景（也可以是本场景）。
     * @param {string} targetId 源角色，任一场景
     * @param {string} sceneId 目标场景
     * @returns {Promise.<string>} 新角色 id
     */
    async copySpriteToScene (targetId, sceneId) {
        this._ensureBaseline();
        const source = this.getTargetInAnyScene(targetId);
        if (!source || !source.isOriginal) throw new Error('找不到要复制的角色');
        if (source.isStage) throw new Error('舞台不能复制到别的场景');
        const dest = this.get(sceneId);
        if (!dest) throw new Error('找不到目标场景');
        // 放进卸载态的场景等于扔了：那个场景重载时是照 scene.json 建的，里面没有这个角色
        if (dest.state === 'unloaded' || dest.state === 'loading') {
            throw new Error('还没加载的场景不能放角色进去，先加载它');
        }
        const copy = await this._cloneTarget(source);
        if (this.scenes.indexOf(dest) === -1) {
            this._disposeDormant(copy);
            throw new Error('目标场景已经不存在');
        }
        const peers = this._targetsOf(dest);
        copy.sprite.name = uniqueNameFor(source.sprite.name, peers.map(t => t.sprite.name), true, true, {
            folder: copy.sprite.folder,
            folders: peers.map(t => t.sprite.folder)
        });
        const placedActive = this._placeSpriteInScene(copy, dest);
        // 放进休眠的编辑场景时 runtime.targets 一点没变，但角色面板列的正是它，照样要刷
        if (placedActive || dest.id === this.editingId) this.runtime.emit(TARGETS_UPDATE, false);
        this._afterEdit(false);
        return copy.id;
    }

    /**
     * 把角色搬到另一个场景。
     * @param {string} targetId 角色，任一场景
     * @param {string} sceneId 目标场景
     * @returns {string} 角色 id（不变）
     */
    moveSpriteToScene (targetId, sceneId) {
        this._ensureBaseline();
        const target = this.getTargetInAnyScene(targetId);
        if (!target || !target.isOriginal) throw new Error('找不到要移动的角色');
        if (target.isStage) throw new Error('舞台不能移到别的场景');
        const dest = this.get(sceneId);
        if (!dest) throw new Error('找不到目标场景');
        // 同上：搬进卸载态的场景，那个角色下一次重载就没了
        if (dest.state === 'unloaded' || dest.state === 'loading') {
            throw new Error('还没加载的场景不能放角色进去，先加载它');
        }
        const wasShared = this.isSharedTarget(target);
        const from = wasShared ? null : this.sceneOfTarget(target.id);
        if (!wasShared && !from) throw new Error('找不到目标场景');
        if (from === dest) return target.id;
        const runtime = this.runtime;
        const wasOnStage = runtime.targets.indexOf(target) !== -1;
        // 明确搬进一个场景，就不再是跨场景角色了
        if (wasShared) {
            this.forgetSharedTarget(target);
            if (target.sprite) target.sprite.sceneSet = null;
        }
        if (wasOnStage) {
            this._detachFromActiveScene(target);
        } else if (from && from.targets) {
            from.targets = from.targets.filter(t => t !== target);
            from.layerOrder = (from.layerOrder || []).filter(t => t !== target);
        }
        const peers = this._targetsOf(dest);
        const names = peers.map(t => t.sprite.name);
        if (names.indexOf(target.sprite.name) !== -1) {
            target.sprite.name = uniqueNameFor(target.sprite.name, names, true, true, {
                folder: target.sprite.folder,
                folders: peers.map(t => t.sprite.folder)
            });
        }
        const placedActive = this._placeSpriteInScene(target, dest);
        runtime.emit(TARGETS_UPDATE, false);
        // 角色进出活动场景，它的监视器要跟着出现 / 消失
        if (wasOnStage || placedActive) this._refreshMonitors();
        if (this._movingByScript) {
            // 积木搬的是运行时状态，停止时会搬回去，不算作品改动
            this._emitScenesUpdate();
        } else {
            // 用户在编辑器里亲手搬：以这一次为准，停止时不再搬回去
            this._scriptMoves.delete(target.id);
            this._pendingMoveRestores.delete(target.id);
            this._afterEdit(false);
        }
        return target.id;
    }

    // ------------------------------------------------------------------
    // 积木「把 [角色] 移到场景 [X]」：运行时搬家，停止时搬回去
    // ------------------------------------------------------------------

    /**
     * 积木搬角色。和编辑器里的 `moveSpriteToScene` 是两回事：这一次只在作品运行期间有效，
     * 停止 / 绿旗时照第一次搬之前的样子搬回去（`_restoreScriptMoves`），存盘因此不会悄悄变样。
     *
     * - 目标场景必须已经装载着（积木那边先 `loadScene` 再来）；
     * - 搬进**在场**的场景（后台或前台）：脚本接着跑，只换归属和 drawable；
     * - 搬进**休眠**的场景：那里没有线程，脚本停掉（走 `moveSpriteToScene` 的老路）；
     * - 克隆体先删掉，和切换场景同一条规矩；
     * - 已经在那个场景里、舞台、克隆体、模块角色：什么都不做。
     * 找不到 / 做不了一律返回 false，不抛 —— 调用方是用户脚本。
     * @param {string} targetId 原始角色 id
     * @param {string} sceneId 目标场景 id 或名字
     * @returns {boolean} 搬了没有
     */
    moveSpriteByScript (targetId, sceneId) {
        const target = this.getTargetInAnyScene(targetId);
        if (!target || !target.isOriginal || target.isStage || target.isModule || !target.sprite) return false;
        const dest = this.get(sceneId);
        if (!dest || dest.state === 'unloaded' || dest.state === 'loading') return false;
        const wasShared = this.isSharedTarget(target);
        const from = wasShared ? null : this.sceneOfTarget(target.id);
        if (!wasShared && !from) return false;
        if (from === dest) return false;
        this._recordScriptMove(target, from, wasShared);
        const runtime = this.runtime;
        const onStage = runtime.targets.indexOf(target) !== -1;
        if (onStage && dest.state === 'live') {
            this._shiftLiveSprite(target, dest, wasShared);
            return true;
        }
        this._movingByScript = true;
        try {
            this.moveSpriteToScene(target.id, dest.id);
        } finally {
            this._movingByScript = false;
        }
        runtime.invalidateCompiledInstances();
        this._emitSceneStateUpdate();
        return true;
    }

    /**
     * 第一次被积木搬之前记下它在哪儿；同一个角色再搬几次都只认第一次的原处。
     * @param {RenderedTarget} target 原始角色
     * @param {?Scene} from 它现在所在的场景；跨场景角色是 null
     * @param {boolean} wasShared 是不是跨场景角色
     */
    _recordScriptMove (target, from, wasShared) {
        const id = target.id;
        if (this._scriptMoves.has(id)) return;
        // 停止时还没来得及搬回去（等原场景装回来）就又被搬了：原处还是那一份
        const pending = this._pendingMoveRestores.get(id);
        if (pending) {
            this._pendingMoveRestores.delete(id);
            this._scriptMoves.set(id, pending);
            return;
        }
        const neighbour = list => {
            const index = list.indexOf(target);
            const next = index === -1 ? null : list.slice(index + 1).find(t => t.isOriginal && !t.isStage);
            return next ? next.id : null;
        };
        let sceneSet = null;
        if (wasShared) {
            const set = target.sprite.sceneSet;
            sceneSet = (set === '*' || !set) ? '*' : Array.from(set);
        }
        this._scriptMoves.set(id, {
            id,
            scenes: this.scenes,
            sceneId: from ? from.id : null,
            sceneSet,
            name: target.sprite.name,
            // 回去时排在原来那个邻居前面：面板顺序与图层顺序各记一个
            nextPanelId: from ? neighbour(this._targetsOf(from)) : null,
            nextLayerId: from ? neighbour(this._layerOf(from)) : null
        });
    }

    /**
     * 在场的角色搬进另一个在场的场景：线程一条不停，只换归属、drawable 和执行序。
     * @param {RenderedTarget} target 在 runtime.targets 里的原始角色
     * @param {Scene} dest 在场的目标场景
     * @param {boolean} wasShared 是不是跨场景角色
     */
    _shiftLiveSprite (target, dest, wasShared) {
        const runtime = this.runtime;
        // 克隆体留在原场景没人管，和切换场景一样先删掉（要在改归属之前，克隆计数按旧场景退）
        target.sprite.clones.filter(c => c !== target).forEach(c => runtime.disposeTarget(c));
        if (wasShared) {
            this.forgetSharedTarget(target);
            target.sprite.sceneSet = null;
        }
        const peers = this._targetsOf(dest).filter(t => t !== target);
        const names = peers.map(t => t.sprite.name);
        if (names.indexOf(target.sprite.name) !== -1) {
            target.sprite.name = uniqueNameFor(target.sprite.name, names, true, true, {
                folder: target.sprite.folder,
                folders: peers.map(t => t.sprite.folder)
            });
        }
        this._claimTargets(dest, [target]);
        // 只有前台有 drawable；后台场景的声音照响，所以不静音
        if (dest.id === this.currentId) {
            target.attachToStage(false);
        } else {
            target.detachFromStage(false);
        }
        // 执行序：排到目标场景那一段的最上面（同一场景内部的相对次序就是图层顺序）
        runtime.removeExecutable(target);
        const list = runtime.executableTargets;
        let at = -1;
        for (let i = 0; i < list.length; i++) {
            if (list[i].sceneId === dest.id) at = i;
        }
        list.splice(at === -1 ? list.length : at + 1, 0, target);
        target.fixUpVariableReferences();
        // 编辑器正看着它、而它离开了编辑场景：编辑目标换成编辑场景里的别人
        if (runtime._editingTarget === target && this.editingId !== dest.id) {
            const editing = this.editingScene();
            if (editing) this._restoreEditingTarget(editing, true);
        }
        // 编译产物按场景取过舞台，新起的线程要重新生成
        runtime.invalidateCompiledInstances();
        runtime.emit(TARGETS_UPDATE, false);
        this._refreshMonitors();
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
    }

    /**
     * 停止 / 绿旗：把积木搬过的角色全部搬回原处。逐条兜住，一条坏了不拦其它的。
     */
    _restoreScriptMoves () {
        if (this._scriptMoves.size === 0) return;
        const records = Array.from(this._scriptMoves.values());
        this._scriptMoves.clear();
        let changed = false;
        records.forEach(record => {
            try {
                if (this._restoreScriptMove(record)) changed = true;
            } catch (err) {
                log.warn('SceneManager: 积木搬过的角色没能搬回原处', err);
            }
        });
        if (changed) this._afterScriptMoveRestore();
    }

    /**
     * 搬回去之后：面板、监视器、场景卡片都要按新的归属刷一遍。不发 emitProjectChanged。
     */
    _afterScriptMoveRestore () {
        this.runtime.invalidateCompiledInstances();
        this.runtime.emit(TARGETS_UPDATE, false);
        this._refreshMonitors();
        this._emitScenesUpdate();
        this._emitSceneStateUpdate();
    }

    /**
     * 搬回一个角色。原场景（或角色眼下所在的场景）卸载着的话先装回来，装好再搬
     * （`_deferMoveRestore`）；作品换了、原场景删了、角色删了就算了。
     * @param {object} record `_recordScriptMove` 记下的
     * @returns {boolean} 是否当场搬了
     */
    _restoreScriptMove (record) {
        if (record.scenes !== this.scenes) return false;
        let target = this.getTargetInAnyScene(record.id);
        if (!target) {
            // 它所在的场景被卸载了：快照里还有它，装回来才搬得动
            const holder = this.scenes.find(scene => isSnapshotted(scene) &&
                (scene.targetIds || []).indexOf(record.id) !== -1);
            if (holder) this._deferMoveRestore(record, holder);
            return false;
        }
        if (!target.isOriginal || target.isStage || !target.sprite) return false;
        if (record.sceneSet) return this._restoreSharedMove(target, record);
        const origin = this._byId(record.sceneId);
        // 原场景被删了：留在现在这个场景，不往别处塞
        if (!origin) return false;
        if (origin.state === 'unloaded' || origin.state === 'loading') {
            this._deferMoveRestore(record, origin);
            return false;
        }
        this._movingByScript = true;
        try {
            this.moveSpriteToScene(target.id, origin.id);
        } finally {
            this._movingByScript = false;
        }
        target = this.getTargetInAnyScene(record.id) || target;
        this._restoreMovedName(target, this._targetsOf(origin), record.name);
        this._restoreMovedOrder(target, origin, record);
        return true;
    }

    /**
     * 原来是跨场景角色：摘下来，照原来的名单收回跨场景那一组。
     * @param {RenderedTarget} target 原始角色
     * @param {object} record 记录
     * @returns {boolean} 搬了没有
     */
    _restoreSharedMove (target, record) {
        if (this.isSharedTarget(target)) return false;
        const spec = this._normalizeSceneSet(record.sceneSet);
        // 名单里的场景全删光了：没法再是跨场景角色，留在原地
        if (spec === null) return false;
        if (this.runtime.targets.indexOf(target) !== -1) this._detachFromActiveScene(target);
        // _adoptShared 会把它从休眠场景的记录里摘掉
        this._adoptShared(target, spec);
        this._reconcileShared(target);
        target.fixUpVariableReferences();
        const current = this.current();
        this._restoreMovedName(target, current ? this.panelTargetsOf(current) : this.shared, record.name);
        return true;
    }

    /**
     * 搬过去时撞名被改过名的，搬回来改回原名（原场景里没人占着才改）。
     * @param {RenderedTarget} target 原始角色
     * @param {Array.<RenderedTarget>} peers 同场景的其它角色
     * @param {string} name 原名
     */
    _restoreMovedName (target, peers, name) {
        if (target.sprite.name === name) return;
        if (peers.some(t => t !== target && t.sprite && t.sprite.name === name)) return;
        target.sprite.name = name;
    }

    /**
     * 回到原来那个邻居前面：面板顺序（targets）和图层顺序（执行序 / 休眠记录）各排一次。
     * @param {RenderedTarget} target 已经放回原场景的角色
     * @param {Scene} scene 原场景
     * @param {object} record 记录
     */
    _restoreMovedOrder (target, scene, record) {
        const runtime = this.runtime;
        const insertBefore = (list, nextId) => {
            const next = nextId ? list.find(t => t.id === nextId && t !== target) : null;
            if (!next || list.indexOf(target) === -1) return list;
            const rest = list.filter(t => t !== target);
            rest.splice(rest.indexOf(next), 0, target);
            return rest;
        };
        if (scene.state === 'live') {
            runtime.targets = insertBefore(runtime.targets, record.nextPanelId);
            const next = record.nextLayerId ? runtime.getTargetById(record.nextLayerId) : null;
            // goBehindOther 同时挪渲染器和执行序；后台场景没有 drawable，只挪执行序
            if (next && next !== target && next.sceneId === scene.id) target.goBehindOther(next);
        } else {
            scene.targets = insertBefore(scene.targets || [], record.nextPanelId);
            scene.layerOrder = insertBefore(scene.layerOrder || [], record.nextLayerId);
        }
    }

    /**
     * 要先把某个场景装回来才能搬回去。装载放到下一个微任务里再开始：`runtime.dispose()` 是先
     * stopAll 再清场景，那时作品已经换了，就不该再去装一个旧场景。
     * @param {object} record 记录
     * @param {Scene} scene 要装回来的场景
     */
    _deferMoveRestore (record, scene) {
        this._pendingMoveRestores.set(record.id, record);
        const stillWanted = () => this._pendingMoveRestores.get(record.id) === record && record.scenes === this.scenes;
        Promise.resolve()
            .then(() => {
                if (!stillWanted()) return false;
                return this.loadScene(scene.id).then(() => true);
            })
            .then(loaded => {
                if (!loaded || !stillWanted()) return;
                this._pendingMoveRestores.delete(record.id);
                if (this._restoreScriptMove(record)) this._afterScriptMoveRestore();
            })
            .catch(err => {
                if (this._pendingMoveRestores.get(record.id) === record) this._pendingMoveRestores.delete(record.id);
                log.warn('SceneManager: 场景装不回来，积木搬过的角色留在原地', err);
            });
    }

    // ------------------------------------------------------------------
    // 跨场景角色
    // ------------------------------------------------------------------

    /**
     * 配置一个角色出现在哪些场景里。
     * @param {string} targetId 角色 id，任一场景
     * @param {?(string|Array.<string>|Set.<string>)} spec '*' = 全部场景；场景 id 数组 = 只在这些场景；
     *     null = 归当前场景，变回单场景角色
     * @returns {boolean} 是否改了
     */
    setSpriteScenes (targetId, spec) {
        const target = this.getTargetInAnyScene(targetId);
        if (!target || !target.isOriginal) throw new Error('找不到角色');
        if (target.isStage) throw new Error('每个场景都有自己的舞台，不用配置');
        // 模块角色的全局自制积木在每个场景都要能用，名单不给改
        if (target.isModule) return false;
        this._ensureBaseline();
        // 编辑器里改了归属：以这一次为准，停止时不再照积木搬之前的样子搬回去
        this._scriptMoves.delete(target.id);
        this._pendingMoveRestores.delete(target.id);
        const next = this._normalizeSceneSet(spec);
        const wasShared = this.isSharedTarget(target);
        if (next === null) {
            if (!wasShared) return false;
            this.forgetSharedTarget(target);
            target.sprite.sceneSet = null;
            this._returnToCurrentScene(target);
        } else if (wasShared) {
            target.sprite.sceneSet = next;
            this._reconcileShared(target);
        } else {
            this._adoptShared(target, next);
            this._reconcileShared(target);
        }
        this.runtime.emit(TARGETS_UPDATE, false);
        // 角色进出活动场景，它的监视器要跟着出现 / 消失
        this._refreshMonitors();
        this._afterEdit(false);
        return true;
    }

    /**
     * @param {string} targetId 角色 id，任一场景
     * @returns {?(string|Array.<string>)} '*'、场景 id 数组，或 null（单场景角色）
     */
    getSpriteScenes (targetId) {
        const target = this.getTargetInAnyScene(targetId);
        if (!target || target.isStage) return null;
        if (target.sceneSet === '*') return '*';
        return this.sceneSetOf(target);
    }

    /**
     * 角色被释放（删角色、换作品）时把它从名单里划掉。runtime.disposeTarget 会调。
     * @param {RenderedTarget} target target
     */
    forgetSharedTarget (target) {
        const index = this.shared.indexOf(target);
        if (index !== -1) this.shared.splice(index, 1);
        this.sharedLayerOrder = this.sharedLayerOrder.filter(t => t !== target);
    }

    /**
     * 自带名单的角色（眼下只有模块角色）一进 runtime 就收进跨场景那一组。runtime.addTarget 会调。
     * @param {RenderedTarget} target target
     * @returns {boolean} 是否收了
     */
    adoptSharedTarget (target) {
        if (!target || target.isOriginal === false || target.isStage) return false;
        if (this.isSharedTarget(target) || target.sceneSet === null) return false;
        this._adoptShared(target, target.sprite ? target.sprite.sceneSet : null);
        return true;
    }

    // ------------------------------------------------------------------
    // 场景变量（「仅本场景」的舞台变量）
    // ------------------------------------------------------------------

    /**
     * 把一个舞台变量标成「仅本场景」，或者改回全局。
     *
     * **场景变量只存在于它所属场景的舞台表里。** 标成 scene 时，实例留在当前场景的舞台上，
     * 别的场景的舞台表里那一条被拿掉（换成看不见的占位实例，见 `_putGhost`）——于是别的场景的
     * 积木栏、监视器列表、存盘里都没有它，别的场景里原本引用它的积木会变成「未定义」，
     * 这是这个操作的应有之义。改回 global 时反过来：当前这一份放进所有舞台表（同一个实例），
     * **别的场景各自那一份值会被丢掉**（全局的定义就是只有一份值）。
     *
     * **`'local'`（仅本角色）是搬家**：变量从舞台挪到某个角色身上，或者反过来。id 和值都不变，
     * 所以原来那个角色的积木照样能用；别的角色引用它的积木会变成「未定义」，那是这一档的应有之义。
     * 挪到哪个角色由 `opts.targetId` 说了算（不给就是当前编辑的那个）。
     *
     * 调用方想先问一句「这一下会影响谁」，用 `scopeChangeImpact`。
     * @param {string} varId 变量 id
     * @param {string} scope 'scene' = 只属于当前场景；'global' = 所有场景共用一份；'local' = 只属于一个角色
     * @param {object=} opts 选项：`targetId` 改成「仅本角色」时归谁
     * @returns {boolean} 变量现在是不是这个作用域（云变量、广播一律 false）
     */
    setVariableScope (varId, scope, opts) {
        const id = String(varId);
        // 角色私有的变量要先搬上舞台，才谈得上分不分场景。
        const owner = this.variableOwner(id);
        if (owner && !owner.isStage) return this._promoteLocalVariable(id, owner, scope);
        if (scope === 'local') return this._demoteStageVariable(id, opts);
        // 「本场景」是用户正在编辑的那个场景，不是舞台此刻在演的那个
        const stage = this._editingHome();
        const variable = stage ? stage.variables[id] : null;
        // 角色变量本来就只属于一个角色，没有「场景 / 全局」之分；云变量由服务器托管；
        // 广播要跨场景发得出去（queueBroadcast 靠的就是同一份消息表），都不能分场景。
        // 占位实例说明这个 id 是别的场景的私有变量，当前场景动不了它
        if (!variable || variable.isCloud || Variable.isSceneGhost(variable)) return false;
        if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) return false;
        if (scope === 'scene') {
            if (!this.sceneVarIds.has(id)) {
                this._ensureBaseline();
                this.sceneVarIds.add(id);
                this._rememberSceneVarShape(variable);
                // 别的场景的舞台表里那一条换成占位实例；编辑场景留着原来那个。编辑场景不在前台时
                // 前台那张表也要换 —— syncStageVariables 只会拿前台当参照去换别人的
                this.scenes.forEach(scene => {
                    const other = this.stageOfScene(scene);
                    if (other && other !== stage) this._putGhost(other.variables, id);
                });
                this.syncStageVariables();
            }
            return true;
        }
        if (scope === 'global') {
            if (this.sceneVarIds.has(id)) {
                this.forgetSceneVar(id);
                // 当前场景这一份铺到每一张表上（同一个实例），别的场景原来那一份就此消失
                this._spreadGlobal(id, variable);
                this.syncStageVariables();
            }
            return true;
        }
        return false;
    }

    /**
     * 换作用域会波及谁 —— GUI 据此提示用户。`setVariableScope` 本身不问、直接做。
     *
     * `blocked` 不是 null 就是「这一步现在做不了」的人话（名字撞了、没有可归属的角色）；
     * `sprites` 是**积木会变成「未定义」的那些角色**，只有改成「仅本角色」时才有。
     * @param {string} varId 变量 id
     * @param {string} scope 'scene'、'global' 或 'local'
     * @param {object=} opts 选项：`targetId` 改成「仅本角色」时归谁
     * @returns {{ok: boolean, scenes: Array.<string>, losesValues: Array.<string>,
     *     sprites: Array.<string>, blocked: ?string}} 会被影响的场景名字、其中「自己那一份值会没掉」
     *     的那些（改回全局时才有）、积木会失效的角色，以及做不了的原因
     */
    scopeChangeImpact (varId, scope, opts) {
        const id = String(varId);
        const none = {ok: false, scenes: [], losesValues: [], sprites: [], blocked: null};
        const owner = this.variableOwner(id);
        if (!owner) return none;
        const variable = owner.variables[id];
        if (!variable || variable.isCloud || Variable.isSceneGhost(variable)) return none;
        if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) return none;
        if (!owner.isStage) return this._promoteImpact(variable, owner, scope);
        if (scope === 'local') return this._demoteImpact(id, variable, opts);
        // 全局变量每张表里都是同一个实例，variableOwner 给的是前台那张；改成「本场景」留下的是编辑场景
        const stage = (scope === 'scene' && !this.sceneVarIds.has(id) && this._editingHome()) || owner;
        const others = this.scenes.filter(scene => this.stageOfScene(scene) !== stage);
        if (scope === 'scene') {
            if (this.sceneVarIds.has(id)) return {ok: true, scenes: [], losesValues: [], sprites: [], blocked: null};
            // 现在是全局的：别的场景本来都看得见它，改完就都看不见了
            return {
                ok: true, scenes: others.map(scene => scene.name), losesValues: [], sprites: [], blocked: null
            };
        }
        if (scope === 'global') {
            if (!this.sceneVarIds.has(id)) return {ok: true, scenes: [], losesValues: [], sprites: [], blocked: null};
            const owning = others.filter(scene => this._ownsSceneVar(scene, id));
            return {
                ok: true,
                scenes: others.map(scene => scene.name),
                losesValues: owning.map(scene => scene.name),
                sprites: [],
                blocked: null
            };
        }
        return none;
    }

    /**
     * 编辑器改变量作用域时说的「本场景」：编辑场景的舞台（没有场景记录时就是前台）。
     * @returns {?Target} 舞台
     */
    _editingHome () {
        return this.editingStage() || this.runtime.getTargetForStage();
    }

    /**
     * 编辑器在**不在前台的那个场景**里新建 / 删除了一个全局变量：先落到前台那张表上。
     *
     * 积木栏和 blocks.js 的 var_create 用的是编辑场景的舞台，而 syncStageVariables 拿前台那张表
     * 当参照 —— 不先对齐，前台没有的全局变量会在同步时被当成「已经删掉的」从编辑场景的表里抹掉，
     * 建出来的变量当场消失；删掉的又会被同步原样放回去。场景变量不走这里（它本来就只在一张表里）。
     * runtime.emitTargetVariablesChanged 在同步之前调。
     * @param {string} targetId 发生变化的 target（舞台才管）
     * @param {string} varId 变量 id
     * @param {string} action 'add' 或 'delete'
     */
    reconcileStageEdit (targetId, varId, action) {
        const id = String(varId);
        if (this.sceneVarIds.has(id)) return;
        const canonicalStage = this.runtime.getTargetForStage();
        if (!canonicalStage) return;
        const stage = this._stageByTargetId(targetId);
        if (!stage || stage === canonicalStage) return;
        const canonical = canonicalStage.variables;
        if (action === 'add') {
            const variable = stage.variables[id];
            if (!variable || Variable.isSceneGhost(variable)) return;
            if (canonical[id] !== variable) this._putReal(canonical, id, variable);
        } else if (action === 'delete') {
            const there = canonical[id];
            if (there && !Variable.isSceneGhost(there)) delete canonical[id];
        }
    }

    /**
     * @param {string} targetId target id
     * @returns {?Target} 在场场景里 id 是它的舞台
     */
    _stageByTargetId (targetId) {
        if (!targetId) return null;
        for (let i = 0; i < this.scenes.length; i++) {
            const stage = this.stageOfScene(this.scenes[i]);
            if (stage && (stage.id === targetId || stage.originalTargetId === targetId)) return stage;
        }
        return null;
    }

    /**
     * @param {string} varId 变量 id
     * @returns {string} 'scene' | 'global' | 'local'
     */
    getVariableScope (varId) {
        const id = String(varId);
        if (this.sceneVarIds.has(id)) return 'scene';
        const stage = this.runtime.getTargetForStage();
        return stage && stage.variables[id] ? 'global' : 'local';
    }

    /**
     * 这个变量现在归谁：舞台上的返回舞台，角色私有的返回那个角色。
     *
     * 找不到就是 null —— 变量已经删了，或者这个 id 是别的场景的私有变量（占位实例不算持有）。
     * @param {string} varId 变量 id
     * @returns {?Target} 持有它的 target
     */
    variableOwner (varId) {
        const id = String(varId);
        const isReal = table => {
            const variable = table ? table[id] : null;
            return !!variable && !Variable.isSceneGhost(variable);
        };
        const stage = this.runtime.getTargetForStage();
        if (stage && isReal(stage.variables)) return stage;
        // 场景变量住在自己那个场景的舞台上，可能不是前台那一张表
        for (const scene of this.scenes) {
            const other = this.stageOfScene(scene);
            if (other && isReal(other.variables)) return other;
        }
        for (const target of this.allOriginalTargets()) {
            if (!target.isStage && isReal(target.variables)) return target;
        }
        return null;
    }

    /**
     * 「仅本角色」改成「仅本场景 / 全局」：变量从角色身上搬到它那个场景的舞台上。
     *
     * id 和值都不动，所以这个角色原来的积木照样能用；别的角色从此也能用它。
     * 名字撞了不做 —— 舞台上有同名的话，两个变量在同一个下拉里就分不出谁是谁。
     * @param {string} id 变量 id
     * @param {!Target} owner 现在持有它的角色
     * @param {string} scope 'scene' 或 'global'
     * @returns {boolean} 成没成
     */
    _promoteLocalVariable (id, owner, scope) {
        if (scope !== 'scene' && scope !== 'global') return false;
        const variable = owner.variables[id];
        if (!variable || variable.isCloud) return false;
        if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) return false;
        if (this._stageNameTaken(variable, owner)) return false;
        const stage = this.runtime.getStageForTarget(owner) || this.runtime.getTargetForStage();
        if (!stage) return false;
        this._ensureBaseline();
        delete owner.variables[id];
        if (scope === 'global') {
            // 全局 = 每个场景的舞台表里都是同一个实例
            this._spreadGlobal(id, variable);
        } else {
            this._putReal(stage.variables, id, variable);
            this.sceneVarIds.add(id);
            this._rememberSceneVarShape(variable);
        }
        this.syncStageVariables();
        this._afterVariableMoved(id, variable, owner, stage);
        return true;
    }

    /**
     * 「全局 / 仅本场景」改成「仅本角色」：变量从舞台搬到一个角色身上。
     *
     * 别的角色引用它的积木会变成「未定义」—— 这是这一档的应有之义，调用方该先问
     * `scopeChangeImpact` 再问用户。值跟着走（全局的那一份就是唯一一份）。
     * @param {string} id 变量 id
     * @param {object=} opts 选项：`targetId` 归给谁，不给就是当前编辑的角色
     * @returns {boolean} 成没成
     */
    _demoteStageVariable (id, opts) {
        const stage = this.variableOwner(id);
        if (!stage || !stage.isStage) return false;
        const variable = stage.variables[id];
        if (!variable || variable.isCloud || Variable.isSceneGhost(variable)) return false;
        if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) return false;
        const target = this._demoteTargetOf(opts);
        if (!target) return false;
        // 角色自己有同名的：搬过去两个变量就在同一个下拉里重名了
        if (target.lookupVariableByNameAndType(variable.name, variable.type, true)) return false;
        // 场景变量：先把标记和各表里的占位实例撤掉，再从表里删
        if (this.sceneVarIds.has(id)) this.forgetSceneVar(id);
        this.scenes.forEach(scene => {
            const other = this.stageOfScene(scene);
            if (other) delete other.variables[id];
        });
        delete stage.variables[id];
        target.variables[id] = variable;
        this.syncStageVariables();
        this._afterVariableMoved(id, variable, stage, target);
        return true;
    }

    /**
     * 改成「仅本角色」时归给哪个角色。
     * @param {object=} opts 选项
     * @returns {?Target} 角色；舞台、克隆体、找不到都是 null
     */
    _demoteTargetOf (opts) {
        const wanted = opts && opts.targetId ? String(opts.targetId) : null;
        const target = wanted ?
            this.getTargetInAnyScene(wanted) :
            this.runtime.getEditingTarget();
        if (!target || target.isStage || target.isOriginal === false) return null;
        return target;
    }

    /**
     * 舞台上有没有同名同类型的变量（当前编辑的这个场景那张表）。
     * @param {!Variable} variable 要搬上去的变量
     * @param {!Target} owner 它现在的主人
     * @returns {boolean} 撞了没有
     */
    _stageNameTaken (variable, owner) {
        const stage = this.runtime.getStageForTarget(owner) || this.runtime.getTargetForStage();
        if (!stage) return true;
        return !!stage.lookupVariableByNameAndType(variable.name, variable.type, true);
    }

    /**
     * 搬完之后的收尾：监视器认新主人、缓存作废、通知外面。
     * @param {string} id 变量 id
     * @param {!Variable} variable 变量
     * @param {!Target} from 原来的主人
     * @param {!Target} to 现在的主人
     */
    _afterVariableMoved (id, variable, from, to) {
        this._rehomeVariableMonitor(id, to);
        // 编译产物按「这个 id 是不是舞台变量」生成过取值代码，主人换了就不能再用
        if (typeof this.runtime.resetAllCaches === 'function') this.runtime.resetAllCaches();
        const payload = {name: variable.name, value: variable.value, isCloud: !!variable.isCloud};
        const type = variable.type || '';
        this.runtime.emitTargetVariablesChanged(from.originalTargetId || from.id, [id, type, 'delete', payload]);
        this.runtime.emitTargetVariablesChanged(to.originalTargetId || to.id, [id, type, 'add', payload]);
    }

    /**
     * 舞台上的变量没有 `targetId`，角色私有的有 —— 搬家之后监视器得跟着改口，
     * 否则勾着的那个监视器要么找不到角色，要么显示成别人的。
     * @param {string} id 变量 id（监视器积木的 id 就是它）
     * @param {!Target} to 现在的主人
     */
    _rehomeVariableMonitor (id, to) {
        const runtime = this.runtime;
        const block = runtime.monitorBlocks && runtime.monitorBlocks.getBlock(id);
        if (!block) return;
        const targetId = to.isStage ? null : (to.originalTargetId || to.id);
        block.targetId = targetId;
        /*
         * 直接改 `_monitorState`，不走 `requestUpdateMonitor`：那个方法**故意跳过 null**
         * （怕字段缺失时把已有值抹掉），而搬回舞台恰恰要把 targetId 和 spriteName 清成 null。
         * 状态每帧随 MONITORS_UPDATE 发出去，改完不用另外通知。
         */
        const state = runtime._monitorState;
        const record = state && state.get(id);
        if (!record) return;
        runtime._monitorState = state.set(id, record
            .set('targetId', targetId)
            .set('spriteName', targetId ? to.getName() : null));
    }

    /**
     * 「仅本角色」改成舞台上那两档，会波及什么。
     * @param {!Variable} variable 变量
     * @param {!Target} owner 它现在的主人
     * @param {string} scope 想改成什么
     * @returns {{ok: boolean, scenes: Array.<string>, losesValues: Array.<string>,
     *     sprites: Array.<string>, blocked: ?string}} 影响
     */
    _promoteImpact (variable, owner, scope) {
        const noun = variable.type === Variable.LIST_TYPE ? '列表' : '变量';
        if (scope !== 'scene' && scope !== 'global') {
            return {ok: false, scenes: [], losesValues: [], sprites: [], blocked: null};
        }
        const taken = this._stageNameTaken(variable, owner);
        return {
            ok: !taken,
            scenes: [],
            losesValues: [],
            sprites: [],
            blocked: taken ? `舞台上已经有一个叫「${variable.name}」的${noun}了` : null
        };
    }

    /**
     * 改成「仅本角色」会波及什么：哪些角色的积木会变成「未定义」。
     * @param {string} id 变量 id
     * @param {!Variable} variable 变量
     * @param {object=} opts 选项：`targetId` 归给谁
     * @returns {{ok: boolean, scenes: Array.<string>, losesValues: Array.<string>,
     *     sprites: Array.<string>, blocked: ?string}} 影响
     */
    _demoteImpact (id, variable, opts) {
        const noun = variable.type === Variable.LIST_TYPE ? '列表' : '变量';
        const target = this._demoteTargetOf(opts);
        if (!target) {
            return {
                ok: false,
                scenes: [],
                losesValues: [],
                sprites: [],
                blocked: `舞台上的${noun}只能是全局的或者仅本场景的`
            };
        }
        if (target.lookupVariableByNameAndType(variable.name, variable.type, true)) {
            return {
                ok: false,
                scenes: [],
                losesValues: [],
                sprites: [],
                blocked: `「${target.getName()}」已经有一个叫「${variable.name}」的${noun}了`
            };
        }
        // 别的角色的积木里用到它的，改完就变成「未定义」
        const sprites = [];
        for (const other of this.allOriginalTargets()) {
            if (other === target || other.isStage) continue;
            const refs = other.blocks && other.blocks.getAllVariableAndListReferences();
            if (refs && refs[id] && refs[id].length) sprites.push(other.getName());
        }
        // 舞台自己的积木也算一份
        const stage = this.variableOwner(id);
        const stageRefs = stage && stage.blocks && stage.blocks.getAllVariableAndListReferences();
        if (stageRefs && stageRefs[id] && stageRefs[id].length) sprites.unshift('舞台');
        return {ok: true, scenes: [], losesValues: [], sprites, blocked: null};
    }

    /**
     * 这个 id 是不是「场景变量，但不属于这个舞台所在的场景」。target.js 的查找链靠它兜底。
     * @param {string} varId 变量 id
     * @param {?Target=} optStage 舞台；不给就用当前场景的
     * @returns {boolean} 是不是别处的场景变量
     */
    isForeignSceneVar (varId, optStage) {
        const id = String(varId);
        if (!this.sceneVarIds.has(id)) return false;
        const stage = optStage || this.runtime.getTargetForStage();
        const table = stage ? stage.variables : null;
        if (!table) return true;
        return !Object.prototype.hasOwnProperty.call(table, id) || Variable.isSceneGhost(table[id]);
    }

    /**
     * 拿「别处的场景变量」的占位实例（读出来是空、写进去不落地）。不是场景变量时 null。
     * @param {string} varId 变量 id
     * @returns {?Variable} 占位实例
     */
    ghostSceneVar (varId) {
        const id = String(varId);
        if (!this.sceneVarIds.has(id)) return null;
        return this._ghostFor(id);
    }

    /**
     * 变量改回全局、或者作品清空时把标记去掉。**删变量不要直接调它**：同一个 id 可能还是
     * 别的场景的私有变量（老作品迁移过来就是这样），那种情况用 `pruneSceneVar`。
     * @param {string} varId 变量 id
     * @returns {boolean} 之前是不是场景变量
     */
    forgetSceneVar (varId) {
        const id = String(varId);
        if (!this.sceneVarIds.delete(id)) return false;
        this._sceneVarShapes.delete(id);
        this._sceneVarGhosts.delete(id);
        // 每张表里的占位实例也要拿掉，否则 hasOwnProperty 还是真、查找链会当它还在
        this.scenes.forEach(scene => {
            const stage = this.stageOfScene(scene);
            if (stage && Variable.isSceneGhost(stage.variables[id])) delete stage.variables[id];
        });
        return true;
    }

    /**
     * 某个变量被删了：只有所有场景（含卸载态那份快照）都不再持有它时，才把「仅本场景」的
     * 标记去掉。runtime.emitTargetVariablesChanged 在 'delete' 时调。
     * @param {string} varId 变量 id
     * @returns {boolean} 标记是不是被去掉了
     */
    pruneSceneVar (varId) {
        const id = String(varId);
        if (!this.sceneVarIds.has(id)) return false;
        if (this._anySceneOwns(id)) return false;
        // 撤销可能把它原样建回来，那时标记要还得回去，见 reviveSceneVar
        this._deletedSceneVars.add(id);
        return this.forgetSceneVar(id);
    }

    /**
     * 刚建出来的这个变量，是不是刚才被删掉的那个场景变量 —— 是就把「仅本场景」还给它。
     *
     * 撤销一次删除走的是「照原 id 重建」，没有任何地方说得出它本来分不分场景。
     * runtime.emitTargetVariablesChanged 在 'add' 时调这个。
     * @param {string} varId 变量 id
     * @param {string=} targetId 建在哪个 target 上（编辑场景不在前台时不是前台那张表）
     * @returns {boolean} 标记是不是还回去了
     */
    reviveSceneVar (varId, targetId) {
        const id = String(varId);
        if (!this._deletedSceneVars.delete(id)) return false;
        const stage = this._stageByTargetId(targetId) || this.runtime.getTargetForStage();
        const variable = stage ? stage.variables[id] : null;
        // 云变量、广播不分场景；占位实例说明它是别的场景的，都不该动
        if (!variable || variable.isCloud || Variable.isSceneGhost(variable)) return false;
        if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) return false;
        if (this.sceneVarIds.has(id)) return false;
        this._ensureBaseline();
        this.sceneVarIds.add(id);
        this._rememberSceneVarShape(variable);
        this.syncStageVariables();
        return true;
    }

    /**
     * 把每个场景的舞台变量表对齐到前台那一张。
     *
     * - **全局变量**：每张表里都是同一个实例；前台新建的补进去、删掉的去掉、改名天然跟上。
     * - **场景变量**：只在自己那个场景的表里是真条目；别的表里放不可枚举的占位实例，
     *   于是每张表的 `hasOwnProperty` id 集合仍然完全一致（编译产物按 Blocks 容器缓存、
     *   跨场景复用，判据一分叉就会在别的场景里读到 undefined），而 `Object.keys` 看到的
     *   只有本场景那些 —— 积木栏、监视器列表、存盘因此自动只剩本场景的。
     *   同一个 id 在几个场景里都是真条目只有老作品迁移过来时有（无损迁移的结果），
     *   那时只对齐名字。
     *
     * 编辑器只改前台那一张表，而且有几条路径不发变量事件（协同的远程操作、广播回收、
     * 编译期 lookupOrCreateVariable 补建），所以除了变量事件钩子，切场景与存盘前也各自愈一次。
     */
    syncStageVariables () {
        const canonicalStage = this.runtime.getTargetForStage();
        if (!canonicalStage) return;
        const canonical = canonicalStage.variables;
        // 前台自己也要有别处场景变量的占位实例：编译器判「id 是不是舞台变量」看的就是当前舞台
        this._fillGhosts(canonical);
        if (this.scenes.length <= 1) return;
        this.scenes.forEach(scene => {
            const stage = this.stageOfScene(scene);
            if (!stage || stage === canonicalStage) return;
            if (stage.variables === canonical) {
                // 还共用着前台那张表：作品刚装载完，或者刚有了第一个场景变量
                this._forkStageTable(stage, canonical, null);
                return;
            }
            const mine = stage.variables;
            Object.keys(canonical).forEach(id => {
                const source = canonical[id];
                if (!source) return;
                if (this.sceneVarIds.has(id)) {
                    const own = mine[id];
                    // own === source 说明这里还是刚才那个共享的全局实例（变量刚被标成场景变量），
                    // 不是这个场景自己的一份 —— 换成占位实例
                    if (own && own !== source && !Variable.isSceneGhost(own)) {
                        // 这个场景也持有同一个 id（老作品迁移过来那种），只对齐名字
                        own.name = source.name;
                    } else {
                        this._putGhost(mine, id);
                    }
                    return;
                }
                if (mine[id] !== source) this._putReal(mine, id, source);
            });
            // Object.keys 只列真条目：前台已经没有的全局变量在这里删掉，自己的场景变量留着
            Object.keys(mine).forEach(id => {
                if (this.sceneVarIds.has(id)) return;
                if (!Object.prototype.hasOwnProperty.call(canonical, id)) delete mine[id];
            });
            this._fillGhosts(mine);
        });
    }

    /**
     * 序列化用：这个舞台自己那一份场景变量。全局变量不写进非入口场景 —— 那样每个场景都要
     * 重复一遍同一批全局变量。
     * @param {Target} stage 舞台
     * @returns {object} 变量表（可能是空的）
     */
    ownSceneVariables (stage) {
        const table = {};
        if (!stage || !stage.variables) return table;
        const mine = stage.variables;
        Object.keys(mine).forEach(id => {
            if (this.sceneVarIds.has(id) && !Variable.isSceneGhost(mine[id])) table[id] = mine[id];
        });
        return table;
    }

    /**
     * 写进 `gandi.sceneVars`。值不在这里 —— 它就在各自场景的舞台 JSON 里；这里只记
     * 「哪些 id 是场景变量」，装载时靠它把作用域标回来。
     * @returns {?{version: number, ids: Array.<string>}} 没有场景变量时 null
     */
    serializeSceneVars () {
        this._pruneSceneVars();
        if (this.sceneVarIds.size === 0) return null;
        return {version: 2, ids: Array.from(this.sceneVarIds)};
    }

    /**
     * 读回 `gandi.sceneVars`，并把每个场景的舞台变量表拆成各自独立的一份。没有这个键 = 老作品，
     * 所有舞台变量都是全局变量。
     *
     * 两种格式：
     *
     * - **version 2**（现在写出去的）：每个场景的舞台 JSON 里就是它自己那一份场景变量，
     *   入口舞台那张表里除了全局变量还有入口场景自己那些。`optOwnBySceneId` 是各场景舞台
     *   JSON 拆出来的那一份（`deserializeSceneTargets` 返回，没并进共享表）。
     * - **version 1**（老模型：每个场景都有全部场景变量、各存一份值）：**迁移规则是照原样
     *   保留** —— 每个场景都留着它那一份，各自变成该场景的私有变量。这是无损的，用户的值一个
     *   不丢。值的来源：`values[sceneId]` → 没有条目就用 `template`；共享表里现有的那一份
     *   属于保存时的当前场景（`optSavedCurrentId`）。
     *
     * @param {?object} json 序列化结果
     * @param {?string=} optSavedCurrentId 保存时的当前场景 id；不给就当成现在这个
     * @param {?Map.<string, object>=} optOwnBySceneId version 2：各场景舞台 JSON 里自己那一份变量
     */
    loadSceneVars (json, optSavedCurrentId, optOwnBySceneId) {
        this.sceneVarIds = new Set();
        this._sceneVarShapes = new Map();
        this._sceneVarGhosts = new Map();
        this._deletedSceneVars = new Set();
        const canonicalStage = this.runtime.getTargetForStage();
        if (!canonicalStage) return;
        const canonical = canonicalStage.variables;
        if (!json || typeof json !== 'object') return;
        const ids = Array.isArray(json.ids) ? json.ids : [];
        ids.forEach(id => {
            if (typeof id === 'string' && id) this.sceneVarIds.add(id);
        });
        if (this.sceneVarIds.size === 0) return;
        const ownBySceneId = (optOwnBySceneId instanceof Map) ? optOwnBySceneId : new Map();
        // 形状（名字、类型）：共享表里有就用它的，没有就从各场景自己那一份里认
        this.sceneVarIds.forEach(id => {
            if (canonical[id]) this._rememberSceneVarShape(canonical[id]);
        });
        ownBySceneId.forEach(own => {
            Object.keys(own || {}).forEach(id => {
                if (this.sceneVarIds.has(id)) this._rememberSceneVarShape(own[id]);
            });
        });
        // 形状认不出来的 id 不是这份作品里的变量，丢掉（手改坏的 gandi.sceneVars）
        Array.from(this.sceneVarIds).forEach(id => {
            if (!this._sceneVarShapes.has(id)) this.sceneVarIds.delete(id);
        });

        const version = Number(json.version) >= 2 ? 2 : 1;
        const ownedBy = new Map();
        if (version === 2) {
            // 共享表里的场景变量只可能来自入口舞台的 JSON（别的场景那份没并进来）
            const entryOwn = new Map();
            this.sceneVarIds.forEach(id => {
                if (canonical[id]) entryOwn.set(id, canonical[id].value);
            });
            ownedBy.set(this.currentId, entryOwn);
            ownBySceneId.forEach((own, sceneId) => {
                const bucket = new Map();
                Object.keys(own || {}).forEach(id => {
                    if (this.sceneVarIds.has(id)) bucket.set(id, own[id].value);
                });
                ownedBy.set(sceneId, bucket);
            });
        } else {
            const template = (json.template && typeof json.template === 'object') ? json.template : {};
            const values = (json.values && typeof json.values === 'object') ? json.values : {};
            const savedCurrentId = (typeof optSavedCurrentId === 'string' && optSavedCurrentId) ?
                optSavedCurrentId :
                this.currentId;
            // 共享表里现在装的是保存那一刻当前场景那一份
            const fromTable = new Map();
            this.sceneVarIds.forEach(id => {
                if (canonical[id]) fromTable.set(id, this._cloneValue(canonical[id].value));
            });
            // 迁移：每个场景都留着它那一份，各自变成该场景的私有变量（无损）
            this.scenes.forEach(scene => {
                const saved = (values[scene.id] && typeof values[scene.id] === 'object') ?
                    values[scene.id] :
                    null;
                const bucket = new Map();
                this.sceneVarIds.forEach(id => {
                    if (saved && Object.prototype.hasOwnProperty.call(saved, id)) {
                        bucket.set(id, this._cloneValue(saved[id]));
                    } else if (scene.id === savedCurrentId && fromTable.has(id)) {
                        bucket.set(id, this._cloneValue(fromTable.get(id)));
                    } else {
                        bucket.set(id, this._cloneValue(template[id]));
                    }
                });
                ownedBy.set(scene.id, bucket);
            });
        }
        this._forkAllStageTables(ownedBy);
    }

    /**
     * 释放所有休眠 target，回到空状态。runtime.dispose() 在 stopAll() 之后调用。
     */
    disposeAll () {
        this.scenes.forEach(scene => {
            (scene.targets || []).forEach(target => this._disposeDormant(target));
            scene.targets = null;
            scene.layerOrder = null;
            // 卸载态那一份：快照字符串和钉住的 Asset 都是这份作品的，换作品必须放掉
            scene.json = null;
            scene.targetIds = null;
            scene.assets = null;
            scene.extensionIds = null;
            scene.broadcastIds = null;
            scene.variableIds = null;
            scene.opcodes = null;
            scene.sceneVarValues = null;
            scene.summary = null;
            scene.loadPromise = null;
        });
        // 不在场上的跨场景角色不属于任何场景记录，只有它们要在这里释放；
        // 还在 runtime.targets 里的那些由 runtime.dispose() 的循环处理
        this.shared.forEach(target => {
            if (this.runtime.targets.indexOf(target) === -1) this._disposeDormant(target);
        });
        this.shared = [];
        this.sharedLayerOrder = [];
        this.runtime.clearCloneCounter();
        this.liveCount = 1;
        this._pausedIds = null;
        this.pausedClock = false;
        this.sceneVarIds.clear();
        this._sceneVarShapes.clear();
        this._sceneVarGhosts.clear();
        this.drawables.clear();
        this.views.clear();
        this.scenes = [];
        this.currentId = null;
        this.editingId = null;
        this.entryId = null;
        this.previousId = null;
        this.params = {};
        this.pendingParams = {};
        this._pending = null;
        this._queuedBroadcasts.clear();
        // 换作品：积木搬过的记录指着的是旧作品的角色
        this._scriptMoves.clear();
        this._pendingMoveRestores.clear();
        this._emitScenesUpdate();
    }

    /**
     * 作品装载完成后建立场景记录。此时入口场景（顶层 targets）已经在 runtime.targets 里，
     * 其它场景由 VM 反序列化成休眠 target 交进来。
     *
     * 容错：没有 scenes 就是单个「主场景」；缺 id 补 uid；重名加后缀；
     * 没有 targets 的项不是恰好一个时，以顶层 targets 为入口（优先取 id === entryScene 的那项做记录）；
     * entryScene / currentScene 无效则退回第一个；播放器模式不认 currentScene。
     * @param {{scenesJson: ?Array.<object>, entryScene: ?string, currentScene: ?string,
     *     sceneVars: ?object, dormantScenes: Array.<{id: ?string, name: ?string,
     *     targets: Array.<RenderedTarget>, layerOrder: ?Array.<RenderedTarget>,
     *     sceneVariables: ?object}>}} info 装载结果。dormantScenes[i].sceneVariables 是那个场景
     *     自己那一份私有变量（version 2 的格式，见 loadSceneVars）
     */
    initAfterLoad (info) {
        const runtime = this.runtime;
        const opts = info || {};
        const scenesJson = Array.isArray(opts.scenesJson) ? opts.scenesJson : null;
        const dormant = (Array.isArray(opts.dormantScenes) ? opts.dormantScenes : []).filter(d => d);

        this.scenes = [];
        this.currentId = null;
        this.editingId = null;
        this.entryId = null;
        this.previousId = null;
        this.params = {};
        this.pendingParams = {};
        this._pending = null;
        this._queuedBroadcasts.clear();
        this._scriptMoves.clear();
        this._pendingMoveRestores.clear();
        this.shared = [];
        this.sharedLayerOrder = [];
        // 场景记录还没建起来，先把注册表清空；真正读回 sceneVars 要等场景与舞台都到位（见下面）
        this.sceneVarIds = new Set();
        this._sceneVarShapes = new Map();
        this._sceneVarGhosts = new Map();
        this._deletedSceneVars = new Set();

        const usedIds = new Set();
        const usedNames = [];
        const claimId = id => {
            let out = (typeof id === 'string' && id && !usedIds.has(id)) ? id : uid();
            while (usedIds.has(out)) out = uid();
            usedIds.add(out);
            return out;
        };
        const claimName = name => {
            const base = (typeof name === 'string' && name.trim()) || DEFAULT_SCENE_NAME;
            const out = StringUtil.unusedName(base, usedNames);
            usedNames.push(out);
            return out;
        };
        const makeDormant = (record, item) => {
            const targets = (record.targets || []).filter(t => t);
            if (!targets.some(t => t.isStage)) {
                // 没有舞台的场景唤醒时 getTargetForStage() 会是空的，装不进去。
                log.warn('SceneManager: dormant scene without a stage was dropped');
                targets.forEach(t => this._disposeDormant(t));
                return null;
            }
            const scene = Array.isArray(record.layerOrder) ?
                initRunState({
                    id: null,
                    name: null,
                    targets,
                    layerOrder: this._withStageFirst(targets, record.layerOrder.filter(t => t)),
                    editingTargetId: null
                }, 'dormant') :
                this._makeScene(null, null, targets);
            targets.forEach(t => {
                if (typeof t.layerOrder === 'number') delete t.layerOrder;
            });
            scene.id = claimId(record.id || (item && item.id));
            scene.name = claimName(record.name || (item && item.name));
            // 这个场景自己那一份私有变量（version 2 的舞台 JSON 里带着，没并进共享表）。
            // 重号时 claimId 会换掉 scene.id，所以只能在这里、拿到最终 id 之后认领
            scene.loadedSceneVars = record.sceneVariables || null;
            return scene;
        };

        const built = [];
        let activeScene = null;
        if (scenesJson && scenesJson.length > 0) {
            const byId = new Map();
            const anonymous = [];
            dormant.forEach(record => {
                if (typeof record.id === 'string' && record.id && !byId.has(record.id)) {
                    byId.set(record.id, record);
                } else {
                    anonymous.push(record);
                }
            });
            const items = scenesJson.filter(item => item && typeof item === 'object');
            const activeItems = items.filter(item => !Array.isArray(item.targets));
            let activeItem = null;
            if (activeItems.length === 1) {
                activeItem = activeItems[0];
            } else if (activeItems.length > 1) {
                activeItem = activeItems.find(item => item.id === opts.entryScene) || null;
            }
            for (const item of items) {
                if (Array.isArray(item.targets)) {
                    let record = null;
                    if (typeof item.id === 'string' && byId.has(item.id)) {
                        record = byId.get(item.id);
                        byId.delete(item.id);
                    } else if (anonymous.length > 0) {
                        record = anonymous.shift();
                    }
                    // 没有记录 = 该场景校验失败被 VM 跳过了
                    if (!record) continue;
                    const scene = makeDormant(record, item);
                    if (scene) built.push(scene);
                } else if (item === activeItem) {
                    activeScene = initRunState({
                        id: claimId(item.id),
                        name: claimName(item.name),
                        targets: null,
                        layerOrder: null,
                        editingTargetId: null
                    }, 'live');
                    built.push(activeScene);
                }
                // 其它没有 targets 的项没有内容，丢弃
            }
            // VM 交进来但 JSON 里对不上号的记录也不能漏，否则 target 泄漏
            byId.forEach(record => {
                const scene = makeDormant(record, null);
                if (scene) built.push(scene);
            });
            anonymous.forEach(record => {
                const scene = makeDormant(record, null);
                if (scene) built.push(scene);
            });
        } else {
            dormant.forEach(record => {
                const scene = makeDormant(record, null);
                if (scene) built.push(scene);
            });
        }
        if (!activeScene) {
            activeScene = initRunState({
                id: claimId(null),
                name: claimName(DEFAULT_SCENE_NAME),
                targets: null,
                layerOrder: null,
                editingTargetId: null
            }, 'live');
            built.unshift(activeScene);
        }

        this.scenes = built;
        this.currentId = activeScene.id;
        // 装载是一份全新的作品：编辑场景与前台一起落在活动场景上，下面那次 'load' 切换两个都跟着走
        this.editingId = activeScene.id;
        this._recountLive();
        const entry = typeof opts.entryScene === 'string' ? this._byId(opts.entryScene) : null;
        this.entryId = entry ? entry.id : this.scenes[0].id;
        // 场景记录建好了，先把归属标到每个 target 上，后面的跨场景角色认领、切换都靠它。
        // 活动场景要显式把在场的那一批交进去，不能走 _targetsOf：那条路按 sceneId 分组，
        // 而同一个 runtime 上再装一次时 target 身上还留着上一份场景记录的 id，一个都认不回来。
        // 装载是从零开始的，此刻只有活动场景是 live，在场的就全是它的（跨场景角色紧接着被
        // _adoptSharedOnLoad 改判成 '*'）。
        this.scenes.forEach(scene => {
            this._claimTargets(scene, scene === activeScene ? runtime.targets.slice() : null);
        });
        this._adoptSharedOnLoad();
        /*
         * 所有舞台此刻还共用一张表，在这里拆成每个场景一份。
         * 新格式（version 2）里每个场景自己那一份场景变量由 VM 从它的舞台 JSON 拆出来交进
         * ownSceneVars（没有并进共享表）；老格式（version 1）靠 sceneVars.values 迁移，
         * 而共享表里装的是保存时那个场景（currentScene）的值 —— 落地的活动场景却是入口场景，
         * 两者不同时要把那一份认到正主名下，否则播放器模式（不认 currentScene）会把别的场景
         * 那一份当成入口场景的。
         */
        const ownByScene = new Map();
        this.scenes.forEach(scene => {
            if (scene.loadedSceneVars) ownByScene.set(scene.id, scene.loadedSceneVars);
            delete scene.loadedSceneVars;
        });
        this.loadSceneVars(opts.sceneVars || null,
            typeof opts.currentScene === 'string' ? opts.currentScene : null,
            ownByScene);
        let desiredId = this.entryId;
        if (!runtime.isPlayerOnly && typeof opts.currentScene === 'string') {
            const current = this._byId(opts.currentScene);
            if (current) desiredId = current.id;
        }
        if (desiredId !== this.currentId) {
            this.switchTo(desiredId, {source: 'load', fireHats: false});
        }
        this._emitScenesUpdate();
    }

    // ------------------------------------------------------------------
    // 内部工具
    // ------------------------------------------------------------------

    /**
     * 作品装载走了没有调 initAfterLoad 的路径（sb2、外部直接 addTarget）时，舞台上的那组 target
     * 还没有场景记录；第一次增删改之前先把它记成隐式的「主场景」，否则新建的场景会成为唯一记录。
     */
    _ensureBaseline () {
        if (this.scenes.length > 0 || !this.runtime.targets.some(t => t.isStage)) return;
        const scene = initRunState({
            id: uid(),
            name: DEFAULT_SCENE_NAME,
            targets: null,
            layerOrder: null,
            editingTargetId: null
        }, 'live');
        this.scenes.push(scene);
        this.currentId = scene.id;
        this.editingId = scene.id;
        this.entryId = scene.id;
        this._claimTargets(scene);
    }

    /**
     * @param {string} id 场景 id（不按名字找）
     * @returns {?Scene} 场景
     */
    _byId (id) {
        return this.scenes.find(s => s.id === id) || null;
    }

    /**
     * 把一批 target 记到某个场景名下。`target.sceneId` 是缓存，本方法是唯一的写入口：
     * 漏标一处，定域的 startHats 就会漏掉那个角色、按名字找角色会找到别的场景那个。
     * 跨场景角色不经过这里，它的归属由 sceneSet 推导。
     * @param {?Scene} scene 场景
     * @param {Array.<RenderedTarget>=} optTargets 只标这些；不给就标这个场景当前持有的全部
     */
    _claimTargets (scene, optTargets) {
        if (!scene) return;
        const targets = optTargets || this._targetsOf(scene);
        targets.forEach(target => {
            target.sceneId = scene.id;
            // 克隆体跟着本体：它也在 runtime.targets 里，同样要能被定域查询命中
            if (target.sprite && target.isOriginal) {
                target.sprite.clones.forEach(clone => {
                    clone.sceneId = scene.id;
                });
            }
        });
    }

    /**
     * 一批在场 target 里属于某个场景的那些。多个场景同时在场之后，
     * `runtime.targets` 里各场景的 target 是混在一起的，只能按 sceneId 分组。
     *
     * 装载路径（`_claimTargets` 之前）建的 target 还没有 sceneId，把它们算给前台场景：
     * 那正是「只有一个场景在场」时的老行为。
     * @param {Array.<RenderedTarget>} list runtime.targets 或 executableTargets
     * @param {Scene} scene 场景
     * @param {boolean} originalsOnly 只要原始 target（面板 / 图层记录用），false 时连克隆体一起
     * @returns {Array.<RenderedTarget>} 这个场景的 target，原次序
     */
    _pickScene (list, scene, originalsOnly) {
        const foreground = scene.id === this.currentId;
        return list.filter(t => {
            if (originalsOnly && !t.isOriginal) return false;
            if (this.isSharedTarget(t.isOriginal ? t : (t.sprite && t.sprite.clones[0]))) return false;
            return t.sceneId === scene.id || (foreground && !t.sceneId);
        });
    }

    /**
     * 场景的原始 target，面板顺序。在场的场景从 runtime.targets 取。
     * @param {Scene} scene 场景
     * @returns {Array.<RenderedTarget>} target
     */
    _targetsOf (scene) {
        if (scene.state !== 'live') return scene.targets || [];
        return this._pickScene(this.runtime.targets, scene, true);
    }

    /**
     * 场景的原始 target，图层顺序。在场的场景从 executableTargets 取。
     * @param {Scene} scene 场景
     * @returns {Array.<RenderedTarget>} target
     */
    _layerOf (scene) {
        if (scene.state !== 'live') return scene.layerOrder || [];
        return this._pickScene(this.runtime.executableTargets, scene, false).filter(t => t.isOriginal);
    }

    /**
     * 场景在场上的全部 target，含克隆体，执行序（= 图层顺序）。建 / 销毁 drawable 要按它走。
     * @param {Scene} scene 场景
     * @returns {Array.<RenderedTarget>} target
     */
    _executablesOf (scene) {
        if (scene.state !== 'live') return [];
        return this._pickScene(this.runtime.executableTargets, scene, false);
    }

    /**
     * 规整一份图层顺序：舞台第一（moveExecutable 假设 executableTargets[0] 是舞台），
     * 只含 targets 里的 target，漏掉的补到最后。
     * @param {Array.<RenderedTarget>} targets 全部 target
     * @param {Array.<RenderedTarget>} layerOrder 期望的顺序
     * @returns {Array.<RenderedTarget>} 规整后的顺序
     */
    _withStageFirst (targets, layerOrder) {
        const stage = targets.find(t => t.isStage) || null;
        const rest = layerOrder.filter(t => t !== stage && targets.indexOf(t) !== -1);
        targets.forEach(t => {
            if (t !== stage && rest.indexOf(t) === -1) rest.push(t);
        });
        return stage ? [stage].concat(rest) : rest;
    }

    /**
     * 用反序列化出来的 target 建场景记录：图层顺序按每个 target 的数字 layerOrder 升序，然后删掉那个字段。
     * @param {?string} id 场景 id
     * @param {?string} name 场景名
     * @param {Array.<RenderedTarget>} targets 面板顺序的 target
     * @returns {Scene} 场景记录
     */
    _makeScene (id, name, targets) {
        const stage = targets.find(t => t.isStage) || null;
        const sprites = targets
            .filter(t => t !== stage)
            .map((t, i) => ({t, i, order: typeof t.layerOrder === 'number' ? t.layerOrder : Infinity}))
            .sort((a, b) => (a.order - b.order) || (a.i - b.i))
            .map(entry => entry.t);
        targets.forEach(t => {
            delete t.layerOrder;
        });
        return initRunState({
            id,
            name,
            targets: targets.slice(),
            layerOrder: stage ? [stage].concat(sprites) : sprites,
            editingTargetId: null
        }, 'dormant');
    }

    /**
     * @param {string} name 想要的名字
     * @returns {string} 没被用过的名字
     */
    _freeName (name) {
        const base = (typeof name === 'string' && name.trim()) || '场景';
        return StringUtil.unusedName(base, this.scenes.map(s => s.name));
    }

    /**
     * 场景积木用到的扩展要装好，否则切过去后积木没有实现。加载失败只警告。
     * @param {{extensionIDs: Set.<string>, extensionURLs: Map.<string, string>}} extensions 累加器
     * @returns {Promise} 全部尝试完
     */
    _loadExtensions (extensions) {
        const manager = this.runtime.extensionManager;
        if (!manager) return Promise.resolve();
        const promises = [];
        extensions.extensionIDs.forEach(id => {
            if (manager.isExtensionLoaded(id)) return;
            let url = id;
            if (!manager.isBuiltinExtension(id) && extensions.extensionURLs.get(id)) {
                url = extensions.extensionURLs.get(id);
            }
            promises.push(Promise.resolve()
                .then(() => manager.loadExtensionURL(url))
                .catch(err => log.warn(`场景用到的扩展加载失败：${id}`, err)));
        });
        return Promise.all(promises);
    }

    /**
     * 复制一个 target 成休眠状态：新 sprite（积木、造型、声音各一份）+ 逐字段拷贝。
     * 舞台不调 duplicateVariables——它会重编 id 并改写舞台积木的引用；全局变量沿用同一批实例，
     * 场景变量由调用方 _forkSceneStage 换成副本自己的那一份。
     * @param {RenderedTarget} source 源 target
     * @returns {Promise.<RenderedTarget>} 已 detach 的副本
     */
    async _cloneTarget (source) {
        const newSprite = await source.sprite.duplicate();
        // duplicate() 按活动场景去重名字；复制到别的场景不需要，名字由调用方在目标场景内去重
        newSprite.name = source.sprite.name;
        const target = newSprite.createClone(source.isStage ?
            StageLayering.BACKGROUND_LAYER :
            StageLayering.SPRITE_LAYER);
        target.isStage = source.isStage;
        target.x = source.x;
        target.y = source.y;
        target.direction = source.direction;
        target._stretch = source._stretch.slice();
        target.rotationCenterOffset = source.rotationCenterOffset.slice();
        target.bubbleStyle = source.bubbleStyle ? Object.assign({}, source.bubbleStyle) : null;
        target.size = source.size;
        target.size2d = source.size2d;
        target.visible = source.visible;
        target.draggable = source.draggable;
        target.rotationStyle = source.rotationStyle;
        target.currentCostume = source.currentCostume;
        target.effects = Object.assign({}, source.effects);
        target.tempo = source.tempo;
        target.volume = source.volume;
        target.videoState = source.videoState;
        target.videoTransparency = source.videoTransparency;
        target.textToSpeechLanguage = source.textToSpeechLanguage;
        target.extractProperties = Object.assign({}, source.extractProperties);
        target.extensionStorage = JSON.parse(JSON.stringify(source.extensionStorage || {}));
        this._copyComments(source, target);
        target.variables = source.isStage ?
            Object.assign({}, source.variables) :
            source.duplicateVariables(target.id, target.blocks);
        target.detachFromStage();
        return target;
    }

    /**
     * 注释跟着积木走。sprite.duplicate() 不暴露新旧积木 id 的对应表，但它按 Object.keys 顺序
     * 逐个 createBlock，两个容器的键序一一对应，据此换算积木注释的锚点。
     * @param {RenderedTarget} source 源 target
     * @param {RenderedTarget} target 副本
     */
    _copyComments (source, target) {
        const oldIds = Object.keys(source.blocks._blocks);
        const newIds = Object.keys(target.blocks._blocks);
        const idMap = new Map();
        if (oldIds.length === newIds.length) {
            oldIds.forEach((oldId, i) => idMap.set(oldId, newIds[i]));
        }
        Object.keys(source.comments).forEach(commentId => {
            const comment = source.comments[commentId];
            let blockId = null;
            if (comment.blockId) {
                blockId = idMap.get(comment.blockId) || null;
                // 找不到锚点的积木注释挂不上去，只能放弃
                if (!blockId) return;
            }
            target.createComment(uid(), blockId, comment.text, comment.x, comment.y,
                comment.width, comment.height, comment.minimized, true);
        });
    }

    /**
     * 把一个角色放进场景：在场的场景就装进 runtime（前台才建 drawable），否则追加到休眠列表末尾。
     * @param {RenderedTarget} target 已 detach 的角色
     * @param {Scene} scene 目标场景
     * @returns {boolean} 是否放进了在场的场景
     */
    _placeSpriteInScene (target, scene) {
        const runtime = this.runtime;
        const live = scene.state === 'live';
        this._claimTargets(scene, [target]);
        if (live) {
            // 后台场景不该凭空多一个 drawable 出现在前台画面上
            if (scene.id === this.currentId) target.attachToStage();
            runtime.addTarget(target);
        } else {
            scene.targets.push(target);
            scene.layerOrder = (scene.layerOrder || []).concat([target]);
        }
        // 全局变量表跨场景共享，冲突规则对休眠场景同样成立
        target.fixUpVariableReferences();
        return live;
    }

    /**
     * 角色进出活动场景之后：监视器缓存里存着 target 引用，要重建；记录本身没变，运行时不会自己发
     * MONITORS_UPDATE，GUI 要靠这一次按新的归属重新筛一遍。
     */
    _refreshMonitors () {
        const runtime = this.runtime;
        runtime.monitorBlocks.resetCache();
        runtime.emit(MONITORS_UPDATE, runtime.getMonitorState());
    }

    /**
     * 删场景后，引用它的场景菜单改成显示它的名字：积木变成可读的空操作，而不是显示裸 id。
     * @param {string} sceneId 被删场景 id
     * @param {string} name 被删场景名
     */
    _replaceSceneMenuValues (sceneId, name) {
        const runtime = this.runtime;
        this.allOriginalTargets().forEach(target => {
            const blocks = target.blocks._blocks;
            const changes = new StateManager();
            let changed = false;
            Object.keys(blocks).forEach(blockId => {
                const block = blocks[blockId];
                if (!block || typeof block.opcode !== 'string' || !block.fields) return;
                if (block.opcode.indexOf(SCENE_MENU_OPCODE_PREFIX) !== 0) return;
                Object.keys(block.fields).forEach(fieldName => {
                    const field = block.fields[fieldName];
                    if (!field || field.value !== sceneId) return;
                    field.value = name;
                    changes.set(blockId, {[JSON.stringify(['fields', fieldName, 'value'])]: name});
                    changed = true;
                });
            });
            if (!changed) return;
            target.blocks.resetCache();
            if (runtime.emitTargetBlocksChanged) {
                runtime.emitTargetBlocksChanged(target.originalTargetId, ['update', changes.state]);
            }
        });
    }

    /**
     * @param {?(string|Array.<string>|Set.<string>)} spec 用户给的名单
     * @returns {?(string|Set.<string>)} '*'、场景 id 集合，或 null（不存在的场景 id 丢弃，丢空了算 null）
     */
    _normalizeSceneSet (spec) {
        if (spec === '*') return '*';
        if (spec === null || typeof spec === 'undefined') return null;
        const raw = (spec instanceof Set) ? Array.from(spec) : spec;
        if (!Array.isArray(raw)) return null;
        const set = new Set();
        raw.forEach(id => {
            const scene = typeof id === 'string' ? this._byId(id) : null;
            if (scene) set.add(scene.id);
        });
        return set.size === 0 ? null : set;
    }

    /**
     * 切到 toId 时留在场上不动的那些跨场景角色。
     * @param {?string} toId 目标场景 id
     * @returns {Set.<RenderedTarget>} 原地不动的角色
     */
    _stayingShared (toId) {
        if (typeof toId !== 'string' || !toId) return new Set();
        const runtime = this.runtime;
        return new Set(this.shared.filter(t =>
            runtime.targets.indexOf(t) !== -1 && this.isInScene(t, toId)));
    }

    /**
     * 记下跨场景角色当前的相对图层次序。不在场上的按老次序排在前面（回来时靠后显示）。
     */
    _captureSharedLayerOrder () {
        const present = this.runtime.executableTargets.filter(t => t.isOriginal && this.isSharedTarget(t));
        const absent = this.sharedLayerOrder.filter(t => this.isSharedTarget(t) && present.indexOf(t) === -1);
        this.sharedLayerOrder = absent.concat(present);
    }

    /**
     * @returns {Array.<RenderedTarget>} 跨场景角色按图层次序；没记过的排在最后
     */
    _sharedInLayerOrder () {
        const ordered = this.sharedLayerOrder.filter(t => this.isSharedTarget(t));
        this.shared.forEach(t => {
            if (ordered.indexOf(t) === -1) ordered.push(t);
        });
        return ordered;
    }

    /**
     * 把名单里写着新场景、但还不在场上的跨场景角色装回来。
     * @param {string} toId 新场景 id
     */
    _enterSharedTargets (toId) {
        const runtime = this.runtime;
        this._sharedInLayerOrder().forEach(target => {
            if (runtime.targets.indexOf(target) !== -1) return;
            if (!this.isInScene(target, toId)) return;
            target.attachToStage();
            runtime.addTarget(target);
        });
    }

    /**
     * 名单改了之后：该在场上的装上，不该在的摘下来。
     * @param {RenderedTarget} target 跨场景角色
     * @returns {boolean} 是否动了
     */
    _reconcileShared (target) {
        const runtime = this.runtime;
        const onStage = runtime.targets.indexOf(target) !== -1;
        const wanted = this.currentId !== null && this.isInScene(target, this.currentId);
        if (onStage === wanted) return false;
        if (wanted) {
            target.attachToStage();
            runtime.addTarget(target);
        } else {
            this._detachFromActiveScene(target);
        }
        return true;
    }

    /**
     * 把一个角色从活动场景上摘下来休眠（线程、克隆体、执行序、编辑目标一并处理）。
     * @param {RenderedTarget} target 在场上的原始 target
     */
    _detachFromActiveScene (target) {
        const runtime = this.runtime;
        runtime.stopForTarget(target);
        target.sprite.clones.filter(c => c !== target).forEach(c => runtime.disposeTarget(c));
        runtime.removeExecutable(target);
        runtime.targets = runtime.targets.filter(t => t !== target);
        const scene = this.current();
        if (runtime._editingTarget === target && scene) this._restoreEditingTarget(scene, true);
        target.detachFromStage();
    }

    /**
     * 变回单场景角色：归当前场景（当前场景永远是活动的，所以就是装回舞台）。
     * @param {RenderedTarget} target target
     */
    _returnToCurrentScene (target) {
        const runtime = this.runtime;
        const scene = this.current();
        // 不再是跨场景角色了，sceneId 不能再靠 sceneSet 推导，要落到当前场景上
        this._claimTargets(scene, [target]);
        if (!scene || runtime.targets.indexOf(target) !== -1) return;
        target.attachToStage();
        runtime.addTarget(target);
    }

    /**
     * 收进跨场景那一组：先从它原来的场景记录里摘掉（舞台上的状态不动）。
     * @param {RenderedTarget} target target
     * @param {?(string|Set.<string>)} spec 名单，模块角色传 null（它的 getter 恒为 '*'）
     */
    /**
     * 新加的场景（导入、从快照装回）里的模块角色收进跨场景角色，和装载作品时 `_adoptSharedOnLoad` 同一条规则。
     * @param {Scene} scene 刚登记的场景
     */
    _adoptImportedModules (scene) {
        const modules = (scene.targets || []).filter(t => t && t.isModule && t.isOriginal !== false);
        if (modules.length === 0) return;
        // sceneOfTarget 对 sceneId 为 '*' 的模块找不到这个场景，_adoptShared 摘不掉它：这里先摘
        scene.targets = scene.targets.filter(t => modules.indexOf(t) === -1);
        if (scene.layerOrder) scene.layerOrder = scene.layerOrder.filter(t => modules.indexOf(t) === -1);
        modules.forEach(target => {
            this._adoptShared(target, null);
            this._reconcileShared(target);
        });
    }

    _adoptShared (target, spec) {
        if (this.isSharedTarget(target)) return;
        const from = this.sceneOfTarget(target.id);
        if (from && from.targets) {
            from.targets = from.targets.filter(t => t !== target);
            from.layerOrder = (from.layerOrder || []).filter(t => t !== target);
        }
        if (target.sprite) target.sprite.sceneSet = spec;
        this.shared.push(target);
        this.sharedLayerOrder.push(target);
    }

    /**
     * 装载收尾：把 sb3 写在 target 上的 `sceneSetJson`（存盘时的 `scenes` 键）兑现成名单，
     * 模块角色一并收进来，然后按当前场景决定谁在场上。
     */
    _adoptSharedOnLoad () {
        const candidates = this.runtime.targets.filter(t => t.isOriginal);
        this.scenes.forEach(scene => (scene.targets || []).forEach(t => candidates.push(t)));
        candidates.forEach(target => {
            let spec = null;
            if (typeof target.sceneSetJson !== 'undefined') {
                spec = this._normalizeSceneSet(target.sceneSetJson);
                delete target.sceneSetJson;
            }
            if (target.isStage) return;
            // 名单空了（指向的场景都不在了）就留在它现在待的地方，也就是入口场景
            if (spec === null && !target.isModule) return;
            this._adoptShared(target, spec);
        });
        this.shared.slice().forEach(target => this._reconcileShared(target));
    }

    /**
     * 删场景：从每个名单里去掉这个 id；名单空了的角色归当前场景，变回单场景角色。
     * @param {string} sceneId 被删场景 id
     */
    _forgetSceneFromSceneSets (sceneId) {
        const orphans = [];
        this.shared.forEach(target => {
            const set = target.sprite ? target.sprite.sceneSet : null;
            if (!set || set === '*') return;
            if (!set.delete(sceneId)) return;
            if (set.size === 0) orphans.push(target);
        });
        orphans.forEach(target => {
            log.warn(`SceneManager: 「${target.getName()}」的场景名单空了，归入当前场景`);
            this.forgetSharedTarget(target);
            target.sprite.sceneSet = null;
            this._returnToCurrentScene(target);
        });
        if (orphans.length > 0) this._refreshMonitors();
    }

    /**
     * 记住一个场景变量的名字与类型：卸载过的场景把实例带走之后，占位实例还得照着它建。
     * @param {Variable} variable 真实例
     */
    _rememberSceneVarShape (variable) {
        // 占位实例也认：它的名字和类型就是照这份形状建的（装载时前台表里放的正是它）
        if (!variable) return;
        this._sceneVarShapes.set(variable.id, {
            name: variable.name,
            type: variable.type,
            targetId: variable.targetId
        });
        const ghost = this._sceneVarGhosts.get(variable.id);
        if (ghost) ghost.name = variable.name;
    }

    /**
     * 这个 id 的占位实例（每个 id 一个，各场景共用 —— 它没有状态）。
     * @param {string} id 变量 id
     * @returns {?Variable} 占位实例；形状认不出来时 null
     */
    _ghostFor (id) {
        let ghost = this._sceneVarGhosts.get(id);
        if (ghost) return ghost;
        const shape = this._sceneVarShapes.get(id);
        if (!shape) return null;
        ghost = Variable.makeSceneGhost(id, shape.name, shape.type, shape.targetId, () => this._realSceneVar(id));
        this._sceneVarGhosts.set(id, ghost);
        return ghost;
    }

    /**
     * 这个场景变量在它自己那个场景里的真实例。占位实例照着它回答 `_slot`（槽模式），
     * 免得编译产物换个场景跑时判据分叉。装载着的场景里没有就返回 null。
     * @param {string} id 变量 id
     * @returns {?Variable} 真实例
     */
    _realSceneVar (id) {
        for (let i = 0; i < this.scenes.length; i++) {
            const stage = this.stageOfScene(this.scenes[i]);
            if (!stage) continue;
            const own = stage.variables[id];
            if (own && !Variable.isSceneGhost(own)) return own;
        }
        return null;
    }

    /**
     * 往变量表里放一个真条目（可枚举：积木栏、序列化都看得见）。
     * 不能直接 `table[id] = v` —— 那个位置上可能是不可枚举的占位实例，赋值不会改回可枚举，
     * 变量就此从积木栏和存盘里消失。
     * @param {object} table 变量表
     * @param {string} id 变量 id
     * @param {Variable} variable 变量
     */
    _putReal (table, id, variable) {
        Object.defineProperty(table, id, {
            value: variable,
            writable: true,
            enumerable: true,
            configurable: true
        });
    }

    /**
     * 往变量表里放一个占位实例（不可枚举：只有 hasOwnProperty 和按 id 取值看得见）。
     * @param {object} table 变量表
     * @param {string} id 变量 id
     * @returns {boolean} 放没放成（形状认不出来时不放）
     */
    _putGhost (table, id) {
        const ghost = this._ghostFor(id);
        if (!ghost) return false;
        if (table[id] === ghost) return true;
        Object.defineProperty(table, id, {
            value: ghost,
            writable: true,
            enumerable: false,
            configurable: true
        });
        return true;
    }

    /**
     * 给一张表补上所有「别处的场景变量」的占位实例。
     * @param {object} table 变量表
     */
    _fillGhosts (table) {
        if (this.sceneVarIds.size === 0) return;
        this.sceneVarIds.forEach(id => {
            if (Object.prototype.hasOwnProperty.call(table, id)) return;
            this._putGhost(table, id);
        });
    }

    /**
     * 这个场景是不是这个场景变量的主人（表里那一条是真条目，不是占位实例）。
     * 卸载态的场景没有舞台了，看卸载那一刻记下的那份值。
     * @param {Scene} scene 场景记录
     * @param {string} id 变量 id
     * @returns {boolean} 是不是主人
     */
    _ownsSceneVar (scene, id) {
        if (!scene) return false;
        if (isSnapshotted(scene)) return Boolean(scene.sceneVarValues && scene.sceneVarValues.has(id));
        const stage = this.stageOfScene(scene);
        if (!stage) return false;
        const own = stage.variables[id];
        return Boolean(own) && !Variable.isSceneGhost(own);
    }

    /**
     * @param {string} id 变量 id
     * @returns {boolean} 还有没有场景持有它
     */
    _anySceneOwns (id) {
        return this.scenes.some(scene => this._ownsSceneVar(scene, id));
    }

    /**
     * 场景变量改回全局：当前这一份铺到每一张表上（同一个实例）。
     * @param {string} id 变量 id
     * @param {Variable} variable 当前场景那一份
     */
    _spreadGlobal (id, variable) {
        this.scenes.forEach(scene => {
            const stage = this.stageOfScene(scene);
            if (!stage) return;
            this._putReal(stage.variables, id, variable);
        });
    }

    /**
     * 造一个场景变量在某个场景里的实例。
     * @param {string} id 变量 id
     * @param {*} value 初值
     * @returns {?Variable} 新实例；形状认不出来时 null
     */
    _makeSceneVarInstance (id, value) {
        const shape = this._sceneVarShapes.get(id);
        if (!shape) return null;
        const copy = new Variable(id, shape.name, shape.type, false, shape.targetId);
        // 列表必须是新数组：两个场景读写同一个数组就不叫「各一份」了
        if (typeof value !== 'undefined') copy.value = this._cloneValue(value);
        return copy;
    }

    /**
     * 让一个场景的舞台拿到属于它自己的变量表：全局条目与参照表指向同一个 `Variable` 实例，
     * 自己那些场景变量各造一个实例，别处的场景变量放不可枚举的占位实例。
     * @param {Target} stage 目标舞台
     * @param {object} canonical 参照表（前台舞台那一张）
     * @param {?Map.<string, *>} own 这个场景持有的场景变量与初值；null = 一个都不持有
     */
    _forkStageTable (stage, canonical, own) {
        const table = {};
        Object.keys(canonical).forEach(id => {
            const source = canonical[id];
            if (!source || this.sceneVarIds.has(id)) return;
            table[id] = source;
        });
        this.sceneVarIds.forEach(id => {
            let mine = (own && own.has(id)) ? this._makeSceneVarInstance(id, own.get(id)) : null;
            if (!mine) {
                /*
                 * own 没提到的 id：这张表里如果已经有一份**属于这个场景自己**的实例
                 * （不是参照表里那一个、也不是占位实例），留着它。再 fork 一次不该把这个场景
                 * 的私有变量连值一起抹掉 —— 那是丢用户数据。
                 */
                const existing = stage.variables[id];
                if (existing && existing !== canonical[id] && !Variable.isSceneGhost(existing)) {
                    mine = existing;
                }
            }
            if (mine) {
                this._putReal(table, id, mine);
            } else {
                this._putGhost(table, id);
            }
        });
        stage.variables = table;
        // 编译产物里拿着的是旧表里的变量对象
        if (this.runtime && this.runtime.invalidateCompiledInstances) this.runtime.invalidateCompiledInstances();
    }

    /**
     * 给一个场景的舞台换上属于它自己的变量表（新建场景、复制场景、重载场景用）。
     * @param {Scene} scene 场景记录
     * @param {?Map.<string, *>} own 这个场景持有的场景变量与初值；null = 一个都不持有
     */
    _forkSceneStage (scene, own) {
        const stage = this.stageOfScene(scene);
        const canonicalStage = this.runtime.getTargetForStage();
        if (!stage || !canonicalStage || stage === canonicalStage) return;
        this._forkStageTable(stage, canonicalStage.variables, own);
    }

    /**
     * 装载收尾：所有舞台现在共用一张表，把它拆成每个场景一份。
     * @param {Map.<string, Map.<string, *>>} ownedBy 每个场景持有哪些场景变量、值是多少
     */
    _forkAllStageTables (ownedBy) {
        const canonicalStage = this.runtime.getTargetForStage();
        if (!canonicalStage) return;
        const canonical = canonicalStage.variables;
        this.scenes.forEach(scene => {
            const stage = this.stageOfScene(scene);
            if (!stage || stage === canonicalStage) return;
            this._forkStageTable(stage, canonical, ownedBy.get(scene.id) || null);
        });
        // 前台舞台留着原来那些实例，只把不归它的场景变量换成占位实例、归它的把值摆正
        const mine = ownedBy.get(this.currentId) || null;
        this.sceneVarIds.forEach(id => {
            if (mine && mine.has(id)) {
                let variable = canonical[id];
                if (!variable || Variable.isSceneGhost(variable)) {
                    variable = this._makeSceneVarInstance(id, mine.get(id));
                    if (variable) this._putReal(canonical, id, variable);
                    return;
                }
                variable.value = this._cloneValue(mine.get(id));
                variable._monitorUpToDate = false;
                this._putReal(canonical, id, variable);
                return;
            }
            delete canonical[id];
            this._putGhost(canonical, id);
        });
    }

    /**
     * 复制场景 / 卸载场景用：拿一份某个场景此刻持有的场景变量值。
     * @param {string} sceneId 源场景 id
     * @returns {?Map.<string, *>} 值，没有场景变量时 null
     */
    _snapshotSceneVars (sceneId) {
        if (this.sceneVarIds.size === 0) return null;
        const stage = this.stageOfScene(this._byId(sceneId));
        if (!stage) return null;
        const out = new Map();
        this.sceneVarIds.forEach(id => {
            const variable = stage.variables[id];
            if (variable && !Variable.isSceneGhost(variable)) out.set(id, this._cloneValue(variable.value));
        });
        return out;
    }

    /**
     * 一个场景都不再持有的 id 不再算场景变量。删变量的路径不在这个文件里，序列化前兜一次底。
     */
    _pruneSceneVars () {
        if (this.sceneVarIds.size === 0) return;
        Array.from(this.sceneVarIds).forEach(id => {
            if (!this._anySceneOwns(id)) this.forgetSceneVar(id);
        });
    }

    /**
     * @param {*} value 变量值
     * @returns {*} 列表拷一份新数组，标量原样（两个场景不能共享同一个数组）
     */
    _cloneValue (value) {
        return Array.isArray(value) ? value.slice() : value;
    }

    /**
     * 序列化时判「这一份和模板一样，可以不写」。老版本里没去过的场景根本没有条目，
     * 靠这一条把存盘的字节保持一致。
     * @param {*} a 值
     * @param {*} b 值
     * @returns {boolean} 是不是同一个值
     */
    _valuesEqual (a, b) {
        if (Array.isArray(a) || Array.isArray(b)) {
            if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
            return a.every((item, i) => item === b[i]);
        }
        return a === b;
    }

    /**
     * 释放一个休眠 target。皮肤销毁可能因为从未建过皮肤而抛错，一个坏掉的不该拦住其它的。
     * @param {RenderedTarget} target 休眠 target
     */
    _disposeDormant (target) {
        try {
            target.dispose();
        } catch (err) {
            log.warn('SceneManager: failed to dispose a dormant target', err);
        }
    }

    /**
     * 增删改之后：通知 UI、按需重建积木栏（场景菜单变了）、把作品标脏。
     * @param {boolean} refreshToolbox 场景菜单是否变了
     */
    _afterEdit (refreshToolbox) {
        this._emitScenesUpdate();
        if (refreshToolbox) this.runtime.requestToolboxExtensionsUpdate();
        this.runtime.emitProjectChanged();
    }

    /**
     * 发 SCENES_UPDATE，负载是 list()。
     */
    _emitScenesUpdate () {
        this.runtime.emit(SCENES_UPDATE, this.list());
    }

    /**
     * 发 SCENE_STATE_UPDATE，负载是 states()。只在状态真的变了的时候发——
     * **绝不能每帧发**：GUI 收到就会重渲染整个场景面板。
     */
    _emitSceneStateUpdate () {
        this.runtime.emit(SCENE_STATE_UPDATE, this.states());
    }
}

module.exports = SceneManager;
