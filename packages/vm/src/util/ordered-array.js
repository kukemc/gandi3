/**
 * 克隆体表、执行序、targets 这类「次序有意义、元素不重复」的数组上的两个操作。
 *
 * 粒子特效一次建几十个克隆体、用完就删：新的总在末尾附近，要删的（最早建的）总在开头附近。
 * 原来的 indexOf 从头找、splice 搬整张表，几千个克隆体时每建 / 删一个就是几千次比较和搬动，
 * 而存对象的数组进了老生代以后，搬一格还要过一次写屏障（1800 项的 splice(1, 1) 要十几微秒）。
 */

/**
 * 从两头往中间找：要找的在开头或末尾附近时都只看几格。数组里不能有重复元素
 * （有重复时返回的不一定是第一个）。
 * @param {Array} array 要找的数组。
 * @param {*} value 要找的元素。
 * @returns {number} 下标；没有返回 -1。
 */
const indexOfFromEnds = function (array, value) {
    for (let i = 0, j = array.length - 1; i <= j; i++, j--) {
        if (array[i] === value) return i;
        if (array[j] === value) return j;
    }
    return -1;
};

/**
 * 删掉第 index 项，其余项保持原来的次序；效果和 array.splice(index, 1) 一样。
 * 删的位置靠前时把它前面那几项往后挪一格再 shift() —— V8 的 shift 是把数组头往后移，不搬元素 ——
 * 一次不到半微秒；删的位置靠后时 splice 本来就只搬后半段。
 * @param {Array} array 要改的数组（原地改）。
 * @param {number} index 要删的下标，必须在 [0, length) 里。
 */
const removeAt = function (array, index) {
    if (index < (array.length >> 1)) {
        for (let i = index; i > 0; i--) array[i] = array[i - 1];
        array.shift();
    } else {
        array.splice(index, 1);
    }
};

/**
 * 在第 index 项前面插入 value，效果和 array.splice(index, 0, value) 一样。
 * 插在末尾就是 push；插的位置靠前时 unshift 一格再把前面那几项往前挪 —— 只写 index 个槽，
 * splice 要把后面全部往后挪（存对象的老生代数组每挪一格还要过写屏障）。新克隆体插到本体前面、
 * 「移到最前面」走的都是这里。
 * @param {Array} array 要改的数组（原地改）。
 * @param {number} index 插入位置；和 splice 一样取整（小数截掉、NaN 当 0、负数从末尾数、超出夹到两端）。
 *     「前移 1.5 层」这种积木参数会让它是小数。
 * @param {*} value 要插入的元素。
 */
const insertAt = function (array, index, value) {
    const length = array.length;
    index = Math.trunc(index);
    if (index !== index) index = 0;
    if (index < 0) index = Math.max(length + index, 0);
    if (index >= length) {
        array.push(value);
    } else if (index < (length >> 1)) {
        array.unshift(value);
        for (let i = 0; i < index; i++) array[i] = array[i + 1];
        array[index] = value;
    } else {
        array.splice(index, 0, value);
    }
};

module.exports = {indexOfFromEnds, removeAt, insertAt};
