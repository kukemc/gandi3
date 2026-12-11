/**
 * 读档时的自动修复：作品 JSON 里不合 scratch-parser schema、但修得好的地方，在校验之前就地改好。
 *
 * 原版 Scratch 的态度是「一处不合格就整份拒收」，结果是一个变量的值存成了 null、一段注释超长、
 * 一个角色的坐标是 null，用户就再也打不开自己的作品。这些都不是致命的：值换成一个合法的默认值，
 * 作品照样能跑，下次保存就写回合法的样子。所以这里把能修的全修了，只有真修不了的（不是 JSON、
 * 根本没有 targets、zip 坏了）才交给校验去报错。
 *
 * 规则：
 *
 * - **只动 schema 会拒的那几处**，合法的值一个字节不改（修复前后的作品对一份合法作品是恒等）。
 * - 每修一处记一条 `{path, fix}`，`vm.takeProjectRepairs()` 交给编辑器提示用户「自动修复了 N 处」。
 * - 修完的作品第一次保存就是合法的；`NaN` / `Infinity` 这些在 sb3.js 的 `makeSafeForJSON` 里也已经
 *   改成存字符串，不会再产生新的 null。
 *
 * 为什么不放宽 schema：schema 是给别的编辑器（原版、TurboWarp）兼容用的约定，我们写出去的作品还得
 * 照它来。读的时候宽、写的时候严。
 */

const {MEDIA_VIDEO_FORMATS} = require('../util/media-costume');

/** 变量 / 列表项的合法值：字符串、数，或布尔 */
const isScalar = value => typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));

/**
 * 不合法的值换成什么：null / undefined 当 0（JSON.stringify 把 NaN、Infinity 写成 null，原值多半是个数），
 * 别的（对象、数组）转成字符串，至少内容还在。
 * @param {*} value 原值
 * @returns {string|number} 合法的值
 */
const toScalar = value => {
    if (value === null || typeof value === 'undefined') return 0;
    if (typeof value === 'number') return String(value); // NaN / Infinity
    try {
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
    } catch (e) {
        return String(value);
    }
};

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
const HEX32 = /^[a-fA-F0-9]{32}$/;
const COSTUME_FORMATS = ['png', 'svg', 'jpeg', 'jpg', 'bmp', 'gif'].concat(MEDIA_VIDEO_FORMATS);
const SOUND_FORMATS = ['wav', 'wave', 'mp3'];
const ROTATION_STYLES = ['all around', 'don\'t rotate', 'left-right'];
const VIDEO_STATES = ['on', 'off', 'on-flipped'];
const MAX_COMMENT_LENGTH = 8000;

/**
 * 修一个 target。就地改。
 * @param {object} target target JSON
 * @param {number} index 在 targets 里的下标（第 0 个是舞台）
 * @param {string} where 路径前缀，比如 `targets[3]`、`scenes[1].targets[0]`
 * @param {function(string, string)} note 记一条修复
 * @returns {boolean} 这个 target 还要不要（false = 修不了，整个丢掉）
 */
