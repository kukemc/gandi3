/**
 * @fileoverview UID generator, from Blockly.
 */

/**
 * Legal characters for the unique ID.
 * Should be all on a US keyboard.  No XML special characters or control codes.
 * Removed $ due to issue 251.
 * @private
 */
const soup_ = '!#%()*+,-./:;=?@[]^_`{|}~' +
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Generate a unique ID, from Blockly.  This should be globally unique.
 * 87 characters ^ 20 length > 128 bits (better than a UUID).
 * @return {string} A globally unique ID string.
 */
const soupLength_ = soup_.length;
const soupCodes_ = new Uint8Array(soupLength_);
for (let i = 0; i < soupLength_; i++) soupCodes_[i] = soup_.charCodeAt(i);

const uid = function () {
    // 每个克隆体都要一个 id。原来逐字 `+=` 拼出一条 20 层的串链（cons string），第一次拿去当 Map 的键还要
    // 再拍平一次；一次 fromCharCode 直接得到一条扁平串，生成加第一次查表快三倍（node 实测 0.8 µs → 0.25 µs）。
    // 取随机数的次数和顺序没变（参数按书写顺序求值），charAt(x) 与 codes[x | 0] 取的是同一个字，
    // 固定种子下生成的 id 与原来逐字相同。
    // 每次都经 Math.random 调（不先取出来）：测试会在模块装载之后换掉它
    const c = soupCodes_;
    const n = soupLength_;
    return String.fromCharCode(
        c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0],
        c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0],
        c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0],
        c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0],
        c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0], c[(Math.random() * n) | 0]
    );
};

module.exports = uid;
