import {Table} from './Table';
import {IMAGE_WIDTH} from './Images';
import {
    EFFECTS, ELEVATION, FLAGS, IMAGE, LINK_WIDTH, MASK, MASK_IMAGE, MATERIAL, OPACITY, PIVOT_X, PIVOT_Y,
    SCALE_X, SCALE_Y, SPRITE_WIDTH, VISIBLE, X, Y
} from './World';

/**
 * 一笔 6 个 32 位数。
 *   线条：起点 x y  终点 x y  半径  没预乘的 rgba8
 *   图章：外框 左 下 右 上  -1  是第几个图章（从 1 起）
 */
export const MARK_WIDTH = 6;
export const RADIUS = 4;
export const DETAIL = 5;
/** 图章的图片信息里空着的那一格，记它是图片的第几版。 */
export const REVISION = 11;

const LONG = 200000; // 账上有这么多笔就该把前面的存成画面了
const HOARD = 16e6; // 或者替图章留着的、别处已经不要的图片有这么多像素
const MOST = 2000000; // 一直没有显卡来画时，最多记这么多
const TURNS = 64; // 线条和图章交替得比这还多，就不分开画了
const WIDE = 64; // 一笔跨过的格子比这还多，就不一格格记了
const FAR = 4095; // 格子的编号最多到这么远

export const cellKey = (cx, cy) => (cx + FAR + 1) * 8192 + cy + FAR + 1;
export const cellOf = key => [Math.floor(key / 8192) - FAR - 1, key % 8192 - FAR - 1];
const clampCell = n => Math.max(-FAR, Math.min(FAR, n));
const byte = value => Math.max(0, Math.min(255, Math.round(value * 255)));

/**
 * 落在画笔层上的每一笔，按先后记成一本账。显卡照着它画，「碰到颜色」照着它算，
 * 换了清晰度、镜头转到没画过的地方时照着它重画。擦掉就从头记起。
 */
export class Ink {
    constructor () {
        this.marks = new Float32Array(1024 * MARK_WIDTH);
        this.words = new Uint32Array(this.marks.buffer);
        this.count = 0;
        // 图章盖下时的样子，和角色表同一种格式。0 号空着
        this.sprites = new Table('f32', SPRITE_WIDTH);
        this.links = new Table('u32', LINK_WIDTH);
        this.infos = new Float32Array(this.sprites.rows * IMAGE_WIDTH);
        this.sources = [null];
        this.stamps = 0;
        this.uses = new Map(); // 图片 → 哪几个图章用着它
        this.spare = 0; // 其中别处已经不要了的，一共多少像素，见 Images.sweep
        this.solos = []; // 有自己纹理的图章 {at, image}，不能和别的一起画
        this.turns = []; // 从哪一笔起由线条变成图章、图章变成线条，第一段是线条
        this.mixes = []; // 从第 at 笔起换成 mix（见 World.mixes）：[{at, mix}]
        this.live = []; // 内容每帧都变的图片（场景画面），画完就不能再照着重画
        this.whole = true; // 账上每一笔都能原样重画
        this.area = 0; // 上次动笔以后新添的几笔盖住多大一片，叠着的重复算
        this.epoch = 0; // 账从头记起、前面的被划掉，就加一
        this.base = []; // 划掉的那些画成了什么样：[{box, width, height, data}]
        this.reading = false;
        this.sheets = new Map(); // 画在哪几张图上，见 PenSkin
        this.grid = {left: 0, bottom: 0, width: 1, height: 1};
        this.box = [Infinity, Infinity, -Infinity, -Infinity];
        this.touched = new Set();
        this.wide = false;
        this.near = [0, 0, 0, 0]; // 上一笔所在的那一格
        this.onGrow = () => {};
        this.prepare = () => {}; // 动笔之前叫一次，把要用的图备好
        this.under = () => null; // 新的一张要先铺上什么
    }

    get crowded () {
        return this.count > LONG || this.spare > HOARD;
    }