const repairTarget = (target, index, where, note) => {
    if (!isObject(target)) {
        note(where, 'dropped');
        return false;
    }
    const name = typeof target.name === 'string' ? target.name : '';
    const path = name ? `${where}「${name}」` : where;
    const isStage = index === 0;

    // 舞台和角色的身份
    if (isStage) {
        if (target.isStage !== true) {
            target.isStage = true;
            note(path, 'isStage');
        }
        if (target.name !== 'Stage') {
            target.name = 'Stage';
            note(path, 'name');
        }
        if ('layerOrder' in target && target.layerOrder !== 0) {
            target.layerOrder = 0;
            note(path, 'layerOrder');
        }
        if ('videoState' in target && VIDEO_STATES.indexOf(target.videoState) < 0) {
            delete target.videoState;
            note(path, 'videoState');
        }
        for (const key of ['tempo', 'videoTransparency']) {
            if (key in target && !isFiniteNumber(target[key])) {
                delete target[key];
                note(path, key);
            }
        }
    } else {
        if (target.isStage !== false) {
            target.isStage = false;
            note(path, 'isStage');
        }
        if (typeof target.name !== 'string' || target.name === '_stage_') {
            target.name = typeof target.name === 'string' && target.name ? `${target.name}2` : `Sprite${index}`;
            note(path, 'name');
        }
        // 坐标、大小、方向：null（NaN 存出来的）换成默认值
        const numberDefaults = {x: 0, y: 0, size: 100, direction: 90};
        for (const key in numberDefaults) {
            if (key in target && !isFiniteNumber(target[key])) {
                target[key] = numberDefaults[key];
                note(path, key);
            }
        }
        for (const key of ['visible', 'draggable']) {
            if (key in target && typeof target[key] !== 'boolean') {
                target[key] = key === 'visible';
                note(path, key);
            }
        }
        if ('rotationStyle' in target && ROTATION_STYLES.indexOf(target.rotationStyle) < 0) {
            target.rotationStyle = 'all around';
            note(path, 'rotationStyle');
        }
        if ('layerOrder' in target && !(Number.isInteger(target.layerOrder) && target.layerOrder >= 1)) {
            delete target.layerOrder;
            note(path, 'layerOrder');
        }
    }
    if ('volume' in target && !isFiniteNumber(target.volume)) {
        target.volume = 100;
        note(path, 'volume');
    }

    // 四张必须有的表
    for (const key of ['variables', 'lists', 'broadcasts', 'blocks', 'comments']) {
        if (key in target || key === 'variables' || key === 'blocks') {
            if (!isObject(target[key])) {
                target[key] = {};
                note(path, key);
            }
        }
    }

    // 变量：[名字, 值, 是否云变量?]
    for (const id of Object.keys(target.variables)) {
        const entry = target.variables[id];
        if (!Array.isArray(entry) || entry.length < 1) {
            delete target.variables[id];
            note(`${path}.variables`, 'dropped');
            continue;
        }
        if (typeof entry[0] !== 'string') {
            entry[0] = String(entry[0]);
            note(`${path}.variables`, 'name');
        }
        if (entry.length < 2) {
            entry.push(0);
            note(`${path}.variables「${entry[0]}」`, 'value');
        } else if (!isScalar(entry[1])) {
            entry[1] = toScalar(entry[1]);
            note(`${path}.variables「${entry[0]}」`, 'value');
        }
        if (entry.length > 2) {
            const cloud = entry[2] === true;
            entry.length = 2;
            if (cloud) entry.push(true);
        }
    }

    // 列表：[名字, [项…], …]
    if (isObject(target.lists)) {
        for (const id of Object.keys(target.lists)) {
            const entry = target.lists[id];
            if (!Array.isArray(entry) || entry.length < 1) {
                delete target.lists[id];
                note(`${path}.lists`, 'dropped');
                continue;
            }
            if (typeof entry[0] !== 'string') {
                entry[0] = String(entry[0]);
                note(`${path}.lists`, 'name');
            }
            if (!Array.isArray(entry[1])) {
                entry[1] = [];
                note(`${path}.lists「${entry[0]}」`, 'value');
                continue;
            }
            const items = entry[1];
            let fixed = false;
            for (let i = 0; i < items.length; i++) {
                if (!isScalar(items[i])) {
                    items[i] = toScalar(items[i]);
                    fixed = true;
                }
            }
            if (fixed) note(`${path}.lists「${entry[0]}」`, 'value');
        }
    }

    // 广播：id → 名字
    if (isObject(target.broadcasts)) {
        for (const id of Object.keys(target.broadcasts)) {
            if (typeof target.broadcasts[id] !== 'string') {
                target.broadcasts[id] = target.broadcasts[id] === null ? id : String(target.broadcasts[id]);
                note(`${path}.broadcasts`, 'name');
            }
        }
    }

    // 注释：太长的挪进 extraText（读回时拼上，和存盘时同一个规矩）、坐标不是数的清掉
    if (isObject(target.comments)) {
        for (const id of Object.keys(target.comments)) {
            const comment = target.comments[id];
            if (!isObject(comment)) {
                delete target.comments[id];
                note(`${path}.comments`, 'dropped');
                continue;
            }
            if (typeof comment.text !== 'string') {
                comment.text = comment.text === null || typeof comment.text === 'undefined' ? '' : String(comment.text);
                note(`${path}.comments`, 'text');
            }
            if (comment.text.length > MAX_COMMENT_LENGTH) {
                comment.extraText = comment.text.slice(MAX_COMMENT_LENGTH) +
                    (typeof comment.extraText === 'string' ? comment.extraText : '');
                comment.text = comment.text.slice(0, MAX_COMMENT_LENGTH);
            }
            for (const key of ['x', 'y']) {
                if (key in comment && comment[key] !== null && !isFiniteNumber(comment[key])) {
                    comment[key] = null;
                    note(`${path}.comments`, key);
                }
            }
            for (const key of ['width', 'height']) {
                if (key in comment && !isFiniteNumber(comment[key])) {
                    comment[key] = 200;
                    note(`${path}.comments`, key);
                }
            }
            if ('minimized' in comment && typeof comment.minimized !== 'boolean') {
                comment.minimized = !!comment.minimized;
                note(`${path}.comments`, 'minimized');
            }
            if ('blockId' in comment && comment.blockId !== null && typeof comment.blockId !== 'string') {
                comment.blockId = null;
                note(`${path}.comments`, 'blockId');
            }
        }
    }

    // 造型：认不出来的那一条丢掉（读的时候本来也只会是一张灰问号）
    if (!Array.isArray(target.costumes)) {
        target.costumes = [];
        note(path, 'costumes');
    }
    target.costumes = target.costumes.filter((costume, i) => {
        if (!isObject(costume)) {
            note(`${path}.costumes[${i}]`, 'dropped');
            return false;
        }
        const label = `${path}.costumes「${typeof costume.name === 'string' ? costume.name : i}」`;
        if (typeof costume.name !== 'string') {
            costume.name = costume.name === null || typeof costume.name === 'undefined' ? `costume${i + 1}` : String(costume.name);
            note(label, 'name');
        }
        if (typeof costume.assetId !== 'string' || !HEX32.test(costume.assetId)) {
            // md5ext 里还有那一串 md5 就用它；都没有就没法取文件了
            const fromExt = typeof costume.md5ext === 'string' ? costume.md5ext.split('.')[0] : '';
            if (!HEX32.test(fromExt)) {
                note(label, 'dropped');
                return false;
            }
            costume.assetId = fromExt;
            note(label, 'assetId');
        }
        const ext = typeof costume.md5ext === 'string' ? costume.md5ext.slice(costume.md5ext.lastIndexOf('.') + 1).toLowerCase() : '';
        if (typeof costume.dataFormat !== 'string' || COSTUME_FORMATS.indexOf(costume.dataFormat.toLowerCase()) < 0) {
            costume.dataFormat = COSTUME_FORMATS.indexOf(ext) >= 0 ? ext : 'png';
            note(label, 'dataFormat');
        } else if (costume.dataFormat !== costume.dataFormat.toLowerCase()) {
            costume.dataFormat = costume.dataFormat.toLowerCase();
        }
        if ('md5ext' in costume && (typeof costume.md5ext !== 'string' || !/^[a-fA-F0-9]{32}\.[a-zA-Z0-9]+$/.test(costume.md5ext))) {
            costume.md5ext = `${costume.assetId}.${costume.dataFormat}`;
            note(label, 'md5ext');
        }
        for (const key of ['rotationCenterX', 'rotationCenterY']) {
            if (key in costume && !isFiniteNumber(costume[key])) {
                costume[key] = 0;
                note(label, key);
            }
        }
        if ('bitmapResolution' in costume && !Number.isInteger(costume.bitmapResolution)) {
            const n = Math.round(Number(costume.bitmapResolution));
            costume.bitmapResolution = n === 2 ? 2 : 1;
            note(label, 'bitmapResolution');
        }
        return true;
    });
    if (!Number.isInteger(target.currentCostume) || target.currentCostume < 0) {
        if ('currentCostume' in target) note(path, 'currentCostume');
        target.currentCostume = 0;
    } else if (target.costumes.length > 0 && target.currentCostume >= target.costumes.length) {
        target.currentCostume = target.costumes.length - 1;
        note(path, 'currentCostume');
    }

    // 声音：同上
    if (!Array.isArray(target.sounds)) {
        target.sounds = [];
        note(path, 'sounds');
    }
    target.sounds = target.sounds.filter((sound, i) => {
        if (!isObject(sound)) {
            note(`${path}.sounds[${i}]`, 'dropped');
            return false;
        }
        const label = `${path}.sounds「${typeof sound.name === 'string' ? sound.name : i}」`;
        if (typeof sound.name !== 'string') {
            sound.name = sound.name === null || typeof sound.name === 'undefined' ? `sound${i + 1}` : String(sound.name);
            note(label, 'name');
        }
        if (typeof sound.assetId !== 'string' || !HEX32.test(sound.assetId)) {
            const fromExt = typeof sound.md5ext === 'string' ? sound.md5ext.split('.')[0] : '';
            if (!HEX32.test(fromExt)) {
                note(label, 'dropped');
                return false;
            }
            sound.assetId = fromExt;
            note(label, 'assetId');
        }
        if (typeof sound.dataFormat !== 'string' || SOUND_FORMATS.indexOf(sound.dataFormat.toLowerCase()) < 0) {
            const ext = typeof sound.md5ext === 'string' ? sound.md5ext.slice(sound.md5ext.lastIndexOf('.') + 1).toLowerCase() : '';
            sound.dataFormat = SOUND_FORMATS.indexOf(ext) >= 0 ? ext : 'wav';
            note(label, 'dataFormat');
        } else if (sound.dataFormat !== sound.dataFormat.toLowerCase()) {
            sound.dataFormat = sound.dataFormat.toLowerCase();
        }
        if ('md5ext' in sound && (typeof sound.md5ext !== 'string' || !/^[a-fA-F0-9]{32}\.[a-zA-Z0-9]+$/.test(sound.md5ext))) {
            sound.md5ext = `${sound.assetId}.${sound.dataFormat}`;
            note(label, 'md5ext');
        }
        for (const key of ['rate', 'sampleCount']) {
            if (key in sound && !Number.isInteger(sound[key])) {
                const n = Math.round(Number(sound[key]));
                if (Number.isFinite(n) && n > 0) sound[key] = n;
                else delete sound[key];
                note(label, key);
            }
        }
        return true;
    });

    // schema 要求造型 / 声音互不相同（uniqueItems）：一模一样的两条只留一条
    for (const key of ['costumes', 'sounds']) {
        const seen = new Set();
        const before = target[key].length;
        target[key] = target[key].filter(item => {
            let sig;
            try {
                sig = JSON.stringify(item);
            } catch (e) {
                return true;
            }
            if (seen.has(sig)) return false;
            seen.add(sig);
            return true;
        });
        if (target[key].length !== before) note(path, key);
    }
    if (target.costumes.length > 0 && target.currentCostume >= target.costumes.length) {
        target.currentCostume = target.costumes.length - 1;
    }

    repairBlocks(target.blocks, `${path}.blocks`, note);
    return true;
};

