const Cast = require('../util/cast');
const Clone = require('../util/clone');
const uid = require('../util/uid');
const StageLayering = require('../engine/stage-layering');
const getMonitorIdForBlockWithArgs = require('../util/get-monitor-id');
const MathUtil = require('../util/math-util');
const Color = require('../util/color');
const {mediaKindOf} = require('../util/media-costume');

/** 「[视频]」圆孔里「当前造型」那一项的值（和「造型 [ ] 的 [宽度]」那块一样）。 */
const VIDEO_CURRENT = '_current_';

/** 「当 [视频] 播放结束」下拉里「任意视频」那一项的值。 */
const VIDEO_ANY = '_any_';

/**
 * 整个作品里最多同时开几份「角色自己的」视频播放器。每一份是一个在解码的 <video>，
 * 一百个克隆体各放各的浏览器扛不住；到顶以后新的角色退回控制共用的那张。
 */
const MAX_VIDEO_INSTANCES = 32;

/** 对话框样式的预设名。和 渲染器 stage/bubble.js 的预设 对应。 */
const BUBBLE_PRESETS = ['default', 'rounded', 'square', 'borderless', 'dark'];

/** 「将对话框 [ ] 颜色设为」下拉的值 -> bubbleStyle 上的键。 */
const BUBBLE_PARTS = {fill: 'fill', text: 'text', stroke: 'stroke'};

/**
 * @typedef {object} BubbleState - the bubble state associated with a particular target.
 * @property {Boolean} onSpriteRight - tracks whether the bubble is right or left of the sprite.
 * @property {?int} drawableId - the ID of the associated bubble Drawable, null if none.
 * @property {string} text - the text of the bubble.
 * @property {string} type - the type of the bubble, "say" or "think"
 * @property {?string} usageId - ID indicating the most recent usage of the say/think bubble.
 *      Used for comparison when determining whether to clear a say/think bubble.
 */

