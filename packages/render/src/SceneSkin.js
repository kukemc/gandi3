const twgl = require('twgl.js');

const Skin = require('./Skin');

/**
 * 场景画面：一张离屏帧缓冲，装着某个场景此刻的样子，给角色当造型穿（小地图、画中画、传送门）。
 *
 * 两种：
 *  - **画面**（`_source === null`）：每帧由 `RenderWebGL._renderSceneSkins` 把那个场景的 drawable
 *    （离屏组，或前台场景就是主绘制表）按镜头画进来。同一个（场景, 镜头）被几个角色看时共用一张。
 *  - **按造型裁切**（`_source` 是一张画面皮肤）：每个角色各一张，把画面拷过来再乘上角色原造型的 alpha
 *    （`blendFunc(ZERO, SRC_ALPHA)`），于是剪影、碰撞、点选天然就是裁切后的形状。尺寸和旋转中心
 *    跟着那张造型，角色看起来和穿原造型时一样大。
 *
 * 对穿它的角色来说它就是一张位图：位置、大小、旋转、特效都照常。剪影在有人问碰撞时才读回
 * （和画笔层一样），渲染器每画一次就把它标脏。
 */
class SceneSkin extends Skin {
    /**
     * @param {int} id 皮肤 id。
     * @param {RenderWebGL} renderer 渲染器。
     * @param {?string} key 画哪个离屏组；null 表示前台场景（主绘制表）。
     * @param {?SceneSkin} source 按造型裁切时，画面来自哪一张。
     * @param {?int} maskSkinId 裁切用的造型皮肤。
     */
    constructor (id, renderer, key, source, maskSkinId) {
        super(id);
        /** @type {RenderWebGL} */
        this._renderer = renderer;
        /** @type {?string} */
        this.key = typeof key === 'undefined' ? null : key;
        /** @type {?SceneSkin} */
        this._source = source || null;
        /** @type {?int} */
        this.maskSkinId = typeof maskSkinId === 'number' ? maskSkinId : null;
        /**
         * 镜头：看那个场景的哪一块。缩放 1 = 整个舞台正好铺满。
         * @type {{x: number, y: number, zoom: number}}
         */
        this.camera = {x: 0, y: 0, zoom: 1};
        /** 逻辑尺寸（舞台单位），角色「100% 大小」就是这么大。 */
        this._logicalSize = [0, 0];
        /** 纹理像素尺寸。 */
        this._pixelSize = [0, 0];
        /** @type {?object} twgl framebufferInfo */
        this._framebuffer = null;
        this._silhouetteDirty = true;
        this._silhouettePixels = null;
        this._silhouetteImageData = null;
        /** 这一帧有人要它（裁切皮肤替它的来源记一笔），见 RenderWebGL._renderSceneSkins。 */
        this._wantedFrame = -1;
        /** 投影矩阵，每帧原地改，不新建。 */
        this._projection = twgl.m4.identity();
        /**
         * 画这张皮肤时要跳过的 drawable：穿着它自己、或穿着以它为来源的裁切皮肤的那些。
         * 不跳过就是一边读一边写同一张纹理（WebGL 报错，画面是未定义的）。只在列表里真有
         * 这种角色时才交给 _drawThese（带 filter 的那一遍不成批）。
         * @param {int} drawableID drawable。
         * @returns {boolean} 画不画。
         */
        this.filter = drawableID => {
            const drawable = renderer._allDrawables[drawableID];
            const skin = drawable && drawable.skin;
            return !(skin === this || (skin instanceof SceneSkin && skin._source === this));
        };
        this.setEmptyImageData();
        this._ensureSize();
    }

    dispose () {
        this._renderer._sceneSkins.delete(this);
        this._deleteTarget();
        this._source = null;
        super.dispose();
    }

    /** @returns {Array<number>} 逻辑尺寸。 */
    get size () {
        return this._logicalSize;
    }

    /** @returns {Array<number>} 旋转中心：画面是中心；裁切的跟着那张造型。 */
    get rotationCenter () {
        return this._rotationCenter;
    }

    /** 它是一块画面，不是造型：缩小显示时线性采样，不然一缩就全是锯齿。 */
    get isDrawingSurface () {
        return true;
    }

    /** @returns {number} 纹素 : 原始单位 */
    get texelScale () {
        return this._logicalSize[0] > 0 ? this._pixelSize[0] / this._logicalSize[0] : 1;
    }

    /** @returns {?Skin} 裁切用的造型皮肤（还在的话）。 */
    get maskSkin () {
        if (this.maskSkinId === null) return null;
        return this._renderer._allSkins[this.maskSkinId] || null;
    }

    /**
     * @param {Array<number>} scale 缩放（不用）。
     * @returns {?WebGLTexture} 纹理。
     */
    // eslint-disable-next-line no-unused-vars
    getTexture (scale) {
        return this._texture || this._emptyImageTexture;
    }

