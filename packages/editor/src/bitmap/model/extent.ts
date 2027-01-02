import {BitmapDoc, Layer, flattenDoc} from './doc';
import {Selection, selectionOf} from './select';
import {Box, Surface, SurfaceEdit, TILE, Tile, unionBox} from './surface';
import {mapQuad} from './transform';

/**
 * 画布往外扩、再收回来。
 *
 * 普通位图每次按整块（256）扩，图层里的块只换编号，不碰像素，所以多大的画都是一眨眼的事。
 * 像素画的画布本来就小，按 16 格扩，直接抄一遍。
 */

export const unitOf = (doc: BitmapDoc): number => (doc.pixel ? 16 : TILE);

/** 舞台上一张图最长 4096 像素，再大会被缩小。 */
export const limitOf = (doc: BitmapDoc): number => Math.max(1, Math.floor(4096 / doc.cell));

/** 画布右边、下边切在块中间时，外面的像素不能留着：bounds 会把它们算进去。 */
const trimmed = (tile: Tile, width: number, height: number): Tile => {
    if (width >= TILE && height >= TILE) {
        return tile;
    }
    const out = tile.slice();
    for (let y = 0; y < TILE; y++) {
        out.fill(0, (y * TILE + (y < height ? Math.min(width, TILE) : 0)) * 4, (y + 1) * TILE * 4);
    }
    return out;
};

const shiftSurface = (from: Surface, dx: number, dy: number, width: number, height: number): Surface => {
    const to = new Surface(width, height);
    if (dx % TILE === 0 && dy % TILE === 0) {
        from.tiles.forEach((tile, key) => {
            const x = (key % from.columns) + (dx / TILE);
            const y = Math.floor(key / from.columns) + (dy / TILE);
            if (x >= 0 && y >= 0 && x < to.columns && y < to.rows) {
                to.tiles.set((y * to.columns) + x, trimmed(tile, width - (x * TILE), height - (y * TILE)));
            }
        });
        return to;
    }
    const box = from.bounds();
    if (box) {
        const edit = new SurfaceEdit(to);
        edit.write({...box, x: box.x + dx, y: box.y + dy}, from.read(box));
        edit.commit();
    }
    return to;
};

const shiftSelection = ({mask, box}: Selection, from: number, dx: number, dy: number, width: number, height: number): Selection | null => {
    const out = new Uint8Array(width * height);
    const x0 = Math.max(0, box.x + dx);
    const x1 = Math.min(width, box.x + box.width + dx);
    for (let y = Math.max(0, box.y + dy); y < Math.min(height, box.y + box.height + dy) && x1 > x0; y++) {
        const at = ((y - dy) * from) - dx;
        out.set(mask.subarray(at + x0, at + x1), (y * width) + x0);
    }
    return selectionOf(out, width);
};

/** 换一块画布：原来的 (0, 0) 落在新画布的 (dx, dy)。origin 跟着累加，界面靠它知道坐标挪了多少。 */
export const reframe = (doc: BitmapDoc, dx: number, dy: number, width: number, height: number): BitmapDoc => {
    const {origin = {x: 0, y: 0}, centre, selection, lines, planes} = doc;
    return {
        ...doc, width, height, layers: shiftLayers(doc.layers, dx, dy, width, height), centre: {x: centre.x + dx, y: centre.y + dy},
        origin: {x: origin.x + dx, y: origin.y + dy},
        ...(lines ? {lines: {x: lines.x.map(x => x + dx), y: lines.y.map(y => y + dy)}} : {}),
        ...(planes ? {planes: planes.map(quad => mapQuad(quad, p => ({x: p.x + dx, y: p.y + dy})))} : {}),
        ...(selection ? {selection: shiftSelection(selection, doc.width, dx, dy, width, height)} : {})
    };
};

/** 裁掉四周透明的地方；全透明或已经贴边时返回原来的文档。 */
export const trimDoc = (doc: BitmapDoc): BitmapDoc => {
    const box = Surface.from(flattenDoc(doc), doc.width, doc.height).bounds();
    if (!box || (box.width >= doc.width && box.height >= doc.height)) {
        return doc;
    }
    return {...reframe(doc, -box.x, -box.y, box.width, box.height), selection: null};
};