/** 输入里的紧凑写法（[4, 值] 这些）里第二项必须是字符串或数 */
const PRIMITIVE_WITH_VALUE = [4, 5, 6, 7, 8, 10];

/**
 * 修一个紧凑写法的积木（数组形式）。返回修好的；修不了返回 null（调用方丢掉或置空）。
 * @param {Array} prim 紧凑积木
 * @returns {?Array} 修好的
 */
const repairPrimitive = prim => {
    if (!Array.isArray(prim) || typeof prim[0] !== 'number') return null;
    const type = prim[0];
    if (PRIMITIVE_WITH_VALUE.indexOf(type) >= 0) {
        if (prim.length !== 2 || !(typeof prim[1] === 'string' || isFiniteNumber(prim[1]))) {
            return [type, prim.length > 1 && prim[1] !== null && typeof prim[1] !== 'undefined' ? String(prim[1]) : ''];
        }
        return prim;
    }
    if (type === 9) {
        if (prim.length !== 2 || typeof prim[1] !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(prim[1])) return [9, '#000000'];
        return prim;
    }
    if (type === 11) {
        if (typeof prim[1] !== 'string' || typeof prim[2] !== 'string' || prim.length !== 3) {
            const name = typeof prim[1] === 'string' ? prim[1] : String(prim[1] ?? '');
            return [11, name, typeof prim[2] === 'string' ? prim[2] : name];
        }
        return prim;
    }
    if (type === 12 || type === 13) {
        if (typeof prim[1] !== 'string' || typeof prim[2] !== 'string') return null;
        if (prim.length > 6) prim.length = 6;
        for (let i = 3; i < prim.length; i++) {
            if (!(typeof prim[i] === 'string' || isFiniteNumber(prim[i]))) prim[i] = 0;
        }
        return prim;
    }
    return null;
};