    /**
     * 外形就是整个方框：画面是不透明的；裁切的也取方框（包围盒偏大一点，碰撞照样按像素判）。
     * 不这样的话每帧画面一变，凸包都要从剪影重扫一遍。
     * @returns {Array<Array<number>>} 凸包点。
     */
    getConvexHullPoints () {
        const w = this._logicalSize[0];
        const h = this._logicalSize[1];
        return [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]];
    }

    /**
     * 按当前舞台尺寸、画质和裁切造型对一遍尺寸。逻辑尺寸或旋转中心变了要告诉穿它的角色。
     * 每帧画之前调；没变时只是几次比较。
     * @returns {boolean} 有没有可以画的目标。
     */
    _ensureSize () {
        const renderer = this._renderer;
        const native = renderer._nativeSize;
        const mask = this._source ? this.maskSkin : null;
        let lw = native[0];
        let lh = native[1];
        let cx = lw / 2;
        let cy = lh / 2;
        if (this._source) {
            const size = mask ? mask.size : null;
            if (size && size[0] > 0 && size[1] > 0) {
                lw = size[0];
                lh = size[1];
                const center = mask.rotationCenter;
                cx = center[0];
                cy = center[1];
            }
        }
        if (lw !== this._logicalSize[0] || lh !== this._logicalSize[1] ||
            cx !== this._rotationCenter[0] || cy !== this._rotationCenter[1]) {
            this._logicalSize = [lw, lh];
            this._rotationCenter[0] = cx;
            this._rotationCenter[1] = cy;
            this.emit(Skin.Events.WasAltered);
        }
        // 像素尺寸：画面按舞台 × 画质；裁切的直接沿用来源那张的像素（画面是拉伸铺满造型框的）
        let pw;
        let ph;
        if (this._source) {
            pw = this._source._pixelSize[0];
            ph = this._source._pixelSize[1];
        } else {
            /*
             * 画面按画布的实际像素画，不看「高清渲染」开关：关着时 getRenderQuality 恒为 1，
             * 全屏时画布比舞台大两三倍，一张 640×360 的画面被拉大就糊了。镜头放大时只画一小块，再乘上缩放。
             */
            const limit = Math.min(renderer.maxTextureSize || 4096, 4096);
            const canvasRatio = renderer.canvas ? renderer.canvas.width / Math.max(1, native[0]) : 1;
            const zoom = Math.max(1, (this.camera && this.camera.zoom) || 1);
            const q = Math.min(Math.max(1, canvasRatio) * zoom,
                limit / Math.max(1, native[0]), limit / Math.max(1, native[1]));
            pw = Math.max(1, Math.round(native[0] * q));
            ph = Math.max(1, Math.round(native[1] * q));
        }
        if (pw !== this._pixelSize[0] || ph !== this._pixelSize[1] || !this._framebuffer) {
            this._makeTarget(pw, ph);
        }
        return this._framebuffer !== null;
    }

    /**
     * @param {number} width 像素宽。
     * @param {number} height 像素高。
     * @private
     */
    _makeTarget (width, height) {
        const gl = this._renderer.gl;
        this._deleteTarget();
        this._pixelSize = [width, height];
        this._texture = twgl.createTexture(gl, {
            min: gl.LINEAR,
            mag: gl.LINEAR,
            wrap: gl.CLAMP_TO_EDGE,
            width,
            height
        });
        this._framebuffer = twgl.createFramebufferInfo(gl,
            [{format: gl.RGBA, attachment: this._texture}], width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        twgl.bindFramebufferInfo(gl, null);
        this._silhouetteImageData = new ImageData(width, height);
        this._silhouetteDirty = true;
    }

    /** @private */
    _deleteTarget () {
        const gl = this._renderer.gl;
        if (this._framebuffer) gl.deleteFramebuffer(this._framebuffer.framebuffer);
        if (this._texture) gl.deleteTexture(this._texture);
        this._framebuffer = null;
        this._texture = null;
    }

    /** 渲染器改了画质（高清开关、画布变大）：下一帧按新尺寸重建。 */
    setRenderQuality () {
        this._ensureSize();
    }

    /** 上下文回来了：纹理和帧缓冲都没了，重建一张空的，下一帧画满。 */
    restoreContext () {
        super.restoreContext();
        this._framebuffer = null;
        this._texture = null;
        this._pixelSize = [0, 0];
        this._ensureSize();
    }

    /** 碰撞要用剪影了：画过之后第一次问时读回一次。 */
    updateSilhouette () {
        if (!this._silhouetteDirty || !this._framebuffer) return;
        const renderer = this._renderer;
        const gl = renderer.gl;
        renderer._doExitDrawRegion();
        const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this._framebuffer.framebuffer);
        // 直接读进 ImageData 的缓冲（同一块内存套一个 Uint8Array 视图），省掉原来那一整张的二次拷贝。
        // 画面每帧整张重画，所以没有脏矩形可言：要读就是整张。
        const data = this._silhouetteImageData.data;
        gl.readPixels(0, 0, this._pixelSize[0], this._pixelSize[1], gl.RGBA, gl.UNSIGNED_BYTE,
            new Uint8Array(data.buffer, data.byteOffset, data.length));
        gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
        this._silhouette.update(this._silhouetteImageData, true);
        this._silhouetteDirty = false;
    }
}

module.exports = SceneSkin;
