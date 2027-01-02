/** 角色实例详情里的 JSON：默认收起，展开后可在树和多行格式化文本之间切换。 */
import React, {useId, useMemo, useState} from 'react';
import {t} from '@/i18n';
import {
    canExpandSpriteValue, formatSpriteJson, parseSpriteJson, spriteJsonRows,
    SPRITE_JSON_MAX_ROWS, SPRITE_JSON_PAGE, SPRITE_JSON_ROWS
} from '../spriteJson';
import './spriteJson.css';

const SpriteJsonPanel: React.FC<{id: string; value: unknown; list: boolean}> = ({id, value, list}) => {
    const [mode, setMode] = useState<'tree' | 'formatted'>('tree');
    const [toggles, setToggles] = useState<ReadonlyMap<string, boolean>>(() => new Map());
    const [pages, setPages] = useState<ReadonlyMap<string, number>>(() => new Map());
    const [maxRows, setMaxRows] = useState(SPRITE_JSON_ROWS);
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

    const parsed = useMemo(() => (typeof value === 'string' ? parseSpriteJson(value) : null), [value]);
    const data = typeof value === 'string' ? parsed : value;
    const root = {value: data, list};

    // 运行中的对象会原地修改，父组件每次刷新时重新读取当前可见的部分。
    const tree = mode === 'tree' ? spriteJsonRows(root, {toggles, pages, maxRows}) : null;
    const formatted = mode === 'formatted' ? formatSpriteJson(root) : null;

    const copy = async (): Promise<void> => {
        try {
            const out = formatted ?? formatSpriteJson(root);
            const text = out.truncated && typeof value === 'string' ? value : out.truncated ? null : out.text;
            if (text === null) {
                setCopyState('failed');
                return;
            }
            await navigator.clipboard.writeText(text);
            setCopyState('copied');
        } catch {
            setCopyState('failed');
        }
    };

    const formattedTruncated = formatted?.truncated ?? false;
    return (
        <div className="gdp2-sjson" id={id}>
            <div className="gdp2-sjson-bar">
                <button type="button" className={mode === 'tree' ? 'is-on' : ''} aria-pressed={mode === 'tree'} onClick={() => setMode('tree')}>{t('树')}</button>
                <button type="button" className={mode === 'formatted' ? 'is-on' : ''} aria-pressed={mode === 'formatted'} onClick={() => setMode('formatted')}>{t('格式化 JSON')}</button>
                <span className="gdp2-sjson-spacer" />
                <button
                    type="button"
                    onClick={() => void copy()}
                    disabled={formattedTruncated && typeof value !== 'string'}
                >
                    {copyState === 'copied' ? t('已复制') : t('复制 JSON')}
                </button>
            </div>
            {copyState === 'failed' ? <div className="gdp2-sjson-note" role="status">{t('复制失败')}</div> : null}
            {tree ? (
                <div className="gdp2-sjson-body">
                    {tree.rows.map(row => {
                        const pad = {paddingLeft: 'calc(' + (row.depth * 14 + 6) + 'px * var(--g-ui, 1))'};
                        if (row.kind === 'more') {
                            return (
                                <div key={row.id} className="gdp2-sjson-row is-note" style={pad}>
                                    {row.limited ? t('内容过多，其余内容未显示') : (
                                        <button
                                            type="button"
                                            className="gdp2-sjson-more"
                                            onClick={() => {
                                                const parent = row.parent as string;
                                                setPages(prev => {
                                                    const next = new Map(prev);
                                                    next.set(parent, (prev.get(parent) ?? SPRITE_JSON_PAGE) + SPRITE_JSON_PAGE);
                                                    return next;
                                                });
                                            }}
                                        >
                                            {t('再显示 {n} 项', {n: Math.min(SPRITE_JSON_PAGE, row.remaining ?? 0).toLocaleString()})}
                                            <span className="gdp2-sjson-dim">（{t('还有 {n} 项', {n: (row.remaining ?? 0).toLocaleString() + (row.more ? '+' : '')})}）</span>
                                        </button>
                                    )}
                                </div>
                            );
                        }
                        const branch = row.type === 'array' || row.type === 'object';
                        const summary = branch && row.text === ''
                            ? (row.type === 'array'
                                ? '[ ' + t('{n} 项', {n: (row.count ?? 0).toLocaleString() + (row.more ? '+' : '')}) + ' ]'
                                : '{ ' + t('{n} 个键', {n: (row.count ?? 0).toLocaleString() + (row.more ? '+' : '')}) + ' }')
                            : row.type === 'cycle' ? t('循环引用') : row.text;
                        const body = (
                            <>
                                <span className="gdp2-sjson-chev" aria-hidden="true">{row.expandable ? (row.open ? '▾' : '▸') : ''}</span>
                                <span className={'gdp2-sjson-key' + (row.index ? ' is-index' : '')}>{row.label}</span>
                                <span className="gdp2-sjson-dim">:</span>
                                <span className={'gdp2-sjson-val is-' + row.type}>{summary}</span>
                                {row.limited ? <span className="gdp2-sjson-dim">{t('嵌套过深')}</span> : null}
                            </>
                        );
                        return row.expandable ? (
                            <button
                                type="button"
                                key={row.id}
                                className="gdp2-sjson-row is-branch"
                                style={pad}
                                aria-expanded={!!row.open}
                                onClick={() => setToggles(prev => {
                                    const next = new Map(prev);
                                    next.set(row.id, !row.open);
                                    return next;
                                })}
                            >{body}</button>
                        ) : <div key={row.id} className="gdp2-sjson-row" style={pad}>{body}</div>;
                    })}
                    {tree.truncated ? (
                        <div className="gdp2-sjson-note">
                            {t('内容较多，已显示前 {n} 行', {n: maxRows.toLocaleString()})}
                            {maxRows < SPRITE_JSON_MAX_ROWS ? (
                                <button type="button" className="gdp2-sjson-more" onClick={() => setMaxRows(n => Math.min(n + SPRITE_JSON_ROWS, SPRITE_JSON_MAX_ROWS))}>
                                    {t('显示更多内容')}
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : (
                <div className="gdp2-sjson-body">
                    <pre className="gdp2-sjson-pre">{formatted?.text}</pre>
                    {formattedTruncated ? <div className="gdp2-sjson-note">{t('内容过多，其余内容未显示')}</div> : null}
                </div>
            )}
        </div>
    );
};

interface Props {
    target: object;
    label: string;
    value: unknown;
    list?: boolean;
    children: React.ReactNode;
}

const SpriteJsonField: React.FC<Props> = ({target, label, value, list = false, children}) => {
    const [open, setOpen] = useState(false);
    const [previousTarget, setPreviousTarget] = useState(target);
    if (previousTarget !== target) {
        setPreviousTarget(target);
        setOpen(false);
    }
    const id = useId();
    // 字符串只在内容变化时重新检测；对象可能原地增删属性，每次刷新都看一眼。
    const stringExpandable = useMemo(
        () => (typeof value === 'string' ? canExpandSpriteValue(value) : false),
        [value]
    );
    const expandable = (typeof value === 'string' ? stringExpandable : canExpandSpriteValue(value))
        && (!list || (Array.isArray(value) && value.length > 0));
    if (open && !expandable) {
        setOpen(false);
    }
    const shown = open && expandable;
    return (
        <div className={'gdp2-field' + (expandable ? ' has-json' : '')}>
            <span className="gdp2-flabel" title={label}>{label}</span>
            {expandable ? (
                <button
                    type="button"
                    className="gdp2-sjson-toggle"
                    aria-expanded={shown}
                    aria-controls={shown ? id : undefined}
                    aria-label={shown ? t('收起 {name}', {name: label}) : t('展开 {name}', {name: label})}
                    title={shown ? t('收起') : t('展开')}
                    onClick={() => setOpen(o => !o)}
                >
                    <span aria-hidden="true">{shown ? '▾' : '▸'}</span>
                </button>
            ) : null}
            {children}
            {shown ? <SpriteJsonPanel id={id} value={value} list={list} /> : null}
        </div>
    );
};

export default SpriteJsonField;
