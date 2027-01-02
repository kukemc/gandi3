const EventEmitter = require('events');
const {OrderedMap} = require('immutable');
const ExtendedJSON = require('@turbowarp/json');
const uuid = require('uuid');

const ArgumentType = require('../extension-support/argument-type');
const Blocks = require('./blocks');
const {bindBroadcastParams} = require('../util/extensible-blocks');
const BlocksRuntimeCache = require('./blocks-runtime-cache');
const BlockType = require('../extension-support/block-type');
const Profiler = require('./profiler');
const Probe = require('./probe');
const FrameMeter = require('./frame-meter');
const Debugger = require('./debugger');
const Sequencer = require('./sequencer');
const execute = require('./execute.js');
const compilerExecute = require('../compiler/jsexecute');
const ScratchBlocksConstants = require('./scratch-blocks-constants');
const TargetType = require('../extension-support/target-type');
const Thread = require('./thread');
const log = require('../util/log');
const maybeFormatMessage = require('../util/maybe-format-message');
const StageLayering = require('./stage-layering');
const TilemapManager = require('./tilemap/manager');
const AnimationManager = require('./animation/manager');
const InputManager = require('./input/manager');
const Variable = require('./variable');
const xmlEscape = require('../util/xml-escape');
const ScratchLinkWebSocket = require('../util/scratch-link-websocket');
const FontManager = require('./tw-font-manager');
const fetchWithTimeout = require('../util/fetch-with-timeout');
const platform = require('./tw-platform.js');
// 碰撞诊断只读存档，不牵扯碰撞索引（索引还是懒建的）
const {explainTarget} = require('./collision-shapes');

// Virtual I/O devices.
const Clock = require('../io/clock');
const Cloud = require('../io/cloud');
const Keyboard = require('../io/keyboard');
const Mouse = require('../io/mouse');
const MouseWheel = require('../io/mouseWheel');
const UserData = require('../io/userData');
const Video = require('../io/video');
const Joystick = require('../io/joystick');

const CallbackListGenerator = require('../util/callback-list-generator');
const StringUtil = require('../util/string-util');
const LogSystem = require('../util/log-system');
const Gandi = require('../util/gandi');
const {emptyAliases, resolveAlias, withAncestors, findIndexByPath} = require('../util/folder-tree');
const AssetLibrary = require('./asset-library');
const uid = require('../util/uid');
const Color = require('../util/color');
const SceneManager = require('./scene-manager');
const SceneViews = require('./scene-view');
const {TargetLookup} = require('./target-lookup');
const GandiTargets = require('./gandi-targets');

const defaultBlockPackages = {
    scratch3_control: require('../blocks/scratch3_control'),
    scratch3_event: require('../blocks/scratch3_event'),
    scratch3_looks: require('../blocks/scratch3_looks'),
    scratch3_motion: require('../blocks/scratch3_motion'),
    scratch3_operators: require('../blocks/scratch3_operators'),
    scratch3_sound: require('../blocks/scratch3_sound'),
    scratch3_sensing: require('../blocks/scratch3_sensing'),
    scratch3_data: require('../blocks/scratch3_data'),
    scratch3_procedures: require('../blocks/scratch3_procedures'),
    scratch3_interpolation: require('../blocks/scratch3_interpolation')
};

const interpolate = require('./tw-interpolate');

/*
 * 量 dt 用的时钟。performance.now() 是单调的、亚毫秒精度；Date.now() 只有毫秒，而且
 * 系统校时会让它往回跳 —— 那样 dt 会变成负数。Node 16 以上也有 performance。
 */
