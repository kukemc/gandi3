const MathUtil = require('../util/math-util');

const roundToThreeDecimals = number => Math.round(number * 1000) / 1000;

class Mouse {
    constructor (runtime) {
        this._clientX = 0;
        this._clientY = 0;
        this._scratchX = 0;
        this._scratchY = 0;
        this._buttons = new Set();
        this.usesRightClickDown = false;
        this._isDown = false;
        /**
         * 场景画面（engine/scene-view.js）：有被当造型看着的后台场景时是 scenes.views，那些场景的脚本
         * 读到的是换算过的鼠标；没有时是 null，下面每个读数只多这一次比较。
         * @type {?object}
         */
        this._sceneViews = null;
        /**
         * Reference to the owning Runtime.
         * Can be used, for example, to activate hats.
         * @type{!Runtime}
         */
        this.runtime = runtime;
    }

    /**
     * Activate "event_whenthisspriteclicked" hats.
     * @param  {Target} target to trigger hats on.
     * @private
     */
    _activateClickHats (target) {
        // Activate both "this sprite clicked" and "stage clicked"
        // They were separated into two opcodes for labeling,
        // but should act the same way.
        // Intentionally not checking isStage to make it work when sharing blocks.
        // @todo the blocks should be converted from one to another when shared
        this.runtime.startHats('event_whenthisspriteclicked',
            null, target);
        this.runtime.startHats('event_whenstageclicked',
            null, target);

        this.runtime.emit('SCRATCH3_SPRITE_CLICKED', target);
    }

    /**
     * Find a target by XY location
     * @param  {number} x X position to be sent to the renderer.
     * @param  {number} y Y position to be sent to the renderer.
     * @return {Target} the target at that location
     * @private
     */
    _pickTarget (x, y) {
        if (this.runtime.renderer) {
            const drawableID = this.runtime.renderer.pick(x, y);
            // 按 drawable 查表（runtime 的缓存），不扫全部克隆体；判据和原来一样：表里第一个是这个 drawable 的
            const target = this.runtime.getTargetByDrawableId(drawableID);
            if (target && Object.prototype.hasOwnProperty.call(target, 'drawableID')) {
                return target;
            }
        }
        // Return the stage if no target was found
        // 点空白处算点到舞台——用户点的是画出来的那一份，所以是前台场景的舞台
        return this.runtime.getForegroundStage();
    }

    /**
     * Mouse DOM event handler.
     * @param  {object} data Data from DOM event.
     */
    postData (data) {
        if (typeof data.x === 'number') {
            this._clientX = data.x;
            this._scratchX = MathUtil.clamp(
                this.runtime.stageWidth * ((data.x / data.canvasWidth) - 0.5),
                -(this.runtime.stageWidth / 2),
                (this.runtime.stageWidth / 2)
            );
        }
        if (typeof data.y === 'number') {
            this._clientY = data.y;
            this._scratchY = MathUtil.clamp(
                -this.runtime.stageHeight * ((data.y / data.canvasHeight) - 0.5),
                -(this.runtime.stageHeight / 2),
                (this.runtime.stageHeight / 2)
            );
        }
        if (this._sceneViews !== null) this._sceneViews.updateMice();
        if (typeof data.isDown !== 'undefined') {
            // If no button specified, default to left button for compatibility
            const button = typeof data.button === 'undefined' ? 0 : data.button;
            if (this.runtime.input) this.runtime.input.onMouseButton(button, Boolean(data.isDown));
            if (data.isDown) {
                this._buttons.add(button);
            } else {
                this._buttons.delete(button);
            }

            const previousDownState = this._isDown;
            this._isDown = data.isDown;

            // Do not trigger if down state has not changed
            if (previousDownState === this._isDown) return;

            // Never trigger click hats at the end of a drag
            if (data.wasDragged) return;

            // Do not activate click hats for clicks outside canvas bounds
            if (!(data.x > 0 && data.x < data.canvasWidth &&
                data.y > 0 && data.y < data.canvasHeight)) return;

            let target = this._pickTarget(data.x, data.y);
            // 点在「可以操作」的场景画面上：改成点到被看场景里的角色（或它的舞台）
            if (this._sceneViews !== null) target = this._sceneViews.routeClick(target) || target;
            const isNewMouseDown = !previousDownState && this._isDown;
            const isNewMouseUp = previousDownState && !this._isDown;

            // Draggable targets start click hats on mouse up.
            // Non-draggable targets start click hats on mouse down.
            if (target.draggable && isNewMouseUp) {
                this._activateClickHats(target);
            } else if (!target.draggable && isNewMouseDown) {
                this._activateClickHats(target);
            }
        }
    }

    /**
     * Get the X position of the mouse in client coordinates.
     * @return {number} Non-clamped X position of the mouse cursor.
     */
    getClientX () {
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return this._sceneViews.stageToClient(v.x, v.y)[0];
        }
        return this._clientX;
    }

    /**
     * Get the Y position of the mouse in client coordinates.
     * @return {number} Non-clamped Y position of the mouse cursor.
     */
    getClientY () {
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return this._sceneViews.stageToClient(v.x, v.y)[1];
        }
        return this._clientY;
    }

    /**
     * Get the X position of the mouse in scratch coordinates.
     * @return {number} Clamped and integer rounded X position of the mouse cursor.
     */
    getScratchX () {
        // 原版把鼠标坐标取整，慢速瞄准时一格一格跳；这里保留三位小数
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return roundToThreeDecimals(v.x);
        }
        return roundToThreeDecimals(this._scratchX);
    }

    /**
     * Get the Y position of the mouse in scratch coordinates.
     * @return {number} Clamped and integer rounded Y position of the mouse cursor.
     */
    getScratchY () {
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return roundToThreeDecimals(v.y);
        }
        return roundToThreeDecimals(this._scratchY);
    }

    /**
     * Get the down state of the mouse.
     * @return {boolean} Is the mouse down?
     */
    getIsDown () {
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return v.down;
        }
        return this._isDown;
    }

    /**
     * tw: Get the down state of a specific button of the mouse.
     * @param {number} button The ID of the button. 0 = left, 1 = middle, 2 = right
     * @return {boolean} Is the mouse button down?
     */
    getButtonIsDown (button) {
        if (button === 2) {
            this.usesRightClickDown = true;
        }
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return v.buttons.has(button);
        }
        return this._buttons.has(button);
    }

    /**
     * 有没有任何一个键按着（「按下鼠标 [任意]?」）。右键也算，所以同样要让舞台别弹右键菜单。
     * @return {boolean} Is any mouse button down?
     */
    getAnyButtonIsDown () {
        this.usesRightClickDown = true;
        if (this._sceneViews !== null) {
            const v = this._sceneViews.mouseForContext();
            if (v !== null) return v.buttons.size > 0;
        }
        return this._buttons.size > 0;
    }
}

module.exports = Mouse;
