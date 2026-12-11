const twgl = require('twgl.js');

const Skin = require('./Skin');
const {markAtlasable} = require('./TextureAtlas');
const {loadSvgString, serializeSvgToString} = require('scratch-svg-renderer');
const ShaderManager = require('./ShaderManager');
const {mayComposite, planSlices, loadSlices} = require('./composite/svgSlices');

/**
 * Costumes written by Gandi's costume editor carry `data-p2-*` attributes on
 * their elements (gandi-gui, paint2/io/svgOut.ts).
 * @const {RegExp}
 */
const EDITOR_SVG = /\sdata-p2-/;

/**
 * Parse an SVG the costume editor wrote, without scratch-svg-renderer's
 * stroke-width normalisation.
 *
 * `loadSvgString` runs `transformStrokeWidths` on every costume: it pushes each
 * group's transform down to the leaves and bakes path transforms into the path
 * data. That is there for Scratch 2.0's stroke quirks, and for a picture that
 * never refers to its own coordinates it changes nothing visible. The editor's
 * pictures do refer to them: an effect's filter region, the clip that makes an
 * inside or outside stroke, a clipping mask are all written in the coordinates
 * of the element that uses them. Once the transform is baked out of that
 * element they point somewhere else, and a shape that had been dragged lost its
 * glow, its stroke or itself on the stage while the editor and the costume's
 * thumbnail still showed it.
 *
 * Nothing else in the normalisation applies to these files: they always have a
 * viewBox and a size, and none of the Illustrator or Scratch 2.0 fix-ups match
 * them. Images are still drawn pixelated, as loadSvgString does.
 *
 * @param {string} svgData - the SVG source.
 * @return {?SVGSVGElement} the parsed SVG, or null to use loadSvgString.
 */
const loadEditorSvg = svgData => {
    if (!EDITOR_SVG.test(svgData)) return null;
    const svgDom = new DOMParser().parseFromString(svgData, 'text/xml');
    const svgTag = svgDom.documentElement;
    if (!svgTag || svgTag.localName !== 'svg' ||
        svgDom.getElementsByTagName('parsererror').length > 0 ||
        !svgTag.getAttribute('viewBox') || !svgTag.getAttribute('width') || !svgTag.getAttribute('height')) {
        return null;
    }
    const pixelated = 'image-rendering: optimizespeed; image-rendering: pixelated;';
    for (const image of Array.from(svgTag.getElementsByTagName('image'))) {
        const style = image.getAttribute('style');
        image.setAttribute('style', style ? `${pixelated} ${style}` : pixelated);
    }
    return svgTag;
};

/** viewBox 的四个数：SVG 的数字写法，逗号和空白都能隔开。 */
const VIEWBOX_NUMBER = '[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][-+]?\\d+)?';
// 只认 XML 的空白：别的空白字符（不换行空格这类）浏览器的 viewBox 解析不认，交给真解析去判
const VIEWBOX_SEP = '(?:[ \\t\\r\\n]*,[ \\t\\r\\n]*|[ \\t\\r\\n]+)';
const VIEWBOX = new RegExp(`^[ \\t\\r\\n]*(${VIEWBOX_NUMBER})${VIEWBOX_SEP}(${VIEWBOX_NUMBER})${VIEWBOX_SEP}` +
    `(${VIEWBOX_NUMBER})${VIEWBOX_SEP}(${VIEWBOX_NUMBER})[ \\t\\r\\n]*$`);
/** 根元素上的一个属性：名字 = '值' 或 "值"。 */
const ROOT_ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * 不解析整份文档，只从根元素的属性里读出 viewBox（尺寸和旋转中心只要它）。
 *
 * 打开作品时每张矢量造型都要先有尺寸（VM 建完皮肤马上读 size、算旋转中心），以前为此当场把整份 SVG
 * 交给 DOMParser 再做一遍 transformStrokeWidths：五百多张造型的作品里这一步占了打开时间的一半以上，
 * 而那时一张图都还不用画。规整不会改有 viewBox 的根元素的 viewBox（transformStrokeWidths 只动图形，
 * transformImages 只动 <image>，缺 width / height 时从 viewBox 补），所以读属性得到的和解析之后
 * `svgTag.viewBox.baseVal` 是同一组数。
 *
 * 只认最规矩的写法，别的一律返回 null、照旧当场解析：根元素前面只能有 XML 声明、处理指令和注释（有
 * DOCTYPE 就可能有实体）；根元素就是不带前缀的 <svg>；xmlns 没写或者就是 SVG 的；viewBox 是四个
 * 普通数字、宽高不为负、值里没有实体引用。
 * @param {string} svgData - SVG 源文本。
 * @returns {?{x: number, y: number, width: number, height: number}} viewBox，读不准时 null。
 */
const peekViewBox = svgData => {
    if (typeof svgData !== 'string') return null;
    let at = 0;
    const length = svgData.length;
    if (svgData.charCodeAt(0) === 0xFEFF) at = 1;
    for (;;) {
        while (at < length && /\s/.test(svgData[at])) at++;
        if (svgData.startsWith('<?', at)) {
            const end = svgData.indexOf('?>', at + 2);
            if (end < 0) return null;
            at = end + 2;
        } else if (svgData.startsWith('<!--', at)) {
            const end = svgData.indexOf('-->', at + 4);
            if (end < 0) return null;
            at = end + 3;
        } else {
            break;
        }
    }
    if (!svgData.startsWith('<svg', at) || !/[\s/>]/.test(svgData[at + 4] || '')) return null;
    at += 4;
    let viewBox = null;
    ROOT_ATTRIBUTE.lastIndex = at;
    let match;
    while ((match = ROOT_ATTRIBUTE.exec(svgData)) !== null) {
        const name = match[1];
        const value = typeof match[2] === 'string' ? match[2] : match[3];
        if (name === 'viewBox') {
            if (viewBox !== null) return null;
            viewBox = value;
        } else if (name === 'xmlns' && value !== SVG_NS) {
            return null;
        }
        at = ROOT_ATTRIBUTE.lastIndex;
    }
    // 属性读完必须正好到根元素的结尾，否则就是没读懂的写法
    const rest = svgData.slice(at, at + 3);
    if (!/^\s*\/?>/.test(rest)) return null;
    if (viewBox === null || viewBox.indexOf('&') >= 0) return null;
    if (!VIEWBOX.test(viewBox)) return null;
    /*
     * 数值交给浏览器自己的 viewBox 解析：它按单精度逐位累加，和「先读成双精度再 fround」在最后一位上会不一样
     * （catparty 里 97.61269 就差一位），而尺寸、旋转中心要和整份解析之后读到的逐位相同。往一个空的 <svg>
     * 元素上设属性只解析这一个属性，不建文档。
     */
    const element = viewBoxElement();
    if (element === null) return null;
    element.setAttribute('viewBox', viewBox);
    const {x, y, width, height} = element.viewBox.baseVal;
    if (!(width >= 0) || !(height >= 0) || !isFinite(x) || !isFinite(y) || !isFinite(width) || !isFinite(height)) {
        return null;
    }
    return {x, y, width, height};
};

/** peekViewBox 借来解析属性值的 <svg> 元素；没有 DOM（单测）时 null。 */
let viewBoxProbe;
const viewBoxElement = () => {
    if (typeof viewBoxProbe === 'undefined') {
        viewBoxProbe = null;
        if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
            const element = document.createElementNS(SVG_NS, 'svg');
            if (element && element.viewBox && element.viewBox.baseVal !== undefined) viewBoxProbe = element;
        }
    }
    return viewBoxProbe;
};

/**
 * 把 SVG 源文本解析成渲染用的元素：造型编辑器写的走 loadEditorSvg，其余走 scratch-svg-renderer 的规整。
 * @param {string} svgData - SVG 源文本。
 * @returns {{svgTag: SVGSVGElement, editor: boolean}} 元素，以及是不是造型编辑器写的（只有它可能是合成造型）。
 */
const parseSkinSvg = svgData => {
    const editorTag = loadEditorSvg(svgData);
    return {svgTag: editorTag || loadSvgString(svgData), editor: editorTag !== null};
};

/**
 * All scaled renderings of the SVG are stored in an array. The 1.0 scale of
 * the SVG is stored at the 8th index. The smallest possible 1 / 256 scale
 * rendering is stored at the 0th index.
 * @const {number}
 */
const INDEX_OFFSET = 8;

/**
 * How many SVGs may be handed to the browser in one frame.
 *
 * Turning an SVG into an image costs the browser a whole isolated document,
 * measured at about ten milliseconds each -- near enough the same whether the
 * file is two hundred bytes or five megabytes, and the same again through
 * createImageBitmap.  A project whose text engine wears a font atlas asks for
 * every glyph the moment the flag is clicked: one measured here wanted 1933 of
 * them within three seconds, and the browser did them back to back on the main
 * thread.  The editor froze for the best part of a minute, single frames over
 * five seconds.
 *
 * The queue does not make the work smaller, only steadier.  Measured on that
 * project, first run after loading:
 *
 *                       longest frame   frames over 100 ms
 *     no queue               5721 ms                  289
 *     four per frame          337 ms                  168
 *     two per frame           190 ms                   38
 *
 * Two it is.  The whole atlas is then ready in about twenty seconds rather
 * than eleven, which costs nothing visible: skins are rasterised in the order
 * the project asked for them, so whatever it is actually drawing comes first
 * and the rest is a preload.  A costume whose turn has not come draws as empty
 * -- which is what it did before it arrived anyway.
 *
 * For scale: the same project runs its second flag click, with every costume
 * already rasterised, at 591 ms for the longest frame.  Most of what is left
 * above is the project itself, not this.
 * @const {number}
 */
const RASTER_PER_FRAME = 2;

/*
 * 上面那个 2 是保底，不是上限：一帧里交给浏览器的同步开销（解析、序列化、建 blob）照现在的机器量是一张 2 ms 上下，
 * 剩下的转图在浏览器那边异步做，同时在路上的越多到得越快（同一批 60 张：逐张 17.7 ms / 张，同时 8 张 6 ms / 张，
 * 都没有长任务）。只放 2 张时，作品刚开始、好几个角色同时播逐帧动画，每帧冒出来的新造型远多于 2 张，排不过来的
 * 就画成空的（一闪一闪）。所以这一帧还有余量就接着放，花满 RASTER_BUDGET_MS 或者放满 RASTER_MAX_PER_FRAME 为止；
 * 一张就很贵的（上面那种字库）照样只放保底的 2 张，长帧不会比原来更长。
 */
/** 一帧里交给浏览器的同步耗时，超过保底的部分最多花这么多（毫秒）。 */
const RASTER_BUDGET_MS = 4;
/** 一帧最多交几张。 */
const RASTER_MAX_PER_FRAME = 8;

/** Skins waiting their turn; see RASTER_PER_FRAME. */
const rasterQueue = [];
let rasterPumping = false;