const preciseNow = (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') ?
    () => performance.now() :
    () => Date.now();
const {loadCostume} = require('../import/load-costume');
const FrameLoop = require('./tw-frame-loop');
const {indexOfFromEnds, removeAt, insertAt} = require('../util/ordered-array');
const AsyncProcedure = require('./async-procedure');

// 延迟装载队列按帧步进；Node 下没有 requestAnimationFrame，用 setTimeout 垫。
// 以前这两个名字在本文件里没有定义，队列一开步就 ReferenceError，被 allSettled 的 catch 吞掉后
// 直接宣告 PROJECT_ASSETS_ASYNC_LOAD_DONE，排队的资源一个都没装。
const _requestAnimationFrame = typeof requestAnimationFrame === 'function' ?
    requestAnimationFrame :
    (f => setTimeout(f, 1000 / 60));
const _cancelAnimationFrame = typeof requestAnimationFrame === 'function' ?
    cancelAnimationFrame :
    clearTimeout;

const defaultExtensionColors = ['#0FBD8C', '#0DA57A', '#0B8E69'];

/** 跨场景角色的场景归属，见 engine/scene-manager.js。定域时它与任何场景互通。 */
const SHARED_SCENE_ID = SceneManager.SHARED_SCENE_ID;

/**
 * 克隆总量的全局硬顶是每场景额度的这个倍数。每个场景各有 maxClones 的额度（见 clonesAvailable），
 * 但同时跑很多场景时总量是实打实的显存，需要一个兜底。
 */
const CLONE_TOTAL_LIMIT_FACTOR = 3;

const COMMENT_CONFIG_MAGIC = ' // _twconfig_';

/**
 * Information used for converting Scratch argument types into scratch-blocks data.
 * @type {object.<ArgumentType, {shadowType: string, fieldType: string}>}
 */
const ArgumentTypeMap = (() => {
    const map = {};
    map[ArgumentType.ANGLE] = {
        shadow: {
            type: 'math_angle',
            // We specify fieldNames here so that we can pick
            // create and populate a field with the defaultValue
            // specified in the extension.
            // When the `fieldName` property is not specified,
            // the <field></field> will be left out of the XML and
            // the scratch-blocks defaults for that field will be
            // used instead (e.g. default of 0 for number fields)
            fieldName: 'NUM'
        }
    };
    map[ArgumentType.COLOR] = {
        shadow: {
            type: 'colour_picker',
            fieldName: 'COLOUR'
        }
    };
    map[ArgumentType.NUMBER] = {
        shadow: {
            type: 'math_number',
            fieldName: 'NUM'
        }
    };
    map[ArgumentType.STRING] = {
        shadow: {
            type: 'text',
            fieldName: 'TEXT'
        }
    };
    map[ArgumentType.BOOLEAN] = {
        check: 'Boolean'
    };
    map[ArgumentType.MATRIX] = {
        shadow: {
            type: 'matrix',
            fieldName: 'MATRIX'
        }
    };
    map[ArgumentType.NOTE] = {
        shadow: {
            type: 'note',
            fieldName: 'NOTE'
        }
    };
    map[ArgumentType.IMAGE] = {
        // Inline images are weird because they're not actually "arguments".
        // They are more analagous to the label on a block.
        fieldType: 'field_image'
    };
    map[ArgumentType.XIGUA_MATRIX] = {
        shadow: {
            type: 'xigua_matrix',
            fieldName: 'XIGUA_MATRIX'
        }
    };
    map[ArgumentType.XIGUA_WHITE_BOARD_NOTE] = {
        shadow: {
            type: 'xigua_white_board_note',
            fieldName: 'XIGUA_WHITE_BOARD_NOTE'
        }
    };
    /** CCW_HAT_PARAMETER ,only use for hat or event blocks
        makes block arguments as a temp reporter use like a event data receive
    */
    map[ArgumentType.CCW_HAT_PARAMETER] = {
        shadow: {
            type: 'ccw_hat_parameter',
            fieldName: 'VALUE'
        }
    };
    map[ArgumentType.COSTUME] = {
        shadow: {
            type: 'looks_costume',
            fieldName: 'COSTUME'
        }
    };
    map[ArgumentType.SOUND] = {
        shadow: {
            type: 'sound_sounds_menu',
            fieldName: 'SOUND_MENU'
        }
    };
    return map;
})();

/**
 * Type definition for all virtual I/O devices used by the runtime.
 * This allows type-safe access to each device, e.g. runtime.ioDevices.keyboard.
 * @typedef {Object} RuntimeIODevices
 * @property {Joystick} joystick
 * @property {Clock} clock
 * @property {Cloud} cloud
 * @property {Keyboard} keyboard
 * @property {Mouse} mouse
 * @property {MouseWheel} mouseWheel
 * @property {UserData} userData
 * @property {Video} video
 */

/**
 * A pair of functions used to manage the cloud variable limit,
 * to be used when adding (or attempting to add) or removing a cloud variable.
 * @typedef {object} CloudDataManager
 * @property {function} canAddCloudVariable A function to call to check that
 * a cloud variable can be added.
 * @property {function} addCloudVariable A function to call to track a new
 * cloud variable on the runtime.
 * @property {function} removeCloudVariable A function to call when
 * removing an existing cloud variable.
 * @property {function} hasCloudVariables A function to call to check that
 * the runtime has any cloud variables.
 * @property {function} getNumberOfCloudVariables A function that returns the
 * number of cloud variables in the project.
 */

/**
 * Creates and manages cloud variable limit in a project,
 * and returns two functions to be used to add a new
 * cloud variable (while checking that it can be added)
 * and remove an existing cloud variable.
 * These are to be called whenever attempting to create or delete
 * a cloud variable.
 * @param {Object} cloudOptions
 * @param {number} cloudOptions.limit Maximum number of cloud variables
 * @return {CloudDataManager} The functions to be used when adding or removing a
 * cloud variable.
 */
const cloudDataManager = cloudOptions => {
    let count = 0;

    const canAddCloudVariable = () => count < cloudOptions.limit;

    const addCloudVariable = () => {
        count++;
    };

    const removeCloudVariable = () => {
        count--;
    };

    const hasCloudVariables = () => count > 0;

    const getNumberOfCloudVariables = () => count;

    return {
        canAddCloudVariable,
        addCloudVariable,
        removeCloudVariable,
        hasCloudVariables,
        getNumberOfCloudVariables
    };
};

/**
 * Numeric ID for Runtime._step in Profiler instances.
 * @type {number}
 */
let stepProfilerId = -1;

/**
 * Numeric ID for Sequencer.stepThreads in Profiler instances.
 * @type {number}
 */
let stepThreadsProfilerId = -1;

/**
 * Numeric ID for the renderer's draw in Profiler instances.
 * @type {number}
 */
let rendererDrawProfilerId = -1;

/**
 * 两份「会发光的角色」是不是同一批（同样的对象、同样的顺序）。
 * @param {?Array<Target>} a 一份。
 * @param {?Array<Target>} b 另一份。
 * @returns {boolean} 是。
 */
const sameTargets = (a, b) => {
    if (a === null || b === null || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
};

/**
 * What runtime.threadMap used to be -- id -> live thread -- over the per-script records. Only the runtime's
 * own hot paths bypass it; everything here is for compatibility and walks the thread list.
 */
class LiveThreadMap {
    constructor (runtime) {
        this.runtime = runtime;
    }

    _entries () {
        const runtime = this.runtime;
        const entries = [];
        for (const thread of runtime.threads) {
            const record = thread._record;
            if (record !== null && record.live === thread && record.liveEpoch === runtime._liveEpoch) {
                entries.push([thread.getId(), thread]);
            }
        }
        return entries;
    }

    get size () {
        return this._entries().length;
    }

    get (id) {
        const entry = this._entries().find(e => e[0] === id);
        return entry ? entry[1] : undefined;
    }

    has (id) {
        return typeof this.get(id) !== 'undefined';
    }

    set (id, thread) {
        this.runtime._setLiveThread(thread);
        return this;
    }

    delete (id) {
        const thread = this.get(id);
        if (!thread) return false;
        this.runtime._clearLiveThread(thread, false);
        return true;
    }

    clear () {
        this.runtime._liveEpoch++;
    }

    forEach (fn, thisArg) {
        for (const [id, thread] of this._entries()) fn.call(thisArg, thread, id, this);
    }

    keys () {
        return this._entries().map(e => e[0])[Symbol.iterator]();
    }

    values () {
        return this._entries().map(e => e[1])[Symbol.iterator]();
    }

    entries () {
        return this._entries()[Symbol.iterator]();
    }

    [Symbol.iterator] () {
        return this.entries();
    }
}

/**
 * Manages targets, scripts, and the sequencer.
 * @constructor
 */
class Runtime extends EventEmitter {
    constructor () {
        super();

        /**
         * 删掉了、还没从 `_targets` 里挪走的 target。见 `targets`。
         * @type {Set<!Target>}
         */
        this._deadTargets = new Set();

        /**
         * `targets` 背后的数组，可能还夹着 `_deadTargets` 里的。只有按 id / 名字找角色这几个热路径直接读它
         * （跳过死的）：一帧里克隆体边删、别的脚本边按名字找角色（碰到、距离）时，每读一次 `targets`
         * 就换一次表，又退回每删一个复制一遍。别的地方一律读 `targets`。
         * @type {Array.<!Target>}
         */
        this._targets = [];

        /**
         * `_targets` 里活着的那些，给 disposeTarget 判「在不在表里」用。整张换表（`targets = …`）时重建。
         * @type {Set<!Target>}
         */
        this._targetSet = new Set();

        /**
         * 按 id / drawable / 名字找角色的缓存，见 `_targetLookup`。null 是还没建或作废了。
         * @type {?object}
         */
        this._lookup = null;

        /**
         * Target management and storage.
         *
         * 删克隆体原来每删一个就复制一遍整张表（不能原地删：社区扩展常拿着这张表边遍历边删克隆体，
         * 原地删会跳过下一个），场上五千个、一帧删一百个就是五十万次搬动。现在删的时候只记进
         * `_deadTargets`，下一次有人读 `targets` 时一次滤掉、换成新数组 —— 一帧删多少个都只复制一遍。
         * 读到的永远是不含死角色的新表，手里拿着的旧表照旧不变，和原来逐个换表时看到的一模一样。
         *
         * 做成实例上的可枚举取值器（不是原型上的）：`Object.keys(runtime)`、`hasOwnProperty('targets')`
         * 这类外面的写法看到的和原来一样。
         * @type {Array.<!Target>}
         */
        Object.defineProperty(this, 'targets', {
            get () {
                if (this._deadTargets.size !== 0) this._compactTargets();
                return this._targets;
            },
            set (list) {
                this._targets = list;
                this._deadTargets.clear();
                this._targetSet = new Set(list);
                // 整张换表可能把别的 target 排到缓存里那几个前面
                this._lookup = null;
            },
            enumerable: true,
            configurable: true
        });

        /**
         * 形状碰撞索引。作品里一个角色都没带装配数据时永远是 null —— 纯像素的作品一步
         * 都不会走进形状那条路。第一次有带装配数据的角色问 touching 时才建。
         * @type {?object}
         */
        this.collisionIndex = null;

        /**
         * Targets in reverse order of execution. Shares its order with drawables.
         * @type {Array.<!Target>}
         */
        this.executableTargets = [];

        /**
         * A list of threads that are currently running in the VM.
         * Threads are added when execution starts and pruned when execution ends.
         * @type {Array.<Thread>}
         */
        this.threads = [];

        /**
         * The live thread of each script is kept on the script's record (Thread.scriptRecord) rather than in a
         * runtime-wide map from "targetId&blockId" to thread: a project that restarts a few thousand scripts a
         * frame paid for a get, a set and a delete in a map of thousands of entries per thread, plus the map
         * rebuilding its tables. A record's entry counts only while its epoch is this one, so clearing them all
         * is one increment. `threadMap` is still there for anything outside that reads it, as a snapshot.
         * @type {number}
         */
        this._liveEpoch = 0;

        /**
         * 每个监视器积木正在跑的那条更新线程，给 addMonitorScript 判重：原来每帧每个监视器都把整张
         * 线程表扫一遍，一万个克隆体在跑的时候一个变量监视器每帧就是一万次比较。
         * 只在登记时的 _liveEpoch 还作数时才认（线程表整个换掉时 epoch 会变）。
         * @type {Map<string, {thread: Thread, epoch: number}>}
         */
        this._monitorThreads = new Map();

        /**
         * 线程表的版本：往里加线程、整张换掉时加一。_glowCandidates 记着收集时的版本，对不上就不用它。
         * @type {number}
         */
        this._threadsVersion = 0;

        /**
         * 任何可能让一批线程不能再整批算的改动都加一：线程结束或换了函数，角色显隐、拖动、挂上监听、换 drawable。
         * compiler/motion-batch.js 靠它知道上一帧检查过的那一批还作不作数。
         * @type {number}
         */
        this._motionEpoch = 0;

        /**
         * 线程表里登记过的线程数（Thread.listed 为真的），和换掉整张线程表时加一的代数。
         * 每个角色记着自己的线程（Target._threads），stopForTarget 只走那一份；登记数和
         * threads.length 对不上（有人绕过 _pushThread 直接改了线程表）就退回逐条扫。
         * @type {number}
         */
        this._listedCount = 0;
        this._threadListEpoch = 0;

        /**
         * 线程下标（Thread._ti）可信时的线程表和它的长度，见 _syncThreadIndex。
         * 「广播并等待」每 tick 问每个接收者「还在表里吗」，原来是 threads.indexOf，接收者刚 push、
         * 排在表尾，几千条线程时每问一次就扫满整张表。
         * @type {?Array<Thread>}
         */
        this._tiThreads = this.threads;
        this._tiLength = 0;

        /**
         * 边沿 hat 轮询（_pollEdgeHats）用的：这一帧求了几次条件、按顺序记下的 (角色, 脚本) 两张复用的表、
         * 求条件时借用的探针线程（不进线程表）。
         */
        this._edgePolls = 0;
        this._edgePairTargets = [];
        this._edgePairScripts = [];
        this._edgeProbe = null;

        /**
         * 这一帧可能要发光的线程（目标是编辑中或被盯着的角色），sequencer.stepThreads 第一遍顺手收的。
         * 原来 _updateGlows 每帧把整张线程表再扫一遍，一万个克隆体时就是一万次散着的内存访问，
         * 而调度那一遍本来就要逐条碰这些线程。收的时候线程表、编辑目标都不变，_updateGlows 才用它；
         * 否则照旧整张扫。
         * @type {{threads: Array<Thread>, version: number, targets: ?Array<Target>, valid: boolean}}
         */
        this._glowCandidates = {threads: [], version: -1, targets: null, valid: false};

        /**
         * The native block functions as registered, before any extension replaced one. See _registerBlockPackages.
         * @type {Object.<string, Function>}
         */
        this._corePrimitives = {};

        /**
         * Bumped whenever something a compiled script's factory looked up may have changed: variables
         * created or deleted, sprites added or removed, extension blocks registered, the project started
         * or stopped. Compiled functions kept for reuse by later threads are dropped when it moves; see
         * Thread.instantiate.
         * @type {number}
         */
        this.compiledInstanceEpoch = 0;

        /** @type {!Sequencer} */
        this.sequencer = new Sequencer(this);

        /**
         * Storage container for flyout blocks.
         * These will execute on `_editingTarget.`
         * @type {!Blocks}
         */
        this.flyoutBlocks = new Blocks(this, true /* force no glow */);

        /**
         * Storage container for monitor blocks.
         * These will execute on a target maybe
         * @type {!Blocks}
         */
        this.monitorBlocks = new Blocks(this, true /* force no glow */);

        /**
         * Currently known editing target for the VM.
         * @type {?Target}
         */
        this._editingTarget = null;

        /**
         * How many workspaces are showing each target's scripts, besides the
         * editing target's; see watchTarget.
         * @type {!Map.<string, number>}
         */
        this._watchedTargets = new Map();

        /**
         * Whether any thread has been marked killed since the last time the thread list was cleaned.
         * @type {boolean}
         * @private
         */
        this._hasKilledThreads = false;

        /**
         * The target the palette is showing blocks for; see setPaletteTarget.
         * @type {?string}
         */
        this._paletteTargetId = null;

        /**
         * Map to look up a block primitive's implementation function by its opcode.
         * This is a two-step lookup: package name first, then primitive name.
         * @type {Object.<string, Function>}
         */
        this._primitives = {};

        /**
         * Map to look up all block information by extended opcode.
         * @type {Array.<CategoryInfo>}
         * @private
         */
        this._blockInfo = [];

        /**
         * Map to look up hat blocks' metadata.
         * Keys are opcode for hat, values are metadata objects.
         * @type {Object.<string, Object>}
         */
        this._hats = {};

        /**
         * Map of opcode to information about whether the block's return value should be interpreted
         * for control flow purposes.
         * @type {Record<string, {conditional: boolean}>}
         */
        this._flowing = {};

        /**
         * A list of script block IDs that were glowing during the previous frame.
         * @type {!Array.<!string>}
         */
        this._scriptGlowsPreviousFrame = [];

        /**
         * Whether to track and announce script and block execution glows.
         * The editor can turn this off; other runtimes keep the default.
         * @type {boolean}
         */
        this.executionGlowEnabled = true;

        /**
         * Number of non-monitor threads running during the previous frame.
         * @type {number}
         */
        this._nonMonitorThreadCount = 0;

        /**
         * Whether stepping is suspended.  See setPaused.
         * @type {boolean}
         */
        this._paused = false;

        /**
         * When the current pause began, and how long the project has been
         * paused in total.  See updateCurrentMSecs.
         * @type {number}
         */
        this._pausedAt = 0;
        this._pausedTotal = 0;

        /**
         * 作品级的那份毫秒时钟，updateCurrentMSecs 每帧算一次。currentMSecs 会在
         * sequencer 里被顶成「这条线程所属场景」的时钟（场景各自扣掉自己暂停过的时长），
         * 所以要报告作品时间的地方读 projectMSecs，别读 currentMSecs。
         * @type {number}
         */
        this._baseMSecs = 0;

        /**
         * All threads that finished running and were removed from this.threads
         * by behaviour in Sequencer.stepThreads.
         * @type {Array<Thread>}
         */
        this._lastStepDoneThreads = null;

        /**
         * Currently known number of clones, used to enforce clone limit.
         * 所有场景加起来的总数，只用来兜住显存（见 clonesAvailable 的全局硬顶）。
         * 对外读 `_cloneCounter`（只读取值器），见那里为什么不能让外面写。
         * @type {number}
         */
        this._cloneTotal = 0;

        /**
         * 按场景分开的克隆数。每个场景各有 runtimeOptions.maxClones 的额度：共享一个额度的话，
         * 先刷满的场景会把别的场景饿死，而且是静默失败（makeClone 直接 return），非常难查。
         * 键是 target.sceneId，跨场景角色与没有场景记录的作品都记在 '*' 名下。
         * @type {Map.<string, number>}
         */
        this._cloneCountByScene = new Map();

        /**
         * Flag to emit a targets update at the end of a step. When target data
         * changes, this flag is set to true.
         * @type {boolean}
         */
        this._refreshTargets = false;

        /**
         * 帧循环在一次屏幕刷新里连跑几步时，前面几步置 true：这一步不画、不通知编辑器。
         * 见 tw-frame-loop 的 VsyncStepper。
         * @type {boolean}
         */
        this._stepWithoutPresent = false;

        /**
         * Map to look up all monitor block information by opcode.
         * @type {object}
         * @private
         */
        this.monitorBlockInfo = {};

        /**
         * Ordered map of all monitors, which are MonitorReporter objects.
         */
        this._monitorState = OrderedMap({});

        /**
         * Monitor state from last tick
         */
        this._prevMonitorState = OrderedMap({});

        /**
         * Whether the project is in "turbo mode."
         * @type {Boolean}
         */
        this.turboMode = false;

        /**
         * tw: Responsible for managing the VM's many timers.
         */
        this.frameLoop = new FrameLoop(this);

        /**
         * Current length of a step.
         * Changes as mode switches, and used by the sequencer to calculate
         * WORK_TIME.
         * @type {!number}
         */
        this.currentStepTime = 1000 / 30;

        /**
         * 距上一轮调度过去了多少秒 —— 游戏引擎里的 dt。
         *
         * 按**轮**量，不按帧：一帧里调度器可以跑好几轮（不请求重画的循环一帧跑很多次，
         * 加速模式下连移动的循环也是），每一轮就是循环体执行一次。按轮量，所有 dt
         * 加起来严格等于真实流逝的时间，`移动 (每秒 (200)) 步` 在任何帧率、加速模式、
         * 一帧跑几轮下都是每秒 200 步。见 tickDeltaTime。
         * @type {number}
         */
        this.deltaTime = 1 / 30;
        /** 上一轮开始的时刻（毫秒，performance.now），null = 下一轮按标称帧长算。 */
        this._lastTickAt = null;

        /**
         * 实际每秒跑了多少帧（平滑过的）。作品设的是「想跑多少」，这个是「跑到了多少」。
         * @type {number}
         */
        this.measuredFramerate = 0;
        this._lastFrameAt = null;
        this._frameIntervalEma = 0;

        // Set an intial value for this.currentMSecs
        this.updateCurrentMSecs();

        /**
         * Whether any primitive has requested a redraw.
         * Affects whether `Sequencer.stepThreads` will yield
         * after stepping each thread.
         * Reset on every frame.
         * @type {boolean}
         */
        this.redrawRequested = false;

        // Register all given block packages.
        this._registerBlockPackages();

        /**
         * Virtual I/O devices used by the runtime.
         * Each property represents a specific input/output device abstraction,
         * providing access to hardware or simulated hardware features.
         * @type {RuntimeIODevices}
         */
        this.ioDevices = {
            joystick: new Joystick(this),
            clock: new Clock(this),
            cloud: new Cloud(this),
            keyboard: new Keyboard(this),
            mouse: new Mouse(this),
            mouseWheel: new MouseWheel(this),
            userData: new UserData(),
            video: new Video(this)
        };

        /**
         * 场景管理器：哪组 target 在舞台上、哪些休眠。它自己维护 `_stageTarget`，
         * 切换时先置空再指向新舞台，getTargetForStage() 的缓存才不会指向休眠舞台。
         * @type {!SceneManager}
         */
        this.scenes = new SceneManager(this);

        /**
         * 瓦片地图：地图是角色的一部分，这里管把它挂到 drawable 上、运行时那一份、读写和查询。
         * 见 engine/tilemap/manager.js。
         * @type {TilemapManager}
         */
        this.tilemaps = new TilemapManager(this);

        /**
         * 动画：片段、动画机、参数。数据在角色的引擎存档里，每只角色的播放状态在 `target._anim`。
         * 见 engine/animation/manager.js。
         * @type {AnimationManager}
         */
        this.animation = new AnimationManager(this);
        /**
         * 原版增强：角色/克隆体父子跟随绑定表（运行期状态，stopAll / 绿旗自动清空）。
         * key 为跟随者 target.id，value 为 {parentId, dx, dy, mode, onDelete}。
         * @type {Map<string, {parentId: string, dx: number, dy: number, mode: string, onDelete: string}>}
         */
        this._followBindings = new Map();

        /**
         * 相机（engine/camera/manager.js），装了「相机」扩展才有。
         * @type {?object}
         */
        this.camera = null;

        /**
         * 输入系统：动作、绑定、按键组、改键。作品装了 gandiInput 扩展才工作，每帧开头采样一次。
         * 见 engine/input/manager.js。
         * @type {InputManager}
         */
        this.input = new InputManager(this);

        /**
         * A list of extensions, used to manage hardware connection.
         */
        this.peripheralExtensions = {};

        /**
         * A runtime profiler that records timed events for later playback to
         * diagnose Scratch performance.
         * @type {Profiler}
         */
        this.profiler = null;

        /**
         * 性能探针：帧 / 线程 / 块的耗时环形缓冲，给编辑器的调试面板。关着时零开销。
         * @type {Probe}
         */
        this.probe = new Probe(this);

        /**
         * 帧计量：每一步几个帧级的数（总耗时、脚本、绘制、线程数……），给舞台性能仪表。
         * 和探针分开，不逐条线程记账，开着也不拖慢作品；见 frame-meter.js。
         * @type {FrameMeter}
         */
        this.meter = new FrameMeter(this);

        /**
         * 调试器：断点、暂停、单步、数据断点。没断点时热路径只多一次布尔判断。
         * @type {Debugger}
         */
        this.debugger = new Debugger(this);

        this.cloudOptions = {
            limit: 10
        };

        const newCloudDataManager = cloudDataManager(this.cloudOptions);

        /**
         * Check wether the runtime has any cloud data.
         * @type {function}
         * @return {boolean} Whether or not the runtime currently has any
         * cloud variables.
         */
        this.hasCloudData = newCloudDataManager.hasCloudVariables;

        /**
         * A function which checks whether a new cloud variable can be added
         * to the runtime.
         * @type {function}
         * @return {boolean} Whether or not a new cloud variable can be added
         * to the runtime.
         */
        this.canAddCloudVariable = newCloudDataManager.canAddCloudVariable;

        /**
         * A function which returns the number of cloud variables in the runtime.
         * @returns {number}
         */
        this.getNumberOfCloudVariables = newCloudDataManager.getNumberOfCloudVariables;

        /**
         * A function that tracks a new cloud variable in the runtime,
         * updating the cloud variable limit. Calling this function will
         * emit a cloud data update event if this is the first cloud variable
         * being added.
         * @type {function}
         */
        this.addCloudVariable = this._initializeAddCloudVariable(newCloudDataManager);

        /**
         * A function which updates the runtime's cloud variable limit
         * when removing a cloud variable and emits a cloud update event
         * if the last of the cloud variables is being removed.
         * @type {function}
         */
        this.removeCloudVariable = this._initializeRemoveCloudVariable(newCloudDataManager);

        /**
         * A string representing the origin of the current project from outside of the
         * Scratch community, such as CSFirst.
         * @type {?string}
         */
        this.origin = null;

        /**
         * Provides the ability to log to the terminal.
         * The default output is to the browser's console
         * @type {LogSystem}
         */
        this.logSystem = new LogSystem();

        /**
         * New data structure in Gandi editor.
         * @type {Gandi}
         */
        this.gandi = new Gandi(this);

        /**
         * 作品级资源库：条目（素材身份）与用法（各角色的造型 / 声音）之间的对应关系。
         * 见 asset-library.js；GUI 通过 vm.library 访问。
         * @type {AssetLibrary}
         */
        this.library = new AssetLibrary(this);

        /**
         * getTargetForStage() 的缓存。addTarget 只在它为空时赋值、disposeTarget 时清空；
         * 场景切换不 dispose 旧舞台，所以 SceneManager 会自己把它置空再指向新舞台。
         * @type {?Target}
         */
        this._stageTarget = null;

        /**
         * 执行期场景上下文：正在执行的线程属于哪个场景记录。多个场景同时在场时，
         * getTargetForStage() / getSpriteTargetByName() 靠它定域，编译器一行都不用改
         * （编译产物的工厂头只在建线程那一刻求一次值，那时上下文正设着）。
         * 只有一个场景在场时恒为 null，行为与从前逐字节相同。
         * @type {?object}
         */
        this._sceneCtx = null;

        /**
         * Metadata about the platform this VM is part of.
         */
        this.platform = Object.assign({}, platform);

        this._initScratchLink();

        this.resetRunId();

        this._stageTarget = null;

        this.addonBlocks = {};

        this.stageWidth = Runtime.STAGE_WIDTH;
        this.stageHeight = Runtime.STAGE_HEIGHT;

        this.runtimeOptions = {
            maxClones: Runtime.MAX_CLONES,
            /*
             * 角色围栏：原版不让角色整个跑出舞台，会把它按回边上。默认关掉 ——
             * 做游戏时「飞出屏幕」「从屏幕外走进来」是常规手法，被按回来反而是 bug。
             * 需要原版那种手感的可以在作品设置里开回来。
             */
            fencing: false,
            hatsConcurrency: 1 // CCW allow trigger a hat when its thread doesn't done if true
        };


        /**
         * 补帧的文件夹级配置：路径 → 'auto' | 'on' | 'off'。
         *
         * 角色的文件夹是它的 folder 字段（路径用 / 分隔，见 util/folder-tree），这里按路径存，
         * 解析时从角色的文件夹往上找最近的一层。老作品里存的是 // 分隔的，读入时换成 /。
         * @type {Object.<string, string>}
         */
        this.interpolationFolders = {};

        /**
         * 老作品迁移时去掉了名字里的文件夹前缀，旧的全名记在这里：{sprite: {旧名: 新名},
         * costume: {角色 id: {旧名: 新名}}, sound: 同}。按名字找角色 / 造型 / 声音精确匹配失败时才查它，
         * 让写在字符串或变量里的旧名字照样找得到；角色或造型改名后不维护，只是迁移期的兜底。
         * @type {{sprite: object, costume: object, sound: object}}
         */
        this.treeAliases = emptyAliases();

        /**
         * 载入老作品时文件夹转换出了错（作品保持原样）。为真时存档不写格式版本号，下次打开再试一次。
         * @type {boolean}
         */
        this.treeMigrationFailed = false;

        this.compilerOptions = {
            enabled: false,
            warpTimer: false
        };

        /** ccw: add ccwAPI init value {}
         *
         */
        this.ccwAPI = {};

        this.waitingLoadAssetCallbackQueue = [];

        this.debug = false;

        this._lastStepTime = Date.now();
        this.interpolationEnabled = false;

        /**
         * 原版增强：这个作品用不用补全的核心积木（编辑器据此决定积木栏里给不给）。
         * 作品设置的一项，存在配置注释里。只影响编辑器，运行时这些积木一直认得。
         * @type {boolean}
         */
        this.enhancedBlocks = false;
        this.rendererPreference = 'webgpu';

        this._defaultStoredSettings = this._generateAllProjectOptions();

        /**
         * TW: We support a "packaged runtime" mode. This can be used when:
         *  - there will never be an editor attached such as scratch-gui or scratch-blocks
         *  - the project will never be exported with saveProjectSb3()
         *  - original costume and sound data is not needed
         * In this mode, the runtime is able to discard large amounts of data and avoid some processing
         * to make projects load faster and use less memory.
         * This is not designed to protect projects from copying as someone can still copy the data that
         * gets fed into the runtime in the first place.
         * This mode is used by the TurboWarp Packager.
         */
        this.isPackaged = false;

        /**
         * Contains information about the external communication methods that the scripts inside the project
         * can use to send data from inside the project to an external server.
         * Do not update this directly. Use Runtime.setExternalCommunicationMethod() instead.
         */
        this.externalCommunicationMethods = {
            cloudVariables: false,
            customExtensions: false
        };
        this.on(Runtime.HAS_CLOUD_DATA_UPDATE, enabled => {
            this.setExternalCommunicationMethod('cloudVariables', enabled);
        });

        /**
         * If set to true, features such as reading colors from the user's webcam will be disabled
         * when the project has access to any external communication method to protect user privacy.
         * Requires TurboWarp/scratch-render.
         * Do not update this directly. Use Runtime.setEnforcePrivacy() instead.
         */
        this.enforcePrivacy = true;

        /**
         * Internal map of opaque identifiers to the callback to run that function.
         * @type {Map<string, function>}
         */
        this.extensionButtons = new Map();

        /**
         * Responsible for managing custom fonts.
         */
        this.fontManager = new FontManager(this);

        /**
         * Maps extension ID to a JSON-serializable value.
         * @type {Object.<string, object>}
         */
        this.extensionStorage = {};

        /**
         * Total number of scratch-storage load() requests since the runtime was created or cleared.
         */
        this.totalAssetRequests = 0;

        /**
         * Total number of finished or errored scratch-storage load() requests since the runtime was created or cleared.
         */
        this.finishedAssetRequests = 0;
    }

    /**
     * Width of the stage, in pixels.
     * @const {number}
     */
    static get STAGE_WIDTH () {
        // tw: stage size is set per-runtime, this is only the initial value
        return 480;
    }

    /**
     * Height of the stage, in pixels.
     * @const {number}
     */
    static get STAGE_HEIGHT () {
        // tw: stage size is set per-runtime, this is only the initial value
        return 360;
    }

    /**
     * Event name for glowing a script.
     * @const {string}
     */
    static get SCRIPT_GLOW_ON () {
        return 'SCRIPT_GLOW_ON';
    }

    /**
     * Event name for unglowing a script.
     * @const {string}
     */
    static get SCRIPT_GLOW_OFF () {
        return 'SCRIPT_GLOW_OFF';
    }

    /**
     * Event name for glowing a block.
     * @const {string}
     */
    static get BLOCK_GLOW_ON () {
        return 'BLOCK_GLOW_ON';
    }

    /**
     * Event name for unglowing a block.
     * @const {string}
     */
    static get BLOCK_GLOW_OFF () {
        return 'BLOCK_GLOW_OFF';
    }

    /**
     * Event name for a cloud data update
     * to this project.
     * @const {string}
     */
    static get HAS_CLOUD_DATA_UPDATE () {
        return 'HAS_CLOUD_DATA_UPDATE';
    }

    /**
     * Event name for turning on turbo mode.
     * @const {string}
     */
    static get TURBO_MODE_ON () {
        return 'TURBO_MODE_ON';
    }

    /**
     * Event name for turning off turbo mode.
     * @const {string}
     */
    static get TURBO_MODE_OFF () {
        return 'TURBO_MODE_OFF';
    }

    /**
     * Event name for runtime options changing.
     * @const {string}
     */
    static get RUNTIME_OPTIONS_CHANGED () {
        return 'RUNTIME_OPTIONS_CHANGED';
    }

    /**
     * Event name for compiler options changing.
     * @const {string}
     */
    static get COMPILER_OPTIONS_CHANGED () {
        return 'COMPILER_OPTIONS_CHANGED';
    }

    /**
     * Event name for framerate changing.
     * @const {string}
     */
    static get FRAMERATE_CHANGED () {
        return 'FRAMERATE_CHANGED';
    }

    static get TARGETS_INDEX_CHANGED () {
        return 'TARGETS_INDEX_CHANGED';
    }

    /**
     * Event name for interpolation changing.
     * @const {string}
     */
    static get INTERPOLATION_CHANGED () {
        return 'INTERPOLATION_CHANGED';
    }

    /**
     * Event name when the project's enhanced blocks setting changes.
     * @const {string}
     */
    static get ENHANCED_BLOCKS_CHANGED () {
        return 'ENHANCED_BLOCKS_CHANGED';
    }

    /**
     * Event name for stage size changing.
     * @const {string}
     */
    static get STAGE_SIZE_CHANGED () {
        return 'STAGE_SIZE_CHANGED';
    }

    /**
     * Event name for compiler errors.
     * @const {string}
     */
    static get COMPILE_ERROR () {
        return 'COMPILE_ERROR';
    }

    /**
     * Event name for CCWAPI changing.
     * @const {string}
     */
    static get CCWAPI_CHANGED () {
        return 'CCWAPI_CHANGED';
    }

    /**
     * Event name for assets loading progress.
     */
    static get LOAD_ASSETS_PROGRESS () {
        return 'LOAD_ASSETS_PROGRESS';
    }

    static get LOAD_ASSET_FAILED () {
        return 'LOAD_ASSET_FAILED';
    }


    /**
     * Event name for start load a project from a Scratch JSON representation.
     * @const {string}
     */
    static get START_DESERIALIZE_PROJECT () {
        return 'START_DESERIALIZE_PROJECT';
    }

    /**
     * Event name for the project completes loading the assets asynchronously
     * @const {string}
     */
    static get PROJECT_ASSETS_ASYNC_LOAD_DONE () {
        return 'PROJECT_ASSETS_ASYNC_LOAD_DONE';
    }

    /**
     * Event called before any block is executed.
     */
    static get BEFORE_EXECUTE () {
        return 'BEFORE_EXECUTE';
    }

    /**
     * Event called after every block in the project has been executed.
     */
    static get AFTER_EXECUTE () {
        return 'AFTER_EXECUTE';
    }

    /**
     * Event name for reporting asset download progress. Fired with finished, total
     * @const {string}
     */
    static get ASSET_PROGRESS () {
        return 'ASSET_PROGRESS';
    }

    /**
     * Event name when the project is started (threads may not necessarily be
     * running).
     * @const {string}
     */
    static get PROJECT_START () {
        return 'PROJECT_START';
    }

    /**
     * Event name when threads start running.
     * Used by the UI to indicate running status.
     * @const {string}
     */
    static get PROJECT_RUN_START () {
        return 'PROJECT_RUN_START';
    }

    /**
     * Event name when threads stop running
     * Used by the UI to indicate not-running status.
     * @const {string}
     */
    static get PROJECT_RUN_STOP () {
        return 'PROJECT_RUN_STOP';
    }

    /**
     * Event name for pause.
     * Used by the UI to indicate pause status.
     * @const {string}
     */
    static get PROJECT_RUN_PAUSE () {
        return 'PROJECT_RUN_PAUSE';
    }


    /**
     * Event name for resume
     * Used by the UI to indicate resume status.
     * @const {string}
     */
    static get PROJECT_RUN_RESUME () {
        return 'PROJECT_RUN_RESUME';
    }

    /**
     * Event name for project being stopped or restarted by the user.
     * Used by blocks that need to reset state.
     * @const {string}
     */
    static get PROJECT_STOP_ALL () {
        return 'PROJECT_STOP_ALL';
    }

    /**
     * Event name for target being stopped by a stop for target call.
     * Used by blocks that need to stop individual targets.
     * @const {string}
     */
    static get STOP_FOR_TARGET () {
        return 'STOP_FOR_TARGET';
    }

    /**
     * Event name for visual value report.
     * @const {string}
     */
    static get VISUAL_REPORT () {
        return 'VISUAL_REPORT';
    }

    /**
     * Event name for project loaded report.
     * @const {string}
     */
    static get PROJECT_LOADED () {
        return 'PROJECT_LOADED';
    }

    /**
     * Event name for report that a change was made that can be saved
     * @const {string}
     */
    static get PROJECT_CHANGED () {
        return 'PROJECT_CHANGED';
    }

    /**
     * Event name for mobile buttons visible was changed.
     * @const {string}
     */
    static get TARGET_BLOCKS_CHANGED () {
        return 'TARGET_BLOCKS_CHANGED';
    }

    /**
     * Event name for editing target's blocks was changed.
     * @const {string}
     */
    static get MOBILE_BUTTONS_VISIBLE_CHANGED () {
        return 'MOBILE_BUTTONS_VISIBLE_CHANGED';
    }

    /**
     * Event name for editing target's simple property(name, size, x, y, etc) was changed.
     * @const {string}
     */
    static get TARGET_SIMPLE_PROPERTY_CHANGED () {
        return 'TARGET_SIMPLE_PROPERTY_CHANGED';
    }

    /**
     * Event name for editing target's comments was changed.
     * @const {string}
     */
    static get TARGET_COMMENTS_CHANGED () {
        return 'TARGET_COMMENTS_CHANGED';
    }

    /**
     * Event name for editing target's frames was changed.
     * @const {string}
     */
    static get TARGET_FRAMES_CHANGED () {
        return 'TARGET_FRAMES_CHANGED';
    }

    /**
     * Event name for editing target's costome was changed.
     * @const {string}
     */
    static get TARGET_COSTUME_CHANGED () {
        return 'TARGET_COSTUME_CHANGED';
    }

    /**
     * Event name for editing target's currentCostome was changed.
     * @const {string}
     */
    static get TARGET_CURRENT_COSTUME_CHANGED () {
        return 'TARGET_CURRENT_COSTUME_CHANGED';
    }

    /**
     * Event name for editing target's variables was changed.
     * @const {string}
     */
    static get TARGET_VARIABLES_CHANGED () {
        return 'TARGET_VARIABLES_CHANGED';
    }

    /**
     * Event name for user manipulated monitor and caused it to change.
     * @const {string}
     */
    static get MONITORS_CHANGED () {
        return 'MONITORS_CHANGED';
    }


    /**
     * Event name for report that a change was made to an extension in the toolbox.
     * @const {string}
     */
    static get TOOLBOX_EXTENSIONS_NEED_UPDATE () {
        return 'TOOLBOX_EXTENSIONS_NEED_UPDATE';
    }

    /**
     * Event name for targets update report.
     * @const {string}
     */
    static get TARGETS_UPDATE () {
        return 'TARGETS_UPDATE';
    }

    /**
     * Event name for the scene list changing (add / remove / rename / reorder / entry / switch).
     * Payload: scenes.list().
     * @const {string}
     */
    static get SCENE_STATE_UPDATE () {
        return 'SCENE_STATE_UPDATE';
    }

    static get SCENES_UPDATE () {
        return 'SCENES_UPDATE';
    }

    /**
     * Event name emitted just before the active scene is swapped out; the old targets are still in place.
     * Payload: {from, to, source}.
     * @const {string}
     */
    static get SCENE_WILL_SWITCH () {
        return 'SCENE_WILL_SWITCH';
    }

    /**
     * Event name emitted once the new scene's targets are on stage.
     * Payload: {from, to, source, params}.
     * @const {string}
     */
    static get SCENE_SWITCHED () {
        return 'SCENE_SWITCHED';
    }

    /**
     * Event name for target update report.
     * @const {string}
     */
    static get TARGET_UPDATE () {
        return 'TARGET_UPDATE';
    }

    /**
     * Event name for gandi asset update report.
     * @const {string}
     */
    static get GANDI_ASSET_UPDATE () {
        return 'GANDI_ASSET_UPDATE';
    }

    static get GANDI_ASSET_UPDATE_FROM_SERVER () {
        return 'GANDI_ASSET_UPDATE_FROM_SERVER';
    }

    /**
     * 资源库的条目或引用数变了（一次操作合并成一次）。负载 {generation}。
     * @const {string}
     */
    static get LIBRARY_UPDATE () {
        return AssetLibrary.LIBRARY_UPDATE;
    }


    static get GANDI_CONFIGS_UPDATE () {
        return 'GANDI_CONFIGS_UPDATE';
    }

    static get GANDI_DYNAMIC_MENU_ITEMS_UPDATE () {
        return 'GANDI_DYNAMIC_MENU_ITEMS_UPDATE';
    }

    static get GANDI_WILD_EXTENSIONS_CHANGED () {
        return 'GANDI_WILD_EXTENSIONS_CHANGED';
    }

    /**
     * Event name for monitors update.
     * @const {string}
     */
    static get MONITORS_UPDATE () {
        return 'MONITORS_UPDATE';
    }

    /**
     * Event name for monitors changed.
     * @const {string}
     */
    static get SOUNDS_CHANGED () {
        return 'SOUNDS_CHANGED';
    }

    /**
     * Event name for block drag update.
     * @const {string}
     */
    static get BLOCK_DRAG_UPDATE () {
        return 'BLOCK_DRAG_UPDATE';
    }

    /**
     * Event name for frame drag update.
     * @const {string}
     */
    static get FRAME_DRAG_UPDATE () {
        return 'FRAME_DRAG_UPDATE';
    }

    /**
     * Event name for frame drag update.
     * @const {string}
     */
    static get FRAME_DRAG_END () {
        return 'FRAME_DRAG_END';
    }

    /**
     * Event name for block drag end.
     * @const {string}
     */
    static get BLOCK_DRAG_END () {
        return 'BLOCK_DRAG_END';
    }

    /**
     * Event name for reporting that an extension was added.
     * @const {string}
     */
    static get EXTENSION_ADDED () {
        return 'EXTENSION_ADDED';
    }

    /**
     * Event name for reporting that an extension was deleted.
     * @const {string}
     */
    static get EXTENSION_DELETED () {
        return 'EXTENSION_DELETED';
    }

    /**
     * Event name for reporting that an extension as asked for a custom field to be added
     * @const {string}
     */
    static get EXTENSION_FIELD_ADDED () {
        return 'EXTENSION_FIELD_ADDED';
    }

    /**
     * Event name for updating the available set of peripheral devices.
     * This causes the peripheral connection modal to update a list of
     * available peripherals.
     * @const {string}
     */
    static get PERIPHERAL_LIST_UPDATE () {
        return 'PERIPHERAL_LIST_UPDATE';
    }

    /**
     * Event name for when the user picks a bluetooth device to connect to
     * via Companion Device Manager (CDM)
     * @const {string}
     */
    static get USER_PICKED_PERIPHERAL () {
        return 'USER_PICKED_PERIPHERAL';
    }

    /**
     * Event name for reporting that a peripheral has connected.
     * This causes the status button in the blocks menu to indicate 'connected'.
     * @const {string}
     */
    static get PERIPHERAL_CONNECTED () {
        return 'PERIPHERAL_CONNECTED';
    }

    /**
     * Event name for reporting that a peripheral has been intentionally disconnected.
     * This causes the status button in the blocks menu to indicate 'disconnected'.
     * @const {string}
     */
    static get PERIPHERAL_DISCONNECTED () {
        return 'PERIPHERAL_DISCONNECTED';
    }

    /**
     * Event name for reporting that a peripheral has encountered a request error.
     * This causes the peripheral connection modal to switch to an error state.
     * @const {string}
     */
    static get PERIPHERAL_REQUEST_ERROR () {
        return 'PERIPHERAL_REQUEST_ERROR';
    }

    /**
     * Event name for reporting that a peripheral connection has been lost.
     * This causes a 'peripheral connection lost' error alert to display.
     * @const {string}
     */
    static get PERIPHERAL_CONNECTION_LOST_ERROR () {
        return 'PERIPHERAL_CONNECTION_LOST_ERROR';
    }

    /**
     * Event name for reporting that a peripheral has not been discovered.
     * This causes the peripheral connection modal to show a timeout state.
     * @const {string}
     */
    static get PERIPHERAL_SCAN_TIMEOUT () {
        return 'PERIPHERAL_SCAN_TIMEOUT';
    }

    /**
     * Event name to indicate that the microphone is being used to stream audio.
     * @const {string}
     */
    static get MIC_LISTENING () {
        return 'MIC_LISTENING';
    }

    /**
     * Event name to indicate that the custom blocks have been added or deleted.
     * @const {string}
     */
    static get CUSTOM_BLOCK_ARGUMENTS_LENGTH_CHANGED () {
        return 'CUSTOM_BLOCK_ARGUMENTS_LENGTH_CHANGED';
    }

    static get EXTENSION_DATA_LOADING () {
        return 'EXTENSION_DATA_LOADING';
    }

    /**
     * Event name for reporting that blocksInfo was updated.
     * @const {string}
     */
    static get BLOCKSINFO_UPDATE () {
        return 'BLOCKSINFO_UPDATE';
    }

    /**
     * Event name when the runtime tick loop has been started.
     * @const {string}
     */
    static get RUNTIME_STARTED () {
        return 'RUNTIME_STARTED';
    }

    /**
     * Event name when the runtime tick loop has been stopped.
     * @const {string}
     */
    static get RUNTIME_STOPPED () {
        return 'RUNTIME_STOPPED';
    }

    /**
     * Event name when the runtime dispose has been called.
     * @const {string}
     */
    static get RUNTIME_DISPOSED () {
        return 'RUNTIME_DISPOSED';
    }

    /**
     * Event name for reporting that a block was updated and needs to be rerendered.
     * @const {string}
     */
    static get BLOCKS_NEED_UPDATE () {
        return 'BLOCKS_NEED_UPDATE';
    }

    /**
     * Event name when platform name inside a project does not match the runtime.
     */
    static get PLATFORM_MISMATCH () {
        return 'PLATFORM_MISMATCH';
    }
    /**
     * Event name for reporting that the locale has changed.
     * @const {string}
     */
    static get LOCALE_CHANGED () {
        return 'LOCALE_CHANGED';
    }

    /**
     * How rapidly we try to step threads by default, in ms.
     */
    static get THREAD_STEP_INTERVAL () {
        // tw: not used, only exists for compatibility
        return 1000 / 60;
    }

    /**
     * In compatibility mode, how rapidly we try to step threads, in ms.
     */
    static get THREAD_STEP_INTERVAL_COMPATIBILITY () {
        // tw: not used, only exists for compatibility
        return 1000 / 30;
    }

    /**
     * How many clones can be created at a time.
     * @const {number}
     */
    static get MAX_CLONES () {
        // tw: clone limit is set per-runtime in runtimeOptions, this is only the initial value
        return 300;
    }

    // -----------------------------------------------------------------------------
    // -----------------------------------------------------------------------------

    // Helper function for initializing the addCloudVariable function
    _initializeAddCloudVariable (newCloudDataManager) {
        // The addCloudVariable function
        return (() => {
            const hadCloudVarsBefore = this.hasCloudData();
            newCloudDataManager.addCloudVariable();
            if (!hadCloudVarsBefore && this.hasCloudData()) {
                this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, true);
            }
        });
    }

    // Helper function for initializing the removeCloudVariable function
    _initializeRemoveCloudVariable (newCloudDataManager) {
        return (() => {
            const hadCloudVarsBefore = this.hasCloudData();
            newCloudDataManager.removeCloudVariable();
            if (hadCloudVarsBefore && !this.hasCloudData()) {
                this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, false);
            }
        });
    }

    /**
     * Register default block packages with this runtime.
     * @todo Prefix opcodes with package name.
     * @private
     */
    _registerBlockPackages () {
        for (const packageName in defaultBlockPackages) {
            if (Object.prototype.hasOwnProperty.call(defaultBlockPackages, packageName)) {
                // @todo pass a different runtime depending on package privilege?
                const packageObject = new (defaultBlockPackages[packageName])(this);
                // Collect primitives from package.
                if (packageObject.getPrimitives) {
                    const packagePrimitives = packageObject.getPrimitives();
                    for (const op in packagePrimitives) {
                        if (Object.prototype.hasOwnProperty.call(packagePrimitives, op)) {
                            this._primitives[op] =
                                packagePrimitives[op].bind(packageObject);
                            // What the compiler checks against before trusting what it knows about a
                            // native block (see irgen SYNC_COMPAT_BLOCKS): an extension may replace it.
                            this._corePrimitives[op] = this._primitives[op];
                        }
                    }
                }
                // Collect hat metadata from package.
                if (packageObject.getHats) {
                    const packageHats = packageObject.getHats();
                    for (const hatName in packageHats) {
                        if (Object.prototype.hasOwnProperty.call(packageHats, hatName)) {
                            this._hats[hatName] = packageHats[hatName];
                        }
                    }
                }
                // Collect monitored from package.
                if (packageObject.getMonitored) {
                    this.monitorBlockInfo = Object.assign({}, this.monitorBlockInfo, packageObject.getMonitored());
                }

                this.compilerRegisterExtension(packageName, packageObject);
            }
        }
    }

    compilerRegisterExtension (name, extensionObject) {
        this[`ext_${name}`] = extensionObject;
    }

    getMonitorState () {
        return this._monitorState;
    }

    /**
     * Generate an extension-specific menu ID.
     * @param {string} menuName - the name of the menu.
     * @param {string} extensionId - the ID of the extension hosting the menu.
     * @returns {string} - the constructed ID.
     * @private
     */
    _makeExtensionMenuId (menuName, extensionId) {
        return `${extensionId}_menu_${menuName}`;
    }

    /**
     * Create a context ("args") object for use with `formatMessage` on messages which might be target-specific.
     * @param {Target} [target] - the target to use as context. If a target is not provided, default to the current
     * editing target or the stage.
     */
    makeMessageContextForTarget (target) {
        const context = {};
        target = target || this.getEditingTarget() || this.getTargetForStage();
        if (target) {
            context.targetType = (target.isStage ? TargetType.STAGE : TargetType.SPRITE);
        }
    }

    /**
     * Register the primitives provided by an extension.
     * @param {ExtensionMetadata} extensionInfo - information about the extension (id, blocks, etc.)
     * @private
     */
    _registerExtensionPrimitives (extensionInfo) {
        this.invalidateCompiledInstances();
        const categoryInfo = {
            id: extensionInfo.id,
            name: maybeFormatMessage(extensionInfo.name),
            showStatusButton: extensionInfo.showStatusButton,
            warningTipText: extensionInfo.warningTipText,
            blockIconURI: extensionInfo.blockIconURI,
            menuIconURI: extensionInfo.menuIconURI
        };

        if (extensionInfo.color1) {
            categoryInfo.color1 = extensionInfo.color1;
            categoryInfo.color2 = extensionInfo.color2;
            categoryInfo.color3 = extensionInfo.color3;
        } else {
            categoryInfo.color1 = defaultExtensionColors[0];
            categoryInfo.color2 = defaultExtensionColors[1];
            categoryInfo.color3 = defaultExtensionColors[2];
        }
        /*
         * 可选的渐变色：给了它，这个扩展的积木就从 color1 渐变到它。
         * 不给就是纯色，和以前一字不差。
         */
        categoryInfo.colorGradient = extensionInfo.colorGradient || null;

        if (extensionInfo.onlyVisibleOnShortcut) {
            categoryInfo.onlyVisibleOnShortcut = true;
        }

        this._blockInfo.push(categoryInfo);

        this._fillExtensionCategory(categoryInfo, extensionInfo);

        for (const fieldTypeName in categoryInfo.customFieldTypes) {
            if (Object.prototype.hasOwnProperty.call(extensionInfo.customFieldTypes, fieldTypeName)) {
                const fieldTypeInfo = categoryInfo.customFieldTypes[fieldTypeName];

                // Emit events for custom field types from extension
                this.emit(Runtime.EXTENSION_FIELD_ADDED, {
                    name: `field_${fieldTypeInfo.extendedName}`,
                    implementation: fieldTypeInfo.fieldImplementation
                });
            }
        }

        this.emit(Runtime.EXTENSION_ADDED, categoryInfo);
    }

    /**
     * remove extension
     * @param  {string} extensionId - id of extension to remove
     */
    removeExtensionPrimitives (extensionId) {
        const index = this._blockInfo.findIndex(info => info.id === extensionId);
        const categoryInfo = this._blockInfo[index];
        categoryInfo.blocks.forEach(({info}) => {
            if (info.opcode) {
                const opcode = `${categoryInfo.id}_${info.opcode}`;
                if (info.blockType !== BlockType.EVENT) {
                    delete this._primitives[opcode];
                }
                if (info.blockType === BlockType.EVENT || info.blockType === BlockType.HAT) {
                    delete this._hats[opcode];
                }
            }
        });
        this._blockInfo.splice(index, 1);
        delete this[`ext_${extensionId}`];
        this.emit(Runtime.EXTENSION_DELETED, categoryInfo);
    }

    /**
     * Reregister the primitives for an extension
     * @param  {ExtensionMetadata} extensionInfo - new info (results of running getInfo) for an extension
     * @private
     */
    _refreshExtensionPrimitives (extensionInfo) {
        this.invalidateCompiledInstances();
        const categoryInfo = this._blockInfo.find(info => info.id === extensionInfo.id);
        if (categoryInfo) {
            categoryInfo.name = maybeFormatMessage(extensionInfo.name);
            categoryInfo.showStatusButton = extensionInfo.showStatusButton;
            categoryInfo.warningTipText = extensionInfo.warningTipText;
            categoryInfo.blockIconURI = extensionInfo.blockIconURI;
            categoryInfo.menuIconURI = extensionInfo.menuIconURI;

            if (extensionInfo.color1) {
                categoryInfo.color1 = extensionInfo.color1;
                categoryInfo.color2 = extensionInfo.color2;
                categoryInfo.color3 = extensionInfo.color3;
            } else {
                categoryInfo.color1 = defaultExtensionColors[0];
                categoryInfo.color2 = defaultExtensionColors[1];
                categoryInfo.color3 = defaultExtensionColors[2];
            }
            // 可选的渐变色，见上面那一处
            categoryInfo.colorGradient = extensionInfo.colorGradient || null;

            // add compatible warning
            categoryInfo.warningTipText = extensionInfo.warningTipText;
            // hidden
            if (extensionInfo.onlyVisibleOnShortcut) {
                categoryInfo.onlyVisibleOnShortcut = true;
            }

            this._fillExtensionCategory(categoryInfo, extensionInfo);

            this.emit(Runtime.BLOCKSINFO_UPDATE, categoryInfo);
        }
    }

    /**
     * Read extension information, convert menus, blocks and custom field types
     * and store the results in the provided category object.
     * @param {CategoryInfo} categoryInfo - the category to be filled
     * @param {ExtensionMetadata} extensionInfo - the extension metadata to read
     * @private
     */
    _fillExtensionCategory (categoryInfo, extensionInfo) {
        categoryInfo.blocks = [];
        categoryInfo.customFieldTypes = {};
        categoryInfo.menus = [];
        categoryInfo.menuInfo = {};

        for (const menuName in extensionInfo.menus) {
            if (Object.prototype.hasOwnProperty.call(extensionInfo.menus, menuName)) {
                const menuInfo = extensionInfo.menus[menuName];
                const convertedMenu = this._buildMenuForScratchBlocks(menuName, menuInfo, categoryInfo);
                categoryInfo.menus.push(convertedMenu);
                categoryInfo.menuInfo[menuName] = menuInfo;
            }
        }
        for (const fieldTypeName in extensionInfo.customFieldTypes) {
            if (Object.prototype.hasOwnProperty.call(extensionInfo.customFieldTypes, fieldTypeName)) {
                const fieldType = extensionInfo.customFieldTypes[fieldTypeName];
                const fieldTypeInfo = this._buildCustomFieldInfo(
                    fieldTypeName,
                    fieldType,
                    extensionInfo.id,
                    categoryInfo
                );

                categoryInfo.customFieldTypes[fieldTypeName] = fieldTypeInfo;
            }
        }

        if (extensionInfo.docsURI) {
            try {
                const url = new URL(extensionInfo.docsURI);
                if (url.protocol !== 'http:' && url.protocol !== 'https:') {
                    throw new Error('invalid protocol');
                }
                const xml = '<button ' +
                    `text="${xmlEscape(maybeFormatMessage({
                        id: 'gui.extensionLibrary.button.openDocs',
                        default: 'Open Documentation',
                        description: 'Button to open extensions docsURI'
                    }))}" ` +
                    'callbackKey="OPEN_DOCUMENTATION" ' +
                    `callbackData="${xmlEscape(extensionInfo.docsURI)}"></button>`;
                const block = {
                    info: {},
                    xml
                };
                categoryInfo.blocks.push(block);
            } catch (e) {
                log.warn('cannot create docsURI button', e);
            }
        }

        for (const blockInfo of extensionInfo.blocks) {
            try {
                const convertedBlock = this._convertForScratchBlocks(blockInfo, categoryInfo);
                categoryInfo.blocks.push(convertedBlock);
                if (convertedBlock.json) {
                    const opcode = convertedBlock.json.type;
                    if (blockInfo.blockType !== BlockType.EVENT) {
                        this._primitives[opcode] = convertedBlock.info.func;
                    }
                    if (blockInfo.blockType === BlockType.EVENT || blockInfo.blockType === BlockType.HAT) {
                        this._hats[opcode] = {
                            edgeActivated: blockInfo.isEdgeActivated,
                            restartExistingThreads: blockInfo.shouldRestartExistingThreads
                        };
                    } else if (blockInfo.blockType === BlockType.CONDITIONAL) {
                        this._flowing[opcode] = {
                            conditional: true,
                            loop: false
                        };
                    } else if (blockInfo.blockType === BlockType.LOOP) {
                        this._flowing[opcode] = {
                            conditional: false,
                            loop: true
                        };
                    }
                }
            } catch (e) {
                log.error('Error parsing block: ', {block: blockInfo, error: e});
            }
        }
    }

    /**
     * Convert the given extension menu items into the scratch-blocks style of list of pairs.
     * If the menu is dynamic (e.g. the passed in argument is a function), return the input unmodified.
     * @param {object} menuItems - an array of menu items or a function to retrieve such an array
     * @returns {object} - an array of 2 element arrays or the original input function
     * @private
     */
    _convertMenuItems (menuItems) {
        if (typeof menuItems !== 'function') {
            const extensionMessageContext = this.makeMessageContextForTarget();
            return menuItems.map(item => {
                const formattedItem = maybeFormatMessage(item, extensionMessageContext);
                switch (typeof formattedItem) {
                case 'string':
                    return [formattedItem, formattedItem];
                case 'object':
                    return [maybeFormatMessage(item.text, extensionMessageContext), item.value];
                default:
                    throw new Error(`Can't interpret menu item: ${JSON.stringify(item)}`);
                }
            });
        }
        return menuItems;
    }

    /**
     * Build the scratch-blocks JSON for a menu. Note that scratch-blocks treats menus as a special kind of block.
     * @param {string} menuName - the name of the menu
     * @param {object} menuInfo - a description of this menu and its items
     * @property {*} items - an array of menu items or a function to retrieve such an array
     * @property {boolean} [acceptReporters] - if true, allow dropping reporters onto this menu
     * @property {boolean} [isTypeable] - with acceptReporters: the field also takes typed text, not only the items
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {object} - a JSON-esque object ready for scratch-blocks' consumption
     * @private
     */
    _buildMenuForScratchBlocks (menuName, menuInfo, categoryInfo) {
        const menuId = this._makeExtensionMenuId(menuName, categoryInfo.id);
        const menuItems = this._convertMenuItems(menuInfo.items);
        return {
            json: {
                message0: '%1',
                type: menuId,
                inputsInline: true,
                output: 'String',
                // 可输入的下拉在收起时和普通菜单共用分类配色。输入框只在编辑时出现。
                colour: categoryInfo.color1,
                colourSecondary: categoryInfo.color2,
                colourTertiary: categoryInfo.color3,
                colourGradient: categoryInfo.colorGradient,
                outputShape: menuInfo.acceptReporters ?
                    ScratchBlocksConstants.OUTPUT_SHAPE_ROUND : ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE,
                args0: [
                    {
                        type: menuInfo.isTypeable ? 'field_textdropdown' : 'field_dropdown',
                        name: menuName,
                        options: menuItems
                    }
                ]
            }
        };
    }

    _buildCustomFieldInfo (fieldName, fieldInfo, extensionId, categoryInfo) {
        const extendedName = `${extensionId}_${fieldName}`;
        return {
            fieldName: fieldName,
            extendedName: extendedName,
            argumentTypeInfo: {
                shadow: {
                    type: extendedName,
                    fieldName: `field_${extendedName}`
                }
            },
            scratchBlocksDefinition: this._buildCustomFieldTypeForScratchBlocks(
                extendedName,
                fieldInfo.output,
                fieldInfo.outputShape,
                categoryInfo
            ),
            fieldImplementation: fieldInfo.implementation
        };
    }

    /**
     * Build the scratch-blocks JSON needed for a fieldType.
     * Custom field types need to be namespaced to the extension so that extensions can't interfere with each other
     * @param  {string} fieldName - The name of the field
     * @param {string} output - The output of the field
     * @param {number} outputShape - Shape of the field (from ScratchBlocksConstants)
     * @param {object} categoryInfo - The category the field belongs to (Used to set its colors)
     * @returns {object} - Object to be inserted into scratch-blocks
     */
    _buildCustomFieldTypeForScratchBlocks (fieldName, output, outputShape, categoryInfo) {
        return {
            json: {
                type: fieldName,
                message0: '%1',
                inputsInline: true,
                output: output,
                colour: categoryInfo.color1,
                colourSecondary: categoryInfo.color2,
                colourTertiary: categoryInfo.color3,
                colourGradient: categoryInfo.colorGradient,
                outputShape: outputShape,
                args0: [
                    {
                        name: `field_${fieldName}`,
                        type: `field_${fieldName}`
                    }
                ]
            }
        };
    }

    /**
     * Convert ExtensionBlockMetadata into data ready for scratch-blocks.
     * @param {ExtensionBlockMetadata} blockInfo - the block info to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertForScratchBlocks (blockInfo, categoryInfo) {
        if (typeof blockInfo === 'string') {
            if (blockInfo.startsWith('---')) {
                return this._convertSeparatorForScratchBlocks(blockInfo);
            }
            // If the block is just a string, it's a label.
            return this._convertLabelForScratchBlocks({text: blockInfo, blockType: BlockType.LABEL});
        }

        if (blockInfo.blockType === BlockType.LABEL) {
            return this._convertLabelForScratchBlocks(blockInfo);
        }

        if (blockInfo.blockType === BlockType.LABEL) {
            return this._convertLabelForScratchBlocks(blockInfo);
        }

        if (blockInfo.blockType === BlockType.BUTTON) {
            return this._convertButtonForScratchBlocks(blockInfo, categoryInfo);
        }

        if (blockInfo.blockType === BlockType.XML) {
            return this._convertXmlForScratchBlocks(blockInfo);
        }

        return this._convertBlockForScratchBlocks(blockInfo, categoryInfo);
    }

    /**
     * Convert ExtensionBlockMetadata into scratch-blocks JSON & XML, and generate a proxy function.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertBlockForScratchBlocks (blockInfo, categoryInfo) {
        const extendedOpcode = `${categoryInfo.id}_${blockInfo.opcode}`;

        const blockJSON = {
            type: extendedOpcode,
            inputsInline: true,
            category: categoryInfo.name,
            colour: blockInfo.color1 ?? categoryInfo.color1,
            colourSecondary: blockInfo.color2 ?? categoryInfo.color2,
            colourTertiary: blockInfo.color3 ?? categoryInfo.color3,
            /*
             * 扩展声明的 colorGradient：积木从 color1 渐变到它。单独给自己换了颜色的积木
             * 不跟着渐变 —— 渐变的起点是扩展的 color1，套在别的颜色上就不对了。
             */
            colourGradient: blockInfo.color1 ? null : (categoryInfo.colorGradient || null),
            tooltip: blockInfo.tooltip,
            extensions: [],
        };
        const context = {
            // TODO: store this somewhere so that we can map args appropriately after translation.
            // This maps an arg name to its relative position in the original (usually English) block text.
            // When displaying a block in another language we'll need to run a `replace` action similar to the one
            // below, but each `[ARG]` will need to be replaced with the number in this map.
            argsMap: {},
            blockJSON,
            categoryInfo,
            blockInfo,
            inputList: []
        };

        // If an icon for the extension exists, prepend it to each block, with a vertical separator.
        // We can overspecify an icon for each block, but if no icon exists on a block, fall back to
        // the category block icon.
        const iconURI = blockInfo.blockIconURI || categoryInfo.blockIconURI;

        // All extension blocks have from_extension
        // blockJSON.extensions.push('from_extension');

        // // Allow easily detecting which blocks use default colors
        // if (
        //     blockJSON.colour === defaultExtensionColors[0] &&
        //     blockJSON.colourSecondary === defaultExtensionColors[1] &&
        //     blockJSON.colourTertiary === defaultExtensionColors[2]
        // ) {
        //     blockJSON.extensions.push('default_extension_colors');
        // }

        if (iconURI) {
            // scratch_extension is a misleading name - this is for fixing the icon rendering
            blockJSON.extensions.push('scratch_extension');
            blockJSON.message0 = '%1 %2';
            const iconJSON = {
                type: 'field_image',
                src: iconURI,
                width: 40,
                height: 40
            };
            const separatorJSON = {
                type: 'field_vertical_separator'
            };
            blockJSON.args0 = [
                iconJSON,
                separatorJSON
            ];
        }

        switch (blockInfo.blockType) {
        case BlockType.COMMAND:
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE;
            blockJSON.previousStatement = null; // null = available connection; undefined = hat
            if (!blockInfo.isTerminal) {
                blockJSON.nextStatement = null; // null = available connection; undefined = terminal
            }
            break;
        case BlockType.REPORTER:
            blockJSON.output = blockInfo.allowDropAnywhere ? null : 'String'; // TODO: distinguish number & string here?
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_ROUND;
            break;
        case BlockType.BOOLEAN:
            blockJSON.output = 'Boolean';
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_HEXAGONAL;
            break;
        case BlockType.HAT:
        case BlockType.EVENT:
            if (!Object.prototype.hasOwnProperty.call(blockInfo, 'isEdgeActivated')) {
                // if absent, this property defaults to true
                blockInfo.isEdgeActivated = true;
            }
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE;
            blockJSON.nextStatement = null; // null = available connection; undefined = terminal
            break;
        case BlockType.CONDITIONAL:
        case BlockType.LOOP:
            blockInfo.branchCount = blockInfo.branchCount || 1;
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE;
            blockJSON.previousStatement = null; // null = available connection; undefined = hat
            if (!blockInfo.isTerminal) {
                blockJSON.nextStatement = null; // null = available connection; undefined = terminal
            }
            break;
        }

        const blockText = Array.isArray(blockInfo.text) ? blockInfo.text : [blockInfo.variantText || blockInfo.text];
        let inTextNum = 0; // text for the next block "arm" is blockText[inTextNum]
        let inBranchNum = 0; // how many branches have we placed into the JSON so far?
        let outLineNum = 0; // used for scratch-blocks `message${outLineNum}` and `args${outLineNum}`
        const convertPlaceholders = this._convertPlaceholders.bind(this, context);
        const extensionMessageContext = this.makeMessageContextForTarget();

        // alternate between a block "arm" with text on it and an open slot for a substack
        while (inTextNum < blockText.length || inBranchNum < blockInfo.branchCount) {
            if (inTextNum < blockText.length) {
                context.outLineNum = outLineNum;
                const lineText = maybeFormatMessage(blockText[inTextNum], extensionMessageContext);
                const convertedText = lineText.replace(/\[(.+?)]/g, convertPlaceholders);
                if (blockJSON[`message${outLineNum}`]) {
                    blockJSON[`message${outLineNum}`] += convertedText;
                } else {
                    blockJSON[`message${outLineNum}`] = convertedText;
                }
                ++inTextNum;
                ++outLineNum;
            }
            if (inBranchNum < blockInfo.branchCount) {
                blockJSON[`message${outLineNum}`] = '%1';
                blockJSON[`args${outLineNum}`] = [{
                    type: 'input_statement',
                    name: `SUBSTACK${inBranchNum > 0 ? inBranchNum + 1 : ''}`
                }];
                ++inBranchNum;
                ++outLineNum;
            }
        }

        if (blockInfo.blockType === BlockType.REPORTER || blockInfo.blockType === BlockType.BOOLEAN) {
            if (!blockInfo.disableMonitor && context.inputList.length === 0) {
                blockJSON.checkboxInFlyout = true;
            }
        } else if (
            blockInfo.branchIconURI || (
                blockInfo.blockType === BlockType.LOOP &&
                !Object.prototype.hasOwnProperty.call(blockInfo, 'branchIconURI')
            )
        ) {
            // Add icon to the bottom right of a loop block
            blockJSON[`lastDummyAlign${outLineNum}`] = 'RIGHT';
            blockJSON[`message${outLineNum}`] = '%1';
            blockJSON[`args${outLineNum}`] = [{
                type: 'field_image',
                src: blockInfo.branchIconURI ?? 'media://repeat.svg',
                width: 24,
                height: 24,
                alt: '*', // TODO remove this since we don't use collapsed blocks in scratch
                flip_rtl: true
            }];
            ++outLineNum;
        }

        const mutation = blockInfo.isDynamic ? `<mutation blockInfo="${xmlEscape(JSON.stringify(blockInfo))}"/>` : '';
        const inputs = context.inputList.join('');
        const blockXML = `<block type="${xmlEscape(extendedOpcode)}">${mutation}${inputs}</block>`;

        if (blockInfo.extensions) {
            for (const extension of blockInfo.extensions) {
                if (!blockJSON.extensions.includes(extension)) {
                    blockJSON.extensions.push(extension);
                }
            }
        }

        return {
            info: context.blockInfo,
            json: context.blockJSON,
            xml: blockXML
        };
    }

    /**
     * Generate a separator between blocks categories or sub-categories.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertSeparatorForScratchBlocks (blockInfo) {
        if (blockInfo === '---') {
            return {
                info: blockInfo,

                xml: '<sep gap="36"/>'
            };
        }
        return {
            info: blockInfo,
            // 标题是扩展给的字，带 & 或 < 不转义的话整段积木栏 XML 从这里起就解析不了
            xml: `<sep gap="36"/><label text="${xmlEscape(blockInfo.slice(3))}"/>`
        };

    }

    /**
     * Generate a label between blocks categories or sub-categories.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertLabelForScratchBlocks (blockInfo) {
        return {
            info: blockInfo,
            xml: `<label text="${xmlEscape(blockInfo.text)}"></label>`
        };
    }

    /**
     * Generate a label between blocks categories or sub-categories.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertLabelForScratchBlocks (blockInfo) {
        return {
            info: blockInfo,
            xml: `<label text="${xmlEscape(blockInfo.text)}"></label>`
        };
    }

    /**
     * Convert a button for scratch-blocks. A button has no opcode but specifies a callback name in the `func` field.
     * @param {ExtensionBlockMetadata} buttonInfo - the button to convert
     * @property {string} func - the callback name
     * @param {CategoryInfo} categoryInfo - the category for this button
     * @returns {ConvertedBlockInfo} - the converted & original button information
     * @private
     */
    _convertButtonForScratchBlocks (buttonInfo, categoryInfo) {
        const extensionMessageContext = this.makeMessageContextForTarget();
        const buttonText = maybeFormatMessage(buttonInfo.text, extensionMessageContext);
        const nativeCallbackKeys = ['MAKE_A_LIST', 'MAKE_A_PROCEDURE', 'MAKE_A_VARIABLE'];
        if (nativeCallbackKeys.includes(buttonInfo.func)) {
            return {
                info: buttonInfo,
                xml: `<button text="${xmlEscape(buttonText)}" callbackKey="${xmlEscape(buttonInfo.func)}"></button>`
            };
        }
        let id = `${categoryInfo.id}_${buttonInfo.func}`;
        let callFunc = buttonInfo.callFunc;
        if (typeof buttonInfo.onClick === 'function') {
            id = `${categoryInfo.id}_btn_OnClick_${Math.random()}`;
            callFunc = buttonInfo.onClick;
        }
        this.extensionButtons.set(id, callFunc);
        return {
            info: buttonInfo,
            xml: `<button text="${xmlEscape(buttonText)}"` +
                ' callbackKey="EXTENSION_CALLBACK"' +
                ` callbackData="${xmlEscape(id)}"></button>`
        };
    }

    _convertXmlForScratchBlocks (xmlInfo) {
        return {
            info: xmlInfo,
            xml: xmlInfo.xml
        };
    }

    handleExtensionButtonPress (button) {
        const id = button.callbackData_ ?? button;
        const callback = this.extensionButtons.get(id);
        callback(button);
    }

    /**
     * Helper for _convertPlaceholdes which handles inline images which are a specialized case of block "arguments".
     * @param {object} argInfo Metadata about the inline image as specified by the extension
     * @return {object} JSON blob for a scratch-blocks image field.
     * @private
     */
    _constructInlineImageJson (argInfo) {
        if (!argInfo.dataURI) {
            log.warn('Missing data URI in extension block with argument type IMAGE');
        }
        return {
            type: 'field_image',
            src: argInfo.dataURI || '',
            // TODO these probably shouldn't be hardcoded...?
            width: 24,
            height: 24,
            // Whether or not the inline image should be flipped horizontally
            // in RTL languages. Defaults to false, indicating that the
            // image will not be flipped.
            flip_rtl: argInfo.flipRTL || false
        };
    }

    /**
     * Helper for _convertForScratchBlocks which handles linearization of argument placeholders. Called as a callback
     * from string#replace. In addition to the return value the JSON and XML items in the context will be filled.
     * @param {object} context - information shared with _convertForScratchBlocks about the block, etc.
     * @param {string} match - the overall string matched by the placeholder regex, including brackets: '[FOO]'.
     * @param {string} placeholder - the name of the placeholder being matched: 'FOO'.
     * @return {string} scratch-blocks placeholder for the argument: '%1'.
     * @private
     */
    _convertPlaceholders (context, match, placeholder) {
        if (placeholder === 'VARIANT' && context.blockInfo.variantGroup) {
            const key = `args${context.outLineNum}`;
            const fields = context.blockJSON[key] || (context.blockJSON[key] = []);
            const options = context.blockInfo.variantGroup.map(item => [item.label, item.opcode]);
            fields.push({type: 'field_dropdown', name: 'VARIANT', options});
            return `%${fields.length}`;
        }
        // Determine whether the argument type is one of the known standard field types
        const argInfo = context.blockInfo.arguments[placeholder] || {};
        let argTypeInfo = ArgumentTypeMap[argInfo.type] || {};

        // Field type not a standard field type, see if extension has registered custom field type
        if (!ArgumentTypeMap[argInfo.type] && context.categoryInfo.customFieldTypes[argInfo.type]) {
            argTypeInfo = context.categoryInfo.customFieldTypes[argInfo.type].argumentTypeInfo;
        }

        // Start to construct the scratch-blocks style JSON defining how the block should be
        // laid out
        let argJSON;

        // Most field types are inputs (slots on the block that can have other blocks plugged into them)
        // check if this is not one of those cases. E.g. an inline image on a block.
        if (argTypeInfo.fieldType === 'field_image') {
            argJSON = this._constructInlineImageJson(argInfo);
        } else {
            // Construct input value

            // Layout a block argument (e.g. an input slot on the block)
            argJSON = {
                type: 'input_value',
                name: placeholder
            };

            let defaultValue =
                typeof argInfo.defaultValue === 'undefined' ? null :
                    maybeFormatMessage(argInfo.defaultValue, this.makeMessageContextForTarget()).toString();

            // in new ArgumentType CCW_HAT_PARAMETER
            // use placeholder as local reporter blocks name
            if (argInfo.type === ArgumentType.CCW_HAT_PARAMETER) {
                defaultValue = placeholder;
            }

            if (argTypeInfo.check) {
                // Right now the only type of 'check' we have specifies that the
                // input slot on the block accepts Boolean reporters, so it should be
                // shaped like a hexagon
                argJSON.check = argTypeInfo.check;
            }

            let valueName;
            let shadowType;
            let fieldName;
            if (argInfo.menu) {
                const menuInfo = context.categoryInfo.menuInfo[argInfo.menu];
                if (menuInfo.acceptReporters) {
                    valueName = placeholder;
                    shadowType = this._makeExtensionMenuId(argInfo.menu, context.categoryInfo.id);
                    fieldName = argInfo.menu;
                } else {
                    argJSON.type = 'field_dropdown';
                    argJSON.options = this._convertMenuItems(menuInfo.items);
                    valueName = null;
                    shadowType = null;
                    fieldName = placeholder;
                }
            } else {
                valueName = placeholder;
                shadowType = (argTypeInfo.shadow && argTypeInfo.shadow.type) || null;
                fieldName = (argTypeInfo.shadow && argTypeInfo.shadow.fieldName) || null;
            }

            // <value> is the ScratchBlocks name for a block input.
            if (valueName) {
                context.inputList.push(`<value name="${xmlEscape(placeholder)}">`);
            }

            // The <shadow> is a placeholder for a reporter and is visible when there's no reporter in this input.
            // Boolean inputs don't need to specify a shadow in the XML.
            if (shadowType) {
                context.inputList.push(`<shadow type="${xmlEscape(shadowType)}">`);
            }

            // A <field> displays a dynamic value: a user-editable text field, a drop-down menu, etc.
            // Leave out the field if defaultValue or fieldName are not specified
            if (defaultValue !== null && fieldName) {
                context.inputList.push(`<field name="${xmlEscape(fieldName)}">${xmlEscape(defaultValue)}</field>`);
            }

            if (shadowType) {
                context.inputList.push('</shadow>');
            }

            if (valueName) {
                context.inputList.push('</value>');
            }
        }

        const argsName = `args${context.outLineNum}`;
        const blockArgs = (context.blockJSON[argsName] = context.blockJSON[argsName] || []);
        if (argJSON) blockArgs.push(argJSON);
        const argNum = blockArgs.length;
        context.argsMap[placeholder] = argNum;

        return `%${argNum}`;
    }

    /**
     * @returns {Array.<object>} scratch-blocks XML for each category of extension blocks, in category order.
     * @param {?Target} [target] - the active editing target (optional)
     * @param {object} [options] - 搜索时传入 includeVariants 以显示每一种形态
     * @property {string} id - the category / extension ID
     * @property {string} xml - the XML text for this category, starting with `<category>` and ending with `</category>`
     */
    getBlocksXML (target, options = {}) {
        // 扩展可以标 onlyVisibleOnShortcut 藏起来；调试时设 __GANDI_SHOW_HIDDEN_EXTENSIONS 全部显示
        // （__XIGUA_SHORTCUT 是 Gandi 2 里同一个开关的旧名，继续认）。
        const showHidden = global.__GANDI_SHOW_HIDDEN_EXTENSIONS || global.__XIGUA_SHORTCUT;
        // eslint-disable-next-line max-len
        return this._blockInfo.filter(({onlyVisibleOnShortcut}) => showHidden || !onlyVisibleOnShortcut).map(categoryInfo => {
            const {name, color1, color2=Color.darkenHex(color1, 0.1)} = categoryInfo;
            // Filter out blocks that aren't supposed to be shown on this target, as determined by the block info's
            // `hideFromPalette` and `filter` properties.
            const paletteBlocks = categoryInfo.blocks.filter(block => {
                let blockFilterIncludesTarget = true;
                // If an editing target is not passed, include all blocks
                // If the block info doesn't include a `filter` property, always include it
                if (target && block.info.filter) {
                    blockFilterIncludesTarget = block.info.filter.includes(
                        target.isStage ? TargetType.STAGE : TargetType.SPRITE
                    );
                }
                // Gandi 给内置扩展加的积木（`gandiEnhanced`）跟核心积木一样，「原版增强」开着才进积木栏
                if (block.info.gandiEnhanced && !this.enhancedBlocks) return false;
                // If the block info's `hideFromPalette` is true, then filter out this block
                const group = block.info.variantGroup;
                return blockFilterIncludesTarget && !block.info.hideFromPalette &&
                    (!group || options.includeVariants || block.info.opcode === group[0].opcode);
            });

            const colorXML = `colour="${xmlEscape(color1)}" secondaryColour="${xmlEscape(color2)}"`;

            // Use a menu icon if there is one. Otherwise, use the block icon. If there's no icon,
            // the category menu will show its default colored circle.
            let menuIconURI = '';
            if (categoryInfo.menuIconURI) {
                menuIconURI = categoryInfo.menuIconURI;
            } else if (categoryInfo.blockIconURI) {
                menuIconURI = categoryInfo.blockIconURI;
            }
            const menuIconXML = menuIconURI ?
                `iconURI="${xmlEscape(menuIconURI)}"` : '';

            let statusButtonXML = '';
            let extensionTipXML = '';
            if (categoryInfo.showStatusButton) {
                statusButtonXML = 'showStatusButton="true"';
            }

            if (categoryInfo.warningTipText) {
                extensionTipXML = `warningTipText="${categoryInfo.warningTipText}"`;
            }
            let xml = `<category name="${xmlEscape(name)}"`;
            xml += ` id="${xmlEscape(categoryInfo.id)}"`;
            xml += ' official="false"';
            xml += ` ${statusButtonXML}`;
            xml += ` ${extensionTipXML}`;
            xml += ` ${colorXML}`;
            xml += ` ${menuIconXML}>`;
            xml += paletteBlocks.map(block => block.xml).join('');
            xml += '</category>';

            return {
                id: categoryInfo.id,
                xml
            };
        });
    }

    /**
     * @returns {Array.<string>} - an array containing the scratch-blocks JSON information for each dynamic block.
     */
    getBlocksJSON () {
        return this._blockInfo.reduce(
            (result, categoryInfo) => result.concat(categoryInfo.blocks.map(blockInfo => blockInfo.json)), []);
    }

    /**
     * One-time initialization for Scratch Link support.
     */
    _initScratchLink () {
        // Check that we're actually in a real browser, not Node.js or JSDOM, and we have a valid-looking origin.
        // note that `if (self?....)` will throw if `self` is undefined, so check for that first!
        if (typeof self !== 'undefined' &&
            typeof document !== 'undefined' &&
            document.getElementById &&
            self.origin &&
            self.origin !== 'null' && // note this is a string comparison, not a null check
            self.navigator &&
            self.navigator.userAgent &&
            !(
                self.navigator.userAgent.includes('Node.js') ||
                self.navigator.userAgent.includes('jsdom')
            )
        ) {
            // Create a script tag for the Scratch Link browser extension, unless one already exists
            const scriptElement = document.getElementById('scratch-link-extension-script');
            if (!scriptElement) {
                const script = document.createElement('script');
                script.id = 'scratch-link-extension-script';
                document.body.appendChild(script);

                // Tell the browser extension to inject its script.
                // If the extension isn't present or isn't active, this will do nothing.
                self.postMessage('inject-scratch-link-script', self.origin);
            }
        }
    }

    /**
     * Get a scratch link socket.
     * @param {string} type Either BLE or BT
     * @returns {ScratchLinkSocket} The scratch link socket.
     */
    getScratchLinkSocket (type) {
        const factory = this._linkSocketFactory || this._defaultScratchLinkSocketFactory;
        return factory(type);
    }

    /**
     * Configure how ScratchLink sockets are created. Factory must consume a "type" parameter
     * either BT or BLE.
     * @param {Function} factory The new factory for creating ScratchLink sockets.
     */
    configureScratchLinkSocketFactory (factory) {
        this._linkSocketFactory = factory;
    }

    /**
     * The default scratch link socket creator, using websockets to the installed device manager.
     * @param {string} type Either BLE or BT
     * @returns {ScratchLinkSocket} The new scratch link socket (a WebSocket object)
     */
    _defaultScratchLinkSocketFactory (type) {
        const Scratch = self.Scratch;
        const ScratchLinkSafariSocket = Scratch && Scratch.ScratchLinkSafariSocket;
        // detect this every time in case the user turns on the extension after loading the page
        const useSafariSocket = ScratchLinkSafariSocket && ScratchLinkSafariSocket.isSafariHelperCompatible();
        return useSafariSocket ? new ScratchLinkSafariSocket(type) : new ScratchLinkWebSocket(type);
    }

    /**
     * Register an extension that communications with a hardware peripheral by id,
     * to have access to it and its peripheral functions in the future.
     * @param {string} extensionId - the id of the extension.
     * @param {object} extension - the extension to register.
     */
    registerPeripheralExtension (extensionId, extension) {
        this.peripheralExtensions[extensionId] = extension;
    }

    /**
     * Tell the specified extension to scan for a peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    scanForPeripheral (extensionId) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].scan();
        }
    }

    /**
     * Connect to the extension's specified peripheral.
     * @param {string} extensionId - the id of the extension.
     * @param {number} peripheralId - the id of the peripheral.
     */
    connectPeripheral (extensionId, peripheralId) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].connect(peripheralId);
        }
    }

    /**
     * Disconnect from the extension's connected peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    disconnectPeripheral (extensionId) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].disconnect();
        }
    }

    /**
     * Returns whether the extension has a currently connected peripheral.
     * @param {string} extensionId - the id of the extension.
     * @return {boolean} - whether the extension has a connected peripheral.
     */
    getPeripheralIsConnected (extensionId) {
        let isConnected = false;
        if (this.peripheralExtensions[extensionId]) {
            isConnected = this.peripheralExtensions[extensionId].isConnected();
        }
        return isConnected;
    }

    /**
     * Emit an event to indicate that the microphone is being used to stream audio.
     * @param {boolean} listening - true if the microphone is currently listening.
     */
    emitMicListening (listening) {
        this.emit(Runtime.MIC_LISTENING, listening);
    }

    /**
     * 停止时让一个角色收拾自己。扩展改写过的 onStopAll 在没有 drawable 的角色（后台场景）上抛了，
     * 就退回没改过的那一份：一个角色抛错不能让「停止」半途而废（克隆体删不掉、删场景失败）。
     * @param {Target} target 角色
     */
    _targetOnStopAll (target) {
        try {
            target.onStopAll();
        } catch (e) {
            const base = target.constructor && target.constructor.baseOnStopAll;
            if (!this._warnedOnStopAll) {
                this._warnedOnStopAll = true;
                log.warn('onStopAll threw (an extension patched it?), falling back', e);
            }
            if (typeof base === 'function' && base !== target.onStopAll) base.call(target);
        }
    }

    /**
     * Retrieve the function associated with the given opcode.
     * @param {!string} opcode The opcode to look up.
     * @return {Function} The function which implements the opcode.
     */
    getOpcodeFunction (opcode) {
        const fn = this._primitives[opcode];
        // 被看着的后台场景里，自己读 DOM 鼠标的几块社区积木改按虚拟鼠标回答（见 scene-view.js）
        if (opcode.charCodeAt(0) === 87 && opcode.startsWith('WitCatMouse_')) return SceneViews.wrapPrimitive(this, opcode, fn);
        return fn;
    }

    /**
     * Return whether an opcode represents a hat block.
     * @param {!string} opcode The opcode to look up.
     * @return {boolean} True if the op is known to be a hat.
     */
    getIsHat (opcode) {
        return Object.prototype.hasOwnProperty.call(this._hats, opcode);
    }

    /**
     * Return whether an opcode represents an edge-activated hat block.
     * @param {!string} opcode The opcode to look up.
     * @return {boolean} True if the op is known to be a edge-activated hat.
     */
    getIsEdgeActivatedHat (opcode) {
        return Object.prototype.hasOwnProperty.call(this._hats, opcode) &&
            this._hats[opcode].edgeActivated;
    }


    /**
     * Attach the audio engine
     * @param {!AudioEngine} audioEngine The audio engine to attach
     */
    attachAudioEngine (audioEngine) {
        this.audioEngine = audioEngine;
    }

    /**
     * Attach the renderer
     * @param {!RenderWebGL} renderer The renderer to attach
     */
    attachRenderer (renderer) {
        this.renderer = renderer;
        this.renderer.setLayerGroupOrdering(StageLayering.LAYER_GROUPS);
        if (this.getTargetForStage()) renderer.setRendererPreference?.(this.rendererPreference);
        this.renderer.offscreenTouching = !this.runtimeOptions.fencing;
        // 场景脚本建的 drawable 要记到场景名下，切走时才藏得掉（扩展画布，反馈 #616）
        if (this.scenes) this.scenes.drawables.attach(renderer);
        this.updatePrivacy();
        if (this.ioDevices.video && this.ioDevices.video._rendererChanged) {
            this.ioDevices.video._rendererChanged(renderer);
        }
    }

    /**
     * Set the bitmap adapter for the VM/runtime, which converts scratch 2
     * bitmaps to scratch 3 bitmaps. (Scratch 3 bitmaps are all bitmap resolution 2)
     * @param {!function} bitmapAdapter The adapter to attach
     */
    attachV2BitmapAdapter (bitmapAdapter) {
        this.v2BitmapAdapter = bitmapAdapter;
    }

    /**
     * Attach the storage module
     * @param {!ScratchStorage} storage The storage module to attach
     */
    attachStorage (storage) {
        this.storage = storage;
        this.storage.onLoadCostumeError = this.storage.onLoadCostumeError || (() => {});

        if (this.isPackaged) {
            // In packaged runtime mode, generating real asset IDs is a waste of time.
            // We do still want to preserve every asset having a unique ID.
            const originalCreateAsset = storage.createAsset;
            let assetIdCounter = 0;
            // eslint-disable-next-line no-unused-vars
            storage.createAsset = function packagedCreateAsset (assetType, dataFormat, data, assetId, generateId) {
                if (!assetId) {
                    assetId = (++assetIdCounter).toString();
                }
                return originalCreateAsset.call(
                    this,
                    assetType,
                    dataFormat,
                    data,
                    assetId,
                    // Never generate real asset ID
                    false
                );
            };
        }

        fetchWithTimeout.setFetch(storage.scratchFetch.scratchFetch);
        this.resetRunId();
    }

    attachBlocks (scratchBlocks) {
        this.scratchBlocks = scratchBlocks;
    }

    // -----------------------------------------------------------------------------
    // -----------------------------------------------------------------------------

    /**
     * The live thread of a script on a target, as the thread map used to answer it.
     * @param {Target} target The target.
     * @param {string} topBlock The script's top block id.
     * @returns {Thread|undefined} The thread.
     */
    _liveThreadOf (target, topBlock) {
        const record = Thread.scriptRecord(target, topBlock);
        return record.liveEpoch === this._liveEpoch && record.live !== null ? record.live : undefined;
    }

    /**
     * 线程表还是不是「每一项的 _ti 都等于它的下标」。运行时自己动表的地方（_pushThread、_restartThread、
     * 两处压缩、stopAll）都维护这一条，并记下表和长度；外面直接 push / splice / 整张换表时长度或表对不上，
     * 下一次问的时候整张重记一遍（O(N) 一次）再接着信。外面原地改某一格、排序这种长度不变的改法认不出来，
     * 语料和编辑器里都没有这种写法。
     * 对不上就整张重记。之后表里每一项的 _ti 都等于它的下标。
     * @private
     */
    _syncThreadIndex () {
        const threads = this.threads;
        if (threads === this._tiThreads && threads.length === this._tiLength) return;
        for (let i = 0; i < threads.length; i++) threads[i]._ti = i;
        this._tiThreads = threads;
        this._tiLength = threads.length;
    }

    /**
     * 线程表原地压缩完（sequencer / removeKilledThreads）：留下的那些已经写过新下标，这里只记长度。
     * 压缩前表就不可信的话保持不可信，下次问的时候整张重记。
     * @param {number} oldLength 压缩前的长度。
     * @private
     */
    _noteThreadsCompacted (oldLength) {
        if (oldLength !== this.threads.length) this.sequencer._sleepList = null;
        if (this.threads === this._tiThreads && this._tiLength === oldLength) this._tiLength = this.threads.length;
    }

    /**
     * 线程在不在 runtime.threads 里（= 原来的 `threads.indexOf(thread) !== -1`），O(1)。
     * 「已经 DONE、还没压缩掉的线程仍算在表里」「被重启替换掉的旧线程不算」两条老语义照旧，
     * 因为判据就是数组成员关系本身。
     * @param {?Thread} thread 线程。
     * @returns {boolean} 在表里。
     */
    hasThread (thread) {
        return thread !== null && typeof thread === 'object' && this._threadIndex(thread) !== -1;
    }

    /**
     * 同上，返回下标（不在表里是 -1）。
     * @param {Thread} thread 线程。
     * @returns {number} 下标。
     * @private
     */
    _threadIndex (thread) {
        const threads = this.threads;
        const i = thread._ti;
        if (i >= 0 && threads[i] === thread) return i;
        // 表可信时表里每一项的 _ti 都等于它的下标，对不上就一定不在表里。外面直接 push 进来的线程
        // 让长度对不上，这里会整张重记一遍，它也就有了下标。
        this._syncThreadIndex();
        const j = thread._ti;
        if (j >= 0 && threads[j] === thread) return j;
        // -1：运行时亲手拿掉的（压缩、重启替换、停止全部），之后也没人放回来（放回来长度会变，上面就重记了）
        if (j === -1) return -1;
        // 其余（外面自己 new 出来原地换进某一格的、被外面 splice 掉又塞回别处的）：老老实实找
        return threads.indexOf(thread);
    }

    /**
     * 往线程表末尾加一条，顺手记下标。
     * @param {Thread} thread 线程。
     * @private
     */
    _appendThread (thread) {
        const threads = this.threads;
        const trusted = threads === this._tiThreads && threads.length === this._tiLength;
        thread._ti = threads.length;
        threads.push(thread);
        if (trusted) this._tiLength = threads.length;
    }

    /**
     * threadMap.set(thread.getId(), thread).
     * @param {Thread} thread The thread.
     */
    _setLiveThread (thread) {
        const record = Thread.scriptRecord(thread.target, thread.topBlock);
        record.live = thread;
        record.liveEpoch = this._liveEpoch;
        thread._record = record;
    }

    /**
     * threadMap.delete(thread.getId()), or with onlyIfSame, only when the entry is this thread.
     * @param {Thread} thread The thread.
     * @param {boolean} onlyIfSame Leave the entry alone when it is another thread of the same script.
     */
    _clearLiveThread (thread, onlyIfSame) {
        const record = thread._record;
        if (record === null || record.liveEpoch !== this._liveEpoch) return;
        if (onlyIfSame && record.live !== thread) return;
        record.live = null;
    }

    /**
     * The live threads by id, Map-shaped, for code outside the runtime (and tests) that still uses the old
     * thread map. Backed by the script records; see _liveEpoch.
     * @type {LiveThreadMap}
     */
    get threadMap () {
        if (!this._liveThreadMap) this._liveThreadMap = new LiveThreadMap(this);
        return this._liveThreadMap;
    }

    set threadMap (value) {
        // The live threads are kept per script; see _liveEpoch.
    }

    /**
     * 异步自制积木：在调用者的角色上另起一条线程跑定义，调用者不等。见 engine/async-procedure.js。
     * 编译产物直接调这个方法。
     * @param {!Thread} caller 调用者的线程。
     * @param {string} procedureCode proccode。
     * @param {?Target} globalTarget 全局积木所在的角色，不知道传 null。
     * @param {Array<*>} values 按参数序号排好的参数值。
     * @param {?string} variant 编译产物里被调用者那一版的键；解释器传 null。
     * @return {?Thread} 新线程。
     */
    startAsyncProcedure (caller, procedureCode, globalTarget, values, variant) {
        return AsyncProcedure.startAsyncProcedure(this, caller, procedureCode, globalTarget, values, variant);
    }

    /**
     * Create a thread and push it to the list of threads.
     * @param {!string} id ID of block that starts the stack.
     * @param {!Target} target Target to run thread on.
     * @param {?object} opts optional arguments
     * @param {?boolean} opts.stackClick true if the script was activated by clicking on the stack
     * @param {?boolean} opts.updateMonitor true if the script should update a monitor value
     * @param {?object} opts.hatParam store ccw_hat_parameter
     * @return {!Thread} The newly created thread.
     */
    _pushThread (id, target, opts) {
        const thread = new Thread(id, true);
        thread.target = target;
        thread.stackClick = Boolean(opts && opts.stackClick);
        thread.updateMonitor = Boolean(opts && opts.updateMonitor);
        thread.blockContainer = thread.updateMonitor ?
            this.monitorBlocks :
            target.blocks;

        // store hat param for ccw_hat_parameter
        if (opts && opts.hatParam) {
            thread.hatParam = opts.hatParam;
        }

        this._appendThread(thread);
        this._listThread(thread);
        this._threadsVersion++;
        if (!thread.stackClick && !thread.updateMonitor) {
            this._setLiveThread(thread);
        }
        // 边沿 hat 的条件已经在线程外求过（_startEdgeHats），编译产物的 hat.edge 不再求一遍
        if (opts && opts.edgePrefired) thread.edgePrefired = true;

        // tw: compile new threads. Do not attempt to compile monitor threads.
        // noCompile：异步自制积木的线程由调用方自己装上过程函数（engine/async-procedure.js）
        if (!(opts && (opts.updateMonitor || opts.noCompile)) && this.compilerOptions.enabled) {
            // 编译产物的工厂头（const stage = runtime.getTargetForStage()，以及编译期算好的
            // getSpriteTargetByName 之类常量）要在线程所属场景的上下文里求值——tryCompile 只在
            // 真的要跑工厂时才自己套上那个上下文（接手上一条线程的产物时用不着）。
            thread.tryCompile();
        }

        return thread;
    }

    /**
     * Stop a thread: stop running it immediately, and remove it from the thread list later.
     * @param {!Thread} thread Thread object to remove from actives
     */
    _stopThread (thread) {
        // Mark the thread for later removal
        thread.isKilled = true;
        this._motionEpoch++;
        this._hasKilledThreads = true;
        // Inform sequencer to stop executing that thread.
        this.sequencer.retireThread(thread);
    }

    /**
     * Restart a thread in place, maintaining its position in the list of threads.
     * This is used by `startHats` to and is necessary to ensure 2.0-like execution order.
     * Test project: https://scratch.mit.edu/projects/130183108/
     * @param {!Thread} thread Thread object to restart.
     * @return {Thread} The restarted thread.
     */
    _restartThread (thread) {
        const newThread = new Thread(thread.topBlock, true);
        newThread.target = thread.target;
        newThread.stackClick = thread.stackClick;
        newThread.updateMonitor = thread.updateMonitor;
        newThread.blockContainer = thread.blockContainer;

        // ccw: store hat_parameter
        if (thread.hatParam) {
            newThread.hatParam = thread.hatParam;
        }
        // 原来是 threads.indexOf：一帧给一千个还在跑的接收者重发广播，每个都要扫一遍整张表
        const i = this._threadIndex(thread);
        // tw: when a thread is restarted, we have to check whether the previous script was attempted to be compiled.
        if (thread.triedToCompile && this.compilerOptions.enabled) {
            // 与 _pushThread 同理（场景上下文由 tryCompile 自己套）。
            // 旧线程就地被新线程替换掉（i > -1）时，它的编译产物可以直接交给新线程。
            newThread.tryCompile(i > -1 ? thread : null);
        }
        if (!newThread.stackClick && !newThread.updateMonitor) {
            this._setLiveThread(newThread);
        }
        if (i > -1) {
            this.threads[i] = newThread;
            newThread._ti = i;
            thread._ti = -1;
            this._unlistThread(thread);
            this._listThread(newThread);
            this._threadsVersion++;
            return newThread;
        }
        this._appendThread(thread);
        this._listThread(thread);
        this._threadsVersion++;
        return thread;
    }

    /**
     * Note that a thread was put into runtime.threads, and add it to its target's own list.
     * The target's list keeps threads that have left runtime.threads since (they are dropped the
     * next time it is compacted), so it is compacted whenever it doubles: a target that starts a
     * thread every frame does not grow it without bound.
     * @param {Thread} thread The thread just put into runtime.threads.
     */
    _listThread (thread) {
        const target = thread.target;
        // 没有角色的线程不登记：登记数对不上，stopForTarget 就退回逐条扫，结果照旧
        if (target === null || typeof target !== 'object') return;
        if (!thread.listed) {
            thread.listed = true;
            this._listedCount++;
        }
        let list = target._threads;
        if (!list || target._threadsEpoch !== this._threadListEpoch) {
            // 上一代的名单：里面的线程都不在线程表里了
            if (list) for (let i = 0; i < list.length; i++) list[i].inTargetList = false;
            list = target._threads = [];
            target._threadsEpoch = this._threadListEpoch;
            target._threadsCap = 8;
        } else if (list.length >= target._threadsCap) {
            let kept = 0;
            for (let i = 0; i < list.length; i++) {
                const t = list[i];
                if (t.listed) list[kept++] = t;
                else t.inTargetList = false;
            }
            list.length = kept;
            target._threadsCap = Math.max(8, kept * 2);
        }
        if (!thread.inTargetList) {
            thread.inTargetList = true;
            list.push(thread);
        }
    }

    /**
     * Note that a thread left runtime.threads.
     * @param {Thread} thread The thread just taken out of runtime.threads.
     */
    _unlistThread (thread) {
        if (thread.listed) {
            thread.listed = false;
            this._listedCount--;
        }
    }

    emitCompileError (target, error) {
        this.emit(Runtime.COMPILE_ERROR, target, error);
    }

    /**
     * Return whether a thread is currently active/running.
     * @param {?Thread} thread Thread object to check.
     * @return {boolean} True if the thread is active/running.
     */
    isActiveThread (thread) {
        return (
            (
                thread.stack.length > 0 &&
                thread.status !== Thread.STATUS_DONE) &&
            this.hasThread(thread));
    }

    /**
     * Return whether a thread is waiting for more information or done.
     * @param {?Thread} thread Thread object to check.
     * @return {boolean} True if the thread is waiting
     */
    isWaitingThread (thread) {
        return (
            thread.status === Thread.STATUS_PROMISE_WAIT ||
            thread.status === Thread.STATUS_YIELD_TICK ||
            (thread.sleepDuration > 0 && thread.timer && this.currentMSecsFor(thread) - thread.timer.startTime < thread.sleepDuration) ||
            !this.isActiveThread(thread)
        );
    }

    /**
     * Toggle a script.
     * @param {!string} topBlockId ID of block that starts the script.
     * @param {?object} opts optional arguments to toggle script
     * @param {?string} opts.target target ID for target to run script on. If not supplied, uses editing target.
     * @param {?boolean} opts.stackClick true if the user activated the stack by clicking, false if not. This
     *     determines whether we show a visual report when turning on the script.
     */
    toggleScript (topBlockId, opts) {
        opts = Object.assign({
            target: this._editingTarget,
            stackClick: false
        }, opts);
        // Remove any existing thread.
        for (let i = 0; i < this.threads.length; i++) {
            // Toggling a script that's already running turns it off
            if (this.threads[i].topBlock === topBlockId && this.threads[i].status !== Thread.STATUS_DONE) {
                const blockContainer = opts.target.blocks;
                const opcode = blockContainer.getOpcode(blockContainer.getBlock(topBlockId));

                if (this.getIsEdgeActivatedHat(opcode) && this.threads[i].stackClick !== opts.stackClick) {
                    // Allow edge activated hat thread stack click to coexist with
                    // edge activated hat thread that runs every frame
                    continue;
                }
                this._stopThread(this.threads[i]);
                return;
            }
        }
        // Otherwise add it.
        this._pushThread(topBlockId, opts.target, opts);
    }

    /**
     * Enqueue a script that when finished will update the monitor for the block.
     * @param {!string} topBlockId ID of block that starts the script.
     * @param {?Target} optTarget target Target to run script on. If not supplied, uses editing target.
     */
    addMonitorScript (topBlockId, optTarget) {
        if (!optTarget) optTarget = this._editingTarget;
        // Don't re-add the script if it's already running
        const running = this._monitorThreads.get(topBlockId);
        if (running !== undefined && running.epoch === this._liveEpoch && running.thread.status !== Thread.STATUS_DONE) {
            return;
        }
        // Otherwise add it.
        const thread = this._pushThread(topBlockId, optTarget, {updateMonitor: true});
        this._monitorThreads.set(topBlockId, {thread, epoch: this._liveEpoch});
    }

    /**
     * Run a function `f` for all scripts in a workspace.
     * `f` will be called with two parameters:
     *  - the top block ID of the script.
     *  - the target that owns the script.
     * @param {!Function} f Function to call for each script.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     */
    allScriptsDo (f, optTarget) {
        let targets = this.executableTargets;
        if (optTarget) {
            targets = [optTarget];
        }
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            const scripts = target.blocks.getScripts();
            for (let j = 0; j < scripts.length; j++) {
                const topBlockId = scripts[j];
                f(topBlockId, target);
            }
        }
    }

    /**
     * Run a function `f` for all scripts with a given opcode.
     * @param {!string} opcode Opcode of the scripts to visit.
     * @param {!Function} f Function to call with (script, target).
     * @param {Target=} optTarget Optionally, a target to restrict to.
     * @param {string=} optSceneId Optionally, only visit targets of this scene（跨场景角色恒可见）。
     * @param {{field: string, value: string}=} optMatch Optionally, only visit scripts whose hat field has this
     *     (uppercased) value. Scripts are visited in the same order as without it.
     */
    allScriptsByOpcodeDo (opcode, f, optTarget, optSceneId, optMatch) {
        const targets = this.executableTargets;
        // '*' 是跨场景角色的归属，它与任何场景互通，所以拿它当过滤条件等于不过滤
        const sceneId = (optSceneId && optSceneId !== SHARED_SCENE_ID) ? optSceneId : null;
        // 暂停的场景连 hat 都不收（边沿 hat 每帧全量轮询，收下来也只会堆一批跑不动的线程）。
        // 一个场景都没暂停时这里是 null，下面那句比较直接短路，热路径上没有额外成本。
        const paused = this.scenes ? this.scenes.pausedSceneIds() : null;
        // Clones share their sprite's block container and sit next to it in the executable list, so
        // remembering the last container answers most lookups with one reference compare. This runs
        // once per edge-activated hat per frame over every target, so it matters with many clones.
        let lastBlocks = null;
        let lastScripts = null;
        // Clones of different sprites are interleaved in the list (a unit made of four sprites is four
        // clones in a row), so "same container as the one before" misses on every target. Each container
        // also remembers its answer for this call, marked with a token only this call has; the scripts of a
        // container cannot change while the call walks the list, since started threads run afterwards.
        // 单个克隆体启动时没有第二个容器需要复用，省去临时数组和标记对象。
        const token = optTarget ? null : {};
        for (let t = optTarget ? 0 : targets.length - 1; t >= 0; t--) {
            const target = optTarget || targets[t];
            // 场景定域：别的场景的 target 一律跳过，跨场景角色（'*'）永远收得到
            if (sceneId !== null && target.sceneId !== sceneId && target.sceneId !== SHARED_SCENE_ID) continue;
            if (paused !== null && paused.has(target.sceneId) &&
                !(opcode === 'gandiUI_when' && this.gameUI && this.gameUI.paused.has(target.sceneId))) continue;
            let scripts;
            const blocks = target.blocks;
            if (blocks === lastBlocks) {
                scripts = lastScripts;
            } else if (token && blocks._hatMemoToken === token) {
                scripts = blocks._hatMemoScripts;
                lastBlocks = blocks;
                lastScripts = scripts;
            } else {
                scripts = optMatch ?
                    BlocksRuntimeCache.getScriptsMatching(blocks, opcode, optMatch.field, optMatch.value) :
                    null;
                if (scripts === null) scripts = BlocksRuntimeCache.getScripts(blocks, opcode);
                if (token) {
                    blocks._hatMemoToken = token;
                    blocks._hatMemoScripts = scripts;
                    lastBlocks = blocks;
                    lastScripts = scripts;
                }
            }
            for (let j = 0; j < scripts.length; j++) {
                f(scripts[j], target);
            }
        }
    }

    /**
     * Start all relevant hats.
     * @param {!string} requestedHatOpcode Opcode of hats to start.
     * @param {object=} optMatchFields Optionally, fields to match on the hat.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     * @param {(object|Array)=} hatParam Optionally, start hats with ccw_hat_parameter if true,
                                    will skip field check and inject ccw_hat_parameter to thread.
     *     数组是带参数的广播：每顶帽子的椭圆名字不一样，按位置各绑一份。
     * @param {string=} optSceneId Optionally, only start hats on targets of this scene.
     *     不给就不过滤（今天的行为）；跨场景角色永远收得到。
     * @return {Array.<Thread>} List of threads started by this function.
     */
    startHats (requestedHatOpcode,
        optMatchFields, optTarget, hatParam, optSceneId) {
            if (!Object.prototype.hasOwnProperty.call(this._hats, requestedHatOpcode)) {
            // No known hat with this opcode.
            return;
        }
        const instance = this;
        const newThreads = [];
        // Look up metadata for the relevant hat.
        const hatMeta = instance._hats[requestedHatOpcode];


        for (const opts in optMatchFields) {
            if (!Object.prototype.hasOwnProperty.call(optMatchFields, opts) ||
                    typeof optMatchFields[opts] !== 'string')
                continue;
            // The value of the field might be non-string data types
            optMatchFields[opts] = optMatchFields[opts].toUpperCase();
        }


        // tw: By assuming that all new threads will not interfere with eachother, we can optimize the loops
        // inside the allScriptsByOpcodeDo callback below.
        const startingThreadListLength = this.threads.length;

        // Scratch's own event and control hats never run two threads for the same script, so an
        // existing one can be found by key instead of by scanning the thread list. Extension hats
        // honour runtimeOptions.hatsConcurrency and still need the scan.
        const singleThreadPerHat = requestedHatOpcode.startsWith('event_') ||
            requestedHatOpcode.startsWith('control_');

        // With a single field to match (a broadcast name, a key) only the scripts that have that value are
        // visited; the field check in the callback below still runs and passes. Same scripts, same order.
        let match = null;
        for (const field in optMatchFields) {
            if (!Object.prototype.hasOwnProperty.call(optMatchFields, field)) continue;
            if (match !== null || typeof optMatchFields[field] !== 'string') {
                match = false;
                break;
            }
            match = {field, value: optMatchFields[field]};
        }

        // 同一次广播里克隆体共用接收帽的形参表。每个线程仍拿到独立的参数对象。
        const bindings = Array.isArray(hatParam) ? new Map() : null;
        // Consider all scripts, looking for hats with opcode `requestedHatOpcode`.
        this.allScriptsByOpcodeDo(requestedHatOpcode, (script, target) => {
            const {
                blockId: topBlockId,
                fieldsOfInputs: hatFields
            } = script;


            // Match any requested fields.
            // For example: ensures that broadcasts match.
            // This needs to happen before the block is evaluated
            // (i.e., before the predicate can be run) because "broadcast and wait"
            // needs to have a precise collection of started threads.
            // A single field is compared directly (no for-in); the index has usually picked only
            // matching scripts already, but a container it could not index falls back to all of them.
            if (match) {
                if (hatFields[match.field].value !== match.value) return;
            } else {
                for (const matchField in optMatchFields) {
                    if (hatFields[matchField].value !== optMatchFields[matchField]) {
                        // Field mismatch.
                        return;
                    }
                }
            }

            let scriptParam = hatParam;
            if (bindings) {
                const bound = bindings.get(script);
                if (typeof bound === 'undefined') {
                    scriptParam = bindBroadcastParams(target.blocks, topBlockId, hatParam);
                    bindings.set(script, scriptParam);
                } else {
                    scriptParam = bound && {...bound};
                }
            }

            if (hatMeta.restartExistingThreads) {
                // If `restartExistingThreads` is true, we should stop
                // any existing threads starting with the top block.
                const existingThread = this._liveThreadOf(target, topBlockId);
                if (existingThread) {
                    if (scriptParam) {
                        existingThread.hatParam = scriptParam;
                    } else if (requestedHatOpcode === 'event_whenbroadcastreceived') {
                        // 这次没带参数：重启不能留着上一次广播带来的值
                        existingThread.hatParam = null;
                    }
                    const thread = this._restartThread(existingThread);
                    newThreads.push(thread);
                    return;
                }
            } else if (singleThreadPerHat) {
                // Standard event and control hats allow only one live thread per script, which is
                // exactly what threadMap is keyed on. Scanning the thread list instead would cost
                // O(threads) per started hat, so starting one hat on each of n clones would be
                // quadratic -- that is the dominant cost of spawning a few thousand clones.
                const existingThread = this._liveThreadOf(target, topBlockId);
                if (existingThread && existingThread.status !== Thread.STATUS_DONE) {
                    return;
                }
            } else if (this._hatAtCapacity(target, topBlockId, startingThreadListLength)) {
                // Extension hats may run several threads per script, up to hatsConcurrency.
                return;
            }

            let opt = null;
            if (scriptParam) {
                opt = {hatParam: scriptParam};
            }
            const thread = this._pushThread(topBlockId, target, opt);
            // Start the thread with this top block.
            newThreads.push(thread);
        }, optTarget, optSceneId, match || null);
        // For compatibility with Scratch 2, edge triggered hats need to be processed before
        // threads are stepped. See ScratchRuntime.as for original implementation
        newThreads.forEach(thread => {
            // A compiled thread whose hat has nothing to evaluate has nothing to do here.
            if (thread.isCompiled && !thread.executableHat) return;
            // 这一步在 sequencer 之外跑，上下文得自己带上，否则后台场景的 hat 第一块读到前台舞台
            this.withSceneContext(this.scenes.sceneOf(thread.target), () => {
                if (thread.isCompiled) {
                    if (thread.executableHat) {
                        // It is quite likely that we are currently executing a block, so make sure
                        // that we leave the compiler's state intact at the end.
                        compilerExecute.saveGlobalState();
                        compilerExecute(thread);
                        compilerExecute.restoreGlobalState();
                    }
                } else {
                    execute(this.sequencer, thread);
                    thread.goToNextBlock();
                }
            });
        });
        if (this.probe.level > 0) {
            const bo = optMatchFields && optMatchFields.BROADCAST_OPTION;
            this.probe.event(requestedHatOpcode === 'event_whenbroadcastreceived' ? 'broadcast' : 'hat',
                bo ? bo : requestedHatOpcode,
                optTarget || (this.sequencer.activeThread && this.sequencer.activeThread.target) || null, newThreads.length, 0);
        }
        if (this.debugger.armed && requestedHatOpcode === 'event_whenbroadcastreceived' && optMatchFields &&
            optMatchFields.BROADCAST_OPTION) {
            this.debugger.eventHappened(`broadcast:${optMatchFields.BROADCAST_OPTION}`, this.sequencer.activeThread);
        }
        return newThreads;

    }

    /**
     * 扩展 hat（以及 looks_ 这类不是 event_ / control_ 开头的 hat）同一个脚本在同一个角色上已经有
     * hatsConcurrency 条没结束的线程了吗。只数这次 startHats 开始之前就在表里的（下标 < startingLength），
     * 不数点击出来的。
     *
     * 原来每个 (角色, 脚本) 都把整张线程表扫一遍：没有活线程时要扫完才知道，两千个克隆体各挂一顶默认
     * 边沿触发的扩展 hat、背景两千条线程，每帧就是四百万次比较。现在走这个角色自己的线程名单
     * （Target._threads，_listThread 维护）；登记数对不上（有人绕过 _pushThread 改了线程表）就退回逐条扫。
     * @param {Target} target 角色。
     * @param {string} topBlockId 脚本顶块。
     * @param {number} startingLength 这次 startHats 开始时线程表的长度。
     * @returns {boolean} 满了。
     * @private
     */
    _hatAtCapacity (target, topBlockId, startingLength) {
        const limit = this.runtimeOptions.hatsConcurrency;
        const threads = this.threads;
        let count = 0;
        if (this._listedCount === threads.length && target !== null && typeof target === 'object') {
            const list = target._threads;
            if (!list || target._threadsEpoch !== this._threadListEpoch) return false;
            for (let i = 0; i < list.length; i++) {
                const t = list[i];
                // stack click threads and hat threads can coexist
                if (!t.listed || t.topBlock !== topBlockId || t.stackClick || t.status === Thread.STATUS_DONE) continue;
                // 这次调用里刚建的不算（原来只扫到 startingLength 为止）
                const index = this._threadIndex(t);
                if (index === -1 || index >= startingLength) continue;
                if (limit <= ++count) return true;
            }
            return false;
        }
        for (let j = 0; j < startingLength; j++) {
            const t = threads[j];
            if (t.target === target && t.topBlock === topBlockId && !t.stackClick && t.status !== Thread.STATUS_DONE) {
                if (limit <= ++count) return true;
            }
        }
        return false;
    }

    /**
     * 每帧轮询一种边沿 hat（_step 调）。和 startHats(opcode) 逐项一致，只是不给每个 (角色, 脚本) 建线程：
     *
     * 1. 先照 startHats 的规矩（倒序走 executableTargets、跳过暂停的场景、有活线程 / 并发满了就跳过）
     *    把要求值的 (角色, 脚本) 按顺序记下来 —— 这一步和原来建线程那一步看到的是同一张表。
     * 2. 再按同一个顺序逐个求值：编译器给了这段脚本的「纯条件」函数（compiler/edge-predicate.js）
     *    就在一条复用的探针线程上直接调它，更新边沿旧值，触发了才建线程（带 edgePrefired，编译产物的
     *    hat.edge 见到它就不再求一遍）；没有条件函数的（还没编译过、条件会让出、编译失败）就当场照老路
     *    建线程、跑 hat。求值的先后、线程在表里的先后都和原来一样。
     *
     * 下面这些情况整个交回 startHats：编译器关着、startHats 被人换掉了（编辑器的广播计数、物理软体会包它）、
     * 这种 hat 要重启已有线程、或者轮询开关关着（Runtime.edgeHatPolling）。
     *
     * 和原来唯一可见的差别：没触发的那些不再有一条「已经结束的线程」出现在这一帧的 doneThreads 里
     * （_lastStepDoneThreads、探针的 hat 计数）。「作品在运行」（绿旗亮着）原来正是靠它们，
     * 这里用 _edgePolls 补上，见 _step。
     * @param {string} opcode 边沿 hat 的 opcode。
     * @private
     */
    _pollEdgeHats (opcode) {
        const hatMeta = this._hats[opcode];
        if (!Runtime.edgeHatPolling || !this.compilerOptions.enabled || this.startHats !== ORIGINAL_START_HATS ||
            hatMeta.restartExistingThreads) {
            this.startHats(opcode);
            return;
        }
        const singleThreadPerHat = opcode.startsWith('event_') || opcode.startsWith('control_');
        const startingLength = this.threads.length;
        const targets = this.executableTargets;
        const paused = this.scenes ? this.scenes.pausedSceneIds() : null;
        const pairTargets = this._edgePairTargets;
        const pairScripts = this._edgePairScripts;
        let pairs = 0;
        let lastBlocks = null;
        let lastScripts = null;
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            if (paused !== null && paused.has(target.sceneId)) continue;
            const blocks = target.blocks;
            let scripts;
            if (blocks === lastBlocks) {
                scripts = lastScripts;
            } else {
                scripts = BlocksRuntimeCache.getScripts(blocks, opcode);
                lastBlocks = blocks;
                lastScripts = scripts;
            }
            for (let j = 0; j < scripts.length; j++) {
                const topBlockId = scripts[j].blockId;
                if (singleThreadPerHat) {
                    const existing = this._liveThreadOf(target, topBlockId);
                    if (existing && existing.status !== Thread.STATUS_DONE) continue;
                } else if (this._hatAtCapacity(target, topBlockId, startingLength)) {
                    continue;
                }
                pairTargets[pairs] = target;
                pairScripts[pairs] = topBlockId;
                pairs++;
            }
        }
        if (pairs === 0) return;

        const probe = this._edgeProbe || (this._edgeProbe = new Thread(null));
        const scenes = this.scenes;
        const previousCtx = this._sceneCtx;
        let fired = 0;
        compilerExecute.saveGlobalState();
        try {
            for (let k = 0; k < pairs; k++) {
                const target = pairTargets[k];
                const topBlockId = pairScripts[k];
                // 场景上下文和原来 startHats 里求 hat 时一样（withSceneContext(sceneOf(target))）
                this._sceneCtx = scenes ? scenes.sceneOf(target) : null;
                const predicate = this._edgePredicateFor(target, topBlockId, probe);
                if (predicate === null) {
                    // 老路：建线程、当场跑 hat（和 startHats 收尾那一段一样）
                    const thread = this._pushThread(topBlockId, target, null);
                    if (thread.isCompiled) {
                        if (thread.executableHat) {
                            compilerExecute(thread);
                        }
                    } else {
                        execute(this.sequencer, thread);
                        thread.goToNextBlock();
                    }
                    this._edgePolls++;
                    continue;
                }
                probe.target = target;
                probe.topBlock = topBlockId;
                probe.blockContainer = target.blocks;
                probe.status = Thread.STATUS_RUNNING;
                probe.stack[0] = topBlockId;
                probe.compatibilityStackFrame = null;
                compilerExecute.setCurrentThread(probe);
                const value = predicate();
                const hasOld = target.hasEdgeActivatedValue(topBlockId);
                const old = target.updateEdgeActivatedValue(topBlockId, value);
                this._edgePolls++;
                if (!(hasOld ? (!old && value) : value)) continue;
                // 声明了同步的积木在条件里停了线程：原来那条线程到这里已经结束，脚本体不会跑
                if (probe.status === Thread.STATUS_DONE) continue;
                this._pushThread(topBlockId, target, EDGE_PREFIRED_OPTS);
                fired++;
            }
        } finally {
            this._sceneCtx = previousCtx;
            compilerExecute.restoreGlobalState();
            for (let k = 0; k < pairs; k++) pairTargets[k] = null;
            probe.target = null;
            probe.blockContainer = null;
        }
        if (this.probe.level > 0) {
            this.probe.event('hat', opcode, null, fired, 0);
        }
    }

    /**
     * 这个角色上这段脚本的条件函数（见 _pollEdgeHats），没有就是 null。按脚本记录缓存，失效条件和
     * Thread.reuseInstance 复用编译产物的那一套一样：编译结果、变量表、compiledInstanceEpoch、场景。
     * 跨场景角色看的是前台舞台，不缓存。
     * @param {Target} target 角色。
     * @param {string} topBlockId 脚本顶块。
     * @param {Thread} probe 探针线程（条件函数绑在它上面）。
     * @returns {?Function} 条件函数。
     * @private
     */
    _edgePredicateFor (target, topBlockId, probe) {
        const blocks = target.blocks;
        // 预编译发布（release/compiled-program.js）的脚本不走这里
        if (blocks._compiledScripts && blocks._compiledScripts.get(topBlockId)) return null;
        const cached = blocks.getCachedCompileResult(topBlockId);
        if (!cached || !cached.success) return null;
        const result = cached.value;
        const factory = result.edgePredicate;
        if (!factory) return null;
        const record = Thread.scriptRecord(target, topBlockId);
        const edge = record.edge;
        // 跨场景角色的条件工厂也捕获舞台；前台切换后不能再读上一幕的变量。
        const sceneId = target.sceneId;
        const foreground = typeof sceneId === 'string' && sceneId !== '*' ? null : this.getForegroundStage();
        if (edge && edge.result === result && edge.variables === target.variables &&
            this.canKeepBindings(edge) && edge.sceneId === sceneId && edge.foreground === foreground) {
            return edge.fn;
        }
        probe.target = target;
        probe.topBlock = topBlockId;
        probe.blockContainer = blocks;
        const fn = factory(probe);
        record.edge = {
            foreground,
            result,
            variables: target.variables,
            epoch: this.compiledInstanceEpoch,
            sceneId,
            fn
        };
        return fn;
    }

    /**
     * 键盘 / 摇杆 / 滚轮这类全局输入设备的 hat：只发给该收输入的场景（前台，以及显式打开了
     * receivesInput 的后台场景）。只有一个场景在场时不定域，与从前逐字节相同。
     * @param {!string} requestedHatOpcode Opcode of hats to start.
     * @param {object=} optMatchFields Optionally, fields to match on the hat.
     * @param {object=} hatParam Optionally, parameters for a ccw_hat_parameter hat.
     * @return {Array.<Thread>} List of threads started by this function.
     */
    startInputHats (requestedHatOpcode, optMatchFields, hatParam) {
        const ids = this.scenes ? this.scenes.inputSceneIds() : null;
        if (ids === null) return this.startHats(requestedHatOpcode, optMatchFields, null, hatParam);
        let started = [];
        for (let i = 0; i < ids.length; i++) {
            // startHats 会就地大写字段值，而且每个场景都要比一次，字段对象不能共用
            const fields = optMatchFields ? Object.assign({}, optMatchFields) : optMatchFields;
            const threads = this.startHats(requestedHatOpcode, fields, null, hatParam, ids[i]);
            if (threads) started = started.concat(threads);
        }
        return started;
    }

    /**
     * CCW
        startHatsWithParams is only used in block utility for extension,
        WhitExtraMsg means skip field check when start a hat block.
        define here is only for debug
     * @param {!string} requestedHatOpcode Opcode of hats to start.
     * @param {object} data Optionally, contains fields to match on the hat and parameters to ccw_hat_parameter.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     * @param {string=} optSceneId Optionally, only start hats on targets of this scene.
     * @return {Array.<Thread>} List of threads started by this function.
     */
    startHatsWithParams (requestedHat, data, optTarget, optSceneId) {
        const fields = (data && typeof data.fields === 'object' && data.fields) || {};
        const parameters = (data && typeof data.parameters === 'object' && data.parameters) || {};
        return this.startHats(requestedHat, fields, optTarget, parameters, optSceneId);
    }

    /**
     * 取走并清零「装载时因重名被自动改名的素材个数」，编辑器打开作品后据此提示。
     * @returns {number} 个数
     */
    takeAutoRenamedAssets () {
        const n = this.autoRenamedAssets || 0;
        this.autoRenamedAssets = 0;
        return n;
    }

    /**
     * Dispose all targets. Return to clean state.
     */
    dispose () {
        this.releaseStepClock();
        this.stopAll();
        // 休眠场景不在 this.targets 里，下面的循环碰不到它们
        this.scenes.disposeAll();
        // Deleting each target's variable's monitors.
        this.targets.forEach(target => {
            if (target.isOriginal) target.deleteMonitors();
        });

        this.targets.map(this.disposeTarget, this);
        // 碰撞索引按角色（Sprite）记着表，作品换了它不知道：整个丢掉，下次用时再懒建。
        // 不丢的话每换一次作品，上一份作品的角色、造型和素材字节就跟着它留在内存里。
        this.collisionIndex = null;
        this.extensionStorage = {};
        // tw: explicitly emit a MONITORS_UPDATE instead of relying on implicit behavior of _step()
        const emptyMonitorState = OrderedMap({});
        if (!emptyMonitorState.equals(this._monitorState)) {
            this._monitorState = emptyMonitorState;
            this.emit(Runtime.MONITORS_UPDATE, this._monitorState);
        }
        this.emit(Runtime.RUNTIME_DISPOSED);
        if (this.ioDevices.video && this.ioDevices.video.release) {
            this.ioDevices.video.release();
        }
        this.ioDevices.clock.resetProjectTimer();
        // Reset all managers on the renderer.
        if (this.renderer && this.renderer.resetBuiltinManager) {
            this.renderer.resetBuiltinManager();
        }
        this.fontManager.clear();
        // 同一台播放器能换作品。解除发布包对编译模式的锁定，归还宿主原先的设置。
        if (this._compiledProgramInstalled) {
            delete this._compiledProgramInstalled;
            this.setCompilerOptions(this._compilerBeforeRelease);
            delete this._compilerBeforeRelease;
        }
        if (this._beforeReleaseOptions) {
            const previous = this._beforeReleaseOptions;
            delete this._beforeReleaseOptions;
            this._applyProjectOptions(previous);
        }
        this._headlessHq = false;

        // *********** Cloud *******************

        // If the runtime currently has cloud data,
        // emit a has cloud data update event resetting
        // it to false
        if (this.hasCloudData()) {
            this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, false);
        }

        this.ioDevices.cloud.clear();

        // Reset runtime cloud data info
        const newCloudDataManager = cloudDataManager(this.cloudOptions);
        this.hasCloudData = newCloudDataManager.hasCloudVariables;
        this.canAddCloudVariable = newCloudDataManager.canAddCloudVariable;
        this.getNumberOfCloudVariables = newCloudDataManager.getNumberOfCloudVariables;
        this.addCloudVariable = this._initializeAddCloudVariable(newCloudDataManager);
        this.removeCloudVariable = this._initializeRemoveCloudVariable(newCloudDataManager);

        this._blockInfo = [];
        this.gandi.clear();
        // 换代：还在飞的替换 / 下载醒来后发现 generation 变了就退出，不会写进新作品
        this.library.clear();
        this.resetProgress();
    }

    disposeAll () {
        this.dispose();
        clearInterval(this._steppingInterval);
        this._steppingInterval = null;
    }

    /**
     * Add a target to the runtime. This tracks the sprite pane
     * ordering of the target. The target still needs to be put
     * into the correct execution order after calling this function.
     * @param {Target} target target to add
     */
    /**
     * 把删掉的从 `_targets` 里滤掉，换成一张新表（不原地改：外面手里的旧表要保持原样）。
     * @private
     */
    _compactTargets () {
        const dead = this._deadTargets;
        const old = this._targets;
        const next = [];
        for (let i = 0; i < old.length; i++) {
            if (!dead.has(old[i])) next.push(old[i]);
        }
        this._targets = next;
        dead.clear();
        // 只是滤掉死的、活着的次序不变：查找缓存照样对，跟到新表上
        const lookup = this._lookup;
        if (lookup !== null) {
            if (lookup.matches(old)) {
                lookup.follow(next);
            } else {
                this._lookup = null;
            }
        }
    }

    addTarget (target) {
        // 直接加在背后的数组上、不经过 targets：一帧里建删交替（这个克隆体删自己、那个脚本在克隆）时，
        // 每建一个都换一次表就又退回原来那样了。外面手里的旧表照原来的规矩会看到这一项（原来也是原地 push）。
        // 同一个 target 删了又加回来（场景切换会这样做）时，要从「删掉的」里拿出来。
        if (this._deadTargets.size !== 0 && this._deadTargets.has(target)) this._compactTargets();
        // 查找缓存跟着表：push 之前还对得上，就地加上这一个；否则作废，下次查的时候重建
        const lookup = this._lookup;
        const lookupOk = lookup !== null && lookup.matches(this._targets);
        this._targets.push(target);
        this._targetSet.add(target);
        if (lookupOk) {
            lookup.push(target);
        } else if (lookup !== null) {
            this._lookup = null;
        }
        this.executableTargets.push(target);
        // A clone shares its sprite's blocks, so it brings no script that was not already there;
        // only a target with its own blocks can change which opcodes exist. See hasScriptsForOpcode.
        if (target.isOriginal !== false) {
            this._scriptOpcodePresence = null;
            // runtime.getSpriteTargetByName(...) in a compiled factory may now find something else
            this.invalidateCompiledInstances();
        }
        // 模块角色的自制积木在每个场景都要能用，它一建出来就是跨场景角色
        if (this.scenes && target.isOriginal !== false && target.isModule) {
            this.scenes.adoptSharedTarget(target);
        }
        if (target.isStage && !this._stageTarget) {
            this._stageTarget = target;
        }
        // 没经过 SceneManager 的新 target（导入角色、外部 addTarget）归当前场景：
        // 少标一个就会让它被场景定域的 startHats / 按名字找角色漏掉
        if (this.scenes && !target.sceneId && this.scenes.currentId) {
            target.sceneId = this.scenes.currentId;
        }
        // 克隆体不算引用，只有原始 target 进出才影响资源库
        if (target.isOriginal !== false && this.library) this.library.invalidate();
    }

    /**
     * Move a target in the execution order by a relative amount.
     *
     * A positve number will make the target execute earlier. A negative number
     * will make the target execute later in the order.
     *
     * @param {Target} executableTarget target to move
     * @param {number} delta number of positions to move target by
     * @returns {number} new position in execution order
     */
    moveExecutable (executableTarget, delta) {
        const oldIndex = indexOfFromEnds(this.executableTargets, executableTarget);
        // 不在执行序里（休眠场景的角色、刚摘下来的跨场景角色）时 indexOf 是 -1，
        // 下面的 splice(-1, 1) 会删掉数组最后一个元素——别人的 target。removeExecutable 一直有这个守卫。
        if (oldIndex === -1) return -1;
        removeAt(this.executableTargets, oldIndex);
        let newIndex = oldIndex + delta;
        if (newIndex > this.executableTargets.length) {
            newIndex = this.executableTargets.length;
        }
        if (newIndex <= 0) {
            if (this.executableTargets.length > 0 && this.executableTargets[0].isStage) {
                newIndex = 1;
            } else {
                newIndex = 0;
            }
        }
        // 等于 splice(newIndex, 0, …)：移到最前面就是 push，靠前的位置从前头挪（见 ordered-array）
        insertAt(this.executableTargets, newIndex, executableTarget);
        return newIndex;
    }

    /**
     * Set a target to execute at a specific position in the execution order.
     *
     * Infinity will set the target to execute first. 0 will set the target to
     * execute last (before the stage).
     *
     * @param {Target} executableTarget target to move
     * @param {number} newIndex position in execution order to place the target
     * @returns {number} new position in the execution order
     */
    setExecutablePosition (executableTarget, newIndex) {
        const list = this.executableTargets;
        const oldIndex = indexOfFromEnds(list, executableTarget);
        // 新克隆体（刚 push 在末尾）插到本体前面：找一次、摘末尾一次、插一次，和走 moveExecutable 结果一样，
        // 只是不再为了算 delta 从两头再找一遍
        if (oldIndex !== -1 && oldIndex === list.length - 1 && Number.isInteger(newIndex) && newIndex >= 0 && newIndex < oldIndex) {
            list.pop();
            let at = newIndex;
            if (at <= 0) at = (list.length > 0 && list[0].isStage) ? 1 : 0;
            insertAt(list, at, executableTarget);
            return at;
        }
        return this.moveExecutable(executableTarget, newIndex - oldIndex);
    }

    /**
     * Remove a target from the execution set.
     * @param {Target} executableTarget target to remove
     */
    removeExecutable (executableTarget) {
        const oldIndex = indexOfFromEnds(this.executableTargets, executableTarget);
        if (oldIndex > -1) {
            removeAt(this.executableTargets, oldIndex);
        }
    }

    /**
     * Dispose of a target.
     * @param {!Target} disposingTarget Target to dispose of.
     */
    disposeTarget (disposingTarget) {
        if (disposingTarget.isOriginal !== false) this.invalidateCompiledInstances();
        // 在不在表里（已经删过的不算，删两次只 dispose 一次，和原来一样）：问 _targetSet，不在几千个里找。
        // 外面绕过 addTarget 直接 push 进表的不在集合里，照旧找一遍。
        const live = this._targetSet.has(disposingTarget) ||
            (!this._deadTargets.has(disposingTarget) && this._targets.indexOf(disposingTarget) !== -1);
        if (live) {
            // dispose 会把 drawableID 清掉，查找缓存要按删之前的那个摘
            const drawableID = disposingTarget.drawableID;
            // Allow target to do dispose actions.
            disposingTarget.dispose();
            // 从表里拿掉：先记下，下一次有人读 targets 时一次换成新表（见 targets 的说明）
            this._targetSet.delete(disposingTarget);
            this._deadTargets.add(disposingTarget);
            const lookup = this._lookup;
            if (lookup !== null && !(lookup.matches(this._targets) && lookup.remove(disposingTarget, drawableID))) {
                this._lookup = null;
            }
        }
        if (this._stageTarget === disposingTarget) {
            this._stageTarget = null;
        }
        if (this.scenes) this.scenes.forgetSharedTarget(disposingTarget);
        if (disposingTarget.isOriginal !== false && this.library) this.library.invalidate();
        if (disposingTarget.isOriginal !== false) this._scriptOpcodePresence = null;

        // 清理跟随关系并按策略处理挂在被删目标上的跟随者（克隆体可级联删除，角色本体安全降级为取消跟随）
        if (this._followBindings && this._followBindings.size > 0) {
            const deadId = disposingTarget.id;
            this._followBindings.delete(deadId);
            const children = [];
            for (const [followerId, binding] of this._followBindings.entries()) {
                if (binding.parentId === deadId) {
                    children.push([followerId, binding.onDelete || 'delete']);
                }
            }
            for (let i = 0; i < children.length; i++) {
                const [followerId, policy] = children[i];
                this._followBindings.delete(followerId);
                const follower = this.getNativeTargetById(followerId);
                if (!follower) continue;
                if (policy === 'delete') {
                    // 角色本体不能被删除，自动安全降级为取消跟随；克隆体则级联删除
                    if (follower.isOriginal === false) {
                        this.disposeTarget(follower);
                    }
                } else if (policy === 'hide') {
                    if (typeof follower.setVisible === 'function') {
                        follower.setVisible(false);
                    }
                }
            }
        }
    }

    // 引擎对象槽统一入口。普通 Scratch 积木的角色名解析保持原状。
    resolveGandiTarget (value, self, kind = 'auto') {
        return GandiTargets.resolve(this, value, self, kind);
    }

    resolveGandiTargets (value, self, kind = 'auto') {
        return GandiTargets.resolve(this, value, self, kind, true);
    }

    matchesGandiTarget (target, value, self, kind = 'auto') {
        return !!target && GandiTargets.resolve(this, value, self, kind, false, target);
    }

    gandiTargetId (target) {
        return GandiTargets.publicId(target);
    }

    gandiActorsInRadius (value, self, x, y, radius, asObjects = false) {
        return GandiTargets.inRadius(this, value, self, x, y, radius, asObjects);
    }

    gandiTargetKind (value) {
        return GandiTargets.kindOf(value);
    }

    // 老跟随积木原本先认具体 ID，保留同名时的优先级。绑定后只用原生 ID，不能让虚拟 ID 改写绑定。
    _resolveFollowParent (targetOption, follower) {
        if (this.gandiTargetKind(targetOption) === 'auto') {
            const key = String(targetOption ?? '');
            if (this._targetLookup().ids.has(key) || Object.prototype.hasOwnProperty.call(this['ext_witCat.dollyPro']?.IDtoTargets || {}, key)) {
                return this.resolveGandiTarget(key, follower, 'id');
            }
        }
        return this.resolveGandiTarget(targetOption, follower);
    }

    /**
     * 判断给 follower 绑定 parentId 是否会形成环。
     * @param {string} followerId
     * @param {string} parentId
     * @returns {boolean}
     */
    _wouldCreateFollowCycle (followerId, parentId) {
        let cur = parentId;
        const seen = new Set([followerId]);
        while (cur) {
            if (seen.has(cur)) return true;
            seen.add(cur);
            const next = this._followBindings.get(cur);
            cur = next ? next.parentId : null;
        }
        return false;
    }

    /**
     * 把单个跟随者的位置（以及可选的方向/缩放）按父目标当前状态同步一次。
     * @param {!Target} follower
     * @param {!Target} parent
     * @param {{dx: number, dy: number, mode: string}} binding
     */
    _applyFollowBinding (follower, parent, binding) {
        const mode = binding.mode;
        let dx = binding.dx;
        let dy = binding.dy;
        if (mode === 'position_direction' || mode === 'all') {
            const scale = mode === 'all' ? (parent.size / 100) : 1;
            const sdx = dx * scale;
            const sdy = dy * scale;
            // Scratch 方向 90° 为正右 (+x)，0° 为正上 (+y)，故数学旋转角为 (90 - direction)
            const rad = ((90 - parent.direction) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            dx = (sdx * cos) - (sdy * sin);
            dy = (sdx * sin) + (sdy * cos);
        }
        follower.setXY(parent.x + dx, parent.y + dy);
        if (mode === 'position_direction' || mode === 'all') {
            follower.setDirection(parent.direction);
        }
        if (mode === 'all') {
            follower.setSize(parent.size);
        }
    }

    /**
     * 绑定角色/克隆体跟随指定目标（角色本体或具体克隆体）。
     * @param {!Target} follower 跟随者。
     * @param {string} targetOption 目标角色名或目标 ID。
     * @param {number} dx 偏移 x。
     * @param {number} dy 偏移 y。
     * @param {string} mode 'position' | 'position_direction' | 'all'。
     * @param {string=} onDelete 'delete' | 'hide' | 'detach'。
     */
    setFollowTarget (follower, targetOption, dx, dy, mode, onDelete) {
        if (!follower || follower.isStage) return;
        const parent = this._resolveFollowParent(targetOption, follower);
        if (!parent || this._wouldCreateFollowCycle(follower.id, parent.id)) {
            return;
        }
        const safeMode = (mode === 'position_direction' || mode === 'all') ? mode : 'position';
        const safeOnDelete = (onDelete === 'hide' || onDelete === 'detach') ? onDelete : 'delete';
        const binding = {
            parentId: parent.id,
            dx: Number.isFinite(dx) ? dx : 0,
            dy: Number.isFinite(dy) ? dy : 0,
            mode: safeMode,
            onDelete: safeOnDelete
        };
        this._followBindings.set(follower.id, binding);
        // 绑定当刻立即同步一次，同一脚本紧接着读坐标也是最新的
        this._applyFollowBinding(follower, parent, binding);
    }

    /**
     * 取消当前角色/克隆体的跟随绑定。
     * @param {!Target} follower
     */
    clearFollowTarget (follower) {
        if (!follower) return;
        this._followBindings.delete(follower.id);
    }

    /**
     * 每帧在 AFTER_EXECUTE（物理步进）与动画之后、renderer.draw() 之前，
     * 按父→子拓扑顺序同步所有跟随者，确保 0 帧延迟。
     */
    stepFollowTargets () {
        if (!this._followBindings || this._followBindings.size === 0) return;
        const done = new Set();
        const visiting = new Set();
        const sync = id => {
            if (done.has(id) || visiting.has(id)) return;
            const binding = this._followBindings.get(id);
            if (!binding) return;
            visiting.add(id);
            if (this._followBindings.has(binding.parentId)) {
                sync(binding.parentId);
            }
            const follower = this.getNativeTargetById(id);
            const parent = this.getNativeTargetById(binding.parentId);
            if (!follower || !parent || parent.DollyPro?.isDeleting ||
                (follower.sceneId && parent.sceneId && parent.sceneId !== follower.sceneId &&
                    parent.sceneId !== SHARED_SCENE_ID && follower.sceneId !== SHARED_SCENE_ID)) {
                this._followBindings.delete(id);
            } else {
                this._applyFollowBinding(follower, parent, binding);
            }
            visiting.delete(id);
            done.add(id);
        };
        for (const id of Array.from(this._followBindings.keys())) {
            sync(id);
        }
    }

    /**
     * Whether any executable target has a script whose top block has this opcode.
     *
     * Answering it by walking every target costs O(targets) per question, and the edge-activated
     * hats ask once per hat type on every frame; with thousands of clones that is the largest thing
     * a frame does outside running the scripts themselves. The answer only depends on the block
     * containers in play, so it is remembered until a container's scripts change (Blocks.resetCache)
     * or a target that owns its own blocks is added or removed.
     * @param {string} opcode The opcode to look for.
     * @returns {boolean} true if some target has such a script.
     */
    hasScriptsForOpcode (opcode) {
        let presence = this._scriptOpcodePresence;
        if (presence === null || presence === undefined) {
            presence = this._scriptOpcodePresence = new Map();
        }
        const known = presence.get(opcode);
        if (known !== undefined) {
            return known;
        }
        let found = false;
        const targets = this.executableTargets;
        let lastBlocks = null;
        for (let i = 0; i < targets.length && !found; i++) {
            const blocks = targets[i].blocks;
            if (blocks === lastBlocks) continue;
            lastBlocks = blocks;
            if (BlocksRuntimeCache.getScripts(blocks, opcode).length > 0) {
                found = true;
            }
        }
        presence.set(opcode, found);
        return found;
    }

    /**
     * Stop any threads acting on the target.
     * @param {!Target} target Target to stop threads for.
     * @param {Thread=} optThreadException Optional thread to skip.
     */
    stopForTarget (target, optThreadException) {
        // Emit stop event to allow blocks to clean up any state.
        this.emit(Runtime.STOP_FOR_TARGET, target, optThreadException);

        // 只走这个角色自己的线程。删一个克隆体原来要把全部线程扫一遍（删除时还扫两遍），
        // 一千个克隆体每帧删几十个，光这一步就是几十万次比较。
        if (this._listedCount === this.threads.length && target !== null && typeof target === 'object') {
            const list = target._threads;
            if (!list || target._threadsEpoch !== this._threadListEpoch) return;
            let kept = 0;
            for (let i = 0; i < list.length; i++) {
                const thread = list[i];
                if (!thread.listed) {
                    thread.inTargetList = false;
                    continue;
                }
                list[kept++] = thread;
                if (thread !== optThreadException) this._stopThread(thread);
            }
            list.length = kept;
            return;
        }

        // Stop any threads on the target.
        for (let i = 0; i < this.threads.length; i++) {
            if (this.threads[i] === optThreadException) {
                continue;
            }
            if (this.threads[i].target === target) {
                this._stopThread(this.threads[i]);
            }
        }
    }

    /**
     * Reset the Run ID. Call this any time the project logically starts, stops, or changes identity.
     */
    resetRunId () {
        if (!this.storage) {
            // see also: attachStorage
            return;
        }

        const newRunId = uuid.v1();
        this.storage.scratchFetch.setMetadata(this.storage.scratchFetch.RequestMetadata.RunId, newRunId);
    }

    /**
     * Start all threads that start with the green flag.
     * 先切到入口场景再跑；只对入口场景运行绿旗脚本，然后运行「当场景开始」。
     * @param {{fromEntry?: boolean}} [options] fromEntry 为 false 时从当前场景开始（Shift+绿旗）
     */
    /**
     * 把补帧配置应用到每个角色身上：角色自己明说过的 → 它所在文件夹（就近）→ 默认。
     *
     * 只在加载和绿旗时做 —— 运行期一次哈希查找都不该有，这条路径上每帧都要走一遍全部角色。
     * 积木在运行期改的值会被这里拨回去，那正是「绿旗回到配置值」的意思。
     */
    applyInterpolationConfig () {
        const folders = this.interpolationFolders;
        const hasFolders = folders && Object.keys(folders).length > 0;
        for (const target of this.targets) {
            if (!target.isOriginal || target.isStage) {
                continue;
            }
            let mode = target.interpolationSetting;
            let tolerance = target.interpolationToleranceSetting;
            if (!mode && hasFolders) {
                // 角色的 folder 字段；从最深的一层往上找
                const chain = withAncestors(target.sprite && target.sprite.folder || '');
                for (let i = chain.length - 1; i >= 0 && !mode; i--) {
                    if (Object.prototype.hasOwnProperty.call(folders, chain[i])) {
                        mode = folders[chain[i]];
                    }
                }
            }
            target.interpolationMode = mode || 'auto';
            target.interpolationTolerance = typeof tolerance === 'number' ? tolerance : null;
        }
    }

    greenFlag (options) {
        const fromEntry = !(options && options.fromEntry === false);
        // Pressing the flag while paused starts the project, rather than
        // appearing to do nothing.
        this.setPaused(false);
        // stopAll 发 PROJECT_STOP_ALL，场景管理器据此清掉待执行的切换、随行参数和排队广播
        this.stopAll();
        // 绿旗 = 从头开始整个作品：在后台跑着的场景全部停掉并收回休眠，跑完之后只剩入口场景在场。
        // 要常驻的场景由「当场景开始」里的「运行场景 X（后台）」重新拉起来。
        this.scenes.stopBackgroundScenes();
        this.scenes.params = {};
        if (fromEntry && this.scenes.entryId !== null) {
            // 切换在 PROJECT_START 之前：下面的清理和各扩展的 PROJECT_START 处理才作用在入口场景上
            this.scenes.switchTo(this.scenes.entryId, {source: 'greenflag', fireHats: false});
        }
        // 绿旗是一次全新的运行：没有「上一个场景」，「当从场景 X 进入」只有「任意场景」那项会响
        this.scenes.previousId = null;
        this.emit(Runtime.PROJECT_START);
        this.updateCurrentMSecs();
        this.ioDevices.clock.resetProjectTimer();
        this.ioDevices.keyboard.resetKeyPressedCache();
        // 补帧：积木在上一次运行里改过的档，绿旗拨回作者配置的那一档
        this.applyInterpolationConfig();
        // 休眠角色也要清：否则带着旧的边沿值和特效回到舞台
        const allTargets = this.scenes.allOriginalTargets();
        allTargets.forEach(target => target.clearEdgeActivatedValues());
        // Inform all targets of the green flag.
        for (let i = 0; i < allTargets.length; i++) {
            allTargets[i].onGreenFlag();
        }
        this.startHats('event_whenflagclicked');
        this.scenes._fireEnterHats();
    }

    /**
     * Stop "everything."
     */
    /**
     * dt 的上限（秒）。
     *
     * 切到别的标签页再切回来，浏览器把定时器降到一秒一次，dt 会是整整一秒；乘出来的
     * 位移能让角色直接穿过墙。超过上限就按上限算 —— 那一刻游戏变成慢动作，但不会跳。
     * 0.1 秒对应 10 帧：作品实际跑到 10 帧以上，速度都是准的。
     * @type {number}
     */
    static get MAX_DELTA_TIME () {
        return 0.1;
    }

    /**
     * 下一轮的 dt 按标称帧长算，而不是「距上一轮多久」。
     *
     * 停止、暂停、绿旗、改帧率之后调它：这段时间里游戏时间本来就不该走，不能把它算进
     * 下一轮的 dt。
     */
    resetDeltaTime () {
        this._lastTickAt = null;
        this._lastFrameAt = null;
        this._frameIntervalEma = 0;
        this.deltaTime = this._nominalStepSeconds();
    }

    /**
     * 标称帧长（秒）。按帧率算而不是 currentStepTime：后者要等帧循环重启才更新，
     * 改帧率的当下还是旧值。帧率 0 是「跟着屏幕刷新」，按 60 算。
     * @return {number} 秒
     */
    _nominalStepSeconds () {
        const framerate = this.frameLoop && this.frameLoop.framerate;
        return 1 / (framerate > 0 ? framerate : 60);
    }

    /** 调度器每一轮开头调一次，见 Sequencer.stepThreads。 */
    tickDeltaTime () {
        if (this._stepClock && this._stepClock.active) {
            this.deltaTime = this._stepClock.deltaConsumed ? 0 : this._stepClock.frameMs / 1000;
            this._stepClock.deltaConsumed = true;
            return;
        }
        const now = preciseNow();
        const last = this._lastTickAt;
        this._lastTickAt = now;
        if (last === null) {
            this.deltaTime = this._nominalStepSeconds();
            return;
        }
        const dt = (now - last) / 1000;
        this.deltaTime = dt < 0 ? 0 : (dt > Runtime.MAX_DELTA_TIME ? Runtime.MAX_DELTA_TIME : dt);
    }

    /** 每帧量一次间隔，给「实际帧率」用。 */
    _measureFrame () {
        const now = preciseNow();
        const last = this._lastFrameAt;
        this._lastFrameAt = now;
        if (last === null) {
            return;
        }
        const interval = now - last;
        // 切走标签页那种一秒一帧的不算，不然回来以后要好一阵才恢复正常读数
        if (interval <= 0 || interval > 1000) {
            return;
        }
        this._frameIntervalEma = this._frameIntervalEma ?
            this._frameIntervalEma + ((interval - this._frameIntervalEma) * 0.1) :
            interval;
        this.measuredFramerate = 1000 / this._frameIntervalEma;
        // 帧率 0（不限）跟着屏幕刷新：144 Hz 屏上一帧只有 6.9ms，按 60 帧的工作时间算，
        // 不重画的循环一帧会空转 12.5ms，把帧率拖到七八十。按实测帧长算，最长不超过 60 帧那么长
        if (this.frameLoop && this.frameLoop.framerate === 0) {
            this.currentStepTime = Math.min(1000 / 60, Math.max(4, this._frameIntervalEma));
        }
    }

    stopAll () {
        this.invalidateCompiledInstances();
        if (this.gameUI) this.gameUI.reset();
        // Emit stop event to allow blocks to clean up any state.
        // 逐个调、各自兜住：扩展的停止回调抛错时，EventEmitter 会把错误一路抛出 stopAll，
        // 下面的清克隆体、停线程都不做了，绿旗也跟着断在半路（作品点了没反应）。
        // 常见的是按 Scratch 的规矩写的扩展：以为每个角色都有当前造型，碰上 Gandi 3 的模块、
        // 零造型角色就读 undefined。一个扩展收拾不干净，不该拖住停止本身和别的监听者。
        for (const listener of this.rawListeners(Runtime.PROJECT_STOP_ALL)) {
            try {
                listener.call(this);
            } catch (e) {
                log.error('PROJECT_STOP_ALL listener threw', e);
            }
        }
        if (this._followBindings) this._followBindings.clear();
        this.resetDeltaTime();

        // Dispose all clones.
        const newTargets = [];
        for (let i = 0; i < this.targets.length; i++) {
            this._targetOnStopAll(this.targets[i]);
            if (Object.prototype.hasOwnProperty.call(this.targets[i], 'isOriginal') &&
                !this.targets[i].isOriginal) {
                this.targets[i].dispose();
            } else {
                newTargets.push(this.targets[i]);
            }
        }
        this.targets = newTargets;
        // Dispose of the active thread.
        if (this.sequencer.activeThread !== null) {
            this._stopThread(this.sequencer.activeThread);
        }
        // Remove all remaining threads from executing in the next tick.
        // Their compiled functions are not released here (see Thread.releaseCompiledInstance): a stepThreads
        // loop that called this still holds the old list and runs the rest of this tick's threads from it.
        // The kept functions are dropped anyway, invalidateCompiledInstances above saw to that.
        for (let i = 0; i < this.threads.length; i++) {
            this.threads[i].listed = false;
            this.threads[i]._ti = -1;
        }
        this.threads = [];
        this.sequencer._sleepList = null;
        this._tiThreads = this.threads;
        this._tiLength = 0;
        this._listedCount = 0;
        this._threadListEpoch++;
        this._threadsVersion++;
        this._liveEpoch++;
        this._monitorThreads.clear();

        this.resetRunId();
    }

    /** 编辑器斜着看舞台，没装相机扩展也行。spec 见 CameraManager.peek。 */
    peekCamera (spec) {
        if (!this.camera) {
            if (!spec) return;
            const {CameraManager} = require('./camera/manager');
            this.camera = new CameraManager(this);
        }
        this.camera.peek(spec);
    }

    // 镜头扩展挂在这里，与角色共用同一次采样的进度。分别读取时钟可能刚好跨过一毫秒。
    _interpolateTargets (progressInFrame) {
        interpolate.interpolate(this, progressInFrame);
        if (this.camera) this.camera.present(progressInFrame);
    }

    _renderInterpolatedPositions () {
        const frameStarted = this._lastStepTime;
        const now = Date.now();
        const timeSinceStart = now - frameStarted;
        const progressInFrame = Math.min(1, Math.max(0, timeSinceStart / this.currentStepTime));

        this._interpolateTargets(progressInFrame);

        if (this.renderer) {
            // 补帧时步里不画，画面全由这里出：帧计量要在这里记出图，不然调试信息的帧率一直是 0
            if (this.meter.enabled) this.meter.presented(FrameMeter.now());
            this.renderer.draw(true);
        }
    }

    updateThreadMap () {
        this._liveEpoch++;
        for (const thread of this.threads) {
            if (!thread.stackClick && !thread.updateMonitor) {
                this._setLiveThread(thread);
            }
        }
    }

    /**
     * Drop threads that were killed since the last step, keeping threadMap in sync.
     * Compacts the existing array rather than building a new one.
     */
    removeKilledThreads () {
        // Nothing was stopped since the last pass, so the list is already clean.
        if (!this._hasKilledThreads) {
            return;
        }
        this._hasKilledThreads = false;
        const threads = this.threads;
        const oldLength = threads.length;
        let kept = 0;
        for (let i = 0; i < threads.length; i++) {
            const thread = threads[i];
            if (thread.isKilled) {
                this._unlistThread(thread);
                if (!thread.stackClick && !thread.updateMonitor) {
                    // A restarted thread reuses the id, so only remove this thread's own entry.
                    this._clearLiveThread(thread, true);
                }
                thread.releaseCompiledInstance();
                thread._ti = -1;
            } else {
                thread._ti = kept;
                threads[kept++] = thread;
            }
        }
        threads.length = kept;
        this._noteThreadsCompacted(oldLength);
    }

    /**
     * 把这一帧里攒下的角色栏、监视器改动发给编辑器。暂停时也要发：用户在暂停中
     * 点显示 / 隐藏角色、勾选变量监视器，编辑器得马上看到，而不是等继续之后。
     */
    _emitEditorUpdates () {
        if (this._refreshTargets) {
            this.emit(Runtime.TARGETS_UPDATE, false /* Don't emit project changed */);
            this._refreshTargets = false;
        }
        if (!this._prevMonitorState.equals(this._monitorState)) {
            this.emit(Runtime.MONITORS_UPDATE, this._monitorState);
            this._prevMonitorState = this._monitorState;
        }
    }

    /**
     * Repeatedly run `sequencer.stepThreads` and filter out
     * inactive threads after each iteration.
     */
    _step () {
        if (this._paused) {
            // 暂停是冻住作品，不是让积木栏里的点击失灵：用户点一下积木（报告块要出气泡，
            // 语句块要执行）这条线程得走，否则点了没有任何反应、也看不出是暂停造成的。
            // 只放行点击出来的线程，其余线程原地不动。
            if (this.threads.some(thread => thread.stackClick)) {
                this.removeKilledThreads();
                this.redrawRequested = false;
                this.sequencer.pausedClickOnly = true;
                let doneThreads;
                try {
                    doneThreads = this.sequencer.stepThreads();
                } finally {
                    this.sequencer.pausedClickOnly = false;
                }
                this._updateGlows(doneThreads);
                this._lastStepDoneThreads = doneThreads;
                this._pausedGlowPending = true;
            } else if (this._pausedGlowPending) {
                // 刚跑完的点击线程在上一帧还亮着（完成的线程多亮一帧），这一帧把光熄掉。
                this._pausedGlowPending = false;
                this._updateGlows();
            }
            // Draw, so the stage does not go blank, but advance nothing.
            if (this.renderer) {
                this.renderer.draw();
            }
            this._emitEditorUpdates();
            return;
        }
        this._measureFrame();
        if (this.interpolationEnabled) {
            interpolate.setupInitialState(this);
        }
        const probe = this.probe;
        const probing = probe.level > 0;
        if (probing) {
            probe.frameBegin();
        }
        const meter = this.meter;
        const metering = meter.enabled;
        if (metering) {
            meter.begin();
        }

        if (this.profiler !== null) {
            if (stepProfilerId === -1) {
                stepProfilerId = this.profiler.idByName('Runtime._step');
            }
            this.profiler.start(stepProfilerId);
        }

        // Clean up threads that were told to stop during or since the last step.
        // threadMap is maintained incrementally by _pushThread, _restartThread and the sequencer, so
        // only the threads dropped here still need removing from it. Rebuilding the whole map every
        // frame costs a key lookup and a map insert per running thread, which is the single largest
        // per-frame cost once a project has thousands of clones.
        this.removeKilledThreads();

        // 输入在执行线程之前统一采样：这一帧里所有脚本读到的动作状态一样，与角色执行顺序无关
        this.input.step();

        // Find all edge-activated hats, and add them to threads to be evaluated.
        // Skipping the ones no script uses avoids walking every target for them on every frame.
        // 条件在线程外求，触发了才建线程（_pollEdgeHats）。
        this._edgePolls = 0;
        for (const hatType in this._hats) {
            if (!Object.prototype.hasOwnProperty.call(this._hats, hatType)) continue;
            const hat = this._hats[hatType];
            if (hat.edgeActivated && this.hasScriptsForOpcode(hatType)) {
                this._pollEdgeHats(hatType);
            }
        }
        this.redrawRequested = false;
        this._pushMonitors();
        if (this.profiler !== null) {
            if (stepThreadsProfilerId === -1) {
                stepThreadsProfilerId = this.profiler.idByName('Sequencer.stepThreads');
            }
            this.profiler.start(stepThreadsProfilerId);
        }
        this.emit(Runtime.BEFORE_EXECUTE);
        const scriptT0 = metering ? FrameMeter.now() : 0;
        const doneThreads = this.sequencer.stepThreads();
        if (metering) {
            meter.scriptTook(FrameMeter.now() - scriptT0);
        }
        if (this.profiler !== null) {
            this.profiler.stop();
        }
        this.emit(Runtime.AFTER_EXECUTE);
        // 动画排在各扩展（物理）之后：读到的是这一步算完的状态，帧当步画出来
        this.animation.step();
        // 跟随绑定排在物理与动画之后、渲染之前：无论父角色由物理、动画还是积木移动，子对象均 0 帧延迟同步
        this.stepFollowTargets();
        // 延迟的场景切换落在这里：新场景的线程当帧计入运行状态、当帧画出来，setEditingTarget 的 glow 重置也赶在 _updateGlows 之前
        this.scenes.stepPending();
        // 相机看的是这一步所有东西的最终位置
        if (this.camera) this.camera.step();
        if (this.gameTrails) this.gameTrails.step();
        if (this.gameShaders) this.gameShaders.step();
        if (this.gameUI) this.gameUI.step();
        this._updateGlows(doneThreads);
        // Add done threads so that even if a thread finishes within 1 frame, the green
        // flag will still indicate that a script ran.
        // Only whether this is zero matters (see _emitProjectRunStatus), and a project almost always
        // has a non-monitor thread first, so this stops at the first one instead of counting every
        // thread twice per frame.
        // 边沿 hat 每帧求一次条件，原来是每帧一条「当场结束的线程」进 doneThreads，作品因此一直算「在运行」；
        // 条件改在线程外求以后没有这条线程了，按求值次数补上（_pollEdgeHats）。
        this._emitProjectRunStatus(
            (this._edgePolls > 0 || this._hasNonMonitorThread(this.threads) || this._hasNonMonitorThread(doneThreads)) ? 1 : 0);
        // Store threads that completed this iteration for testing and other
        // internal purposes.
        this._lastStepDoneThreads = doneThreads;
        if (this.renderer) {
            // @todo: Only render when this.redrawRequested or clones rendered.
            if (this.profiler !== null) {
                if (rendererDrawProfilerId === -1) {
                    rendererDrawProfilerId = this.profiler.idByName('RenderWebGL.draw');
                }
                this.profiler.start(rendererDrawProfilerId);
            }
            // tw: do not draw if document is hidden or a rAF loop is running
            // Checking for the animation frame loop is more reliable than using
            // interpolationEnabled in some edge cases
            // 一次屏幕刷新里连跑几步时（见 tw-frame-loop 的 VsyncStepper）只有最后一步画：
            // 前面几步画出来也显示不到屏幕上
            if (!document.hidden && !this.frameLoop._interpolationAnimation && !this._stepWithoutPresent) {
                const drawT0 = probing || metering ? Probe.now() : 0;
                this.renderer.draw(true);
                if (probing || metering) {
                    const drawMs = Probe.now() - drawT0;
                    if (probing) probe.drawTook(drawMs);
                    if (metering) meter.drawTook(drawMs);
                }
            }
            if (this.profiler !== null) {
                this.profiler.stop();
            }
        }

        // 同理，编辑器（角色栏、监视器）一次刷新只听一次；标记留着，最后一步一起发
        if (!this._stepWithoutPresent) {
            this._emitEditorUpdates();
        }

        if (this.profiler !== null) {
            this.profiler.stop();
            this.profiler.reportFrames();
        }
        if (probing) {
            probe.frameEnd(this.threads.length, doneThreads.length);
        }
        if (metering) {
            meter.end();
        }

        if (this.interpolationEnabled) {
            this._lastStepTime = Date.now();
        }
    }

    /**
     * Get the number of threads in the given array that are monitor threads (threads
     * that update monitor values, and don't count as running a script).
     * @param {!Array.<Thread>} threads The set of threads to look through.
     * @return {number} The number of monitor threads in threads.
     */
    _getMonitorThreadCount (threads) {
        let count = 0;
        for (let i = 0; i < threads.length; i++) {
            if (threads[i].updateMonitor) count++;
        }
        return count;
    }

    /**
     * @param {!Array.<Thread>} threads Threads to look through.
     * @return {boolean} true if any of them is a normal script thread rather than a monitor update.
     */
    _hasNonMonitorThread (threads) {
        for (let i = 0; i < threads.length; i++) {
            if (!threads[i].updateMonitor) return true;
        }
        return false;
    }

    /**
     * Queue monitor blocks to sequencer to be run.
     */
    _pushMonitors () {
        // 前台场景被暂停时不再求值：监视器保留最后一次的值（暂停是「冻住」，不是「停止」）。
        // 后台场景的监视器本来就被 runAllMonitored 的前台过滤挡掉了。
        if (this.scenes && this.scenes.isForegroundPaused()) return;
        this.monitorBlocks.runAllMonitored(this);
    }

    /**
     * Say which target the palette is showing blocks for.
     *
     * Ticking the checkbox beside a sprite's own variable in the palette makes
     * a monitor for that sprite, and the sprite could only be the one being
     * edited, there being one palette and one workspace.  An editor whose
     * palette is shared between several open workspaces says which sprite it
     * is currently offering, so the monitor belongs to that one.
     * @param {?string} targetId Id of the target, or null to follow the
     *     editing target as before.
     */
    setPaletteTarget (targetId) {
        this._paletteTargetId = targetId;
    }

    /**
     * The target the palette is showing blocks for; the editing target unless
     * an editor has said otherwise.
     * @return {?Target} The target.
     */
    getPaletteTarget () {
        return (this._paletteTargetId && this.getTargetById(this._paletteTargetId)) ||
            this._editingTarget;
    }

    /**
     * Say that a target's scripts are shown somewhere the user can see them.
     *
     * A script glows while it runs, and a reporter that was clicked shows its
     * value, and both are announced only for scripts the editor is displaying
     * -- which the runtime took to mean the editing target's, there being one
     * workspace to display them in.  An editor that shows several sprites'
     * scripts at once says so here instead, and a workspace that is not the
     * selected sprite's still lights up when its scripts run.
     *
     * The editing target is always on screen, so an editor that says nothing
     * behaves exactly as before.
     * @param {string} targetId Id of a target whose scripts are on screen.
     */
    watchTarget (targetId) {
        // Counted, not a set: the same sprite can be shown in two workspaces
        // at once -- the one that follows the selection and a pinned one --
        // and the first of them to close must not take the other's glows with
        // it.
        this._watchedTargets.set(targetId, (this._watchedTargets.get(targetId) || 0) + 1);
    }

    /**
     * The workspace showing this target has gone.
     * @param {string} targetId Id of the target that is no longer shown.
     */
    unwatchTarget (targetId) {
        const showing = this._watchedTargets.get(targetId) || 0;
        if (showing <= 1) {
            this._watchedTargets.delete(targetId);
        } else {
            this._watchedTargets.set(targetId, showing - 1);
        }
    }

    /**
     * Whether this target's scripts are shown to the user.
     * @param {!Target} target The target to ask about.
     * @return {boolean} True if its glows and reports should be announced.
     */
    isTargetOnScreen (target) {
        if (!target) {
            return false;
        }
        if (target === this._editingTarget) {
            return true;
        }
        // Usually nothing is watched, and this is asked once per running thread per frame, so the
        // map lookup is worth skipping.
        return this._watchedTargets.size > 0 && this._watchedTargets.has(target.id);
    }

    /**
     * Set the current editing target known by the runtime.
     * @param {!Target} editingTarget New editing target.
     */
    setEditingTarget (editingTarget) {
        const oldEditingTarget = this._editingTarget;
        this._editingTarget = editingTarget;
        // Script glows must be cleared.
        this._scriptGlowsPreviousFrame = [];
        this._updateGlows();

        if (oldEditingTarget !== this._editingTarget) {
            this.requestToolboxExtensionsUpdate();
        }
    }

    /**
     * Set whether we are in 30 TPS compatibility mode.
     * @param {boolean} compatibilityModeOn True iff in compatibility mode.
     */
    setCompatibilityMode (compatibilityModeOn) {
        // tw: "compatibility mode" is replaced with a generic framerate setter,
        // but this method is kept for compatibility
        if (compatibilityModeOn) {
            this.setFramerate(30);
        } else {
            this.setFramerate(60);
        }
    }

    /**
     * tw: Change runtime target frames per second
     * @param {number} framerate Target frames per second
     */
    setFramerate (framerate) {
        // Setting framerate to anything greater than this is unnecessary and can break the sequencer
        // Additionally, the JS spec says intervals can't run more than once every 4ms (250/s) anyways
        if (framerate > 250) framerate = 250;
        // Convert negative framerates to 1FPS
        // Note that 0 is a special value which means "matching device screen refresh rate"
        if (framerate < 0) framerate = 1;
        this.frameLoop.setFramerate(framerate);
        // 帧长变了，旧的间隔不能再用来算下一轮的 dt
        this.resetDeltaTime();
        this.emit(Runtime.FRAMERATE_CHANGED, framerate);
    }

    /**
     * tw: Enable or disable interpolation.
     * @param {boolean} interpolationEnabled True if interpolation should be enabled.
     */
    setEnhancedBlocks (enabled) {
        const next = Boolean(enabled);
        if (this.enhancedBlocks === next) return;
        this.enhancedBlocks = next;
        this.emit(Runtime.ENHANCED_BLOCKS_CHANGED, next);
    }

    /**
     * tw: Enable or disable interpolation.
     * @param {boolean} interpolationEnabled True if interpolation should be enabled.
     */
    setInterpolation (interpolationEnabled) {
        this.interpolationEnabled = interpolationEnabled;
        this.frameLoop.setInterpolation(this.interpolationEnabled);
        this.emit(Runtime.INTERPOLATION_CHANGED, interpolationEnabled);
    }

    /**
     * tw: Update runtime options
     * @param {*} runtimeOptions New options
     */
    setRuntimeOptions (runtimeOptions) {
        this.runtimeOptions = Object.assign({}, this.runtimeOptions, runtimeOptions);
        this.emit(Runtime.RUNTIME_OPTIONS_CHANGED, this.runtimeOptions);
        if (this.renderer) {
            this.renderer.offscreenTouching = !this.runtimeOptions.fencing;
        }
    }

    /**
     * ccw: Set ccw API to runtime support ccw block extensions
     * @param {*} ccwAPI ccw API
     */
    setCCWAPI (ccwAPI) {
        this.ccwAPI = ccwAPI;
        this.emit(Runtime.CCWAPI_CHANGED);
    }

    /**
     * tw: Update compiler options
     * @param {*} compilerOptions New options
     */
    setCompilerOptions (compilerOptions) {
        this.compilerOptions = Object.assign({}, this.compilerOptions, compilerOptions);
        // A compiled release has no blocks to fall back on.
        if (this._compiledProgramInstalled) this.compilerOptions.enabled = true;
        this.resetAllCaches();
        if (!this.compilerOptions.enabled) {
            // Variables the compiler moved into unboxed slots go back to plain values.
            require('../compiler/numeric-variables').demoteAll(this);
        }
        this.emit(Runtime.COMPILER_OPTIONS_CHANGED, this.compilerOptions);
    }

    /**
     * @param {boolean} isPlayerOnly
     */
    setIsPlayerOnly (isPlayerOnly) {
        this.isPlayerOnly = isPlayerOnly;
    }
    /**
     * Change width and height of stage. This will also inform the renderer of the new stage size.
     * @param {number} width New stage width
     * @param {number} height New stage height
     */
    setStageSize (width, height) {
        width = Math.round(Math.max(1, width));
        height = Math.round(Math.max(1, height));
        if (this.stageWidth !== width || this.stageHeight !== height) {
            const deltaX = width - this.stageWidth;
            const deltaY = height - this.stageHeight;
            // Preserve monitor location relative to the center of the stage
            if (this._monitorState.size > 0) {
                const offsetX = deltaX / 2;
                const offsetY = deltaY / 2;
                for (const monitor of this._monitorState.valueSeq()) {
                    const newMonitor = monitor
                        .set('x', monitor.get('x') + offsetX)
                        .set('y', monitor.get('y') + offsetY);
                    this.requestUpdateMonitor(newMonitor);
                }
                this.emit(Runtime.MONITORS_UPDATE, this._monitorState);
            }

            this.stageWidth = width;
            this.stageHeight = height;
            if (this.renderer) {
                this.renderer.setStageSize(
                    -width / 2,
                    width / 2,
                    -height / 2,
                    height / 2
                );
            }
        }
        this.emit(Runtime.STAGE_SIZE_CHANGED, width, height);
    }

    // eslint-disable-next-line no-unused-vars
    setInEditor (inEditor) {
        // no-op
    }

    /**
     * TW: Enable "packaged runtime" mode. This is a one-way operation.
     */
    convertToPackagedRuntime () {
        if (this.storage) {
            throw new Error('convertToPackagedRuntime must be called before attachStorage');
        }

        this.isPackaged = true;
    }

    /**
     * Stop handing compiled functions that earlier threads used to new threads: whatever their factories
     * looked up is looked up again. See Thread.instantiate.
     * @param {string=} variableId 只有这一个变量发生改变时传入。
     */
    invalidateCompiledInstances (variableId) {
        this.compiledInstanceEpoch++;
        // 只记最后一次变更，避免长期保存已删除的变量。跨过多次变更则保守重绑。
        this._changedVariable = variableId;
    }

    // 工厂若按名称查变量或捕获扩展对象，就没有完整的 id 清单，仍走原路径。
    canKeepBindings (instance) {
        if (instance.epoch === this.compiledInstanceEpoch) return true;
        if (instance.epoch !== this.compiledInstanceEpoch - 1 || typeof this._changedVariable !== 'string' ||
            !instance.result.variableIds || instance.result.variableIds.has(this._changedVariable)) return false;
        instance.epoch = this.compiledInstanceEpoch;
        return true;
    }

    /**
     * tw: Reset the cache of all block containers.
     */
    resetAllCaches () {
        this.invalidateCompiledInstances();
        // 休眠 target 的缓存（含编译结果）也得清，不然切回来跑的还是旧的
        const targets = this.scenes ? this.scenes.allOriginalTargets() : this.targets;
        for (const target of targets) {
            if (target.isOriginal) {
                target.blocks.resetCache();
            }
        }
        this.flyoutBlocks.resetCache();
        this.monitorBlocks.resetCache();
    }

    /**
     * Add an "addon block"
     * @param {object} options Options object
     * @param {string} options.procedureCode The ID of the block
     * @param {function} options.callback The callback, called with (args, BlockUtility). May return a promise.
     * @param {string[]} [options.arguments] Names of the arguments accepted. Optional if no arguments.
     * @param {boolean} [options.hidden] True to not include this block in the block palette
     * @param {1|2} [options.return] 1 for round reporter, 2 for boolean reported, leave empty for statement.
     */
    addAddonBlock (options) {
        const procedureCode = options.procedureCode;

        const argumentNames = options.arguments || [];
        const names = argumentNames;
        const ids = argumentNames.map((_, i) => `arg${i}`);
        const defaults = argumentNames.map(() => '');
        this.addonBlocks[procedureCode] = {
            namesIdsDefaults: [names, ids, defaults],
            ...options
        };

        if (!options.hidden) {
            const ID = 'a-b';
            let blockInfo = this._blockInfo.find(i => i.id === ID);
            if (!blockInfo) {
                // eslint-disable-next-line max-len
                const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><path d="M14.92 1.053A13.835 13.835 0 0 0 1.052 14.919v18.162a13.835 13.835 0 0 0 13.866 13.866h18.162a13.835 13.835 0 0 0 13.866-13.866V14.919A13.835 13.835 0 0 0 33.081 1.053zm16.6 12.746L41.72 24 31.52 34.201l-3.276-3.275L35.17 24l-6.926-6.926Zm-15.116.073 3.278 3.278L12.83 24l6.926 6.926L16.48 34.2 6.28 24Z" style="fill:#29beb8;fill-opacity:1;stroke:none;stroke-width:1.51371;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1"/></svg>';
                blockInfo = {
                    id: ID,
                    name: maybeFormatMessage({
                        id: 'tw.blocks.addons',
                        default: 'Addons',
                        description: 'Name of the addon block category in the extension list'
                    }),
                    color1: '#29beb8',
                    color2: '#3aa8a4',
                    color3: '#3aa8a4',
                    menuIconURI: `data:image/svg+xml;,${encodeURIComponent(ICON)}`,
                    blocks: [],
                    customFieldTypes: {},
                    menus: []
                };
                this._blockInfo.unshift(blockInfo);
            }
            blockInfo.blocks.push({
                info: {},
                xml:
                   '<block type="procedures_call" gap="16"><mutation generateshadows="true" warp="false"' +
                    ` proccode="${xmlEscape(procedureCode)}"` +
                    ` argumentnames="${xmlEscape(JSON.stringify(names))}"` +
                    ` argumentids="${xmlEscape(JSON.stringify(ids))}"` +
                    ` argumentdefaults="${xmlEscape(JSON.stringify(defaults))}"` +
                    `${options.return ? ` return="${xmlEscape(options.return.toString())}"` : ''}` +
                    '></mutation></block>'
            });
        }

        this.resetAllCaches();
    }

    getAddonBlock (procedureCode) {
        if (Object.prototype.hasOwnProperty.call(this.addonBlocks, procedureCode)) {
            return this.addonBlocks[procedureCode];
        }
        return null;
    }

    /**
     * 项目选项（舞台尺寸、帧率等）只读写入口场景的舞台：停在别的场景保存，再打开时才读得到。
     * @returns {?Target} 入口场景的舞台，退回活动舞台
     */
    _getProjectOptionsTarget () {
        return (this.scenes && this.scenes.entryStage()) || this.getTargetForStage();
    }

    findProjectOptionsComment () {
        const target = this._getProjectOptionsTarget();
        if (!target) return null;
        const comments = target.comments;
        for (const comment of Object.values(comments)) {
            if (comment.text.includes(COMMENT_CONFIG_MAGIC)) {
                return comment;
            }
        }
        return null;
    }

    setRendererPreference (preference) {
        // 保存作者的选择，设备回退不能改写作品。
        this.rendererPreference = preference === 'webgl' ? 'webgl' : 'webgpu';
        this.renderer?.setRendererPreference?.(this.rendererPreference);
    }

    parseProjectOptions () {
        this._applyProjectOptions(this._readProjectOptions() || {});
    }

    _readProjectOptions () {
        const comment = this.findProjectOptionsComment();
        if (!comment) return;
        const lineWithMagic = comment.text.split('\n').find(i => i.endsWith(COMMENT_CONFIG_MAGIC));
        if (!lineWithMagic) {
            log.warn('Config comment does not contain valid line');
            return;
        }

        const jsonText = lineWithMagic.substr(0, lineWithMagic.length - COMMENT_CONFIG_MAGIC.length);
        let parsed;
        try {
            parsed = ExtendedJSON.parse(jsonText);
            if (!parsed || typeof parsed !== 'object') {
                throw new Error('Invalid object');
            }
        } catch (e) {
            log.warn('Config comment has invalid JSON', e);
            return;
        }
        return parsed;
    }

    // 清掉注释的发布包直接提供生效值。不能从 JSON 的 null 猜测克隆数是否无限。
    applyReleaseOptions (playback) {
        const {maxClones, fencing, hatsConcurrency} = playback.runtimeOptions;
        this._beforeReleaseOptions = this._generateAllProjectOptions();
        this._applyProjectOptions({
            ...playback,
            compiled: true,
            runtimeOptions: {
                maxClones: maxClones === 'unlimited' ? Infinity : maxClones,
                fencing,
                hatsConcurrency
            }
        });
    }

    _applyProjectOptions (parsed) {
        this.setRendererPreference(parsed.rendererPreference);
        if (typeof parsed.framerate === 'number') {
            this.setFramerate(parsed.framerate);
        }
        if (typeof parsed.turbo === 'boolean') {
            this.turboMode = parsed.turbo;
            this.emit(parsed.turbo ? Runtime.TURBO_MODE_ON : Runtime.TURBO_MODE_OFF);
        }
        if (typeof parsed.interpolation === 'boolean') {
            this.setInterpolation(parsed.interpolation);
        }
        if (typeof parsed.enhancedBlocks === 'boolean') {
            this.setEnhancedBlocks(parsed.enhancedBlocks);
        }
        if (parsed.interpolationFolders && typeof parsed.interpolationFolders === 'object') {
            // 老作品里的路径是 // 分隔的，现在文件夹路径统一用 /
            this.interpolationFolders = {};
            for (const key of Object.keys(parsed.interpolationFolders)) {
                this.interpolationFolders[key.split('//').join('/')] = parsed.interpolationFolders[key];
            }
        }
        if (parsed.runtimeOptions) {
            // miscLimits 这一项已经取消（原版那几条杂项限制现在一律不生效），
            // 老作品里存着的那个值直接丢掉，免得又被写回配置注释里。
            const {miscLimits, ...runtimeOptions} = parsed.runtimeOptions;
            this.setRuntimeOptions(runtimeOptions);
        }
        if (typeof parsed.hq === 'boolean') {
            // 无渲染器的发布工具也要把作者设置的高清画笔带给播放器。
            this._headlessHq = parsed.hq;
            if (this.renderer) this.renderer.setUseHighQualityRender(parsed.hq);
        }
        // 编译模式也是作品自己的设置：同一个作品在谁那里打开都该按同一种方式跑
        if (typeof parsed.compiled === 'boolean') {
            this.setCompilerOptions({enabled: parsed.compiled});
        }
        const storedWidth = +parsed.width || this.stageWidth;
        const storedHeight = +parsed.height || this.stageHeight;
        if (storedWidth !== this.stageWidth || storedHeight !== this.stageHeight) {
            this.setStageSize(storedWidth, storedHeight);
        }
    }

    _generateAllProjectOptions () {
        return {
            framerate: this.frameLoop.framerate,
            // 拷贝嵌套对象：_defaultStoredSettings 必须是构造那一刻的快照，不能和活对象共享引用
            interpolationFolders: Object.assign({}, this.interpolationFolders),
            runtimeOptions: Object.assign({}, this.runtimeOptions),
            interpolation: this.interpolationEnabled,
            enhancedBlocks: this.enhancedBlocks,
            rendererPreference: this.rendererPreference,
            turbo: this.turboMode,
            hq: this.renderer ? Boolean(this.renderer.useHighQualityRender) : Boolean(this._headlessHq),
            compiled: Boolean(this.compilerOptions && this.compilerOptions.enabled),
            width: this.stageWidth,
            height: this.stageHeight
        };
    }

    /**
     * 写进作品配置注释的完整设置：每一项都显式写明，连等于默认值的项也不省。
     *
     * 只写「和默认值不同的项」有个隐患：默认值的定义一变（升级、换版本、不同端打开），
     * 老作品里没写明的那几项就会被新默认值盖掉，用户看到的就是「设置全没了」。
     * 全部写明之后，作品自己带着完整答案，重启或换版本打开都还是当初那一套。
     */
    generateProjectOptions () {
        const options = this._generateAllProjectOptions();
        if (Object.keys(options.interpolationFolders).length === 0) {
            delete options.interpolationFolders;
        }
        return options;
    }

    generateDifferingProjectOptions () {
        const difference = (oldObject, newObject) => {
            const result = {};
            for (const key of Object.keys(newObject)) {
                const newValue = newObject[key];
                const oldValue = oldObject[key];
                if (typeof newValue === 'object' && newValue) {
                    const valueDiffering = difference(oldValue, newValue);
                    if (Object.keys(valueDiffering).length > 0) {
                        result[key] = valueDiffering;
                    }
                } else if (newValue !== oldValue) {
                    result[key] = newValue;
                }
            }
            return result;
        };
        const options = difference(this._defaultStoredSettings, this._generateAllProjectOptions());
        /*
         * 帧率始终写明。存储默认值是 30，和「没写帧率的老作品按 30 跑」重合；
         * 但 3.0 新作品默认 60，作者改回 30 时若省略这一项，保存下来的作品就和
         * 没写帧率的老作品无法区分。打开路径若没有先回到 30（从电脑打开、宿主
         * 刷新后重新交回作品），上一个作品的 60 会留下来。
         */
        options.framerate = this.frameLoop.framerate;
        return options;
    }

    storeProjectOptions () {
        const options = this.generateProjectOptions();
        // TODO: translate
        const text = `Configuration for https://gandi.kuke.ink/\nYou can move, resize, and minimize this comment, but don't edit it by hand. This comment can be deleted to remove the stored settings.\n${ExtendedJSON.stringify(options)}${COMMENT_CONFIG_MAGIC}`;
        const existingComment = this.findProjectOptionsComment();
        if (existingComment) {
            // 每次保存、存版本都会调这里：内容没变就不算改了作品，否则「保存 → 又有改动 → 再保存」停不下来
            if (existingComment.text === text) return;
            existingComment.text = text;
        } else {
            const target = this._getProjectOptionsTarget();
            if (!target) return;
            // TODO: smarter position logic
            target.createComment(uid(), null, text, 50, 50, 350, 170, false);
        }
        this.emitProjectChanged();
    }

    // 编辑器按空闲时间片推进，不要求播放器或 Worker 提供浏览器调度 API。
    idleCompile () {
        return require('../compiler/idle-compile')(this);
    }

    /**
     * Eagerly (re)compile all scripts within this project.
     */
    precompile () {
        this.allScriptsDo((topBlockId, target) => {
            const topBlock = target.blocks.getBlock(topBlockId);
            if (this.getIsHat(topBlock.opcode)) {
                const thread = new Thread(topBlockId);
                thread.target = target;
                thread.blockContainer = target.blocks;
                this.withSceneContext(this.scenes.sceneOf(target), () => thread.tryCompile());
            }
        });
    }

    enableDebug () {
        this.resetAllCaches();
        this.debug = true;
    }

    /**
     * Emit glows/glow clears for scripts after a single tick.
     * Looks at `this.threads` and notices which have turned on/off new glows.
     * @param {Array.<Thread>=} optExtraThreads Optional list of inactive threads.
     */
    /**
     * Add the scripts of any threads that want to glow this frame to `into`.
     *
     * A method rather than a closure inside _updateGlows so it is compiled once: it runs for every
     * thread on every frame, which with thousands of clones is the whole cost of glow tracking.
     * Only threads belonging to a target the editor is showing can glow, and the two boolean fields
     * rule out most threads before the target is even looked at.
     * @param {!Array.<Thread>} threads Threads to look through.
     * @param {!Array} into Collects the glowing scripts.
     * @private
     */
    _collectGlows (threads, into) {
        const editingTarget = this._editingTarget;
        const watchedTargets = this._watchedTargets;
        const anyWatched = watchedTargets.size > 0;
        for (let i = 0; i < threads.length; i++) {
            const thread = threads[i];
            if (!thread.requestScriptGlowInFrame && !thread.stackClick) continue;
            const target = thread.target;
            // Same test as isTargetOnScreen, inlined.
            if (target !== editingTarget && !(anyWatched && watchedTargets.has(target.id))) continue;
            const blockForThread = thread.blockGlowInFrame;
            let script = target.blocks.getTopLevelScript(blockForThread);
            if (!script) {
                // Attempt to find in flyout blocks.
                script = this.flyoutBlocks.getTopLevelScript(blockForThread);
            }
            if (script) {
                into.push(script);
            }
        }
    }

    /**
     * 此刻哪些角色上的脚本会发光：编辑目标和工作区开着的角色（_collectGlows 的判据），换成对象。
     * 开着的太多（超过 8 个）返回 null，调度那一遍就不替 _updateGlows 收了。
     * @returns {?Array<Target>} 角色。
     */
    _glowTargetsNow () {
        const out = [];
        if (this._editingTarget !== null) out.push(this._editingTarget);
        if (this._watchedTargets.size > 8) return null;
        for (const id of this._watchedTargets.keys()) {
            const target = this.getTargetById(id);
            if (target && target !== this._editingTarget) out.push(target);
        }
        return out;
    }

    /**
     * Enable or disable execution glow tracking and events immediately.
     * @param {boolean} enabled True to track and announce glows.
     */
    setExecutionGlowEnabled (enabled) {
        const next = enabled !== false;
        if ((this.executionGlowEnabled !== false) === next) {
            return;
        }
        this.executionGlowEnabled = next;
        this._scriptGlowsPreviousFrame = [];
        if (this._glowCandidates) {
            this._glowCandidates.valid = false;
            if (!next) {
                this._glowCandidates.threads.length = 0;
                this._glowCandidates.targets = null;
            }
        }
        if (next) {
            // Restore immediately, even if the project is paused.
            this._updateGlows();
        }
    }

    _updateGlows (optExtraThreads) {
        if (this.executionGlowEnabled === false) {
            return;
        }
        // Set of scripts that request a glow this frame.
        const requestedGlowsThisFrame = [];
        // Final set of scripts glowing during this frame.
        const finalScriptGlows = [];
        // With no target on screen nothing can glow, so the scan is skipped outright. Previous-frame
        // glows are still cleared below, since nothing was requested.
        if (this._editingTarget !== null || this._watchedTargets.size > 0) {
            const candidates = this._glowCandidates;
            const fresh = candidates.valid && candidates.version === this._threadsVersion &&
                sameTargets(candidates.targets, this._glowTargetsNow());
            this._collectGlows(fresh ? candidates.threads : this.threads, requestedGlowsThisFrame);
            // 只用一次：哪一帧没跑调度（暂停之类），不能拿着上一帧的这份
            candidates.valid = false;
            if (optExtraThreads) {
                this._collectGlows(optExtraThreads, requestedGlowsThisFrame);
            }
        }
        const previous = this._scriptGlowsPreviousFrame;
        // Nothing was glowing and nothing glows now.
        if (previous.length === 0 && requestedGlowsThisFrame.length === 0) {
            return;
        }
        // With many scripts, sets avoid comparing every pair.
        const useSets = previous.length + requestedGlowsThisFrame.length > 8;
        const requestedSet = useSets ? new Set(requestedGlowsThisFrame) : null;
        const known = useSets ? new Set(previous) : null;
        // Compare to previous frame.
        for (let j = 0; j < previous.length; j++) {
            const previousFrameGlow = previous[j];
            const stillOn = requestedSet ? requestedSet.has(previousFrameGlow) :
                requestedGlowsThisFrame.indexOf(previousFrameGlow) >= 0;
            if (!stillOn) {
                // Glow turned off.
                this.glowScript(previousFrameGlow, false);
            } else {
                // Still glowing.
                finalScriptGlows.push(previousFrameGlow);
            }
        }
        // Clones and other threads can run the same script: announce each one only once.
        for (let k = 0; k < requestedGlowsThisFrame.length; k++) {
            const currentFrameGlow = requestedGlowsThisFrame[k];
            const seen = known ? known.has(currentFrameGlow) :
                previous.indexOf(currentFrameGlow) >= 0 || finalScriptGlows.indexOf(currentFrameGlow) >= 0;
            if (!seen) {
                // Glow turned on.
                if (known) known.add(currentFrameGlow);
                this.glowScript(currentFrameGlow, true);
                finalScriptGlows.push(currentFrameGlow);
            }
        }
        this._scriptGlowsPreviousFrame = finalScriptGlows;
    }

    /**
     * Emit run start/stop after each tick. Emits when `this.threads.length` goes
     * between non-zero and zero
     *
     * @param {number} nonMonitorThreadCount The new nonMonitorThreadCount
     */
    /**
     * Stop stepping the project without stopping it.
     *
     * Threads are left exactly where they are; the step loop simply does
     * nothing until this is turned off.  Timers stop with them: the clock
     * stack timers measure against has the paused time taken out of it, so a
     * `wait` in flight resumes with the time it had left rather than expiring
     * the moment the project comes back.
     *
     * @param {boolean} [paused] True to pause, false to resume; omit to toggle.
     * @returns {boolean} Whether the project is now paused.
     */
    setPaused (paused) {
        const next = paused === undefined ? !this._paused : !!paused;
        if (next === this._paused) {
            return this._paused;
        }
        if (!next && this._stepClock && !this._stepClock.active) this.releaseStepClock();
        this._paused = next;
        // 暂停的这段时间游戏时间不走：恢复后的第一轮按标称帧长算，而不是「暂停了多久」
        this.resetDeltaTime();
        if (next) {
            this._pausedAt = Date.now();
        } else {
            this._pausedTotal += Date.now() - this._pausedAt;
            this._pausedAt = 0;
        }
        // Anything already playing would carry on over a paused project.
        const audioContext = this.audioEngine && this.audioEngine.audioContext;
        if (audioContext) {
            if (next) {
                audioContext.suspend();
            } else {
                audioContext.resume();
            }
        }
        // The project timer -- what the `timer` block reports -- keeps its own
        // clock, and the io device has had pause and resume for this all along
        // with nothing calling them.
        const clock = this.ioDevices && this.ioDevices.clock;
        if (clock) {
            if (next) {
                clock.pause();
            } else {
                clock.resume();
            }
        }
        this.emit(Runtime.PROJECT_RUN_PAUSE, next);
        // 恢复另发一声：物理、粒子这些引擎扩展只听 PROJECT_RUN_RESUME 来解冻自己的世界。
        // 以前恢复时只发了 PROJECT_RUN_PAUSE(false)，暂停过一次之后物理就再也不走了
        if (!next) this.emit(Runtime.PROJECT_RUN_RESUME);
        return next;
    }

    /**
     * @returns {boolean} Whether the project is paused.
     */
    isPaused () {
        return this._paused;
    }

    /**
     * Gandi 2 的运行时把暂停状态放在公开的 `paused` 上，社区扩展直接读它。
     * 「Arkos 高级控制」包了一层 setPaused，不带参数时按 `!runtime.paused` 算下一个状态：
     * 这里读不到的话每次切换都算成「暂停」，装了它的作品暂停之后就再也点不回来。
     * @returns {boolean} 作品是否暂停着
     */
    get paused () {
        return this._paused;
    }

    /**
     * 只读：改状态要走 setPaused（时钟、声音、事件都在那里）。留一个空的写入口，
     * 是因为没有它的话扩展里一句赋值在严格模式下会直接抛错、打断扩展自己的流程。
     */
    set paused (value) { // eslint-disable-line no-unused-vars
    }

    _emitProjectRunStatus (nonMonitorThreadCount) {
        if (this._nonMonitorThreadCount === 0 && nonMonitorThreadCount > 0) {
            this.emit(Runtime.PROJECT_RUN_START);
        }
        if (this._nonMonitorThreadCount > 0 && nonMonitorThreadCount === 0) {
            this.emit(Runtime.PROJECT_RUN_STOP);
        }
        this._nonMonitorThreadCount = nonMonitorThreadCount;
    }

    /**
     * "Quiet" a script's glow: stop the VM from generating glow/unglow events
     * about that script. Use when a script has just been deleted, but we may
     * still be tracking glow data about it.
     * @param {!string} scriptBlockId Id of top-level block in script to quiet.
     */
    quietGlow (scriptBlockId) {
        const index = this._scriptGlowsPreviousFrame.indexOf(scriptBlockId);
        if (index > -1) {
            this._scriptGlowsPreviousFrame.splice(index, 1);
        }
    }

    /**
     * Emit feedback for block glowing (used in the sequencer).
     * @param {?string} blockId ID for the block to update glow
     * @param {boolean} isGlowing True to turn on glow; false to turn off.
     */
    glowBlock (blockId, isGlowing) {
        if (this.executionGlowEnabled === false) {
            return;
        }
        if (isGlowing) {
            this.emit(Runtime.BLOCK_GLOW_ON, {id: blockId});
        } else {
            this.emit(Runtime.BLOCK_GLOW_OFF, {id: blockId});
        }
    }

    /**
     * Emit feedback for script glowing.
     * @param {?string} topBlockId ID for the top block to update glow
     * @param {boolean} isGlowing True to turn on glow; false to turn off.
     */
    glowScript (topBlockId, isGlowing) {
        if (this.executionGlowEnabled === false) {
            return;
        }
        if (isGlowing) {
            this.emit(Runtime.SCRIPT_GLOW_ON, {id: topBlockId});
        } else {
            this.emit(Runtime.SCRIPT_GLOW_OFF, {id: topBlockId});
        }
    }

    /**
     * Emit whether blocks are being dragged over gui
     * @param {boolean} areBlocksOverGui True if blocks are dragged out of blocks workspace, false otherwise
     */
    emitBlockDragUpdate (areBlocksOverGui) {
        this.emit(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui);
    }

    /**
     * Emit whether frame are being dragged over gui
     * @param {boolean} areBlocksOverGui True if frame are dragged out of the workspace, false otherwise
     */
    emitFrameDragUpdate (areBlocksOverGui) {
        this.emit(Runtime.FRAME_DRAG_UPDATE, areBlocksOverGui);
    }

    /**
     * Emit event to indicate that the block drag has ended with the blocks outside the blocks workspace
     * @param {Array.<object>} blocks The set of blocks dragged to the GUI
     * @param {string} topBlockId The original id of the top block being dragged
     * @param {Array.<object>} newBatchElements The set of batch selected blocks or frames
     */
    emitBlockEndDrag (blocks, topBlockId, newBatchElements) {
        this.emit(Runtime.BLOCK_DRAG_END, blocks, topBlockId, newBatchElements);
    }

    /**
     * Emit event to indicate that the frame drag has ended with the blocks outside the blocks workspace
     * @param {Array.<object>} frame The frame dragged to the GUI
     * @param {string} frameId The original id of the frame being dragged
     * @param {Array.<object>=} newBatchElements The set of batch selected blocks or frames
     */
    emitFrameEndDrag (frame, frameId, newBatchElements) {
        this.emit(Runtime.FRAME_DRAG_END, frame, frameId, newBatchElements);
    }

    emitGandiConfigsUpdate (key, value) {
        this.emit(Runtime.GANDI_CONFIGS_UPDATE, [key, value]);
    }

    emitGandiDynamicMenuItemsUpdate (type, id, data) {
        this.emit(Runtime.GANDI_DYNAMIC_MENU_ITEMS_UPDATE, [type, id, data]);
    }

    /**
     * Emit value for reporter to show in the blocks.
     * @param {string} blockId ID for the block.
     * @param {string} value Value to show associated with the block.
     */
    visualReport (blockId, value) {
        this.emit(Runtime.VISUAL_REPORT, {id: blockId, value: String(value)});
    }

    /**
     * Add a monitor to the state. If the monitor already exists in the state,
     * updates those properties that are defined in the given monitor record.
     * @param {!MonitorRecord} monitor Monitor to add.
     * @param {boolean} isRemoteOperation - set to true if this is a remote operation
     */
    requestAddMonitor (monitor, isRemoteOperation) {
        const id = monitor.get('id');
        if (!this.requestUpdateMonitor(monitor)) { // update monitor if it exists in the state
            // if the monitor did not exist in the state, add it
            this._monitorState = this._monitorState.set(id, monitor);
            if (!isRemoteOperation) {
                this.emitMonitorsChanged(['add', id]);
            }
        }
    }

    /**
     * Update a monitor in the state and report success/failure of update.
     * @param {!Map} monitor Monitor values to update. Values on the monitor with overwrite
     *     values on the old monitor with the same ID. If a value isn't defined on the new monitor,
     *     the old monitor will keep its old value.
     * @return {boolean} true if monitor exists in the state and was updated, false if it did not exist.
     */
    requestUpdateMonitor (monitor) {
        const id = monitor.get('id');
        if (this._monitorState.has(id)) {
            this._monitorState =
                // Use mergeWith here to prevent undefined values from overwriting existing ones
                this._monitorState.set(id, this._monitorState.get(id).mergeWith((prev, next) => {
                    if (typeof next === 'undefined' || next === null) {
                        return prev;
                    }
                    return next;
                }, monitor));
            return true;
        }
        return false;
    }

    /**
     * Removes a monitor from the state. Does nothing if the monitor already does
     * not exist in the state.
     * @param {!string} monitorId ID of the monitor to remove.
     * @param {boolean} isRemoteOperation - set to true if this is a remote operation
     */
    requestRemoveMonitor (monitorId, isRemoteOperation) {
        const deletedMonitor = this._monitorState.get(monitorId);
        if (deletedMonitor) {
            this._monitorState = this._monitorState.delete(monitorId);
            if (!isRemoteOperation) {
                this.emitMonitorsChanged(['delete', monitorId, {spriteName: deletedMonitor.get('spriteName')}]);
            }
        }
    }

    /**
     * Hides a monitor and returns success/failure of action.
     * @param {!string} monitorId ID of the monitor to hide.
     * @param {boolean} isRuntimeOp Whether it is an operation at run time
     * @return {boolean} true if monitor exists and was updated, false otherwise
     */
    requestHideMonitor (monitorId, isRuntimeOp) {
        const monitor = this._monitorState.get(monitorId);
        if (!isRuntimeOp && monitor && monitor.visible) {
            this.emitMonitorsChanged(['update', monitorId, {visible: !monitor.visible}]);
        }
        return this.requestUpdateMonitor(new Map([
            ['id', monitorId],
            ['visible', false]
        ]));
    }

    /**
     * Shows a monitor and returns success/failure of action.
     * not exist in the state.
     * @param {!string} monitorId ID of the monitor to show.
     * @param {boolean} isRuntimeOp Whether it is an operation at run time
     * @return {boolean} true if monitor exists and was updated, false otherwise
     */
    requestShowMonitor (monitorId, isRuntimeOp) {
        const monitor = this._monitorState.get(monitorId);
        if (!isRuntimeOp && monitor && !monitor.visible) {
            this.emitMonitorsChanged(['update', monitorId, {visible: !monitor.visible}]);
        }
        return this.requestUpdateMonitor(new Map([
            ['id', monitorId],
            ['visible', true]
        ]));
    }

    /**
     * Removes all monitors with the given target ID from the state. Does nothing if
     * the monitor already does not exist in the state.
     * @param {!string} targetId Remove all monitors with given target ID.
     */
    requestRemoveMonitorByTargetId (targetId) {
        this._monitorState.forEach(monitor => {
            if (monitor.get('targetId') === targetId) {
                this.emitMonitorsChanged(['delete', monitor.get('id'), {spriteName: monitor.get('spriteName')}]);
            }
        });
        this._monitorState = this._monitorState.filterNot(value => value.targetId === targetId);
    }

    /**
     * 这个变量监视器要不要继续求值。
     *
     * `_monitorState` 是整个作品一份，而场景私有变量只属于一个场景：它的监视器在别的场景里
     * 不该显示，也不该被求值（求值会把上一个场景的读数冻在画面上）。全局变量的监视器
     * `targetId` 为空，前台过滤挡不住它，只能另外看一眼「这个 id 在当前场景的舞台表里吗」。
     * GUI 那边（stage/monitors.ts）用同一条判据把框藏掉。
     * @param {?string} varId 监视的变量 id（不是变量监视器时传空）
     * @return {boolean} 要不要求值
     */
    isMonitoredVariableInScene (varId) {
        if (!varId || !this.scenes || !this.scenes.isForeignSceneVar) return true;
        return !this.scenes.isForeignSceneVar(varId);
    }

    /**
     * Get a target by its id.
     * @param {string} targetId Id of target to find.
     * @return {?Target} The target, if found.
     */
    getTargetById (targetId) {
        return this.getNativeTargetById(targetId);
    }

    // 多莉会改写 getTargetById。引擎已经保存的 target.id 必须只查原生表，避免碰到同名虚拟 ID。
    getNativeTargetById (targetId) {
        // 先查缓存：命中要核对 id（外面会直接改 target.id，拦不住）。没命中、核对不上照原来扫一遍
        const hit = this._targetLookup().ids.get(targetId);
        if (hit !== undefined && hit.id === targetId) return hit;
        // 读 _targets 跳过删掉的，不读 targets：见 _targets 的说明
        const targets = this._targets;
        const dead = this._deadTargets.size === 0 ? null : this._deadTargets;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (target.id === targetId && (dead === null || !dead.has(target))) {
                // 扫到了说明有 id 被改过：缓存作废，下次按现在的 id 重建
                this._lookup = null;
                return target;
            }
        }
    }

    /**
     * 按 id / drawable / 名字找角色的缓存（engine/target-lookup.js），跟着 `_targets`。
     * 外面绕过 addTarget / disposeTarget 直接改了表（push、splice）就对不上长度，重建一次。
     * @returns {TargetLookup} 缓存。
     * @private
     */
    _targetLookup () {
        let lookup = this._lookup;
        const targets = this._targets;
        if (lookup === null || !lookup.matches(targets)) {
            lookup = this._lookup = new TargetLookup(targets, this._deadTargets);
        }
        return lookup;
    }

    /**
     * 表里某个角色的 drawable 换了（建、休眠、唤醒）。不在表里的（刚建、还没 addTarget 的克隆体）不用管。
     * @param {Target} target 角色。
     */
    _targetDrawableChanged (target) {
        if (this._lookup !== null && this._targetSet.has(target)) this._lookup = null;
        if (this.collisionIndex !== null) this.collisionIndex.onDrawableChanged(target);
    }

    /**
     * 形状碰撞索引，第一次用时才建。
     * @returns {object} 索引。
     */
    getCollisionIndex () {
        if (this.collisionIndex === null) {
            const {CollisionIndex} = require('./collision-index');
            this.collisionIndex = new CollisionIndex(this);
        }
        return this.collisionIndex;
    }

    /**
     * 这只角色的 `touching sprite?` 现在**实际**走形状还是走像素，走像素是哪一件碰撞体造成的。
     *
     * 装配编辑器的碰撞页只看存档的话只能猜，猜错了就会在作者眼前写着「形状」、运行时
     * 却在跑像素。所以这里不另算一遍：`explainTarget` 就是 `localShapesOf` 背后那一套
     * 解析，判定和这个答案出自同一次解析。
     *
     * `items` 和作者那张表**逐行对齐**（关掉的、坏掉的都在，位置不动），页面可以直接
     * 拿 `index` 去标红那一行。关掉的一件是 `why: 'disabled'`，不会把整只角色拖回像素。
     *
     * `fromObjectCount` / `fromCostumeCount` 说这份碰撞体是哪两层凑出来的：前者是物体（文件夹）那一份，
     * 后者是这张造型自己额外加的那几件。两层是**相加**的关系 —— 组里配整个人的身体框，某一帧
     * 再单独加一块伸出去的拳头，两边一起生效，`items` 里组的排在前面。
     *
     * 每一件还带着 `name`（没起名是 null），调用方不用拿 `index` 回自己那份表里找 ——
     * 两层作用域之后「自己那份表」到底是哪一份，正是最容易搞错的地方。
     *
     * 只给界面和排查用，不在判定热路径上：每次现算，不留缓存。
     * @param {string} targetId 角色 id。不认识的 id 返回像素 + no-colliders，不抛错。
     * @param {string=} costumeName 造型全名；给了就按那一张算，不给就按角色现在穿的那张。
     * @returns {{mode: string, shapes: number, reason: ?string, fromObjectCount: number, fromCostumeCount: number, items: Array<object>}} 诊断。
     */
    getCollisionMode (targetId, costumeName) {
        const info = explainTarget(this.getTargetById(targetId), costumeName);
        return {
            mode: info.shapes === null ? 'pixel' : 'shape',
            shapes: info.shapes === null ? 0 : info.shapes.length,
            reason: info.reason,
            fromObjectCount: info.fromObjectCount,
            fromCostumeCount: info.fromCostumeCount,
            items: info.items
        };
    }

    /**
     * Get the first original (non-clone-block-created) sprite given a name.
     * @param {string} spriteName Name of sprite to look for.
     * @return {?Target} Target representing a sprite of the given name.
     */
    getSpriteTargetByName (spriteName) {
        const exact = this.getSpriteTargetByExactName(spriteName);
        if (exact) return exact;
        // 完整名之后：`文件夹//短名` 路径、唯一的短名（角色只认 `//`）；克隆体不参与，免得一个角色算成好几个。
        // 只在本体里找（缓存里按表的次序记着，删掉的不在里面），不用再把几千个克隆体过一遍
        const sceneId = this._sceneCtx ? this._sceneCtx.id : null;
        const originals = this._targetLookup().originals;
        const at = originals.length === 0 ? -1 : findIndexByPath(originals, spriteName, target => {
            if (target.isStage || !target.isOriginal || !target.sprite) return null;
            if (sceneId !== null && target.sceneId !== sceneId && target.sceneId !== SHARED_SCENE_ID) return null;
            return target.sprite;
        });
        if (at !== -1) return originals[at];
        return this._spriteTargetByAlias(spriteName);
    }

    /**
     * 只按完整 name 精确找角色。内部要判「这个名字被占了没有」时用它，别被路径 / 短名后备查找影响。
     * @param {string} spriteName 角色的 name。
     * @return {?Target} 找到的角色。
     */
    getSpriteTargetByExactName (spriteName) {
        // 执行期场景上下文：多个场景同时在场时，同名角色可能有好几个（设计允许跨场景重名），
        // 只有本场景那一个算数。跨场景角色永远可见。单场景作品 _sceneCtx 恒为 null，下面的比较短路。
        // 缓存里是这个名字的全部 target（克隆体也在），按表的次序；第一个过得了舞台、场景两道判据的就是原来扫到的那个。
        // 名字找不到（拼错、来自变量、角色在别的场景）原来要扫完全部克隆体，现在是一次查表
        const sceneId = this._sceneCtx ? this._sceneCtx.id : null;
        return this._targetLookup().firstNamed(spriteName, sceneId, SHARED_SCENE_ID);
    }

    /**
     * 别名表兜底（老作品里写死的旧全名）；没有别名时只多一次对象查找。
     * @param {string} spriteName 找不到的名字。
     * @return {?Target} 找到的角色。
     * @private
     */
    _spriteTargetByAlias (spriteName) {
        const sceneId = this._sceneCtx ? this._sceneCtx.id : null;
        const fresh = resolveAlias(this.treeAliases, 'sprite', null, spriteName);
        if (fresh !== null && fresh !== spriteName) {
            // 判据和精确找一样（舞台、场景、删掉的不算）
            return this._targetLookup().firstNamed(fresh, sceneId, SHARED_SCENE_ID);
        }
    }

    /**
     * Get a target by its drawable id.
     * @param {number} drawableID drawable id of target to find
     * @return {?Target} The target, if found
     */
    getTargetByDrawableId (drawableID) {
        // 命中要核对（drawable 换了而缓存没跟上时对不上）；查不到照原来扫一遍 —— 点到的几乎总有主（舞台也在表里），
        // 扫的只是少见的那一下。rendered-target 换 drawable 的几处会让缓存作废（_targetDrawableChanged）
        if (typeof drawableID === 'number') {
            const hit = this._targetLookup().drawables.get(drawableID);
            if (hit !== undefined && hit.drawableID === drawableID) return hit;
        }
        const targets = this._targets;
        const dead = this._deadTargets.size === 0 ? null : this._deadTargets;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (target.drawableID === drawableID && (dead === null || !dead.has(target))) {
                // 扫到了说明缓存没跟上（外面直接写了 drawableID）：作废，下次重建
                this._lookup = null;
                return target;
            }
        }
    }

    /**
     * Update the clone counter to track how many clones are created.
     * @param {number} changeAmount How many clones have been created/destroyed.
     * @param {string=} optSceneId 这些克隆属于哪个场景；不给就记在跨场景那一档
     */
    changeCloneCounter (changeAmount, optSceneId) {
        this._cloneTotal += changeAmount;
        if (this._cloneTotal < 0) this._cloneTotal = 0;
        const key = (typeof optSceneId === 'string' && optSceneId) ? optSceneId : SHARED_SCENE_ID;
        const next = (this._cloneCountByScene.get(key) || 0) + changeAmount;
        if (next > 0) {
            this._cloneCountByScene.set(key, next);
        } else {
            this._cloneCountByScene.delete(key);
        }
    }

    /**
     * Return whether there are clones available.
     * 每个场景各有 runtimeOptions.maxClones 的额度（每个场景是一个完整的小项目），
     * 另有一个全局硬顶兜住显存：额度共享的话先刷满的场景会把别的场景静默饿死。
     * @param {string=} optSceneId 要克隆的 target 属于哪个场景
     * @return {boolean} True until the number of clones hits runtimeOptions.maxClones
     */
    clonesAvailable (optSceneId) {
        const max = this.runtimeOptions.maxClones;
        if (this._cloneTotal >= max * CLONE_TOTAL_LIMIT_FACTOR) return false;
        const key = (typeof optSceneId === 'string' && optSceneId) ? optSceneId : SHARED_SCENE_ID;
        return (this._cloneCountByScene.get(key) || 0) < max;
    }

    /**
     * @param {string} sceneId 场景 id
     * @return {number} 这个场景现有多少克隆体
     */
    cloneCountForScene (sceneId) {
        return this._cloneCountByScene.get(sceneId) || 0;
    }

    /**
     * 清掉某个场景的克隆计数。停止 / 删除场景时必须调：计数泄漏会让这个场景下次一进来就「克隆已满」。
     * @param {string=} optSceneId 场景 id；不给就全清
     */
    clearCloneCounter (optSceneId) {
        if (typeof optSceneId === 'string' && optSceneId) {
            const had = this._cloneCountByScene.get(optSceneId) || 0;
            this._cloneCountByScene.delete(optSceneId);
            this._cloneTotal = Math.max(0, this._cloneTotal - had);
            return;
        }
        this._cloneCountByScene.clear();
        this._cloneTotal = 0;
    }

    /**
     * 克隆体总数，只读。社区扩展直接读这个字段（「当前克隆体数量」一类积木），所以名字得留着；
     * 但也有扩展直接写它：「更多侦测」在 PROJECT_STOP_ALL 之后 `setTimeout(() => _cloneCounter = 0, 0)`。
     * 绿旗也会 stopAll，作品一卡、下一帧抢在那个 setTimeout 前面把克隆体建好，它再一清，
     * 计数就永远比场上少一截（F3 面板和那块积木一直报 0，克隆额度按场景计不受影响）。
     * Gandi 3 的 stopAll 已经把克隆体全删了、计数跟着归零，外面想要的「清零」早就发生过，写入一律忽略。
     * @type {number}
     */
    get _cloneCounter () {
        return this._cloneTotal;
    }

    set _cloneCounter (value) {
        // 见上：忽略外部写入
    }

    /**
     * Handle that the project has loaded in the Virtual Machine.
     */
    handleProjectLoaded () {
        if (this.ioDevices.video) this.ioDevices.video._deferEnable = false;
        this.emit(Runtime.PROJECT_LOADED);
        this.resetRunId();
    }

    /**
     * Report that the project has changed in a way that would affect serialization
     */
    emitProjectChanged () {
        this.emit(Runtime.PROJECT_CHANGED);
    }

    emitCustomBlockArgumentsLengthChanged () {
        this.emit(Runtime.CUSTOM_BLOCK_ARGUMENTS_LENGTH_CHANGED);
    }

    emitGandiAssetsUpdate (action) {
        this.emit(Runtime.GANDI_ASSET_UPDATE, action);
    }

    emitGandiAssetsUpdateFromServer (action) {
        this.emit(Runtime.GANDI_ASSET_UPDATE_FROM_SERVER, action);
    }

    emitGandiWildExtensionsChanged (data) {
        this.emit(Runtime.GANDI_WILD_EXTENSIONS_CHANGED, data);
    }

    /**
     * Report that the project completes loading the assets asynchronously
     */
    emitProjectAssetsAsyncLoadingDone () {
        this.emit(Runtime.PROJECT_ASSETS_ASYNC_LOAD_DONE);
    }

    emitExtensionsChanged () {
        this.emit(Runtime.EXTENSIONS_CHANGED);
    }

    emitMobileButtonsVisibleChanged (value) {
        this.emit(Runtime.MOBILE_BUTTONS_VISIBLE_CHANGED, value);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     */
    emitTargetBlocksChanged (targeId, blocks, ext) {
        this.emit(Runtime.TARGET_BLOCKS_CHANGED, targeId, blocks, ext);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     * @param {Array<Array<string, object>>} data - An array consisting of roles that have undergone changes.
     */
    emitTargetSimplePropertyChanged (data) {
        this.emit(Runtime.TARGET_SIMPLE_PROPERTY_CHANGED, data);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     */
    emitTargetCommentsChanged (targeId, data) {
        this.emit(Runtime.TARGET_COMMENTS_CHANGED, targeId, data);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     */
    emitTargetFramesChanged (targeId, data) {
        this.emit(Runtime.TARGET_FRAMES_CHANGED, targeId, data);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     */
    emitTargetCostumeChanged (id, data) {
        this.emit(Runtime.TARGET_COSTUME_CHANGED, id, data);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     */
    emitTargetCurrentCostumeChanged (index) {
        this.emit(Runtime.TARGET_CURRENT_COSTUME_CHANGED, index);
    }

    /**
     * Report that the target has changed in a way that would affect serialization
     */
    emitTargetVariablesChanged (id, data) {
        if (this.scenes && Array.isArray(data) && typeof data[0] === 'string') {
            // 变量删了：**只有所有场景都不再持有它**，「仅本场景」的标记才跟着走 ——
            // 老作品迁移过来的同一个 id 可能同时是好几个场景各自的私有变量
            if (data[2] === 'delete') this.scenes.pruneSceneVar(data[0]);
            // 撤销一次删除是「照原 id 重建」：把刚才拿掉的「仅本场景」还回去
            if (data[2] === 'add') this.scenes.reviveSceneVar(data[0], id);
            // 编辑场景不在前台时，变量建在 / 删在编辑场景那张表上：先对齐前台那张，下面的同步才不会弄反
            if (data[2] === 'add' || data[2] === 'delete') this.scenes.reconcileStageEdit(id, data[0], data[2]);
            // 编辑器只改前台那一张舞台变量表；新建 / 删除 / 改名要落到每个场景的表上，
            // 否则别的场景的舞台会少一个 id，编译器判「是不是舞台变量」就跟着分叉了
            this.scenes.syncStageVariables();
        }
        this.emit(Runtime.TARGET_VARIABLES_CHANGED, id, data);
    }

    emitMonitorsChanged (data) {
        this.emit(Runtime.MONITORS_CHANGED, data);
    }

    emitTargetsIndexChanged (data) {
        this.emit(Runtime.TARGETS_INDEX_CHANGED, data);
    }

    /**
     * Report that the monitors has changed
     */
    emitTargetSoundsChanged (targetId, data) {
        this.emit(Runtime.SOUNDS_CHANGED, targetId, data);
    }

    /**
     * Report that a new target has been created, possibly by cloning an existing target.
     * @param {Target} newTarget - the newly created target.
     * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
     * @fires Runtime#targetWasCreated
     */
    fireTargetWasCreated (newTarget, sourceTarget) {
        this.emit('targetWasCreated', newTarget, sourceTarget);
        if (this.probe.level > 0 && sourceTarget) {
            this.probe.event('clone', newTarget.getName(), sourceTarget, 0, 0);
        }
        if (this.debugger.armed && sourceTarget) {
            this.debugger.eventHappened('clone', this.sequencer.activeThread);
        }
    }

    /**
     * Report that a clone target is being removed.
     * @param {Target} target - the target being removed
     * @fires Runtime#targetWasRemoved
     */
    fireTargetWasRemoved (target) {
        this.emit('targetWasRemoved', target);
    }

    /**
     * Get a target representing the Scratch stage, if one exists.
     * @return {?Target} The target, if found.
     */
    getTargetForStage () {
        // 执行期场景上下文：线程要看到自己场景的舞台。取不到就照旧回落到前台舞台，
        // 这样场景记录没建好的时候（作品刚装载、裸 Runtime）行为一点不变。
        if (this._sceneCtx) {
            const stage = this.scenes.stageOfScene(this._sceneCtx);
            if (stage) return stage;
        }
        if (this._stageTarget) {
            return this._stageTarget;
        }
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.isStage) {
                this._stageTarget = target;
                return target;
            }
        }
    }

    /**
     * 前台场景的舞台，不受执行期场景上下文影响。IO 层（点空白处算点到舞台）要的是这一个：
     * 用户点的是画出来的那一份，后台场景根本没画出来。
     * @return {?Target} 舞台
     */
    getForegroundStage () {
        const stage = this.scenes ? this.scenes.stageOfScene(this.scenes.current()) : null;
        return stage || this.getTargetForStage();
    }

    /**
     * 这个 target 该看哪个舞台。变量查找链（target.js）与扩展里的 util.target 用它。
     *
     * 三级，顺序不能反：
     * 1. **执行期场景上下文**（`_sceneCtx`，sequencer 每步一条线程写一次）。线程在跑哪个场景
     *    比 target 自己的归属更准，两套判据必须以它为准，否则同一块积木在执行期与编辑期看到
     *    两张不同的表。
     * 2. **target 自己的 sceneId**。编辑一个不在前台的场景时靠这一条：它的角色读的是自己场景
     *    那一份舞台变量，而不是舞台此刻在演的那个场景的。
     * 3. 回落。跨场景角色（`sceneId === '*'`，全局单例，sceneOf 返回 null）与还没标过归属的
     *    target 落到这里：**编辑时按编辑场景**（用户正在改的那一份），**运行时按前台**——
     *    在跑的路径必定带着上下文，第 1 条就返回了，走到这里的只有编辑器。
     * @param {Target} target 参照的 target
     * @return {?Target} 舞台
     */
    getStageForTarget (target) {
        if (this._sceneCtx) {
            const ctxStage = this.scenes.stageOfScene(this._sceneCtx);
            if (ctxStage) return ctxStage;
        }
        const own = this.scenes ? this.scenes.stageOfTarget(target) : null;
        if (own) return own;
        if (this.scenes && target && target === this._editingTarget) {
            const editingStage = this.scenes.editingStage();
            if (editingStage) return editingStage;
        }
        return this.getTargetForStage();
    }

    /**
     * 编辑器该看哪个舞台：用户正在编辑的那个场景的。积木栏、工作区更新里的全局变量走它，
     * 而不是前台那一份——不然在 A 里编辑会看到 B 的变量，还能拿它建积木。
     * @return {?Target} 舞台
     */
    getEditingStage () {
        const stage = this.scenes ? this.scenes.editingStage() : null;
        return stage || this.getTargetForStage();
    }

    /**
     * @param {Target} target target
     * @return {?string} 它属于哪个场景；跨场景角色是 '*'，没有场景记录时是 null
     */
    sceneIdOfTarget (target) {
        return this.scenes ? this.scenes.sceneIdOf(target) : null;
    }

    /**
     * 在某个场景的上下文里执行一段代码：期间 getTargetForStage() / getSpriteTargetByName()
     * 看到的是这个场景。嵌套安全（保存并恢复外层上下文），异常也会清干净。
     * @param {?object} scene 场景记录，null = 不定域（前台）
     * @param {!Function} fn 要执行的函数
     * @return {*} fn 的返回值
     */
    withSceneContext (scene, fn) {
        const previous = this._sceneCtx;
        this._sceneCtx = scene || null;
        try {
            return fn();
        } finally {
            this._sceneCtx = previous;
        }
    }

    /**
     * Get the editing target.
     * @return {?Target} The editing target.
     */
    getEditingTarget () {
        return this._editingTarget;
    }

    getAllVarNamesOfType (varType) {
        let varNames = [];
        // 所有场景一起数，新起的名字才不会和别的场景撞上。每个场景的舞台各持一张变量表
        // （场景变量各一份实例），同一张表只数一次，角色之间共享的表也只数一次。
        // 在场的场景照旧用 this.targets（单元测试里的裸 Target 没有 isOriginal），再加上休眠场景的。
        // 判「在不在场上」看 scene.state：多个场景可以同时在场，它们的 target 都已经在 this.targets 里了。
        let targets = this.targets;
        if (this.scenes) {
            this.scenes.scenes.forEach(scene => {
                if (!this.scenes.isLive(scene)) targets = targets.concat(scene.targets || []);
            });
        }
        const seenVariableMaps = new Set();
        for (const target of targets) {
            if (seenVariableMaps.has(target.variables)) continue;
            seenVariableMaps.add(target.variables);
            const targetVarNames = target.getAllVariableNamesInScopeByType(varType, true);
            varNames = varNames.concat(targetVarNames);
        }
        return varNames;
    }

    /**
     * Get the label or label function for an opcode
     * @param {string} extendedOpcode - the opcode you want a label for
     * @return {object} - object with label and category
     * @property {string} category - the category for this opcode
     * @property {Function} [labelFn] - function to generate the label for this opcode
     * @property {string} [label] - the label for this opcode if `labelFn` is absent
     */
    getLabelForOpcode (extendedOpcode) {
        const [category, opcode] = StringUtil.splitFirst(extendedOpcode, '_');
        if (!(category && opcode)) return;

        const categoryInfo = this._blockInfo.find(ci => ci.id === category);
        if (!categoryInfo) return;

        const block = categoryInfo.blocks.find(b => b.info.opcode === opcode);
        if (!block) return;

        // TODO: we may want to format the label in a locale-specific way.
        return {
            category: 'extension', // This assumes that all extensions have the same monitor color.
            label: `${categoryInfo.name}: ${block.info.text}`
        };
    }

    /**
     * 这块扩展积木现在有没有这样一个下拉。积木后来加了下拉，以前存的作品里就没有它的字段。
     * @param {string} opcode 完整的 opcode
     * @param {string} name 参数名
     * @returns {boolean} 有，而且是不能塞积木的那种（存成字段）
     */
    hasExtensionField (opcode, name) {
        for (const {id, blocks, menuInfo} of this._blockInfo) {
            if (!opcode.startsWith(`${id}_`)) continue;
            const block = blocks.find(({info}) => info.opcode === opcode.slice(id.length + 1));
            const argument = block && block.info.arguments && block.info.arguments[name];
            const menu = argument && argument.menu && menuInfo[argument.menu];
            if (menu) return !menu.acceptReporters;
        }
        return false;
    }

    /**
     * Create a new global variable avoiding conflicts with other variable names.
     * @param {string} variableName The desired variable name for the new global variable.
     * This can be turned into a fresh name as necessary.
     * @param {string} optVarId An optional ID to use for the variable. A new one will be generated
     * if a falsey value for this parameter is provided.
     * @param {string} optVarType The type of the variable to create. Defaults to Variable.SCALAR_TYPE.
     * @return {Variable} The new variable that was created.
     */
    createNewGlobalVariable (variableName, optVarId, optVarType) {
        const varType = (typeof optVarType === 'string') ? optVarType : Variable.SCALAR_TYPE;
        const allVariableNames = this.getAllVarNamesOfType(varType);
        const newName = StringUtil.unusedName(variableName, allVariableNames);
        const stage = this.getTargetForStage();
        const variable = new Variable(optVarId || uid(), newName, varType, false, stage.id);
        // 这个 id 上可能坐着一个「别的场景的私有变量」占位实例（不可枚举）；
        // 直接赋值不会把键改回可枚举，新变量会从积木栏和存盘里消失
        if (Variable.isSceneGhost(stage.variables[variable.id])) delete stage.variables[variable.id];
        stage.variables[variable.id] = variable;
        this.emitTargetVariablesChanged(stage.originalTargetId,
            [variable.id, varType, 'add', {name: newName, value: variable.value, isCloud: variable.isCloud}]
        );
        return variable;
    }

    /**
     * Tell the runtime to request a redraw.
     * Use after a clone/sprite has completed some visible operation on the stage.
     */
    requestRedraw () {
        this.redrawRequested = true;
    }

    /**
     * Emit a targets update at the end of the step if the provided target is
     * the original sprite
     * @param {!Target} target Target requesting the targets update
     */
    requestTargetsUpdate (target) {
        if (!target.isOriginal) return;
        this._refreshTargets = true;
    }

    /**
     * Emit an event that indicates that the blocks on the workspace need updating.
     */
    requestBlocksUpdate () {
        this.emit(Runtime.BLOCKS_NEED_UPDATE);
    }

    /**
     * Emit an event that indicates that the toolbox extension blocks need updating.
     */
    requestToolboxExtensionsUpdate () {
        this.emit(Runtime.TOOLBOX_EXTENSIONS_NEED_UPDATE);
    }

    /**
     * Set up timers to repeatedly step in a browser.
     */
    start () {
        // Do not start if we are already running
        if (this.frameLoop.running) return;
        this.frameLoop.start();
        this.emit(Runtime.RUNTIME_STARTED);
    }

    /**
     * @deprecated Used by old versions of TurboWarp. Superceded by upstream's quit()
     */
    stop () {
        this.quit();
    }

    /**
     * Quit the Runtime, clearing any handles which might keep the process alive.
     * Do not use the runtime after calling this method. This method is meant for test shutdown.
     */
    quit () {
        if (!this.frameLoop.running) {
            return;
        }
        this.frameLoop.stop();
        this.emit(Runtime.RUNTIME_STOPPED);
    }

    /**
     * Turn on profiling.
     * @param {Profiler/FrameCallback} onFrame A callback handle passed a
     * profiling frame when the profiler reports its collected data.
     */
    enableProfiling (onFrame) {
        if (Profiler.available()) {
            this.profiler = new Profiler(onFrame);
        }
    }

    /**
     * Turn off profiling.
     */
    disableProfiling () {
        this.profiler = null;
    }

    /**
     * Update a millisecond timestamp value that is saved on the Runtime.
     * This value is helpful in certain instances for compatibility with Scratch 2,
     * which sometimes uses a `currentMSecs` timestamp value in Interpreter.as
     */
    updateCurrentMSecs () {
        // Minus however long the project has spent paused.  This clock is what
        // stack timers measure against -- a `wait` records it when it starts
        // and compares against it every step -- so leaving the pause in would
        // make every wait in flight expire the instant the project resumed.
        // Nothing compares it with wall-clock time: the sequencer's own work
        // budget uses a separate real-time Timer.
        this._baseMSecs = this.projectMSecsNow();
        this.currentMSecs = this._baseMSecs;
    }

    /**
     * 作品级的毫秒时钟，不受「某个场景被暂停过」影响。
     * currentMSecs 在执行期是**线程所属场景**的时钟（见 currentMSecsFor），
     * 想量作品时间（切场景超时、暂停时刻、timer 报告器）的地方一律读这个。
     * @type {number}
     */
    get projectMSecs () {
        return this._baseMSecs;
    }

    /**
     * 此刻的作品时钟，不走每帧那份缓存。场景的暂停记账要用它：暂停和恢复常常发生在两帧之间
     * （扩展积木、GUI 按钮），读帧缓存会把整段暂停记成 0。
     * timer 报告器这类要「一帧之内不变」的地方不能用它，用 projectMSecs。
     * @return {number} 毫秒
     */
    projectMSecsNow () {
        return this._stepClock ? this._stepClock.now : (this._paused ? this._pausedAt : Date.now()) - this._pausedTotal;
    }

    /**
     * 单步验证只推进作品时间，不替换全局 Date/performance（脚本预算仍量真实耗时）。
     * 停在最后一帧后继续验证复用这份时间；真人恢复时把差额记进暂停账本，wait 不跳时。
     * @param {number} frameMs 标称帧长
     */
    beginStepClock (frameMs) {
        if (!Number.isFinite(frameMs) || frameMs <= 0) throw new Error('Invalid step clock frame duration');
        if (!this._stepClock) {
            const now = this._paused ? this._pausedAt - this._pausedTotal : this.projectMSecsNow();
            this._stepClock = {now, frameMs, active: true};
        }
        this._stepClock.frameMs = frameMs;
        this._stepClock.active = true;
        this.updateCurrentMSecs();
    }

    /** 每一帧由验证器调用一次。 */
    advanceStepClock () {
        if (!this._stepClock || !this._stepClock.active) throw new Error('Step clock is not active');
        this._stepClock.now += this._stepClock.frameMs;
        this._stepClock.deltaConsumed = false;
        this.updateCurrentMSecs();
    }

    /** 停帧仍保留虚拟时间，下一次续跑不会算进模型思考时间。 */
    endStepClock () {
        if (this._stepClock) this._stepClock.active = false;
    }

    /** 真人恢复/替换作品时退出验证时钟，保留计时器已经走过的时间。 */
    releaseStepClock () {
        if (!this._stepClock) return;
        this._pausedTotal = Date.now() - this._stepClock.now;
        if (this._paused) this._pausedAt = Date.now();
        this._stepClock = null;
        this.updateCurrentMSecs();
        this.resetDeltaTime();
    }

    /**
     * 一条线程该量的毫秒时钟：作品时钟减掉它所属场景累计暂停过的时长。
     * wait / glide / repeat until 的超时都量它——不扣掉这段，暂停两秒再恢复，
     * 在飞的 wait 会在恢复的一瞬间集体到期。
     *
     * 没有任何场景被暂停过时直接就是 currentMSecs，一次比较都不多做。
     * @param {?Thread} thread 线程
     * @return {number} 该线程的场景时钟
     */
    currentMSecsFor (thread) {
        const scenes = this.scenes;
        if (!scenes || !scenes.pausedClock) return this.currentMSecs;
        if (thread && thread.hatParam && thread.hatParam.gandiUI) return this._baseMSecs;
        return this._baseMSecs - scenes.pausedTotalOf(thread);
    }

    getFormatMessage (message) {
        const globalFormatMessage = require('format-message');
        const formatMessage = globalFormatMessage.namespace();
        let lastLocale = null;
        return (...args) => {
            const currentLocale = globalFormatMessage.setup().locale;
            const needSetup = lastLocale !== currentLocale;
            if (needSetup) {
                lastLocale = currentLocale;
                formatMessage.setup({
                    locale: currentLocale,
                    translations: message
                });
            }
            return formatMessage(...args);
        }
    }

    getOriginalFormatMessage () {
        return require('format-message');
    }

    getGandiAssetsList (typesArray) {
        return this.gandi.assets.filter(obj => {
            if (typesArray.length > 0) {
                return typesArray.includes(obj.dataFormat);
            }
            return true;
        });
    }

    getGandiAssetContent (fileName) {
        const file = this.getGandiAssetFile(fileName);
        if (file) {
            return file.asset;
        }
        return null;
    }

    getGandiAssetById (id) {
        return this.gandi.assets.find(obj => obj.id === id);
    }

    getGandiAssetsFileList (type) {
        const types = [];
        if (typeof type === 'string') {
            types.push(type);
        }
        if (Array.isArray(type)) {
            types.concat(type);
        }
        const res = this.getGandiAssetsList(types);

        return res.map(obj => ({
            id: obj.id,
            fullName: `${obj.name}.${obj.dataFormat}`,
            path: this.gandi.pathOf(obj),
            owner: this.gandi.placeOf(obj).owner,
            folder: this.gandi.placeOf(obj).folder,
            name: obj.name,
            dataFormat: obj.dataFormat,
            assetType: obj.assetType,
            md5ext: obj.md5}));
    }

    /**
     * 按路径找文件：不带 `/` 的名字只认根目录，`角色名/文件夹/文件名` 认那个位置的文件。
     * 旧版扩展按文件名读文件走的就是这里，所以根目录的行为和从前完全一样。
     * @param {string} fileName 文件名或路径
     * @returns {?object} 文件
     */
    getGandiAssetFile (fileName) {
        return this.gandi.findAssetByPath(fileName);
    }

    addWaitingLoadCallback (callback) {
        this.waitingLoadAssetCallbackQueue.push(callback);
    }

    fireWaitingLoadCallbackQueue () {
        if (this.waitingLoadAssetCallbackQueue.length) {
            this.firingWaitingLoadCallbackQueue = true;
            // The system starts to load cloud resources asynchronously.
            const callbackPromises = this.waitingLoadAssetCallbackQueue.map(callback => callback(true));
            this.waitingLoadAssetCallbackQueue = [];

            Promise.allSettled(callbackPromises).then(queue => {
                let callbackList = CallbackListGenerator(queue.reduce(
                    // eslint-disable-next-line no-confusing-arrow
                    (acc, res) => res.status === 'fulfilled' ? [...acc, res.value] : acc, [])
                );

                const stepLoadAssets = async () => {
                    // Report progress
                    const result = callbackList.next();
                    if (result.done) {
                        this.targets.forEach(target => {
                            if (target.isOriginal) {
                                target.updateAllDrawableProperties();
                            }
                        });
                        this.firingWaitingLoadCallbackQueue = false;
                        this.asyncLoadingProjectAssets = false;
                        this.emitProjectAssetsAsyncLoadingDone();
                    } else if (this.firingWaitingLoadCallbackQueue) {
                        await result.value;
                        this.requestAnimationFrameId = _requestAnimationFrame(stepLoadAssets);
                    } else {
                        callbackList = null;
                    }
                };

                this.requestAnimationFrameId = _requestAnimationFrame(stepLoadAssets);
            })
                .catch(() => {
                    this.firingWaitingLoadCallbackQueue = false;
                    this.asyncLoadingProjectAssets = false;
                    this.emitProjectAssetsAsyncLoadingDone();
                });
        }
    }

    /**
     * Cancel all completed asynchronous resource loading tasks
     */
    disposeFireWaitingLoadCallbackQueue () {
        this.asyncLoadingProjectAssets = false;
        this.firingWaitingLoadCallbackQueue = false;
        _cancelAnimationFrame(this.requestAnimationFrameId);
    }

    /**
     * Add a costume to the current editing target.
     * async costume should only existed in project running
     * once project is stopped, all async costume should be removed
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @param {object} target - the target to add to.
     * @param {?boolean} show - show Costume immediately
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addAsyncCostumeToTarget (md5ext, costumeObject, target, show) {
        if (target) {
            return loadCostume(md5ext, costumeObject, this, 3).then(() => {
                // Other async loads can complete while decoding; append at commit time, not request time.
                const index = target.getCostumes().length;
                target.addCostume(costumeObject, index, true);
                if (show) {
                    target.setCostume(index);
                }
                if (target.isOriginal) {
                    target.updateAllDrawableProperties();
                }
            });
        }
        // If the target cannot be found by id, return a rejected promise
        return Promise.reject();
    }

    updatePrivacy () {
        const enforceRestrictions = (
            this.enforcePrivacy &&
            Object.values(this.externalCommunicationMethods).some(i => i)
        );
        if (this.renderer && this.renderer.setPrivateSkinAccess) {
            this.renderer.setPrivateSkinAccess(!enforceRestrictions);
        }
    }

    /**
     * @param {boolean} enabled True if restrictions should be enforced to protect user privacy.
     */
    setEnforcePrivacy (enabled) {
        this.enforcePrivacy = enabled;
        this.updatePrivacy();
    }

    /**
     * @param {string} method Name of the method in Runtime.externalCommunicationMethods
     * @param {boolean} enabled True if the feature is enabled.
     */
    setExternalCommunicationMethod (method, enabled) {
        if (!Object.prototype.hasOwnProperty.call(this.externalCommunicationMethods, method)) {
            throw new Error(`Unknown method: ${method}`);
        }
        this.externalCommunicationMethods[method] = enabled;
        this.updatePrivacy();
    }

    emitAssetProgress () {
        this.emit(Runtime.ASSET_PROGRESS, this.finishedAssetRequests, this.totalAssetRequests);
    }

    resetProgress () {
        this.finishedAssetRequests = 0;
        this.totalAssetRequests = 0;
        this.emitAssetProgress();
    }

    /**
     * Wrap an asset loading promise with progress support.
     * @template T
     * @param {() => Promise<T>} callback
     * @returns {Promise<T>}
     */
    wrapAssetRequest (callback) {
        this.totalAssetRequests++;
        this.emitAssetProgress();

        const onSuccess = result => {
            this.finishedAssetRequests++;
            this.emitAssetProgress();
            return result;
        };

        const onError = error => {
            this.finishedAssetRequests++;
            this.emitAssetProgress();
            throw error;
        };

        return callback().then(onSuccess, onError);
    }
}

/**
 * Event fired after a new target has been created, possibly by cloning an existing target.
 *
 * @event Runtime#targetWasCreated
 * @param {Target} newTarget - the newly created target.
 * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
 */

/**
 * 原型上的 startHats。实例上被换掉了（编辑器的广播计数、物理软体会包它）的话，边沿 hat 轮询交回 startHats，
 * 包它的人照旧看得到每一次调用。
 * @type {Function}
 */
const ORIGINAL_START_HATS = Runtime.prototype.startHats;
const EDGE_PREFIRED_OPTS = Object.freeze({edgePrefired: true});

/**
 * 边沿 hat 不建线程轮询的总开关（见 Runtime._pollEdgeHats）。关掉就和原来一样每帧给每个 (角色, 脚本) 建线程。
 * @type {boolean}
 */
Runtime.edgeHatPolling = true;

module.exports = Runtime;
