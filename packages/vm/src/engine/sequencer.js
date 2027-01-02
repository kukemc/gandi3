const Timer = require('../util/timer');

/**
 * 读数可以按比例放大的计时器。
 *
 * 「不刷新屏幕」的过程有 500ms 的预算（WARP_TIME），跑不完就让出一帧、下一帧接着跑。
 * 循环写死了的话就是每帧 500ms，编辑器 2 帧/秒，什么都点不动。把计时器读数放大
 * 12.5 倍，同样的判断就在 40ms 处触发 —— 解释器比的是 thread.warpTimer，编译产物的
 * isStuck 比的是 sequencer.timer（编译器目录一行不能改，只能从计时器这头下手）。
 */
class ScaledTimer extends Timer {
    constructor () {
        super();
        this.scale = 1;
    }
    timeElapsed () {
        return super.timeElapsed() * this.scale;
    }

    /** The reading without the scale. */
    rawElapsed () {
        return super.timeElapsed();
    }
}
const Probe = require('./probe');
const Thread = require('./thread');
const execute = require('./execute.js');
const compilerExecute = require('../compiler/jsexecute');

/**
 * Profiler frame name for stepping a single thread.
 * @const {string}
 */
const stepThreadProfilerFrame = 'Sequencer.stepThread';

/**
 * Profiler frame name for the inner loop of stepThreads.
 * @const {string}
 */
const stepThreadsInnerProfilerFrame = 'Sequencer.stepThreads#inner';

/**
 * Profiler frame name for execute.
 * @const {string}
 */
const executeProfilerFrame = 'execute';

/**
 * Profiler frame ID for stepThreadProfilerFrame.
 * @type {number}
 */
let stepThreadProfilerId = -1;

/**
 * Profiler frame ID for stepThreadsInnerProfilerFrame.
 * @type {number}
 */
let stepThreadsInnerProfilerId = -1;

/**
 * Profiler frame ID for executeProfilerFrame.
 * @type {number}
 */
let executeProfilerId = -1;

class Sequencer {
    constructor (runtime) {
        /**
         * A utility timer for timing thread sequencing.
         * @type {!Timer}
         */
        this.timer = new ScaledTimer();
        this.batchedSteps = 0;
        this._sleepUntil = -Infinity;
        this._sleepList = null;

        /**
         * Reference to the runtime owning this sequencer.
         * @type {!Runtime}
         */
        this.runtime = runtime;

        /** 作品暂停期间 stepThreads 只放行点击出来的线程，见 Runtime._step。 */
        this.pausedClickOnly = false;

        this.activeThread = null;

        /** 上一次 stepThreads 轮了几遍，给舞台性能仪表。 */
        this.lastPasses = 0;

        /**
         * 线程在 stepThread 里抛出同步异常时调用的监听器（照样往外抛）。诊断工具挂在这里，
         * 而不是把 stepThread 整个包一层：一万条线程每帧都要多走一层包装和一次参数数组。
         * @type {?Array<function(Thread, *)>}
         */
        this.threadErrorListeners = null;

        /** 按批计时用的线程，见 stepThreads 里的 settleBatch。 */
        this._batch = [];
    }

    /**
     * @param {function(Thread, *)} listener 线程抛出同步异常时调用
     * @returns {function()} 取消监听
     */
    addThreadErrorListener (listener) {
        if (this.threadErrorListeners === null) this.threadErrorListeners = [];
        this.threadErrorListeners.push(listener);
        return () => {
            const list = this.threadErrorListeners;
            if (!list) return;
            const i = list.indexOf(listener);
            if (i >= 0) list.splice(i, 1);
            if (list.length === 0) this.threadErrorListeners = null;
        };
    }

    /**
     * 按批计时的线程数。这些线程一条一条读时钟的话，一次 performance.now 约 180 ns，比一条
     * 小线程整轮还贵；一批只读一次。
     * @type {number}
     */
    static get TIMING_BATCH () {
        return 16;
    }