    clear () {
        this.count = this.stamps = this.spare = 0;
        this.sources.length = 1;
        this.uses.clear();
        this.lastImage = 0;
        this.solos.length = this.live.length = this.turns.length = this.mixes.length = this.base.length = 0;
        this.whole = true;
        this.epoch++;
        this._forgetPlaces();
        this.box = [Infinity, Infinity, -Infinity, -Infinity];
        this.onGrow();
    }

    /** 接下来的几笔只画在 mix.clip 里，按 mix.blend 混合；null 是平常的样子。 */
    use (mix) {
        const now = this.mixes.length > 0 ? this.mixes[this.mixes.length - 1].mix : null;
        const same = mix && now ? mix.blend === now.blend && String(mix.clip) === String(now.clip) : mix === now;
        if (!same) this.mixes.push({at: this.count, mix});
    }

    /** 颜色是 0 到 1、没预乘的 [r, g, b, a]。 */
    stroke (x0, y0, x1, y1, diameter, [r, g, b, a]) {
        if (!Number.isFinite(x0 + y0 + x1 + y1 + diameter)) return;
        const at = this._next();
        if ((this.turns.length & 1) === 1) this.turns.push(this.count - 1);
        const {marks} = this;
        const radius = diameter / 2;
        const reach = radius + 0.5; // 粗 1 和 3 的画出来会偏半格，见 inkVertex
        marks[at] = x0;
        marks[at + 1] = y0;
        marks[at + 2] = x1;
        marks[at + 3] = y1;
        marks[at + RADIUS] = radius;
        this.area += (Math.abs(x1 - x0) + Math.abs(y1 - y0) + diameter) * (diameter + 1);
        this.words[at + DETAIL] = (byte(r) | (byte(g) << 8) | (byte(b) << 16) | (byte(a) << 24)) >>> 0;
        this._touch((x0 < x1 ? x0 : x1) - radius, (y0 < y1 ? y0 : y1) - radius, (x0 > x1 ? x0 : x1) + reach, (y0 > y1 ? y0 : y1) + reach);
    }

    // Adjacent colour/move pairs from Stage.penLines. Scratch numbers are
    // AARRGGBB (zero alpha means opaque), Ink stores the bytes in RGBA order.
    strokeBatch (x0, y0, commands, start, end, diameter) {
        const radius = diameter / 2;
        const reach = radius + 0.5;
        let left = Infinity;
        let bottom = Infinity;
        let right = -Infinity;
        let top = -Infinity;
        for (let i = start; i < end; i += 6) {
            const x1 = commands[i + 4];
            const y1 = commands[i + 5];
            const color = commands[i + 1] | 0;
            if (!Number.isFinite(x0 + y0 + x1 + y1 + diameter)) {
                x0 = x1;
                y0 = y1;
                continue;
            }
            const at = this._next();
            if ((this.turns.length & 1) === 1) this.turns.push(this.count - 1);
            const marks = this.marks;
            marks[at] = x0;
            marks[at + 1] = y0;
            marks[at + 2] = x1;
            marks[at + 3] = y1;
            marks[at + RADIUS] = radius;
            this.area += (Math.abs(x1 - x0) + Math.abs(y1 - y0) + diameter) * (diameter + 1);
            this.words[at + DETAIL] = ((color >>> 16) & 255) | (color & 0xff00) |
                ((color & 255) << 16) | (((color >>> 24) || 255) << 24);
            left = Math.min(left, x0, x1);
            bottom = Math.min(bottom, y0, y1);
            right = Math.max(right, x0, x1);
            top = Math.max(top, y0, y1);
            x0 = x1;
            y0 = y1;
        }
        if (left !== Infinity) this._touch(left - radius, bottom - radius, right + reach, top + reach);
    }

