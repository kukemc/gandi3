const Cast = require('../util/cast');
const getMonitorIdForBlockWithArgs = require('../util/get-monitor-id');
const MathUtil = require('../util/math-util');
const CoreMath = require('../util/core-math');
const Timer = require('../util/timer');

class Scratch3MotionBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        return {
            motion_movesteps: this.moveSteps,
            motion_movegrids: this.moveGrids,
            // 原版增强（反馈 GANDI-936）
            motion_moveindirection: this.moveInDirection,
            motion_changexyby: this.changeXY,
            motion_gotoxy: this.goToXY,
            motion_goto: this.goTo,
            motion_turnright: this.turnRight,
            motion_turnleft: this.turnLeft,
            motion_pointindirection: this.pointInDirection,
            motion_pointtowards: this.pointTowards,
            motion_glidesecstoxy: this.glide,
            motion_glideto: this.glideTo,
            motion_ifonedgebounce: this.ifOnEdgeBounce,
            motion_setrotationstyle: this.setRotationStyle,
            motion_changexby: this.changeX,
            motion_setx: this.setX,
            motion_changeyby: this.changeY,
            motion_sety: this.setY,
            motion_xposition: this.getX,
            motion_yposition: this.getY,
            motion_direction: this.getDirection,
            motion_rotationstyle: this.getRotationStyle,
            motion_isrotationstyle: this.isRotationStyle,
            motion_setrotationcenteroffset: this.setRotationCenterOffset,
            motion_rotationcenteroffset: this.getRotationCenterOffset,
            // 点到点（反馈 #600），算法在 util/core-math.js，编译器调同一份
            motion_directionbetween: args => CoreMath.directionBetween(Cast.toNumber(args.X1), Cast.toNumber(args.Y1),
                Cast.toNumber(args.X2), Cast.toNumber(args.Y2)),
            motion_distancebetween: args => CoreMath.distanceBetween(Cast.toNumber(args.X1), Cast.toNumber(args.Y1),
                Cast.toNumber(args.X2), Cast.toNumber(args.Y2)),
            // 原版增强：角色/克隆体父子跟随绑定（每帧物理/动画之后、渲染之前 0 帧延迟同步）
            motion_follow: this.follow,
            motion_unfollow: this.unfollow,
            // Legacy no-op blocks:
            motion_scroll_right: () => {},
            motion_scroll_up: () => {},
            motion_align_scene: () => {},
            motion_xscroll: () => {},
            motion_yscroll: () => {}
        };
    }

    getMonitored () {
        return {
            motion_xposition: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_xposition`
            },
            motion_yposition: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_yposition`
            },
            motion_direction: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_direction`
            },
            motion_rotationstyle: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_rotationstyle`
            },
            motion_isrotationstyle: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_isrotationstyle`, fields)
            },
            motion_rotationcenteroffset: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_rotationcenteroffset`, fields)
            }
        };
    }

    moveSteps (args, util) {
        const steps = Cast.toNumber(args.STEPS);
        this._moveSteps(steps, util.target);
    }
    _moveSteps (steps, target) { // used by compiler
        const radians = MathUtil.degToRad(90 - target.direction);
        const dx = steps * Math.cos(radians);
        const dy = steps * Math.sin(radians);
        target.setXY(target.x + dx, target.y + dy);
    }

    /**
     * 向某个方向移动若干步，不改变角色自己的朝向（原版增强，反馈 GANDI-936）。
     * 方向和「面向」同一个约定：0 向上、90 向右。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    moveInDirection (args, util) {
        this._moveInDirection(Cast.toNumber(args.DIRECTION), Cast.toNumber(args.STEPS), util.target);
    }
    _moveInDirection (direction, steps, target) { // used by compiler
        const radians = MathUtil.degToRad(direction);
        target.setXY(target.x + (steps * Math.sin(radians)), target.y + (steps * Math.cos(radians)));
    }

    /**
     * 同时将 x、y 坐标增加（原版增强，反馈 GANDI-936）。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     */
    changeXY (args, util) {
        util.target.setXY(util.target.x + Cast.toNumber(args.DX), util.target.y + Cast.toNumber(args.DY));
    }

    moveGrids (args, util) {
        let steps = Cast.toNumber(args.GRIDS);
        steps = steps * 40; // 40步为1格
        const radians = MathUtil.degToRad(90 - util.target.direction);
        const dx = steps * Math.cos(radians);
        const dy = steps * Math.sin(radians);
        util.target.setXY(util.target.x + dx, util.target.y + dy);
    }

    goToXY (args, util) {
        const x = Cast.toNumber(args.X);
        const y = Cast.toNumber(args.Y);
        util.target.setXY(x, y);
    }

    getTargetXY (targetName, util) {
        let targetX = 0;
        let targetY = 0;
        if (targetName === '_mouse_') {
            [targetX, targetY] = util.ioQuery('mouse', 'pointFor', [util.target]);
        } else if (targetName === '_random_') {
            const stageWidth = this.runtime.stageWidth;
            const stageHeight = this.runtime.stageHeight;
            targetX = Math.round(stageWidth * (Math.random() - 0.5));
            targetY = Math.round(stageHeight * (Math.random() - 0.5));
        } else {
            targetName = Cast.toString(targetName);
            const goToTarget = this.runtime.getSpriteTargetByName(targetName);
            if (!goToTarget) return;
            targetX = goToTarget.x;
            targetY = goToTarget.y;
        }
        return [targetX, targetY];
    }

    /**
     * getTargetXY 不经 util 的那一份，给编译产物的「滑行到」用（见 jsgen 的 descendGlide）。
     * 判据和取值顺序与 getTargetXY 逐条相同：鼠标、随机（先 x 后 y 各取一次随机数）、按名字找角色，找不到是 undefined。
     * @param {*} targetName 下拉的值。
     * @param {Target} target 要滑行的角色。
     * @returns {Array<number>|undefined} [x, y]。
     */
    _targetXYOf (targetName, target) { // used by compiler
        let targetX = 0;
        let targetY = 0;
        if (targetName === '_mouse_') {
            // 和 util.ioQuery 一样：设备或方法不在就是 undefined
            const mouse = this.runtime.ioDevices.mouse;
            [targetX, targetY] = mouse && mouse.pointFor ? mouse.pointFor(target) : [];
        } else if (targetName === '_random_') {
            const stageWidth = this.runtime.stageWidth;
            const stageHeight = this.runtime.stageHeight;
            targetX = Math.round(stageWidth * (Math.random() - 0.5));
            targetY = Math.round(stageHeight * (Math.random() - 0.5));
        } else {
            const goToTarget = this.runtime.getSpriteTargetByName(Cast.toString(targetName));
            if (!goToTarget) return;
            targetX = goToTarget.x;
            targetY = goToTarget.y;
        }
        return [targetX, targetY];
    }

    goTo (args, util) {
        const targetXY = this.getTargetXY(args.TO, util);
        if (targetXY) {
            util.target.setXY(targetXY[0], targetXY[1]);
        }
    }

    turnRight (args, util) {
        const degrees = Cast.toNumber(args.DEGREES);
        util.target.setDirection(util.target.direction + degrees);
    }

    turnLeft (args, util) {
        const degrees = Cast.toNumber(args.DEGREES);
        util.target.setDirection(util.target.direction - degrees);
    }

    pointInDirection (args, util) {
        const direction = Cast.toNumber(args.DIRECTION);
        util.target.setDirection(direction);
    }

    pointTowards (args, util) {
        let targetX = 0;
        let targetY = 0;
        if (args.TOWARDS === '_mouse_') {
            [targetX, targetY] = util.ioQuery('mouse', 'pointFor', [util.target]);
        } else if (args.TOWARDS === '_random_') {
            util.target.setDirection(Math.round(Math.random() * 360) - 180);
            return;
        } else {
            args.TOWARDS = Cast.toString(args.TOWARDS);
            const pointTarget = this.runtime.getSpriteTargetByName(args.TOWARDS);
            if (!pointTarget) return;
            targetX = pointTarget.x;
            targetY = pointTarget.y;
        }

        const dx = targetX - util.target.x;
        const dy = targetY - util.target.y;
        const direction = 90 - MathUtil.radToDeg(Math.atan2(dy, dx));
        util.target.setDirection(direction);
    }

    glide (args, util) {
        if (util.stackFrame.timer) {
            const timeElapsed = util.stackFrame.timer.timeElapsed();
            if (timeElapsed < util.stackFrame.duration * 1000) {
                // In progress: move to intermediate position.
                const frac = timeElapsed / (util.stackFrame.duration * 1000);
                const dx = frac * (util.stackFrame.endX - util.stackFrame.startX);
                const dy = frac * (util.stackFrame.endY - util.stackFrame.startY);
                util.target.setXY(
                    util.stackFrame.startX + dx,
                    util.stackFrame.startY + dy
                );
                util.yield();
            } else {
                // Finished: move to final position.
                util.target.setXY(util.stackFrame.endX, util.stackFrame.endY);
            }
        } else {
            // First time: save data for future use.
            util.stackFrame.timer = new Timer();
            util.stackFrame.timer.start();
            util.stackFrame.duration = Cast.toNumber(args.SECS);
            util.stackFrame.startX = util.target.x;
            util.stackFrame.startY = util.target.y;
            util.stackFrame.endX = Cast.toNumber(args.X);
            util.stackFrame.endY = Cast.toNumber(args.Y);
            if (util.stackFrame.duration <= 0) {
                // Duration too short to glide.
                util.target.setXY(util.stackFrame.endX, util.stackFrame.endY);
                return;
            }
            util.yield();
        }
    }

    glideTo (args, util) {
        const targetXY = this.getTargetXY(args.TO, util);
        if (targetXY) {
            this.glide({SECS: args.SECS, X: targetXY[0], Y: targetXY[1]}, util);
        }
    }

    ifOnEdgeBounce (args, util) {
        this._ifOnEdgeBounce(util.target);
    }
    _ifOnEdgeBounce (target) { // used by compiler
        const stageWidth = this.runtime.stageWidth;
        const stageHeight = this.runtime.stageHeight;
        // 离四条边都还远就是「没碰到」，下面量出来也一样 return；渲染器不量包围盒就能断定这件事，
        // 一大群克隆体每帧都问的时候省掉的是每个角色一次矩阵和一次凸包变换。
        // 真要量的那一半拆到 _bounceOffEdge：这个函数短，才能被内联进积木的代码里。
        const renderer = target.renderer;
        if (renderer && target.drawableID !== null && renderer.isDrawableSurelyInside &&
            renderer.isDrawableSurelyInside(target.drawableID, -stageWidth / 2, stageWidth / 2, -stageHeight / 2, stageHeight / 2)) {
            return;
        }
        this._bounceOffEdge(target, stageWidth, stageHeight);
    }

    /**
     * 「碰到边缘就反弹」量包围盒、真反弹的那一半。
     * @param {RenderedTarget} target 角色。
     * @param {number} stageWidth 舞台宽。
     * @param {number} stageHeight 舞台高。
     */
    _bounceOffEdge (target, stageWidth, stageHeight) {
        const bounds = target.getBounds();
        if (!bounds) {
            return;
        }
        // Measure distance to edges.
        // Values are positive when the sprite is far away,
        // and clamped to zero when the sprite is beyond.
        const distLeft = Math.max(0, (stageWidth / 2) + bounds.left);
        const distTop = Math.max(0, (stageHeight / 2) - bounds.top);
        const distRight = Math.max(0, (stageWidth / 2) - bounds.right);
        const distBottom = Math.max(0, (stageHeight / 2) + bounds.bottom);
        // Find the nearest edge.
        let nearestEdge = '';
        let minDist = Infinity;
        if (distLeft < minDist) {
            minDist = distLeft;
            nearestEdge = 'left';
        }
        if (distTop < minDist) {
            minDist = distTop;
            nearestEdge = 'top';
        }
        if (distRight < minDist) {
            minDist = distRight;
            nearestEdge = 'right';
        }
        if (distBottom < minDist) {
            minDist = distBottom;
            nearestEdge = 'bottom';
        }
        if (minDist > 0) {
            return; // Not touching any edge.
        }
        // Point away from the nearest edge.
        const radians = MathUtil.degToRad(90 - target.direction);
        let dx = Math.cos(radians);
        let dy = -Math.sin(radians);
        if (nearestEdge === 'left') {
            dx = Math.max(0.2, Math.abs(dx));
        } else if (nearestEdge === 'top') {
            dy = Math.max(0.2, Math.abs(dy));
        } else if (nearestEdge === 'right') {
            dx = 0 - Math.max(0.2, Math.abs(dx));
        } else if (nearestEdge === 'bottom') {
            dy = 0 - Math.max(0.2, Math.abs(dy));
        }
        const newDirection = MathUtil.radToDeg(Math.atan2(dy, dx)) + 90;
        target.setDirection(newDirection);
        // Keep within the stage.
        const fencedPosition = target.keepInFence(target.x, target.y);
        target.setXY(fencedPosition[0], fencedPosition[1]);
    }

    setRotationStyle (args, util) {
        util.target.setRotationStyle(args.STYLE);
    }

    /**
     * 旋转方式。返回内部值（all around / left-right / don't rotate），不随界面语言
     * 变；舞台上的监视器负责翻译。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     * @returns {string} 旋转方式。
     */
    getRotationStyle (args, util) {
        return util.target.rotationStyle;
    }

    isRotationStyle (args, util) {
        return util.target.rotationStyle === args.STYLE;
    }

    setRotationCenterOffset (args, util) {
        util.target.setRotationCenterOffset(Cast.toNumber(args.X), Cast.toNumber(args.Y));
    }

    getRotationCenterOffset (args, util) {
        const offset = util.target.rotationCenterOffset;
        return args.AXIS === 'y' ? offset[1] : offset[0];
    }

    changeX (args, util) {
        const dx = Cast.toNumber(args.DX);
        util.target.setXY(util.target.x + dx, util.target.y);
    }

    setX (args, util) {
        const x = Cast.toNumber(args.X);
        util.target.setXY(x, util.target.y);
    }

    changeY (args, util) {
        const dy = Cast.toNumber(args.DY);
        util.target.setXY(util.target.x, util.target.y + dy);
    }

    setY (args, util) {
        const y = Cast.toNumber(args.Y);
        util.target.setXY(util.target.x, y);
    }

    getX (args, util) {
        return this.limitPrecision(util.target.x);
    }

    getY (args, util) {
        return this.limitPrecision(util.target.y);
    }

    getDirection (args, util) {
        return util.target.direction;
    }

    follow (args, util) {
        this.runtime.setFollowTarget(
            util.target,
            Cast.toString(args.TO),
            Cast.toNumber(args.DX),
            Cast.toNumber(args.DY),
            Cast.toString(args.MODE),
            Cast.toString(args.ON_DELETE)
        );
    }

    unfollow (args, util) {
        this.runtime.clearFollowTarget(util.target);
    }

    // This corresponds to snapToInteger in Scratch 2
    limitPrecision (coordinate) {
        const rounded = Math.round(coordinate);
        const delta = coordinate - rounded;
        const limitedCoord = (Math.abs(delta) < 1e-9) ? rounded : coordinate;

        return limitedCoord;
    }
}

module.exports = Scratch3MotionBlocks;
