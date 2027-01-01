/**
 * @fileoverview 调试器：断点、暂停、单步、数据断点。
 *
 * 只做「停下来」和「问要不要停」，看栈看变量是面板的事。没有断点时 `armed` 为假，
 * 解释器每块执行前多的只是一次布尔判断。
 *
 * 暂停的语义：
 *  - 「全部暂停」（默认）：整个作品定住（runtime.setPaused），画面还画、脚本不动。
 *  - 「单步」：临时放开 runtime 的暂停，把其它线程按住（debugPaused），只让这一条走到
 *    下一块（into）/ 走出当前过程调用的那一块（over）/ 回到上一层（out），到了再停住。
 *
 * 断点、单步都需要解释器：编译产物里看不到块。切模式由编辑器那边负责（设第一个
 * 断点时切解释器），这里只在遇到编译线程时发一个提醒事件。
 */

const Thread = require('./thread');

class Debugger {
    /**
     * @param {Runtime} runtime 所属运行时
     */
    constructor (runtime) {
        this.runtime = runtime;
        /** 有没有任何断点 / 单步请求 / 数据断点：假的时候热路径不进来 */
        this.armed = false;
        /** 按住所有线程（暂停中 / 单步中）：sequencer 只在这为真时多看一眼 */
        this.holding = false;
        /** 按住期间唯一放行的线程（单步的那条）；null 就是全按住 */
        this.freeThread = null;
        /** blockId → 断点 */
        this.breakpoints = new Map();
        /** 正被暂停的线程 */
        this.pausedThreads = new Set();
        /** 单步请求：{thread, kind, depth} */
        this.stepRequest = null;
        /** 暂停时的现场（面板拿去画） */
        this.pausedAt = null;
        /** 数据断点：variableId → {target, variable, condition, descriptor} */
        this.dataBreakpoints = new Map();
        /** 事件断点：'broadcast:名字' | 'clone' | 'key' → true */
        this.eventBreakpoints = new Set();
        /** 扩展报错 / Promise 拒绝时暂停 */
        this.breakOnError = false;
        /** 命中日志 */
        this._logSeq = 0;
    }

    /* ---- 断点表 -------------------------------------------------------- */

    /**
     * 设 / 改一个断点。
     * @param {string} blockId 块 id
     * @param {object} [opts] 选项
     * @param {string} [opts.condition] 条件表达式（面板已解析成函数时传 conditionFn）
     * @param {function(Thread):boolean} [opts.conditionFn] 条件
     * @param {number} [opts.hitCount] 第 N 次命中才停（每 N 次）
     * @param {string} [opts.log] 日志点模板；有它就不停只打印
     * @param {boolean} [opts.enabled] 是否启用
     */
    setBreakpoint (blockId, opts = {}) {
        const old = this.breakpoints.get(blockId);
        const bp = {
            blockId,
            condition: opts.condition || (old && old.condition) || '',
            conditionFn: opts.conditionFn || (old && old.conditionFn) || null,
            hitCount: opts.hitCount || (old && old.hitCount) || 0,
            log: opts.log === void 0 ? (old && old.log) || '' : opts.log,
            enabled: opts.enabled === void 0 ? (old ? old.enabled : true) : !!opts.enabled,
            hits: old ? old.hits : 0
        };
        this.breakpoints.set(blockId, bp);
        this._rearm();
        this.runtime.emit('DEBUGGER_BREAKPOINTS_CHANGED', this.listBreakpoints());
        return bp;
    }

    removeBreakpoint (blockId) {
        if (this.breakpoints.delete(blockId)) {
            this._rearm();
            this.runtime.emit('DEBUGGER_BREAKPOINTS_CHANGED', this.listBreakpoints());
        }
    }

    toggleBreakpoint (blockId) {
        if (this.breakpoints.has(blockId)) {
            this.removeBreakpoint(blockId);
            return false;
        }
        this.setBreakpoint(blockId);
        return true;
    }

    clearBreakpoints () {
        this.breakpoints.clear();
        for (const id of [...this.dataBreakpoints.keys()]) {
            this.removeDataBreakpoint(id);
        }
        this.eventBreakpoints.clear();
        this._rearm();
        this.runtime.emit('DEBUGGER_BREAKPOINTS_CHANGED', this.listBreakpoints());
    }