    /** 盖下 world 里的 row 此刻的样子。 */
    stamp (world, row, images) {
        const image = world.imageOf(row);
        const from = row * SPRITE_WIDTH;
        const {data} = world.sprites;
        if (!image || data[from + OPACITY] <= 0 || !Number.isFinite(data[from + X] + data[from + Y])) return;
        const at = this._next();
        if ((this.turns.length & 1) === 0) this.turns.push(this.count - 1);
        const id = ++this.stamps;
        if (id >= this.sprites.rows) this._growStamps(id + 1);
        const {sprites, links, infos} = this;
        const to = id * SPRITE_WIDTH;
        for (let k = 0; k < SPRITE_WIDTH; k++) sprites.data[to + k] = data[from + k];
        const link = id * LINK_WIDTH;
        links.data[link + IMAGE] = image;
        links.data[link + FLAGS] = VISIBLE | (world.links.data[row * LINK_WIDTH + FLAGS] & EFFECTS); // 隐藏的角色也能盖章
        links.data[link + MATERIAL] = 0;
        links.data[link + MASK] = 0xffffffff;
        sprites.touch(id);
        links.touch(id);
        const table = images.table.data;
        const info = image * IMAGE_WIDTH;
        for (let k = 0; k < IMAGE_WIDTH; k++) infos[id * IMAGE_WIDTH + k] = table[info + k];
        infos[id * IMAGE_WIDTH + REVISION] = images.revisions[image];
        this.sources.push(images.sources[image]);
        if (image !== this.lastImage) {
            this.lastImage = image;
            this.lastUses = this._usesOf(image);
        }
        this.lastUses.push(id);
        if (data[from + MASK_IMAGE] > 0) this._usesOf(data[from + MASK_IMAGE]).push(id);

        if (world.solo.size > 0 && world.solo.has(row)) {
            this.solos.push({at: this.count - 1, image});
            const surface = images.surfaces.get(image);
            if (surface && surface.views.length > 0) this.live.push(image);
        }
        // 外框往大了算：怎么转都超不出这个圆
        const left = table[info + 8] + data[from + PIVOT_X];
        const top = table[info + 9] - data[from + PIVOT_Y];
        const wide = Math.max(Math.abs(left), Math.abs(table[info + 5] - left)) * data[from + SCALE_X];
        const tall = Math.max(Math.abs(top), Math.abs(table[info + 6] - top)) * data[from + SCALE_Y];
        const reach = Math.sqrt(wide * wide + tall * tall);
        const x = data[from + X];
        const y = data[from + Y] + data[from + ELEVATION];
        this.area += 2 * reach * reach;
        const {marks} = this;
        marks[at] = x - reach;
        marks[at + 1] = y - reach;
        marks[at + 2] = x + reach;
        marks[at + 3] = y + reach;
        marks[at + RADIUS] = -1;
        this.words[at + DETAIL] = id;
        this._touch(x - reach, y - reach, x + reach, y + reach);
    }

    /** 从第 from 笔起分几段画：[{from, count, solo, plain, mix}]，solo 是这一段用哪张单独的图，plain 是这一段只有线条，mix 见 use。 */
    runs (from) {
        const runs = [];
        const {turns} = this;
        let turn = turns.length;
        while (turn > 0 && turns[turn - 1] > from) turn--;
        const split = turns.length - turn <= TURNS;
        const add = (start, end) => {
            let at = start;
            while (split && at < end) {
                while (turn < turns.length && turns[turn] <= at) turn++;
                const stop = turn < turns.length ? Math.min(end, turns[turn]) : end;
                runs.push({from: at, count: stop - at, solo: 0, plain: (turn & 1) === 0});
                at = stop;
            }
            if (at < end) runs.push({from: at, count: end - at, solo: 0, plain: turns.length === 0});
        };
        let start = from;
        for (const {at, image} of this.solos) {
            if (at < from) continue;
            add(start, at);
            runs.push({from: at, count: 1, solo: image, plain: false});
            start = at + 1;
        }
        add(start, this.count);
        return this.mixes.length > 0 ? this._mixed(runs) : runs;
    }

