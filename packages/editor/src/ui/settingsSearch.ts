import {useLayoutEffect, useState} from 'react';
import {matchQuery, tokenize} from '@/search/match';

/**
 * 设置的全局搜索：搜索时右边把所有分节叠在一起，按行（名字、说明）筛。
 *
 * 不维护一张「设置项清单」：设置页是各处拼起来的（插件选项、快捷键、CLI 页……），清单一定会漏。
 * 直接在画出来的 DOM 上筛 —— 每一行是 .settings-row（插件列表是 .plugin-row），名字和说明就在里面。
 * 分组标题（.settings-group）下面一行都没剩就藏掉，分节（[data-settings-section]）也一样。
 * 匹配用全局搜索那一套（search/match），拼音全拼、首字母都认。
 */

const ROWS = '.settings-row, .plugin-row';
const LABEL = '.settings-label, .settings-row-label, .plugin-row-name';
// 快捷键页的键位按钮也算说明：搜「F3」要能找到「F3 + E」这些组合键，不只是名字里带 F3 的那一条
const HINT = '.settings-hint, .settings-row-hint, .plugin-row-desc, .keymap-combo';

const textOf = (row: Element, selector: string): string =>
    [...row.querySelectorAll(selector)].map(e => e.textContent ?? '').join(' ').trim();

/** 行的名字：有专门的标签元素就用它，不然整行的字（不含说明）。 */
const labelOf = (row: Element): string => {
    const label = textOf(row, LABEL);
    return label || (row.textContent ?? '').trim();
};

export const applySettingsSearch = (pane: HTMLElement, query: string): Record<string, number> => {
    const words = tokenize(query);
    const searching = words.length > 0;
    if (searching) {
        pane.dataset.searching = '1';
    } else {
        delete pane.dataset.searching;
    }
    const counts: Record<string, number> = {};
    const sections = [...pane.querySelectorAll<HTMLElement>('[data-settings-section]')];
    for (const section of sections) {
        let visible = 0;
        // 分组标题和它下面的行：按文档顺序走，遇到标题就开一组
        let group: HTMLElement | null = null;
        let groupRows: HTMLElement[] = [];
        let groupVisible = false;
        const close = (): void => {
            if (group) group.hidden = searching && !groupVisible;
            // 搜索时给每组剩余的可见 .settings-row 标出首尾，避免被 [hidden] 隔断导致圆角丢失（#583）
            for (let i = 0; i < groupRows.length; i++) {
                const row = groupRows[i];
                if (searching && i === 0) row.dataset.searchFirst = '1';
                else delete row.dataset.searchFirst;
                if (searching && i === groupRows.length - 1) row.dataset.searchLast = '1';
                else delete row.dataset.searchLast;
            }
            groupRows = [];
            groupVisible = false;
        };
        for (const el of section.querySelectorAll<HTMLElement>(`.settings-group, ${ROWS}`)) {
            if (el.classList.contains('settings-group')) {
                close();
                group = el;
                continue;
            }
            // 行里套着的行（少见）按外层算
            if (el.parentElement?.closest(ROWS)) continue;
            const hit = !searching || Boolean(matchQuery(words, labelOf(el), [{text: textOf(el, HINT), score: 1}]));
            el.hidden = !hit;
            if (!hit) {
                delete el.dataset.searchFirst;
                delete el.dataset.searchLast;
            } else {
                visible++;
                groupVisible = true;
                if (el.classList.contains('settings-row')) {
                    groupRows.push(el);
                }
            }
        }
        close();
        // 一行都没有的分节（关于页、比例卡片……）搜索时整个藏掉
        section.hidden = searching && visible === 0;
        // 搜索时不是行的内容（卡片、按钮条、说明段落）不参与，藏掉免得混在结果里
        for (const extra of section.querySelectorAll<HTMLElement>('[data-settings-extra]')) {
            extra.hidden = searching;
        }
        counts[section.dataset.settingsSection ?? ''] = visible;
    }
    return counts;
};

/**
 * 在设置面板上按 query 筛。返回每个分节剩几行（左栏写数字用）。
 * 面板里的内容会自己变（插件装好、快捷键录完），所以盯着 DOM 的变化重筛。
 */
export const useSettingsSearch = (pane: HTMLElement | null, query: string): Record<string, number> => {
    const [counts, setCounts] = useState<Record<string, number>>({});
    useLayoutEffect(() => {
        if (!pane) return undefined;
        let frame = 0;
        const run = (): void => {
            frame = 0;
            const next = applySettingsSearch(pane, query);
            setCounts(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        };
        run();
        if (!query.trim()) return undefined;
        const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(run); });
        observer.observe(pane, {childList: true, subtree: true, characterData: true});
        return () => {
            observer.disconnect();
            if (frame) cancelAnimationFrame(frame);
        };
    }, [pane, query]);
    return counts;
};
