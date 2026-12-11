const log = require('../util/log');

/**
 * Recycle bin for empty stackFrame objects
 * @type Array<_StackFrame>
 */
const _stackFrameFreeList = [];

/**
 * A frame used for each level of the stack. A general purpose
 * place to store a bunch of execution context and parameters
 * @param {boolean} warpMode Whether this level of the stack is warping
 * @constructor
 * @private
 */
class _StackFrame {
    constructor (warpMode) {
        /**
         * Whether this level of the stack is a loop.
         * @type {boolean}
         */
        this.isLoop = false;

        /**
         * Whether this level is in warp mode.  Is set by some legacy blocks and
         * "turbo mode"
         * @type {boolean}
         */
        this.warpMode = warpMode;

        /**
         * Reported value from just executed block.
         * @type {Any}
         */
        this.justReported = null;

        /**
         * The active block that is waiting on a promise.
         * @type {string}
         */
        this.reporting = '';

        /**
         * Persists reported inputs during async block.
         * @type {Object}
         */
        this.reported = null;

        /**
         * Name of waiting reporter.
         * @type {string}
         */
        this.waitingReporter = null;

        /**
         * Procedure parameters.
         * @type {Object}
         */
        this.params = null;

        /**
         * 分支参数：一块扩展的 C 型积木开分支时（util.startBranch 的第三个参数）交给身体的值，
         * 身体里的参数椭圆（ccw_hat_parameter）按名字来取。挂在 C 型积木自己的这一帧上。
         * @type {?Object}
         */
        this.branchParams = null;

        /**
         * 积木堆参数：C 型**自制**积木的「执行 (身体)」这一次交给身体的值，按参数 id 存。
         * 挂在「执行 (身体)」自己这一帧上，身体里的积木堆参数椭圆（argument_reporter_branch）来取。
         * @type {?Object<string, *>}
         */
        this.bodyParams = null;

        /**
         * 「执行 (身体)」这一帧：它跑的那段身体属于哪一次调用 —— 那块调用积木所在帧的序号。
         *
         * 身体是写在调用处的代码，却跑在定义的帧上面。往下找参数时到这一帧就要跳回调用处，
         * 不然会看到定义内部的东西（定义里包着「执行」的那些 C 型积木的参数）。编译模式按词法
         * 找，本来就看不到，这里跳过去两边才一致。不是这种帧时是 -1。
         * @type {number}
         */
        this.bodyCaller = -1;

        /**
         * 「每次读取时重新计算」的参数正在这一帧里求值：调用处看得见的参数表（_callProcedure 记下的那份）。
         *
         * 定义里读到这种参数时，把调用处放进来的那块积木压到栈顶、在这一帧里重新算一遍
         * （scratch3_procedures 的 _readLazy）。积木写在调用处，里面的参数椭圆指的是调用处的参数，
         * 所以 getParam 在这一帧要读这份表。不放在 params 上：这块积木自己可能就是一次带返回值的
         * 自制积木调用，initParams 会往 params 里写被调用者的参数。不是这种帧时是 null。
         * @type {?Object}
         */
        this.lazyScope = null;

        /**
         * 同上，这一次调用的调用块所在帧的序号。积木堆参数、分支参数往下找时到这里跳回调用处
         * （和 bodyCaller 一个道理）。不是这种帧时是 -1。
         * @type {number}
         */
        this.lazyCaller = -1;

        /**
         * 这一帧在等的是一个重新计算的参数（_readLazy）：算出来的值哪怕是空的也要接上，不能让参数积木
         * 再执行一遍（那会再压一次、永远算不完）。见 execute.js 解冻那一段。
         * @type {boolean}
         */
        this.lazyReported = false;

        /**
         * A context passed to block implementations.
         * @type {Object}
         */
        this.executionContext = null;

        /**
         * Internal block object being executed. This is *not* the same as the object found
         * in target.blocks.
         * @type {object}
         */
        this.op = null;
    }

    /**
     * Reset all properties of the frame to pristine null and false states.
     * Used to recycle.
     * @return {_StackFrame} this
     */
    reset () {

        this.isLoop = false;
        this.warpMode = false;
        this.justReported = null;
        this.reported = null;
        this.waitingReporter = null;
        this.params = null;
        this.branchParams = null;
        this.bodyParams = null;
        this.bodyCaller = -1;
        this.lazyScope = null;
        this.lazyCaller = -1;
        this.lazyReported = false;
        this.executionContext = null;
        this.op = null;

        return this;
    }

    /**
     * Reuse an active stack frame in the stack.
     * @param {?boolean} warpMode defaults to current warpMode
     * @returns {_StackFrame} this
     */
    reuse (warpMode = this.warpMode) {
        this.reset();
        this.warpMode = Boolean(warpMode);
        return this;
    }

