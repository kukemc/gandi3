import {serializeSvgToString} from 'scratch-svg-renderer';
import {parseSvg, peekViewBox} from '../svg';
import {loadSlices, mayComposite, planSlices} from '../../composite/svgSlices';
import {PAGE_SIZE} from '../../core/Images';
import {Layers} from './layers';
import {Skin, makeCanvas} from './Skin';

const MIN_LEVEL = -4;
const MAX_LEVEL = 4;
/** 同时交给浏览器转图的最多几张。转图在浏览器那边是异步的，并着跑比一张张等快得多。 */
const PARALLEL = 8;

/** 等着转图的造型，按急不急排：0 正在画、1 马上要换上、2 后台预备。 */
class Loader {
    constructor () {
        this.queues = [[], [], []];
        this.running = 0;
    }

    request (skin, urgency) {
        if (skin.image || skin.loading || skin.urgency <= urgency) return;
        if (skin.urgency < 3) {
            const list = this.queues[skin.urgency];
            list.splice(list.indexOf(skin), 1);
        }
        skin.urgency = urgency;
        this.queues[urgency].push(skin);
        this._pump();
    }

    drop (skin) {
        if (skin.urgency > 2) return;
        const list = this.queues[skin.urgency];
        list.splice(list.indexOf(skin), 1);
        skin.urgency = 3;
    }

    _pump () {
        while (this.running < PARALLEL) {
            const list = this.queues.find(queue => queue.length > 0);
            if (!list) return;
            const skin = list.shift();
            skin.urgency = 3;
            this.running++;
            skin.load().finally(() => {
                this.running--;
                this._pump();
            });
        }
    }
}

const loader = new Loader();

const decode = text => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([text], {type: 'image/svg+xml'}));
    const image = new Image();
    image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
    };
    image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('浏览器画不出这张矢量造型'));
    };
    image.src = url;
});

/**
 * 矢量造型：按角色在屏幕上的大小挑清晰度，每档是 2 的幂，画一次留着。
 * 换了内容时旧画面留到新的转好，不闪。
 */
export class VectorSkin extends Skin {
    constructor (stage, id) {
        super(stage, id);
        this.text = null;
        this.image = null; // 浏览器解好的矢量图
        this.levels = new Map(); // 档位 → 图片编号
        this.layers = null; // 用了混合模式、背景模糊时，见 Layers
        this.loading = null;
        this.urgency = 3;
        this.generation = 0;
        this.waiters = [];
        this.failed = false;
    }

    setSVG (text, center) {
        const box = peekViewBox(text) || parseSvg(text).svgTag.viewBox.baseVal;
        this.text = text;
        this.width = box.width;
        this.height = box.height;
        const [x, y] = center || [box.width / 2, box.height / 2];
        this.centerX = x - box.x;
        this.centerY = y - box.y;
        this.generation++;
        this.image = this.loading = null;
        this.failed = false;
        if (this.wearers.size > 0) loader.request(this, 0);
        this.changed();
    }

    /** 造型还没转好，但在路上。 */
    get pending () {
        return !this.image && !this.failed && this.width > 0 && this.height > 0;
    }

    prefetch () {
        loader.request(this, 1);
    }

    /** 转好了（或者确定转不了）就兑现。 */
    whenReady (urgency = 1) {
        if (!this.pending) return Promise.resolve();
        loader.request(this, urgency);
        return new Promise(resolve => this.waiters.push(resolve));
    }

    load () {
        const {generation} = this;
        const start = async () => {
            const {svgTag, editor} = parseSvg(this.text);
            const plan = editor && mayComposite(svgTag) ? planSlices(svgTag) : null;
            // 几层和整张一起到了才换上，不然会先闪一下只在造型里混合的样子
            const slices = plan ? new Promise(resolve => loadSlices(svgTag, plan, resolve)) : null;
            const image = await decode(serializeSvgToString(svgTag, true));
            const pictures = await slices;
            if (generation !== this.generation) return;
            this.image = image;
            this._dropLevels();
            if (pictures) this.layers = new Layers(this, pictures);
        };
        this.loading = start().catch(error => {
            if (generation !== this.generation) return;
            console.warn('矢量造型转图失败', error);
            this.failed = true;
            this._dropLevels();
        }).then(() => {
            if (generation !== this.generation) return;
            this.loading = null;
            this.waiters.splice(0).forEach(resolve => resolve());
            this.changed();
        });
        return this.loading;
    }

    /** 要分几层画的，给出这几层；普通造型是 null。 */
    layersFor (scale) {
        if (!this.layers) return null;
        const most = Math.floor(Math.log2(PAGE_SIZE / Math.max(this.width, this.height, 1)));
        return this.layers.at(Math.min(most, this._level(scale)));
    }

    _level (scale) {
        return Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, Math.ceil(Math.log2(Math.max(scale, 1e-3)))));
    }

    imageFor (scale) {
        if (!this.image) {
            if (this.pending) loader.request(this, 0);
            // 还没好：有旧的先用旧的，随便哪一档
            const [old] = this.levels.values();
            return old || 0;
        }
        // 在栅格化之前限制尺寸。多个超出上限的缩放档共用同一张图。
        const limit = this.textureLimit;
        const level = Math.min(this._level(scale), Math.log2(limit / Math.max(this.width, this.height, 1)));
        let image = this.levels.get(level);
        if (!image) {
            const k = 2 ** level;
            const [canvas, context] = makeCanvas(Math.min(limit, this.width * k), Math.min(limit, this.height * k));
            // 宽高不是整数时画布多出不满一格的边，要画满：不然最后一列是半透明的，循环铺开时一块一条缝
            context.drawImage(this.image, 0, 0, canvas.width, canvas.height);
            image = this.store(0, canvas, false);
            this.levels.set(level, image);
        }
        return image;
    }

    pictures () {
        return [...this.levels.values()];
    }

    dispose () {
        loader.drop(this);
        this.generation++;
        this._dropLevels();
        this.waiters.splice(0).forEach(resolve => resolve());
    }

    _dropLevels () {
        for (const image of this.levels.values()) this.stage.images.destroy(image);
        this.levels.clear();
        if (this.layers) this.layers.dispose();
        this.layers = null;
    }
}