/**
 * How many at the front of rasterQueue are there because a frame tried to draw them.
 *
 * A skin joins the queue the moment a drawable wears it (Skin.prepare), drawn or not: a project
 * that walks a hidden sprite through all its costumes at the flag, or makes a clone of every
 * kind, queues hundreds that nobody is looking at. In arrival order the backdrop and the clones
 * actually on stage waited behind all of them -- the stage stayed white for seconds and a
 * "run without screen refresh" script seemed to fill in one clone at a time (feedback #379).
 * So a skin a draw asks for moves up to here, behind only others that were drawn.
 */
let rasterDrawnAhead = 0;

/*
 * 紧跟在「正在画」后面的一档：马上就要换上的造型（角色刚换到第 N 张，第 N+1、N+2… 张，见 SVGSkin#prefetch）。
 * 逐帧动画下一帧几乎总是下一张造型；等它真被换上再排队，它就得在空图或旧图上停一两帧。提前几帧排进来，换上时
 * 图已经到了。排在「正在画」后面：真在舞台上缺图的永远先走。
 * 队列的样子：[正在画的 rasterDrawnAhead 张][马上要换上的 rasterSoonAhead 张][其余]
 */
let rasterSoonAhead = 0;

/** 从队头拿走一张：先从「正在画」那一档扣，再从「马上要换上」那一档扣。 */
const shiftRaster = () => {
    if (rasterDrawnAhead > 0) rasterDrawnAhead--;
    else if (rasterSoonAhead > 0) rasterSoonAhead--;
    const skin = rasterQueue.shift();
    skin._imageSoonQueued = false;
    return skin;
};

/** 从队列中间拿走一张（销毁、升档），两档的计数跟着改。 */
const removeFromRaster = skin => {
    const at = rasterQueue.indexOf(skin);
    if (at < 0) return;
    rasterQueue.splice(at, 1);
    if (at < rasterDrawnAhead) rasterDrawnAhead--;
    else if (at < rasterDrawnAhead + rasterSoonAhead) rasterSoonAhead--;
    skin._imageSoonQueued = false;
};

/** Let the next few through, then come back next frame. */
const pumpRaster = () => {
    const start = performance.now();
    for (let i = 0; i < RASTER_MAX_PER_FRAME && rasterQueue.length > 0; i++) {
        if (i >= RASTER_PER_FRAME && performance.now() - start >= RASTER_BUDGET_MS) break;
        shiftRaster()._startImage();
    }
    if (rasterQueue.length > 0) {
        requestAnimationFrame(pumpRaster);
    } else {
        rasterPumping = false;
    }
};

/*
 * 后台预加载：没人穿过的矢量造型，在页面空闲时一张一张先交给浏览器。
 *
 * 打开作品时不全部转图（见 setSVG 里那段：两千个造型要多四十秒），但那样每张造型第一次被换上时都要等
 * 一两帧，逐帧动画第一轮就会卡（反馈 #563）。所以作品装完、没人再加造型之后，趁空闲把剩下的慢慢转好：
 * - 每帧拿一小段时间（PRELOAD_BUDGET_MS）交几张，同时在路上的不超过 IDLE_PARALLEL 张，到了（或等了
 *   IDLE_GAP_MS）才补下一张，不和作品抢帧；
 * - 真有角色要画的（rasterQueue 里的）永远先走，那边有活这边就让开；
 * - 只转成图片，不建纹理：纹理还是第一次画的时候按当时的大小做。
 */
/*
 * 最后一次 setSVG 之后等多久才开始（作品还在装的时候不插队）。原来是 1500：装完的作品要空等一秒半才开始转，
 * 那段时间点绿旗，逐帧动画的每一张都得现排队（一闪一闪的主要来源）。造型是一批一批进来的，两批之间
 * 隔不了几十毫秒，150 足够认出「装完了」。
 */
const IDLE_START_MS = 150;
/** 一张没在这么久里到，就不等它了，开始下一张。 */
const IDLE_GAP_MS = 200;
/*
 * 同时在路上几张。原来一次一张、到了才开始下一张，五百张造型的作品要转十来秒；转图大部分在浏览器那边异步做，
 * 同时 4–8 张时一张平均 6–8 ms，主线程上没有长任务（见 RASTER_BUDGET_MS 那段的量法）。
 */
const IDLE_PARALLEL = 6;
/*
 * 每帧最多花在交图上的同步时间（毫秒；一张约 2 ms，至少交一张）。原来只在 requestIdleCallback 的空闲里交：
 * 作品一跑起来浏览器几乎不给空闲，catparty 点绿旗后 5 秒还剩一半没转（实测 514 → 255），逐帧动画和新克隆体
 * 第一次露面全是空的。每帧固定拿一小段，跑着的时候也一直往前走，几秒内转完（同样量法 514 → 0）。
 */
const PRELOAD_BUDGET_MS = 3;

const idleQueue = [];
let idleStartTimer = null;
let idleScheduled = false;
/** 在路上的（交给浏览器、还没到）：皮肤 → 等不及时放弃它的计时器。 */
const idleInFlight = new Map();

const scheduleIdle = () => {
    if (idleScheduled || idleInFlight.size >= IDLE_PARALLEL || idleStartTimer !== null || idleQueue.length === 0) return;
    idleScheduled = true;
    requestAnimationFrame(pumpIdle);
};

const idleDone = skin => {
    const timer = idleInFlight.get(skin);
    if (typeof timer === 'undefined') return;
    clearTimeout(timer);
    idleInFlight.delete(skin);
    scheduleIdle();
};

/*
 * 下一张先转谁：舞台上看得见的角色身上那张（正在穿着、图还没到）最先，再是它们接下来要换的几张
 * （按 _preloadRank，见 SVGSkin#prefetch），最后是其余的，按进来的先后。只在取的时候挑一次：队列只有几百张，
 * 一次扫描比维护一个随时在变的优先队列省事，而且每张只被挑走一次。
 */
const takeIdle = () => {
    let best = -1;
    let bestRank = Infinity;
    for (let i = 0; i < idleQueue.length; i++) {
        const rank = idleQueue[i]._preloadRank;
        if (rank < bestRank) {
            bestRank = rank;
            best = i;
            if (rank === 0) break;
        }
    }
    if (best < 0) best = 0;
    const skin = idleQueue[best];
    idleQueue.splice(best, 1);
    skin._idleQueued = false;
    return skin;
};

const pumpIdle = () => {
    idleScheduled = false;
    // 有角色在等着画的先走（它们在 pumpRaster 里，这一帧让给它们），下一帧再来
    if (rasterQueue.length === 0) {
        const start = performance.now();
        let started = 0;
        while (idleQueue.length > 0 && idleInFlight.size < IDLE_PARALLEL &&
            (started === 0 || performance.now() - start < PRELOAD_BUDGET_MS)) {
            const skin = takeIdle();
            // 已经被穿上排进了正式队列、已经转过、或者销毁了的，跳过
            if (!skin._pending || skin._imageRequested || skin._imageQueued) continue;
            idleInFlight.set(skin, setTimeout(() => idleDone(skin), IDLE_GAP_MS));
            skin._startImage();
            started++;
        }
    }
    scheduleIdle();
};

/** 有新的造型进来：排到预加载队尾，并把开始时间往后推。 */
const queueIdlePreload = skin => {
    if (typeof requestAnimationFrame !== 'function') return; // 无头（单测）：没人看，不预加载
    if (!skin._idleQueued) {
        skin._idleQueued = true;
        idleQueue.push(skin);
    }
    if (idleStartTimer !== null) clearTimeout(idleStartTimer);
    idleStartTimer = setTimeout(() => {
        idleStartTimer = null;
        scheduleIdle();
    }, IDLE_START_MS);
};

/**
 * A tile's edge in texture pixels, without the gutter.
 *
 * Big enough that a full-screen costume is a few dozen draws rather than hundreds; small enough
 * that scrolling a level rasterises a strip of them per frame instead of one huge picture.
 * @const {number}
 */
const TILE_SIZE = 512;

/**
 * Pixels rasterised around each tile beyond its own area.
 *
 * With linear filtering a texel at the edge is blended with whatever lies past it, and past a
 * tile's last texel there is nothing -- so without this every tile boundary shows through as a
 * hairline seam. The gutter holds the neighbour's content, and the drawn region stops short of it.
 * @const {number}
 */
const TILE_GUTTER = 2;

/** Edge of the canvas a tile is drawn on. */
const TILE_CANVAS = TILE_SIZE + (2 * TILE_GUTTER);

/** What one tile's texture takes. */
const TILE_BYTES = TILE_CANVAS * TILE_CANVAS * 4;

/**
 * The 2D canvas every skin rasterises its tiles on. One is enough: tiles are all the same size
 * and are copied into a texture as soon as they are drawn.
 * @type {HTMLCanvasElement}
 */
let tileCanvas = null;
let tileContext = null;
const getTileContext = () => {
    if (!tileContext) {
        tileCanvas = document.createElement('canvas');
        tileCanvas.width = TILE_CANVAS;
        tileCanvas.height = TILE_CANVAS;
        tileContext = tileCanvas.getContext('2d');
    }
    return tileContext;
};

/** Largest power of two not above `value`, as an exponent; `value` must be positive. */
const floorLog2 = value => Math.floor(Math.log2(value));

/**
 * The edge of the canvas whole pictures are rasterised on, a piece at a time.
 *
 * Each skin used to own a canvas and size it to the picture it was making: up to 8 M pixels, and
 * the browser backs a canvas that size with a GPU surface plus a stencil buffer for drawing the
 * SVG's paths. Making that surface is the allocation that failed ("Error allocating Texture2D",
 * "failed to attach a stencil buffer", then "context lost via Skia OOM") when a camera moved onto
 * a few big costumes at once, and it took the GPU process -- every WebGL context of the page --
 * with it. Now there is one canvas this size, made once, and a big picture is drawn onto it a
 * square at a time and copied into its texture square by square. The largest transient surface
 * is 4 MB, however big the picture.
 * @const {number}
 */
const RASTER_CHUNK = 1024;

/** Pixels of the neighbouring square drawn around each square where two meet; see _makeTexture. */
const RASTER_GUTTER = 16;

let rasterCanvas = null;
let rasterContext = null;
const getRasterContext = () => {
    if (!rasterContext) {
        rasterCanvas = document.createElement('canvas');
        rasterCanvas.width = RASTER_CHUNK + (2 * RASTER_GUTTER);
        rasterCanvas.height = RASTER_CHUNK + (2 * RASTER_GUTTER);
        rasterContext = rasterCanvas.getContext('2d');
    }
    return rasterContext;
};

