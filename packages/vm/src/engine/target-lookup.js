/**
 * @fileoverview 按 id / drawable / 名字找角色的缓存（`runtime._lookup`）。
 *
 * 原来这几样都是从头扫 `runtime.targets`（克隆体也在里面）：场上几千个克隆体时，「碰到 敌人?」「移到 玩家」
 * 这类每帧每个克隆体都问一次的积木，名字一旦找不到（拼错、来自变量、角色在别的场景）就要把全部克隆体扫三遍；
 * 点舞台找被点的角色、按 id 找角色（监视器、拖动）也是从头扫。
 *
 * 缓存只记「谁在表里、什么次序」，凡是会变的条件（场景、是不是舞台）都在查的时候照原来的判据现判，
 * 所以结果和原来逐项相同。它跟着 `runtime._targets` 走：
 *   - `addTarget` 往末尾加一个：就地加上；
 *   - `disposeTarget` 删一个：id、drawable 表就地摘掉；名字名单里只记下「删了」（`dead`），查的时候跳过 ——
 *     就地从名单里摘要搬动，几千个同名克隆体一帧删几百个就又是平方级。删掉的攒多了整个重建一次；
 *   - 删掉的被滤掉（`_compactTargets`）：活着的次序不变，缓存跟到新表上；
 *   - 整张换表（`targets = …`）、外面绕过这两个方法直接 push / splice 了表、有角色改了名：作废，下次查的时候重建。
 *
 * 三张表的规矩不一样，因为能不能信「没找到」不一样：
 *   - 名字：`Sprite#name` 的设值器会让缓存作废，没找到就是真没有。这是最要紧的一张：名字找不到原来要扫三遍。
 *   - drawable、id：外面会直接写（协作把新角色的 id 换成远端那个；测试和扩展会直接给 drawableID 赋值），拦不住，
 *     所以命中要核对、没找到照原来扫一遍（扫到了就作废缓存）。这两样查不到的情形本来就少。
 *     id 和 drawable 在一个 VM 里是唯一的，所以核对通过的那个就是原来扫到的第一个。
 */

/**
 * 角色改过几次名（全局，所有 VM 共用一个数）。改名很少见，改一次整个缓存重建一次。
 * @type {number}
 */
let nameEpoch = 0;

/**
 * `Sprite#name` 被写了。
 */
const bumpNameEpoch = function () {
    nameEpoch++;
};

class TargetLookup {
    /**
     * @param {Array.<Target>} array `runtime._targets`（可能夹着删掉的）。
     * @param {Set.<Target>} dead 删掉了、还没滤掉的。
     */
    constructor (array, dead) {
        /**
         * 建的时候是哪张表、多长、最后一个是谁：外面绕过 addTarget / disposeTarget 直接 push / splice 过就对不上了。
         * 见 `matches`。
         */
        this.array = array;
        this.length = array.length;
        this.last = array.length === 0 ? null : array[array.length - 1];
        this.nameEpoch = nameEpoch;
        /**
         * id → 表里第一个是这个 id 的。
         * @type {Map<string, Target>}
         */
        this.ids = new Map();
        /**
         * drawableID → 表里第一个是这个 drawable 的。只收数字。
         * @type {Map<number, Target>}
         */
        this.drawables = new Map();
        /**
         * 角色名 → 表里所有是这个名字的（克隆体也在，舞台也在），按表里的次序。可能夹着 `dead` 里的。
         * @type {Map<string, Array.<Target>>}
         */
        this.names = new Map();
        /**
         * 表里的本体（不是克隆体的），按表里的次序：路径 / 短名的后备查找只看它们。本体删掉了就作废整个缓存
         * （删本体少见），所以这里没有死的。
         * @type {Array.<Target>}
         */
        this.originals = [];
        /**
         * 名字名单里删掉了、还没摘掉的。
         * @type {Set<Target>}
         */
        this.dead = new Set();
        /** 有没有重复的 id / drawable：有的话删掉排在前面那个时后面那个要顶上，只能重建。 */
        this.duplicateKeys = false;
        for (let i = 0; i < array.length; i++) {
            const target = array[i];
            if (dead.size !== 0 && dead.has(target)) continue;
            this.add(target);
        }
    }