    _mixed (runs) {
        const {mixes} = this;
        const split = [];
        let next = 0;
        for (const run of runs) {
            const end = run.from + run.count;
            for (let at = run.from; at < end;) {
                while (next < mixes.length && mixes[next].at <= at) next++;
                const stop = next < mixes.length ? Math.min(end, mixes[next].at) : end;
                split.push({...run, from: at, count: stop - at, mix: next > 0 ? mixes[next - 1].mix : null});
                at = stop;
            }
        }
        return split;
    }

    /** 图片 image 要换内容了，原来的样子挪到了 kept。 */
    follow (image, kept) {
        const ids = this.uses.get(image);
        if (!ids) return;
        this.uses.delete(image);
        this.uses.set(kept, ids);
        this.lastImage = 0;
        const {links, sprites} = this;
        for (const id of ids) {
            if (links.data[id * LINK_WIDTH + IMAGE] === image) {
                links.data[id * LINK_WIDTH + IMAGE] = kept;
                links.touch(id);
            }
            if (sprites.data[id * SPRITE_WIDTH + MASK_IMAGE] === image) {
                sprites.data[id * SPRITE_WIDTH + MASK_IMAGE] = kept;
                sprites.touch(id);
            }
        }
    }

    /** 这张图片的样子留不住：用着它的图章已经画下来，以后不能再照着重画。 */
    forget (image) {
        const ids = this.uses.get(image);
        if (!ids) return;
        for (const id of ids) {
            this.links.data[id * LINK_WIDTH + FLAGS] &= ~VISIBLE;
            this.links.touch(id);
        }
        this.uses.delete(image);
        this.lastImage = 0;
        this.whole = false;
    }

    /** 换了显卡：每张图从头画。 */
    restart () {
        for (const sheet of this.sheets.values()) {
            sheet.inked = 0;
            sheet.under = null;
        }
    }

    /** 眼下记着的都画到每张图上了。 */
    settled () {
        if (this.live.length === 0) return;
        for (const image of this.live) this.forget(image);
        this.live.length = 0;
    }

    /** 前 count 笔已经存成了 pictures，从账上划掉。 */
    drop (count, pictures) {
        const {marks, words, links} = this;
        const covered = ({box}) => {
            const [x, y] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
            return pictures.some(({box: [left, bottom, right, top]}) => x >= left && x <= right && y >= bottom && y <= top);
        };
        this.base = [...this.base.filter(picture => !covered(picture)), ...pictures];
        // 留下的第一笔是图章的话，前面补一个 0 长的线条段
        const later = this.turns.filter(at => at > count);
        if ((this.turns.length - later.length) % 2 === 1) later.unshift(count);
        this.turns = later.map(at => at - count);
        const before = this.mixes.filter(({at}) => at <= count).pop();
        this.mixes = [...(before && before.mix ? [{at: 0, mix: before.mix}] : []), ...this.mixes.filter(({at}) => at > count).map(({at, mix}) => ({at: at - count, mix}))];
        let gone = 0;
        for (let at = 0; at < count * MARK_WIDTH; at += MARK_WIDTH) if (marks[at + RADIUS] < 0) gone = words[at + DETAIL];
        marks.copyWithin(0, count * MARK_WIDTH, this.count * MARK_WIDTH);
        this.count -= count;
        for (let at = 0; at < this.count * MARK_WIDTH; at += MARK_WIDTH) if (marks[at + RADIUS] < 0) words[at + DETAIL] -= gone;
        const rows = this.stamps + 1;
        for (const [data, width] of [[this.sprites.data, SPRITE_WIDTH], [links.data, LINK_WIDTH], [this.infos, IMAGE_WIDTH]]) {
            data.copyWithin(width, (gone + 1) * width, rows * width);
        }
        this.sources.splice(1, gone);
        this.stamps -= gone;
        this.uses.clear();
        this.lastImage = this.spare = 0;
        this.whole = true;
        for (let id = 1; id <= this.stamps; id++) {
            this.sprites.touch(id);
            links.touch(id);
            const at = id * LINK_WIDTH;
            if ((links.data[at + FLAGS] & VISIBLE) === 0) {
                this.whole = false;
                continue;
            }
            this._usesOf(links.data[at + IMAGE]).push(id);
            const mask = this.sprites.data[id * SPRITE_WIDTH + MASK_IMAGE];
            if (mask > 0) this._usesOf(mask).push(id);
        }
        this.solos = this.solos.filter(({at}) => at >= count).map(({at, image}) => ({at: at - count, image}));
        for (const sheet of this.sheets.values()) sheet.inked = Math.max(0, sheet.inked - count);
        this.epoch++;
    }

