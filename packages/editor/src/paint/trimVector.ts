import {loadImage} from '@/bitmap/io/costume';

/**
 * 矢量造型裁掉四周透明的地方：只改根元素的 viewBox 和宽高，里面的图形原样留着。
 * 矢量的旋转中心记的是 SVG 自己的用户坐标，viewBox 的原点变了，渲染器会自己换算。
 */

export interface TrimBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

const NUM = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;

const num = (n: number): string => String(Math.abs(n) < 1e-10 ? 0 : Number(n.toFixed(8)));

/** 根元素的开头标签；前面的声明、注释不算。 */
const rootTag = (svg: string): {index: number; text: string} | null => {
    let at = svg.charCodeAt(0) === 0xfeff ? 1 : 0;
    for (;;) {
        while (at < svg.length && /\s/.test(svg[at])) at++;
        if (svg.startsWith('<!--', at)) {
            const end = svg.indexOf('-->', at + 4);
            if (end < 0) return null;
            at = end + 3;
        } else if (svg.startsWith('<?', at)) {
            const end = svg.indexOf('?>', at + 2);
            if (end < 0) return null;
            at = end + 2;
        } else if (svg.startsWith('<!DOCTYPE', at)) {
            let quote = '';
            let subset = 0;
            let i = at + 9;
            for (; i < svg.length; i++) {
                const c = svg[i];
                if (quote) {
                    if (c === quote) quote = '';
                } else if (c === '"' || c === "'") {
                    quote = c;
                } else if (c === '[') {
                    subset++;
                } else if (c === ']') {
                    subset--;
                } else if (c === '>' && subset <= 0) {
                    break;
                }
            }
            if (i >= svg.length) return null;
            at = i + 1;
        } else {
            break;
        }
    }
    const re = /<(?:[\w.-]+:)?svg(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/y;
    re.lastIndex = at;
    const m = re.exec(svg);
    return m ? {index: at, text: m[0]} : null;
};

/** 只换根元素的几个属性，别的原文一个字不动。 */
const withAttributes = (svg: string, attrs: Record<string, string>): string | null => {
    const root = rootTag(svg);
    if (!root) return null;
    const remaining = new Map(Object.entries(attrs));
    const replaced = root.text.replace(/(\s+)([^\s=/>]+)\s*=\s*(?:"[^"]*"|'[^']*')/g, (all, space: string, name: string) => {
        if (!remaining.has(name)) return all;
        const value = remaining.get(name) as string;
        remaining.delete(name);
        return `${space}${name}="${value}"`;
    });
    let added = '';
    remaining.forEach((value, name) => {
        added += ` ${name}="${value}"`;
    });
    if (!replaced.endsWith('>')) return null;
    const end = replaced.endsWith('/>') ? replaced.lastIndexOf('/') : replaced.length - 1;
    const tag = replaced.slice(0, end) + added + replaced.slice(end);
    return svg.slice(0, root.index) + tag + svg.slice(root.index + root.text.length);
};

/** 像素数据里不是全透明的那一块。 */
export const alphaBounds = (data: ArrayLike<number>, width: number, height: number): TrimBox | null => {
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(((y * width) + x) * 4) + 3] > 0) {
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
            }
        }
    }
    return x1 < 0 ? null : {x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1};
};

/** 把量出来的像素范围换回 SVG 坐标；没有变小就是 null。 */
export const cropSVG = (svg: string, view: TrimBox, bounds: TrimBox | null, width: number, height: number): string | null => {
    if (!bounds || width <= 0 || height <= 0) return null;
    const kx = view.width / width;
    const ky = view.height / height;
    const right = view.x + view.width;
    const bottom = view.y + view.height;
    // 取样只差不到一点的边留着原样，免得反复裁剪时一点点往里缩。
    const x0 = bounds.x <= 0 ? view.x : view.x + (bounds.x * kx);
    const y0 = bounds.y <= 0 ? view.y : view.y + (bounds.y * ky);
    const x1 = bounds.x + bounds.width >= width ? right : Math.min(right, view.x + ((bounds.x + bounds.width) * kx));
    const y1 = bounds.y + bounds.height >= height ? bottom : Math.min(bottom, view.y + ((bounds.y + bounds.height) * ky));
    if (x1 <= x0 || y1 <= y0) return null;
    if (x0 - view.x < 1e-6 && y0 - view.y < 1e-6 && right - x1 < 1e-6 && bottom - y1 < 1e-6) {
        return null;
    }
    return withAttributes(svg, {
        viewBox: [x0, y0, x1 - x0, y1 - y0].map(num).join(' '),
        width: num(x1 - x0),
        height: num(y1 - y0)
    });
};

