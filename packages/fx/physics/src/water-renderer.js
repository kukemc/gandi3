// 画水面。水要透出后面的东西还要折射，所以先把已经画好的场景拷一份，再照着它算每个像素。
// 水画在角色自己的图层上：比它低的角色被折射、染色，比它高的不受影响。
//
// 光照开着时场景是浮点目标，背景已经是打过光的，直接透过来就对了；水自己的颜色另外乘这个像素收到的光
// （环境光、日月、灯，和背景一样的算法，见 scratch-render/src/lighting/shaders.js），所以夜里水是暗的，灯照到的地方亮一片。
//
// 用户可以写一个 vec4 water(Water w) 接管颜色（见 SHELL_API）。编不过、上次把显卡搞丢过的代码退回默认的样子。
import {getDrawBridge} from '@gandi-engine/fx-core/src/draw-bridge.js';
import {watchContext} from '@gandi-engine/fx-core/src/context-state.js';
import {createProgram, drawFramebufferIsFloat, withGLState} from '@gandi-engine/fx-core/src/gl-state.js';
import {getImageResources} from '@gandi-engine/fx-core/src/image-resources.js';
import {
    lintUserShader,
    parseShaderLog,
    quarantineShader,
    shaderFileChanged,
    shaderProblemText,
    shaderQuarantined
} from '@gandi-engine/fx-core/src/shader-check.js';
import {WATER_CELL, WATER_COLUMNS} from './water.js';

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 quad;
uniform mat4 projection;uniform vec4 rect;out vec2 world;
void main(){world=mix(rect.xy,rect.zw,quad*.5+.5);gl_Position=projection*vec4(world,0,1);}`;

export const WATER_ENTRY = 'vec4 water(Water w)';
const SHELL_API = `
struct Water {
    vec2 position;  // 舞台坐标（像素风时已经对齐到格子）
    vec2 screen;    // 屏幕上的位置 0..1
    float depth;    // 离水面多深（舞台单位）
    float fade;     // 深度折算成 0..1：水面 0，越深越接近 1
    vec3 behind;    // 水后面的场景（折射过的）
    vec3 light;     // 这里收到的光，没开光照是 1
    vec4 result;    // 默认算出来的样子：rgb 颜色，a 恒为 1。直接 return w.result 就是原样
    float ripple;   // 这里的涟漪高度（舞台单位）
};
#define time u_time
float param(int i){return u_params[i<0?0:i>3?3:i];}
vec3 scene(vec2 p){return texture(u_backdrop,toUv(p)).rgb;}
vec4 picture(vec2 p){return texture(u_picture,fract(vec2(p.x,-p.y)/u_textureScale));}
`;

const fragment = user => `#version 300 es
precision highp float;
in vec2 world;out vec4 result;
uniform sampler2D u_backdrop;uniform sampler2D u_ripples;uniform sampler2D u_litShadowed;uniform sampler2D u_litSunMask;
uniform sampler2D u_picture;uniform sampler2D u_causticMap;uniform sampler2D u_flow;
uniform mat4 projection;uniform vec4 u_viewport;
uniform vec3 u_color;uniform vec3 u_deep;uniform vec3 u_ambient;uniform vec3 u_sun;uniform vec3 u_sunDir;
uniform vec4 u_params;
uniform vec4 u_flowRect;
uniform vec2 u_scroll;
uniform float u_level,u_time,u_wave,u_waveSpeed,u_alpha,u_reach,u_refraction,u_caustics,u_rays,u_reflection,u_span,u_lit,u_sunShadow;
uniform float u_pixel,u_steps,u_textureScale,u_textureStrength,u_hasPicture,u_hasCaustic,u_hasFlow,u_flowCell;
vec2 toUv(vec2 p){vec4 c=projection*vec4(p,0,1);return c.xy/c.w*.5+.5;}
float swell(float x){
    float t=u_time*u_waveSpeed;
    return u_wave*(.5*sin(x*.021+t*1.1)+.3*sin(x*.047-t*1.7+1.3)+.2*sin(x*.093+t*2.3+4.1));
}
// 水底晃动的光斑：几层正弦叠起来，亮线就在它们一起过零的地方，再扭一下才不像格子
float caustic(vec2 p){
    float t=u_time*.9;
    vec2 q=p+.7*vec2(sin(p.y*1.7+t),cos(p.x*1.3-t*.8));
    float n=abs(sin(q.x*2.1+t*.6)+sin(q.y*2.3-t*.5)+sin((q.x+q.y)*1.4+t*.4))/3.;
    return pow(max(1.-n,0.),10.);
}
float steps(float v){return u_steps>.5?floor(v*u_steps+.5)/u_steps:v;}
${SHELL_API}
${user ? '#line 1\n' + user + '\n' : ''}
void main(){
    vec2 at=world;
    bool pixelated=u_pixel>.5;
    if(pixelated)at=(floor(at/u_pixel)+.5)*u_pixel;
    float x=at.x,d,cover;
    float foamNow=0.,rippleHere=0.;
    float edge=pixelated?u_pixel:max(fwidth(world.y),.001);
    if(u_hasFlow>.5){
        // 流动的水：水量场取 0.5 的等值线就是水的轮廓，线性插值让它不是一格一格的方块
        vec4 f=texture(u_flow,(at-u_flowRect.xy)/u_flowRect.zw);
        d=max(f.g-.5,0.)*u_flowCell;
        cover=pixelated?step(.5,f.r):smoothstep(.42,.52,f.r);
        if(cover<=0.)discard;
    }else{
        vec2 ripple=texture(u_ripples,vec2(x/u_span,.5)).rg;
        rippleHere=ripple.r;
        d=u_level+swell(x)+ripple.r-at.y;
        cover=pixelated?step(0.,d):clamp(d/edge+.5,0.,1.);
        if(cover<=0.)discard;
        foamNow=smoothstep(14.,70.,abs(ripple.g));
    }
    float top=at.y+d;
    vec2 here=(gl_FragCoord.xy-u_viewport.xy)/u_viewport.zw;
    vec4 behind=texture(u_backdrop,here);
    float settle=min(max(d,0.)/24.,1.);
    vec2 wobble=vec2(sin(at.y*.07+u_time*1.6+x*.013)+.5*sin(at.y*.19-u_time*2.3+x*.031),
                     .6*sin(x*.05+u_time*1.3+at.y*.021))*u_refraction*settle;
    vec2 seen=at+wobble;
    seen.y=min(seen.y,top-1.);
    vec3 under=texture(u_backdrop,toUv(seen)).rgb;
    float depth=steps(1.-exp(-max(d,0.)/u_reach));
    // 这个像素收到的光：和光照里背景的算法一样；越深进来的越少
    vec3 light=vec3(1.);
    if(u_lit>.5){
        vec4 kept=texture(u_litShadowed,here);
        float lum=dot(kept.rgb,vec3(.2126,.7152,.0722));
        vec3 arriving=kept.rgb*clamp(kept.a/max(lum,1e-4),0.,1.);
        float seenSun=1.;
        if(u_sunShadow>.5){vec4 hidden=clamp(texture(u_litSunMask,here),0.,1.);seenSun=(1.-hidden.r)*(1.-hidden.b)*(1.-hidden.g);}
        light=u_ambient+u_sun*seenSun+arriving;
        // 水自己的颜色不该亮过原色：白天光加起来大于 1，乘上去整片泛白；灯的光晕已经在背景里了
        light/=max(1.,max(light.r,max(light.g,light.b)));
    }
    vec3 deeper=light*mix(1.,.45,depth);
    float thick=u_alpha+(1.-u_alpha)*pow(depth,1.5)*.95;
    vec3 tint=mix(u_color,u_deep,depth);
    if(u_hasPicture>.5){
        vec4 t=picture(at+wobble*.5-u_scroll*u_time);
        tint=mix(tint,t.rgb/max(t.a,.001),t.a*u_textureStrength);
    }
    vec3 c=mix(under,tint*deeper,thick);
    float nearTop=exp(-max(d,0.)/(u_reach*.55));
    if(u_caustics>0.){
        float a;
        if(u_hasCaustic>.5){vec4 m=texture(u_causticMap,fract(vec2(at.x,-at.y)/u_textureScale+vec2(sin(u_time*.4),u_time*.08)*.1));a=dot(m.rgb,vec3(.33))*m.a;}
        else a=caustic(vec2(at.x*.055,at.y*.055+u_time*.05));
        if(pixelated)a=step(.45,a);
        c+=light*vec3(.75,.95,1.)*a*u_caustics*nearTop*.3;
    }
    if(u_rays>0.){
        // 光柱顺着日月的方向斜着往下
        float slant=x+d*clamp(u_sunDir.x/max(u_sunDir.z,.25),-1.5,1.5)*.6;
        float s=.5+.5*sin(slant*.031+u_time*.21)*sin(slant*.073-u_time*.13);
        c+=light*vec3(.7,.9,1.)*steps(pow(s,3.))*u_rays*nearTop*.16;
    }
    if(u_reflection>0.){
        vec2 up=vec2(x+wobble.x*.6,top+d*.8+1.5);
        float f=u_reflection*exp(-max(d,0.)/18.);
        c=mix(c,texture(u_backdrop,toUv(up)).rgb,f);
    }
    float line=pixelated?step(d,u_pixel):exp(-pow(max(d,0.)/2.2,2.));
    float foam=foamNow*exp(-max(d,0.)/7.);
    c+=light*(vec3(.65,.85,1.)*line*.5+vec3(1.)*foam*.5);
    ${
        user
            ? `Water w;w.position=at;w.screen=here;w.depth=max(d,0.);w.fade=depth;w.behind=under;w.light=light;w.result=vec4(c,1.);w.ripple=rippleHere;
    vec4 mine=water(w);c=mix(under,mine.rgb,clamp(mine.a,0.,1.));`
            : ''
    }
    result=vec4(mix(behind.rgb,c,cover),max(behind.a,cover));
}`;

const UNIFORMS = [
    'projection',
    'rect',
    'u_backdrop',
    'u_ripples',
    'u_litShadowed',
    'u_litSunMask',
    'u_picture',
    'u_causticMap',
    'u_flow',
    'u_viewport',
    'u_color',
    'u_deep',
    'u_ambient',
    'u_sun',
    'u_sunDir',
    'u_params',
    'u_flowRect',
    'u_scroll',
    'u_level',
    'u_time',
    'u_wave',
    'u_waveSpeed',
    'u_alpha',
    'u_reach',
    'u_refraction',
    'u_caustics',
    'u_rays',
    'u_reflection',
    'u_span',
    'u_lit',
    'u_sunShadow',
    'u_pixel',
    'u_steps',
    'u_textureScale',
    'u_textureStrength',
    'u_hasPicture',
    'u_hasCaustic',
    'u_hasFlow',
    'u_flowCell'
];

const DROP_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 quad;layout(location=1) in vec3 drop;
uniform mat4 projection;uniform float u_pixel;out vec2 local;
void main(){
    local=quad;
    vec2 p=drop.xy;
    if(u_pixel>.5)p=(floor(p/u_pixel)+.5)*u_pixel;
    float size=u_pixel>.5?u_pixel*.5:drop.z;
    gl_Position=projection*vec4(p+quad*size,0,1);
}`;
const DROP_FS = `#version 300 es
precision highp float;
in vec2 local;out vec4 result;
uniform vec3 u_color;uniform float u_pixel;
void main(){
    float a=u_pixel>.5?1.:1.-smoothstep(.6,1.,length(local));
    if(a<=0.)discard;
    result=vec4(u_color*a,a);
}`;

