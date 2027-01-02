const Cast = require('../util/cast');
const {
    ifConditionCount,
    ifConditionName,
    ifBranchNumber,
    ifHasElse,
    switchCaseCount,
    switchCaseName,
    switchBranchNumber,
    SWITCH_DEFAULT_BRANCH
} = require('../util/extensible-blocks.js');

class Scratch3ControlBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;

        /**
         * The "counter" block value. For compatibility with 2.0.
         * @type {number}
         */
        this._counter = 0; // used by compiler

        this.runtime.on('RUNTIME_DISPOSED', this.clearCounter.bind(this));
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        return {
            control_repeat: this.repeat,
            control_repeat_until: this.repeatUntil,
            control_while: this.repeatWhile,
            control_for_each: this.forEach,
            control_forever: this.forever,
            control_wait: this.wait,
            control_waitframes: this.waitFrames,
            control_setclonelayer: this.setCloneLayer,
            control_wait_until: this.waitUntil,
            control_if: this.if,
            control_if_else: this.ifElse,
            control_switch: this.switch,
            control_stop: this.stop,
            control_create_clone_of: this.createClone,
            control_delete_this_clone: this.deleteClone,
            control_get_counter: this.getCounter,
            control_incr_counter: this.incrCounter,
            control_clear_counter: this.clearCounter,
            control_all_at_once: this.allAtOnce,
            control_isclone: this.isClone,
            control_target_id: this.targetId,
            control_break: this.breakLoop,
            control_continue: this.continueLoop,
            control_warp: this.warp
        };
    }

    getMonitored () {
        return {
            control_isclone: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_isclone`
            }
        };
    }

    isClone (args, util) {
        return !util.target.isOriginal;
    }

    targetId (args, util) {
        return util.target.id;
    }

    /**
     * 跳出循环。规则见 Thread.exitLoop：只认语法上包住它的最内层循环，碰到自制积木的
     * 边界就停，找不到就什么都不做。编译器那边是 `break` 到循环的标签。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    breakLoop (args, util) {
        util.thread.exitLoop(false);
    }

    /**
     * 跳过本次循环：回到循环头，和循环体自然跑完一样让出一次（非加速模式下）。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    continueLoop (args, util) {
        util.thread.exitLoop(true);
    }

    /**
     * 瞬时执行：身体按勾了「运行时不刷新屏幕」的自制积木那样跑。
     *
     * 开关就是分支那一层栈帧的 warpMode：身体里再压的帧都继承它，身体跑完这一帧被弹掉，
     * 外面自然回到原来的样子。和自制积木一样受 warp 计时器管，跑满 500ms 照样让出一次。
     * 编译器那边是 jsgen 的 `control.warp`。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    warp (args, util) {
        util.startBranch(1, false);
        util.thread.peekStackFrame().warpMode = true;
    }

    getHats () {
        return {
            control_start_as_clone: {
                restartExistingThreads: false
            }
        };
    }

    repeat (args, util) {
        const times = Math.round(Cast.toNumber(args.TIMES));
        // Initialize loop
        if (typeof util.stackFrame.loopCounter === 'undefined') {
            util.stackFrame.loopCounter = times;
        }
        // Only execute once per frame.
        // When the branch finishes, `repeat` will be executed again and
        // the second branch will be taken, yielding for the rest of the frame.
        // Decrease counter
        util.stackFrame.loopCounter--;
        // If we still have some left, start the branch.
        if (util.stackFrame.loopCounter >= 0) {
            util.startBranch(1, true);
        }
    }

    repeatUntil (args, util) {
        const condition = Cast.toBoolean(args.CONDITION);
        // If the condition is false (repeat UNTIL), start the branch.
        if (!condition) {
            util.startBranch(1, true);
        }
    }

    repeatWhile (args, util) {
        const condition = Cast.toBoolean(args.CONDITION);
        // If the condition is true (repeat WHILE), start the branch.
        if (condition) {
            util.startBranch(1, true);
        }
    }

    forEach (args, util) {
        const variable = util.target.lookupOrCreateVariable(
            args.VARIABLE.id, args.VARIABLE.name);

        if (typeof util.stackFrame.index === 'undefined') {
            util.stackFrame.index = 0;
        }

        if (util.stackFrame.index < Number(args.VALUE)) {
            util.stackFrame.index++;
            variable.value = util.stackFrame.index;
            util.startBranch(1, true);
        }
    }

    waitUntil (args, util) {
        const condition = Cast.toBoolean(args.CONDITION);
        if (!condition) {
            util.yield();
        }
    }

    forever (args, util) {
        util.startBranch(1, true);
    }

    wait (args, util) {
        if (util.stackTimerNeedsInit()) {
            const duration = Math.max(0, 1000 * Cast.toNumber(args.DURATION));

            util.startStackTimer(duration);
            this.runtime.requestRedraw();
            util.yield();
        } else if (!util.stackTimerFinished()) {
            util.yield();
        }
    }

    /**
     * 第一条成立的分支的分支号，一条都不成立就是 0。
     *
     * 分支数可变（编辑器里那个 ➕ 加出来的「否则如果」），见
     * util/extensible-blocks。
     *
     * 注意解释器这条路上**所有条件都已经算完了**：Scratch 把积木的 input 全部求
     * 值之后才调到这里，没法像编译出来的代码那样短路。条件是布尔报告器，求值本
     * 身没有副作用，所以只是白算，不影响结果。
     *
     * @param {object} args 积木的输入，外加白送的 mutation。
     * @returns {number} 分支号，0 表示没有分支要进。
     * @private
     */
    _matchingBranch (args) {
        const count = ifConditionCount(args.mutation);
        for (let i = 1; i <= count; i++) {
            if (Cast.toBoolean(args[ifConditionName(i)])) {
                return ifBranchNumber(i);
            }
        }
        return 0;
    }

    if (args, util) {
        /*
         * 「如果」长出「否则如果」之后，末尾那条无条件的「否则」也跟着长出来了
         * （见 util/extensible-blocks 里 ifHasElse 的说明），它和「如果否则」一
         * 样是 2 号分支。原版形态没有它，一条都不成立就什么都不做。
         */
        const branch = this._matchingBranch(args) ||
            (ifHasElse('control_if', args.mutation) ? 2 : 0);
        if (branch) {
            util.startBranch(branch, false);
        }
    }

    ifElse (args, util) {
        // 两个 opcode 都能通过 ➕➖ 收起否则，解释器与编译器须读同一个标记。
        const branch = this._matchingBranch(args) ||
            (ifHasElse('control_if_else', args.mutation) ? 2 : 0);
        if (branch) {
            util.startBranch(branch, false);
        }
    }

    /**
     * 匹配：从上往下找第一条「当等于」的值和 VALUE 相等（规则同「=」：不分大小写，
     * 像数字的按数字比）的分支，进去执行，不往下贯穿；一条都不等就进「其他情况」。
     *
     * 和「否则如果」一样，解释器这条路上每条的值都已经求完了（Scratch 先求完所有
     * input 才调到这里）；编译出来的代码是逐条短路的。只有值里放了有副作用的积木
     * （带返回值的自制积木）时两边看得出差别。
     *
     * @param {object} args 积木的输入，外加 mutation。
     * @param {object} util 积木工具。
     */
    switch (args, util) {
        const count = switchCaseCount(args.mutation);
        for (let i = 1; i <= count; i++) {
            if (Cast.compare(args.VALUE, args[switchCaseName(i)]) === 0) {
                util.startBranch(switchBranchNumber(i), false);
                return;
            }
        }
        util.startBranch(SWITCH_DEFAULT_BRANCH, false);
    }

    stop (args, util) {
        const option = args.STOP_OPTION;
        if (option === 'all') {
            util.stopAll();
        } else if (option === 'other scripts in sprite' ||
            option === 'other scripts in stage') {
            util.stopOtherTargetThreads();
        } else if (option === 'this script') {
            util.stopThisScript();
        }
    }

    /**
     * 等待若干帧（原版增强，反馈 GANDI-936）。0 或负数帧不等，当帧接着往下走；小数四舍五入。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    waitFrames (args, util) {
        const frame = util.stackFrame;
        if (typeof frame.gandiFramesLeft === 'undefined') {
            const frames = Math.round(Cast.toNumber(args.FRAMES));
            if (!(frames > 0)) return;
            frame.gandiFramesLeft = frames;
        } else {
            frame.gandiFramesLeft--;
        }
        if (frame.gandiFramesLeft > 0) {
            util.yieldTick();
        }
    }

    /**
     * 设置接下来克隆出来的克隆体放在执行这块积木的角色前面还是后面（原版增强，反馈 GANDI-936）。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    setCloneLayer (args, util) {
        util.target.cloneLayerSide = args.FRONT_BACK === 'front' ? 'front' : 'behind';
    }

    createClone (args, util) {
        this._createClone(Cast.toString(args.CLONE_OPTION), util.target);
    }
    _createClone (cloneOption, target) { // used by compiler
        // Set clone target
        let cloneTarget;
        if (cloneOption === '_myself_') {
            cloneTarget = target;
        } else {
            cloneTarget = this.runtime.getSpriteTargetByName(cloneOption);
        }

        // If clone target is not found, return
        if (!cloneTarget) return;

        // Create clone
        const newClone = cloneTarget.makeClone();
        if (newClone) {
            this.runtime.addTarget(newClone);

            if (target.cloneLayerSide === 'front' && !target.isStage && !cloneTarget.isStage) {
                // 放在执行这块积木的角色前面：先挪到它后面，再前移一层
                newClone.goBehindOther(target);
                newClone.goForwardLayers(1);
            } else {
                // Place behind the original target.
                newClone.goBehindOther(cloneTarget);
            }
        }
    }

    deleteClone (args, util) {
        if (util.target.isOriginal) return;
        this.runtime.disposeTarget(util.target);
        this.runtime.stopForTarget(util.target);
    }

    getCounter () {
        return this._counter;
    }

    clearCounter () {
        this._counter = 0;
    }

    incrCounter () {
        this._counter++;
    }

    allAtOnce (args, util) {
        // Since the "all at once" block is implemented for compatiblity with
        // Scratch 2.0 projects, it behaves the same way it did in 2.0, which
        // is to simply run the contained script (like "if 1 = 1").
        // (In early versions of Scratch 2.0, it would work the same way as
        // "run without screen refresh" custom blocks do now, but this was
        // removed before the release of 2.0.)
        util.startBranch(1, false);
    }
}

module.exports = Scratch3ControlBlocks;