    /**
     * Create or recycle a stack frame object.
     * @param {boolean} warpMode Enable warpMode on this frame.
     * @returns {_StackFrame} The clean stack frame with correct warpMode setting.
     */
    static create (warpMode) {
        const stackFrame = _stackFrameFreeList.pop();
        if (typeof stackFrame !== 'undefined') {
            stackFrame.warpMode = Boolean(warpMode);
            return stackFrame;
        }
        return new _StackFrame(warpMode);
    }

    /**
     * Put a stack frame object into the recycle bin for reuse.
     * @param {_StackFrame} stackFrame The frame to reset and recycle.
     */
    static release (stackFrame) {
        if (typeof stackFrame !== 'undefined') {
            _stackFrameFreeList.push(stackFrame.reset());
        }
    }
}

const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;

/** SceneManager.SHARED_SCENE_ID: a sprite that belongs to every scene. */
const SHARED_SCENE_ID = '*';

/**
 * Whether what a compiled factory looks up on this target depends on which scene is in front. A target of a
 * scene sees that scene's stage whatever is showing; a sprite shared by every scene (or one not yet placed in
 * a scene) sees the front one, so its kept functions could belong to another scene. Those are not kept.
 * @param {Target} target The target.
 * @returns {boolean} True when the target's compiled functions may be kept and reused.
 */
const sceneIndependent = target => {
    const sceneId = target.sceneId;
    return typeof sceneId === 'string' && sceneId !== SHARED_SCENE_ID;
};
const FINISHED = Object.freeze({value: undefined, done: true});

/**
 * What a thread whose compiled entry is a plain function (it never yields, see irgen) holds instead of a
 * generator: the same next(), which runs the function the first time and does nothing after that.
 */
class RunOnce {
    constructor (fn) {
        this.fn = fn;
    }

    next () {
        const fn = this.fn;
        if (fn !== null) {
            this.fn = null;
            fn();
        }
        return FINISHED;
    }
}

/**
 * A thread is a running stack context and all the metadata needed.
 * @param {?string} firstBlock First block to execute in the thread.
 * @constructor
 */
class Thread {
    constructor (firstBlock) {
        /**
         * ID of top block of the thread
         * @type {!string}
         */
        this.topBlock = firstBlock;

        /**
         * Stack for the thread. When the sequencer enters a control structure,
         * the block is pushed onto the stack so we know where to exit.
         * @type {Array.<string>}
         */
        this.stack = [];

        /**
         * Stack frames for the thread. Store metadata for the executing blocks.
         * @type {Array.<_StackFrame>}
         */
        this.stackFrames = [];

        /**
         * Status of the thread, one of three states (below)
         * @type {number}
         */
        this.status = 0; /* Thread.STATUS_RUNNING */

        /**
         * Whether the thread is killed in the middle of execution.
         * @type {boolean}
         */
        this.isKilled = false;

        /**
         * Target of this thread.
         * @type {?Target}
         */
        this.target = null;

        /**
         * Whether this thread is in runtime.threads right now. Kept by the runtime (see
         * Runtime._listThread) so that stopForTarget can walk the target's own threads instead of
         * every thread: deleting one of a thousand clones used to scan all of them, twice.
         * @type {boolean}
         */
        this.listed = false;

        /**
         * Whether this thread is in its target's list of threads (Target._threads), which keeps
         * threads that left runtime.threads until the next compaction.
         * @type {boolean}
         */
        this.inTargetList = false;

        /**
         * 这条线程在 runtime.threads 里的下标（带校验，见 Runtime._threadIndex）。-2 是「从没被记过」，
         * -1 是「运行时亲手把它从表里拿掉了」。只有 threads[_ti] === this 时才算数，所以记错只会退回 indexOf。
         * @type {number}
         */
        this._ti = -2;

        /**
         * 边沿 hat 的条件已经由运行时在线程外求过、而且成立（见 Runtime._startEdgeHats）：编译产物的
         * hat.edge 见到它就跳过求值，直接接着往下走。不然条件会再求一次，旧值已经是真，被判成「没触发」。
         * @type {boolean}
         */
        this.edgePrefired = false;

        /**
         * Cached result of getId(). Target and top block never change once the thread has been
         * pushed, and the id is looked up for every thread on every frame, so it is built once.
         * @type {?string}
         * @private
         */
        this._id = null;

        /**
         * The Blocks this thread will execute.
         * @type {Blocks}
         */
        this.blockContainer = null;

        /**
         * Whether the thread requests its script to glow during this frame.
         * @type {boolean}
         */
        this.requestScriptGlowInFrame = false;

        /**
         * Which block ID should glow during this frame, if any.
         * @type {?string}
         */
        this.blockGlowInFrame = null;

        /**
         * A timer for when the thread enters warp mode.
         * Substitutes the sequencer's count toward WORK_TIME on a per-thread basis.
         * @type {?Timer}
         */
        this.warpTimer = null;

        /** 连续几轮把 WARP_TIME 用满，见 Sequencer._noteWarpOverrun */
        this.warpOverruns = 0;

        this.justReported = null;

        this.triedToCompile = false;

        this.isCompiled = false;

        // compiler data
        // these values only make sense if isCompiled == true
        this.timer = null;
        /**
         * The thread's generator.
         * @type {Generator}
         */
        this.generator = null;
        /**
         * 生成器停在「重复执行」末尾时，调这个函数等于恢复一次生成器（编译器生成，见 jsgen 的
         * DIRECT_LOOP_BLOCKERS）。换了生成器或者线程结束时清掉。
         * @type {?Function}
         */
        this.loopBody = null;
        /**
         * @type {Object.<string, import('../compiler/compile').CompiledScript>}
         */
        this.procedures = null;

        /**
         * 这条线程用的编译结果（tryCompile 的各条路都在 finishCompile 里记下）。异步自制积木
         * 从这里拿被调用者编好的过程函数，给新线程用（见 engine/async-procedure.js）。
         * @type {?object}
         */
        this.compileResult = null;

        /**
         * 异步自制积木的线程（解释器路径）：调用那一刻的参数，按参数名。栈上没有哪一帧存了参数时
         * getParam 落到这里 —— 栈底就是定义帽子，没有调用块那一帧可挂。
         * @type {?Object<string, *>}
         */
        this.procedureParams = null;

        this.stackClick = false;
        this.updateMonitor = false;
        /**
         * 列表监视器这一轮求到的版本号（只有给 data_listcontents 监视器求值的线程会写）。
         * @type {?number}
         */
        this.monitorListVersion = null;
        /**
         * store hat param.
         * @type {Object}
         */
        this.hatParam = null;
        this.executableHat = false;
        this.compatibilityStackFrame = null;
        /**
         * True while the compiled generator is running (between next() and its return), so that its
         * functions are not handed to another thread in the middle of a step. See instantiate().
         * @type {boolean}
         */
        this.executing = false;
        /**
         * The kept compiled functions this thread runs (see instantiate), so that they can let go of it
         * once it is off the thread list.
         * @type {?object}
         */
        this._instance = null;
        /**
         * The script record this thread is the live thread of (see Runtime._setLiveThread).
         * @type {?object}
         */
        this._record = null;
    }