const rgb = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255);

export class WaterRenderer {
    constructor(controller) {
        this.controller = controller;
        this.waters = controller.waters;
        this.renderer = controller.runtime.renderer;
        this.gl = this.renderer?._gl;
        this.entries = new Map();
        this.programs = new Map();
        this.recent = new Map();
        this.drawCalls = 0;
        if (!this.gl?.drawArraysInstanced) {
            this.error = '水面显示需要 WebGL2';
            return;
        }
        this.bridge = getDrawBridge(this.renderer);
        if (!this.bridge.interceptSupported) {
            this.error = '宿主未提供水面绘制入口';
            return;
        }
        this.images = getImageResources(controller.runtime);
        this.before = this.bridge.before(() => this.sync());
        this.context = watchContext(controller.runtime, {
            priority: 25,
            lost: () => {
                this.lost = true;
                // 刚用上的着色器可能就是元凶：在本机隔离，下次先不启用
                const now = performance.now();
                for (const [code, used] of this.recent) if (now - used < 3000) quarantineShader(code);
            },
            restored: () => {
                this.lost = false;
                this.programs.clear();
                this.quad = this.backdrop = this.white = this.dropProgram = null;
                for (const e of this.entries.values()) e.texture = e.flow = null;
                for (const water of this.waters.bodies.values()) water.uploaded = water.gridUploaded = -1;
                controller.requestDraw();
            }
        });
    }
    /** 哪些角色的绘制由水面接管。角色换了 drawable（换场景回来）要重新接。 */
    sync() {
        if (this.error || this.lost) return;
        const live = new Set();
        for (const water of this.waters.bodies.values()) {
            const id = water.target.drawableID;
            if (id === null || id === undefined) continue;
            live.add(water);
            // 写的是代码文件：编辑器里改完存盘，水马上跟着变
            if (water.shaderFile) {
                const code = shaderFileChanged(this.controller.runtime, water.shaderFile, water);
                if (code !== null) {
                    water.code = code;
                    water.shaderError = '';
                    this.controller.requestDraw();
                }
            }
            let e = this.entries.get(water);
            if (e && e.drawableID === id) {
                this.syncImages(e);
                continue;
            }
            e?.unregister();
            const old = e;
            e = {water, drawableID: id, texture: old?.texture || null, flow: old?.flow || null, images: old?.images || {}};
            const entry = e;
            e.unregister = this.bridge.register(id, (projection, pass, options) =>
                this.draw(entry, projection, pass, options)
            );
            this.entries.set(water, e);
            this.syncImages(e);
        }
        for (const [water, e] of this.entries)
            if (!live.has(water)) {
                e.unregister();
                if (e.texture) this.gl.deleteTexture(e.texture);
                if (e.flow) this.gl.deleteTexture(e.flow);
                for (const image of Object.values(e.images)) this.images.release(image.resource);
                this.entries.delete(water);
                this.controller.requestDraw();
            }
    }
    syncImages(e) {
        for (const slot of ['surface', 'caustics']) {
            const source = e.water.textures[slot] || '',
                had = e.images[slot];
            if ((had?.source || '') === source) continue;
            if (had) this.images.release(had.resource);
            delete e.images[slot];
            if (!source) continue;
            try {
                e.images[slot] = {source, resource: this.images.acquire(source, e.water.target)};
            } catch (error) {
                e.water.error = error.message;
                this.controller.error(error);
            }
        }
    }
    /** 这段代码对应的程序。出错的记在 water.shaderError，退回默认样子。 */
    programFor(water) {
        const code = water.code || '';
        if (code && shaderQuarantined(code)) {
            water.shaderError = '上次用这段着色器时显卡出了问题，已停用';
            return this.programFor({code: ''});
        }
        let made = this.programs.get(code);
        if (!made) {
            try {
                if (code) {
                    const lint = lintUserShader(code, /\bvec4\s+water\s*\(\s*Water\s+\w+\s*\)/, WATER_ENTRY);
                    if (lint) throw Object.assign(Error(lint.message), {problems: [lint]});
                }
                const program = createProgram(this.gl, VS, fragment(code));
                made = {program, u: Object.fromEntries(UNIFORMS.map(k => [k, this.gl.getUniformLocation(program, k)]))};
            } catch (error) {
                const problems = error.problems || parseShaderLog(error.message);
                made = {error: problems.length ? shaderProblemText(problems) : String(error.message).slice(0, 300)};
            }
            this.programs.set(code, made);
        }
        if (made.error) {
            if (water.shaderError !== made.error) this.controller.error(Error('水面着色器：' + made.error));
            water.shaderError = made.error;
            return this.programFor({code: ''});
        }
        if (code) {
            water.shaderError = '';
            this.recent.set(code, performance.now());
        }
        return made;
    }
    init() {
        if (this.quad) return;
        const gl = this.gl;
        this.vao = gl.createVertexArray();
        this.quad = gl.createBuffer();
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
        this.pair = new Float32Array(WATER_COLUMNS * 2);
        // 没有贴图、灯的时候采样器也得绑一张完整的
        this.white = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.white);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    /** 场景拷一份。浮点目标只能拷进 RGBA16F，默认帧缓冲看它有没有 alpha（和 Compositor 同一条规矩）。 */
    copyBackdrop(width, height, floating) {
        const gl = this.gl,
            format = floating ? 'rgba16f' : 'rgba8';
        if (!this.backdrop || this.backdropFormat !== format || this.backdropW !== width || this.backdropH !== height) {
            if (this.backdrop) gl.deleteTexture(this.backdrop);
            this.backdrop = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.backdrop);
            for (const [key, v] of [
                [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
                [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
                [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
                [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
            ])
                gl.texParameteri(gl.TEXTURE_2D, key, v);
            if (floating) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
            else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            this.backdropFormat = format;
            this.backdropW = width;
            this.backdropH = height;
        } else gl.bindTexture(gl.TEXTURE_2D, this.backdrop);
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
    }
    uploadRipples(e) {
        const gl = this.gl,
            water = e.water;
        if (!e.texture) {
            e.texture = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, e.texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, WATER_COLUMNS, 1, 0, gl.RG, gl.FLOAT, null);
            water.uploaded = -1;
        } else gl.bindTexture(gl.TEXTURE_2D, e.texture);
        if (water.uploaded === water.frame) return;
        for (let i = 0; i < WATER_COLUMNS; i++) {
            this.pair[i * 2] = water.height[i];
            this.pair[i * 2 + 1] = water.velocity[i];
        }
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WATER_COLUMNS, 1, gl.RG, gl.FLOAT, this.pair);
        water.uploaded = water.frame;
    }
    uploadFlow(e) {
        const gl = this.gl,
            water = e.water,
            grid = water.grid;
        if (!grid) return false;
        if (!e.flow || e.flowCols !== grid.cols || e.flowRows !== grid.rows) {
            if (e.flow) gl.deleteTexture(e.flow);
            e.flow = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, e.flow);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, grid.cols, grid.rows, 0, gl.RG, gl.FLOAT, null);
            e.flowCols = grid.cols;
            e.flowRows = grid.rows;
            e.flowData = new Float32Array(grid.cols * grid.rows * 2);
            water.gridUploaded = -1;
        } else gl.bindTexture(gl.TEXTURE_2D, e.flow);
        if (water.gridUploaded !== grid.frame) {
            grid.pack(e.flowData);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, grid.cols, grid.rows, gl.RG, gl.FLOAT, e.flowData);
            water.gridUploaded = grid.frame;
        }
        return true;
    }
    drawDroplets(e, projection, light) {
        const gl = this.gl,
            water = e.water,
            list = water.droplets;
        if (!list.length) return;
        if (!this.dropProgram) {
            this.dropProgram = createProgram(gl, DROP_VS, DROP_FS);
            this.dropU = Object.fromEntries(['projection', 'u_pixel', 'u_color'].map(k => [k, gl.getUniformLocation(this.dropProgram, k)]));
            this.dropVao = gl.createVertexArray();
            this.dropBuffer = gl.createBuffer();
            gl.bindVertexArray(this.dropVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.dropBuffer);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0);
            gl.vertexAttribDivisor(1, 1);
            this.dropData = new Float32Array(1200);
        }
        let n = 0;
        for (const d of list) {
            this.dropData[n * 3] = d.x;
            this.dropData[n * 3 + 1] = d.y;
            this.dropData[n * 3 + 2] = d.size;
            n++;
        }
        gl.useProgram(this.dropProgram);
        gl.bindVertexArray(this.dropVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dropBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.dropData.subarray(0, n * 3), gl.DYNAMIC_DRAW);
        const c = rgb(water.config.color);
        gl.uniformMatrix4fv(this.dropU.projection, false, projection);
        gl.uniform1f(this.dropU.u_pixel, water.config.pixelSize);
        gl.uniform3f(
            this.dropU.u_color,
            (0.45 + c[0] * 0.55) * light[0],
            (0.45 + c[1] * 0.55) * light[1],
            (0.45 + c[2] * 0.55) * light[2]
        );
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n);
    }
    draw(e, projection, pass, options = {}) {
        if (this.error || this.lost || this.context?.state?.blocked || pass !== 'color') return;
        const gl = this.gl,
            water = e.water,
            c = water.config,
            waters = this.waters;
        try {
            withGLState(
                gl,
                () => {
                    // 用到 2–6 号纹理单元，保护状态只管 0、1
                    const active = gl.getParameter(gl.ACTIVE_TEXTURE),
                        saved = [2, 3, 4, 5, 6].map(unit => {
                            gl.activeTexture(gl.TEXTURE0 + unit);
                            return [unit, gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.SAMPLER_BINDING)];
                        }),
                        framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
                        read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
                        viewport = gl.getParameter(gl.VIEWPORT),
                        blend = gl.isEnabled(gl.BLEND);
                    gl.activeTexture(active);
                    try {
                        this.init();
                        const made = this.programFor(water),
                            u = made.u;
                        const floating =
                            !!framebuffer && drawFramebufferIsFloat(gl, framebuffer);
                        const lighting = this.renderer.lighting,
                            lit = floating && lighting?.active ? lighting._spriteUniforms : null;
                        const unit = (index, texture, name) => {
                            gl.activeTexture(gl.TEXTURE0 + index);
                            gl.bindSampler(index, null);
                            if (texture) gl.bindTexture(gl.TEXTURE_2D, texture);
                            gl.uniform1i(u[name], index);
                        };
                        gl.useProgram(made.program);
                        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
                        gl.activeTexture(gl.TEXTURE0);
                        gl.bindSampler(0, null);
                        this.copyBackdrop(viewport[2], viewport[3], floating);
                        gl.uniform1i(u.u_backdrop, 0);
                        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
                        gl.activeTexture(gl.TEXTURE1);
                        gl.bindSampler(1, null);
                        this.uploadRipples(e);
                        gl.uniform1i(u.u_ripples, 1);
                        unit(2, lit?.u_litShadowed || this.white, 'u_litShadowed');
                        unit(3, lit?.u_litSunMask || this.white, 'u_litSunMask');
                        const picture = this.images.texture(e.images.surface?.resource),
                            causticMap = this.images.texture(e.images.caustics?.resource);
                        for (const [index, texture, name] of [
                            [4, picture || this.white, 'u_picture'],
                            [5, causticMap || this.white, 'u_causticMap']
                        ]) {
                            unit(index, texture, name);
                            // 像素风的纹理要硬边
                            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, c.pixelSize > 0 ? gl.NEAREST : gl.LINEAR);
                            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, c.pixelSize > 0 ? gl.NEAREST : gl.LINEAR);
                        }
                        gl.activeTexture(gl.TEXTURE6);
                        gl.bindSampler(6, null);
                        const flowing = this.uploadFlow(e);
                        if (!flowing) gl.bindTexture(gl.TEXTURE_2D, this.white);
                        gl.uniform1i(u.u_flow, 6);
                        const grid = water.grid,
                            level = waters.level(water),
                            bottom = flowing ? grid.top - grid.rows * grid.cell : waters.bottom(water),
                            top = flowing ? grid.top : level + c.wave + 42,
                            right = flowing ? grid.left + grid.cols * grid.cell : waters.right(water),
                            left = flowing ? grid.left : waters.left(water);
                        gl.bindVertexArray(this.vao);
                        gl.disable(gl.BLEND);
                        gl.disable(gl.DEPTH_TEST);
                        gl.disable(gl.CULL_FACE);
                        gl.disable(gl.STENCIL_TEST);
                        gl.colorMask(true, true, true, true);
                        gl.uniformMatrix4fv(u.projection, false, projection);
                        gl.uniform4f(u.rect, left, bottom, right, top);
                        // 第 0 行是最上面一行：v 要从顶往下数
                        gl.uniform4f(u.u_flowRect, left, top, right - left, bottom - top);
                        gl.uniform4fv(u.u_viewport, viewport);
                        gl.uniform3fv(u.u_color, rgb(c.color));
                        gl.uniform3fv(u.u_deep, rgb(c.deepColor));
                        gl.uniform3fv(u.u_ambient, lit ? lit.u_litAmbient : [1, 1, 1]);
                        gl.uniform3fv(u.u_sun, lit ? lit.u_litSun : [0, 0, 0]);
                        gl.uniform3fv(u.u_sunDir, lit ? lit.u_litSunDir : [0, 0, 1]);
                        gl.uniform4fv(u.u_params, water.params);
                        gl.uniform2f(u.u_scroll, c.textureScrollX, c.textureScrollY);
                        gl.uniform1f(u.u_level, level);
                        gl.uniform1f(u.u_time, waters.time());
                        gl.uniform1f(u.u_wave, c.wave);
                        gl.uniform1f(u.u_waveSpeed, c.waveSpeed);
                        gl.uniform1f(u.u_alpha, c.alpha);
                        // 清澈度 0–100 → 光和视线进多深：40 到 640 舞台单位
                        gl.uniform1f(u.u_reach, 40 + 6 * c.clarity);
                        gl.uniform1f(u.u_refraction, c.refraction);
                        gl.uniform1f(u.u_caustics, c.caustics / 100);
                        gl.uniform1f(u.u_rays, c.rays / 100);
                        gl.uniform1f(u.u_reflection, c.reflection / 100);
                        gl.uniform1f(u.u_span, WATER_CELL * WATER_COLUMNS);
                        gl.uniform1f(u.u_lit, lit ? 1 : 0);
                        gl.uniform1f(u.u_sunShadow, lit?.u_litSunShadow ? 1 : 0);
                        gl.uniform1f(u.u_pixel, c.pixelSize);
                        gl.uniform1f(u.u_steps, c.colorSteps);
                        gl.uniform1f(u.u_textureScale, c.textureScale);
                        gl.uniform1f(u.u_textureStrength, c.textureStrength / 100);
                        gl.uniform1f(u.u_hasPicture, picture ? 1 : 0);
                        gl.uniform1f(u.u_hasCaustic, causticMap ? 1 : 0);
                        gl.uniform1f(u.u_hasFlow, flowing ? 1 : 0);
                        gl.uniform1f(u.u_flowCell, grid?.cell || 1);
                        gl.drawArrays(gl.TRIANGLES, 0, 6);
                        this.drawCalls++;
                        water.error = '';
                        const glow = lit
                            ? [0, 1, 2].map(k => Math.min(1, lit.u_litAmbient[k] + lit.u_litSun[k]))
                            : [1, 1, 1];
                        this.drawDroplets(e, projection, glow);
                    } finally {
                        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
                        for (const [index, texture, sampler] of saved) {
                            gl.activeTexture(gl.TEXTURE0 + index);
                            gl.bindTexture(gl.TEXTURE_2D, texture);
                            gl.bindSampler(index, sampler);
                        }
                        gl.activeTexture(active);
                        gl[blend ? 'enable' : 'disable'](gl.BLEND);
                    }
                },
                options.fxGLState
            );
        } catch (error) {
            water.error = error.message;
            this.controller.error(error);
        }
    }
    inspect() {
        return {available: !!this.bridge && !this.error, error: this.error || '', drawCalls: this.drawCalls};
    }
    dispose() {
        this.before?.();
        for (const e of this.entries.values()) {
            e.unregister();
            if (e.texture) this.gl.deleteTexture(e.texture);
            if (e.flow) this.gl.deleteTexture(e.flow);
            for (const image of Object.values(e.images)) this.images?.release(image.resource);
        }
        this.entries.clear();
        this.context?.release();
        if (this.gl && this.quad) {
            for (const made of this.programs.values()) if (made.program) this.gl.deleteProgram(made.program);
            this.gl.deleteBuffer(this.quad);
            this.gl.deleteVertexArray(this.vao);
            if (this.backdrop) this.gl.deleteTexture(this.backdrop);
            if (this.white) this.gl.deleteTexture(this.white);
            if (this.dropProgram) {
                this.gl.deleteProgram(this.dropProgram);
                this.gl.deleteVertexArray(this.dropVao);
                this.gl.deleteBuffer(this.dropBuffer);
            }
        }
    }
}
