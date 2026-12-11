/**
 * 补帧：脚本按作品帧率跑，画面按屏幕刷新率重画，中间那些帧把角色画在「帧初」和
 * 「脚本算完的当前值」之间。
 *
 * 三件事值得先知道：
 *
 * 1. **补的是已知的两点，不是预测。** 所以画面比逻辑慢最多一帧 —— 这是插值的固有代价。
 * 2. **每个角色自己说了算。** `target.interpolationData` 为 null 就是这个角色不补；
 *    `target.interpolationMode` 是作者的意思：`auto` 按下面那套启发式猜，`on` 一直补，
 *    `off` 永不补。
 * 3. **快照对象是复用的。** 每帧给上千个克隆体各新建一个对象，是这条路径上最大的垃圾来源。
 */

/**
 * 能补的特效，以及「变化多大就当成瞬变、不补」的阈值。
 *
 * 原版只补虚像，于是亮度、颜色做渐变时照样一跳一跳。阈值大致取各自量级的一半。
 *
 * 颜色这一项要说清楚：VM 里存的是**没有回绕**的原始值，回绕只发生在着色器
 * （`(x / 200) % 1`）。所以线性插值本身是对的 —— 195 → 205 就该平滑转过去；
 * 只有作者自己写「将颜色特效设定为 0」（从 199 跳回 0）才该判成瞬变，而那正好被阈值挡住。
 * @type {Object.<string, number>}
 */
const EFFECT_THRESHOLDS = {
    color: 50,
    brightness: 50,
    ghost: 25,
    fisheye: 50,
    whirl: 180,
    pixelate: 25,
    mosaic: 25
};

const EFFECT_NAMES = Object.keys(EFFECT_THRESHOLDS);

/*
 * 上一帧到底动过什么，按位记在快照的 touched 上。
 *
 * 下一帧开头要把 drawable 拨回角色的真实状态，不然补出来的偏移会一直累加。但「拨回去」
 * 只对真动过的那几项有意义：静止的克隆体不该每帧白白写七个 uniform。
 */
const TOUCH_POSITION = 1 << 0;
const TOUCH_DIRSCALE = 1 << 1;
const EFFECT_BIT_OFFSET = 2;

/**
 * 多远的位移算「瞬移」而不是「在走」。
 *
 * 只跟角色的尺寸有关，所以每一步算一次存进快照就够 —— 原先是每个动画帧调一次
 * `getAABB()`，120 Hz 下白算三倍。
 * @param {Drawable} drawable 角色的 drawable
 * @return {number} 舞台格
 */
const toleranceOf = drawable => {
    // getAABB 比 getBounds 粗，但快得多，而这里只是要一个量级。
    // 结果放进同一个矩形（第一次由渲染器建，之后一直复用）：原来每一步给每个补帧的角色新建一个 Rectangle，
    // 几千个克隆体就是每步几千个垃圾对象。读完宽高就不再用它。
    const bounds = drawable.getAABB(scratchRect);
    if (scratchRect === undefined) scratchRect = bounds;
    return Math.min(240, Math.max(50, 1.5 * (bounds.width + bounds.height)));
};

/**
 * toleranceOf 复用的矩形；渲染器的 Rectangle，第一次调用时拿到。
 *
 * 没有按（造型, 大小）缓存容差：包围盒还取决于 drawable 自己的方向、缩放、皮肤，扩展能绕过角色直接改它们，
 * 按角色的值做键会和原来读 drawable 的结果对不上。这里算出来的 transform 画这一帧时本来也要算，不算白花。
 */
let scratchRect;

/**
 * 补出来的位置交给渲染器用的暂存数组：渲染器当场把两个数抄走（Drawable.updatePosition），不留引用，
 * 和 rendered-target.js 顶上那几个是同一个道理。原来每个动画帧给每个在动的角色新建一个 [x, y]。
 */
const scratchPosition = [0, 0];

/**
 * Prepare the targets of a runtime for interpolation.
 * @param {Runtime} runtime The Runtime with targets to prepare for interpolation.
 */