/** The canvas pictures up to WHOLE_RASTER_PIXELS are rasterised on in one piece; see _makeTexture. */
let wholeCanvas = null;
let wholeContext2d = null;
const getWholeContext = () => {
    if (!wholeContext2d) {
        wholeCanvas = document.createElement('canvas');
        wholeContext2d = wholeCanvas.getContext('2d');
    }
    return wholeContext2d;
};

/**
 * The canvas silhouettes are rasterised on. Touching tests read the pixels back, so this one is
 * asked to live in memory (willReadFrequently): reading back a GPU canvas stalls until the GPU has
 * caught up, and the picture is only ever read, never shown.
 */
let silhouetteCanvas = null;
let silhouetteContext = null;
const getSilhouetteContext = () => {
    if (!silhouetteContext) {
        silhouetteCanvas = document.createElement('canvas');
        silhouetteContext = silhouetteCanvas.getContext('2d', {willReadFrequently: true});
    }
    return silhouetteContext;
};

/**
 * Draw a picture at the context's current transform: the whole image at its own size, or one cell of
 * a composite costume's slice sheet (see composite/svgSlices), which lands where the whole image would.
 * @param {CanvasRenderingContext2D} ctx - The context.
 * @param {HTMLImageElement} image - The picture.
 * @param {?{x: number, y: number, width: number, height: number}} cell - The part of it to draw, or null.
 */
const drawPicture = (ctx, image, cell) => {
    if (cell) {
        ctx.drawImage(image, cell.x, cell.y, cell.width, cell.height, 0, 0, cell.width, cell.height);
    } else {
        ctx.drawImage(image, 0, 0);
    }
};

/**
 * @param {WebGLRenderingContext} gl - A context.
 * @returns {boolean} true for WebGL 2.
 */
const isWebGL2 = gl => typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

/**
 * Put a canvas region into a texture at (x, y). WebGL 2 takes a sub-rectangle of the source
 * directly; WebGL 1 needs the canvas to be exactly that size.
 * @param {WebGLRenderingContext} gl - The context.
 * @param {HTMLCanvasElement} canvas - The source; its top left `width` x `height` is copied.
 * @param {number} x - Destination x in the texture.
 * @param {number} y - Destination y.
 * @param {number} width - Width of the region.
 * @param {number} height - Height of the region.
 */
const uploadRegion = (gl, canvas, x, y, width, height) => {
    if (isWebGL2(gl)) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    }
};

class SVGSkin extends Skin {
    /**
     * Create a new SVG skin.
     * @param {!int} id - The ID for this Skin.
     * @param {!RenderWebGL} renderer - The renderer which will use this skin.
     * @constructor
     * @extends Skin
     */
    constructor (id, renderer) {
        super(id);

        /** @type {RenderWebGL} */
        this._renderer = renderer;
        /**
         * ccw: to support box2d
         */
        this._svgTag = null;
        /** @type {HTMLImageElement} */
        this._svgImage = document.createElement('img');

        /** @type {boolean} */
        this._svgImageLoaded = false;

        /** What setSVG kept back until something wants to draw it. */
        this._pending = null;

        /** Whether the image has been asked for; see _ensureImage. */
        this._imageRequested = false;

        /** Waiting its turn in the rasterisation queue; see RASTER_PER_FRAME. */
        this._imageQueued = false;

        /** Moved up the queue because a draw asked for it; see rasterDrawnAhead. */
        this._imageDrawnQueued = false;

        /** 排在「马上要换上」那一档；见 rasterSoonAhead。 */
        this._imageSoonQueued = false;

        /**
         * 后台预加载里的先后：0 = 舞台上看得见的角色正穿着，1、2… = 它接下来第几张，Infinity = 没人提过。
         * 见 takeIdle、SVGSkin#prefetch。
         */
        this._preloadRank = Infinity;

        /**
         * Whether anything has ever wanted to draw this skin.
         *
         * Once it has, a new picture (setSVG again) is loaded straight away rather than waiting to
         * be asked: the thing wearing it is on stage, and nobody asks for a texture until the
         * renderer is dirty, which nothing makes it until the picture arrives. See setSVG.
         */
        this._wanted = false;

        /** The blob URL the image is loading from, so it can be let go of. */
        this._imageSource = null;

        /** @type {Array<number>} */
        this._size = [0, 0];

        /**
         * Whole-picture textures by level (see INDEX_OFFSET). A level the budget let go of is a hole
         * here again: other code walks this array checking each texture is still alive.
         * @type {Array<WebGLTexture>}
         */
        this._scaledMIPs = [];

        /**
         * The budget entries of those textures, by the same level.
         * @type {Array<TextureBudget.Entry>}
         */
        this._mipEntries = [];

        /**
         * The scale the silhouette was last rasterised at; 0 if not since the picture changed.
         * @type {number}
         */
        this._largestMIPScale = 0;

        /**
         * Levels a texture has been asked for since the picture last changed, one bit each.
         *
         * The silhouette used to be a by-product of making textures: whenever a level was made for
         * the first time, at a scale above the silhouette's and within its budget, the silhouette
         * was replaced by that rendering. So how finely touching sees a costume has depended on the
         * scales it has been drawn at -- a full-screen stage gives finer silhouettes. Textures now
         * come and go with the budget, but this remembers which levels have been asked for, so
         * the silhouette follows exactly the same sequence it always did. See _noteLevel.
         * @type {number}
         */
        this._requestedLevels = 0;

        /** The silhouette's pixels were let go of (see sweepSilhouettes) and are made again on demand. */
        this._silhouetteReleased = false;

        /** The renderer frame the silhouette was last wanted in. */
        this._silhouetteUsed = 0;

        /**
         * The largest scale the whole picture is kept as one texture at; see _fitMaxTextureScale.
         * Above it the picture is drawn from tiles.
         * @type {Number}
         */
        this._maxTextureScale = 1;

        /**
         * Tiles of the picture at scales too big for one texture, by `${level}:${column}:${row}`.
         * Each is {texture, level, tx, ty, used}; `used` is the renderer's frame counter when the
         * tile was last drawn, which is what eviction goes by.
         * @type {Map<string, object>}
         */
        this._tiles = new Map();

        /**
         * 合成造型（用了混合模式、背景模糊的 paint2 造型）切好的几片，按绘制顺序：
         * `{list: [{colour, mask, mode, backdropBlur}], textures}`。colour / mask 是颜色片和遮罩的图
         * `{image, box}`：没有文字的片都拼在一张图里，box 是它那一格；有文字的单独一张，box 是 null（见
         * composite/svgSlices 的 layoutSlices）。textures 是一级要几张纹理。普通造型是 null。和整张一起
         * 装载，都到了才一起换上；见 _startImage、getCompositePasses。
         * @type {?object}
         */
        this._slices = null;

        /** 正在装载的切片（composite/svgSlices 的 loadSlices），换新图时作废。 */
        this._sliceLoad = null;

        /**
         * 切片的纹理，按级别（同 _scaledMIPs），一级一整套：`{passes, textures, entry}`。
         * 预算放掉的一级在这里又是个洞。
         * @type {Array<object>}
         */
        this._sliceSets = [];

        /** 算没算进渲染器的 _compositeSkinCount；见 _updateCompositeCount。 */
        this._compositeCounted = false;
    }

    /**
     * Dispose of this object. Do not use it after calling this method.
     */
    dispose () {
        // Out of the queue first: a disposed skin must not reach the browser a
        // frame later.
        this._pending = null;
        if (this._idleQueued) {
            const at = idleQueue.indexOf(this);
            if (at >= 0) idleQueue.splice(at, 1);
            this._idleQueued = false;
        }
        idleDone(this);
        this._flushPictureWaiters();
        if (this._imageQueued) {
            removeFromRaster(this);
            this._imageQueued = false;
        }
        this._dropSliceLoad();
        this.resetMIPs();
        this._slices = null;
        this._updateCompositeCount();
        this._releaseImageSource();
        super.dispose();
    }

    /**
     * @return {Array<number>} the natural size, in Scratch units, of this skin.
     */
    get size () {
        return [this._size[0], this._size[1]];
    }

    useNearest (scale, drawable) {
        // If the effect bits for mosaic, pixelate, whirl, or fisheye are set, use linear
        if ((drawable.enabledEffects & (
            ShaderManager.EFFECT_INFO.fisheye.mask |
            ShaderManager.EFFECT_INFO.whirl.mask |
            ShaderManager.EFFECT_INFO.pixelate.mask |
            ShaderManager.EFFECT_INFO.mosaic.mask
        )) !== 0) {
            return false;
        }
        if ((drawable.enabledExtraEffects & (
            ShaderManager.EXTRA_EFFECT_INFO.gaussianBlur.mask
        )) !== 0) {
            return false;
        }

        // We can't use nearest neighbor unless we are a multiple of 90 rotation
        if (drawable._direction % 90 !== 0) {
            return false;
        }

        // Because SVG skins' bounding boxes are currently not pixel-aligned, the idea here is to hide blurriness
        // by using nearest-neighbor scaling if one screen-space pixel is "close enough" to one texture pixel.
        // If the scale of the skin is very close to 100 (0.99999 variance is okay I guess)
        // TODO: Make this check more precise. We should use nearest if there's less than one pixel's difference
        // between the screen-space and texture-space sizes of the skin. Mipmaps make this harder because there are
        // multiple textures (and hence multiple texture spaces) and we need to know which one to choose.
        if (Math.abs(scale[0]) > 99 && Math.abs(scale[0]) < 101 &&
            Math.abs(scale[1]) > 99 && Math.abs(scale[1]) < 101) {
            return true;
        }
        return false;
    }

    /**
     * Whether a whole-picture texture at this scale is affordable.
     * @param {number} scale - Scale relative to the picture's own size.
     * @returns {boolean} true if it fits the GPU and the memory budget.
     * @private
     */
    _textureFits (scale) {
        const [width, height] = this._size;
        const maxDimension = Math.min(SVGSkin.MAX_MIP_DIMENSION, this._renderer.maxTextureSize || Infinity);
        return Math.ceil(width * scale) <= maxDimension &&
            Math.ceil(height * scale) <= maxDimension &&
            width * scale * height * scale <= SVGSkin.MAX_MIP_PIXELS;
    }

    /**
     * Work out how big the whole picture may be kept as one texture.
     *
     * Before, this was a fixed edge length: any costume wider than it was never rasterised above
     * its own size, however big it was drawn -- a level map wider than the stage stayed blurry at
     * every zoom. Now the limit is a pixel budget (and the GPU's own maximum), and anything drawn
     * bigger than that comes from tiles, see tilesWanted. The scale can go below 1 too, for a
     * picture that does not fit even at its own size.
     * @private
     */
    _fitMaxTextureScale () {
        let scale = 1;
        while (scale > 1 / 256 && !this._textureFits(scale)) {
            scale /= 2;
        }
        while (scale < 256 && this._textureFits(scale * 2)) {
            scale *= 2;
        }
        this._maxTextureScale = scale;
    }