    /**
     * Thread status for initialized or running thread.
     * This is the default state for a thread - execution should run normally,
     * stepping from block to block.
     * @const
     */
    static get STATUS_RUNNING () {
        return 0; // used by compiler
    }

    /**
     * Threads are in this state when a primitive is waiting on a promise;
     * execution is paused until the promise changes thread status.
     * @const
     */
    static get STATUS_PROMISE_WAIT () {
        return 1; // used by compiler
    }

    /**
     * Thread status for yield.
     * @const
     */
    static get STATUS_YIELD () {
        return 2; // used by compiler
    }

    /**
     * Thread status for a single-tick yield. This will be cleared when the
     * thread is resumed.
     * @const
     */
    static get STATUS_YIELD_TICK () {
        return 3; // used by compiler
    }

    /**
     * Thread status for a finished/done thread.
     * Thread is in this state when there are no more blocks to execute.
     * @const
     */
    static get STATUS_DONE () {
        return 4; // used by compiler
    }

    /**
     * @param {Target} target The target running the thread.
     * @param {string} topBlock ID of the thread's top block.
     * @returns {string} A unique ID for this target and thread.
     */
    static getIdFromTargetAndBlock (target, topBlock) {
        return Thread.scriptRecord(target, topBlock).id;
    }

    /**
     * What is kept per script of a target: the thread id string, and the compiled functions a finished
     * thread of it left behind (see instantiate). Asked for every thread started and every hat checked --
     * thousands of times a frame when a project broadcasts to many clones, three times in a row for one
     * started thread -- so the id is built once instead of every time (and hashed afresh by the thread map),
     * and the last record looked up is remembered. Keyed on the target's id in case it changes.
     * @param {Target} target The target.
     * @param {string} topBlock The script's top block id.
     * @returns {{id: string, instance: ?object}} The record.
     */
    static scriptRecord (target, topBlock) {
        if (target._lastRecordTop === topBlock && target._scriptRecordsOf === target.id) {
            return target._lastRecord;
        }
        let records = target._scriptRecords;
        if (!records || target._scriptRecordsOf !== target.id) {
            records = target._scriptRecords = new Map();
            target._scriptRecordsOf = target.id;
        }
        let record = records.get(topBlock);
        if (record === undefined) {
            // & should never appear in any IDs, so we can use it as a separator
            record = {id: `${target.id}&${topBlock}`, instance: null, live: null, liveEpoch: -1, edge: null};
            records.set(topBlock, record);
        }
        target._lastRecordTop = topBlock;
        target._lastRecord = record;
        return record;
    }

    getId () {
        if (this._id === null) {
            this._id = Thread.getIdFromTargetAndBlock(this.target, this.topBlock);
        }
        return this._id;
    }

    // CCW: return current stack global target for global procedure
    getCurrentGlobalTarget () {
        let target;
        const stackFrame = this.peekStackFrame();
        if (stackFrame && stackFrame.executionContext) {
            target = stackFrame.executionContext.globalTarget;
        }
        return target;
    }