    /**
     * Time to run a warp-mode thread, in ms.
     * @type {number}
     */
    static get WARP_TIME () {
        return 500;
    }

    /**
     * 连续几轮把 WARP_TIME 用满就算失控。第一轮 500ms 照给（很多大过程本来就要跑几百毫秒），
     * 第二轮还没完就是死循环的样子了。
     * @type {number}
     */
    static get WARP_RUNAWAY_TICKS () {
        return 2;
    }

    /**
     * 失控之后每帧只给这么多毫秒：编辑器保持 20+ 帧，作品那边的死循环照样在跑。
     * @type {number}
     */
    static get WARP_RUNAWAY_BUDGET () {
        return 40;
    }

    /**
     * Step through all threads in `this.runtime.threads`, running them in order.
     * @return {Array.<!Thread>} List of inactive threads after stepping.
     */
    stepThreads () {
        // Work time is 75% of the thread stepping interval.
        const WORK_TIME = 0.75 * this.runtime.currentStepTime;
        // For compatibility with Scratch 2, update the millisecond clock
        // on the Runtime once per step (see Interpreter.as in Scratch 2
        // for original use of `currentMSecs`)
        this.runtime.updateCurrentMSecs();
        // Start counting toward WORK_TIME.
        this.timer.start();
        // 执行期场景上下文的入口。只有一个场景在场时 enter/exit 是纯空操作，
        // 所以今天的单场景作品在这条最热的循环里没有任何额外开销。
        const runtime = this.runtime;
        const scenes = runtime.scenes || null;
        const probe = runtime.probe;
        const dbg = runtime.debugger;
        if (dbg.holding) runtime._motionEpoch++;
        // Count of active threads.
        let numActiveThreads = Infinity;
        // Whether `stepThreads` has run through a full single tick.
        let ranFirstTick = false;
        // 这一步轮了几遍，给舞台性能仪表（frame-meter.js）
        let passes = 0;
        this.batchedSteps = 0;
        const doneThreads = [];
        // 顺手收这一帧可能要发光的线程，见 Runtime._glowCandidates。只在第一遍收（后几遍是同一批线程）。
        // 编辑目标和工作区开着的角色先换成对象放进一个小数组，逐条线程只比指针，不碰角色对象本身。
        const glow = runtime._glowCandidates;
        const glowTargets = glow !== undefined && runtime.executionGlowEnabled !== false ?
            runtime._glowTargetsNow() : null;
        const collectGlow = glowTargets !== null && glowTargets.length > 0;
        if (glow !== undefined) {
            glow.valid = false;
            glow.threads.length = 0;
        }
        // 第一遍跑完时线程表的版本：之后再加进来的线程没收到，版本对不上就不会用这份
        let glowVersion = runtime._threadsVersion;
        // Conditions for continuing to stepping threads:
        // 1. We must have threads in the list, and some must be active.
        // 2. Time elapsed must be less than WORK_TIME.
        // 3. Either turbo mode, or no redraw has been requested by a primitive.
        while (this.runtime.threads.length > 0 &&
            numActiveThreads > 0 &&
            this.timer.timeElapsed() < WORK_TIME &&
            (this.runtime.turboMode || !this.runtime.redrawRequested)) {
            // dt 按轮量：这一轮里每个脚本的循环体恰好执行一次，见 Runtime.deltaTime
            runtime.tickDeltaTime();
            if (this.runtime.profiler !== null) {
                if (stepThreadsInnerProfilerId === -1) {
                    stepThreadsInnerProfilerId = this.runtime.profiler.idByName(stepThreadsInnerProfilerFrame);
                }
                this.runtime.profiler.start(stepThreadsInnerProfilerId);
            }

            numActiveThreads = 0;
            let stoppedThread = false;
            // How long each thread's step took, for the runaway-warp check, is read off one clock reading per
            // thread: where the previous thread ended is where this one starts. A clock read costs about as
            // much as a small thread's whole step, and there are thousands of those a frame.
            let lastRaw = this.timer.rawElapsed();
            const batch = this._batch;
            batch.length = 0;
            // Attempt to run each thread one time.
            // 「做完了没有」先看 status：编译过的线程栈里永远只有顶上那一块，做完时 retireThread 一定把
            // status 置成 DONE，所以不用去读它的 stack 数组 —— 一万条线程每轮各多碰一个数组看得出来。
            const threads = this.runtime.threads;
            // 全表都在等同一时钟时只需维护最近的唤醒时间；启停脚本、重启和压缩都使它失效。
            const sameClock = !scenes || (!scenes.pausedClock && !scenes.pausedSceneIds());
            const canSleep = threads.length >= 16 && sameClock && !collectGlow && !this.pausedClickOnly &&
                !dbg.holding && !probe.level && runtime.profiler === null;
            const skip = canSleep && this._sleepList === threads && this._sleepLength === threads.length &&
                this._sleepVersion === runtime._threadsVersion && runtime.currentMSecs < this._sleepUntil;
            let waiting = 0;
            let deadline = Infinity;
            for (let i = skip ? threads.length : 0; i < threads.length; i++) {
                const activeThread = this.activeThread = threads[i];
                if (collectGlow && !ranFirstTick) {
                    const tg = activeThread.target;
                    for (let g = 0; g < glowTargets.length; g++) {
                        if (tg === glowTargets[g]) {
                            glow.threads.push(activeThread);
                            break;
                        }
                    }
                }
                // Check if the thread is done so it is not executed.
                if (activeThread.status === Thread.STATUS_DONE ||
                    (!activeThread.isCompiled && activeThread.stack.length === 0)) {
                    // Finished with this thread.
                    stoppedThread = true;
                    continue;
                }
                // 被暂停场景的线程原地不动：status 一个字节都不碰，恢复后从原状态接着走。
                // 这个 continue 必须在下面那句 numActiveThreads++ 之前——只是不 stepThread
                // 而让流程往下走的话，STATUS_RUNNING 会照样被数进去，while 条件里的
                // numActiveThreads > 0 就永远成立，整帧空转满 WORK_TIME（0.75 × 33ms）：
                // 暂停一个场景反而把 CPU 烧满。
                if (scenes !== null && scenes.isThreadPaused(activeThread)) {
                    // 平时是 stepThread 之后那一行清 warpTimer，跳过时没人清。留着的话，
                    // 恢复后 warp 线程会带着一个早就超过 WARP_TIME(500ms) 的旧计时器进来，
                    // 「重复执行（不刷新屏幕）」第一帧只跑一圈。
                    activeThread.warpTimer = null;
                    continue;
                }
                // 调试器按住时只放行正在单步的那一条（单步途中新生出来的线程也按住），理由同上。
                // 作品暂停时只走用户点击出来的线程（runtime._step 的暂停分支设这个标记）。
                if (this.pausedClickOnly && !activeThread.stackClick) {
                    activeThread.warpTimer = null;
                    continue;
                }
                if (dbg.holding && activeThread !== dbg.freeThread) {
                    activeThread.warpTimer = null;
                    continue;
                }
                // 同一轮场景时钟固定。正数等待只在到期后恢复，保留零秒等待的让步行为。
                if (activeThread.sleepDuration > 0 && activeThread.timer &&
                    runtime.currentMSecsFor(activeThread) - activeThread.timer.startTime < activeThread.sleepDuration) {
                    if (canSleep && activeThread.status === Thread.STATUS_RUNNING && !activeThread.isKilled) {
                        waiting++;
                        deadline = Math.min(deadline, activeThread.timer.startTime + activeThread.sleepDuration);
                    }
                    activeThread.warpTimer = null;
                    continue;
                }
                const entry = activeThread.loopBody || activeThread.generator;
                const kernel = entry && entry.batch;
                if (kernel && !dbg.holding && !this.pausedClickOnly && !probe.level &&
                    runtime.profiler === null && (!scenes || !scenes.pausedSceneIds()) &&
                    this.stepThread === Sequencer.prototype.stepThread) {
                    // 和上一帧是同一批、什么都没变过：不用再逐条看
                    let end = kernel.resume ? kernel.resume(threads, i, runtime) : i;
                    const known = end > i;
                    if (!known && kernel.begin) kernel.begin();
                    while (!known && end < threads.length) {
                        const t = threads[end];
                        const fn = t.loopBody || t.generator;
                        if (!fn || fn.batch !== kernel || t.status !== Thread.STATUS_RUNNING ||
                            !t.isCompiled || t.isKilled || t.warpOverruns || t.warpTimer || t.executing ||
                            (kernel.accept && !kernel.accept(t, fn.slots, runtime))) break;
                        end++;
                    }
                    if (end - i >= 4) {
                        if (batch.length) this._settleBatch(lastRaw);
                        if (collectGlow && !ranFirstTick) {
                            // 同一批线程、同样几个角色，上一帧挑出来的还是这些
                            const old = known && kernel.glowing;
                            const lit = old && old.targets.length === glowTargets.length && old.targets.every((g, k) => g === glowTargets[k]) ?
                                old.threads : threads.slice(i + 1, end).filter(t => glowTargets.includes(t.target));
                            kernel.glowing = {targets: glowTargets.slice(), threads: lit};
                            for (const t of lit) glow.threads.push(t);
                        }
                        kernel.run(threads, i, end);
                        lastRaw = this.timer.rawElapsed();
                        this.batchedSteps += end - i;
                        if (kernel.once) {
                            for (let j = i; j < end; j++) this.retireThread(threads[j]);
                            stoppedThread = true;
                        } else {
                            numActiveThreads += end - i;
                        }
                        i = end - 1;
                        continue;
                    }
                }
                if (activeThread.status === Thread.STATUS_YIELD_TICK &&
                    !ranFirstTick) {
                    // Clear single-tick yield from the last call of `stepThreads`.
                    activeThread.status = Thread.STATUS_RUNNING;
                }
                if (activeThread.status === Thread.STATUS_RUNNING ||
                    activeThread.status === Thread.STATUS_YIELD) {
                    // Normal-mode thread: step.
                    if (this.runtime.profiler !== null) {
                        if (stepThreadProfilerId === -1) {
                            stepThreadProfilerId = this.runtime.profiler.idByName(stepThreadProfilerFrame);
                        }

                        // Increment the number of times stepThread is called.
                        this.runtime.profiler.increment(stepThreadProfilerId);
                    }
                    // 解释器 primitive 和 target.js 的变量查找链都在执行期读舞台，
                    // 所以这条线程要在自己场景的上下文里走。异常也要把上下文清干净。
                    const sceneCtx = scenes && scenes.enterThreadContext(activeThread);
                    // 编译产物的 wait 直接读 runtime.currentMSecs（jsexecute.js 在编译器目录里，
                    // 本轮一行都不能改），所以在这里把这条线程的场景时钟顶上去，走完放回来。
                    // 解释器那条路走 block-utility 的 nowObj → currentMSecsFor，算出来是同一个数。
                    // 从来没有场景被暂停过时 pausedClock 恒为 false，这里只多一次布尔比较。
                    const shiftClock = scenes !== null && scenes.pausedClock;
                    const projectMSecs = runtime.currentMSecs;
                    if (shiftClock) runtime.currentMSecs = runtime.currentMSecsFor(activeThread);
                    // 探针：这条线程这一轮花了多久、跑了几块。关着时只多一次判断。
                    const probing = probe.level > 0;
                    const probeT0 = probing ? Probe.now() : 0;
                    const probeSteps0 = probe.stepCount;
                    // 有超时记录（含已失控）的线程逐条计时，其余按批计时，见 _settleBatch。
                    const precise = activeThread.warpOverruns > 0;
                    // 失控的「不刷新屏幕」线程：计时器读数放大，500ms 的判断 40ms 就到
                    const runaway = activeThread.warpOverruns >= Sequencer.WARP_RUNAWAY_TICKS;
                    const scale = runaway ? Sequencer.WARP_TIME / Sequencer.WARP_RUNAWAY_BUDGET : 1;
                    if (precise && batch.length > 0) lastRaw = this._settleBatch(lastRaw);
                    this.timer.scale = scale;
                    try {
                        this.stepThread(activeThread);
                        if (precise) {
                            const raw = this.timer.rawElapsed();
                            this._noteWarpOverrun(activeThread, (raw - lastRaw) * scale);
                            lastRaw = raw;
                        } else {
                            batch.push(activeThread);
                            if (batch.length >= Sequencer.TIMING_BATCH) lastRaw = this._settleBatch(lastRaw);
                        }
                        activeThread.warpTimer = null;
                    } catch (e) {
                        const listeners = this.threadErrorListeners;
                        if (listeners !== null) {
                            for (let l = 0; l < listeners.length; l++) {
                                try {
                                    listeners[l](activeThread, e);
                                } catch (ignored) {
                                    // 诊断监听器自己出错不能改变线程的结局
                                }
                            }
                        }
                        throw e;
                    } finally {
                        this.timer.scale = 1;
                        if (shiftClock) runtime.currentMSecs = projectMSecs;
                        if (scenes) scenes.exitThreadContext(sceneCtx);
                        if (probing) {
                            probe.threadStep(activeThread, Probe.now() - probeT0, probe.stepCount - probeSteps0);
                        }
                    }
                }
                if (activeThread.status === Thread.STATUS_RUNNING && !(activeThread.sleepDuration > 0)) {
                    numActiveThreads++;
                }
                // Check if the thread completed while it just stepped to make
                // sure we remove it before the next iteration of all threads.
                if (activeThread.status === Thread.STATUS_DONE ||
                    (!activeThread.isCompiled && activeThread.stack.length === 0)) {
                    // Finished with this thread.
                    stoppedThread = true;
                }
            }
            if (!skip) {
                if (canSleep && waiting === threads.length && !stoppedThread) {
                    this._sleepUntil = Math.floor(deadline);
                    this._sleepList = threads;
                    this._sleepLength = threads.length;
                    this._sleepVersion = runtime._threadsVersion;
                } else {
                    this._sleepList = null;
                }
            }
            if (batch.length > 0) this._settleBatch(lastRaw);
            // We successfully ticked once. Prevents running STATUS_YIELD_TICK
            // threads on the next tick.
            ranFirstTick = true;
            passes++;
            if (passes === 1) glowVersion = runtime._threadsVersion;

            if (this.runtime.profiler !== null) {
                this.runtime.profiler.stop();
            }

            // Filter inactive threads from `this.runtime.threads`.
            if (stoppedThread) {
                const oldLength = this.runtime.threads.length;
                let nextActiveThread = 0;
                for (let i = 0; i < this.runtime.threads.length; i++) {
                    const thread = this.runtime.threads[i];
                    if (thread.status !== Thread.STATUS_DONE &&
                        (thread.isCompiled || thread.stack.length !== 0)) {
                        thread._ti = nextActiveThread;
                        this.runtime.threads[nextActiveThread] = thread;
                        nextActiveThread++;
                    } else {
                        thread._ti = -1;
                        this.runtime._unlistThread(thread);
                        if (!thread.stackClick && !thread.updateMonitor) {
                            this.runtime._clearLiveThread(thread, false);
                        }
                        thread.releaseCompiledInstance();
                        doneThreads.push(thread);
                    }
                }
                this.runtime.threads.length = nextActiveThread;
                this.runtime._noteThreadsCompacted(oldLength);
            }
        }

        this.activeThread = null;
        this.lastPasses = passes;
        if (collectGlow) {
            glow.valid = true;
            glow.version = glowVersion;
            glow.targets = glowTargets;
        }

        return doneThreads;
    }