    /**
     * The level a scale asks for: the smallest power of two at or above it, as an index into
     * _scaledMIPs, capped at the largest whole-picture texture allowed.
     * @param {Array<number>} scale - The scaling factors as percentages.
     * @returns {number} The level.
     * @private
     */
    _levelFor (scale) {
        const requestedScale = Math.min(this._requestedScale(scale), this._maxTextureScale);
        // Math.ceil(Math.log2(scale)) means we use the "1x" texture at (0.5, 1] scale,
        // the "2x" texture at (1, 2] scale, the "4x" texture at (2, 4] scale, etc.
        // This means that one texture pixel will always be between 0.5x and 1x the size of one rendered pixel,
        // but never bigger than one rendered pixel--this prevents blurriness from blowing up the texture too much.
        return Math.max(Math.ceil(Math.log2(requestedScale)) + INDEX_OFFSET, 0);
    }

    /**
     * Whether a picture of this scale can be made at all.
     * @param {number} scale - Scale relative to the picture's own size.
     * @returns {boolean} false for a zero-sized result.
     * @private
     */
    _canRasterise (scale) {
        const [width, height] = this._size;
        return Math.ceil(width * scale) > 0 &&
            Math.ceil(height * scale) > 0 &&
            // Even if the canvas at the current scale has a nonzero size, the image's dimensions are floored
            // pre-scaling; e.g. if an image has a width of 0.4 and is being rendered at 3x scale, the canvas will have
            // a width of 1, but the image's width will be rounded down to 0 on some browsers (Firefox) prior to being
            // drawn at that scale, resulting in an IndexSizeError if we attempt to draw it.
            this._svgImage.naturalWidth > 0 &&
            this._svgImage.naturalHeight > 0;
    }

    /**
     * A level has been asked for. The first time since the picture changed, the silhouette may
     * move up to it -- the rule is the one textures used to feed the silhouette by, see
     * _requestedLevels:
     *
     * The silhouette -- what "touching" looks at -- comes from the largest picture asked for so far,
     * but only up to a budget: reading a 40 MB picture back takes longer than a frame and then sits in
     * memory for as long as the costume does, and a collision test has no use for that much detail. A
     * level over the budget does not change it; if nothing has fed the silhouette yet, a smaller
     * picture is made just for it.
     * @param {number} level - The level, as from _levelFor.
     * @private
     */
    _noteLevel (level) {
        const bit = 2 ** level;
        if (Math.floor(this._requestedLevels / bit) % 2 === 1) return;
        this._requestedLevels += bit;
        const scale = Math.pow(2, level - INDEX_OFFSET);
        if (!this._canRasterise(scale)) return;
        const [width, height] = this._size;
        const pixels = Math.ceil(width * scale) * Math.ceil(height * scale);
        const feedsSilhouette = scale > this._largestMIPScale && pixels <= SVGSkin.SILHOUETTE_MAX_PIXELS;
        if (!feedsSilhouette && this._largestMIPScale === 0) {
            this._ensureSilhouette();
        }
        if (feedsSilhouette) {
            this._rasteriseSilhouette(scale);
        }
    }

    /**
     * Rasterise the picture at a scale that fits the silhouette's budget, so touching tests have
     * something to go by without reading back a huge picture. See _noteLevel.
     * @private
     */
    _ensureSilhouette () {
        if (this._largestMIPScale > 0) {
            return;
        }
        const [width, height] = this._size;
        let scale = 1;
        while (scale > 1 / 256 && width * scale * height * scale > SVGSkin.SILHOUETTE_MAX_PIXELS) {
            scale /= 2;
        }
        const mipLevel = Math.max(Math.ceil(Math.log2(scale)) + INDEX_OFFSET, 0);
        this._noteLevel(mipLevel);
    }

    /**
     * Draw the picture at a scale on the silhouette canvas and make it the silhouette.
     * @param {number} scale - Scale relative to the picture's own size.
     * @private
     */
    _rasteriseSilhouette (scale) {
        const [width, height] = this._size;
        const canvasWidth = Math.ceil(width * scale);
        const canvasHeight = Math.ceil(height * scale);
        const ctx = getSilhouetteContext();
        const canvas = silhouetteCanvas;
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
        ctx.clearRect(0, 0, canvasWidth, canvasHeight);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.drawImage(this._svgImage, 0, 0);
        // ImageData speeds up updating Silhouette and is better handled by more browsers in
        // regards to memory.
        const imageData = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // A big backing store would otherwise stay around until the next silhouette.
        canvas.width = 1;
        canvas.height = 1;
        this._silhouette.update(imageData);
        this._largestMIPScale = scale;
        this._silhouetteReleased = false;
        this._silhouetteUsed = this._renderer._frameId;
    }

    /**
     * Make the silhouette's pixels again if the sweep let go of them. Same scale, same picture, so
     * the same pixels.
     * @private
     */
    _restoreSilhouette () {
        this._silhouetteUsed = this._renderer._frameId;
        if (this._silhouetteReleased && this._svgImageLoaded && this._largestMIPScale > 0) {
            this._rasteriseSilhouette(this._largestMIPScale);
        }
    }

    /**
     * Rasterise the picture at a scale into a new texture, a RASTER_CHUNK square at a time, and
     * enter it into the budget.
     * @param {number} level - The level, as from _levelFor.
     * @returns {?WebGLTexture} The texture, or null if the picture has no size at this scale.
     * @private
     */
    _makeTexture (level) {
        const scale = Math.pow(2, level - INDEX_OFFSET);
        if (!this._canRasterise(scale)) return null;
        const renderer = this._renderer;
        const gl = renderer.gl;
        const [width, height] = this._size;
        const textureWidth = Math.ceil(width * scale);
        const textureHeight = Math.ceil(height * scale);

        const texture = this._rasterise(this._svgImage, null, scale, textureWidth, textureHeight);
        // 这一级画好就不再改，可以进造型图集
        markAtlasable(texture, textureWidth, textureHeight);

        const budget = renderer.textureBudget;
        budget.noteRasterised();
        this._scaledMIPs[level] = texture;
        this._mipEntries[level] = budget.add({
            kind: 'mip',
            bytes: textureWidth * textureHeight * 4,
            used: budget.frame,
            release: () => {
                gl.deleteTexture(texture);
                if (this._scaledMIPs[level] === texture) {
                    this._scaledMIPs[level] = void 0;
                    this._mipEntries[level] = void 0;
                }
            }
        });
        return texture;
    }