const setupInitialState = runtime => {
    const renderer = runtime.renderer;
    /*
     * 这一步能补的角色收成一张表，interpolate() 按表走。
     *
     * 原先它每个动画帧都遍历全部 target：1000 个克隆体 × 120 Hz 是每秒 12 万次空转，
     * 而其中绝大多数在第一句就被 continue 掉了。
     */
    const list = runtime._interpolationTargets || (runtime._interpolationTargets = []);
    list.length = 0;

    for (const target of runtime.targets) {
        /*
         * 休眠场景的 target 留在 runtime.targets 里但没有 drawable。既不能给它建插值状态
         * （interpolate() 会拿 drawableID === null 去问渲染器），也不能只是跳过 —— 上一帧
         * 留下的那份还在，场景在后台继续跑把位置改了，下一个动画帧就会去 getAABB 一个
         * undefined。所以先清掉再跳过。
         */
        if (!target.renderer) {
            target.interpolationData = null;
            continue;
        }
        // 方向和缩放只在用得着时才算（拨回上一帧补过的方向 / 缩放，或者给要补的角色拍快照）：
        // 隐藏的、不补的克隆体原来每一步也都算一遍。算出来的是同一个暂存对象，下面两处读到的值一样
        let directionAndScale = null;
        const data = target.interpolationData;
        const drawableID = target.drawableID;

        // 上一帧补出来的偏移拨回去，只拨真动过的那几项
        if (renderer && data && data.touched) {
            if (data.touched & TOUCH_POSITION) {
                // 渲染器当场抄走两个数，不必复制一份
                renderer.updateDrawablePosition(drawableID, target._visPosition());
            }
            if (data.touched & TOUCH_DIRSCALE) {
                directionAndScale = target._getRenderedDirectionAndScale();
                renderer.updateDrawableDirectionScale(
                    drawableID, directionAndScale.direction, directionAndScale.scale);
            }
            for (let i = 0; i < EFFECT_NAMES.length; i++) {
                if (data.touched & (1 << (i + EFFECT_BIT_OFFSET))) {
                    const name = EFFECT_NAMES[i];
                    renderer.updateDrawableEffect(drawableID, name, target._visEffect(name));
                }
            }
        }

        if (!target.visible || target.isStage || target.interpolationMode === 'off') {
            target.interpolationData = null;
            continue;
        }

        const drawable = renderer && renderer._allDrawables[drawableID];
        if (!drawable) {
            target.interpolationData = null;
            continue;
        }

        /*
         * 快照就地改，不新建对象。
         *
         * 大小存两个数，不存 directionAndScale.scale —— 那是 rendered-target 里那个
         * 全局复用的暂存数组（见该文件顶部的说明：渲染器立刻读走、没人长期持有）。
         * 存引用的话，下一个 target 调一次就把它覆盖了；到了 interpolate() 里，
         * 「帧初的大小」和「现在的大小」会是同一个对象，两者永远相等，大小这一项
         * 等于完全没补。
         */
        if (directionAndScale === null) directionAndScale = target._getRenderedDirectionAndScale();
        const next = data || (target.interpolationData = {effects: {}});
        next.x = target.x;
        next.y = target.y;
        next.direction = directionAndScale.direction;
        next.scaleX = directionAndScale.scale[0];
        next.scaleY = directionAndScale.scale[1];
        next.costume = target.currentCostume;
        /*
         * 作者定的容差：0 表示「再大的位移也补」，不是「一点也不补」。
         *
         * 这个数回答的是「多远算瞬移」，把它设成 0 的意思只能是「没有什么算瞬移」。
         */
        const own = target.interpolationTolerance;
        next.tolerance = typeof own === 'number' ?
            (own > 0 ? own : Infinity) :
            toleranceOf(drawable);
        next.always = target.interpolationMode === 'on';
        next.touched = 0;
        for (const name of EFFECT_NAMES) {
            next.effects[name] = target.effects[name] || 0;
        }
        list.push(target);
    }
};

/**
 * 把这个角色的帧初快照对齐到它此刻的状态 —— 起点等于终点，这一帧就没东西可补了。
 *
 * 「瞬移到 x y」「我的 [ ] 本帧不插值」都走这里。角色不在补帧里（隐藏、模式为 off、
 * 总闸关着）时什么都不做。
 * @param {RenderedTarget} target 角色
 * @param {string} [what] 'all' | 'position' | 'direction' | 'size' | 'effects'
 */
const snapToCurrent = (target, what = 'all') => {
    const data = target.interpolationData;
    if (!data) {
        return;
    }
    const all = what === 'all';
    if (all || what === 'position') {
        data.x = target.x;
        data.y = target.y;
    }
    if (all || what === 'direction' || what === 'size') {
        const directionAndScale = target._getRenderedDirectionAndScale();
        if (all || what === 'direction') {
            data.direction = directionAndScale.direction;
        }
        if (all || what === 'size') {
            data.scaleX = directionAndScale.scale[0];
            data.scaleY = directionAndScale.scale[1];
        }
    }
    if (all || what === 'effects') {
        for (const name of EFFECT_NAMES) {
            data.effects[name] = target.effects[name] || 0;
        }
    }
};

/**
 * Interpolate the position of targets.
 * @param {Runtime} runtime The Runtime with targets to interpolate.
 * @param {number} time Relative time in the frame in [0-1].
 */