    listBreakpoints () {
        return [...this.breakpoints.values()].map(bp => ({
            blockId: bp.blockId,
            condition: bp.condition,
            hitCount: bp.hitCount,
            log: bp.log,
            enabled: bp.enabled,
            hits: bp.hits
        }));
    }

    _rearm () {
        this.armed = this.breakpoints.size > 0 || this.stepRequest !== null ||
            this.dataBreakpoints.size > 0 || this.eventBreakpoints.size > 0 || this.breakOnError;
    }

    /* ---- 热路径：要不要停 ---------------------------------------------- */

    /**
     * sequencer 每执行一块前问一次。只在 armed 时被调。
     * @param {Thread} thread 线程
     * @param {string} blockId 马上要执行的块
     * @returns {boolean} 要停
     */
    shouldPause (thread, blockId) {
        /*
         * 刚从这块前面继续：这块还没执行，断点还挂在它上面，不放过一次就会原地再停
         * 一遍，永远走不出去。走到别的块了再把记号清掉（同一块在循环里下一圈会先经过
         * 循环块，所以下一圈照样能停）。
         */
        const from = thread.debugResumeFrom;
        if (from !== void 0) {
            if (blockId === from) {
                return false;
            }
            thread.debugResumeFrom = void 0;
        }
        const step = this.stepRequest;
        if (step !== null && step.thread === thread) {
            // 暂停是停在「这块之前」，单步要先把这块放过去，停在下一块。
            if (!step.passed && blockId === step.from) {
                step.passed = true;
                return false;
            }
            const depth = thread.stack.length;
            let stop = false;
            if (step.kind === 'into') {
                stop = true;
            } else if (step.kind === 'over') {
                stop = depth <= step.depth;
            } else if (step.kind === 'out') {
                stop = depth < step.depth;
            }
            if (stop) {
                this.stepRequest = null;
                this._rearm();
                this.pauseAt(thread, blockId, {reason: 'step'});
                return true;
            }
        }
        const bp = this.breakpoints.get(blockId);
        if (bp === void 0 || !bp.enabled) {
            return false;
        }
        bp.hits++;
        if (bp.conditionFn) {
            let ok = false;
            try {
                ok = !!bp.conditionFn(thread, thread.target);
            } catch (e) {
                this.runtime.emit('DEBUGGER_LOG', {
                    seq: this._logSeq++,
                    kind: 'error',
                    blockId,
                    threadId: thread.getId(),
                    targetId: thread.target ? thread.target.id : null,
                    text: `断点条件出错：${e && e.message ? e.message : e}`,
                    frame: this.runtime.probe.frame
                });
            }
            if (!ok) {
                return false;
            }
        }
        if (bp.hitCount > 0 && (bp.hits % bp.hitCount) !== 0) {
            return false;
        }
        if (bp.log) {
            this.runtime.emit('DEBUGGER_LOG', {
                seq: this._logSeq++,
                kind: 'log',
                blockId,
                threadId: thread.getId(),
                targetId: thread.target ? thread.target.id : null,
                text: this._renderLog(bp.log, thread),
                frame: this.runtime.probe.frame,
                hits: bp.hits
            });
            return false;
        }
        this.pauseAt(thread, blockId, {reason: 'breakpoint', hits: bp.hits});
        return true;
    }

