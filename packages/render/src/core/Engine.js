import {Images} from './Images';
import {WebGPUBackend} from '../backend/webgpu/WebGPUBackend';
import {WebGL2Backend} from '../backend/webgl2/WebGL2Backend';

const BACKENDS = {webgpu: WebGPUBackend, webgl2: WebGL2Backend};
const RETRIES = 5;
const RETRY_WAIT = 500;

/** 地址栏加 ?backend=webgl2 只用这一种，排查显卡问题时用。 */
const preferred = preference => {
    const asked = globalThis.location && new URLSearchParams(globalThis.location.search).get('backend');
    if (Object.hasOwn(BACKENDS, asked)) return [asked];
    return preference === 'webgl' ? ['webgl2', 'webgpu'] : ['webgpu', 'webgl2'];
};

/**
 * 渲染引擎的入口：若干画面（View）+ 一份图片库 + 一个显卡后端。
 * 造出来就能用。后端在背后连接，连上之前场景照常改，连上那一刻把图片全部传过去；
 * 显卡断开后恢复也是同一条路。
 */
export class Engine {
    /**
     * @param {HTMLCanvasElement|OffscreenCanvas} canvas 画到哪。
     * @param {object} [options] {backends: 指定后端顺序, powerPreference, deferBackend: 等待作品偏好}。
     */
    constructor (canvas, options = {}) {
        this.canvas = canvas;
        this.options = options;
        this.names = null;
        this.views = [];
        this.backend = null;
        this.images = new Images();
        this.images.flush = ink => this._drawInk(ink);
        this.drawn = '';
        this.closed = false;
        this.lostBackend = null;
        this.retryTimer = null;
        this.connecting = false;
        this.losses = 0;
        this.onCanvasChanged = () => {};
        this.onGraphics = () => {}; // 'ready' 连上了，'lost' 断开了，'missing' 这台设备用不了
        // Worker 的画布只能绑定一次，等 VM 读到作品设置再首次申请上下文。
        this.ready = null;
        if (!options.deferBackend) this.setPreference('webgpu');
    }

    setPreference (preference) {
        const names = this.options.backends || preferred(preference);
        if (this.preference === names[0] && (this.backend || this.pending)) return;
        this.preference = names[0];
        const start = async () => {
            if (this.closed || this.preference !== names[0]) return;
            if (this.backend) {
                if (this.backend.name !== names[0]) await this._switch(names[0]);
            } else if (!this.lostBackend) {
                this.names = names;
                await this._connect();
            }
        };
        this.pending = true;
        const ready = this.ready ? this.ready.then(start, start) : start();
        this.ready = ready;
        ready.then(() => {
            if (ready === this.ready) this.pending = false;
        }, error => {
            if (ready !== this.ready || this.closed) return;
            this.pending = false;
            console.error(error);
            this.onGraphics('missing');
        });
    }

    // 同一块画布不能改上下文类型。新设备首帧成功才替换舞台，失败时保留原设备。
    async _switch (name) {
        const previous = this.backend;
        if (!this.canvas.cloneNode) return;
        const canvas = this.canvas.cloneNode(false);
        let next;
        try {
            next = await BACKENDS[name].create(canvas, this.options);
            if (!next) return;
            if (this.closed || this.preference !== name || this.backend !== previous) {
                next.destroy();
                return;
            }
            // 申请设备期间舞台可能变过尺寸。
            canvas.width = this.canvas.width;
            canvas.height = this.canvas.height;
            this._attach(next);
        } catch (error) {
            if (next) {
                next.destroy();
                this.backend = previous;
                this.images.attach(previous);
                this.invalidate();
            }
            console.warn(`渲染后端 ${name} 切换失败`, error);
            return;
        }
        this.names = [name];
        this.losses = 0;
        this.canvas = canvas;
        try {
            this.onCanvasChanged(canvas);
        } finally {
            previous.destroy();
        }
    }

    resize (width, height) {
        const {canvas} = this;
        if (canvas.width === width && canvas.height === height) return;
        canvas.width = width;
        canvas.height = height;
        this.invalidate();
    }

