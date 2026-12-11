/** 快速复制走不了时的记号（只在本文件里用）。 */
const BAIL = {};

/** 嵌套超过这么多层就交回 JSON：结果一样，循环引用也照原样抛 TypeError。 */
const MAX_DEPTH = 24;

/**
 * 只认 JSON 往返结果和逐层复制完全相同的那些值：字符串、布尔、null、有限且不是 -0 的数，
 * 原型是 Object.prototype 且没有 toJSON 的普通对象，原型是 Array.prototype 的稠密数组。
 * 别的（undefined、函数、NaN、Infinity、-0、日期、Map、带 toJSON 的、空洞数组、
 * 叫 `__proto__` 的键……）一律返回 BAIL，交给 JSON 往返去处理它们那套规矩。
 * @param {*} value 要复制的值
 * @param {number} depth 已经进了几层
 * @returns {*} 复制出来的值，或 BAIL
 */
const copyPlain = (value, depth) => {
    switch (typeof value) {
    case 'string':
    case 'boolean':
        return value;
    case 'number':
        // JSON 把 NaN / ±Infinity 写成 null、把 -0 写成 0
        return (value === value && value !== Infinity && value !== -Infinity && !(value === 0 && 1 / value < 0)) ? value : BAIL;
    case 'object':
        break;
    default:
        return BAIL;
    }
    if (value === null) return null;
    if (depth >= MAX_DEPTH) return BAIL;
    const proto = Object.getPrototypeOf(value);
    if (proto === Array.prototype) {
        const length = value.length;
        const copy = new Array(length);
        for (let i = 0; i < length; i++) {
            if (!(i in value)) return BAIL; // 空洞在 JSON 里变成 null
            const item = copyPlain(value[i], depth + 1);
            if (item === BAIL) return BAIL;
            copy[i] = item;
        }
        return copy;
    }
    if (proto !== Object.prototype || typeof value.toJSON === 'function') return BAIL;
    const copy = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        // JSON.parse 把它当普通键，赋值却会改原型
        if (key === '__proto__') return BAIL;
        const item = copyPlain(value[key], depth + 1);
        if (item === BAIL) return BAIL;
        copy[key] = item;
    }
    return copy;
};

/**
 * Methods for cloning JavaScript objects.
 * @type {object}
 */
class Clone {
    /**
     * Deep-clone a "simple" object: one which can be fully expressed with JSON.
     * Non-JSON values, such as functions, will be stripped from the clone.
     *
     * 每个克隆体建出来时，画笔、声音、音乐、朗读各要复制一份本体的状态，说话气泡第一次说话也要一份，
     * 原来每份都是一次 JSON 序列化加解析（1–2 微秒）。这些状态都是普通对象和数，逐层复制快几倍；
     * 碰上 JSON 会改写的值就整份交回 JSON 往返，结果与原来逐字相同（单测 util_clone.js 逐项对照）。
     * @param {object} original - the object to be cloned.
     * @returns {object} a deep clone of the original object.
     */
    static simple (original) {
        const copy = copyPlain(original, 0);
        if (copy !== BAIL) return copy;
        return JSON.parse(JSON.stringify(original));
    }
}

module.exports = Clone;