    /**
     * 记一笔这条线程这一轮跑了多久（按放大后的读数）。连续把 WARP_TIME 用满
     * WARP_RUNAWAY_TICKS 轮就标成失控，之后每轮只给 WARP_RUNAWAY_BUDGET；哪一轮没用满
     * （过程跑完了）就恢复。
     * @param {!Thread} thread 线程
     * @param {number} took 这一轮用了多久（放大后的毫秒）
     */
    /**
     * 给攒下的一批线程结账：读一次时钟，这一批一共用了多久。
     * @param {number} lastRaw 这一批开始时的时钟读数
     * @returns {number} 现在的时钟读数，作为下一段的起点
     */
    _settleBatch (lastRaw) {
        const raw = this.timer.rawElapsed();
        const batch = this._batch;
        // 一批加起来都没到门槛，就没有谁一个人到了；这些线程本来就没有超时记录，什么都不用记。
        // 到了就不知道是谁：整批各记一次。真跑满的那条下一帧逐条计时、记到第二次就算失控，和逐条
        // 计时时一样是第二轮；被连带的那几条下一帧逐条计时没用满，记录就清掉（_noteWarpOverrun）。
        if (raw - lastRaw >= Sequencer.WARP_TIME * 0.8) {
            for (let i = 0; i < batch.length; i++) batch[i].warpOverruns = 1;
        }
        batch.length = 0;
        return raw;
    }