    /**
     * Rasterise the picture at a scale into a new texture: the whole picture, or one of a composite
     * costume's slices -- an image of its own, or a cell of the slice sheet -- which is drawn exactly
     * the same way (see _rasteriseNextSlice).
     * @param {HTMLImageElement} image - The picture.
     * @param {?object} cell - The cell of `image` to draw, or null for all of it; see drawPicture.
     * @param {number} scale - Scale relative to the picture's own size.
     * @param {number} textureWidth - The texture's width, the picture's width at that scale rounded up.
     * @param {number} textureHeight - The texture's height.
     * @returns {WebGLTexture} The texture.
     * @private
     */
    _rasterise (image, cell, scale, textureWidth, textureHeight) {
        const renderer = this._renderer;
        const gl = renderer.gl;

        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

        const flipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        // Premultiplied alpha is necessary for proper blending.
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

        /*
         * Up to WHOLE_RASTER_PIXELS the picture is drawn on one canvas its own size, as it always was:
         * the browser antialiases an SVG's paths a little differently on canvases of different sizes,
         * so this is the only way to get exactly the pixels it always got. The canvas is shared and
         * shrunk again straight away, and the rasterising budget keeps it to one or two a frame.
         * Bigger pictures, and every picture once the context has been lost for want of memory, go
         * through the fixed-size canvas a square at a time.
         */
        const whole = textureWidth * textureHeight <= SVGSkin.WHOLE_RASTER_PIXELS &&
            renderer.textureBudget.pressure === 1;
        if (whole) {
            const wholeContext = getWholeContext();
            wholeCanvas.width = textureWidth;
            wholeCanvas.height = textureHeight;
            wholeContext.setTransform(scale, 0, 0, scale, 0, 0);
            drawPicture(wholeContext, image, cell);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wholeCanvas);
            // A big backing store would otherwise stay around until the next picture.
            wholeCanvas.width = 1;
            wholeCanvas.height = 1;
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, textureWidth, textureHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            this._rasteriseChunks(gl, image, cell, scale, textureWidth, textureHeight);
        }
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
        return texture;
    }

    /**
     * Draw the picture into the bound texture a RASTER_CHUNK square at a time; see _rasterise.
     * @param {WebGLRenderingContext} gl - The context, with the texture bound and allocated.
     * @param {HTMLImageElement} image - The picture.
     * @param {?object} cell - The cell of `image` to draw, or null for all of it; see drawPicture.
     * @param {number} scale - Scale relative to the picture's own size.
     * @param {number} textureWidth - The texture's width.
     * @param {number} textureHeight - The texture's height.
     * @private
     */
    _rasteriseChunks (gl, image, cell, scale, textureWidth, textureHeight) {
        const ctx = getRasterContext();
        const webgl2 = isWebGL2(gl);
        for (let y = 0; y < textureHeight; y += RASTER_CHUNK) {
            for (let x = 0; x < textureWidth; x += RASTER_CHUNK) {
                const chunkWidth = Math.min(RASTER_CHUNK, textureWidth - x);
                const chunkHeight = Math.min(RASTER_CHUNK, textureHeight - y);
                /*
                 * Where two squares meet, each is drawn with RASTER_GUTTER pixels of its neighbour
                 * around it and only its own part is copied: a canvas antialiases a shape at its own
                 * edge differently from the middle, and without the overlap the seam showed as a row
                 * of slightly different pixels. At the picture's outer edges there is no neighbour, and
                 * a picture of one square is drawn exactly as before. WebGL 1 cannot copy part of a
                 * canvas, so there the squares abut.
                 */
                const left = webgl2 && x > 0 ? RASTER_GUTTER : 0;
                const top = webgl2 && y > 0 ? RASTER_GUTTER : 0;
                const right = webgl2 && x + chunkWidth < textureWidth ? RASTER_GUTTER : 0;
                const bottom = webgl2 && y + chunkHeight < textureHeight ? RASTER_GUTTER : 0;
                const drawWidth = left + chunkWidth + right;
                const drawHeight = top + chunkHeight + bottom;
                if (!webgl2 && (rasterCanvas.width !== chunkWidth || rasterCanvas.height !== chunkHeight)) {
                    rasterCanvas.width = chunkWidth;
                    rasterCanvas.height = chunkHeight;
                }
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, drawWidth, drawHeight);
                /*
                 * Cut off at the texture's edge, as the edge of a canvas the texture's size cuts it off.
                 * The picture's own edge usually falls part-way into the last pixel (619.24 units at 2x
                 * is 1238.48 pixels); on a canvas that ends there it is cut straight, on this bigger one
                 * the browser would antialias it instead, and the last row came out different.
                 */
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, drawWidth, drawHeight);
                ctx.clip();
                // The same drawing as the whole picture at this scale, moved by a whole number of
                // pixels: every square comes out exactly as that part of one big canvas would.
                ctx.setTransform(scale, 0, 0, scale, left - x, top - y);
                drawPicture(ctx, image, cell);
                ctx.restore();
                if (left || top) {
                    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left);
                    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
                }
                uploadRegion(gl, rasterCanvas, x, y, chunkWidth, chunkHeight);
                if (left || top) {
                    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
                    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
                }
            }
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    /**
     * Create a MIP for a given scale. Kept for anyone calling it; the skin itself goes through
     * _textureAt.
     * @param {number} scale - The relative size of the MIP
     * @return {WebGLTexture} The texture.
     */
    createMIP (scale) {
        const level = Math.max(Math.ceil(Math.log2(scale)) + INDEX_OFFSET, 0);
        return this._textureAt(level, 'now') || super.getTexture();
    }

    /**
     * The texture already made closest to a level, for drawing with until that level is made.
     * One level up is preferred (sharper, and minified by less than two), then going down.
     * @param {number} level - The level wanted.
     * @returns {?WebGLTexture} A texture, or null if there is none at all.
     * @private
     */
    _closestTexture (level) {
        const mips = this._scaledMIPs;
        const frame = this._renderer.textureBudget.frame;
        const pick = at => {
            const texture = mips[at];
            if (texture) this._mipEntries[at].used = frame;
            return texture;
        };
        if (mips[level + 1]) return pick(level + 1);
        for (let at = level - 1; at >= 0; at--) {
            if (mips[at]) return pick(at);
        }
        for (let at = level + 2; at < mips.length; at++) {
            if (mips[at]) return pick(at);
        }
        return null;
    }

    /**
     * The texture of a level, made now if it may be.
     *
     * Making it waits when the frame has used its rasterising time or the budget is full, and
     * there is something else to draw with meanwhile: then the closest texture there is stands in
     * and the frame after tries again. With nothing to stand in, it is made now -- but when this
     * frame has already rasterised its share and the level is big, a small picture is made first
     * and the full one follows.
     * @param {number} level - The level, as from _levelFor.
     * @param {string} mode - 'draw': another level may be answered for now, as above; 'ahead':
     *     only with time and room to spare, nothing let go of for it (see prefetch); 'now': made
     *     whatever it takes.
     * @returns {?WebGLTexture} The texture to draw with, or null.
     * @private
     */
    _textureAt (level, mode) {
        const budget = this._renderer.textureBudget;
        const existing = this._scaledMIPs[level];
        if (existing) {
            this._mipEntries[level].used = budget.frame;
            return existing;
        }
        const scale = Math.pow(2, level - INDEX_OFFSET);
        if (!this._canRasterise(scale)) return null;
        const bytes = this._bytesAt(level);
        if (mode === 'ahead') {
            if (!budget.hasTimeLeft() || !budget.fits(bytes)) return null;
            return this._makeTexture(level);
        }
        if (mode === 'now') {
            budget.reserve(bytes, true);
            return this._makeTexture(level);
        }
        const standIn = this._closestTexture(level);
        if (standIn) {
            if (!budget.mayRasterise()) {
                budget.pending = true;
                return standIn;
            }
            if (!budget.reserve(bytes)) {
                // Full even after letting go of everything not on screen: stay with what there is.
                return standIn;
            }
            return this._makeTexture(level);
        }
        if (!budget.mayRasterise() && bytes > SVGSkin.QUICK_PICTURE_BYTES) {
            // Something to show this frame, at a fraction of the cost; the full level next frame.
            const quick = this._levelWithin(level, SVGSkin.QUICK_PICTURE_BYTES);
            if (quick !== level && this._canRasterise(Math.pow(2, quick - INDEX_OFFSET))) {
                budget.pending = true;
                budget.reserve(this._bytesAt(quick), true);
                return this._makeTexture(quick);
            }
        }
        budget.reserve(bytes, true);
        return this._makeTexture(level);
    }

    /**
     * Make the exact level ready for a draw that stays: a pen stamp is never drawn again, so the
     * stand-in `getTexture` may answer with would be left on the pen layer for good.
     * @param {Array<number>} scale - The scaling factors, as for getTexture.
     */
    prepareForStamp (scale) {
        this._wanted = true;
        if (!this._svgImageLoaded) return;
        const level = this._levelFor(scale);
        this._noteLevel(level);
        this._textureAt(level, 'now');
    }

    /**
     * @param {number} level - A level.
     * @returns {number} What a texture of that level takes.
     * @private
     */
    _bytesAt (level) {
        const scale = Math.pow(2, level - INDEX_OFFSET);
        return Math.ceil(this._size[0] * scale) * Math.ceil(this._size[1] * scale) * 4;
    }

    /**
     * @param {number} level - A level.
     * @param {number} bytes - A size.
     * @returns {number} The highest level at or below `level` whose texture takes no more than `bytes`.
     * @private
     */
    _levelWithin (level, bytes) {
        let within = level;
        while (within > 0 && this._bytesAt(within) > bytes) {
            within--;
        }
        return within;
    }

    updateSilhouette (scale = [100, 100]) {
        // Ensure a silhouette exists.
        this._wanted = true;
        if (!this._svgImageLoaded) {
            this._ensureImage();
            return;
        }
        this._noteLevel(this._levelFor(scale));
        this._restoreSilhouette();
    }

    /**
     * The scale a texture is being asked for, relative to the picture's own size.
     * @param {Array<number>} scale - The scaling factors as percentages.
     * @returns {number} The larger axis, as a factor.
     * @private
     */
    _requestedScale (scale) {
        // The texture only ever gets uniform scale. Take the larger of the two axes.
        const scaleMax = scale ? Math.max(Math.abs(scale[0]), Math.abs(scale[1])) : 100;
        return scaleMax / 100;
    }

    /**
     * @param {Array<number>} scale - The scaling factors to be used, each in the [0,100] range.
     * @return {WebGLTexture} The GL texture representation of this skin when drawing at the given scale.
     */
    getTexture (scale) {
        // Somebody wants to draw it, so now the picture is worth making; see
        // setSVG for why it waited.
        this._wanted = true;
        const level = this._levelFor(scale);
        if (!this._svgImageLoaded) {
            this._ensureImage(true);
            // A new picture on its way: the old one's texture, if there is one, until it arrives.
            const previous = this._scaledMIPs[level];
            if (previous) this._mipEntries[level].used = this._renderer.textureBudget.frame;
            return previous || super.getTexture();
        }
        this._noteLevel(level);
        return this._textureAt(level, 'draw') || super.getTexture();
    }

    /**
     * 合成造型按绘制顺序的几遍（Skin.getCompositePasses 说了每个字段是什么）。
     *
     * 普通造型、切片还没装载好，都是 null：渲染器照常画整张。纹理和 getTexture 同一套级别、
     * 同样的画布尺寸，按需栅格化，一级一整套（每片一张，背景模糊的片再加一张遮罩），整套记一笔
     * TextureBudget。一套里的纹理一张一张做，这一帧的栅格化时间用完就停，下一帧接着做；做齐
     * 之前、或者预算腾不出地方，拿离得最近的做齐了的一级顶着 —— 几遍总是出自同一级；一级都
     * 没有就 null，由整张顶着。
     *
     * 一整套大过预算的 SLICE_SET_SHARE 时（几十片、放得很大）降到放得下的一级：几遍还是出自
     * 同一级，只是比整张糊一些。
     *
     * 换新图的那几帧（新的还在装载）只给旧图现成的几遍，和 getTexture 在那几帧给旧图一样。
     * @param {Array<number>} scale - 和 getTexture 一样的缩放，百分数。
     * @returns {?Array<object>} 几遍，或者 null。
     */
    getCompositePasses (scale) {
        const slices = this._slices;
        if (slices === null) return null;
        const budget = this._renderer.textureBudget;
        const level = this._levelWithin(this._levelFor(scale),
            budget.limit * SVGSkin.SLICE_SET_SHARE / slices.textures);
        let set = this._sliceSets[level];
        if (set && set.passes) {
            set.entry.used = budget.frame;
            return set.passes;
        }
        if (!this._svgImageLoaded) return this._closestSlicePasses(level);
        if (!set) {
            if (!this._canRasterise(Math.pow(2, level - INDEX_OFFSET))) return null;
            if (!budget.mayRasterise()) {
                budget.pending = true;
                return this._closestSlicePasses(level);
            }
            if (!budget.reserve(this._bytesAt(level) * slices.textures)) {
                // 放掉屏幕外的一切也放不下：有什么用什么，和 _textureAt 一样不再催下一帧。
                return this._closestSlicePasses(level);
            }
            set = this._startSliceSet(level);
        }
        set.entry.used = budget.frame;
        while (!set.passes && budget.mayRasterise()) {
            this._rasteriseNextSlice(set);
        }
        if (set.passes) return set.passes;
        budget.pending = true;
        return this._closestSlicePasses(level);
    }

    /**
     * 已经做齐的、离这一级最近的一整套切片；挑法和 _closestTexture 一样。
     * @param {number} level - 想要的级别。
     * @returns {?Array<object>} 那一级的几遍，或者一级都没有：null。
     * @private
     */
    _closestSlicePasses (level) {
        const sets = this._sliceSets;
        const ready = at => sets[at] && sets[at].passes;
        const pick = at => {
            sets[at].entry.used = this._renderer.textureBudget.frame;
            return sets[at].passes;
        };
        if (ready(level + 1)) return pick(level + 1);
        for (let at = level - 1; at >= 0; at--) {
            if (ready(at)) return pick(at);
        }
        for (let at = level + 2; at < sets.length; at++) {
            if (ready(at)) return pick(at);
        }
        return null;
    }

    /**
     * 开始做一级的一整套：先把整套的大小记进预算（放掉它就删掉已经做好的那几张），纹理由
     * _rasteriseNextSlice 一张一张做。
     * @param {number} level - 级别，同 _levelFor。
     * @returns {object} `{passes, textures, sources, scale, width, height, entry}`；passes 做齐前是 null。
     * @private
     */
    _startSliceSet (level) {
        const scale = Math.pow(2, level - INDEX_OFFSET);
        const renderer = this._renderer;
        const gl = renderer.gl;
        const [width, height] = this._size;
        // 按做的先后：每片的颜色，有遮罩的紧跟着遮罩。
        const sources = [];
        for (const slice of this._slices.list) {
            sources.push(slice.colour);
            if (slice.mask) sources.push(slice.mask);
        }
        const set = {
            passes: null,
            textures: [],
            sources,
            scale,
            width: Math.ceil(width * scale),
            height: Math.ceil(height * scale),
            entry: null
        };
        const budget = renderer.textureBudget;
        set.entry = budget.add({
            kind: 'slice',
            bytes: sources.length * set.width * set.height * 4,
            used: budget.frame,
            release: () => {
                for (const texture of set.textures) gl.deleteTexture(texture);
                if (this._sliceSets[level] === set) {
                    this._sliceSets[level] = void 0;
                }
            }
        });
        this._sliceSets[level] = set;
        return set;
    }

    /**
     * 做一整套里的下一张纹理，画法和整张一模一样（_rasterise）。做齐了就排成几遍。
     * @param {object} set - _startSliceSet 开的那一套。
     * @private
     */
    _rasteriseNextSlice (set) {
        const source = set.sources[set.textures.length];
        set.textures.push(this._rasterise(source.image, source.box, set.scale, set.width, set.height));
        this._renderer.textureBudget.noteRasterised();
        if (set.textures.length < set.sources.length) return;
        let at = 0;
        set.passes = this._slices.list.map(slice => {
            const texture = set.textures[at++];
            const mask = slice.mask ? set.textures[at++] : null;
            return {texture, mode: slice.mode, backdropBlur: slice.backdropBlur, mask};
        });
    }

    /**
     * 新图到了，它的切片跟着换上（普通造型、切片装载失败的，是 null）。
     * @param {?Array<object>} pictures - loadSlices 给的，按绘制顺序。
     * @private
     */
    _adoptSlices (pictures) {
        this._slices = pictures ? {
            list: pictures,
            textures: pictures.reduce((count, slice) => count + (slice.mask ? 2 : 1), 0)
        } : null;
        this._updateCompositeCount();
    }

    /** 作废还在装载的切片：换了新图，或者皮肤不要了。 */
    _dropSliceLoad () {
        const load = this._sliceLoad;
        if (!load) return;
        this._sliceLoad = null;
        load.cancel();
        this._updateCompositeCount();
    }

    /**
     * 让渲染器的 _compositeSkinCount 跟上：有换上的切片、或者正在装载切片，就算一个合成造型。
     * 渲染器靠它决定这一帧要不要逐个角色问 getCompositePasses —— 一个都没有时一个都不问。
     * @private
     */
    _updateCompositeCount () {
        const composite = this._slices !== null || this._sliceLoad !== null;
        if (composite === this._compositeCounted) return;
        this._compositeCounted = composite;
        const renderer = this._renderer;
        renderer._compositeSkinCount = (renderer._compositeSkinCount || 0) + (composite ? 1 : -1);
    }

    /**
     * Everything getTexture does for a drawable, except making a texture: the picture is asked
     * for and the silhouette follows the scale, exactly as if it had been drawn. For drawables
     * that are not drawn this frame because they are nowhere near the screen; see
     * RenderWebGL._drawThese.
     * @param {Array<number>} scale - The scaling factors as percentages.
     */
    noteTextureRequest (scale) {
        this._wanted = true;
        if (!this._svgImageLoaded) {
            this._ensureImage();
            return;
        }
        this._noteLevel(this._levelFor(scale));
    }

    /**
     * Make the texture for a scale ahead of time if this frame has time and room to spare. For
     * drawables just off screen, so they are ready when they come on.
     * @param {Array<number>} scale - The scaling factors as percentages.
     */
    prefetch (scale) {
        this.noteTextureRequest(scale);
        if (!this._svgImageLoaded || this.tilesWanted(scale)) return;
        this._textureAt(this._levelFor(scale), 'ahead');
    }

    /**
     * The whole-picture texture a tiled drawable stands tiles in with while they are being made.
     * It only ever shows for a frame or two, so it is kept small; asking for it also counts as
     * asking for the full scale, for the silhouette's sake (see _noteLevel).
     * @param {Array<number>} scale - The scaling factors as percentages.
     * @returns {WebGLTexture} The texture.
     */
    getTiledFallback (scale) {
        this._wanted = true;
        const level = this._levelFor(scale);
        if (!this._svgImageLoaded) {
            this._ensureImage(true);
            return this._scaledMIPs[level] || super.getTexture();
        }
        this._noteLevel(level);
        // Its own small level, made at once (it is small): a bigger picture left over from before the
        // costume went to tiles is not stood in with, or being touched every frame would keep it alive.
        return this._textureAt(this._levelWithin(level, SVGSkin.QUICK_PICTURE_BYTES), 'now') || super.getTexture();
    }

    /**
     * Whether drawing at this scale wants more detail than one texture is allowed to hold, so the
     * picture should be drawn from tiles instead. See RenderWebGL._drawTiled.
     * @param {Array<number>} scale - The scaling factors as percentages.
     * @returns {boolean} true if tiles should be used.
     */
    tilesWanted (scale) {
        if (!SVGSkin.TILING_ENABLED || !this._svgImageLoaded || this._size[0] <= 0 || this._size[1] <= 0) {
            return false;
        }
        // 合成造型不切瓦片：几遍要各自整张地和舞台合成，停在不切瓦片的最大一级（_levelFor 的上限）。
        if (this._slices !== null) {
            return false;
        }
        // The same rounding up to a power of two that getTexture does: tiles take over exactly
        // where the texture it would have wanted is not allowed.
        const levelScale = Math.pow(2, Math.ceil(Math.log2(this._requestedScale(scale))));
        return levelScale > this._maxTextureScale;
    }

    /**
     * The tile level (a power-of-two exponent of the scale) for drawing at this scale.
     * @param {Array<number>} scale - The scaling factors as percentages.
     * @returns {number} The level.
     */
    tileLevelFor (scale) {
        const level = Math.ceil(Math.log2(this._requestedScale(scale)));
        return Math.max(floorLog2(this._maxTextureScale) + 1, Math.min(level, SVGSkin.MAX_TILE_LEVEL));
    }

    /**
     * The tiles covering part of the picture, rasterising the missing ones as the frame's budget
     * allows.
     *
     * Each entry is a rectangle of the picture in its own units, `[x0, y0, x1, y1]`, with the
     * texture to draw it from and the texture coordinates of that rectangle in it. A tile that is
     * not ready yet is stood in for by the nearest ancestor tile that is, or failing that by the
     * whole-picture texture, and `missing` says how many were stood in for -- the caller redraws
     * until it is zero.
     * @param {number} level - The tile level, from tileLevelFor.
     * @param {number} u0 - Left of the wanted region, as a fraction of the picture's width.
     * @param {number} v0 - Top of the wanted region, as a fraction of the height.
     * @param {number} u1 - Right of the wanted region.
     * @param {number} v1 - Bottom of the wanted region.
     * @param {WebGLTexture} fallback - The whole-picture texture to stand in with.
     * @returns {{entries: Array<object>, missing: number}} What to draw.
     */
    tilesFor (level, u0, v0, u1, v1, fallback) {
        const renderer = this._renderer;
        const [width, height] = this._size;
        const scale = Math.pow(2, level);
        const tileUnits = TILE_SIZE / scale;
        const columns = Math.ceil(width / tileUnits);
        const rows = Math.ceil(height / tileUnits);
        const clampCol = tx => Math.max(0, Math.min(columns - 1, tx));
        const clampRow = ty => Math.max(0, Math.min(rows - 1, ty));
        const tx0 = clampCol(Math.floor(u0 * width / tileUnits));
        const tx1 = clampCol(Math.ceil(u1 * width / tileUnits) - 1);
        const ty0 = clampRow(Math.floor(v0 * height / tileUnits));
        const ty1 = clampRow(Math.ceil(v1 * height / tileUnits) - 1);

        const entries = [];
        let missing = 0;
        const frame = renderer._frameId;
        for (let ty = ty0; ty <= ty1; ty++) {
            for (let tx = tx0; tx <= tx1; tx++) {
                const x0 = tx * tileUnits;
                const y0 = ty * tileUnits;
                const x1 = Math.min(width, x0 + tileUnits);
                const y1 = Math.min(height, y0 + tileUnits);
                let tile = this._tiles.get(`${level}:${tx}:${ty}`);
                if (!tile && this._mayRasterise()) {
                    tile = this._rasteriseTile(level, tx, ty);
                }
                if (tile) {
                    tile.used = frame;
                    entries.push({texture: tile.texture, rect: [x0, y0, x1, y1], tex: this._texRegion(tile, x0, y0, x1, y1)});
                    continue;
                }
                missing++;
                // The next best thing: the tile that covered this area at a coarser level, if one
                // is still around from before the zoom changed.
                let stood = null;
                for (let up = 1; up <= 2 && !stood; up++) {
                    const ancestor = this._tiles.get(`${level - up}:${tx >> up}:${ty >> up}`);
                    if (ancestor) {
                        ancestor.used = frame;
                        stood = {texture: ancestor.texture, rect: [x0, y0, x1, y1],
                            tex: this._texRegion(ancestor, x0, y0, x1, y1)};
                    }
                }
                if (!stood && fallback) {
                    stood = {texture: fallback, rect: [x0, y0, x1, y1],
                        tex: [x0 / width, y0 / height, (x1 - x0) / width, (y1 - y0) / height]};
                }
                if (stood) {
                    entries.push(stood);
                }
            }
        }
        return {entries, missing};
    }

    /**
     * Where a rectangle of the picture lies in a tile's texture, as `[u, v, width, height]`.
     * @param {object} tile - The tile.
     * @param {number} x0 - Left, in the picture's units.
     * @param {number} y0 - Top.
     * @param {number} x1 - Right.
     * @param {number} y1 - Bottom.
     * @returns {Array<number>} The texture coordinates.
     * @private
     */
    _texRegion (tile, x0, y0, x1, y1) {
        const scale = Math.pow(2, tile.level);
        const tileUnits = TILE_SIZE / scale;
        const u = x => (TILE_GUTTER + ((x - (tile.tx * tileUnits)) * scale)) / TILE_CANVAS;
        const v = y => (TILE_GUTTER + ((y - (tile.ty * tileUnits)) * scale)) / TILE_CANVAS;
        return [u(x0), v(y0), u(x1) - u(x0), v(y1) - v(y0)];
    }

    /**
     * Whether there is time left in this frame to rasterise another tile.
     *
     * Always at least one per frame, so a tiled costume keeps sharpening even on a frame that
     * had no time to spare; beyond that, only within the budget. What is not drawn this frame is
     * stood in for and drawn next frame.
     * @returns {boolean} true if a tile may be rasterised now.
     * @private
     */
    _mayRasterise () {
        const budget = this._renderer.textureBudget;
        return budget.mayRasterise() && budget.reserve(TILE_BYTES);
    }

    /**
     * Draw one tile of the picture and upload it.
     * @param {number} level - The tile level.
     * @param {number} tx - Column.
     * @param {number} ty - Row.
     * @returns {object} The tile record.
     * @private
     */
    _rasteriseTile (level, tx, ty) {
        const renderer = this._renderer;
        const gl = renderer.gl;
        const [width, height] = this._size;
        const scale = Math.pow(2, level);
        const tileUnits = TILE_SIZE / scale;
        const gutterUnits = TILE_GUTTER / scale;
        const ctx = getTileContext();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, TILE_CANVAS, TILE_CANVAS);

        /*
         * Only this tile's part of the picture is drawn, through drawImage's source rectangle:
         * the browser then culls everything outside it before painting, which is what makes a
         * tile of a large SVG cheap. The rectangle is clipped to the picture by hand rather than
         * left to the browser, whose handling of a source rectangle that pokes outside the image
         * has differed between engines.
         */
        const sx0 = Math.max(0, (tx * tileUnits) - gutterUnits);
        const sy0 = Math.max(0, (ty * tileUnits) - gutterUnits);
        const sx1 = Math.min(width, ((tx + 1) * tileUnits) + gutterUnits);
        const sy1 = Math.min(height, ((ty + 1) * tileUnits) + gutterUnits);
        if (sx1 > sx0 && sy1 > sy0) {
            const dx = TILE_GUTTER + ((sx0 - (tx * tileUnits)) * scale);
            const dy = TILE_GUTTER + ((sy0 - (ty * tileUnits)) * scale);
            ctx.drawImage(this._svgImage, sx0, sy0, sx1 - sx0, sy1 - sy0,
                dx, dy, (sx1 - sx0) * scale, (sy1 - sy0) * scale);
        }

        const texture = twgl.createTexture(gl, {
            auto: false,
            wrap: gl.CLAMP_TO_EDGE,
            src: tileCanvas,
            premultiplyAlpha: true
        });
        const key = `${level}:${tx}:${ty}`;
        const budget = renderer.textureBudget;
        budget.noteRasterised();
        // The tile is its own entry in the budget; tilesFor marks it used each frame it is drawn.
        const tile = budget.add({
            texture,
            level,
            tx,
            ty,
            kind: 'tile',
            bytes: TILE_BYTES,
            used: budget.frame,
            release: () => {
                gl.deleteTexture(texture);
                if (this._tiles.get(key) === tile) {
                    this._tiles.delete(key);
                    renderer._tileCount--;
                }
            }
        });
        this._tiles.set(key, tile);
        renderer._tileCount++;
        renderer._tilesThisFrame++;
        return tile;
    }

    /** Let go of every tile. */
    _clearTiles () {
        if (this._tiles.size === 0) {
            return;
        }
        const gl = this._renderer.gl;
        const budget = this._renderer.textureBudget;
        for (const tile of this._tiles.values()) {
            budget.remove(tile);
            gl.deleteTexture(tile.texture);
        }
        this._renderer._tileCount = Math.max(0, this._renderer._tileCount - this._tiles.size);
        this._tiles.clear();
    }

    /**
     * Do a hard reset of the existing MIPs by deleting them.
     */
    resetMIPs () {
        const gl = this._renderer.gl;
        const budget = this._renderer.textureBudget;
        this._scaledMIPs.forEach((oldMIP, level) => {
            const entry = this._mipEntries[level];
            if (entry) budget.remove(entry);
            gl.deleteTexture(oldMIP);
        });
        this._scaledMIPs.length = 0;
        this._mipEntries.length = 0;
        this._largestMIPScale = 0;
        this._requestedLevels = 0;
        this._clearTiles();
        if (this._sliceSets.length !== 0) {
            this._sliceSets.forEach(set => {
                if (!set) return;
                budget.remove(set.entry);
                for (const texture of set.textures) gl.deleteTexture(texture);
            });
            this._sliceSets.length = 0;
        }
    }

    /**
     * The context came back: every texture and tile is gone. They are forgotten (the renderer
     * starts a new budget) and rasterised again as they are asked for; the picture, the silhouette
     * and the levels asked for so far are all still here.
     */
    restoreContext () {
        super.restoreContext();
        this._scaledMIPs.length = 0;
        this._mipEntries.length = 0;
        this._tiles.clear();
        // 切片的图还在，纹理和整张一样按需再栅格化。
        this._sliceSets.length = 0;
    }

    /**
     * Let go of the silhouettes of costumes nobody is wearing and nobody has touched-tested for a
     * while, least recently used first, while they add up to more than SILHOUETTE_KEEP_BYTES.
     *
     * A silhouette is kept at up to 4 M pixels of RGBA, and a project walking through its levels
     * collects one per costume it has ever shown: hundreds of megabytes of memory for pictures
     * that are not on stage. One that is being worn is never let go of (extensions read its
     * pixels directly); one let go of is made again, at the same scale and so with the same
     * pixels, the moment something wears it or tests against it (prepare, updateSilhouette).
     * @param {RenderWebGL} renderer - The renderer.
     */
    static sweepSilhouettes (renderer) {
        let total = 0;
        const idle = [];
        const frame = renderer._frameId;
        for (const skin of renderer._allSkins) {
            if (!(skin instanceof SVGSkin)) continue;
            const data = skin._silhouette._colorData;
            if (!data || skin._silhouetteReleased) continue;
            total += data.byteLength;
            if (skin._alteredDrawables.size === 0 && skin._largestMIPScale > 0 && skin._svgImageLoaded &&
                frame - skin._silhouetteUsed > SVGSkin.SILHOUETTE_IDLE_FRAMES) {
                idle.push(skin);
            }
        }
        if (total <= SVGSkin.SILHOUETTE_KEEP_BYTES || idle.length === 0) return;
        idle.sort((a, b) => a._silhouetteUsed - b._silhouetteUsed);
        for (let i = 0; i < idle.length && total > SVGSkin.SILHOUETTE_KEEP_BYTES; i++) {
            const skin = idle[i];
            total -= skin._silhouette._colorData.byteLength;
            skin._silhouette._colorData = null;
            skin._silhouetteReleased = true;
        }
    }

    /**
     * Set the contents of this skin to a snapshot of the provided SVG data.
     * @param {string} svgData - new SVG to use.
     * @param {Array<number>} [rotationCenter] - Optional rotation center for the SVG. If not supplied, it will be
     * calculated from the bounding box
     * @fires Skin.event:WasAltered
     */
    setSVG (svgData, rotationCenter) {
        /*
         * 解析留到第一次要转图（或者有人读 _svgTag）的时候：尺寸和旋转中心只要 viewBox，从根元素的属性
         * 就读得出来，见 peekViewBox。读不准的写法照旧当场解析（解析出错也照旧当场抛给 VM，换灰问号）。
         */
        const box = SVGSkin.DEFER_PARSE ? peekViewBox(svgData) : null;
        const parsed = box === null ? parseSkinSvg(svgData) : null;

        // ccw: support box2d extension（延后解析时由取值器现解析，见 get _svgTag）
        this._svgTag = parsed ? parsed.svgTag : null;

        this._svgImageLoaded = false;
        this._releaseImageSource();
        // 还在装载的切片是上一张图的。
        this._dropSliceLoad();

        const {x, y, width, height} = box || parsed.svgTag.viewBox.baseVal;
        // The size is known from the viewBox without drawing anything, and the
        // VM reads the skin's `size` directly after calling `setSVG`.
        this._size[0] = width;
        this._size[1] = height;

        // The rotation centre is the middle of that size when nobody says
        // otherwise, so it too is known before the picture is.  Compensate for
        // the viewbox offset; see https://github.com/LLK/scratch-render/pull/90.
        const centre = typeof rotationCenter === 'undefined' ?
            this.calculateRotationCenter() : rotationCenter;
        this._rotationCenter[0] = centre[0] - x;
        this._rotationCenter[1] = centre[1] - y;

        /*
         * The picture itself waits until something wants to draw it.
         *
         * Turning an SVG into an image is the browser parsing a whole document
         * per costume, and a project can hold two thousand costumes of which
         * one is being worn.  Doing that for all of them at load put forty
         * seconds on opening a large project -- to draw nothing, since a
         * sprite shows one costume at a time.  So what is needed to load it is
         * kept, and _ensureImage does it the first time a texture is asked
         * for; see getTexture.
         */
        // editor：造型编辑器写的，只有它才可能是合成造型（见 _startImage）。
        // 延后解析时 svgTag 是 null、svgData 是源文本，_parsePending 解析之后反过来。
        this._pending = parsed ?
            {svgTag: parsed.svgTag, svgData: null, x, y, width, height, editor: parsed.editor} :
            {svgTag: null, svgData, x, y, width, height, editor: false};
        this._imageRequested = false;
        this._imageQueued = false;

        /*
         * Unless it is already being worn. Then waiting would wait forever: the costume editor
         * writes a new picture, and nothing asks for a texture until the renderer is dirty --
         * which is what the picture's arrival would have made it. The stage kept showing the old
         * drawing until something else moved.
         */
        if (this._wanted) {
            /*
             * Straight past the queue.  This is a picture replacing the one on
             * stage -- the costume editor, mid-stroke -- and it is one skin,
             * not two thousand; making it wait a frame behind a font atlas is
             * the stale-preview bug all over again.  The queue is for the other
             * case: a project wearing costume after costume that has never been
             * drawn.  See RASTER_PER_FRAME.
             */
            this._startImage();
        } else {
            queueIdlePreload(this);
        }
    }

    /**
     * Start turning the SVG into an image, once, if that has not happened yet.
     *
     * Nothing waits for it: the skin draws as empty until the image arrives
     * and then says it was altered, which is what it did before as well --
     * setSVG never waited for the load either.
     * @param {boolean} [drawn] A frame is drawing it now, so it goes ahead of the merely worn.
     * @private
     */
    _ensureImage (drawn) {
        if (this._imageQueued && drawn && !this._imageDrawnQueued) {
            // Waiting already, but now a frame wants it: up the queue; see rasterDrawnAhead.
            removeFromRaster(this);
            this._imageDrawnQueued = true;
            rasterQueue.splice(rasterDrawnAhead, 0, this);
            rasterDrawnAhead++;
            return;
        }
        if (this._imageRequested || this._imageQueued || !this._pending) {
            return;
        }
        /*
         * No animation frames means no editor -- unit tests, anything headless.
         * Nothing there is waiting on a frame, so keep the old behaviour.
         */
        if (typeof requestAnimationFrame !== 'function') {
            this._startImage();
            return;
        }
        this._imageQueued = true;
        this._imageDrawnQueued = !!drawn;
        if (drawn) {
            rasterQueue.splice(rasterDrawnAhead, 0, this);
            rasterDrawnAhead++;
        } else {
            rasterQueue.push(this);
        }
        this._pumpSoon();
    }

    /** @private 栅格化队列没在转就让它转起来。 */
    _pumpSoon () {
        if (!rasterPumping) {
            rasterPumping = true;
            requestAnimationFrame(pumpRaster);
        }
    }

    /**
     * 马上就要换上它了（角色正在播的动画的下一张）：排进「马上要换上」那一档，在真正缺图的后面、别的前面。
     * 已经在路上、已经到了、已经排在更前面的，不动。见 rasterSoonAhead。
     */
    prefetch () {
        if (!this._pending || this._imageRequested || typeof requestAnimationFrame !== 'function') return;
        if (this._imageQueued) {
            if (this._imageDrawnQueued || this._imageSoonQueued) return;
            removeFromRaster(this);
        }
        this._imageQueued = true;
        this._imageSoonQueued = true;
        rasterQueue.splice(rasterDrawnAhead + rasterSoonAhead, 0, this);
        rasterSoonAhead++;
        this._pumpSoon();
    }

    /**
     * 后台预加载里提前它（数越小越先）。只往前提，不往后放。见 takeIdle。
     * @param {number} rank 0 = 舞台上正穿着，1、2… = 接下来第几张。
     */
    rankPreload (rank) {
        if (rank < this._preloadRank) this._preloadRank = rank;
    }

    /**
     * Actually hand the SVG to the browser.  Called by the queue.
     * @private
     */
    _startImage () {
        this._imageQueued = false;
        this._imageDrawnQueued = false;
        this._imageSoonQueued = false;
        if (this._imageRequested || !this._pending) {
            return;
        }
        this._imageRequested = true;
        const svgTag = this._parsePending();
        if (svgTag === null) {
            // 延后解析才走得到这里：源文本解析不了。当场解析时这是 VM 那边的灰问号，这时 VM 早装完了，只能画成空的
            idleDone(this);
            this._pending = null;
            this._flushPictureWaiters();
            super.setEmptyImageData();
            this.emit(Skin.Events.WasAltered);
            return;
        }
        const {width, height, editor} = this._pending;
        const svgText = serializeSvgToString(svgTag, true /* shouldInjectFonts */);

        const arrived = pictures => {
            idleDone(this);
            // resolve 是异步的：等的人醒来时下面的已经做完了
            this._flushPictureWaiters();
            this._releaseImageSource();
            if (width === 0 || height === 0) {
                super.setEmptyImageData();
                return;
            }

            this._fitMaxTextureScale();

            this.resetMIPs();

            this._adoptSlices(pictures);

            this._svgImageLoaded = true;

            this.emit(Skin.Events.WasAltered);
        };

        /*
         * 合成造型（docs/stage-compositing-design.md）：按绘制顺序切好的几片（没有文字的拼成一张）和整张
         * 一起装载，都到了才一起换上。整张先到也要等：先换上整张，舞台上就会闪一下「只在造型里混」的样子，造型
         * 编辑器里每改一笔闪一次。在那之前旧图连同它的几遍照旧画着。
         *
         * 只有造型编辑器写的 SVG 才会是（别的 SVG 保持原样），而且先粗筛，普通造型走的还是原来
         * 那条路。
         */
        const plan = editor && mayComposite(svgTag) ? planSlices(svgTag) : null;
        if (plan) {
            let imageArrived = false;
            let pictures;
            const commit = () => {
                if (!imageArrived || typeof pictures === 'undefined') return;
                this._sliceLoad = null;
                arrived(pictures);
                this._updateCompositeCount();
            };
            this._sliceLoad = loadSlices(svgTag, plan, loaded => {
                pictures = loaded;
                commit();
            });
            this._updateCompositeCount();
            this._svgImage.onload = () => {
                imageArrived = true;
                commit();
            };
        } else {
            // If there is another load already in progress, replace the old onload to effectively cancel the old load
            this._svgImage.onload = () => arrived(null);
        }

        /*
         * A blob rather than a data URI.
         *
         * A data URI has to be percent-encoded, which turns each megabyte of
         * artwork into about three, and the browser then decodes it again.  A
         * blob hands the same bytes over as they are.
         */
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' &&
            typeof Blob !== 'undefined') {
            this._imageSource = URL.createObjectURL(
                new Blob([svgText], {type: 'image/svg+xml'})
            );
            this._svgImage.src = this._imageSource;
        } else {
            this._svgImage.src = `data:image/svg+xml;utf8,${encodeURIComponent(svgText)}`;
        }
    }

    /**
     * 延后的那次解析：setSVG 只读了 viewBox，这里才把源文本解析、规整成元素（只做一次）。
     * @returns {?SVGSVGElement} 元素；源文本解析不了时 null。
     * @private
     */
    _parsePending () {
        const pending = this._pending;
        if (!pending) return null;
        if (pending.svgTag === null && typeof pending.svgData === 'string') {
            let parsed = null;
            try {
                parsed = parseSkinSvg(pending.svgData);
            } catch (error) {
                parsed = null;
            }
            pending.svgData = null;
            if (parsed) {
                pending.svgTag = parsed.svgTag;
                pending.editor = parsed.editor;
                this._svgTagValue = parsed.svgTag;
            }
        }
        return pending.svgTag;
    }

    /**
     * 解析好的 SVG 元素（ccw: support box2d —— 社区扩展直接读它）。延后解析时读它就当场解析。
     * @type {?SVGSVGElement}
     */
    get _svgTag () {
        if (this._svgTagValue === null && this._pending && this._pending.svgTag === null) {
            this._parsePending();
        }
        return this._svgTagValue;
    }

    set _svgTag (value) {
        this._svgTagValue = value;
    }

    /**
     * 有画面要画、但图片还没到（还没交给浏览器，或者浏览器还在解析）。空造型（尺寸为 0）不算：
     * 它的图片永远不会「到」。见 RenderWebGL.updateDrawableSkinId。
     * @returns {boolean} 在等图片。
     */
    picturePending () {
        return !this._svgImageLoaded && this._pending !== null && this._size[0] > 0 && this._size[1] > 0;
    }

    /**
     * 现在就把图片转好，不排队（播放器开始前用，见 RenderWebGL.loadAllPictures）。
     * @returns {Promise<void>} 图片到了（或者没什么可等的、皮肤销毁了）时 resolve。转不出来的坏图永远不 resolve，调用方自己限时。
     */
    whenPictureReady () {
        if (!this.picturePending()) return Promise.resolve();
        return new Promise(resolve => {
            if (!this._pictureWaiters) this._pictureWaiters = [];
            this._pictureWaiters.push(resolve);
            this._startImage();
        });
    }

    /** @private 叫醒 whenPictureReady 的等待者。 */
    _flushPictureWaiters () {
        const waiters = this._pictureWaiters;
        if (!waiters) return;
        this._pictureWaiters = null;
        for (const resolve of waiters) resolve();
    }

    /** 马上就要画它：排到栅格化队列最前面（同 getTexture 里那一下）。 */
    hurryPicture () {
        this._wanted = true;
        this._ensureImage(true);
    }

    /** Worn by something, so the picture is wanted; see Skin.prepare. */
    prepare () {
        this._wanted = true;
        this._ensureImage();
        // Worn again: extensions may read the silhouette's pixels straight away.
        this._restoreSilhouette();
    }

    /** Let go of the blob the image was loaded from, if there was one. */
    _releaseImageSource () {
        if (this._imageSource) {
            URL.revokeObjectURL(this._imageSource);
            this._imageSource = null;
        }
    }

}