    /**
     * Push stack and update stack frames appropriately.
     * @param {string} blockId Block ID to push to stack.
     * @param {Target} target CCW: the target execute in this stack frame, for global procedure.
     */
    /**
     * pushStack for a thread that has nothing on its stack yet, in arrays of exactly one item. `[]` followed by
     * push() gives each array room for sixteen, which is most of what a thread weighs; a compiled thread never
     * stacks a second block, and one that does just grows them as before.
     * @param {string} blockId Block ID to push to stack.
     */
    initStack (blockId) {
        if (this.stack.length !== 0 || this.stackFrames.length !== 0) {
            this.pushStack(blockId);
            return;
        }
        this.stack = [blockId];
        this.stackFrames = [_StackFrame.create(false)];
    }

    pushStack (blockId, target) {
        this.stack.push(blockId);
        // Push an empty stack frame, if we need one.
        // Might not, if we just popped the stack.
        if (this.stack.length > this.stackFrames.length) {
            const parent = this.stackFrames[this.stackFrames.length - 1];
            // CCW: maintain global target in stack frame
            const stackFrame = _StackFrame.create(typeof parent !== 'undefined' && parent.warpMode);
            if (target) {
                stackFrame.executionContext = {globalTarget: target};
            }
            this.stackFrames.push(stackFrame);
        }
    }

    /**
     * Reset the stack frame for use by the next block.
     * (avoids popping and re-pushing a new stack frame - keeps the warpmode the same
     * @param {string} blockId Block ID to push to stack.
     */
    reuseStackForNextBlock (blockId) {
        this.stack[this.stack.length - 1] = blockId;
        // CCW: maintain globalTarget when in global procedure execution stack
        const globalTarget = this.getCurrentGlobalTarget();
        this.stackFrames[this.stackFrames.length - 1].reuse();
        if (globalTarget) {
            this.stackFrames[this.stackFrames.length - 1].executionContext = {globalTarget};
        }
    }

    /**
     * Pop last block on the stack and its stack frame.
     * @return {string} Block ID popped from the stack.
     */
    popStack () {
        _StackFrame.release(this.stackFrames.pop());
        return this.stack.pop();
    }

    /**
     * Pop back down the stack frame until we hit a procedure call or the stack frame is emptied
     */
    stopThisScript () {
        let blockID = this.peekStack();
        /*
         * 退栈时要穿过几层自制积木调用。
         *
         * 一段身体是**写在调用处**的，所以写在身体里的「返回」「停止这个脚本」说的是
         * 「从写它的那块积木返回」，而不是「从正在执行它的那块 C 型积木返回」。退栈
         * 每经过一层身体（`执行 (身体)` 那一帧），就要连带穿过它对应的那一次调用 ——
         * 两者一一对应，所以一个计数就够。
         *
         * 没有 C 型积木的作品里这个数永远是 0，一行额外开销都没有。
         */
        let passThroughCalls = 0;
        while (blockID !== null) {
            const stackFrame = this.peekStackFrame();
            const globalTarget = stackFrame.executionContext && stackFrame.executionContext.globalTarget;
            let block = this.target.blocks.getBlock(blockID);

            if (!block && globalTarget) {
                block = globalTarget.blocks.getBlock(blockID);
            }
            if (stackFrame.waitingReporter) {
                break;
            }
            const isProcedureCall = block &&
                (block.opcode === 'procedures_call' || block.opcode === 'procedures_call_with_return');
            // Command form of procedures_call
            if (isProcedureCall) {
                if (passThroughCalls > 0) {
                    // 这一层是刚才穿过的那段身体所属的 C 型积木调用，继续往下退。
                    passThroughCalls--;
                } else {
                    // By definition, if we get here, the procedure is done, so skip ahead so
                    // the arguments won't be re-evaluated and then discarded as frozen state
                    // about which arguments have been evaluated is lost.
                    // This fixes https://github.com/TurboWarp/scratch-vm/issues/201
                    this.goToNextBlock();
                    break;
                }
            } else if (block && block.opcode === 'procedures_run_branch') {
                passThroughCalls++;
            }

            this.popStack();
            blockID = this.peekStack();
        }

        if (this.stack.length === 0) {
            // Clean up!
            this.requestScriptGlowInFrame = false;
            this.status = Thread.STATUS_DONE;
        }
    }

