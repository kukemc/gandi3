import {PAGE_SIZE} from '../../core/Images';

/** 单张图最长边。再大就缩小了再存，舞台上的尺寸不变。 */
const MAX_SIDE = 4096;

export const makeCanvas = (width, height) => {
    const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    return [canvas, canvas.getContext('2d')];
};

/**
 * 造型：给角色提供图片。同一个造型可以有几张不同清晰度的图片，角色按自己此刻的大小挑。
 * 子类改了内容就调 changed()，穿着它的角色会重新来问一遍。
 */
export class Skin {
    constructor (stage, id) {
        this.stage = stage;
        this.id = id;
        this.width = 0;
        this.height = 0;
        this.centerX = 0;
        this.centerY = 0;
        this.wearers = new Set();
        this.normal = 0; // 法线贴图的图片编号
    }

    get size () {
        return [this.width, this.height];
    }

    get rotationCenter () {
        return [this.centerX, this.centerY];
    }

    /** 换旋转中心，画不变。调用方接着叫 changed。 */
    recenter (x, y) {
        this.centerX = x;
        this.centerY = y;
        for (const image of this.pictures()) this.stage.images.setCenter(image, x, y);
    }

    /** 图片有没有自己的纹理（见 World.wear）。 */
    isSolo (image) {
        return this.stage.images.surfaces.has(image);
    }

    /**
     * @param {number} scale 一个舞台单位占几个屏幕像素。
     * @returns {number} 图片编号，还没准备好是 0。
     */
    // eslint-disable-next-line no-unused-vars
    imageFor (scale) {
        return 0;
    }

    /** 现在存着的每一张图片。 */
    pictures () {
        return this.image > 0 ? [this.image] : [];
    }

    setNormal (normal) {
        this.normal = normal;
        for (const image of this.pictures()) this.stage.images.setNormal(image, normal);
        this.stage.dirty = true;
    }

    changed () {
        for (const drawable of this.wearers) drawable.refresh();
        this.stage.dirty = true;
    }

    /** 每帧画之前问一次，会动的造型在这里换画面。 */
    tick () {}

    dispose () {}

    /** 把一块画布存成图片：放得进图集就进图集，太大的给它单独的纹理。 */
    get textureLimit () {
        return Math.min(MAX_SIDE, this.stage.packagerTextureDimension || MAX_SIDE);
    }

    store (image, canvas, nearest) {
        const {images} = this.stage;
        const info = {
            width: this.width, height: this.height, centerX: this.centerX, centerY: this.centerY, nearest, normal: this.normal
        };
        // packagerTextureDimension：打包作品时可以把上限调低
        const reduce = Math.min(1, this.textureLimit / Math.max(canvas.width, canvas.height));
        let source = canvas;
        if (reduce < 1) {
            const [small, context] = makeCanvas(canvas.width * reduce, canvas.height * reduce);
            context.drawImage(canvas, 0, 0, small.width, small.height);
            source = small;
        }
        const large = source.width > PAGE_SIZE || source.height > PAGE_SIZE;
        if (image && images.surfaces.has(image) !== large) {
            images.destroy(image);
            image = 0;
        }
        if (!large) {
            if (!image) return images.create(source, info);
            images.update(image, source, info);
            return image;
        }
        if (image) images.destroy(image);
        const id = images.createSurface(source.width, source.height, info);
        images.writeSurface(id, source);
        return id;
    }
}