class Scratch3LooksBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;

        this._onTargetChanged = this._onTargetChanged.bind(this);
        this._onResetBubbles = this._onResetBubbles.bind(this);
        this._onTargetWillExit = this._onTargetWillExit.bind(this);
        this._updateBubble = this._updateBubble.bind(this);

        // Reset all bubbles on start/stop
        this.runtime.on('PROJECT_STOP_ALL', this._onResetBubbles);
        this.runtime.on('targetWasRemoved', this._onTargetWillExit);

        // Enable other blocks to use bubbles like ask/answer
        this.runtime.on(Scratch3LooksBlocks.SAY_OR_THINK, this._updateBubble);

        /** 有自己那份视频播放器的角色（见「视频造型」一节）。 */
        this._videoTargets = new Set();
        this._videoCount = 0;
        this.runtime.on('BEFORE_EXECUTE', this._onVideoFrame.bind(this));
        this.runtime.on('PROJECT_STOP_ALL', this._releaseAllVideos.bind(this));
        // 编辑器里不点绿旗也在放；点了绿旗，动图和视频造型都从头开始
        this.runtime.on('PROJECT_START', () => {
            const renderer = this.runtime.renderer;
            if (renderer && typeof renderer.restartMediaSkins === 'function') renderer.restartMediaSkins();
        });
        this.runtime.on('targetWasRemoved', target => this._releaseVideos(target, false));
    }

    /**
     * The default bubble state, to be used when a target has no existing bubble state.
     * @type {BubbleState}
     */
    static get DEFAULT_BUBBLE_STATE () {
        return {
            drawableId: null,
            onSpriteRight: true,
            skinId: null,
            text: '',
            type: 'say',
            usageId: null
        };
    }

    /**
     * The key to load & store a target's bubble-related state.
     * @type {string}
     */
    static get STATE_KEY () {
        return 'Scratch.looks';
    }

    /**
     * Event name for a text bubble being created or updated.
     * @const {string}
     */
    static get SAY_OR_THINK () {
        // There are currently many places in the codebase which explicitly refer to this event by the string 'SAY',
        // so keep this as the string 'SAY' for now rather than changing it to 'SAY_OR_THINK' and breaking things.
        return 'SAY';
    }

    /**
     * Limit for say bubble string.
     * @const {string}
     */
    static get SAY_BUBBLE_LIMIT () {
        return 330;
    }

    /**
     * Limit for ghost effect
     * @const {object}
     */
    static get EFFECT_GHOST_LIMIT (){
        return {min: 0, max: 100};
    }

    /**
     * Limit for brightness effect
     * @const {object}
     */
    static get EFFECT_BRIGHTNESS_LIMIT (){
        return {min: -100, max: 100};
    }

    /**
     * @param {Target} target - collect bubble state for this target. Probably, but not necessarily, a RenderedTarget.
     * @returns {BubbleState} the mutable bubble state associated with that target. This will be created if necessary.
     * @private
     */
    _getBubbleState (target) {
        let bubbleState = target.getCustomState(Scratch3LooksBlocks.STATE_KEY);
        if (!bubbleState) {
            bubbleState = Clone.simple(Scratch3LooksBlocks.DEFAULT_BUBBLE_STATE);
            target.setCustomState(Scratch3LooksBlocks.STATE_KEY, bubbleState);
        }
        return bubbleState;
    }

    /**
     * Handle a target which has moved.
     * @param {RenderedTarget} target - the target which has moved.
     * @private
     */
    _onTargetChanged (target) {
        const bubbleState = this._getBubbleState(target);
        if (bubbleState.drawableId) {
            this._positionBubble(target);
        }
    }

    /**
     * Handle a target which is exiting.
     * @param {RenderedTarget} target - the target.
     * @private
     */
    _onTargetWillExit (target) {
        const bubbleState = this._getBubbleState(target);
        if (bubbleState.drawableId && bubbleState.skinId) {
            this.runtime.renderer.destroyDrawable(bubbleState.drawableId, StageLayering.SPRITE_LAYER);
            this.runtime.renderer.destroySkin(bubbleState.skinId);
            bubbleState.drawableId = null;
            bubbleState.skinId = null;
            this.runtime.requestRedraw();
        }
        target.onTargetVisualChange = null;
    }

    /**
     * Handle project start/stop by clearing all visible bubbles.
     * @private
     */
    _onResetBubbles () {
        for (let n = 0; n < this.runtime.targets.length; n++) {
            const bubbleState = this._getBubbleState(this.runtime.targets[n]);
            bubbleState.text = '';
            this._onTargetWillExit(this.runtime.targets[n]);
        }
        clearTimeout(this._bubbleTimeout);
    }

    /**
     * Position the bubble of a target. If it doesn't fit on the specified side, flip and rerender.
     * @param {!Target} target Target whose bubble needs positioning.
     * @private
     */
    _positionBubble (target) {
        if (!target.visible) return;
        const bubbleState = this._getBubbleState(target);
        const [bubbleWidth, bubbleHeight] = this.runtime.renderer.getCurrentSkinSize(bubbleState.drawableId);
        let targetBounds;
        try {
            targetBounds = target.getBoundsForBubble();
        } catch (error_) {
            // Bounds calculation could fail (e.g. on empty costumes), in that case
            // use the x/y position of the target.
            targetBounds = {
                left: target.x,
                right: target.x,
                top: target.y,
                bottom: target.y
            };
        }
        // getBoundsForBubble 在没有渲染器时返回 null（不是抛错），上面的 catch 接不住它
        if (!targetBounds) return;
        const stageSize = this.runtime.renderer.getNativeSize();
        const stageBounds = {
            left: -stageSize[0] / 2,
            right: stageSize[0] / 2,
            top: stageSize[1] / 2,
            bottom: -stageSize[1] / 2
        };
        const {camera} = this.runtime;
        if (camera && camera.active) [stageBounds.left, stageBounds.bottom, stageBounds.right, stageBounds.top] = camera.bounds();
        if (bubbleState.onSpriteRight && bubbleWidth + targetBounds.right > stageBounds.right &&
            (targetBounds.left - bubbleWidth > stageBounds.left)) { // Only flip if it would fit
            bubbleState.onSpriteRight = false;
            this._renderBubble(target);
        } else if (!bubbleState.onSpriteRight && targetBounds.left - bubbleWidth < stageBounds.left &&
            (bubbleWidth + targetBounds.right < stageBounds.right)) { // Only flip if it would fit
            bubbleState.onSpriteRight = true;
            this._renderBubble(target);
        } else {
            this.runtime.renderer.updateDrawablePosition(bubbleState.drawableId, [
                bubbleState.onSpriteRight ? (
                    Math.max(
                        stageBounds.left, // Bubble should not extend past left edge of stage
                        Math.min(stageBounds.right - bubbleWidth, targetBounds.right)
                    )
                ) : (
                    Math.min(
                        stageBounds.right - bubbleWidth, // Bubble should not extend past right edge of stage
                        Math.max(stageBounds.left, targetBounds.left - bubbleWidth)
                    )
                ),
                // Bubble should not extend past the top of the stage
                Math.min(stageBounds.top, targetBounds.bottom + bubbleHeight)
            ]);
            this.runtime.requestRedraw();
        }
    }

    /**
     * Create a visible bubble for a target. If a bubble exists for the target,
     * just set it to visible and update the type/text. Otherwise create a new
     * bubble and update the relevant custom state.
     * @param {!Target} target Target who needs a bubble.
     * @return {undefined} Early return if text is empty string.
     * @private
     */
    _renderBubble (target) { // used by compiler
        // 守的必须是这个 target 自己的渲染器：休眠场景的 target 仍可能被脚本要求说话，
        // 用全局渲染器判断会给它在前台画面上建出一个无主的气泡 drawable。
        if (!target.renderer) return;

        const bubbleState = this._getBubbleState(target);
        const {type, text, onSpriteRight} = bubbleState;

        // Remove the bubble if target is not visible, or text is being set to blank.
        if (!target.visible || text === '') {
            this._onTargetWillExit(target);
            return;
        }

        if (bubbleState.skinId) {
            this.runtime.renderer.updateTextSkin(bubbleState.skinId, type, text, onSpriteRight, [0, 0]);
        } else {
            target.onTargetVisualChange = this._onTargetChanged;
            bubbleState.drawableId = this.runtime.renderer.createDrawable(StageLayering.SPRITE_LAYER);
            bubbleState.skinId = this.runtime.renderer.createTextSkin(type, text, bubbleState.onSpriteRight, [0, 0]);
            this.runtime.renderer.updateDrawableSkinId(bubbleState.drawableId, bubbleState.skinId);
            if (this.runtime.renderer.setDrawablePosture) this.runtime.renderer.setDrawablePosture(bubbleState.drawableId, {of: target.drawableID, shadow: false});
        }
        if (this.runtime.renderer.updateTextSkinStyle) {
            this.runtime.renderer.updateTextSkinStyle(bubbleState.skinId, target.bubbleStyle);
        }

        this._positionBubble(target);
    }

    /**
     * Properly format text for a text bubble.
     * @param {string} text The text to be formatted
     * @return {string} The formatted text
     * @private
     */
    _formatBubbleText (text) {
        if (text === '') return text;

        // Non-integers should be rounded to 2 decimal places (no more, no less), unless they're small enough that
        // rounding would display them as 0.00. This matches 2.0's behavior:
        // https://github.com/scratchfoundation/scratch-flash/blob/2e4a402ceb205a042887f54b26eebe1c2e6da6c0/src/scratch/ScratchSprite.as#L579-L585
        if (typeof text === 'number' &&
            Math.abs(text) >= 0.01 && text % 1 !== 0) {
            text = text.toFixed(2);
        }

        // Limit the length of the string.
        text = String(text).substr(0, Scratch3LooksBlocks.SAY_BUBBLE_LIMIT);

        return text;
    }

    /**
     * The entry point for say/think blocks. Clears existing bubble if the text is empty.
     * Set the bubble custom state and then call _renderBubble.
     * @param {!Target} target Target that say/think blocks are being called on.
     * @param {!string} type Either "say" or "think"
     * @param {!string} text The text for the bubble, empty string clears the bubble.
     * @private
     */
    _updateBubble (target, type, text) {
        const bubbleState = this._getBubbleState(target);
        bubbleState.type = type;
        bubbleState.text = this._formatBubbleText(text);
        bubbleState.usageId = uid();
        this._renderBubble(target);
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        return {
            looks_say: this.say,
            looks_sayforsecs: this.sayforsecs,
            looks_think: this.think,
            looks_thinkforsecs: this.thinkforsecs,
            looks_show: this.show,
            looks_hide: this.hide,
            looks_hideallsprites: () => {}, // legacy no-op block
            looks_switchcostumeto: this.switchCostume,
            looks_switchbackdropto: this.switchBackdrop,
            looks_switchbackdroptoandwait: this.switchBackdropAndWait,
            looks_nextcostume: this.nextCostume,
            looks_nextbackdrop: this.nextBackdrop,
            looks_previouscostume: this.previousCostume,
            looks_previousbackdrop: this.previousBackdrop,
            looks_changeeffectby: this.changeEffect,
            looks_seteffectto: this.setEffect,
            looks_cleargraphiceffects: this.clearEffects,
            looks_changesizeby: this.changeSize,
            looks_setsizeto: this.setSize,
            looks_changestretchby: () => {}, // legacy no-op blocks
            looks_setstretchto: () => {},
            looks_gotofrontback: this.goToFrontBack,
            looks_goforwardbackwardlayers: this.goForwardBackwardLayers,
            looks_size: this.getSize,
            looks_costumenumbername: this.getCostumeNumberName,
            looks_backdropnumbername: this.getBackdropNumberName,
            looks_visible: this.getVisible,
            looks_layer: this.getLayer,
            looks_gotolayer: this.goToLayer,
            looks_effectvalue: this.getEffectValue,
            looks_setstretch: this.setStretch,
            looks_changestretch: this.changeStretch,
            looks_setstretchx: this.setStretchX,
            looks_changestretchx: this.changeStretchX,
            looks_setstretchy: this.setStretchY,
            looks_changestretchy: this.changeStretchY,
            looks_stretch: this.getStretch,
            looks_costumeinfo: this.getCostumeInfo,
            looks_costumecount: this.getCostumeCount,
            looks_setbubblestyle: this.setBubbleStyle,
            looks_setbubblecolor: this.setBubbleColor,
            looks_videoplay: this.videoPlay,
            looks_videopause: this.videoPause,
            looks_videoresume: this.videoResume,
            looks_videoseek: this.videoSeek,
            looks_videospeed: this.videoSpeed,
            looks_videoloop: this.videoLoop,
            looks_videotime: this.getVideoTime,
            looks_videoduration: this.getVideoDuration,
            looks_videoplaying: this.isLegacyVideoPlaying,
            looks_whenvideoended: this.whenVideoEnded,
            looks_playvideo: this.playVideo,
            looks_playvideountildone: this.playVideoUntilDone,
            looks_loopvideo: this.loopVideo,
            looks_videocontrol: this.videoControl,
            looks_seekvideo: this.seekVideo,
            looks_setvideo: this.setVideo,
            looks_videoinfo: this.getVideoInfo,
            looks_videoisplaying: this.isVideoPlaying
        };
    }

    getHats () {
        return {
            // 由 _onVideoFrame 按造型名 / 「任意视频」发，不是轮询的
            looks_whenvideoends: {
                restartExistingThreads: false
            },
            // 不循环的视频放到头了。边沿触发：从「没放完」变成「放完了」那一下起一次脚本
            looks_whenvideoended: {
                restartExistingThreads: false,
                edgeActivated: true
            }
        };
    }

    getMonitored () {
        return {
            looks_size: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_size`
            },
            looks_costumenumbername: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_costumenumbername`, fields)
            },
            looks_backdropnumbername: {
                getId: (_, fields) => getMonitorIdForBlockWithArgs('backdropnumbername', fields)
            },
            looks_visible: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_visible`
            },
            looks_layer: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_layer`
            },
            looks_effectvalue: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_effectvalue`, fields)
            },
            looks_stretch: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_stretch`, fields)
            }
        };
    }

    say (args, util) {
        // @TODO in 2.0 calling say/think resets the right/left bias of the bubble
        const message = args.MESSAGE;
        this._say(message, util.target);
    }
    _say (message, target) { // used by compiler
        this.runtime.emit(Scratch3LooksBlocks.SAY_OR_THINK, target, 'say', message);
    }

    sayforsecs (args, util) {
        this.say(args, util);
        const target = util.target;
        const usageId = this._getBubbleState(target).usageId;
        return new Promise(resolve => {
            this._bubbleTimeout = setTimeout(() => {
                this._bubbleTimeout = null;
                // Clear say bubble if it hasn't been changed and proceed.
                if (this._getBubbleState(target).usageId === usageId) {
                    this._updateBubble(target, 'say', '');
                }
                resolve();
            }, 1000 * args.SECS);
        });
    }

    think (args, util) {
        this.runtime.emit(Scratch3LooksBlocks.SAY_OR_THINK, util.target, 'think', args.MESSAGE);
    }

    thinkforsecs (args, util) {
        this.think(args, util);
        const target = util.target;
        const usageId = this._getBubbleState(target).usageId;
        return new Promise(resolve => {
            this._bubbleTimeout = setTimeout(() => {
                this._bubbleTimeout = null;
                // Clear think bubble if it hasn't been changed and proceed.
                if (this._getBubbleState(target).usageId === usageId) {
                    this._updateBubble(target, 'think', '');
                }
                resolve();
            }, 1000 * args.SECS);
        });
    }

    show (args, util) {
        util.target.setVisible(true);
        this._renderBubble(util.target);
    }

    hide (args, util) {
        util.target.setVisible(false);
        this._renderBubble(util.target);
    }

    /**
     * Utility function to set the costume of a target.
     * Matches the behavior of Scratch 2.0 for different types of arguments.
     * @param {!Target} target Target to set costume to.
     * @param {Any} requestedCostume Costume requested, e.g., 0, 'name', etc.
     * @param {boolean=} optZeroIndex Set to zero-index the requestedCostume.
     * @return {Array.<!Thread>} Any threads started by this switch.
     */
    _setCostume (target, requestedCostume, optZeroIndex) { // used by compiler
        if (typeof requestedCostume === 'number') {
            // Numbers should be treated as costume indices, always
            target.setCostume(optZeroIndex ? requestedCostume : requestedCostume - 1);
        } else if (typeof requestedCostume !== 'undefined' && requestedCostume !== null) {
            // Strings should be treated as costume names, where possible
            const costumeIndex = target.getCostumeIndexByName(requestedCostume.toString());

            if (costumeIndex !== -1) {
                target.setCostume(costumeIndex);
            } else if (requestedCostume === 'next costume') {
                target.setCostume(target.currentCostume + 1);
            } else if (requestedCostume === 'previous costume') {
                target.setCostume(target.currentCostume - 1);
            // Try to cast the string to a number (and treat it as a costume index)
            // Pure whitespace should not be treated as a number
            // Note: isNaN will cast the string to a number before checking if it's NaN
            } else if (!(isNaN(requestedCostume) || Cast.isWhiteSpace(requestedCostume))) {
                target.setCostume(optZeroIndex ? Number(requestedCostume) : Number(requestedCostume) - 1);
            }
        }

        // Per 2.0, 'switch costume' can't start threads even in the Stage.
        return [];
    }

    /**
     * Utility function to set the backdrop of a target.
     * Matches the behavior of Scratch 2.0 for different types of arguments.
     * @param {!Target} stage Target to set backdrop to.
     * @param {Any} requestedBackdrop Backdrop requested, e.g., 0, 'name', etc.
     * @param {boolean=} optZeroIndex Set to zero-index the requestedBackdrop.
     * @return {Array.<!Thread>} Any threads started by this switch.
     */
    _setBackdrop (stage, requestedBackdrop, optZeroIndex) { // used by compiler
        if (typeof requestedBackdrop === 'number') {
            // Numbers should be treated as backdrop indices, always
            stage.setCostume(optZeroIndex ? requestedBackdrop : requestedBackdrop - 1);
        } else {
            // Strings should be treated as backdrop names where possible
            const costumeIndex = stage.getCostumeIndexByName(requestedBackdrop.toString());

            if (costumeIndex !== -1) {
                stage.setCostume(costumeIndex);
            } else if (requestedBackdrop === 'next backdrop') {
                stage.setCostume(stage.currentCostume + 1);
            } else if (requestedBackdrop === 'previous backdrop') {
                stage.setCostume(stage.currentCostume - 1);
            } else if (requestedBackdrop === 'random backdrop') {
                const numCostumes = stage.getCostumes().length;
                if (numCostumes > 1) {
                    // Don't pick the current backdrop, so that the block
                    // will always have an observable effect.
                    const lowerBound = 0;
                    const upperBound = numCostumes - 1;
                    const costumeToExclude = stage.currentCostume;

                    const nextCostume = MathUtil.inclusiveRandIntWithout(lowerBound, upperBound, costumeToExclude);

                    stage.setCostume(nextCostume);
                }
            // Try to cast the string to a number (and treat it as a costume index)
            // Pure whitespace should not be treated as a number
            // Note: isNaN will cast the string to a number before checking if it's NaN
            } else if (!(isNaN(requestedBackdrop) || Cast.isWhiteSpace(requestedBackdrop))) {
                stage.setCostume(optZeroIndex ? Number(requestedBackdrop) : Number(requestedBackdrop) - 1);
            }
        }

        // 舞台一张背景都没有：没有哪张背景「换上了」，不发帽子
        const current = stage.getCostumes()[stage.currentCostume];
        if (!current) return [];
        const newName = current.name;
        return this.runtime.startHats('event_whenbackdropswitchesto', {
            BACKDROP: newName
        });
    }

    switchCostume (args, util) {
        this._setCostume(util.target, args.COSTUME); // used by compiler
    }

    nextCostume (args, util) {
        this._setCostume(
            util.target, util.target.currentCostume + 1, true
        );
    }

    previousCostume (args, util) {
        this._setCostume(
            util.target, util.target.currentCostume - 1, true
        );
    }

    switchBackdrop (args) {
        this._setBackdrop(this.runtime.getTargetForStage(), args.BACKDROP);
    }

    switchBackdropAndWait (args, util) {
        // Have we run before, starting threads?
        if (!util.stackFrame.startedThreads) {
            // No - switch the backdrop.
            util.stackFrame.startedThreads = (
                this._setBackdrop(
                    this.runtime.getTargetForStage(),
                    args.BACKDROP
                )
            );
            if (util.stackFrame.startedThreads.length === 0) {
                // Nothing was started.
                return;
            }
        }
        // We've run before; check if the wait is still going on.
        const instance = this;
        // Scratch 2 considers threads to be waiting if they are still in
        // runtime.threads. Threads that have run all their blocks, or are
        // marked done but still in runtime.threads are still considered to
        // be waiting.
        const waiting = util.stackFrame.startedThreads
            .some(thread => instance.runtime.hasThread(thread));
        if (waiting) {
            // If all threads are waiting for the next tick or later yield
            // for a tick as well. Otherwise yield until the next loop of
            // the threads.
            if (
                util.stackFrame.startedThreads
                    .every(thread => instance.runtime.isWaitingThread(thread))
            ) {
                util.yieldTick();
            } else {
                util.yield();
            }
        }
    }

    nextBackdrop () {
        const stage = this.runtime.getTargetForStage();
        this._setBackdrop(
            stage, stage.currentCostume + 1, true
        );
    }

    previousBackdrop () {
        const stage = this.runtime.getTargetForStage();
        this._setBackdrop(
            stage, stage.currentCostume - 1, true
        );
    }

    clampEffect (effect, value) { // used by compiler
        let clampedValue = value;
        switch (effect) {
        case 'ghost':
            clampedValue = MathUtil.clamp(value,
                Scratch3LooksBlocks.EFFECT_GHOST_LIMIT.min,
                Scratch3LooksBlocks.EFFECT_GHOST_LIMIT.max);
            break;
        case 'brightness':
        case 'saturation':
        case 'lightness':
            // 饱和度、明度和亮度一样是 -100 到 100
            clampedValue = MathUtil.clamp(value,
                Scratch3LooksBlocks.EFFECT_BRIGHTNESS_LIMIT.min,
                Scratch3LooksBlocks.EFFECT_BRIGHTNESS_LIMIT.max);
            break;
        }
        return clampedValue;
    }

    changeEffect (args, util) {
        const effect = Cast.toString(args.EFFECT).toLowerCase();
        const change = Cast.toNumber(args.CHANGE);
        if (!Object.prototype.hasOwnProperty.call(util.target.effects, effect)) return;
        let newValue = change + util.target.effects[effect];
        newValue = this.clampEffect(effect, newValue);
        util.target.setEffect(effect, newValue);
    }

    setEffect (args, util) {
        const effect = Cast.toString(args.EFFECT).toLowerCase();
        let value = Cast.toNumber(args.VALUE);
        value = this.clampEffect(effect, value);
        util.target.setEffect(effect, value);
    }

    clearEffects (args, util) {
        util.target.clearEffects();
    }

    changeSize (args, util) {
        const change = Cast.toNumber(args.CHANGE);
        util.target.setSize(util.target.size + change);
    }

    setSize (args, util) {
        const size = Cast.toNumber(args.SIZE);
        util.target.setSize(size);
    }

    goToFrontBack (args, util) {
        if (!util.target.isStage) {
            if (args.FRONT_BACK === 'front') {
                util.target.goToFront();
            } else {
                util.target.goToBack();
            }
        }
    }

    goForwardBackwardLayers (args, util) {
        if (!util.target.isStage) {
            if (args.FORWARD_BACKWARD === 'forward') {
                util.target.goForwardLayers(Cast.toNumber(args.NUM));
            } else {
                util.target.goBackwardLayers(Cast.toNumber(args.NUM));
            }
        }
    }

    getSize (args, util) {
        return Math.round(util.target.size);
    }

    getBackdropNumberName (args) {
        const stage = this.runtime.getTargetForStage();
        if (args.NUMBER_NAME === 'number') {
            return this._costumeNumber(stage);
        }
        // Else return name
        return this._costumeName(stage);
    }

    getVisible (args, util) {
        return util.target.visible;
    }

    getLayer (args, util) {
        return util.target.getSpriteLayer();
    }

    goToLayer (args, util) {
        util.target.goToLayer(Cast.toNumber(args.LAYER));
    }

    /**
     * 某个特效现在的值。特效名不认识就是 0。
     * @param {object} args 积木的输入。
     * @param {object} util 积木工具。
     * @returns {number} 特效值。
     */
    getEffectValue (args, util) {
        const effect = Cast.toString(args.EFFECT).toLowerCase();
        const effects = util.target.effects;
        return Object.prototype.hasOwnProperty.call(effects, effect) ? effects[effect] : 0;
    }

    setStretch (args, util) {
        util.target.setStretch(Cast.toNumber(args.X), Cast.toNumber(args.Y));
    }

    changeStretch (args, util) {
        const stretch = util.target.stretch;
        util.target.setStretch(stretch[0] + Cast.toNumber(args.X), stretch[1] + Cast.toNumber(args.Y));
    }

    setStretchX (args, util) {
        util.target.setStretch(Cast.toNumber(args.X), util.target.stretch[1]);
    }

    changeStretchX (args, util) {
        const stretch = util.target.stretch;
        util.target.setStretch(stretch[0] + Cast.toNumber(args.DX), stretch[1]);
    }

    setStretchY (args, util) {
        util.target.setStretch(util.target.stretch[0], Cast.toNumber(args.Y));
    }

    changeStretchY (args, util) {
        const stretch = util.target.stretch;
        util.target.setStretch(stretch[0], stretch[1] + Cast.toNumber(args.DY));
    }

    getStretch (args, util) {
        return args.AXIS === 'y' ? util.target.stretch[1] : util.target.stretch[0];
    }

    /**
     * 造型菜单里的值落到哪一个造型上，0 起；找不到返回 -1。
     *
     * 规则和「换成造型」（_setCostume）一样：数字是编号（超出范围绕回来），字符串先按
     * 名字找，再试着当编号。多了一个 `_current_`，就是菜单里的「当前造型」。
     * @param {!Target} target 角色或舞台。
     * @param {*} requested 菜单的值。
     * @returns {number} 造型下标。
     */
    _resolveCostumeIndex (target, requested) { // used by compiler
        const count = target.getCostumes().length;
        if (count === 0) return -1;
        if (requested === '_current_') return target.currentCostume;
        let number = null;
        if (typeof requested === 'number') {
            number = requested;
        } else if (typeof requested !== 'undefined' && requested !== null) {
            const index = target.getCostumeIndexByName(requested.toString());
            if (index !== -1) return index;
            if (!(isNaN(requested) || Cast.isWhiteSpace(requested))) {
                number = Number(requested);
            }
        }
        if (number === null || !isFinite(number)) return -1;
        return MathUtil.wrapClamp(Math.round(number) - 1, 0, count - 1);
    }

    /**
     * 造型的一项信息。宽高是 100% 大小下的舞台单位；旋转中心从造型左上角量起、y 向下，
     * 和造型编辑器一致。
     *
     * costume.size 和 rotationCenter 在位图上是位图像素，要除以分辨率才是舞台单位。
     * @param {object} costume 造型对象。
     * @param {number} index 造型下标。
     * @param {string} property number / name / width / height / centerx / centery。
     * @returns {number|string} 信息。
     */
    _costumeProperty (costume, index, property) { // used by compiler
        // 编译产物直接把「当前造型」传进来，一张造型都没有时它是 undefined
        if (!costume) return property === 'name' ? '' : 0;
        const resolution = costume.bitmapResolution || 1;
        switch (property) {
        case 'number': return index + 1;
        case 'name': return costume.name;
        case 'width': return costume.size ? costume.size[0] / resolution : 0;
        case 'height': return costume.size ? costume.size[1] / resolution : 0;
        case 'centerx': return (costume.rotationCenterX || 0) / resolution;
        case 'centery': return (costume.rotationCenterY || 0) / resolution;
        }
        return 0;
    }

    _costumeInfo (target, requested, property) { // used by compiler
        const index = this._resolveCostumeIndex(target, requested);
        if (index === -1) return property === 'name' ? '' : 0;
        return this._costumeProperty(target.getCostumes()[index], index, property);
    }

    getCostumeInfo (args, util) {
        return this._costumeInfo(util.target, args.COSTUME, args.PROPERTY);
    }

    getCostumeCount (args, util) {
        return this._costumeCount(util.target, args.TYPE);
    }

    _costumeCount (target, type) { // used by compiler
        const owner = type === 'backdrop' ? this.runtime.getTargetForStage() : target;
        return owner ? owner.getCostumes().length : 0;
    }

    /**
     * 换对话框预设。换预设会清掉单独设过的颜色 —— 预设本身就是一整套配色。
     * @param {!Target} target 角色。
     * @param {string} preset 预设名。
     */
    _setBubbleStyle (target, preset) { // used by compiler
        const name = BUBBLE_PRESETS.indexOf(preset) === -1 ? 'default' : preset;
        target.bubbleStyle = name === 'default' ? null : {preset: name, fill: null, text: null, stroke: null};
        this._restyleBubble(target);
    }

    /**
     * 单独设对话框的一种颜色。
     * @param {!Target} target 角色。
     * @param {string} part fill / text / stroke。
     * @param {*} color 颜色（十六进制串或者数字）。
     */
    _setBubbleColor (target, part, color) { // used by compiler
        const key = BUBBLE_PARTS[part];
        if (!key) return;
        const style = target.bubbleStyle ?
            Object.assign({}, target.bubbleStyle) :
            {preset: 'default', fill: null, text: null, stroke: null};
        style[key] = Color.rgbToHex(Cast.toRgbColorObject(color));
        target.bubbleStyle = style;
        this._restyleBubble(target);
    }

    /**
     * 对话框正显示着的话，按新样式重画。
     * @param {!Target} target 角色。
     */
    _restyleBubble (target) {
        const bubbleState = target.getCustomState(Scratch3LooksBlocks.STATE_KEY);
        const renderer = this.runtime.renderer;
        if (bubbleState && bubbleState.skinId && renderer && renderer.updateTextSkinStyle) {
            renderer.updateTextSkinStyle(bubbleState.skinId, target.bubbleStyle);
            this._positionBubble(target);
        }
    }

    setBubbleStyle (args, util) {
        this._setBubbleStyle(util.target, args.STYLE);
    }

    setBubbleColor (args, util) {
        this._setBubbleColor(util.target, args.PART, args.COLOR);
    }

    /*
     * 视频造型（「原版增强」里外观 ·「视频」那一组积木）。
     *
     * 每个角色、每个克隆体放自己的：积木第一次碰到一张视频造型时，给这个角色另开一份播放器
     * （renderer.createMediaInstance，一张新皮肤，记在 target.videoInstances），之后它穿这张造型
     * 穿的是自己那份。没被积木碰过的视频造型还是共用造型上那一张：静音、循环，只当会动的图看。
     * 克隆时照本体那几份当时的进度各抄一份（makeClone 调 _cloneVideos）；按停止、角色被删、
     * 离开舞台时收掉。
     *
     * 声音：自己那份的 <video> 接进音频引擎（createMediaElementSource → 增益 → 引擎输入），
     * 音量 = 角色音量 × 视频音量，每帧对一次。共用的那张一直静音。
     *
     * 「当 [视频] 播放结束」不轮询积木：每帧看一遍各份播放器，哪一份刚放完，就对那个角色按
     * 造型名和「任意视频」各发一次帽子。
     *
     * 不是视频的造型（图片、GIF）上这些积木什么都不做、读数是 0 / 假 —— 不报错，积木不该把脚本打断。
     */

    /**
     * 「[视频]」那个圆孔里的值落到哪张造型上：`_current_` 是当前造型，数字是第几张，字是造型名
     * （名字找不到再当数字试），和「换成造型」一样。
     * @param {!Target} target 角色。
     * @param {*} value 圆孔里的值。
     * @returns {?object} 视频造型；不是视频造型、找不到都是 null。
     */
    _videoCostume (target, value) {
        const costumes = target.getCostumes();
        let index;
        if (value === VIDEO_CURRENT || value === '' || value === null || typeof value === 'undefined') {
            index = target.currentCostume;
        } else if (typeof value === 'number') {
            index = Math.round(value) - 1;
        } else {
            index = target.getCostumeIndexByName(String(value));
            if (index < 0 && !(isNaN(value) || Cast.isWhiteSpace(value))) index = Math.round(Number(value)) - 1;
        }
        const costume = costumes[index];
        return costume && mediaKindOf(costume.dataFormat) === 'video' ? costume : null;
    }

    /**
     * 这个角色在这张造型上自己的那份播放器；还没有并且 create 时开一份。
     * @param {!Target} target 角色。
     * @param {!object} costume 视频造型。
     * @param {boolean} create 没有就开。
     * @returns {?object} 那一份；开不成（没有渲染器、皮肤还在装、份数到顶）是 null。
     */
    _videoEntry (target, costume, create) {
        const map = target.videoInstances;
        let entry = map ? map.get(costume) : null;
        if (entry && entry.base !== costume.skinId) {
            // 造型的皮肤换过（换了内容）：旧的那一份放的是旧视频，作废
            this._dropVideo(target, costume, entry, true);
            entry = null;
        }
        if (entry || !create) return entry || null;
        const renderer = this.runtime.renderer;
        if (!target.renderer || !renderer || typeof renderer.createMediaInstance !== 'function') return null;
        if (typeof costume.skinId !== 'number' || this._videoCount >= MAX_VIDEO_INSTANCES) return null;
        const skinId = renderer.createMediaInstance(costume.skinId);
        if (skinId === null) return null;
        entry = {skinId, base: costume.skinId, volume: 100, audio: null, gain: -1, ended: false, waiters: null};
        if (!target.videoInstances) target.videoInstances = new Map();
        target.videoInstances.set(costume, entry);
        this._videoCount++;
        this._videoTargets.add(target);
        this._connectVideoAudio(entry);
        // 正穿着这张：换成自己那份
        if (target.getCostumes()[target.currentCostume] === costume) target.setCostume(target.currentCostume);
        return entry;
    }

    /**
     * 积木要控制的那张皮肤：自己那份，开不成就退回共用的那张（份数到顶时大家一起动，总比不动好）。
     * @param {!Target} target 角色。
     * @param {*} value 圆孔里的值。
     * @param {boolean} create 没有自己那份就开一份（控制类积木）；读数的积木不开。
     * @returns {?number} 皮肤 id；不是视频造型、角色不在舞台上是 null。
     */
    _videoSkin (target, value, create) {
        const costume = this._videoCostume(target, value);
        if (!costume || !target.renderer || !this.runtime.renderer) return null;
        const entry = this._videoEntry(target, costume, create);
        if (entry) return entry.skinId;
        return typeof costume.skinId === 'number' ? costume.skinId : null;
    }

    /**
     * 把 <video> 的声音接进音频引擎。接不上（没有音频引擎、浏览器不让）就保持静音，画面照放。
     * @param {!object} entry 那一份播放器。
     */
    _connectVideoAudio (entry) {
        const engine = this.runtime.audioEngine;
        const renderer = this.runtime.renderer;
        const video = typeof renderer.mediaSkinElement === 'function' ? renderer.mediaSkinElement(entry.skinId) : null;
        if (!video || !engine || !engine.audioContext || typeof engine.getInputNode !== 'function') return;
        try {
            const context = engine.audioContext;
            const source = context.createMediaElementSource(video);
            const gain = context.createGain();
            gain.gain.value = 0;
            source.connect(gain);
            gain.connect(engine.getInputNode());
            entry.audio = {source, gain};
            video.muted = false;
        } catch (e) {
            // 一个 <video> 只能接一次；接不上就当没有声音
        }
    }

    _dropVideo (target, costume, entry, rebind) {
        const map = target.videoInstances;
        map.delete(costume);
        if (map.size === 0) {
            target.videoInstances = null;
            this._videoTargets.delete(target);
        }
        this._videoCount--;
        this._resolveVideoWaiters(entry);
        if (entry.audio) {
            entry.audio.source.disconnect();
            entry.audio.gain.disconnect();
        }
        // 先让角色穿回共用那张再销毁这张：drawable 不能穿着一张已经销毁的皮肤
        if (rebind && target.renderer && target.drawableID !== null &&
            target.getCostumes()[target.currentCostume] === costume) {
            target.setCostume(target.currentCostume);
        }
        if (this.runtime.renderer) this.runtime.renderer.destroySkin(entry.skinId);
    }

    /**
     * 收掉一个角色自己的全部视频播放器。
     * @param {!Target} target 角色。
     * @param {boolean} rebind 角色还在舞台上、要穿回共用那张（停止时）；删掉 / 离开舞台时不用。
     */
    _releaseVideos (target, rebind) {
        const map = target.videoInstances;
        if (!map) return;
        for (const [costume, entry] of Array.from(map)) this._dropVideo(target, costume, entry, rebind);
    }

    _releaseAllVideos () {
        for (const target of Array.from(this._videoTargets)) this._releaseVideos(target, true);
    }

    /**
     * 克隆体照本体此刻的样子各抄一份：同一个进度、速度、循环、音量，之后各放各的。
     * @param {!Target} clone 新的克隆体（已经有 drawable）。
     * @param {!Target} source 本体。
     */
    _cloneVideos (clone, source) {
        const renderer = this.runtime.renderer;
        if (!source.videoInstances || !clone.renderer || !renderer) return;
        for (const [costume, from] of Array.from(source.videoInstances)) {
            const info = renderer.mediaSkinInfo(from.skinId);
            const entry = this._videoEntry(clone, costume, true);
            if (!entry || !info) continue;
            entry.volume = from.volume;
            renderer.mediaSkinControl(entry.skinId, 'loop', info.loop);
            renderer.mediaSkinControl(entry.skinId, 'rate', info.rate);
            renderer.mediaSkinControl(entry.skinId, 'seek', info.time);
            if (!info.playing) renderer.mediaSkinControl(entry.skinId, 'pause');
        }
    }

    _resolveVideoWaiters (entry) {
        const waiters = entry.waiters;
        if (!waiters) return;
        entry.waiters = null;
        for (let i = 0; i < waiters.length; i++) waiters[i]();
    }

    /**
     * 每帧一次（BEFORE_EXECUTE）：对音量，看谁刚放完。
     */
    _onVideoFrame () {
        if (this._videoTargets.size === 0) return;
        const renderer = this.runtime.renderer;
        if (!renderer) return;
        for (const target of Array.from(this._videoTargets)) {
            const map = target.videoInstances;
            if (!map) continue;
            const current = target.getCostumes()[target.currentCostume];
            for (const [costume, entry] of Array.from(map)) {
                if (entry.audio) {
                    const gain = MathUtil.clamp(Cast.toNumber(target.volume), 0, 100) * entry.volume / 10000;
                    if (gain !== entry.gain) {
                        entry.audio.gain.gain.value = gain;
                        entry.gain = gain;
                    }
                }
                const info = renderer.mediaSkinInfo(entry.skinId);
                const ended = Boolean(info && info.ended);
                if (ended && !entry.ended) {
                    entry.ended = true;
                    this._resolveVideoWaiters(entry);
                    this.runtime.startHats('looks_whenvideoends', {VIDEO: costume.name}, target);
                    this.runtime.startHats('looks_whenvideoends', {VIDEO: VIDEO_ANY}, target);
                } else if (!ended) {
                    entry.ended = false;
                }
                // 「播放直到结束」等的那张被换下去了：换下去的视频不会往下放，不等了
                if (entry.waiters && costume !== current) this._resolveVideoWaiters(entry);
            }
        }
    }

    /**
     * 换成这张造型，从头放。
     * @param {!Target} target 角色。
     * @param {*} value 圆孔里的值。
     * @param {boolean} loop 放完从头再来；否则停在最后一帧。
     * @returns {?object} 自己那一份；不是视频造型、或者只能退回共用那张时是 null。
     */
    _playVideo (target, value, loop) {
        const costume = this._videoCostume(target, value);
        const renderer = this.runtime.renderer;
        if (!costume || !target.renderer || !renderer) return null;
        const entry = this._videoEntry(target, costume, true);
        // 重新放：前一次「播放直到结束」不再等
        if (entry) {
            this._resolveVideoWaiters(entry);
            entry.ended = false;
        }
        const skinId = entry ? entry.skinId : costume.skinId;
        renderer.mediaSkinControl(skinId, 'loop', loop);
        renderer.mediaSkinControl(skinId, 'restart');
        const index = target.getCostumes().indexOf(costume);
        if (index !== target.currentCostume) target.setCostume(index);
        return entry;
    }

    playVideo (args, util) {
        this._playVideo(util.target, args.VIDEO, false);
    }

    playVideoUntilDone (args, util) {
        const entry = this._playVideo(util.target, args.VIDEO, false);
        if (!entry) return;
        return new Promise(resolve => {
            if (!entry.waiters) entry.waiters = [];
            entry.waiters.push(resolve);
        });
    }

    loopVideo (args, util) {
        this._playVideo(util.target, args.VIDEO, true);
    }

    /** 「[暂停 / 继续 / 停止] [视频]」。停止是回到开头停住。 */
    videoControl (args, util) {
        const action = Cast.toString(args.ACTION);
        if (action !== 'pause' && action !== 'resume' && action !== 'stop') return;
        const skinId = this._videoSkin(util.target, args.VIDEO, true);
        if (skinId !== null) this.runtime.renderer.mediaSkinControl(skinId, action);
    }

    seekVideo (args, util) {
        const skinId = this._videoSkin(util.target, args.VIDEO, true);
        if (skinId !== null) this.runtime.renderer.mediaSkinControl(skinId, 'seek', Cast.toNumber(args.SECS));
    }

    /** 「将 [视频] 的 [速度 / 音量] 设为 ()」：速度是百分数，100 是原速（浏览器放得动 6% 到 1600%）；音量 0 到 100。 */
    setVideo (args, util) {
        const target = util.target;
        const value = Cast.toNumber(args.VALUE);
        const property = Cast.toString(args.PROPERTY);
        if (property === 'speed') {
            const skinId = this._videoSkin(target, args.VIDEO, true);
            if (skinId !== null) this.runtime.renderer.mediaSkinControl(skinId, 'rate', value / 100);
        } else if (property === 'volume') {
            const costume = this._videoCostume(target, args.VIDEO);
            const entry = costume && this._videoEntry(target, costume, true);
            if (entry) entry.volume = MathUtil.clamp(value, 0, 100);
        }
    }

    /** 「[视频] 的 [当前时间 / 总时长 / 速度 / 音量]」。 */
    getVideoInfo (args, util) {
        const target = util.target;
        const property = Cast.toString(args.PROPERTY);
        const costume = this._videoCostume(target, args.VIDEO);
        if (!costume) return 0;
        if (property === 'volume') {
            const entry = this._videoEntry(target, costume, false);
            return entry ? entry.volume : 100;
        }
        const skinId = this._videoSkin(target, args.VIDEO, false);
        const info = skinId === null ? null : this.runtime.renderer.mediaSkinInfo(skinId);
        if (!info) return 0;
        if (property === 'time') return Math.round(info.time * 100) / 100;
        if (property === 'duration') return Math.round(info.duration * 100) / 100;
        if (property === 'speed') return Math.round(info.rate * 10000) / 100;
        return 0;
    }

    /** 正在放，并且角色正穿着这张（换下去的视频是停着的）。 */
    isVideoPlaying (args, util) {
        const target = util.target;
        const costume = this._videoCostume(target, args.VIDEO);
        if (!costume || target.getCostumes()[target.currentCostume] !== costume) return false;
        const skinId = this._videoSkin(target, args.VIDEO, false);
        const info = skinId === null ? null : this.runtime.renderer.mediaSkinInfo(skinId);
        return Boolean(info && info.playing);
    }

    /*
     * 第一版的十块积木（只管当前造型）。积木栏里已经换成上面那一组，老作品里拖出来的照样能跑，
     * 改成走同一套「自己那份播放器」。
     */

    _legacyVideo (target, op, value) {
        const skinId = this._videoSkin(target, VIDEO_CURRENT, true);
        if (skinId !== null) this.runtime.renderer.mediaSkinControl(skinId, op, value);
    }

    _legacyVideoInfo (target) {
        const skinId = this._videoSkin(target, VIDEO_CURRENT, false);
        return skinId === null ? null : this.runtime.renderer.mediaSkinInfo(skinId);
    }

    videoPlay (args, util) {
        this._legacyVideo(util.target, 'restart');
    }

    videoPause (args, util) {
        this._legacyVideo(util.target, 'pause');
    }

    videoResume (args, util) {
        this._legacyVideo(util.target, 'resume');
    }

    videoSeek (args, util) {
        this._legacyVideo(util.target, 'seek', Cast.toNumber(args.SECS));
    }

    videoSpeed (args, util) {
        this._legacyVideo(util.target, 'rate', Cast.toNumber(args.SPEED) / 100);
    }

    videoLoop (args, util) {
        this._legacyVideo(util.target, 'loop', args.STATE === 'on');
    }

    getVideoTime (args, util) {
        const info = this._legacyVideoInfo(util.target);
        return info ? Math.round(info.time * 100) / 100 : 0;
    }

    getVideoDuration (args, util) {
        const info = this._legacyVideoInfo(util.target);
        return info ? Math.round(info.duration * 100) / 100 : 0;
    }

    isLegacyVideoPlaying (args, util) {
        const info = this._legacyVideoInfo(util.target);
        return Boolean(info && info.playing);
    }

    whenVideoEnded (args, util) {
        const info = this._legacyVideoInfo(util.target);
        return Boolean(info && info.ended);
    }

    getCostumeNumberName (args, util) {
        if (args.NUMBER_NAME === 'number') {
            return this._costumeNumber(util.target);
        }
        // Else return name
        return this._costumeName(util.target);
    }

    /**
     * 当前造型的编号，1 起。一张造型都没有时是 0。
     * @param {!Target} target 角色或舞台。
     * @returns {number} 编号。
     */
    _costumeNumber (target) { // used by compiler
        return target.getCostumes().length === 0 ? 0 : target.currentCostume + 1;
    }

    /**
     * 当前造型的名字。一张造型都没有时是空串。
     * @param {!Target} target 角色或舞台。
     * @returns {string} 名字。
     */
    _costumeName (target) { // used by compiler
        const costume = target.getCostumes()[target.currentCostume];
        return costume ? costume.name : '';
    }
}

module.exports = Scratch3LooksBlocks;