/**
 * 修一张积木表。就地改。
 * @param {object} blocks 积木表
 * @param {string} path 路径前缀
 * @param {function(string, string)} note 记一条修复
 */
const repairBlocks = (blocks, path, note) => {
    for (const id of Object.keys(blocks)) {
        const block = blocks[id];
        if (Array.isArray(block)) {
            // 顶层的紧凑积木只能是变量 / 列表
            const fixed = (block[0] === 12 || block[0] === 13) ? repairPrimitive(block) : null;
            if (!fixed) {
                delete blocks[id];
                note(path, 'dropped');
            } else if (fixed !== block) {
                blocks[id] = fixed;
                note(path, 'primitive');
            }
            continue;
        }
        if (!isObject(block) || typeof block.opcode !== 'string') {
            delete blocks[id];
            note(path, 'dropped');
            continue;
        }
        for (const key of ['next', 'parent']) {
            if (key in block && block[key] !== null && typeof block[key] !== 'string') {
                block[key] = null;
                note(path, key);
            }
        }
        if ('comment' in block && typeof block.comment !== 'string') {
            delete block.comment;
            note(path, 'comment');
        }
        for (const key of ['topLevel', 'shadow']) {
            if (key in block && typeof block[key] !== 'boolean') {
                block[key] = !!block[key];
                note(path, key);
            }
        }
        for (const key of ['x', 'y']) {
            if (key in block && !isFiniteNumber(block[key])) {
                block[key] = 0;
                note(path, key);
            }
        }
        if ('fields' in block && !isObject(block.fields)) {
            block.fields = {};
            note(path, 'fields');
        }
        if ('inputs' in block) {
            if (!isObject(block.inputs)) {
                block.inputs = {};
                note(path, 'inputs');
            } else {
                repairInputs(block.inputs, path, note);
            }
        }
        if ('mutation' in block) {
            const mutation = block.mutation;
            if (!isObject(mutation)) {
                delete block.mutation;
                note(path, 'mutation');
            } else {
                if ('tagName' in mutation && mutation.tagName !== 'mutation') {
                    mutation.tagName = 'mutation';
                    note(path, 'mutation');
                }
                if ('children' in mutation && !Array.isArray(mutation.children)) {
                    mutation.children = [];
                    note(path, 'mutation');
                }
                for (const key of ['proccode', 'argumentids']) {
                    if (key in mutation && typeof mutation[key] !== 'string') {
                        mutation[key] = mutation[key] === null || typeof mutation[key] === 'undefined' ? '' : String(mutation[key]);
                        note(path, 'mutation');
                    }
                }
                for (const key of ['warp', 'hasnext']) {
                    const v = mutation[key];
                    if (key in mutation && !(v === null || typeof v === 'boolean' || v === 'true' || v === 'false' || v === 'null')) {
                        mutation[key] = String(!!v);
                        note(path, 'mutation');
                    }
                }
            }
        }
    }
};