    _noteWarpOverrun (thread, took) {
        if (took >= Sequencer.WARP_TIME * 0.8) {
            thread.warpOverruns = (thread.warpOverruns || 0) + 1;
            if (thread.warpOverruns === Sequencer.WARP_RUNAWAY_TICKS) {
                this.runtime.emit('WARP_RUNAWAY', {
                    threadId: thread.getId(),
                    targetId: thread.target ? thread.target.id : null,
                    topBlock: thread.topBlock,
                    blockId: thread.peekStack()
                });
            }
        } else if (thread.warpOverruns) {
            thread.warpOverruns = 0;
        }
    }

    /**
     * Step the requested thread for as long as necessary.
     * @param {!Thread} thread Thread object to step.
     */
    stepThread (thread) {
        if (thread.isCompiled) {
            compilerExecute(thread);
            return;
        }

        let currentBlockId = thread.peekStack();
        if (!currentBlockId) {
            // A "null block" - empty branch.
            thread.popStack();

            // Did the null follow a hat block?
            if (thread.stack.length === 0) {
                thread.status = Thread.STATUS_DONE;
                return;
            }
        }
        // Save the current block ID to notice if we did control flow.
        while ((currentBlockId = thread.peekStack())) {
            let isWarpMode = thread.peekStackFrame().warpMode;
            if (isWarpMode && !thread.warpTimer) {
                // Initialize warp-mode timer if it hasn't been already.
                // This will start counting the thread toward `Sequencer.WARP_TIME`.
                thread.warpTimer = new ScaledTimer();
                thread.warpTimer.scale = this.timer.scale;
                thread.warpTimer.start();
            }
            // Execute the current block.
            if (this.runtime.profiler !== null) {
                if (executeProfilerId === -1) {
                    executeProfilerId = this.runtime.profiler.idByName(executeProfilerFrame);
                }

                // Increment the number of times execute is called.
                this.runtime.profiler.increment(executeProfilerId);
            }
            // 断点 / 单步：执行这一块之前问一句要不要停。没断点时 armed 为假。
            if (this.runtime.debugger.armed && this.runtime.debugger.shouldPause(thread, currentBlockId)) {
                return;
            }
            this.runtime.probe.stepCount++;
            const stackDepth = thread.stack.length;
            if (thread.target === null) {
                this.retireThread(thread);
            } else {
                execute(this, thread);
            }
            thread.blockGlowInFrame = currentBlockId;
            // If the thread has yielded or is waiting, yield to other threads.
            if (thread.status === Thread.STATUS_YIELD) {
                // Mark as running for next iteration.
                thread.status = Thread.STATUS_RUNNING;
                // In warp mode, yielded blocks are re-executed immediately.
                if (isWarpMode &&
                    thread.warpTimer.timeElapsed() <= Sequencer.WARP_TIME) {
                    continue;
                }
                return;
            } else if (thread.status === Thread.STATUS_PROMISE_WAIT) {
                // A promise was returned by the primitive. Yield the thread
                // until the promise resolves. Promise resolution should reset
                // thread.status to Thread.STATUS_RUNNING.
                return;
            } else if (thread.status === Thread.STATUS_YIELD_TICK) {
                // stepThreads will reset the thread to Thread.STATUS_RUNNING
                return;
            } else if (thread.status === Thread.STATUS_DONE) {
                // Nothing more to execute.
                return;
            }
            // If no control flow has happened, switch to next block.
            // 栈深也要比：C 型自制积木的身体可以正好从这一块开始（递归的定义里把「执行 (身体)」
            // 本身当身体交下去），那时压进去的积木 id 和刚执行完的一样，只看 id 会当成什么都没发生。
            if (thread.peekStack() === currentBlockId && thread.stack.length === stackDepth &&
                !thread.peekStackFrame().waitingReporter) {
                thread.goToNextBlock();
            }
            // If no next block has been found at this point, look on the stack.
            while (!thread.peekStack()) {
                thread.popStack();

                if (thread.stack.length === 0) {
                    // No more stack to run!
                    thread.status = Thread.STATUS_DONE;
                    return;
                }

                const stackFrame = thread.peekStackFrame();
                isWarpMode = stackFrame.warpMode;

                if (stackFrame.waitingReporter) {
                    // 这一层在等一个值（带返回值的自制积木、重新计算的参数），值刚交上来：回去接着算这块积木。
                    // 要排在 isLoop 前面 —— 循环积木的条件里正好在等的话，按循环处理会先让出一帧，
                    // 「重复执行直到 <自制积木>」每一圈就多停一帧，和编译模式不一样。
                    continue;
                }
                if (stackFrame.isLoop) {
                    // The current level of the stack is marked as a loop.
                    // Return to yield for the frame/tick in general.
                    // Unless we're in warp mode - then only return if the
                    // warp timer is up.
                    if (!isWarpMode ||
                        thread.warpTimer.timeElapsed() > Sequencer.WARP_TIME) {
                        // Don't do anything to the stack, since loops need
                        // to be re-executed.
                        return;
                    }
                    // Don't go to the next block for this level of the stack,
                    // since loops need to be re-executed.
                    continue;

                }
                // Get next block of existing block on the stack.
                thread.goToNextBlock();
            }
        }
    }