    /** 催一次：断开的显卡请尽快回来。 */
    askBack () {
        const {lostBackend} = this;
        if (this.closed || this.backend || !lostBackend || this.connecting) return;
        this.losses = 0;
        clearTimeout(this.retryTimer);
        this._recover(lostBackend);
    }

    invalidate () {
        this.drawn = '';
    }

    /** @returns {boolean} 这一帧真的画了没有；世界、镜头、图片都没变就不画。 */
    draw () {
        if (!this.backend) return false;
        this.images.send();
        // 先画各张图，再画屏幕：穿着它们的角色要用这一帧的内容
        for (const ink of this.images.inks) this._drawInk(ink);
        for (const surface of this.images.surfaces.values()) this._drawSurface(surface);
        const state = this._state(this.views);
        const changed = state !== this.drawn;
        if (changed) this.backend.draw(this.views, this.images);
        this.drawn = state;
        this.images.sweep();
        return changed;
    }

    releaseWorld (world) {
        if (this.backend) this.backend.releaseWorld(world);
        this.views = this.views.filter(view => view.world !== world);
    }

    releaseInk (ink) {
        if (this.backend) this.backend.releaseInk(ink);
    }

    destroy () {
        this.closed = true;
        clearTimeout(this.retryTimer);
        this.lostBackend = null;
        if (this.backend) this.backend.destroy();
        this.backend = null;
    }

    _drawSurface (surface) {
        if (surface.views.length === 0 || surface.held) return;
        const state = this._state(surface.views, surface.id);
        if (state === surface.drawn && !surface.fresh) return;
        this.backend.draw(surface.views, this.images, surface);
        surface.fresh = false;
        surface.drawn = state;
        surface.revision++;
    }

    /** 把画笔层新添的几笔补到它的每张图上。 */
    _drawInk (ink) {
        const {backend, images} = this;
        if (!backend) return;
        ink.prepare();
        const jobs = [];
        for (const sheet of ink.sheets.values()) {
            const surface = images.surfaces.get(sheet.image);
            if (surface.fresh) {
                const picture = sheet.under ? null : ink.under(sheet);
                if (sheet.under) {
                    backend.draw([sheet.under], images, surface);
                    this.releaseWorld(sheet.under.world);
                } else if (picture) backend.writeSurface(surface.id, picture, surface.width, surface.height);
                if (sheet.under || picture) {
                    surface.fresh = false;
                    surface.revision++;
                }
                sheet.under = null;
            }
            if (surface.fresh || sheet.inked < ink.count) jobs.push({sheet, surface, from: sheet.inked, clear: surface.fresh});
        }
        if (jobs.length > 0) backend.drawInk(ink, jobs, images);
        for (const {sheet, surface} of jobs) {
            sheet.inked = ink.count;
            surface.fresh = false;
            surface.revision++;
        }
        if (ink.sheets.size === 0) return;
        ink.settled();
        if (ink.crowded && !ink.reading) this._fold(ink);
    }

    /** 账太长了：把画好的几张图读回来存着，前面的就不用记了。读回来要等几帧，不卡住绘制。 */
    async _fold (ink) {
        const {backend, images} = this;
        const {count, epoch} = ink;
        ink.reading = true;
        try {
            const pictures = await Promise.all([...ink.sheets.values()].filter(({cx, cy}) => ink.has(cx, cy)).map(async ({image, box}) => {
                const {width, height} = images.surfaces.get(image);
                return {box, width, height, data: await backend.readSurface(image, width, height)};
            }));
            if (ink.epoch === epoch) ink.drop(count, pictures);
        } catch (error) {
            // 读的时候显卡断开了，下次再说
        }
        ink.reading = false;
    }

