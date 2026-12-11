/**
 * 装载前的作品校验：scratch-parser 的「解包 → 解析 → 校验」三步，中间多一手媒体造型的遮盖。
 *
 * scratch-parser 的 schema 里造型的 dataFormat 是个枚举（png / svg / jpeg / jpg / bmp / gif），
 * md5ext 的后缀只许字母。视频造型（mp4 / webm）两条都过不了，整份作品会被拒收。schema 在
 * node_modules 里不能改，所以校验那一刻把这些造型的 dataFormat / md5ext 换成校验认的占位值，
 * 校验一结束（不管过没过）就原样放回去 —— 校验返回的就是传进去的那个对象，放回去以后后面读到的
 * 还是真值。
 *
 * 为什么不像 padEmptyCostumesInText 那样在外面改文本：sb3 是 zip，project.json 的解包和
 * JSON.parse 都发生在 scratch-parser 里面，外面只有解析完的对象出现的那一刻才插得进手。所以这里
 * 直接用它 lib 下的三步（和它自己的 index.js 是同一条流水线、同样的出错值），不走那个合在一起的入口。
 */

const unpack = require('../third-party/scratch-parser/lib/unpack');
const parse = require('../third-party/scratch-parser/lib/parse');
const validate = require('../third-party/scratch-parser/lib/validate');
const {MEDIA_VIDEO_FORMATS} = require('../util/media-costume');
const {repairProjectJSON} = require('./repair-project');
const {padEmptyCostumes} = require('./empty-costume');

/** 校验期间顶替视频后缀的值：schema 认它就行，不会写进任何地方 */
const MASK_FORMAT = 'png';

/**
 * 把一条造型记录遮成校验认的样子，记下怎么放回去。不是视频造型就不动。
 * @param {*} costume 作品 JSON 里的造型记录
 * @param {Array<function>} undo 放回去的动作，往里加
 */
const maskCostume = (costume, undo) => {
    if (!costume || typeof costume !== 'object' || typeof costume.dataFormat !== 'string') return;
    if (MEDIA_VIDEO_FORMATS.indexOf(costume.dataFormat.toLowerCase()) < 0) return;
    const dataFormat = costume.dataFormat;
    costume.dataFormat = MASK_FORMAT;
    undo.push(() => {
        costume.dataFormat = dataFormat;
    });
    // md5ext 只换后缀：md5 那一段不合法的照样该被校验拦下
    const md5ext = costume.md5ext;
    if (typeof md5ext !== 'string') return;
    const dot = md5ext.lastIndexOf('.');
    if (dot < 0 || MEDIA_VIDEO_FORMATS.indexOf(md5ext.slice(dot + 1).toLowerCase()) < 0) return;
    costume.md5ext = `${md5ext.slice(0, dot)}.${MASK_FORMAT}`;
    undo.push(() => {
        costume.md5ext = md5ext;
    });
};

/**
 * 校验之前：把作品 JSON 里所有视频造型遮成校验认的样子。就地改。
 * 返回的函数把它们原样放回去；一张视频造型都没有时什么都不改，放回去也是空操作。
 * @param {*} json 作品 JSON、单个角色的 JSON，或者 {targets} 这样的片段
 * @returns {function} 放回去
 */
const maskMediaCostumes = json => {
    const undo = [];
    const visit = target => {
        if (!target || typeof target !== 'object' || !Array.isArray(target.costumes)) return;
        target.costumes.forEach(costume => maskCostume(costume, undo));
    };
    if (json && typeof json === 'object') {
        // 作品的造型在 targets 里；.sprite3 就是一个 target，造型在它自己身上
        if (Array.isArray(json.targets)) json.targets.forEach(visit);
        else visit(json);
        if (Array.isArray(json.scenes)) {
            json.scenes.forEach(scene => {
                if (scene && Array.isArray(scene.targets)) scene.targets.forEach(visit);
            });
        }
    }
    return () => {
        while (undo.length) undo.pop()();
    };
};

/**
 * 校验一次（带视频造型的遮盖）。同步。
 * @param {object} json 解析好的作品 JSON
 * @param {boolean} isSprite 按单个角色校验
 * @returns {{error: *, validated: *}} 二选一
 */
const validateOnce = (json, isSprite) => {
    const unmask = maskMediaCostumes(json);
    let result = null;
    try {
        // 校验是同步的，回调在 validate 返回之前就调了；finally 保证过没过都放回去
        validate(Boolean(isSprite), json, (validateError, validated) => {
            result = validateError ? {error: validateError} : {validated};
        });
    } finally {
        unmask();
    }
    return result;
};

/**
 * 解包、解析、校验一份作品或角色。出错时 reject 的值和 scratch-parser 的一样（解包 / 解析是
 * 字符串，校验是 {validationError, sb3Errors, sb2Errors}）。
 *
 * 第一次校验不过时先自动修复（repair-project.js）再校验一次：一个变量的值是 null 这类问题不该让
 * 整份作品打不开。合法的作品第一次就过，不多走一遍修复。修了哪些地方在结果的第三项里。
 * @param {Buffer|ArrayBuffer|string} input sb2 / sb3 / sprite 的字节，或 JSON 字符串
 * @param {boolean} isSprite 按单个角色校验（true）还是按整份作品（false）
 * @returns {Promise<Array>} [校验过的 JSON 对象, zip（输入是 JSON 文本时为 null）, 修复记录（没修是空数组）]
 */
const validateProjectInput = (input, isSprite) => new Promise((resolve, reject) => {
    unpack(input, isSprite, (unpackError, unpacked) => {
        if (unpackError) return reject(unpackError);
        parse(unpacked[0], (parseError, json) => {
            if (parseError) return reject(parseError);
            try {
                const first = validateOnce(json, isSprite);
                if (!first.error) return resolve([first.validated, unpacked[1], []]);
                const repairs = repairProjectJSON(json, Boolean(isSprite));
                // 修复可能丢掉认不出的造型，空了要补占位造型，否则 minItems 照样拒收
                if (padEmptyCostumes(json)) repairs.push({path: isSprite ? 'sprite' : 'targets', fix: 'costumes'});
                if (repairs.length === 0) return reject(first.error);
                const second = validateOnce(json, isSprite);
                // 修完还过不了，报的是修复之后剩下的问题（更接近真正修不了的那处）
                if (second.error) return reject(second.error);
                resolve([second.validated, unpacked[1], repairs]);
            } catch (error) {
                reject(error);
            }
        });
    });
});

module.exports = {
    maskMediaCostumes,
    validateProjectInput
};
