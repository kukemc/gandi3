const ArgumentType = require('../../extension-support/argument-type');
const BlockType = require('../../extension-support/block-type');
const TargetType = require('../../extension-support/target-type');
const Cast = require('../../util/cast');
const Clone = require('../../util/clone');
const Color = require('../../util/color');
const formatMessage = require('format-message');
const MathUtil = require('../../util/math-util');
const log = require('../../util/log');
const StageLayering = require('../../engine/stage-layering');

/**
 * Icon svg to be displayed at the left edge of each extension block, encoded as a data URI.
 * @type {string}
 */
// eslint-disable-next-line max-len
const blockIconURI = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDAiIGhlaWdodD0iNDAiIHZpZXdCb3g9IjAgMCA0MCA0MCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU+cGVuLWljb248L3RpdGxlPjxnIHN0cm9rZT0iIzU3NUU3NSIgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik04Ljc1MyAzNC42MDJsLTQuMjUgMS43OCAxLjc4My00LjIzN2MxLjIxOC0yLjg5MiAyLjkwNy01LjQyMyA1LjAzLTcuNTM4TDMxLjA2NiA0LjkzYy44NDYtLjg0MiAyLjY1LS40MSA0LjAzMi45NjcgMS4zOCAxLjM3NSAxLjgxNiAzLjE3My45NyA0LjAxNUwxNi4zMTggMjkuNTljLTIuMTIzIDIuMTE2LTQuNjY0IDMuOC03LjU2NSA1LjAxMiIgZmlsbD0iI0ZGRiIvPjxwYXRoIGQ9Ik0yOS40MSA2LjExcy00LjQ1LTIuMzc4LTguMjAyIDUuNzcyYy0xLjczNCAzLjc2Ni00LjM1IDEuNTQ2LTQuMzUgMS41NDYiLz48cGF0aCBkPSJNMzYuNDIgOC44MjVjMCAuNDYzLS4xNC44NzMtLjQzMiAxLjE2NGwtOS4zMzUgOS4zYy4yODItLjI5LjQxLS42NjguNDEtMS4xMiAwLS44NzQtLjUwNy0xLjk2My0xLjQwNi0yLjg2OC0xLjM2Mi0xLjM1OC0zLjE0Ny0xLjgtNC4wMDItLjk5TDMwLjk5IDUuMDFjLjg0NC0uODQgMi42NS0uNDEgNC4wMzUuOTYuODk4LjkwNCAxLjM5NiAxLjk4MiAxLjM5NiAyLjg1NU0xMC41MTUgMzMuNzc0Yy0uNTczLjMwMi0xLjE1Ny41Ny0xLjc2NC44M0w0LjUgMzYuMzgybDEuNzg2LTQuMjM1Yy4yNTgtLjYwNC41My0xLjE4Ni44MzMtMS43NTcuNjkuMTgzIDEuNDQ4LjYyNSAyLjEwOCAxLjI4Mi42Ni42NTggMS4xMDIgMS40MTIgMS4yODcgMi4xMDIiIGZpbGw9IiM0Qzk3RkYiLz48cGF0aCBkPSJNMzYuNDk4IDguNzQ4YzAgLjQ2NC0uMTQuODc0LS40MzMgMS4xNjVsLTE5Ljc0MiAxOS42OGMtMi4xMyAyLjExLTQuNjczIDMuNzkzLTcuNTcyIDUuMDFMNC41IDM2LjM4bC45NzQtMi4zMTYgMS45MjUtLjgwOGMyLjg5OC0xLjIxOCA1LjQ0LTIuOSA3LjU3LTUuMDFsMTkuNzQzLTE5LjY4Yy4yOTItLjI5Mi40MzItLjcwMi40MzItMS4xNjUgMC0uNjQ2LS4yNy0xLjQtLjc4LTIuMTIyLjI1LjE3Mi41LjM3Ny43MzcuNjE0Ljg5OC45MDUgMS4zOTYgMS45ODMgMS4zOTYgMi44NTYiIGZpbGw9IiM1NzVFNzUiIG9wYWNpdHk9Ii4xNSIvPjxwYXRoIGQ9Ik0xOC40NSAxMi44M2MwIC41LS40MDQuOTA1LS45MDQuOTA1cy0uOTA1LS40MDUtLjkwNS0uOTA0YzAtLjUuNDA3LS45MDMuOTA2LS45MDMuNSAwIC45MDQuNDA0LjkwNC45MDR6IiBmaWxsPSIjNTc1RTc1Ii8+PC9nPjwvc3ZnPg==';

/**
 * Enum for pen color parameter values.
 * @readonly
 * @enum {string}
 */
const ColorParam = {
    COLOR: 'color',
    SATURATION: 'saturation',
    BRIGHTNESS: 'brightness',
    TRANSPARENCY: 'transparency'
};

/**
 * 「画笔 [ ]」能读的几项。颜色、饱和度、亮度和「将笔的 [颜色] 设为」同一个 0–100 标度；
 * 不透明度 = 100 − 透明度；hex 是当前颜色的 `#rrggbb`；粗细是笔的直径。
 * @readonly
 * @enum {string}
 */