/** 图层连同蒙版、文字的位置一起挪。 */
export const shiftLayers = (list: readonly Layer[], dx: number, dy: number, width: number, height: number): Layer[] => {
    const walk = (layers: readonly Layer[]): Layer[] => layers.map(layer => {
        const mask = layer.mask ? {mask: shiftSurface(layer.mask, dx, dy, width, height)} : {};
        switch (layer.kind) {
        case 'group':
            return {...layer, ...mask, children: walk(layer.children)};
        case 'paint':
            return {
                ...layer, ...mask, surface: shiftSurface(layer.surface, dx, dy, width, height),
                ...(layer.text ? {text: {...layer.text, x: layer.text.x + dx, y: layer.text.y + dy}} : {})
            };
        default:
            return {...layer, ...mask};
        }
    });
    return walk(list);
};

/** 一条轴上往两头扩：先保证 need，剩下的给 want，总长不超过 limit。 */
const spanOf = (size: number, needs: readonly (readonly [number, number])[], limit: number, unit: number): [number, number] => {
    const most = Math.max(size, limit);
    const out = (n: number): number => Math.ceil(Math.max(0, n) / unit) * unit;
    let [low, high] = [0, size];
    for (const [a, b] of needs) {
        const spare = most - (high - low);
        const [before, after] = [out(low - a), out(b - high)];
        const left = Math.floor(Math.min(before, Math.max(spare / 2, spare - after)) / unit) * unit;
        low -= left;
        high += Math.min(after, spare - left);
    }
    return [low, high];
};

/** 从 doc 这块画布扩到多大才装得下 need（尽量连 want 也装下），用 doc 的坐标。 */
export const extentFor = (doc: BitmapDoc, need: Box | null, want: Box | null): Box => {
    const boxes = [need, want].filter((box): box is Box => box !== null);
    const [x0, x1] = spanOf(doc.width, boxes.map(b => [b.x, b.x + b.width] as const), limitOf(doc), unitOf(doc));
    const [y0, y1] = spanOf(doc.height, boxes.map(b => [b.y, b.y + b.height] as const), limitOf(doc), unitOf(doc));
    return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
};

/** 画到 frame 外面去的像素占多大；没有就是 null。原来的画都在 frame 里，外面的一定是刚画的。 */
export const spillOf = (doc: BitmapDoc, frame: Box): Box | null => {
    let found: Box | null = null;
    const scan = (surface: Surface): void => surface.tiles.forEach((tile, key) => {
        const left = (key % surface.columns) * TILE;
        const top = Math.floor(key / surface.columns) * TILE;
        if (left >= frame.x && top >= frame.y && left + TILE <= frame.x + frame.width && top + TILE <= frame.y + frame.height) {
            return;
        }
        let [x0, y0, x1, y1] = [TILE, TILE, -1, -1];
        for (let i = 0; i < TILE * TILE; i++) {
            const [x, y] = [i % TILE, Math.floor(i / TILE)];
            // 块跨在边上时，里面那半是原来的画，不算。
            const inside = left + x >= frame.x && top + y >= frame.y && left + x < frame.x + frame.width && top + y < frame.y + frame.height;
            if (tile[(i * 4) + 3] && !inside) {
                x0 = Math.min(x0, x);
                x1 = Math.max(x1, x);
                y0 = Math.min(y0, y);
                y1 = y;
            }
        }
        if (x1 >= 0) {
            found = unionBox(found, {x: left + x0, y: top + y0, width: x1 - x0 + 1, height: y1 - y0 + 1});
        }
    });
    const walk = (layers: readonly Layer[]): void => layers.forEach(layer => {
        if (layer.kind === 'group') {
            walk(layer.children);
        } else if (layer.kind === 'paint') {
            scan(layer.surface);
        }
    });
    walk(doc.layers);
    return found;
};

/** frame 往外放到刚好装下 box，边落在整格上，不出 doc 的范围。 */
export const snug = (doc: BitmapDoc, frame: Box, box: Box | null): Box => {
    if (!box) {
        return frame;
    }
    const unit = unitOf(doc);
    const out = (n: number): number => Math.ceil(Math.max(0, n) / unit) * unit;
    const x = Math.max(0, frame.x - out(frame.x - box.x));
    const y = Math.max(0, frame.y - out(frame.y - box.y));
    const [right, bottom] = [frame.x + frame.width, frame.y + frame.height];
    return {
        x, y, width: Math.min(doc.width, right + out(box.x + box.width - right)) - x,
        height: Math.min(doc.height, bottom + out(box.y + box.height - bottom)) - y
    };
};