export interface TrimmedVector {
    svg: string;
    x: number;
    y: number;
}

export const trimVector = async (
    svg: string, rotationCenterX?: number, rotationCenterY?: number
): Promise<TrimmedVector | null> => {
    if (!svg.trim()) return null;
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = parsed.documentElement;
    if (!root || root.localName !== 'svg' || parsed.getElementsByTagName('parsererror').length) return null;

    let view: TrimBox;
    const raw = root.getAttribute('viewBox');
    if (raw !== null) {
        const re = new RegExp(NUM, 'g');
        const values = (raw.match(re) ?? []).map(Number);
        const rest = raw.replace(re, '').replace(/[\s,]/g, '');
        if (values.length !== 4 || rest) return null;
        view = {x: values[0], y: values[1], width: values[2], height: values[3]};
    } else {
        const length = (name: string): number => {
            const value = root.getAttribute(name) ?? '';
            const text = value.trim();
            const number = text.endsWith('px') ? text.slice(0, -2).trim() : text;
            return new RegExp('^(?:' + NUM + ')$').test(number) ? Number(number) : NaN;
        };
        view = {x: 0, y: 0, width: length('width'), height: length('height')};
    }
    if (![view.x, view.y, view.width, view.height].every(Number.isFinite) || view.width <= 0 || view.height <= 0) {
        return null;
    }

    // 跟着视口变大小的图形（百分比尺寸）裁掉外边会变形，留着不动。
    for (const el of Array.from(root.querySelectorAll('*'))) {
        for (const attr of Array.from(el.attributes)) {
            if (/\d\s*%/.test(attr.value) && ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'x2', 'y1', 'y2', 'fx', 'fy', 'style'].includes(attr.name)) {
                return null;
            }
        }
        if (el.localName === 'style' && /\d\s*%/.test(el.textContent ?? '')) return null;
    }
    if (/(?:^|;)\s*(?:width|height)\s*:/.test(root.getAttribute('style') ?? '')) return null;

    const limit = Math.min(2, 2048 / Math.max(view.width, view.height));
    const width = Math.max(1, Math.ceil(view.width * limit));
    const height = Math.max(1, Math.ceil(view.height * limit));
    const attrs: Record<string, string> = {
        viewBox: [view.x, view.y, view.width, view.height].map(num).join(' '),
        width: String(width),
        height: String(height),
        preserveAspectRatio: 'none'
    };
    if (!root.hasAttribute('xmlns')) attrs.xmlns = 'http://www.w3.org/2000/svg';
    const analysis = withAttributes(svg, attrs);
    if (!analysis) return null;

    const url = URL.createObjectURL(new Blob([analysis], {type: 'image/svg+xml'}));
    let image: HTMLImageElement;
    try {
        image = await loadImage(url);
    } finally {
        URL.revokeObjectURL(url);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        if (!ctx) return null;
        ctx.drawImage(image, 0, 0, width, height);
        const data = ctx.getImageData(0, 0, width, height).data;
        const cropped = cropSVG(svg, view, alphaBounds(data, width, height), width, height);
        if (!cropped) return null;
        // 没有记录旋转中心时，渲染器按原来的宽高取中点。
        if (typeof rotationCenterX !== 'number' || typeof rotationCenterY !== 'number') {
            return {svg: cropped, x: view.width / 2, y: view.height / 2};
        }
        return {svg: cropped, x: rotationCenterX, y: rotationCenterY};
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
};