    /** 换一种分格：left、bottom 是 0 号格的角。 */
    regrid (grid) {
        this.grid = grid;
        this._forgetPlaces();
        const {marks} = this;
        for (let at = 0; at < this.count * MARK_WIDTH; at += MARK_WIDTH) {
            const [x0, y0, x1, y1, radius] = marks.subarray(at, at + MARK_WIDTH);
            const r = radius < 0 ? 0 : radius + 0.5;
            this._place(Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r);
        }
        for (const {box: [left, bottom, right, top]} of this.base) this.fill(left, bottom, right, top);
    }

    /** 这一片上有画面，边上不满一个单位的不算。 */
    fill (left, bottom, right, top) {
        this._place(left + 1, bottom + 1, right - 1, top - 1);
    }

    /** 这一片落在哪几格 [左, 下, 右, 上]，含两头。 */
    cellsOf (left, bottom, right, top) {
        const {grid} = this;
        return [
            clampCell(Math.floor((left - grid.left) / grid.width)), clampCell(Math.floor((bottom - grid.bottom) / grid.height)),
            clampCell(Math.floor((right - grid.left) / grid.width)), clampCell(Math.floor((top - grid.bottom) / grid.height))
        ];
    }

    boxOf (cx, cy) {
        const {left, bottom, width, height} = this.grid;
        return [left + cx * width, bottom + cy * height, left + (cx + 1) * width, bottom + (cy + 1) * height];
    }

    /** 这一格上有没有笔迹。 */
    has (cx, cy) {
        if (this.touched.has(cellKey(cx, cy))) return true;
        if (!this.wide) return false;
        const [left, bottom, right, top] = this.boxOf(cx, cy);
        const {box} = this;
        return left <= box[2] && right >= box[0] && bottom <= box[3] && top >= box[1];
    }

    _usesOf (image) {
        let ids = this.uses.get(image);
        if (!ids) this.uses.set(image, ids = []);
        return ids;
    }

    _next () {
        if (this.count >= MOST) this.drop(this.count >> 1, []);
        const at = this.count++ * MARK_WIDTH;
        if (at === this.marks.length) {
            const marks = new Float32Array(at * 2);
            marks.set(this.marks);
            this.marks = marks;
            this.words = new Uint32Array(marks.buffer);
        }
        return at;
    }

    _growStamps (rows) {
        this.sprites.grow(rows);
        this.links.grow(rows);
        const infos = new Float32Array(this.sprites.rows * IMAGE_WIDTH);
        infos.set(this.infos);
        this.infos = infos;
    }

    _touch (left, bottom, right, top) {
        const {box, near} = this;
        if (left < box[0] || bottom < box[1] || right > box[2] || top > box[3]) {
            box[0] = Math.min(box[0], left);
            box[1] = Math.min(box[1], bottom);
            box[2] = Math.max(box[2], right);
            box[3] = Math.max(box[3], top);
            this.onGrow();
        }
        if (left >= near[0] && bottom >= near[1] && right < near[2] && top < near[3]) return;
        this._place(left, bottom, right, top);
    }

    _place (left, bottom, right, top) {
        const [x0, y0, x1, y1] = this.cellsOf(left, bottom, right, top);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > WIDE) {
            this.wide = true;
            return;
        }
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) this.touched.add(cellKey(cx, cy));
        if (x0 === x1 && y0 === y1) this.near = this.boxOf(x0, y0);
    }

    _forgetPlaces () {
        this.touched.clear();
        this.wide = false;
        this.near = [0, 0, 0, 0];
    }
}