    /** 决定画面长什么样的一切。self 是正在画的那张图，穿着它自己的角色不画，也就不看它。 */
    _state (views, self = 0) {
        const parts = [this.images.version];
        for (const view of views) {
            const {world, camera, rect, background, without, cut} = view;
            if (world.lighting && world.lighting.enabled) parts.push(world.lighting.version);
            parts.push(world.version, camera.mask, camera.transform(), rect, background, without, cut && cut.row, cut && cut.above);
            if (camera.tilted) {
                const {tilt, fov, z, blur, mist, fade, keep} = camera;
                // 水面、正在变透的墙每帧都在动
                parts.push(tilt, fov, z, blur, mist, fade, keep.map(({row}) => row), world.ground.version, this.backend.restless(view) ? performance.now() : 0);
            }
            if (world.depths.length > 1) for (const depth of world.depths) if (depth) parts.push(camera.depth(depth));
            for (const id of world.solo) {
                const surface = this.images.surfaces.get(world.imageOf(id));
                if (surface && surface.id !== self) parts.push(surface.revision);
            }
            for (const pieces of world.parts.values()) {
                for (const {mesh, cloud, image} of pieces) {
                    parts.push((mesh || cloud).version);
                    const surface = image && this.images.surfaces.get(image);
                    if (surface && surface.id !== self) parts.push(surface.revision);
                }
            }
        }
        return parts.join();
    }

    async _connect () {
        for (const name of this.names) {
            try {
                const backend = await BACKENDS[name].create(this.canvas, this.options);
                if (!backend) continue;
                if (this.closed) {
                    backend.destroy();
                    return;
                }
                this.names = [name]; // 一块画布只能要一种上下文，重连也还是它
                try {
                    this._attach(backend);
                } catch (error) {
                    // 设备已创建，重新上传纹理或首帧绘制仍可能失败。
                    this.backend = null;
                    this.images.attach(null);
                    backend.destroy();
                    throw error;
                }
                return;
            } catch (error) {
                console.warn(`渲染后端 ${name} 启动失败`, error);
            }
        }
        throw new Error(this.lostBackend ? '暂时无法重新连接渲染后端' : '这台设备既不支持 WebGPU 也不支持 WebGL 2');
    }

    _attach (backend) {
        this.backend = backend;
        backend.wake = () => this.invalidate();
        this.images.attach(backend);
        this.invalidate();
        this.draw();
        this.lostBackend = null;
        const since = Date.now();
        this.onGraphics('ready');
        backend.lost.then(info => {
            if (this.closed || this.backend !== backend) return;
            console.warn('渲染设备断开', backend.name, info?.reason, info?.message, this.images.bytes);
            this.lostBackend = backend;
            this.backend = null;
            this.images.attach(null);
            // 刚恢复就再次断开时限制重建次数，防止反复分配整套纹理。
            if (Date.now() - since > 10000) this.losses = 0;
            this.losses++;
            if (backend.restored) {
                backend.restored.then(() => {
                    if (this.closed || this.lostBackend !== backend) return;
                    clearTimeout(this.retryTimer);
                    this._recover(backend, 0, true);
                });
            }
            this.onGraphics('lost');
            if (this.losses <= RETRIES) this._recover(backend);
        });
    }

    async _recover (backend, attempt = 0, restored = false) {
        if (this.closed || this.lostBackend !== backend || this.connecting) return;
        // WebGL 要先等浏览器归还上下文。即使停止催促，迟到的恢复事件也有效。
        if (backend.restored && !restored && backend.gl.isContextLost()) {
            backend.askBack();
            if (attempt + 1 < RETRIES) {
                this.retryTimer = setTimeout(() => this._recover(backend, attempt + 1), 1000);
            }
            return;
        }
        this.connecting = true;
        try {
            await this._connect();
        } catch (error) {
            if (this.closed) return;
            if (attempt + 1 < RETRIES) {
                this.retryTimer = setTimeout(() => this._recover(backend, attempt + 1), RETRY_WAIT * (attempt + 1));
            } else {
                console.error('显卡断开后没能恢复', error);
            }
        } finally {
            this.connecting = false;
            // 新设备的 lost 可能在 _connect 返回前就已兑现。
            if (this.lostBackend && this.lostBackend !== backend && this.losses <= RETRIES) {
                this._recover(this.lostBackend);
            }
        }
    }
}