    /**
     * Step a thread into a block's branch.
     * @param {!Thread} thread Thread object to step to branch.
     * @param {number} branchNum Which branch to step to (i.e., 1, 2).
     * @param {boolean} isLoop Whether this block is a loop.
     */
    stepToBranch (thread, branchNum, isLoop) {
        if (!branchNum) {
            branchNum = 1;
        }
        const currentBlockId = thread.peekStack();
        const globalTarget = thread.getCurrentGlobalTarget();
        const branchTarget = globalTarget || thread.target;
        const branchId = branchTarget.blocks.getBranch(
            currentBlockId,
            branchNum
        );
        thread.peekStackFrame().isLoop = isLoop;
        if (branchId) {
            // Push branch ID to the thread's stack.
            if (globalTarget) {
                thread.pushStack(branchId, globalTarget);
            } else {
                thread.pushStack(branchId);
            }

        } else {
            thread.pushStack(null);
        }
    }

    /**
     * 跑一段住在别的容器里的积木：自制 C 型积木的身体。
     *
     * 身体是**写在调用处**的，所以它的积木属于调用处那个角色的容器 —— 定义在模块里的
     * 全局 C 型积木尤其明显，那时定义和身体根本不在同一个角色身上。把容器随这一帧压
     * 进去，身体往下走每一块时 `reuseStackForNextBlock` 会一直带着它。
     *
     * 当前这一块（`执行 (身体)`）的栈帧留在原地，身体压在它上面 —— 和内置 C 型积木
     * 进入自己的分支一模一样，所以身体跑完自然回到定义里的下一块。
     * @param {!Thread} thread 当前线程。
     * @param {?string} blockId 身体的第一块积木；C 口是空的时候是 null。
     * @param {!Target} target 身体住在谁的容器里。
     */
    stepToBlockIn (thread, blockId, target) {
        thread.peekStackFrame().isLoop = false;
        if (blockId) {
            thread.pushStack(blockId, target);
        } else {
            thread.pushStack(null);
        }
    }

