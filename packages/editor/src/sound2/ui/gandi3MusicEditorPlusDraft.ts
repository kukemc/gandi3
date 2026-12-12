/*
 * SPDX-License-Identifier: MIT
 * Plus 标签切换会卸载组件；草稿和文件绑定存在这里，切回来能继续。
 */
export type PlusDraft = {json: string; fileId: string | null};

const drafts = new Map<string, PlusDraft>();
const skipCache = new Set<string>();

const keyOf = (targetId?: string | null): string => targetId || 'default';

export const loadPlusDraft = (targetId?: string | null): PlusDraft | undefined => {
    const key = keyOf(targetId);
    // 新建 Plus 后的第一次挂载：跳过缓存标记，从空白开始。
    skipCache.delete(key);
    return drafts.get(key);
};

export const savePlusDraft = (targetId: string | null | undefined, draft: PlusDraft): void => {
    drafts.set(keyOf(targetId), draft);
};

export const shouldSkipPlusCache = (targetId?: string | null): boolean => {
    const key = keyOf(targetId);
    if (!skipCache.has(key)) return false;
    skipCache.delete(key);
    return true;
};

export const resetPlusDraft = (targetId?: string | null): void => {
    const key = keyOf(targetId);
    drafts.delete(key);
    skipCache.add(key);
};