    /**
     * 日志点模板：`{变量名}` 换成当前值，先找角色的再找舞台的。
     * @param {string} template 模板
     * @param {Thread} thread 线程
     * @returns {string} 文本
     */
    _renderLog (template, thread) {
        return template.replace(/\{([^}]+)\}/g, (_, name) => {
            const v = this.lookupVariable(thread.target, name.trim());
            if (v === void 0) {
                return `{${name}}`;
            }
            return Array.isArray(v) ? `[${v.length} 项]` : String(v);
        });
    }

    /**
     * 按名字找变量值：角色自己的 → 舞台的。
     * @param {Target} target 角色
     * @param {string} name 变量名
     * @returns {*} 值；找不到 undefined
     */
    lookupVariable (target, name) {
        const find = t => {
            if (!t) return void 0;
            for (const id in t.variables) {
                if (Object.prototype.hasOwnProperty.call(t.variables, id) && t.variables[id].name === name) {
                    return t.variables[id].value;
                }
            }
            return void 0;
        };
        const own = find(target);
        if (own !== void 0) return own;
        const stage = this.runtime.getTargetForStage();
        return stage === target ? void 0 : find(stage);
    }

    /* ---- 停 / 走 -------------------------------------------------------- */

    /**
     * 把一条线程停在某块前面。
     * @param {Thread} thread 线程
     * @param {string} blockId 块
     * @param {object} extra 附加信息
     */
    pauseAt (thread, blockId, extra) {
        thread.debugPaused = true;
        thread.debugPausedBlock = blockId;
        // 变量断点 / 事件断点是在块执行到一半时停的，效果已经发生；继续时要跳过这块，
        // 不然它会整个重跑一遍（再发一次广播、再改一次变量、再停一次）
        const reason = extra && extra.reason;
        thread.debugPausedMid = reason === 'data' || reason === 'event';
        thread.status = Thread.STATUS_YIELD_TICK;
        this.pausedThreads.add(thread);
        this.holding = true;
        this.freeThread = null;
        // 其它线程一起按住，画面定住：下一帧 _step 直接不进
        this.runtime.setPaused(true);
        this.pausedAt = Object.assign({
            threadId: thread.getId(),
            targetId: thread.target ? thread.target.id : null,
            blockId,
            frame: this.runtime.probe.frame,
            stack: this.describeStack(thread)
        }, extra || {});
        this.runtime.emit('DEBUGGER_PAUSED', this.pausedAt);
    }

    /**
     * 继续：放开所有线程和作品。
     */
    resume () {
        for (const t of this.pausedThreads) {
            t.debugPaused = false;
            if (t.status === Thread.STATUS_YIELD_TICK) {
                t.status = Thread.STATUS_RUNNING;
            }
            if (t.debugPausedMid) {
                t.debugPausedMid = false;
                if (t.peekStack() === t.debugPausedBlock) {
                    t.goToNextBlock();
                }
            } else {
                t.debugResumeFrom = t.debugPausedBlock;
            }
        }
        this.pausedThreads.clear();
        for (const t of this.runtime.threads) {
            if (t.debugPaused) {
                t.debugPaused = false;
            }
        }
        this.holding = false;
        this.freeThread = null;
        this.stepRequest = null;
        this.pausedAt = null;
        this._rearm();
        this.runtime.setPaused(false);
        this.runtime.emit('DEBUGGER_RESUMED');
    }

    /**
     * 单步。
     * @param {'into'|'over'|'out'} kind 走一块 / 跳过过程 / 跳出过程
     */
    step (kind) {
        const at = this.pausedAt;
        if (!at) {
            return;
        }
        const thread = [...this.pausedThreads].find(t => t.getId() === at.threadId) || [...this.pausedThreads][0];
        if (!thread) {
            return;
        }
        // 只放这一条：其它线程全按住
        for (const t of this.runtime.threads) {
            t.debugPaused = t !== thread;
        }
        thread.debugPaused = false;
        if (thread.status === Thread.STATUS_YIELD_TICK) {
            thread.status = Thread.STATUS_RUNNING;
        }
        this.pausedThreads.delete(thread);
        this.stepRequest = {thread, kind, depth: thread.stack.length, from: at.blockId, passed: false};
        this.holding = true;
        this.freeThread = thread;
        this._rearm();
        this.pausedAt = null;
        this.runtime.emit('DEBUGGER_STEPPING', {threadId: thread.getId(), kind});
        this.runtime.setPaused(false);
    }

    /**
     * 让某条线程暂停（不等断点）。
     * @param {Thread} thread 线程
     */
    pauseThread (thread) {
        this.pauseAt(thread, thread.peekStack(), {reason: 'manual'});
    }

    /** 立刻暂停整个作品，停在第一条正在跑的线程上。 */
    pauseAll () {
        const thread = this.runtime.threads.find(t => t.status === Thread.STATUS_RUNNING && !t.updateMonitor) ||
            this.runtime.threads[0];
        if (thread) {
            this.pauseAt(thread, thread.peekStack(), {reason: 'manual'});
        } else {
            this.runtime.setPaused(true);
            this.runtime.emit('DEBUGGER_PAUSED', {threadId: null, targetId: null, blockId: null, stack: [], reason: 'manual', frame: this.runtime.probe.frame});
        }
    }

    /* ---- 现场 ------------------------------------------------------------ */

    /**
     * 一条线程的调用栈，给面板画。栈底在前。
     * @param {Thread} thread 线程
     * @returns {Array<{blockId: string, opcode: string, proccode: string|null}>} 栈
     */
    describeStack (thread) {
        const container = thread.blockContainer;
        const frames = [];
        for (let i = 0; i < thread.stack.length; i++) {
            const id = thread.stack[i];
            const block = container ? container.getBlock(id) : null;
            let proccode = null;
            if (block && block.opcode === 'procedures_call' && block.mutation) {
                proccode = block.mutation.proccode || null;
            }
            frames.push({blockId: id, opcode: block ? block.opcode : '?', proccode});
        }
        return frames;
    }

    /**
     * 所有线程的概况。
     * @returns {Array<object>} 线程列表
     */
    describeThreads () {
        return this.runtime.threads.map(t => ({
            id: t.getId(),
            targetId: t.target ? t.target.id : null,
            targetName: t.target ? t.target.getName() : '',
            topBlock: t.topBlock,
            status: t.status,
            paused: !!t.debugPaused,
            compiled: !!t.isCompiled,
            depth: t.stack.length,
            current: t.peekStack()
        }));
    }

    /* ---- 数据断点 -------------------------------------------------------- */

    /**
     * 变量被改时暂停。
     * @param {Target} target 变量所属
     * @param {string} variableId 变量 id
     * @param {function(*, *):boolean} [condition] (新值, 旧值) → 要不要停
     */
    setDataBreakpoint (target, variableId, condition) {
        const variable = target.variables[variableId];
        if (!variable || this.dataBreakpoints.has(variableId)) {
            return;
        }
        // Reserve the id before rebuilding numeric-variable mode: the analysis
        // must leave this variable in plain mode so compiled writes still reach
        // the value setter installed below.
        this.dataBreakpoints.set(variableId, null);
        try {
            require('../compiler/numeric-variables').update(this.runtime);
        } catch (error) {
            this.dataBreakpoints.delete(variableId);
            throw error;
        }
        const descriptor = Object.getOwnPropertyDescriptor(variable, 'value');
        let value = variable.value;
        const self = this;
        Object.defineProperty(variable, 'value', {
            configurable: true,
            enumerable: true,
            get () {
                return value;
            },
            set (next) {
                const prev = value;
                value = next;
                if (self.runtime._paused) {
                    return;
                }
                if (condition && !condition(next, prev)) {
                    return;
                }
                const thread = self.runtime.sequencer.activeThread;
                if (thread && thread.debugResumeFrom !== void 0 && thread.debugResumeFrom === thread.peekStack()) {
                    return;
                }
                if (thread) {
                    self.pauseAt(thread, thread.peekStack(), {
                        reason: 'data', variableId, variableName: variable.name, prev, next
                    });
                }
            }
        });
        this.dataBreakpoints.set(variableId, {target, variable, condition, descriptor});
        this._rearm();
        this.runtime.emit('DEBUGGER_BREAKPOINTS_CHANGED', this.listBreakpoints());
    }

    removeDataBreakpoint (variableId) {
        const entry = this.dataBreakpoints.get(variableId);
        if (!entry) {
            return;
        }
        const current = entry.variable.value;
        delete entry.variable.value;
        entry.variable.value = current;
        this.dataBreakpoints.delete(variableId);
        // Let numeric-only variables return to slot mode now that nothing is
        // observing their `value` setter. Existing compiled scripts stay valid
        // because the restored accessor reads the same slot.
        require('../compiler/numeric-variables').update(this.runtime);
        this._rearm();
        this.runtime.emit('DEBUGGER_BREAKPOINTS_CHANGED', this.listBreakpoints());
    }

    /* ---- 事件断点 -------------------------------------------------------- */

    /**
     * runtime 在广播 / 克隆 / 按键时问一句。
     * @param {string} key 'broadcast:名字' | 'clone' | 'key'
     * @param {Thread|null} thread 发起的线程
     */
    eventHappened (key, thread) {
        if (!this.eventBreakpoints.has(key)) {
            return;
        }
        const t = thread || this.runtime.sequencer.activeThread;
        if (t && !(t.debugResumeFrom !== void 0 && t.debugResumeFrom === t.peekStack())) {
            this.pauseAt(t, t.peekStack(), {reason: 'event', event: key});
        }
    }

    setEventBreakpoint (key, on) {
        if (on) {
            this.eventBreakpoints.add(key);
        } else {
            this.eventBreakpoints.delete(key);
        }
        this._rearm();
        this.runtime.emit('DEBUGGER_BREAKPOINTS_CHANGED', this.listBreakpoints());
    }
}

module.exports = Debugger;