    /**
     * 「跳出循环」「跳过本次循环」。
     *
     * 从栈顶往下找第一个标着 isLoop 的帧 —— 那就是语法上包住这块积木的最内层循环
     * （「如果」的帧不是循环，会被跨过去）。途中碰到自制积木调用、C 型积木的身体，
     * 或者正在求值的报告积木，就停下来什么都不做：编译器把这些编译成函数，JS 的
     * break 跨不出去，两边必须一致。
     *
     * 跳出：退到循环那一帧，接着走循环后面那块，不让出 —— 和循环自然结束一样。
     * 跳过本次：退到循环那一帧，让出一次（加速模式下时间没到会立刻接着跑），回来时
     * 重新执行循环积木本身，由它决定还转不转 —— 和循环体自然跑完一样。
     * @param {boolean} skipIteration true 是跳过本次，false 是跳出。
     * @returns {boolean} 找到循环了没有。
     */
    exitLoop (skipIteration) {
        for (let i = this.stack.length - 2; i >= 0; i--) {
            const frame = this.stackFrames[i];
            if (frame.waitingReporter) {
                return false;
            }
            if (frame.isLoop) {
                while (this.stack.length - 1 > i) {
                    this.popStack();
                }
                if (skipIteration) {
                    this.status = Thread.STATUS_YIELD;
                } else {
                    this.goToNextBlock();
                }
                return true;
            }
            const blockId = this.stack[i];
            const globalTarget = frame.executionContext && frame.executionContext.globalTarget;
            let block = blockId && this.target.blocks.getBlock(blockId);
            if (!block && blockId && globalTarget) {
                block = globalTarget.blocks.getBlock(blockId);
            }
            if (block && (block.opcode === 'procedures_call' ||
                    block.opcode === 'procedures_call_with_return' ||
                    block.opcode === 'procedures_run_branch')) {
                return false;
            }
        }
        return false;
    }

    /**
     * Get top stack item.
     * @return {?string} Block ID on top of stack.
     */
    peekStack () {
        return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
    }


    /**
     * Get top stack frame.
     * @return {?object} Last stack frame stored on this thread.
     */
    peekStackFrame () {
        return this.stackFrames.length > 0 ? this.stackFrames[this.stackFrames.length - 1] : null;
    }

    /**
     * Get stack frame above the current top.
     * @return {?object} Second to last stack frame stored on this thread.
     */
    peekParentStackFrame () {
        return this.stackFrames.length > 1 ? this.stackFrames[this.stackFrames.length - 2] : null;
    }

    /**
     * Push a reported value to the parent of the current stack frame.
     * @param {*} value Reported value to push.
     */
    pushReportedValue (value) {
        this.justReported = typeof value === 'undefined' ? null : value;
    }

    /**
     * Initialize procedure parameters on this stack frame.
     */
    initParams () {
        const stackFrame = this.peekStackFrame();
        if (stackFrame.params === null) {
            stackFrame.params = {};
        }
    }

    /**
     * Add a parameter to the stack frame.
     * Use when calling a procedure with parameter values.
     * @param {!string} paramName Name of parameter.
     * @param {*} value Value to set for parameter.
     */
    pushParam (paramName, value) {
        const stackFrame = this.peekStackFrame();
        stackFrame.params[paramName] = value;
    }

    getHatParam (paramName) {
        if (this.hatParam && Object.prototype.hasOwnProperty.call(this.hatParam, paramName)) {
            return this.hatParam[paramName];
        }
        return null;
    }

    /**
     * 参数椭圆（ccw_hat_parameter）取值：先找包着它的 C 型积木交出来的分支参数，找不到再看 hat 参数。
     *
     * 从下面第二帧往下找 —— 最上面那一帧是正在跑的这块积木自己的：一块 C 型积木的输入里放着
     * 同名的椭圆时，它要的是**外层**的值，不是这块积木上一轮交给身体的值。不在自制积木的调用
     * 处停：C 型自制积木的身体是调用处的代码，却跑在定义的帧上面，要穿过去才找得到调用处外面
     * 那层循环（编译模式按词法找，结果一样）。值为 undefined / null 当作没给。
     * @param {string} paramName 椭圆上的名字。
     * @return {*} 值；都没有时是 null（和 getHatParam 一样）。
     */
    getBranchParam (paramName) {
        const frames = this.stackFrames;
        for (let i = this._outerFrameIndex(); i >= 0; i--) {
            const frame = frames[i];
            const own = frame.branchParams;
            if (own !== null && own[paramName] !== undefined && own[paramName] !== null) {
                return own[paramName];
            }
            // 身体跑完定义里那一段就回到调用处，见 _StackFrame.bodyCaller / lazyCaller
            if (frame.bodyCaller !== -1 && frame.bodyCaller < i) i = frame.bodyCaller + 1;
            else if (frame.lazyCaller !== -1 && frame.lazyCaller < i) i = frame.lazyCaller;
        }
        return this.getHatParam(paramName);
    }

    /**
     * 积木堆参数椭圆（argument_reporter_branch）取值：包着它的最近一层 C 型自制积木这一次交的值。
     *
     * 和 getBranchParam 一样从下面第二帧往下找（最上面那一帧是椭圆所在的积木自己的：一块 C 型
     * 积木输入格里的椭圆读外层）。按参数 id 找，不按名字 —— 调用处自己的参数、扩展 C 型积木的
     * 参数、别的自制积木的积木堆参数就算同名也不会串。
     * @param {string} paramId 参数 id（椭圆 mutation 上的 paramid）。
     * @return {*} 值；不在这块积木的身体里时是空字符串。
     */
    getBodyParam (paramId) {
        const frames = this.stackFrames;
        for (let i = this._outerFrameIndex(); i >= 0; i--) {
            const frame = frames[i];
            const own = frame.bodyParams;
            if (own !== null && Object.prototype.hasOwnProperty.call(own, paramId)) {
                return own[paramId];
            }
            if (frame.bodyCaller !== -1 && frame.bodyCaller < i) i = frame.bodyCaller + 1;
            else if (frame.lazyCaller !== -1 && frame.lazyCaller < i) i = frame.lazyCaller;
        }
        return '';
    }

