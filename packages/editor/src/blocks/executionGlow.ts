/**
 * 积木运行效果的开关（反馈 GANDI-945）。
 *
 * 关掉时立刻清掉所有工作区（包括停放着的）上的运行发光，重新打开时按 VM 此刻的线程
 * 把正在显示的工作区补回来。调试面板自己的热度和运行位置另有开关，不归这里管。
 */
import {onSettingsChanged} from '../settings';
import {
    clearExecutionGlows, executionBlockGlows, executionGlowEnabled, syncStackGlow
} from './syncStackGlow';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export type ExecutionGlowEvent = 'SCRIPT_GLOW_ON' | 'SCRIPT_GLOW_OFF' | 'BLOCK_GLOW_ON' | 'BLOCK_GLOW_OFF';

/** 把编辑器的设置交给编辑器自己的运行时。播放器等其他运行时保持默认。 */
export const bindExecutionGlowRuntime = (runtime: Any): (() => void) => {
    const apply = (): void => {
        runtime?.setExecutionGlowEnabled?.(executionGlowEnabled());
    };
    apply();
    return onSettingsChanged(apply);
};

interface Registration {
    ws: Any;
    current: () => Any;
    runtime: Any;
    target: () => Any;
}

const libraries = new Set<Any>();
const active = new Set<Registration>();
let installed = false;

const install = (): void => {
    if (installed) {
        return;
    }
    installed = true;
    let last = executionGlowEnabled();
    onSettingsChanged(() => {
        const enabled = executionGlowEnabled();
        if (enabled === last) {
            return;
        }
        last = enabled;
        if (!enabled) {
            // Blockly 记着所有还没销毁的工作区，停放进池子的也在里面。
            const all = new Set<Any>();
            for (const blockly of libraries) {
                for (const ws of (blockly?.Workspace?.getAll?.() ?? []) as Any[]) {
                    all.add(ws);
                }
            }
            for (const entry of active) {
                all.add(entry.ws);
            }
            for (const ws of all) {
                try {
                    clearExecutionGlows(ws);
                } catch (err) {
                    console.warn('[blocks] 清除积木运行效果失败', err);
                }
            }
        } else {
            for (const entry of active) {
                if (entry.current() === entry.ws) {
                    const target = entry.target();
                    if (target) {
                        syncStackGlow(entry.ws, entry.runtime, target);
                    }
                }
            }
        }
    });
};

/** 登记一个正在显示的工作区；面板收摊时取消登记，停放的工作区仍由 Blockly 找到。 */
export const registerExecutionGlowWorkspace = (
    blockly: Any,
    ws: Any,
    current: () => Any,
    runtime: Any,
    target: () => Any
): (() => void) => {
    install();
    if (blockly) {
        libraries.add(blockly);
    }
    if (!executionGlowEnabled()) {
        clearExecutionGlows(ws);
    }
    const entry: Registration = {ws, current, runtime, target};
    active.add(entry);
    return () => {
        active.delete(entry);
    };
};

const track = (ws: Any, block: Any): void => {
    let tracked = executionBlockGlows.get(ws);
    if (!tracked) {
        tracked = new Set();
        executionBlockGlows.set(ws, tracked);
    }
    tracked.add(block);
};

/** VM 的一次发光通知落到一个工作区上。重复的通知不再碰 DOM。 */
export const applyExecutionGlowEvent = (
    ws: Any,
    event: ExecutionGlowEvent,
    data: {id: string} | null | undefined
): void => {
    if (!executionGlowEnabled() || !ws || !data?.id) {
        return;
    }
    const block = ws.getBlockById(data.id);
    if (!block) {
        return;
    }
    const on = event === 'SCRIPT_GLOW_ON' || event === 'BLOCK_GLOW_ON';
    if (event === 'SCRIPT_GLOW_ON' || event === 'SCRIPT_GLOW_OFF') {
        const svg = typeof block.getSvgRoot === 'function' ? block.getSvgRoot() : null;
        if (svg && typeof svg.hasAttribute === 'function' &&
            Boolean(block.isGlowingStack_) === on && svg.hasAttribute('filter') === on) {
            return;
        }
        ws.glowStack(data.id, on);
        return;
    }
    if (typeof block.isGlowingBlock_ !== 'undefined' && Boolean(block.isGlowingBlock_) === on) {
        if (on) {
            track(ws, block);
        }
        return;
    }
    ws.glowBlock(data.id, on);
    if (on) {
        track(ws, block);
    } else {
        executionBlockGlows.get(ws)?.delete(block);
    }
};