const PenParam = {
    COLOR: 'color',
    SATURATION: 'saturation',
    BRIGHTNESS: 'brightness',
    OPACITY: 'opacity',
    HEX: 'hex',
    SIZE: 'size'
};

/**
 * 「图章 [ ]」下拉里的「本角色」。和「克隆 [自己]」一个值。
 * @type {string}
 */
const STAMP_MYSELF = '_myself_';

/**
 * Gandi 加的几块画笔积木的文案：[id, 中文, 英文]。原版那几块的翻译来自 scratch-l10n，
 * 这几块那里没有，所以自带一张表（和场景扩展一个做法）。
 * @type {Array.<Array.<string>>}
 */
const GANDI_STRINGS = [
    ['gandi.pen.stampSprite', '图章 [SPRITE]', 'stamp [SPRITE]'],
    ['gandi.pen.stampSprite.myself', '本角色', 'myself'],
    ['gandi.pen.isPenDown', '画笔落下?', 'pen down?'],
    ['gandi.pen.penParam', '画笔 [PARAM]', 'pen [PARAM]'],
    ['gandi.pen.penParam.color', '颜色', 'color'],
    ['gandi.pen.penParam.saturation', '饱和度', 'saturation'],
    ['gandi.pen.penParam.brightness', '亮度', 'brightness'],
    ['gandi.pen.penParam.opacity', '不透明度', 'opacity'],
    ['gandi.pen.penParam.hex', 'hex 代码', 'hex code'],
    ['gandi.pen.penParam.size', '粗细', 'size']
];
const GANDI_MESSAGES = {'zh-cn': {}, 'en': {}};
for (const [id, zh, en] of GANDI_STRINGS) {
    GANDI_MESSAGES['zh-cn'][id] = zh;
    GANDI_MESSAGES.en[id] = en;
}

/**
 * @typedef {object} PenState - the pen state associated with a particular target.
 * @property {Boolean} penDown - tracks whether the pen should draw for this target.
 * @property {number} color - the current color (hue) of the pen.
 * @property {PenAttributes} penAttributes - cached pen attributes for the renderer. This is the authoritative value for
 *   diameter but not for pen color.
 */

/**
 * Host for the Pen-related blocks in Scratch 3.0
 * @param {Runtime} runtime - the runtime instantiating this block package.
 * @constructor
 */