    /**
     * 积木堆参数、分支参数从哪一帧开始往下找：平时是下面第二帧（最上面那一帧是椭圆所在的积木自己的）。
     * 最上面那一帧在重新计算一个参数时（lazyCaller），积木是写在调用处的，就从调用块下面那一帧找起
     * —— 和这块积木当初在调用块的输入里被求值时一样。
     * @returns {number} 帧序号。
     * @private
     */
    _outerFrameIndex () {
        const frames = this.stackFrames;
        const top = frames[frames.length - 1];
        return top && top.lazyCaller !== -1 ? top.lazyCaller - 1 : frames.length - 2;
    }

    /**
     * Get a parameter at the lowest possible level of the stack.
     * @param {!string} paramName Name of parameter.
     * @return {*} value Value for parameter.
     */
    getParam (paramName) {
        for (let i = this.stackFrames.length - 1; i >= 0; i--) {
            const frame = this.stackFrames[i];
            // 重新计算参数的那一帧：调用处的参数表，见 _StackFrame.lazyScope
            const params = frame.params === null ? frame.lazyScope : frame.params;
            if (params === null) {
                continue;
            }
            if (Object.prototype.hasOwnProperty.call(params, paramName)) {
                return params[paramName];
            }
            return null;
        }
        const own = this.procedureParams;
        if (own !== null && Object.prototype.hasOwnProperty.call(own, paramName)) {
            return own[paramName];
        }
        return null;
    }

    getAllparams () {
        const stackFrame = this.peekStackFrame();
        return stackFrame.params;
    }

    /**
     * Whether the current execution of a thread is at the top of the stack.
     * @return {boolean} True if execution is at top of the stack.
     */
    atStackTop () {
        return this.peekStack() === this.topBlock;
    }


    /**
     * Switch the thread to the next block at the current level of the stack.
     * For example, this is used in a standard sequence of blocks,
     * where execution proceeds from one block to the next.
     */
    goToNextBlock () {
        const globalTarget = this.getCurrentGlobalTarget();
        let nextBlockId;
        if (globalTarget) {
            nextBlockId = globalTarget.blocks.getNextBlock(this.peekStack());
        } else {
            nextBlockId = this.target.blocks.getNextBlock(this.peekStack());
        }
        this.reuseStackForNextBlock(nextBlockId);
    }

    /**
     * Attempt to determine whether a procedure call is recursive,
     * by examining the stack.
     * @param {!string} procedureCode Procedure code of procedure being called.
     * @return {boolean} True if the call appears recursive.
     */
    isRecursiveCall (procedureCode) {
        let callCount = 5; // Max number of enclosing procedure calls to examine.
        const sp = this.stackFrames.length - 1;
        for (let i = sp - 1; i >= 0; i--) {
            // Cached block objects in op, not just id
            // it cached when execute(),make sure we can get the block in any thread context
            // because global procedure may not in the this.target.blocks
            let block = this.stackFrames[i].op
            if (block && block.id && !block.opcode) {
                // compatible with not cached op, such as unit test
                // only found block id, get block object
                block = this.target.blocks.getBlock(block.id);
            }
            if ((block.opcode === 'procedures_call' || block.opcode === 'procedures_call_with_return') &&
                block.mutation.proccode === procedureCode) {
                return true;
            }
            if (--callCount < 0) return false;
        }
        return false;
    }

    /**
     * Give this thread the compiled script's functions.
     *
     * A compiled script is a factory per function (the script and each procedure it can reach). A factory
     * looks up what the code needs on this target -- variables, block functions, the stage -- and returns a
     * closure over the thread. Running every factory again for each new thread is the whole cost of
     * starting one, and a project that broadcasts to a few thousand clones every frame starts a few
     * thousand threads a frame: most of that time went into rebuilding closures that were identical to the
     * ones the previous thread of the same script had just finished with.
     *
     * So the closures are kept on the target, keyed by the top block, and a new thread takes them over
     * once their previous thread can no longer run. Every generated function reads the thread through the
     * factory's `thread` binding; `rebind` points that binding at the new thread. Nothing else in a
     * factory depends on which thread it serves. What a factory looked up can go stale, so the instance is
     * only reused while the compile result, the target's variable table and the runtime's
     * compiledInstanceEpoch (bumped when variables, sprites or extension blocks come and go) are unchanged.
     * @param {object} result The compile result.
     * @param {boolean} reusable True when the result is the cached one for this thread's block container.
     * @param {?Thread} stealFrom A thread being replaced by this one (see Runtime._restartThread).
     */
    reuseInstance (result, reusable, stealFrom) {
        if (!reusable || !Thread.reuseCompiledInstances) return false;
        const target = this.target;
        const instance = Thread.scriptRecord(target, this.topBlock).instance;
        if (!instance || instance.result !== result || instance.variables !== target.variables ||
            instance.epoch !== target.runtime.compiledInstanceEpoch || instance.sceneId !== target.sceneId) {
            return false;
        }
        const owner = instance.owner;
        if (owner !== null &&
            (owner.executing || !(owner.status === 4 /* STATUS_DONE */ || owner.isKilled || owner === stealFrom))) {
            return false;
        }
        const rebinds = instance.rebinds;
        for (let i = 0; i < rebinds.length; i++) {
            rebinds[i](this);
        }
        instance.owner = this;
        this._instance = instance;
        this.procedures = instance.procedures;
        this.generator = instance.startsGenerator ? instance.start() : new RunOnce(instance.start);
        this.loopBody = null;
        return true;
    }

