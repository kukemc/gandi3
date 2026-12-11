// 每帧绘制的两件事，不需要 GL：
// 1. 什么时候能跳过「画进 fbo 再整屏拷到屏幕」直接画进默认帧缓冲（_canDrawDirect）：任何一条红线（后处理、光照、
//    扩展包了 _drawThese、外面读过 renderer.fbo、登记要场景纹理）都要退回老路径，否则扩展拿到的场景纹理是旧的。
// 2. 舞台缓冲的像素预算（effectivePixelRatio / resize）：不设预算时必须和原来逐字一样。
const tap = require('tap');

global.window = global.window || {};
global.document = global.document || {createElement: () => ({getContext: () => {}})};
global.performance = global.performance || {now: () => Date.now()};

const RenderWebGL = require('../../src/RenderWebGL.js');
const GandiShaderManager = require('../../src/GandiShaderManager.js');

const makeRenderer = () => {
    const r = Object.create(RenderWebGL.prototype);
    r._frameId = 100;
    r._fbo = {framebuffer: {}, attachments: [{}]};
    r._fboReadFrame = -Infinity;
    r._fboInternal = false;
    r._sceneTextureUsers = 0;
    r.lighting = {active: false};
    const manager = Object.create(GandiShaderManager.prototype);
    manager.postProcessing = [];
    r._gandiShaderManager = manager;
    return r;
};

tap.test('什么都没开：直画', t => {
    t.equal(makeRenderer()._canDrawDirect(), true);
    t.end();
});

tap.test('注册了效果但没打开（bypass）不算后处理；打开了就退回老路径', t => {
    const r = makeRenderer();
    const effect = {bypass: true};
    r._gandiShaderManager.postProcessing.push(effect);
    t.equal(r._canDrawDirect(), true, 'bypass 为真');
    effect.bypass = 0;
    t.equal(r._canDrawDirect(), false, 'bypass 为 0：效果在跑');
    effect.bypass = false;
    t.equal(r._canDrawDirect(), false, 'bypass 为 false：效果在跑');
    t.end();
});

tap.test('开着光照：退回老路径', t => {
    const r = makeRenderer();
    r.lighting.active = true;
    t.equal(r._canDrawDirect(), false);
    t.end();
});

tap.test('扩展包了 _drawThese（实例上换掉）：退回老路径', t => {
    const r = makeRenderer();
    const own = r._drawThese;
    r._drawThese = function (...args) {
        return own.apply(this, args);
    };
    t.equal(r._canDrawDirect(), false);
    t.end();
});

tap.test('扩展换了后处理管理器的 sync / execPostProcessingRender：退回老路径', t => {
    const r = makeRenderer();
    r._gandiShaderManager.sync = () => {};
    t.equal(r._canDrawDirect(), false);
    const r2 = makeRenderer();
    r2._gandiShaderManager.execPostProcessingRender = () => false;
    t.equal(r2._canDrawDirect(), false);
    t.end();
});

tap.test('外面读过 renderer.fbo：之后 FBO_READ_GRACE_FRAMES 帧照老路径画，再之后回到直画', t => {
    const r = makeRenderer();
    t.equal(r.fbo, r._fbo, '取值器给的就是那个帧缓冲');
    t.equal(r._canDrawDirect(), false, '读过的这一帧');
    r._frameId += RenderWebGL.FBO_READ_GRACE_FRAMES;
    t.equal(r._canDrawDirect(), false, '余量的最后一帧');
    r._frameId += 1;
    t.equal(r._canDrawDirect(), true, '过了余量');
    t.end();
});

tap.test('渲染器自己（同步、后处理着色器）读 fbo 不算外面在读', t => {
    const r = makeRenderer();
    r._fboInternal = true;
    t.ok(r.fbo);
    r._fboInternal = false;
    t.equal(r._canDrawDirect(), true);
    t.end();
});

tap.test('写 renderer.fbo 仍然生效（老代码会整个换掉它）', t => {
    const r = makeRenderer();
    const other = {framebuffer: {}};
    r.fbo = other;
    t.equal(r._fbo, other);
    t.end();
});

