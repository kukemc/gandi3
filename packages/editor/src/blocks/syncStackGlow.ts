/**
 * 停放再取回的工作区，把「脚本运行中」的黄光和 VM 此刻的状态对齐。
 *
 * 工作区被切走时是停放进池子的（见 blocks/workspacePool），停放前它的监听器全部摘掉，
 * 所以停着的这段时间里 VM 发出的 SCRIPT_GLOW_OFF 它听不到。另外切换编辑角色时
 * runtime.setEditingTarget 会把上一帧的发光记录清空，不再为已经不在屏幕上的角色补发
 * SCRIPT_GLOW_OFF。于是：运行中切走一个角色，之后结束运行，再切回来，取回的工作区
 * 还带着离开时的黄光（反馈 GANDI-915）。
 *
 * 反过来，停着时才开始运行的脚本，取回时也可能没亮。所以取回或重新填好之后，按 VM
 * 当前的线程把这一页每串顶层脚本的黄光重新对一遍。判据和 runtime._collectGlows 一样：
 * 线程要求发光或是点击启动的，它所在的顶层脚本就该亮。
 */

import {getSettings} from '../settings';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export const executionGlowEnabled = (): boolean => getSettings().blockExecutionGlow !== false;

/** 只记 VM 发出的单块运行高亮，关掉时不影响搜索跳转自己的定位高亮。 */
export const executionBlockGlows = new WeakMap<object, Set<Any>>();

/** 清掉一个工作区上所有脚本和单块的运行发光。 */
export const clearExecutionGlows = (ws: Any): number => {
    if (!ws || typeof ws.getTopBlocks !== 'function') {
        return 0;
    }
    let changed = 0;
    for (const block of ws.getTopBlocks(false) as Any[]) {
        if (!block || !block.isGlowingStack_ || typeof block.setGlowStack !== 'function') {
            continue;
        }
        if (typeof block.getSvgRoot === 'function' && !block.getSvgRoot()) {
            block.isGlowingStack_ = false;
        } else {
            block.setGlowStack(false);
        }
        changed++;
    }
    const tracked = executionBlockGlows.get(ws);
    if (tracked) {
        executionBlockGlows.delete(ws);
        for (const block of tracked) {
            if (!block.isGlowingBlock_ || typeof block.setGlowBlock !== 'function') {
                continue;
            }
            if (typeof block.getSvgRoot === 'function' && !block.getSvgRoot()) {
                block.isGlowingBlock_ = false;
            } else {
                block.setGlowBlock(false);
            }
            changed++;
        }
    }
    return changed;
};

/** VM 此刻认为这个角色上哪些顶层脚本在运行（应当发光）。 */
export const glowingScriptsOf = (runtime: Any, target: Any): Set<string> => {
    const glowing = new Set<string>();
    if (!runtime || !target || !target.blocks) {
        return glowing;
    }
    const threads: Any[] = runtime.threads || [];
    for (const thread of threads) {
        if (!thread || thread.target !== target) {
            continue;
        }
        if (!thread.requestScriptGlowInFrame && !thread.stackClick) {
            continue;
        }
        let script = target.blocks.getTopLevelScript(thread.blockGlowInFrame);
        if (!script && runtime.flyoutBlocks) {
            script = runtime.flyoutBlocks.getTopLevelScript(thread.blockGlowInFrame);
        }
        if (script) {
            glowing.add(script);
        }
    }
    return glowing;
};

/**
 * 把工作区里每串顶层脚本的黄光调成 VM 此刻的样子。只动这一页上有的脚本。
 * @returns 改了几串。
 */
export const syncStackGlow = (ws: Any, runtime: Any, target: Any): number => {
    if (!ws || typeof ws.getTopBlocks !== 'function') {
        return 0;
    }
    if (!executionGlowEnabled()) {
        return clearExecutionGlows(ws);
    }
    const glowing = glowingScriptsOf(runtime, target);
    let changed = 0;
    for (const block of ws.getTopBlocks(false) as Any[]) {
        if (!block || typeof block.setGlowStack !== 'function') {
            continue;
        }
        const want = glowing.has(block.id);
        if (Boolean(block.isGlowingStack_) === want) {
            continue;
        }
        // 还没画出 SVG 的块没有可以挂滤镜的地方，跳过。
        if (typeof block.getSvgRoot === 'function' && !block.getSvgRoot()) {
            continue;
        }
        block.setGlowStack(want);
        changed++;
    }
    return changed;
};