    /**
     * Run the factories for this thread (see reuseInstance for the fast path), and keep what they return
     * for later threads of the same script when allowed.
     * @param {object} result The compile result.
     * @param {boolean} reusable True when the result is the cached one for this thread's block container.
     */
    instantiate (result, reusable) {
        const target = this.target;
        const runtime = target.runtime;
        const record = reusable && Thread.reuseCompiledInstances && sceneIndependent(target) ?
            Thread.scriptRecord(target, this.topBlock) : null;

        const procedures = {};
        const rebinds = [];
        for (const procedureCode of Object.keys(result.procedures)) {
            const fn = result.procedures[procedureCode](this);
            procedures[procedureCode] = fn;
            if (fn.rebind) rebinds.push(fn.rebind);
        }
        const start = result.startingFunction(this);
        if (start.rebind) rebinds.push(start.rebind);
        const startsGenerator = start instanceof GeneratorFunction;
        this.procedures = procedures;
        this.generator = startsGenerator ? start() : new RunOnce(start);
        this.loopBody = null;
        if (record) {
            record.instance = this._instance = {
                result,
                blocks: this.blockContainer,
                compiledScripts: this.blockContainer._cache.compiledScripts,
                variables: target.variables,
                sceneId: target.sceneId,
                epoch: runtime.compiledInstanceEpoch,
                owner: this,
                procedures,
                rebinds,
                start,
                startsGenerator
            };
        }
    }

    /**
     * Called when this thread leaves the thread list for good. The kept compiled functions still point at it
     * (their `thread` binding, and the instance's owner) until the next thread of the script takes them over,
     * which for a script started every frame is a frame later: long enough for every such thread to survive
     * two young-generation collections and be promoted, so that thousands of dead threads a frame piled up
     * in the old generation and came back as long full collections. Letting go here keeps them young.
     * A thread that is still running (it stopped everything from inside) keeps its functions.
     */
    releaseCompiledInstance () {
        const instance = this._instance;
        if (instance === null || this.executing) return;
        this._instance = null;
        if (instance.owner !== this) return;
        instance.owner = null;
        const rebinds = instance.rebinds;
        for (let i = 0; i < rebinds.length; i++) {
            rebinds[i](null);
        }
    }

    /**
     * Attempt to compile this thread.
     * @param {?Thread} [stealFrom] A thread this one replaces; its compiled functions may be taken over.
     */
    tryCompile (stealFrom = null) {
        if (!this.blockContainer) {
            return;
        }

        this.triedToCompile = true;

        // Precompiled release: the script's compiled form was handed over by release/compiled-program.js.
        const registered = this.blockContainer._compiledScripts && this.blockContainer._compiledScripts.get(this.topBlock);
        if (registered) {
            this.compileRegistered(registered.result, stealFrom);
            return;
        }

        // A later thread of a script that already ran here: the kept instance says which compile result it
        // was built from, and that result is still the cached one as long as the container's cache table is
        // the same object (Blocks.resetCache replaces it on any change). Skips two dictionary lookups.
        if (!this.stackClick && Thread.reuseCompiledInstances) {
            const instance = Thread.scriptRecord(this.target, this.topBlock).instance;
            if (instance && instance.blocks === this.blockContainer &&
                instance.compiledScripts === this.blockContainer._cache.compiledScripts &&
                this.reuseInstance(instance.result, true, stealFrom)) {
                this.finishCompile(instance.result);
                return;
            }
        }

        // stackClick === true disables hat block generation
        // It would be great to cache these separately, but for now it's easiest to just disable them to avoid
        // cached versions of scripts breaking projects.
        const canCache = !this.stackClick;

        const topBlock = this.topBlock;
        // Flyout blocks are stored in a special block container.
        const blocks = this.blockContainer.getBlock(topBlock) ? this.blockContainer : this.target.runtime.flyoutBlocks;
        const cachedResult = canCache && blocks.getCachedCompileResult(topBlock);
        // If there is a cached error, do not attempt to recompile.
        if (cachedResult && !cachedResult.success) {
            return;
        }

        const reusable = canCache && blocks === this.blockContainer;
        if (cachedResult && this.reuseInstance(cachedResult.value, reusable, stealFrom)) {
            this.finishCompile(cachedResult.value);
            return;
        }

        // The factories (and the compiler, when there is no cached result) evaluate things like
        // runtime.getTargetForStage(); they must see the scene this thread's target lives in.
        const runtime = this.target.runtime;
        const scene = runtime.scenes ? runtime.scenes.sceneOf(this.target) : null;
        runtime.withSceneContext(scene, () => this.compileAndInstantiate(cachedResult, canCache, blocks, reusable));
    }