    /**
     * Step a procedure.
     * @param {!Thread} thread Thread object to step to procedure.
     * @param {!string} procedureCode Procedure code of procedure to step to.
     * @param {!Target} Target CCW: for globalProcedure.
     */
    stepToProcedure (thread, procedureCode, globalTarget) {
        let target = thread.target;
        if (globalTarget) {
            target = globalTarget;
        }

        const definition = target.blocks.getProcedureDefinition(procedureCode);

        if (!definition) {
            return;
        }
        // Check if the call is recursive.
        // If so, set the thread to yield after pushing.
        const isRecursive = thread.isRecursiveCall(procedureCode);
        // To step to a procedure, we put its definition on the stack.
        // Execution for the thread will proceed through the definition hat
        // and on to the main definition of the procedure.
        // When that set of blocks finishes executing, it will be popped
        // from the stack by the sequencer, returning control to the caller.
        // CCW: pass target of procedure definition when procedure is global
        // target will maintain in stackframe to make sure get definition to execute
        if (globalTarget) {
            thread.pushStack(definition, target);
        } else {
            thread.pushStack(definition);
        }

        // In known warp-mode threads, only yield when time is up.
        if (thread.peekStackFrame().warpMode &&
            thread.warpTimer.timeElapsed() > Sequencer.WARP_TIME) {
            thread.status = Thread.STATUS_YIELD;
        } else {
            // Look for warp-mode flag on definition, and set the thread
            // to warp-mode if needed.
            const definitionBlock = target.blocks.getBlock(definition);
            const innerBlock = target.blocks.getBlock(
                definitionBlock.inputs.custom_block.block);
            let doWarp = false;
            if (innerBlock && innerBlock.mutation) {
                const warp = innerBlock.mutation.warp;
                if (typeof warp === 'boolean') {
                    doWarp = warp;
                } else if (typeof warp === 'string') {
                    doWarp = JSON.parse(warp);
                }
            }
            if (doWarp) {
                thread.peekStackFrame().warpMode = true;
            } else if (isRecursive) {
                // In normal-mode threads, yield any time we have a recursive call.
                thread.status = Thread.STATUS_YIELD;
            }
        }
    }

    /**
     * Retire a thread in the middle, without considering further blocks.
     * @param {!Thread} thread Thread object to retire.
     */
    retireThread (thread) {
        this._sleepList = null;
        this.runtime._motionEpoch++;
        // 编译线程只用首帧，清空现有栈即可，归还帧要等当前调用真正退出。
        if (thread.isCompiled) thread.stack.length = 0;
        else thread.stack = [];
        thread.requestScriptGlowInFrame = false;
        thread.status = Thread.STATUS_DONE;
        if (thread.isCompiled) {
            thread.procedures = null;
            thread.generator = null;
            thread.loopBody = null;
        }
    }
}

module.exports = Sequencer;