/**
 * 修一个积木的 inputs：每项是 [1|2|3, 积木 id 或紧凑积木 或 null, …]。
 * @param {object} inputs 积木的 inputs
 * @param {string} path 路径前缀
 * @param {function(string, string)} note 记一条修复
 */
const repairInputs = (inputs, path, note) => {
    for (const name of Object.keys(inputs)) {
        const input = inputs[name];
        if (!Array.isArray(input) || input.length === 0) {
            delete inputs[name];
            note(path, 'input');
            continue;
        }
        if (input[0] !== 1 && input[0] !== 2 && input[0] !== 3) {
            input[0] = input.length > 2 ? 3 : 1;
            note(path, 'input');
        }
        for (let i = 1; i < input.length; i++) {
            const item = input[i];
            if (item === null || typeof item === 'string') continue;
            if (Array.isArray(item)) {
                const fixed = repairPrimitive(item);
                if (fixed !== item) {
                    input[i] = fixed;
                    note(path, 'input');
                }
                continue;
            }
            input[i] = null;
            note(path, 'input');
        }
    }
};

/**
 * 修一份作品（或单个角色）的 JSON。就地改。
 * @param {object} json 作品 JSON（有 targets）或单个角色 JSON（isSprite）
 * @param {boolean} isSprite 按单个角色修
 * @returns {Array.<{path: string, fix: string}>} 修了哪些地方；空数组 = 一处都没动
 */
