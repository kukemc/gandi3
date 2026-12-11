import {getDrawBridge} from '@gandi-engine/fx-core/src/draw-bridge.js';
import {getImageResources} from '@gandi-engine/fx-core/src/image-resources.js';
import {watchContext} from '@gandi-engine/fx-core/src/context-state.js';
import {createProgram, drawFramebufferIsFloat, glShadow, withGLState} from '@gandi-engine/fx-core/src/gl-state.js';
import {PointSurface} from './point-surface.js';
import {screenPassProjection} from '@gandi-engine/fx-core/src/script/coordinates.js';

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 quad;layout(location=1) in vec3 point;
uniform mat4 projection;uniform int fullscreen;out vec2 local;out vec2 world;
void main(){local=quad;world=point.xy+quad*point.z;gl_Position=fullscreen==1?vec4(quad,0,1):projection*vec4(world,0,1);}`;
const FS = `#version 300 es
precision highp float;
in vec2 local;in vec2 world;out vec4 result;
uniform sampler2D litShadowed;uniform sampler2D litSunMask;uniform float lit;uniform float sunShadow;uniform vec3 ambient;uniform vec3 sun;
uniform sampler2D density;uniform sampler2D picture;uniform int hasPicture;uniform int phase;uniform int surface;
uniform int pass;uniform vec4 material;uniform vec4 color;uniform float glow;uniform float smoothness;uniform float textureScale;uniform vec4 viewport;uniform mat3 inverseProjection;
void main(){
    float r2=dot(local,local);float deep=0.,edge=0.;
    if(phase==0){float field=max(0.,1.-r2);field=field*field;result=vec4(field);return;}
    vec2 p=world;float alpha;
    if(surface==1){vec2 uv=(gl_FragCoord.xy-viewport.xy)/viewport.zw;float field=texture(density,uv).r;alpha=smoothstep(.7-smoothness,.7+smoothness,field);p=(inverseProjection*vec3(uv*2.-1.,1.)).xy;
        // 往上探水面在多远：越深颜色越暗、越不透；紧贴水面亮一条
        // 每一层按场的值连续地算，不是「到了没到」：不然一层一层的色带看得清清楚楚
        float unit=4./max(abs(inverseProjection[1][1])*2.,.001),rows=0.,still=1.;
        for(int i=1;i<=14;i++){still*=smoothstep(.55,.85,texture(density,uv+vec2(0.,unit*float(i))).r);rows+=still;}
        deep=smoothstep(0.,14.,rows);edge=1.-smoothstep(0.,1.6,rows);}
    else alpha=1.-smoothstep(.9,1.,sqrt(r2));
    vec4 tex=hasPicture==1?texture(picture,fract(vec2(p.x,-p.y)/textureScale)):vec4(1.);alpha*=color.a*tex.a;
    vec3 rgb=color.rgb*(hasPicture==1?tex.rgb/max(tex.a,.00001):vec3(1.));
    rgb=rgb*mix(1.,.55,deep)+vec3(.35,.45,.5)*edge;alpha=min(1.,alpha*mix(1.,1.25,deep));
    if(lit>.5&&pass==0){
        vec2 here=(gl_FragCoord.xy-viewport.xy)/viewport.zw;vec4 kept=texture(litShadowed,here);
        float lum=dot(kept.rgb,vec3(.2126,.7152,.0722)),seen=1.;
        if(sunShadow>.5){vec4 h=clamp(texture(litSunMask,here),0.,1.);seen=(1.-h.r)*(1.-h.b)*(1.-h.g);}
        rgb*=ambient+sun*seen+kept.rgb*clamp(kept.a/max(lum,1e-4),0.,1.);
    }
    if(pass==1)result=material*alpha;else if(pass==2)result=vec4(rgb*glow*alpha,alpha);else if(pass==3)result=vec4(vec3(.5,.5,1.)*alpha,alpha);else result=vec4(rgb*alpha,alpha);
}`;
const rgb = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255);
export class PointRenderer {
    constructor(controller) {
        this.controller = controller;
        this.runtime = controller.runtime;
        this.registry = controller.registry;
        this.renderer = this.runtime.renderer;
        this.gl = this.renderer?._gl;
        this.entries = new Map();
        this.error = '';
        this.drawCalls = 0;
        this.uploads = 0;
        this.surfacePasses = 0;
        if (!this.gl || !this.gl.drawArraysInstanced) {
            this.error = '液面显示需要 WebGL2';
            return;
        }
        this.bridge = getDrawBridge(this.renderer);
        if (!this.bridge.interceptSupported) {
            this.error = '宿主未提供液面绘制入口';
            return;
        }
        this.images = getImageResources(this.runtime);
        this.before = this.bridge.before(() => this.sync());
        this.context = watchContext(this.runtime, {
            priority: 25,
            lost: () => {
                this.lost = true;
            },
            restored: () => {
                this.lost = false;
                this.program = this.quad = this.neutral = null;
                for (const e of this.entries.values()) {
                    e.vao = e.buffer = e.texture = e.fbo = null;
                    e.revision = -1;
                    e.densityKey = '';
                    const old = e.skinId;
                    e.skinId = this.renderer.createBitmapSkin(new ImageData(1, 1), 1);
                    this.renderer.updateDrawableSkinId(e.drawableID, e.skinId);
                    this.renderer.destroySkin(old);
                    e.surface?.install();
                }
                this.controller.requestDraw();
            }
        });
    }
    init() {
        if (this.program) return;
        const gl = this.gl;
        this.program = createProgram(gl, VS, FS);
        this.uniforms = Object.fromEntries(
            [
                'projection',
                'fullscreen',
                'density',
                'picture',
                'hasPicture',
                'phase',
                'surface',
                'pass',
                'material',
                'color',
                'glow',
                'smoothness',
                'textureScale',
                'viewport',
                'inverseProjection',
                'litShadowed',
                'litSunMask',
                'lit',
                'sunShadow',
                'ambient',
                'sun'
            ].map(k => [k, gl.getUniformLocation(this.program, k)])
        );
        this.quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
        this.neutral = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.neutral);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array([255, 255, 255, 255])
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    sync() {
        if (this.error || this.lost || this.controller.disposed) return;
        const expected = new Set();
        for (const w of this.controller.worlds.values())
            for (const group of w._points?.groups.values() || []) {
                if (group.external || group.structure) continue;
                const key = JSON.stringify([w.id, group.id]);
                expected.add(key);
                let e = this.entries.get(key);
                if (e && e.world !== w) {
                    this.remove(key);
                    e = null;
                }
                if (!e) {
                    const drawableID = this.renderer.createDrawable('sprite'),
                        skinId = withGLState(this.gl, () => this.renderer.createBitmapSkin(new ImageData(1, 1), 1));
                    this.renderer.updateDrawableSkinId(drawableID, skinId);
                    e = {key, world: w, group: group.id, drawableID, skinId, uploaded: -1, data: new Float32Array(0)};
                    this.entries.set(key, e);
                    e.surface = new PointSurface(this, e);
                    e.unregister = this.bridge.register(drawableID, (projection, pass, options) =>
                        this.draw(e, projection, pass, options)
                    );
                }
                e.world = w;
                this.renderer.updateDrawableVisible(
                    e.drawableID,
                    group.config.enabled && group.nativeCount > 0 && this.controller.state.enabled
                );
                if (!group.nativeCount) e.count = 0;
                const source = group.config.appearance.texture;
                if (source !== e.source) {
                    this.images.release(e.image);
                    e.source = source;
                    e.image = null;
                    if (source)
                        try {
                            e.image = this.images.acquire(source);
                        } catch (error) {
                            e.error = error.message;
                        }
                }
            }
        for (const key of this.entries.keys()) if (!expected.has(key)) this.remove(key);
    }
    prepare(e) {
        const gl = this.gl,
            system = e.world.points,
            group = system.require(e.group),
            p = system.pool;
        if (e.vao && e.revision === system.positionRevision && e.radius === group.config.appearance.radius) return;
        if (e.data.length < group.nativeCount * 3)
            e.data = new Float32Array(Math.max(group.nativeCount * 3, e.data.length * 2, 48));
        let count = 0;
        for (let n = 0; n < p.count; n++) {
            const i = p.alive[n];
            if (p.group[i] === group.index && !p.owner[i]) {
                e.data[count * 3] = p.x[i];
                e.data[count * 3 + 1] = p.y[i];
                e.data[count * 3 + 2] = group.config.appearance.radius;
                count++;
            }
        }
        e.count = count;
        e.revision = system.positionRevision;
        e.radius = group.config.appearance.radius;
        e.densityKey = '';
        if (!e.vao) {
            e.vao = gl.createVertexArray();
            e.buffer = gl.createBuffer();
            gl.bindVertexArray(e.vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, e.buffer);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0);
            gl.vertexAttribDivisor(1, 1);
        } else gl.bindVertexArray(e.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, e.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, e.data.subarray(0, count * 3), gl.DYNAMIC_DRAW);
        this.uploads++;
    }
    densityTarget(e, width, height) {
        const gl = this.gl;
        if (e.texture && e.width === width && e.height === height) return;
        if (
            width > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
            height > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
            width * height > 16777216
        )
            throw Error('液面渲染尺寸超过预算，请调整液面分辨率');
        const bytes = [...this.entries.values()].reduce(
            (sum, other) => sum + (other !== e ? (other.width || 0) * (other.height || 0) * 4 : 0),
            width * height * 4
        );
        if (bytes > 128 * 1048576) throw Error('液面缓冲超过 128 MiB 预算，请调整液面分辨率或释放未使用液体组');
        e.texture ||= gl.createTexture();
        e.fbo ||= gl.createFramebuffer();
        e.width = width;
        e.height = height;
        e.densityKey = '';
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, e.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [key, v] of [
            [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
            [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
            [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
            [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
        ])
            gl.texParameteri(gl.TEXTURE_2D, key, v);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, e.fbo);
        gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, e.texture, 0);
        if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw Error('无法创建液面渲染缓冲');
    }
    draw(e, projection, pass, options = {}) {
        if (this.error || this.lost || this.context?.state?.blocked || !this.controller.state.enabled) return;
        const code = {color: 0, emissionSource: 0, receiver: 1, coverage: 1, emission: 2, normal: 3}[pass];
        if (code === undefined) return;
        const group = e.world.points.groups.get(e.group);
        if (
            !group ||
            !group.config.enabled ||
            !group.nativeCount ||
            (pass === 'emission' && !group.config.lighting.glow)
        )
            return;
        if (e.world.config.space === 'screen') {
            projection = screenPassProjection(this.renderer, projection, (e.screenProjection ||= new Float32Array(16)));
            if (!projection) return;
        }
        const gl = this.gl;
        try {
            withGLState(
                gl,
                () => {
                    const framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
                        viewport = gl.getParameter(gl.VIEWPORT),
                        clear = glShadow(gl).clear,
                        scissor = gl.isEnabled(gl.SCISSOR_TEST);
                    try {
                        this.init();
                        this.prepare(e);
                        if (!e.count) return;
                        const c = group.config,
                            a = c.appearance,
                            u = this.uniforms;
                        gl.useProgram(this.program);
                        gl.bindVertexArray(e.vao);
                        gl.disable(gl.DEPTH_TEST);
                        gl.disable(gl.CULL_FACE);
                        gl.disable(gl.STENCIL_TEST);
                        gl.disable(gl.SCISSOR_TEST);
                        gl.enable(gl.BLEND);
                        gl.colorMask(true, true, true, true);
                        gl.blendEquation(gl.FUNC_ADD);
                        gl.uniformMatrix4fv(u.projection, false, projection);
                        gl.uniform1i(u.density, 0);
                        gl.uniform1i(u.picture, 1);
                        gl.uniform1i(u.phase, 1);
                        gl.uniform1i(u.surface, a.mode === 'surface' ? 1 : 0);
                        if (a.mode === 'surface') {
                            this.densityTarget(
                                e,
                                Math.max(1, Math.ceil(viewport[2] * a.resolution)),
                                Math.max(1, Math.ceil(viewport[3] * a.resolution))
                            );
                            const signature = e.revision + ':' + [...projection, viewport[2], viewport[3]].join(',');
                            if (e.densityKey !== signature) {
                                gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, e.fbo);
                                gl.viewport(0, 0, e.width, e.height);
                                gl.clearColor(0, 0, 0, 0);
                                gl.clear(gl.COLOR_BUFFER_BIT);
                                // Both active samplers must be complete and must not
                                // refer to the texture attached to this framebuffer.
                                for (let unit = 0; unit < 2; unit++) {
                                    gl.activeTexture(gl.TEXTURE0 + unit);
                                    gl.bindTexture(gl.TEXTURE_2D, this.neutral);
                                    gl.bindSampler(unit, null);
                                }
                                gl.blendFunc(gl.ONE, gl.ONE);
                                gl.uniform1i(u.phase, 0);
                                gl.uniform1i(u.fullscreen, 0);
                                gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, e.count);
                                e.densityKey = signature;
                                this.surfacePasses++;
                            }
                            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
                            gl.viewport(...viewport);
                            gl.uniform1i(u.phase, 1);
                            gl.uniform1i(u.fullscreen, 1);
                            gl.activeTexture(gl.TEXTURE0);
                            gl.bindTexture(gl.TEXTURE_2D, e.texture);
                            gl.bindSampler(0, null);
                            const det = projection[0] * projection[5] - projection[1] * projection[4];
                            if (Math.abs(det) < 1e-12) return;
                            gl.uniformMatrix3fv(u.inverseProjection, false, [
                                projection[5] / det,
                                -projection[1] / det,
                                0,
                                -projection[4] / det,
                                projection[0] / det,
                                0,
                                (projection[4] * projection[13] - projection[5] * projection[12]) / det,
                                (projection[1] * projection[12] - projection[0] * projection[13]) / det,
                                1
                            ]);
                        } else {
                            gl.uniform1i(u.fullscreen, 0);
                            gl.activeTexture(gl.TEXTURE0);
                            gl.bindTexture(gl.TEXTURE_2D, this.neutral);
                            gl.bindSampler(0, null);
                        }
                        gl.uniform4fv(u.viewport, viewport);
                        gl.uniform1f(u.smoothness, a.smoothness);
                        gl.uniform1i(u.pass, code);
                        gl.uniform4fv(u.material, options.fxMaterial || [c.lighting.receive ? 1 : 0, 0, 0, 1]);
                        gl.uniform4fv(u.color, [...rgb(a.color), a.alpha]);
                        gl.uniform1f(u.glow, c.lighting.glow);
                        gl.uniform1f(u.textureScale, a.textureScale);
                        const image = this.images.texture(e.image);
                        gl.uniform1i(u.hasPicture, image ? 1 : 0);
                        gl.activeTexture(gl.TEXTURE1);
                        gl.bindTexture(gl.TEXTURE_2D, image || this.neutral);
                        gl.bindSampler(1, null);
                        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                        if (scissor) gl.enable(gl.SCISSOR_TEST);
                        // 液体也吃光照：和背景一样按这个像素收到的光算。光的两张图占 2、3 号单元，保护状态只管 0、1
                        const lighting = this.renderer.lighting,
                            lit =
                                framebuffer &&
                                lighting?.active &&
                                drawFramebufferIsFloat(gl, framebuffer)
                                    ? lighting._spriteUniforms
                                    : null;
                        gl.uniform1f(u.lit, lit ? 1 : 0);
                        const saved = [];
                        if (lit) {
                            for (const [unit, texture] of [
                                [2, lit.u_litShadowed],
                                [3, lit.u_litSunMask]
                            ]) {
                                gl.activeTexture(gl.TEXTURE0 + unit);
                                saved.push([unit, gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.SAMPLER_BINDING)]);
                                gl.bindTexture(gl.TEXTURE_2D, texture);
                                gl.bindSampler(unit, null);
                            }
                            gl.uniform1i(u.litShadowed, 2);
                            gl.uniform1i(u.litSunMask, 3);
                            gl.uniform1f(u.sunShadow, lit.u_litSunShadow ? 1 : 0);
                            gl.uniform3fv(u.ambient, lit.u_litAmbient);
                            gl.uniform3fv(u.sun, lit.u_litSun);
                        }
                        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, a.mode === 'surface' ? 1 : e.count);
                        for (const [unit, texture, sampler] of saved) {
                            gl.activeTexture(gl.TEXTURE0 + unit);
                            gl.bindTexture(gl.TEXTURE_2D, texture);
                            gl.bindSampler(unit, sampler);
                        }
                        this.drawCalls++;
                        e.error = '';
                    } finally {
                        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
                        gl.viewport(...viewport);
                        gl.clearColor(...clear);
                        gl[scissor ? 'enable' : 'disable'](gl.SCISSOR_TEST);
                    }
                },
                options.fxGLState
            );
        } catch (error) {
            e.error = error.message;
            this.controller.error(error);
        }
    }
    surfaces() {
        if (this.error || this.lost || this.context?.state?.blocked) return [];
        this.sync();
        return [...this.entries.values()].flatMap(e => {
            const g = e.world.points.groups.get(e.group),
                c = g?.config;
            if (!g?.nativeCount || !c.enabled || !this.controller.state.enabled) return [];
            if (
                e.world.config.space === 'screen' &&
                this.registry.getCapability('lighting')?.fxScreenSurfacesVersion !== 1
            )
                return [];
            const target = (e.target ||= {
                id: 'physics-points:' + e.key,
                isStage: false,
                isOriginal: true,
                visible: true,
                drawableID: e.drawableID,
                effects: {},
                sprite: {name: c.name},
                getName: () => e.world.points.require(e.group).config.name
            });
            target.currentCostume = [
                e.world.points.revision,
                e.image?.ready,
                e.image?.skinId,
                ...(this.renderer._projection || [])
            ].join(':');
            target.fxSurface = {
                revision: target.currentCostume,
                material: {
                    enabled: c.lighting.occlude,
                    participatesInLighting: c.lighting.receive,
                    affectsLayers: c.lighting.affectsLayers,
                    transmission: c.lighting.transmission / 100,
                    staticOccluder: false
                },
                textureLight: {
                    enabled: c.lighting.glow > 0,
                    intensity: c.lighting.glow,
                    coreVisibility: 1,
                    layer: c.lighting.layer
                },
                prepareFallback: () => e.surface.prepare(),
                normal: false
            };
            return [target];
        });
    }
    remove(key) {
        const e = this.entries.get(key);
        if (!e) return;
        e.unregister();
        e.surface?.dispose();
        this.images.release(e.image);
        const gl = this.gl;
        for (const [name, method] of [
            ['buffer', 'deleteBuffer'],
            ['vao', 'deleteVertexArray'],
            ['texture', 'deleteTexture'],
            ['fbo', 'deleteFramebuffer']
        ])
            if (e[name]) gl[method](e[name]);
        this.renderer.destroyDrawable(e.drawableID, 'sprite');
        this.renderer.destroySkin(e.skinId);
        this.entries.delete(key);
    }
    inspect() {
        return {
            available: !!this.bridge && !this.error,
            error: this.error,
            drawCalls: this.drawCalls,
            uploads: this.uploads,
            surfacePasses: this.surfacePasses,
            groups: [...this.entries.values()].map(e => ({
                id: e.key,
                count: e.count,
                error: e.error || e.image?.error || '',
                textureBytes: (e.width || 0) * (e.height || 0) * 4
            }))
        };
    }
    dispose() {
        this.before?.();
        for (const key of this.entries.keys()) this.remove(key);
        this.context?.release();
        if (this.program) this.gl.deleteProgram(this.program);
        if (this.quad) this.gl.deleteBuffer(this.quad);
        if (this.neutral) this.gl.deleteTexture(this.neutral);
    }
}