class Scratch3PenBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;

        /**
         * The ID of the renderer Drawable corresponding to the pen layer.
         * @type {int}
         * @private
         */
        this._penDrawableId = -1;

        /**
         * The ID of the renderer Skin corresponding to the pen layer.
         * @type {int}
         * @private
         */
        this._penSkinId = -1;

        this._onTargetCreated = this._onTargetCreated.bind(this);
        this._onTargetMoved = this._onTargetMoved.bind(this);

        // Gandi 加的那几块自己的文案（独立 namespace，换语言时自己重新 setup）
        this._gandiFormat = typeof runtime.getFormatMessage === 'function' ?
            runtime.getFormatMessage(GANDI_MESSAGES) : null;

        runtime.on('targetWasCreated', this._onTargetCreated);
        runtime.on('RUNTIME_DISPOSED', this.clear.bind(this));
    }

    /**
     * The default pen state, to be used when a target has no existing pen state.
     * @type {PenState}
     */
    static get DEFAULT_PEN_STATE () {
        return {
            penDown: false,
            color: 66.66,
            saturation: 100,
            brightness: 100,
            transparency: 0,
            _shade: 50, // Used only for legacy `change shade by` blocks
            penAttributes: {
                color4f: [0, 0, 1, 1],
                diameter: 1
            }
        };
    }


    /**
     * The minimum and maximum allowed pen size.
     * The maximum is twice the diagonal of the stage, so that even an
     * off-stage sprite can fill it.
     * @type {{min: number, max: number}}
     */
    static get PEN_SIZE_RANGE () {
        return {min: 1, max: 1200};
    }

    /**
     * The key to load & store a target's pen-related state.
     * @type {string}
     */
    static get STATE_KEY () {
        // tw: We've hardcoded this value in various places for slight performance gains
        // Make sure to update those if this changes.
        return 'Scratch.pen';
    }

    /**
     * 画笔粗细。原版卡在 PEN_SIZE_RANGE（1–1200）里，这里只要求它不是负数 ——
     * 画一条 0.2 的细线、或者拿画笔铺一整块底色，原版都做不到。
     * @param {number} requestedSize - the requested pen size.
     * @returns {number} the size to use.
     * @private
     */
    _clampPenSize (requestedSize) {
        return Math.max(0, requestedSize);
    }

    /**
     * Retrieve the ID of the renderer "Skin" corresponding to the pen layer. If
     * the pen Skin doesn't yet exist, create it.
     * @returns {int} the Skin ID of the pen layer, or -1 on failure.
     * @private
     */
    _getPenLayerID () {
        if (this._penSkinId < 0 && this.runtime.renderer) {
            this._penSkinId = this.runtime.renderer.createPenSkin();
            this._penDrawableId = this.runtime.renderer.createDrawable(StageLayering.PEN_LAYER);
            this.runtime.renderer.updateDrawableSkinId(this._penDrawableId, this._penSkinId);
        }
        return this._penSkinId;
    }

    /**
     * @param {Target} target - collect pen state for this target. Probably, but not necessarily, a RenderedTarget.
     * @returns {PenState} the mutable pen state associated with that target. This will be created if necessary.
     * @private
     */
    _getPenState (target) {
        let penState = target._customState['Scratch.pen'];
        if (!penState) {
            penState = Clone.simple(Scratch3PenBlocks.DEFAULT_PEN_STATE);
            target.setCustomState(Scratch3PenBlocks.STATE_KEY, penState);
        }
        return penState;
    }

    /**
     * When a pen-using Target is cloned, clone the pen state.
     * @param {Target} newTarget - the newly created target.
     * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
     * @listens Runtime#event:targetWasCreated
     * @private
     */
    _onTargetCreated (newTarget, sourceTarget) {
        if (sourceTarget) {
            const penState = sourceTarget.getCustomState(Scratch3PenBlocks.STATE_KEY);
            if (penState) {
                newTarget.setCustomState(Scratch3PenBlocks.STATE_KEY, Clone.simple(penState));
                if (penState.penDown) {
                    newTarget.onTargetMoved = this._onTargetMoved;
                }
            }
        }
    }

    /**
     * Handle a target which has moved. This only fires when the pen is down.
     * @param {RenderedTarget} target - the target which has moved.
     * @param {number} oldX - the previous X position.
     * @param {number} oldY - the previous Y position.
     * @param {boolean} isForce - whether the movement was forced.
     * @private
     */
    _onTargetMoved (target, oldX, oldY, isForce) {
        // Only move the pen if the movement isn't forced (ie. dragged).
        if (!isForce) {
            const penSkinId = this._penSkinOf(target);
            if (penSkinId >= 0) {
                const penState = this._getPenState(target);
                this.runtime.renderer.penLine(penSkinId, penState.penAttributes, oldX, oldY, target.x, target.y, target.drawableID);
                this.runtime.requestRedraw();
            }
        }
    }

    /**
     * @param {!Target} target 要落笔的 target
     * @returns {boolean} 是不是后台场景的 target（跨场景角色是全局单例，恒算前台）
     * @private
     */
    _isBackground (target) {
        const scenes = this.runtime.scenes;
        return !!(scenes && target && !scenes.isForeground(target));
    }

    /**
     * 这个 target 落笔画在哪张画笔层上：前台场景是舞台那张；后台场景是它自己的那张（scenes.views 管，
     * 放在它的离屏组里，画中画里看得见、换到舞台上跟着过去），不会画到用户正看着的场景上。
     * 只有一个场景在场时就是舞台那张，行为与从前相同。
     * @param {!Target} target 要落笔的 target
     * @returns {int} 皮肤 id；建不出来是 -1
     * @private
     */
    _penSkinOf (target) {
        if (!this._isBackground(target)) return this._getPenLayerID();
        const views = this.runtime.scenes.views;
        return views ? views.penSkinFor(this.runtime.scenes.sceneIdOf(target)) : -1;
    }

    /**
     * Wrap a color input into the range (0,100).
     * @param {number} value - the value to be wrapped.
     * @returns {number} the wrapped value.
     * @private
     */
    _wrapColor (value) {
        return MathUtil.wrapClamp(value, 0, 100);
    }

    /**
     * Initialize color parameters menu with localized strings
     * @returns {array} of the localized text and values for each menu element
     * @private
     */
    _initColorParam () {
        return [
            {
                text: formatMessage({
                    id: 'pen.colorMenu.color',
                    default: 'color',
                    description: 'label for color element in color picker for pen extension'
                }),
                value: ColorParam.COLOR
            },
            {
                text: formatMessage({
                    id: 'pen.colorMenu.saturation',
                    default: 'saturation',
                    description: 'label for saturation element in color picker for pen extension'
                }),
                value: ColorParam.SATURATION
            },
            {
                text: formatMessage({
                    id: 'pen.colorMenu.brightness',
                    default: 'brightness',
                    description: 'label for brightness element in color picker for pen extension'
                }),
                value: ColorParam.BRIGHTNESS
            },
            {
                text: formatMessage({
                    id: 'pen.colorMenu.transparency',
                    default: 'transparency',
                    description: 'label for transparency element in color picker for pen extension'
                }),
                value: ColorParam.TRANSPARENCY

            }
        ];
    }

    /**
     * Clamp a pen color parameter to the range (0,100).
     * @param {number} value - the value to be clamped.
     * @returns {number} the clamped value.
     * @private
     */
    _clampColorParam (value) {
        return MathUtil.clamp(value, 0, 100);
    }

    /**
     * Convert an alpha value to a pen transparency value.
     * Alpha ranges from 0 to 1, where 0 is transparent and 1 is opaque.
     * Transparency ranges from 0 to 100, where 0 is opaque and 100 is transparent.
     * @param {number} alpha - the input alpha value.
     * @returns {number} the transparency value.
     * @private
     */
    _alphaToTransparency (alpha) {
        return (1.0 - alpha) * 100.0;
    }

    /**
     * Convert a pen transparency value to an alpha value.
     * Alpha ranges from 0 to 1, where 0 is transparent and 1 is opaque.
     * Transparency ranges from 0 to 100, where 0 is opaque and 100 is transparent.
     * @param {number} transparency - the input transparency value.
     * @returns {number} the alpha value.
     * @private
     */
    _transparencyToAlpha (transparency) {
        return 1.0 - (transparency / 100.0);
    }

    /**
     * Gandi 那几块的文案。
     * @param {string} id 文案 id
     * @returns {string} 当前语言的文案（英文兜底）
     * @private
     */
    _gandiText (id) {
        const fallback = GANDI_MESSAGES.en[id];
        return this._gandiFormat ? this._gandiFormat({id, default: fallback}) : fallback;
    }

    /**
     * 「图章 [ ]」的下拉：本角色，然后是别的角色（和「克隆 [自己]」那一个下拉一样的排法）。
     * @param {?string} editingTargetId 正在编辑的 target
     * @returns {Array.<object>} 菜单项
     * @private
     */
    _getStampSpriteMenu (editingTargetId) {
        const items = [{text: this._gandiText('gandi.pen.stampSprite.myself'), value: STAMP_MYSELF}];
        const editing = editingTargetId ? this.runtime.getTargetById(editingTargetId) : null;
        const mine = editing && editing.sprite;
        for (const target of this.runtime.targets) {
            if (!target.isOriginal || target.isStage || !target.sprite || target.sprite === mine) continue;
            items.push({text: target.sprite.name, value: target.sprite.name});
        }
        return items;
    }

    /**
     * @returns {Array.<object>} 「画笔 [ ]」的下拉
     * @private
     */
    _initPenParamMenu () {
        return [PenParam.COLOR, PenParam.SATURATION, PenParam.BRIGHTNESS, PenParam.OPACITY, PenParam.HEX,
            PenParam.SIZE].map(value => ({text: this._gandiText(`gandi.pen.penParam.${value}`), value}));
    }

    /**
     * @returns {object} metadata for this extension and its blocks.
     */
    getInfo () {
        return {
            id: 'pen',
            name: formatMessage({
                id: 'pen.categoryName',
                default: 'Pen',
                description: 'Label for the pen extension category'
            }),
            blockIconURI: blockIconURI,
            blocks: [
                // tw: additional message when on the stage for clarity
                {
                    blockType: BlockType.LABEL,
                    text: formatMessage({
                        id: 'tw.pen.stageSelected',
                        default: 'Stage selected: less pen blocks',
                        description: 'Label that appears in the Pen category when the stage is selected'
                    }),
                    filter: [TargetType.STAGE]
                },
                {
                    opcode: 'clear',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.clear',
                        default: 'erase all',
                        description: 'erase all pen trails and stamps'
                    })
                },
                {
                    opcode: 'stamp',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.stamp',
                        default: 'stamp',
                        description: 'render current costume on the background'
                    }),
                    filter: [TargetType.SPRITE]
                },
                // Gandi：把指定角色此刻的样子印上去。gandiEnhanced：「原版增强」关着时不进积木栏
                {
                    opcode: 'stampSprite',
                    blockType: BlockType.COMMAND,
                    text: this._gandiText('gandi.pen.stampSprite'),
                    arguments: {
                        SPRITE: {
                            type: ArgumentType.STRING,
                            menu: 'stampSprite',
                            defaultValue: STAMP_MYSELF
                        }
                    },
                    filter: [TargetType.SPRITE],
                    gandiEnhanced: true
                },
                {
                    opcode: 'penDown',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.penDown',
                        default: 'pen down',
                        description: 'start leaving a trail when the sprite moves'
                    }),
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'penUp',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.penUp',
                        default: 'pen up',
                        description: 'stop leaving a trail behind the sprite'
                    }),
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'isPenDown',
                    blockType: BlockType.BOOLEAN,
                    text: this._gandiText('gandi.pen.isPenDown'),
                    filter: [TargetType.SPRITE],
                    disableMonitor: true,
                    gandiEnhanced: true
                },
                {
                    opcode: 'setPenColorToColor',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.setColor',
                        default: 'set pen color to [COLOR]',
                        description: 'set the pen color to a particular (RGB) value'
                    }),
                    arguments: {
                        COLOR: {
                            type: ArgumentType.COLOR
                        }
                    },
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'changePenColorParamBy',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.changeColorParam',
                        default: 'change pen [COLOR_PARAM] by [VALUE]',
                        description: 'change the state of a pen color parameter'
                    }),
                    arguments: {
                        COLOR_PARAM: {
                            type: ArgumentType.STRING,
                            menu: 'colorParam',
                            defaultValue: ColorParam.COLOR
                        },
                        VALUE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 10
                        }
                    },
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'setPenColorParamTo',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.setColorParam',
                        default: 'set pen [COLOR_PARAM] to [VALUE]',
                        description: 'set the state for a pen color parameter e.g. saturation'
                    }),
                    arguments: {
                        COLOR_PARAM: {
                            type: ArgumentType.STRING,
                            menu: 'colorParam',
                            defaultValue: ColorParam.COLOR
                        },
                        VALUE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 50
                        }
                    },
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'changePenSizeBy',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.changeSize',
                        default: 'change pen size by [SIZE]',
                        description: 'change the diameter of the trail left by a sprite'
                    }),
                    arguments: {
                        SIZE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 1
                        }
                    },
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'setPenSizeTo',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.setSize',
                        default: 'set pen size to [SIZE]',
                        description: 'set the diameter of a trail left by a sprite'
                    }),
                    arguments: {
                        SIZE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 1
                        }
                    },
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'penParam',
                    blockType: BlockType.REPORTER,
                    text: this._gandiText('gandi.pen.penParam'),
                    arguments: {
                        PARAM: {
                            type: ArgumentType.STRING,
                            menu: 'penParam',
                            defaultValue: PenParam.COLOR
                        }
                    },
                    filter: [TargetType.SPRITE],
                    disableMonitor: true,
                    gandiEnhanced: true
                },
                /* Legacy blocks, should not be shown in flyout */
                {
                    opcode: 'setPenShadeToNumber',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.setShade',
                        default: 'set pen shade to [SHADE]',
                        description: 'legacy pen blocks - set pen shade'
                    }),
                    arguments: {
                        SHADE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 1
                        }
                    },
                    hideFromPalette: true
                },
                {
                    opcode: 'changePenShadeBy',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.changeShade',
                        default: 'change pen shade by [SHADE]',
                        description: 'legacy pen blocks - change pen shade'
                    }),
                    arguments: {
                        SHADE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 1
                        }
                    },
                    hideFromPalette: true
                },
                {
                    opcode: 'setPenHueToNumber',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.setHue',
                        default: 'set pen color to [HUE]',
                        description: 'legacy pen blocks - set pen color to number'
                    }),
                    arguments: {
                        HUE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 1
                        }
                    },
                    hideFromPalette: true
                },
                {
                    opcode: 'changePenHueBy',
                    blockType: BlockType.COMMAND,
                    text: formatMessage({
                        id: 'pen.changeHue',
                        default: 'change pen color by [HUE]',
                        description: 'legacy pen blocks - change pen color'
                    }),
                    arguments: {
                        HUE: {
                            type: ArgumentType.NUMBER,
                            defaultValue: 1
                        }
                    },
                    hideFromPalette: true
                }
            ],
            menus: {
                colorParam: {
                    acceptReporters: true,
                    items: this._initColorParam()
                },
                stampSprite: {
                    acceptReporters: true,
                    items: '_getStampSpriteMenu'
                },
                // 字段（不收积木）：编译期就定了读哪一项
                penParam: {
                    acceptReporters: false,
                    items: this._initPenParamMenu()
                }
            }
        };
    }

    /**
     * The pen "clear" block clears the pen layer's contents.
     */
    clear () { // used by compiler
        // 编译产物直接调本函数、手里没有 util，只能问执行期场景上下文（sequencer 每步一条线程时设的）。
        // 只有一个场景在场时它恒为 null，行为与从前逐字节相同；场景切换里的清画笔也走这条空路径。
        const ctx = this.runtime._sceneCtx;
        const scenes = this.runtime.scenes;
        if (ctx && scenes && ctx.id !== scenes.currentId) {
            // 后台场景擦它自己那张（没画过就没有，不用建）
            const own = scenes.views ? scenes.views.penSkinIfAny(ctx.id) : -1;
            if (own >= 0) {
                this.runtime.renderer.penClear(own);
                this.runtime.requestRedraw();
            }
            return;
        }
        const penSkinId = this._getPenLayerID();
        if (penSkinId >= 0) {
            this.runtime.renderer.penClear(penSkinId);
            this.runtime.requestRedraw();
        }
    }

    /**
     * The pen "stamp" block stamps the current drawable's image onto the pen layer.
     * @param {object} args - the block arguments.
     * @param {object} util - utility object provided by the runtime.
     */
    stamp (args, util) {
        this._stamp(util.target);
    }
    _stamp (target) { // used by compiler
        const penSkinId = this._penSkinOf(target);
        if (penSkinId >= 0) {
            this.runtime.renderer.penStamp(penSkinId, target.drawableID);
            this.runtime.requestRedraw();
        }
    }

    /**
     * 「图章 [角色]」：把那个角色此刻的样子印到画笔层上，和它自己执行「图章」印出来的一样
     * （隐藏着也印 —— 原版的「图章」就不看显示与否）。
     * @param {object} args - the block arguments.
     * @param {object} util - utility object provided by the runtime.
     */
    stampSprite (args, util) {
        this._stampSprite(util.target, Cast.toString(args.SPRITE));
    }

    /**
     * 「本角色」就是执行这块积木的那一个（克隆体印它自己）；别的角色印它的本体，和原版
     * 「移到 [角色]」「面向 [角色]」一样按名字找。找不到就什么都不做。
     * @param {!Target} target 执行这块积木的 target
     * @param {string} name 角色名，或者 `_myself_`
     */
    _stampSprite (target, name) { // used by compiler
        if (name === STAMP_MYSELF) {
            this._stamp(target);
            return;
        }
        let source = this.runtime.getSpriteTargetByName(name);
        if (source && !source.isOriginal && source.sprite) {
            source = source.sprite.clones.find(clone => clone.isOriginal) || source;
        }
        if (!source || source.isStage) return;
        // 印在执行这块积木的那个场景的画笔层上
        const penSkinId = this._penSkinOf(target);
        if (penSkinId >= 0) {
            this.runtime.renderer.penStamp(penSkinId, source.drawableID);
            this.runtime.requestRedraw();
        }
    }

    /**
     * 「画笔落下?」
     * @param {object} args - the block arguments.
     * @param {object} util - utility object provided by the runtime.
     * @returns {boolean} 这个 target 的笔是不是落着
     */
    isPenDown (args, util) {
        return this._getPenState(util.target).penDown;
    }

    /**
     * 「画笔 [颜色]」
     * @param {object} args - the block arguments.
     * @param {object} util - utility object provided by the runtime.
     * @returns {number|string} 那一项的值
     */
    penParam (args, util) {
        return this._getPenParam(util.target, Cast.toString(args.PARAM));
    }

    /**
     * 读画笔的一项。编译器对认得的几项直接内联读属性，只有认不得的才调这里 —— 两边的
     * 结果必须一样，改这里要同步改 jsgen 的 `pen.param`。
     * @param {!Target} target target
     * @param {string} param PenParam 里的一项
     * @returns {number|string} 值；认不得的一项给 0
     */
    _getPenParam (target, param) { // used by compiler
        const penState = this._getPenState(target);
        switch (param) {
        case PenParam.COLOR: return penState.color;
        case PenParam.SATURATION: return penState.saturation;
        case PenParam.BRIGHTNESS: return penState.brightness;
        case PenParam.OPACITY: return 100 - penState.transparency;
        case PenParam.HEX: return this._penHex(penState);
        case PenParam.SIZE: return penState.penAttributes.diameter;
        default: return 0;
        }
    }

    /**
     * 当前笔色的 `#rrggbb`。取渲染器用的那份 color4f：「将笔的颜色设为 (■)」时它是精确的 RGB，
     * 按 HSV 换算回来会差一两个数。
     * @param {PenState} penState 画笔状态
     * @returns {string} 小写的 #rrggbb
     */
    _penHex (penState) { // used by compiler
        const color4f = penState.penAttributes.color4f;
        let hex = '#';
        for (let i = 0; i < 3; i++) {
            const byte = Math.max(0, Math.min(255, Math.round(color4f[i] * 255))) || 0;
            hex += (byte < 16 ? '0' : '') + byte.toString(16);
        }
        return hex;
    }

    /**
     * The pen "pen down" block causes the target to leave pen trails on future motion.
     * @param {object} args - the block arguments.
     * @param {object} util - utility object provided by the runtime.
     */
    penDown (args, util) {
        this._penDown(util.target);
    }
    _penDown (target) { // used by compiler
        const penState = this._getPenState(target);

        if (!penState.penDown) {
            penState.penDown = true;
            target.onTargetMoved = this._onTargetMoved;
        }

        const penSkinId = this._penSkinOf(target);
        if (penSkinId >= 0) {
            this.runtime.renderer.penPoint(penSkinId, penState.penAttributes, target.x, target.y, target.drawableID);
            this.runtime.requestRedraw();
        }
    }

    /**
     * The pen "pen up" block stops the target from leaving pen trails.
     * @param {object} args - the block arguments.
     * @param {object} util - utility object provided by the runtime.
     */
    penUp (args, util) {
        this._penUp(util.target);
    }
    _penUp (target) { // used by compiler
        const penState = this._getPenState(target);

        if (penState.penDown) {
            penState.penDown = false;
            target.onTargetMoved = null;
        }
    }

    /**
     * The pen "set pen color to {color}" block sets the pen to a particular RGB color.
     * The transparency is reset to 0.
     * @param {object} args - the block arguments.
     *  @property {int} COLOR - the color to set, expressed as a 24-bit RGB value (0xRRGGBB).
     * @param {object} util - utility object provided by the runtime.
     */
    setPenColorToColor (args, util) {
        this._setPenColorToColor(args.COLOR, util.target);
    }
    _canBatch (target) {
        return !target.visible && !target.isStage && !target.isModule && !target.dragging &&
            !this.runtime.runtimeOptions.fencing && this.runtime.renderer &&
            (!target.onTargetMoved || target.onTargetMoved === this._onTargetMoved);
    }

    // No block in the batch observes intermediate motion or pen state. Pass
    // adjacent colour/move pairs to the renderer in order. Leave the final
    // pair to the normal path to update HSV, drawable and collision state.
    _drawBatch (target, commands) {
        const state = this._getPenState(target);
        const renderer = this.runtime.renderer;
        for (let i = 0; i < commands.length; i += 3) {
            const op = commands[i];
            if (op === 1) {
                if (state.penDown && renderer.penLines && commands[i + 3] === 2) {
                    let end = i;
                    while (commands[end + 6] === 1 && commands[end + 9] === 2) end += 6;
                    if (end > i) {
                        const id = this._penSkinOf(target);
                        if (id >= 0) {
                            renderer.penLines(id, state.penAttributes.diameter, target.x, target.y,
                                commands, i, end, target.drawableID);
                            target.x = commands[end - 2];
                            target.y = commands[end - 1];
                            i = end;
                        }
                    }
                }
                this._setPenColorToColor(commands[i + 1], target);
            } else if (op === 2) target.setXY(commands[i + 1], commands[i + 2]);
            else if (op === 3) this._penDown(target);
            else if (op === 4) this._penUp(target);
            else if (op === 5) this._setOrChangeColorParam('transparency', commands[i + 1], state, false);
            else if (op === 6) target.interpolationData = null;
        }
    }

    _setPenColorToColor (color, target) { // used by compiler
        const penState = this._getPenState(target);
        const rgb = Cast.toRgbColorObject(color);
        const hsv = Color.rgbToHsv(rgb);
        penState.color = (hsv.h / 360) * 100;
        penState.saturation = hsv.s * 100;
        penState.brightness = hsv.v * 100;
        if (Object.prototype.hasOwnProperty.call(rgb, 'a')) {
            penState.transparency = 100 * (1 - (rgb.a / 255.0));
        } else {
            penState.transparency = 0;
        }

        // Set the legacy "shade" value the same way scratch 2 did.
        penState._shade = penState.brightness / 2;

        // The RGB is known exactly here, so fill the cached colour from it directly rather than
        // converting the HSV we just derived back into RGB (which is what _updatePenColor does).
        const color4f = penState.penAttributes.color4f;
        color4f[0] = rgb.r / 255.0;
        color4f[1] = rgb.g / 255.0;
        color4f[2] = rgb.b / 255.0;
        color4f[3] = this._transparencyToAlpha(penState.transparency);
    }

    /**
     * Update the cached color from the color, saturation, brightness and transparency values
     * in the provided PenState object.
     * @param {PenState} penState - the pen state to update.
     * @private
     */
    _updatePenColor (penState) {
        const rgb = Color.hsvToRgb({
            h: penState.color * 360 / 100,
            s: penState.saturation / 100,
            v: penState.brightness / 100
        });
        penState.penAttributes.color4f[0] = rgb.r / 255.0;
        penState.penAttributes.color4f[1] = rgb.g / 255.0;
        penState.penAttributes.color4f[2] = rgb.b / 255.0;
        penState.penAttributes.color4f[3] = this._transparencyToAlpha(penState.transparency);
    }

    /**
     * Set or change a single color parameter on the pen state, and update the pen color.
     * @param {ColorParam} param - the name of the color parameter to set or change.
     * @param {number} value - the value to set or change the param by.
     * @param {PenState} penState - the pen state to update.
     * @param {boolean} change - if true change param by value, if false set param to value.
     * @private
     */
    _setOrChangeColorParam (param, value, penState, change) { // used by compiler
        switch (param) {
        case ColorParam.COLOR:
            penState.color = this._wrapColor(value + (change ? penState.color : 0));
            break;
        case ColorParam.SATURATION:
            penState.saturation = this._clampColorParam(value + (change ? penState.saturation : 0));
            break;
        case ColorParam.BRIGHTNESS:
            penState.brightness = this._clampColorParam(value + (change ? penState.brightness : 0));
            break;
        case ColorParam.TRANSPARENCY:
            penState.transparency = this._clampColorParam(value + (change ? penState.transparency : 0));
            break;
        default:
            log.warn(`Tried to set or change unknown color parameter: ${param}`);
        }
        this._updatePenColor(penState);
    }

    /**
     * The "change pen {ColorParam} by {number}" block changes one of the pen's color parameters
     * by a given amound.
     * @param {object} args - the block arguments.
     *  @property {ColorParam} COLOR_PARAM - the name of the selected color parameter.
     *  @property {number} VALUE - the amount to change the selected parameter by.
     * @param {object} util - utility object provided by the runtime.
     */
    changePenColorParamBy (args, util) {
        const penState = this._getPenState(util.target);
        this._setOrChangeColorParam(args.COLOR_PARAM, Cast.toNumber(args.VALUE), penState, true);
    }

    /**
     * The "set pen {ColorParam} to {number}" block sets one of the pen's color parameters
     * to a given amound.
     * @param {object} args - the block arguments.
     *  @property {ColorParam} COLOR_PARAM - the name of the selected color parameter.
     *  @property {number} VALUE - the amount to set the selected parameter to.
     * @param {object} util - utility object provided by the runtime.
     */
    setPenColorParamTo (args, util) {
        const penState = this._getPenState(util.target);
        this._setOrChangeColorParam(args.COLOR_PARAM, Cast.toNumber(args.VALUE), penState, false);
    }

    /**
     * The pen "change pen size by {number}" block changes the pen size by the given amount.
     * @param {object} args - the block arguments.
     *  @property {number} SIZE - the amount of desired size change.
     * @param {object} util - utility object provided by the runtime.
     */
    changePenSizeBy (args, util) {
        this._changePenSizeBy(Cast.toNumber(args.SIZE), util.target);
    }
    _changePenSizeBy (size, target) { // used by compiler
        const penAttributes = this._getPenState(target).penAttributes;
        penAttributes.diameter = this._clampPenSize(penAttributes.diameter + size);
    }

    /**
     * The pen "set pen size to {number}" block sets the pen size to the given amount.
     * @param {object} args - the block arguments.
     *  @property {number} SIZE - the amount of desired size change.
     * @param {object} util - utility object provided by the runtime.
     */
    setPenSizeTo (args, util) {
        this._setPenSizeTo(Cast.toNumber(args.SIZE), util.target);
    }
    _setPenSizeTo (size, target) { // used by compiler
        const penAttributes = this._getPenState(target).penAttributes;
        penAttributes.diameter = this._clampPenSize(size);
    }

    /* LEGACY OPCODES */
    /**
     * Scratch 2 "hue" param is equivelant to twice the new "color" param.
     * @param {object} args - the block arguments.
     *  @property {number} HUE - the amount to set the hue to.
     * @param {object} util - utility object provided by the runtime.
     */
    setPenHueToNumber (args, util) {
        this._setPenHueToNumber(Cast.toNumber(args.HUE), util.target);
    }
    _setPenHueToNumber (hueValue, target) {
        const penState = this._getPenState(target);
        const colorValue = hueValue / 2;
        this._setOrChangeColorParam(ColorParam.COLOR, colorValue, penState, false);
        this._setOrChangeColorParam(ColorParam.TRANSPARENCY, 0, penState, false);
        this._legacyUpdatePenColor(penState);
    }

    /**
     * Scratch 2 "hue" param is equivelant to twice the new "color" param.
     * @param {object} args - the block arguments.
     *  @property {number} HUE - the amount of desired hue change.
     * @param {object} util - utility object provided by the runtime.
     */
    changePenHueBy (args, util) {
        this._changePenHueBy(Cast.toNumber(args.HUE), util.target);
    }
    _changePenHueBy (hueChange, target) { // used by compiler
        const penState = this._getPenState(target);
        const colorChange = hueChange / 2;
        this._setOrChangeColorParam(ColorParam.COLOR, colorChange, penState, true);

        this._legacyUpdatePenColor(penState);
    }

    /**
     * Use legacy "set shade" code to calculate RGB value for shade,
     * then convert back to HSV and store those components.
     * It is important to also track the given shade in penState._shade
     * because it cannot be accurately backed out of the new HSV later.
     * @param {object} args - the block arguments.
     *  @property {number} SHADE - the amount to set the shade to.
     * @param {object} util - utility object provided by the runtime.
     */
    setPenShadeToNumber (args, util) {
        this._setPenShadeToNumber(Cast.toNumber(args.SHADE), util.target);
    }
    _setPenShadeToNumber (shade, target) {
        const penState = this._getPenState(target);
        let newShade = Cast.toNumber(shade);

        // Wrap clamp the new shade value the way scratch 2 did.
        newShade = newShade % 200;
        if (newShade < 0) newShade += 200;

        // And store the shade that was used to compute this new color for later use.
        penState._shade = newShade;

        this._legacyUpdatePenColor(penState);
    }

    /**
     * Because "shade" cannot be backed out of hsv consistently, use the previously
     * stored penState._shade to make the shade change.
     * @param {object} args - the block arguments.
     *  @property {number} SHADE - the amount of desired shade change.
     * @param {object} util - utility object provided by the runtime.
     */
    changePenShadeBy (args, util) {
        this._changePenShadeBy(args.SHADE, util.target);
    }
    _changePenShadeBy (shade, target) {
        const penState = this._getPenState(target);
        const shadeChange = Cast.toNumber(shade);
        this._setPenShadeToNumber(penState._shade + shadeChange, target);
    }

    /**
     * Update the pen state's color from its hue & shade values, Scratch 2.0 style.
     * @param {object} penState - update the HSV & RGB values in this pen state from its hue & shade values.
     * @private
     */
    _legacyUpdatePenColor (penState) {
        // Create the new color in RGB using the scratch 2 "shade" model
        let rgb = Color.hsvToRgb({h: penState.color * 360 / 100, s: 1, v: 1});
        const shade = (penState._shade > 100) ? 200 - penState._shade : penState._shade;
        if (shade < 50) {
            rgb = Color.mixRgb(Color.RGB_BLACK, rgb, (10 + shade) / 60);
        } else {
            rgb = Color.mixRgb(rgb, Color.RGB_WHITE, (shade - 50) / 60);
        }

        // Update the pen state according to new color
        const hsv = Color.rgbToHsv(rgb);
        penState.color = 100 * hsv.h / 360;
        penState.saturation = 100 * hsv.s;
        penState.brightness = 100 * hsv.v;

        this._updatePenColor(penState);
    }
}

module.exports = Scratch3PenBlocks;