const interpolate = (runtime, time) => {
    const renderer = runtime.renderer;
    if (!renderer) {
        return;
    }

    const list = runtime._interpolationTargets || runtime.targets;
    for (const target of list) {
        // interpolationData is the initial state at the start of the frame (time 0)
        // the state on the target itself is the state at the end of the frame (time 1)
        const interpolationData = target.interpolationData;
        if (!interpolationData) {
            continue;
        }

        // Don't waste time interpolating sprites that are hidden.
        if (!target.visible) {
            continue;
        }

        const drawableID = target.drawableID;
        // 克隆体可能在这一步之后、这个动画帧之前被删掉，那它已经不在渲染器里了
        const drawable = renderer._allDrawables[drawableID];
        if (!drawable) {
            continue;
        }

        // 作者说了「一直补」：下面那些「这多半是瞬移吧」的猜测整组跳过
        const always = interpolationData.always;

        // Position interpolation.
        const xDistance = target.x - interpolationData.x;
        const yDistance = target.y - interpolationData.y;
        const absoluteXDistance = Math.abs(xDistance);
        const absoluteYDistance = Math.abs(yDistance);
        if (absoluteXDistance > 0.1 || absoluteYDistance > 0.1) {
            // Large movements are likely intended to be instantaneous.
            const distance = Math.sqrt((absoluteXDistance ** 2) + (absoluteYDistance ** 2));
            if (always || distance < interpolationData.tolerance) {
                // 动画属性轨道的偏移叠在画面上，补帧补的是坐标那一段
                const vis = target._animVis;
                scratchPosition[0] = interpolationData.x + (xDistance * time) + (vis ? vis.ox : 0);
                scratchPosition[1] = interpolationData.y + (yDistance * time) + (vis ? vis.oy : 0);
                renderer.updateDrawablePosition(drawableID, scratchPosition);
                interpolationData.touched |= TOUCH_POSITION;
            }
        }

        // Effect interpolation.
        for (let i = 0; i < EFFECT_NAMES.length; i++) {
            const name = EFFECT_NAMES[i];
            const start = interpolationData.effects[name];
            const change = (target.effects[name] || 0) - start;
            if (change === 0) {
                continue;
            }
            // Large changes are likely intended to be instantaneous.
            if (!always && Math.abs(change) >= EFFECT_THRESHOLDS[name]) {
                continue;
            }
            const extra = target._animVis && target._animVis.fx[name] ? target._animVis.fx[name] : 0;
            renderer.updateDrawableEffect(drawableID, name, start + (change * time) + extra);
            interpolationData.touched |= 1 << (i + EFFECT_BIT_OFFSET);
        }

        // Interpolate scale and direction.
        const costumeUnchanged = interpolationData.costume === target.currentCostume;
        if (costumeUnchanged) {
            let {direction, scale} = target._getRenderedDirectionAndScale();
            let updateDrawableDirectionScale = false;

            // Interpolate direction.
            if (direction !== interpolationData.direction) {
                // Perfect 90 degree angles should not be interpolated.
                // eg. the foreground tile clones in https://scratch.mit.edu/projects/60917032/
                if (always || direction % 90 !== 0 || interpolationData.direction % 90 !== 0) {
                    const currentRadians = direction * Math.PI / 180;
                    const startingRadians = interpolationData.direction * Math.PI / 180;
                    direction = Math.atan2(
                        (Math.sin(currentRadians) * time) + (Math.sin(startingRadians) * (1 - time)),
                        (Math.cos(currentRadians) * time) + (Math.cos(startingRadians) * (1 - time))
                    ) * 180 / Math.PI;
                    updateDrawableDirectionScale = true;
                }
            }

            // Interpolate scale.
            const startingScaleX = interpolationData.scaleX;
            const startingScaleY = interpolationData.scaleY;
            if (scale[0] !== startingScaleX || scale[1] !== startingScaleY) {
                // Do not interpolate size when the sign of either scale differs.
                if (
                    Math.sign(scale[0]) === Math.sign(startingScaleX) &&
                    Math.sign(scale[1]) === Math.sign(startingScaleY)
                ) {
                    const changeX = scale[0] - startingScaleX;
                    const changeY = scale[1] - startingScaleY;
                    const absoluteChangeX = Math.abs(changeX);
                    const absoluteChangeY = Math.abs(changeY);
                    // Large changes are likely intended to be instantaneous.
                    if (always || (absoluteChangeX < 100 && absoluteChangeY < 100)) {
                        scale[0] = startingScaleX + (changeX * time);
                        scale[1] = startingScaleY + (changeY * time);
                        updateDrawableDirectionScale = true;
                    }
                }
            }

            if (updateDrawableDirectionScale) {
                renderer.updateDrawableDirectionScale(drawableID, direction, scale);
                interpolationData.touched |= TOUCH_DIRSCALE;
            }
        }
    }
};

module.exports = {
    setupInitialState,
    interpolate,
    snapToCurrent,
    EFFECT_NAMES,
    EFFECT_THRESHOLDS
};