/**
 * Draw costumes from tiles when they are shown bigger than one texture may be. Off keeps every
 * costume to a single texture, capped by the budget below -- the old behaviour, for comparison.
 * @type {boolean}
 */
SVGSkin.TILING_ENABLED = true;

/**
 * The most pixels a whole-costume texture may have: 8 M pixels is 32 MB of RGBA. A 480 x 360
 * costume fits at 4x (a stage maximised on a laptop screen); at 8x -- a 4K stage on a high-DPI
 * screen -- it is tiled instead, and a level map several stages wide runs out at 2x. Whole
 * textures and tiles share the renderer's TextureBudget, which lets go of the least recently
 * drawn when it is full.
 * @type {number}
 */
SVGSkin.MAX_MIP_PIXELS = 8 * 1024 * 1024;

/**
 * Pictures up to this many pixels are rasterised on one canvas of their own size, which gives exactly
 * the pixels the editor always gave; bigger ones a square at a time (see _makeTexture). 4 M pixels is
 * a 16 MB canvas at most, made for one picture and let go of at once.
 * @type {number}
 */
SVGSkin.WHOLE_RASTER_PIXELS = 4 * 1024 * 1024;

/**
 * The most bytes a picture made in a hurry may take: when a frame has used its rasterising time
 * and a costume has nothing at all to show yet, a picture this size or smaller is made first (see
 * _textureAt), and the tiled drawables' stand-in is kept this small (see getTiledFallback).
 * 1 M pixels.
 * @type {number}
 */
