/**
 * 重做「脚本运行中」的那圈黄光。
 *
 * scratch-blocks 原版是：整块高斯模糊 4px → 把所有半透明像素的 alpha 拉成 1 → 灌黄色
 * → 叠在积木底下。alpha 一刀切，出来的是一圈毛边发虚、粗细不均的硬色块，缩放一下更
 * 难看。这里把它换成：SourceAlpha 膨胀出一圈跟着外形走的边 → 轻微模糊做抗锯齿 →
 * 灌色 → 垫在积木下面。粗细按积木单位算，缩放时和积木边一起变。
 *
 * 不改 gandi-blocks：只在工作区建好之后把它 defs 里那个 filter 的内容换掉。
 * `options.stackGlowBlur` 还指着链里的模糊节点，workspace 缩放时它照旧改 stdDeviation，
 * 我们把那一步用作抗锯齿，值再大也只是边缘软一点。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 先实打实往外长这么多（积木单位），再往外柔和地散开 */
export const STACK_GLOW_WIDTH = 1.5;
/** 散开的宽度（积木单位；σ，肉眼大约 2σ） */
export const STACK_GLOW_SPREAD = 3;
/** 边的颜色：比原版 #FFF200 沉一点，不刺眼 */
export const STACK_GLOW_COLOUR = '#ffcf33';

const el = (name: string, attrs: Record<string, string>, parent: Element): SVGElement => {
    const node = document.createElementNS(SVG_NS, name);
    for (const k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
            node.setAttribute(k, attrs[k]);
        }
    }
    parent.appendChild(node);
    return node;
};

/**
 * 给一个工作区换上新的发光滤镜。可以重复调，换过的会跳过。
 * @param ws Blockly 工作区（要有 options.stackGlowFilterId）
 */
export const restyleStackGlow = (ws: Any): void => {
    const id: string | undefined = ws && ws.options && ws.options.stackGlowFilterId;
    if (!id) {
        return;
    }
    const filter = document.getElementById(id);
    if (!filter || filter.dataset.gandiGlow === '1') {
        return;
    }
    filter.dataset.gandiGlow = '1';
    while (filter.firstChild) {
        filter.removeChild(filter.firstChild);
    }
    // 光要往外散，滤镜区域得比积木大一圈；单块积木本身矮，按比例给得少了会被截平
    filter.setAttribute('x', '-40%');
    filter.setAttribute('y', '-40%');
    filter.setAttribute('width', '180%');
    filter.setAttribute('height', '180%');
    el('feMorphology', {in: 'SourceAlpha', operator: 'dilate', radius: String(STACK_GLOW_WIDTH), result: 'edge'}, filter);
    // 往外散开。stdDeviation 按积木单位定死，缩放时光晕跟着积木一起变（原版是像素定值）
    const blur = el('feGaussianBlur', {in: 'edge', stdDeviation: String(STACK_GLOW_SPREAD), result: 'soft'}, filter);
    ws.options.stackGlowBlur = blur;
    // 贴着积木的一圈提亮到实心，越往外越淡：是光晕，不是描边，也不是原版那种一刀切的硬块
    const transfer = el('feComponentTransfer', {in: 'soft', result: 'crisp'}, filter);
    el('feFuncA', {type: 'table', tableValues: '0 0.35 0.7 0.9 1 1 1 1 1'}, transfer);
    el('feFlood', {'flood-color': STACK_GLOW_COLOUR, 'flood-opacity': '0.95', result: 'colour'}, filter);
    el('feComposite', {in: 'colour', in2: 'crisp', operator: 'in', result: 'glow'}, filter);
    el('feComposite', {in: 'SourceGraphic', in2: 'glow', operator: 'over'}, filter);
    // 原版 updateStackGlowScale_ 会把 stdDeviation 设成 4/scale（像素定值）；我们要的是
    // 跟着积木一起缩放的光晕，包一层把它拨回定值
    if (typeof ws.updateStackGlowScale_ === 'function' && !ws.__gandiGlowScale) {
        ws.__gandiGlowScale = true;
        ws.updateStackGlowScale_ = function (this: Any): void {
            // 这里的光晕跟着积木缩放，值是固定的：不变就不重写，免得滤镜白白重算。
            if (blur.getAttribute('stdDeviation') !== String(STACK_GLOW_SPREAD)) {
                blur.setAttribute('stdDeviation', String(STACK_GLOW_SPREAD));
            }
        };
        ws.updateStackGlowScale_();
    }
};