    /**
     * Instantiate a script that came with a precompiled program (see tryCompile).
     * @param {object} result The program's compile result for this script.
     * @param {?Thread} stealFrom A thread this one replaces; its functions may be taken over.
     */
    compileRegistered (result, stealFrom) {
        if (!this.stackClick && this.reuseInstance(result, true, stealFrom)) {
            this.finishCompile(result);
            return;
        }
        const runtime = this.target.runtime;
        const scene = runtime.scenes ? runtime.scenes.sceneOf(this.target) : null;
        runtime.withSceneContext(scene, () => {
            this.instantiate(result, !this.stackClick);
            this.finishCompile(result);
        });
    }

    /**
     * The slow half of tryCompile: compile if needed and run the factories.
     * @param {?object} cachedResult The cached compile result, if any.
     * @param {boolean} canCache Whether the result may be cached.
     * @param {Blocks} blocks The container the script's blocks are in.
     * @param {boolean} reusable Whether the functions may be kept for later threads.
     */
    compileAndInstantiate (cachedResult, canCache, blocks, reusable) {
        // importing the compiler here avoids circular dependency issues
        const compile = require('../compiler/compile');
        const topBlock = this.topBlock;
        let result;
        if (cachedResult) {
            result = cachedResult.value;
        } else {
            try {
                result = compile(this);
                if (canCache) {
                    blocks.cacheCompileResult(topBlock, result);
                }
            } catch (error) {
                // @ts-ignore
                if (typeof DEPLOY_ENV !== 'undefined' && DEPLOY_ENV !== 'prod') {
                    log.error('cannot compile script', this.target.getName(), error);
                }
                if (canCache) {
                    blocks.cacheCompileError(topBlock, error);
                }
                this.target.runtime.emitCompileError(this.target, error);
                return;
            }
        }

        this.instantiate(result, reusable);
        this.finishCompile(result);
    }

    /**
     * What every successful tryCompile ends with.
     * @param {object} result The compile result.
     */
    finishCompile (result) {
        this.executableHat = result.executableHat;
        this.compileResult = result;

        if (!this.blockContainer.forceNoGlow) {
            this.blockGlowInFrame = this.topBlock;
            this.requestScriptGlowInFrame = true;
        }

        this.isCompiled = true;
    }

    /**
     * 异步自制积木的线程（编译路径）：直接拿调用者那份编译结果里的过程函数开跑。
     *
     * 过程函数是工厂造出来、闭包绑着线程的，所以要给这条线程重新造一份。造全部过程太浪费
     * （一段大脚本可能连着几十个过程，异步积木又可能每帧被一群克隆体调用），这里按需造：
     * 第一次被 `thread.procedures[键]` 读到时才跑那个工厂。
     * @param {object} result 调用者的编译结果。
     * @param {string} variant 被调用者那一版的键。
     * @param {Array<*>} values 按参数序号排好的参数值。
     */
    startCompiledProcedure (result, variant, values) {
        const factories = result.procedures;
        const procedures = {};
        for (const key of Object.keys(factories)) {
            Object.defineProperty(procedures, key, {
                configurable: true,
                enumerable: true,
                get: () => {
                    const made = factories[key](this);
                    Object.defineProperty(procedures, key, {value: made, writable: true, enumerable: true, configurable: true});
                    return made;
                }
            });
        }
        this.procedures = procedures;
        const fn = procedures[variant];
        // 过程函数跑完只是 return（它平时要把控制交回调用处），线程得自己收尾，否则一直挂着空转。
        const retire = () => this.target.runtime.sequencer.retireThread(this);
        if (fn instanceof GeneratorFunction) {
            this.generator = (function* () {
                yield* fn(...values);
                retire();
            }());
        } else {
            this.generator = new RunOnce(() => {
                fn(...values);
                retire();
            });
        }
        this.loopBody = null;
        this.triedToCompile = true;
        this.executableHat = false;
        this.compileResult = result;
        if (!this.blockContainer.forceNoGlow) {
            this.blockGlowInFrame = this.topBlock;
            this.requestScriptGlowInFrame = true;
        }
        this.isCompiled = true;
    }
}

// for extensions
Thread._StackFrame = _StackFrame;

/** Let new threads take over the compiled functions of a finished thread of the same script. */
Thread.reuseCompiledInstances = true;

module.exports = Thread;
