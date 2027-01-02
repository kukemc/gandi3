/** 旋转中心的数值设置与批量计算（GANDI-939）。界面上的坐标以每张图的左上角为原点，单位是舞台单位，向右、向下为正。 */
export interface CenterPoint { x: number; y: number }

export interface CenterFrame {
    /** 图的左上角在造型记录坐标系里的位置。 */
    x: number;
    y: number;
    /** 造型记录坐标系里的宽高。 */
    width: number;
    height: number;
    /** 一个舞台单位对应多少个造型记录坐标单位；矢量是 1，位图是 bitmapResolution。 */
    resolution: number;
}

export type CenterAnchor =
    | 'top-left' | 'top' | 'top-right'
    | 'left' | 'center' | 'right'
    | 'bottom-left' | 'bottom' | 'bottom-right';

export type CenterSetting =
    | {kind: 'absolute'; point: CenterPoint}
    | {kind: 'anchor'; anchor: CenterAnchor};

export const CENTER_ANCHORS: readonly CenterAnchor[] = [
    'top-left', 'top', 'top-right',
    'left', 'center', 'right',
    'bottom-left', 'bottom', 'bottom-right'
];

export const CENTER_LIMIT = 100000;

export const validCenterValue = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= CENTER_LIMIT;

const tidy = (n: number, digits: number): number => {
    const k = 10 ** digits;
    return Math.round(n * k) / k || 0;
};

/** 空串、十六进制、Infinity 等都不当作坐标。允许负值，旋转中心可以在画面外。 */
export const parseCenterValue = (text: string): number | null => {
    const s = text.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return null;
    const n = Number(s);
    return validCenterValue(n) ? tidy(n, 3) : null;
};

export const parseCenter = (x: string, y: string): CenterPoint | null => {
    const a = parseCenterValue(x);
    const b = parseCenterValue(y);
    return a === null || b === null ? null : {x: a, y: b};
};

export const formatCenterValue = (n: number): string => String(tidy(n, 3));

export const centerResolution = (dataFormat: string, bitmapResolution?: number): number =>
    dataFormat === 'svg' ? 1 :
        typeof bitmapResolution === 'number' && Number.isFinite(bitmapResolution) && bitmapResolution > 0 ? bitmapResolution : 1;

/** SVG 根元素的 viewBox；没有 viewBox 时用根元素的宽高。 */
export const svgCenterFrame = (svg: string, size?: readonly number[] | null): CenterFrame => {
    let root: Element | null = null;
    if (typeof DOMParser !== 'undefined') {
        const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
        if (parsed.documentElement?.localName === 'svg') root = parsed.documentElement;
    }
    const tag = root ? null : /<svg(?:\s[^>]*)?>/i.exec(svg)?.[0] ?? null;
    const attr = (name: string): string | null => {
        if (root) return root.getAttribute(name);
        if (!tag) return null;
        const m = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag);
        return m ? (m[1] ?? m[2]) : null;
    };
    const raw = attr('viewBox');
    if (raw !== null) {
        const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
        const matches = raw.match(new RegExp(number, 'g'));
        if (matches?.length === 4) {
            const [x, y, width, height] = matches.map(Number);
            if ([x, y, width, height].every(Number.isFinite) && width >= 0 && height >= 0) {
                return {x, y, width, height, resolution: 1};
            }
        }
    }
    const length = (name: string): number => {
        const value = attr(name);
        const m = value ? /^\s*([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(px)?\s*$/.exec(value) : null;
        return m ? Number(m[1]) : NaN;
    };
    const width = length('width');
    const height = length('height');
    return {
        x: 0, y: 0,
        width: Number.isFinite(width) ? width : size && Number.isFinite(size[0]) ? size[0] : 0,
        height: Number.isFinite(height) ? height : size && Number.isFinite(size[1]) ? size[1] : 0,
        resolution: 1
    };
};

export const anchorCenter = (frame: CenterFrame, anchor: CenterAnchor): CenterPoint => {
    const index = CENTER_ANCHORS.indexOf(anchor);
    if (index < 0) throw new Error('Unknown rotation center anchor');
    const col = index % 3;
    const row = Math.floor(index / 3);
    return {
        x: tidy(frame.width / frame.resolution * col / 2, 6),
        y: tidy(frame.height / frame.resolution * row / 2, 6)
    };
};

export const displayedCenter = (frame: CenterFrame, x?: number, y?: number): CenterPoint => ({
    x: typeof x === 'number' && Number.isFinite(x) ? (x - frame.x) / frame.resolution : frame.width / frame.resolution / 2,
    y: typeof y === 'number' && Number.isFinite(y) ? (y - frame.y) / frame.resolution : frame.height / frame.resolution / 2
});

/** 界面坐标 → 造型记录里的坐标。 */
export const storedCenter = (frame: CenterFrame, setting: CenterSetting): CenterPoint => {
    const point = setting.kind === 'anchor' ? anchorCenter(frame, setting.anchor) : setting.point;
    if (!point || !validCenterValue(point.x) || !validCenterValue(point.y)) {
        throw new Error('Invalid rotation center');
    }
    return {
        x: tidy(frame.x + point.x * frame.resolution, 6),
        y: tidy(frame.y + point.y * frame.resolution, 6)
    };
};

export const rendererCenter = (frame: CenterFrame, point: CenterPoint): [number, number] => [
    (point.x - frame.x) / frame.resolution,
    (point.y - frame.y) / frame.resolution
];