    /**
     * 还能不能用：还是那张表、长度和最后一个都没变、没有角色改过名。
     * @param {Array.<Target>} array 现在的 `runtime._targets`。
     * @returns {boolean} 能用。
     */
    matches (array) {
        const length = array.length;
        return this.array === array && this.length === length &&
            this.last === (length === 0 ? null : array[length - 1]) && this.nameEpoch === nameEpoch;
    }

    /**
     * 表换成了滤掉删掉的那张（活着的次序不变）。名单里的死的也趁这时摘掉：换表本来就是一遍 O(表长)，
     * 不摘的话删掉的克隆体会被名单一直拿着。
     * @param {Array.<Target>} array 新表。
     */
    follow (array) {
        this.array = array;
        this.length = array.length;
        this.last = array.length === 0 ? null : array[array.length - 1];
        const dead = this.dead;
        if (dead.size === 0) return;
        for (const [name, list] of this.names) {
            let w = 0;
            for (let r = 0; r < list.length; r++) {
                const target = list[r];
                if (!dead.has(target)) list[w++] = target;
            }
            if (w === 0) {
                this.names.delete(name);
            } else {
                list.length = w;
            }
        }
        dead.clear();
    }

    /**
     * 表的末尾加了一个（调用方已经 push 进表了）。
     * @param {Target} target 新加的。
     */
    push (target) {
        this.add(target);
        this.length++;
        this.last = target;
    }

    /**
     * 记下一个。
     * @param {Target} target 角色。
     * @private
     */
    add (target) {
        const id = target.id;
        if (this.ids.has(id)) {
            this.duplicateKeys = true;
        } else {
            this.ids.set(id, target);
        }
        const drawableID = target.drawableID;
        if (typeof drawableID === 'number') {
            if (this.drawables.has(drawableID)) {
                this.duplicateKeys = true;
            } else {
                this.drawables.set(drawableID, target);
            }
        }
        const sprite = target.sprite;
        if (sprite) {
            const name = sprite.name;
            const list = this.names.get(name);
            if (list === undefined) {
                this.names.set(name, [target]);
            } else {
                list.push(target);
            }
        }
        if (target.isOriginal !== false) this.originals.push(target);
    }

    /**
     * 表里删掉了一个克隆体。
     * @param {Target} target 删掉的。
     * @param {*} drawableID 它删之前的 drawable（dispose 会把它清掉）。
     * @returns {boolean} 记好了；false 是不值得就地改（本体、有重复的键、死的攒多了），缓存要作废。
     */
    remove (target, drawableID) {
        if (target.isOriginal !== false || this.duplicateKeys) return false;
        // 死的超过活的一半就重建：名单里跳过死的不能比原来扫表还慢
        if (this.dead.size > 64 && this.dead.size > (this.ids.size >> 1)) return false;
        // 不是它（id 被外面改过）就不动：留下的那一项查的时候核对 id 对不上，会退回去扫
        if (this.ids.get(target.id) === target) this.ids.delete(target.id);
        if (typeof drawableID === 'number' && this.drawables.get(drawableID) === target) this.drawables.delete(drawableID);
        this.dead.add(target);
        return true;
    }

    /**
     * 这个名字的第一个过得了 `accept` 的（按表的次序，跳过删掉的）。
     * @param {string} name 角色名。
     * @param {?string} sceneId 只认这个场景的（和跨场景角色）；null 不限。
     * @param {string} sharedSceneId 跨场景角色的 sceneId。
     * @returns {Target|undefined} 找到的。
     */
    firstNamed (name, sceneId, sharedSceneId) {
        const list = this.names.get(name);
        if (list === undefined) return undefined;
        const dead = this.dead.size === 0 ? null : this.dead;
        for (let i = 0; i < list.length; i++) {
            const target = list[i];
            if (target.isStage) continue;
            if (sceneId !== null && target.sceneId !== sceneId && target.sceneId !== sharedSceneId) continue;
            if (dead !== null && dead.has(target)) continue;
            return target;
        }
        return undefined;
    }
}

module.exports = {TargetLookup, bumpNameEpoch};