SVGSkin.QUICK_PICTURE_BYTES = 4 * 1024 * 1024;

/**
 * Silhouettes of costumes nobody wears are let go of while all silhouettes together take more than
 * this; see sweepSilhouettes.
 * @type {number}
 */
SVGSkin.SILHOUETTE_KEEP_BYTES = 64 * 1024 * 1024;

/**
 * Renderer frames a silhouette has to go unused before the sweep may let go of it.
 * @type {number}
 */
SVGSkin.SILHOUETTE_IDLE_FRAMES = 600;

/**
 * The longest edge a whole-costume texture may have. Also limited by what the GPU reports.
 * @type {number}
 */
SVGSkin.MAX_MIP_DIMENSION = 8192;

/**
 * 合成造型一级的一整套切片纹理最多占纹理预算软上限的几成；再大就降一级，见
 * getCompositePasses。一整套不超过软上限，它自己就不会逼着预算放掉这一帧还要画的东西（那是
 * 超过硬上限、软上限的两倍才做的事）。一张 480×360 的背景切成五片，在 4 倍（笔记本上全屏）
 * 是 55 MB，那时的软上限是 110 MB；几十片的造型放得很大时才会降。
 * @type {number}
 */
SVGSkin.SLICE_SET_SHARE = 1;

/**
 * The most pixels the picture read back for the silhouette may have. Touching tests sample it at
 * stage resolution, so detail beyond a couple of times the costume's own size is never seen.
 * @type {number}
 */
SVGSkin.SILHOUETTE_MAX_PIXELS = 4 * 1024 * 1024;

/** The finest tile level: 2^6 = 64 times the costume's own size. */
SVGSkin.MAX_TILE_LEVEL = 6;

/** Tile geometry, for anyone drawing them. */
SVGSkin.TILE_SIZE = TILE_SIZE;
SVGSkin.TILE_GUTTER = TILE_GUTTER;

/**
 * setSVG 只读 viewBox、整份解析留到第一次转图（见 peekViewBox）。关掉就是每张造型在 setSVG 里当场解析。
 * @type {boolean}
 */
SVGSkin.DEFER_PARSE = true;

/** 给单测用：只读根元素属性取 viewBox 的那一步。 */
SVGSkin.peekViewBox = peekViewBox;

module.exports = SVGSkin;