const repairProjectJSON = (json, isSprite) => {
    const repairs = [];
    if (!isObject(json)) return repairs;
    const note = (path, fix) => {
        repairs.push({path, fix});
    };
    if (isSprite) {
        // 单个角色当作 targets 里的第 1 个（不是舞台）
        repairTarget(json, 1, 'sprite', note);
        return repairs;
    }
    // sb2 作品（有 objName、没有 targets）不归这里管
    if (!Array.isArray(json.targets)) return repairs;
    if (!isObject(json.meta) || typeof json.meta.semver !== 'string' || !/^3\.[0-9]+\.[0-9]+$/.test(json.meta.semver)) {
        json.meta = Object.assign({}, isObject(json.meta) ? json.meta : {}, {semver: '3.0.0'});
        note('meta', 'semver');
    }
    if ('vm' in json.meta && (typeof json.meta.vm !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+($|-)/.test(json.meta.vm))) {
        delete json.meta.vm;
        note('meta', 'vm');
    }
    for (const key of ['agent', 'origin']) {
        if (key in json.meta && typeof json.meta[key] !== 'string') {
            delete json.meta[key];
            note('meta', key);
        }
    }
    const repairList = (targets, prefix) => {
        // 舞台必须排第一个；排错了就挪过来，一个都没有就补一个空舞台（不能把角色硬改成舞台）
        const stageAt = targets.findIndex(t => isObject(t) && t.isStage === true);
        if (stageAt > 0) {
            targets.unshift(targets.splice(stageAt, 1)[0]);
            note(prefix, 'stageOrder');
        } else if (stageAt < 0) {
            targets.unshift({isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {},
                comments: {}, currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 0});
            note(prefix, 'stage');
        }
        for (let i = targets.length - 1; i >= 0; i--) {
            // 舞台修不了也不能丢：换成空舞台
            if (!repairTarget(targets[i], i, `${prefix}[${i}]`, note)) {
                if (i === 0) {
                    targets[0] = {isStage: true, name: 'Stage', variables: {}, blocks: {}, currentCostume: 0, costumes: [], sounds: []};
                } else {
                    targets.splice(i, 1);
                }
            }
        }
        // 第二个舞台（isStage 写错的角色）改回角色已在 repairTarget 里做了
    };
    repairList(json.targets, 'targets');
    if (Array.isArray(json.scenes)) {
        json.scenes.forEach((scene, i) => {
            if (isObject(scene) && Array.isArray(scene.targets)) repairList(scene.targets, `scenes[${i}].targets`);
        });
    }
    return repairs;
};

module.exports = {
    repairProjectJSON,
    isScalar
};