tap.test('requireSceneTexture：登记着就走老路径，撤销后回来；重复撤销不多减', t => {
    const r = makeRenderer();
    const release = r.requireSceneTexture();
    t.equal(r._canDrawDirect(), false);
    release();
    release();
    t.equal(r._sceneTextureUsers, 0);
    t.equal(r._canDrawDirect(), true);
    t.end();
});

tap.test('总开关关掉：一律老路径', t => {
    const r = makeRenderer();
    RenderWebGL.DIRECT_DRAW_ENABLED = false;
    try {
        t.equal(r._canDrawDirect(), false);
    } finally {
        RenderWebGL.DIRECT_DRAW_ENABLED = true;
    }
    t.end();
});

// ---- 像素预算 ----

const makeSizedRenderer = () => {
    const canvas = {width: 0, height: 0};
    const r = Object.create(RenderWebGL.prototype);
    r._gl = {canvas};
    r._pixelBudget = {maxRatio: Infinity, maxPixels: Infinity, minRatio: 0.5};
    r._requestedSize = null;
    r.textureBudget = {setViewport () {}};
    r._createFBO = () => {};
    r.draw = () => {};
    r._updateRenderQuality = () => {};
    return {r, canvas};
};

const withDpr = (dpr, fn) => {
    const old = global.window.devicePixelRatio;
    global.window.devicePixelRatio = dpr;
    try {
        fn();
    } finally {
        global.window.devicePixelRatio = old;
    }
};

tap.test('不设预算：缓冲 = CSS 尺寸 × devicePixelRatio，和原来一样', t => {
    withDpr(3, () => {
        const {r, canvas} = makeSizedRenderer();
        r.resize(480, 360);
        t.same([canvas.width, canvas.height], [1440, 1080]);
        t.equal(r.effectivePixelRatio(480, 360), 3);
    });
    t.end();
});

tap.test('倍数封顶：DPR 3 封到 2；DPR 本来就低的不动', t => {
    withDpr(3, () => {
        const {r, canvas} = makeSizedRenderer();
        r.setPixelBudget({maxRatio: 2});
        r.resize(480, 360);
        t.same([canvas.width, canvas.height], [960, 720]);
    });
    withDpr(1.25, () => {
        const {r, canvas} = makeSizedRenderer();
        r.setPixelBudget({maxRatio: 2});
        r.resize(480, 360);
        t.same([canvas.width, canvas.height], [600, 450]);
    });
    t.end();
});

tap.test('总像素封顶：缓冲不超过 maxPixels，宽高比不变', t => {
    withDpr(2, () => {
        const {r, canvas} = makeSizedRenderer();
        r.setPixelBudget({maxRatio: 2, maxPixels: 3840 * 2160});
        r.resize(3840, 2160);
        t.ok(canvas.width * canvas.height <= 3840 * 2160 * 1.001, `${canvas.width}x${canvas.height}`);
        t.equal(Math.round(canvas.width / canvas.height * 1000), Math.round(3840 / 2160 * 1000));
    });
    t.end();
});

tap.test('预算压出来的倍数不低于 minRatio', t => {
    withDpr(2, () => {
        const {r} = makeSizedRenderer();
        r.setPixelBudget({maxPixels: 100, minRatio: 0.5});
        t.equal(r.effectivePixelRatio(1000, 1000), 0.5);
    });
    t.end();
});

tap.test('改预算立刻按上次的尺寸重算；撤掉预算回到原来的尺寸', t => {
    withDpr(3, () => {
        const {r, canvas} = makeSizedRenderer();
        r.resize(480, 360);
        r.setPixelBudget({maxRatio: 2});
        t.same([canvas.width, canvas.height], [960, 720]);
        r.setPixelBudget(null);
        t.same([canvas.width, canvas.height], [1440, 1080]);
    });
    t.end();
});

tap.test('setPixelBudget(…, false) 只记下不重算，等调用方自己 resize', t => {
    withDpr(3, () => {
        const {r, canvas} = makeSizedRenderer();
        r.resize(480, 360);
        r.setPixelBudget({maxRatio: 2}, false);
        t.same([canvas.width, canvas.height], [1440, 1080]);
        r.resize(480, 360);
        t.same([canvas.width, canvas.height], [960, 720]);
    });
    t.end();
});
