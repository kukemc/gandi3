/**
 * 「角色」页：每个角色和它的每个克隆体此刻是什么样。
 *
 * 三栏，宽度都不跟着选择变：左边是舞台和角色（带克隆体数），中间是选中角色的实例表（本体 + 每个
 * 克隆体一行，列是坐标、方向、造型这些属性，加上它的私有变量和扩展给的字段），右边是选中那一个实例的
 * 全部数据，能改，选中的实例在舞台上框出来。
 *
 * 克隆体可能有上万个，所以：
 * - 每一拍只读**看得见的那几十行**（虚拟滚动），一万个克隆体和十个一样快；
 * - 排序、筛选、底部汇总要扫全部，放进分片任务（tick.ts 的 runSliced，空闲时做，一片不超过 8ms），
 *   克隆体越多重算得越慢（几百个时半秒一次，一万个时两秒一次），不跟每一拍；
 * - 不排序、不筛选时直接用 VM 的克隆体数组，一次都不复制；
 * - 扩展字段的列只从前 50 个实例里收集（多莉 Pro 的键值每个克隆体可能不同）。
 */
import React, {useEffect, useMemo, useReducer, useRef, useState} from 'react';
import {t, tm} from '@/i18n';
import {useVirtualRows} from '@/ui/useVirtualRows';
import {AnchorPop, popRect, type PopRect} from '@/ui/AnchorPop';
import {toast} from '@/ui/toast';
import {engine} from '@/vm/engine';
import {displayName} from '@/vm/displayName';
import {AssetThumb} from '@/vm/assetThumbs';
import {addOverlay, removeOverlay} from '@/stage/stageOverlays';
import type {Entry, Structure} from '../model';
import {editingStage, editingTargets} from '../model';
import {isNumeric, parseInput, previewText, toNumber, writeValue} from '../source';
import {fmtCount} from '../summary';
import {onTick, runSliced, useTicked, type Job} from '../tick';
import {fieldsFor, readField, subscribeProviders} from '../providers';
import {describeValue} from '../values';
import {Icon, type IconName} from './icons';
import {setLayout, setUi, useUi} from './ui';
import SpriteJsonField from './SpriteJsonField';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const rt = (): Any => (engine.vm as Any)?.runtime;

/* ---- 列 ---------------------------------------------------------------------- */

interface Col {
    key: string;
    label: string;
    group: 'prop' | 'var' | 'list' | 'field';
    read: (target: Any) => unknown;
    write?: (target: Any, raw: string) => void;
    /** 列宽。 */
    w: number;
}

const costumeName = (target: Any): string => target.getCostumes?.()[target.currentCostume]?.name ?? String(target.currentCostume);

const EFFECTS = ['color', 'fisheye', 'whirl', 'pixelate', 'mosaic', 'brightness', 'ghost'];
const EFFECT_LABEL: Record<string, string> = {
    color: tm('颜色'), fisheye: tm('鱼眼'), whirl: tm('漩涡'), pixelate: tm('像素化'), mosaic: tm('马赛克'), brightness: tm('亮度'), ghost: tm('虚像')
};

const effectsText = (target: Any): string => EFFECTS
    .filter(k => Number(target.effects?.[k]) !== 0)
    .map(k => `${t(EFFECT_LABEL[k])} ${target.effects[k]}`)
    .join('，');

const num = (raw: string): number | null => {
    const n = Number(raw.trim());
    return raw.trim() !== '' && Number.isFinite(n) ? n : null;
};

const setCostume = (target: Any, raw: string): void => {
    const costumes = target.getCostumes?.() ?? [];
    const byName = costumes.findIndex((c: Any) => c.name === raw);
    const n = num(raw);
    const index = byName >= 0 ? byName : n !== null ? Math.round(n) - 1 : -1;
    if (index >= 0 && index < costumes.length) {
        target.setCostume(index);
    }
};

const truthy = (raw: string): boolean => ['true', '1', '✓', '是', 'yes'].includes(raw.trim().toLowerCase()); // @i18n-ignore

const PROPS: (Col & {stage?: boolean; sprite?: boolean})[] = [
    {key: 'x', label: 'x', group: 'prop', w: 76, read: tg => tg.x, write: (tg, r) => num(r) !== null && tg.setXY(num(r), tg.y), sprite: true},
    {key: 'y', label: 'y', group: 'prop', w: 76, read: tg => tg.y, write: (tg, r) => num(r) !== null && tg.setXY(tg.x, num(r)), sprite: true},
    {key: 'direction', label: tm('方向'), group: 'prop', w: 64, read: tg => tg.direction, write: (tg, r) => num(r) !== null && tg.setDirection(num(r)), sprite: true},
    {key: 'size', label: tm('大小'), group: 'prop', w: 64, read: tg => tg.size, write: (tg, r) => num(r) !== null && tg.setSize(num(r)), sprite: true},
    {key: 'costume', label: tm('造型'), group: 'prop', w: 110, read: costumeName, write: setCostume, stage: true, sprite: true},
    {key: 'visible', label: tm('显示'), group: 'prop', w: 52, read: tg => tg.visible, write: (tg, r) => tg.setVisible(truthy(r)), sprite: true},
    {key: 'layer', label: tm('图层'), group: 'prop', w: 56, read: tg => tg.getLayerOrder?.(), sprite: true},
    {key: 'effects', label: tm('特效'), group: 'prop', w: 140, read: effectsText, stage: true, sprite: true},
    {key: 'rotation', label: tm('旋转方式'), group: 'prop', w: 96, read: tg => tg.rotationStyle, write: (tg, r) => tg.setRotationStyle(r), sprite: true},
    {key: 'draggable', label: tm('可拖动'), group: 'prop', w: 64, read: tg => tg.draggable, write: (tg, r) => tg.setDraggable(truthy(r)), sprite: true},
    {key: 'volume', label: tm('音量'), group: 'prop', w: 56, read: tg => tg.volume, stage: true, sprite: true}
];

/** 表格里一格怎么写：数只留四位小数（0.1 累加出来的 14.099999999999868 读不了），布尔是 ✓ / —。 */
export const fmtCell = (v: unknown): string => {
    if (typeof v === 'boolean') {
        return v ? '✓' : '—';
    }
    if (typeof v === 'number') {
        return Number.isFinite(v) && !Number.isInteger(v) ? String(Math.round(v * 10000) / 10000) : String(v);
    }
    if (v === undefined || v === null) {
        return '';
    }
    const shape = describeValue(v);
    if (shape) {
        return `${t(shape.type)} ${shape.summary ?? fmtCount(shape.children?.length ?? 0)}`;
    }
    return previewText(v);
};

/** 写完让编辑器的角色栏、舞台跟上（VM 里改属性本身不一定通知界面）。 */
const touched = (target: Any): void => {
    rt()?.requestTargetsUpdate?.(target);
    rt()?.requestRedraw?.();
};

const instancesOfTarget = (target: Any): Any[] => (target?.isStage ? [target] : target?.sprite?.clones ?? [target]);

/* ---- 舞台上框出选中的实例 ------------------------------------------------------ */

const useStageHighlight = (target: Any | null, label: string): void => {
    const layer = useRef<HTMLElement | null>(null);
    const box = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!target || target.isStage) {
            return;
        }
        layer.current = addOverlay({scale: true, name: 'datapanel-highlight'});
        const el = document.createElement('div');
        el.className = 'gdp2-stagebox';
        const tag = document.createElement('span');
        el.appendChild(tag);
        layer.current.appendChild(el);
        box.current = el;
        const place = (): void => {
            const b = target.getBounds?.();
            const w = rt()?.stageWidth ?? 480;
            const h = rt()?.stageHeight ?? 360;
            const gone = !rt()?.targets?.includes(target);
            if (!b || gone || !target.visible) {
                el.style.display = 'none';
                return;
            }
            el.style.display = '';
            el.style.left = `${b.left + w / 2}px`;
            el.style.top = `${h / 2 - b.top}px`;
            el.style.width = `${Math.max(2, b.right - b.left)}px`;
            el.style.height = `${Math.max(2, b.top - b.bottom)}px`;
        };
        tag.textContent = label;
        place();
        const off = onTick(place);
        return () => {
            off();
            if (layer.current) {
                removeOverlay(layer.current);
            }
            layer.current = null;
            box.current = null;
        };
    }, [target, label]);
};

/* ---- 筛选 -------------------------------------------------------------------- */

interface Cond {
    col: Col | null;
    op: '<' | '>' | '<=' | '>=' | '=' | '!=' | 'has';
    value: string;
}

/** 「血量 < 0」「造型 = 走」「x >= 100」；对不上列名时当作在所有列里找这段字。 */
const parseCond = (raw: string, cols: Col[]): Cond | null => {
    const s = raw.trim();
    if (!s) {
        return null;
    }
    const m = /^(.+?)\s*(<=|>=|!=|=|<|>)\s*(.*)$/.exec(s);
    if (m) {
        const want = m[1].trim().toLowerCase();
        const col = cols.find(c => t(c.label).toLowerCase() === want || c.label.toLowerCase() === want || c.key.toLowerCase() === want);
        if (col) {
            return {col, op: m[2] as Cond['op'], value: m[3].trim()};
        }
    }
    return {col: null, op: 'has', value: s.toLowerCase()};
};

const test = (c: Cond, target: Any, cols: Col[]): boolean => {
    if (!c.col) {
        return cols.some(col => fmtCell(col.read(target)).toLowerCase().includes(c.value));
    }
    const v = c.col.read(target);
    if (c.op === '=' || c.op === '!=') {
        const same = String(fmtCell(v)).toLowerCase() === c.value.toLowerCase() || (isNumeric(v) && isNumeric(c.value) && toNumber(v) === toNumber(c.value));
        return c.op === '=' ? same : !same;
    }
    if (!isNumeric(v) || !isNumeric(c.value)) {
        return false;
    }
    const x = toNumber(v);
    const y = toNumber(c.value);
    return c.op === '<' ? x < y : c.op === '>' ? x > y : c.op === '<=' ? x <= y : x >= y;
};

/* ---- 分片的排序 / 筛选 / 汇总 ------------------------------------------------- */

interface Pass {
    /** 排好、筛好的实例；null 是「直接用 VM 的数组」。 */
    order: Any[] | null;
    /** 实例在 VM 克隆体数组里的位置（编号用）。 */
    index: Map<Any, number>;
    /** 每列的汇总。 */
    summary: Map<string, string>;
    matched: number;
    total: number;
}

const EMPTY_PASS: Pass = {order: null, index: new Map(), summary: new Map(), matched: 0, total: 0};

const summarize = (cols: Col[], list: Any[], from: number, to: number, acc: Map<string, {min: number; max: number; n: number; distinct: Set<string>}>): void => {
    for (const col of cols) {
        let a = acc.get(col.key);
        if (!a) {
            a = {min: Infinity, max: -Infinity, n: 0, distinct: new Set()};
            acc.set(col.key, a);
        }
        for (let i = from; i < to; i++) {
            const v = col.read(list[i]);
            if (typeof v === 'number' || isNumeric(v)) {
                const x = toNumber(v);
                a.min = Math.min(a.min, x);
                a.max = Math.max(a.max, x);
                a.n++;
            } else if (a.distinct.size < 1000) {
                a.distinct.add(fmtCell(v));
            }
        }
    }
};

const fmtStat = (x: number): string => String(Math.round(x * 100) / 100);

/** 角色此刻穿的那张造型的缩略图（和角色栏一样）；舞台用图标。 */
const TargetGlyph: React.FC<{target: Any; size?: number}> = ({target, size = 18}) => {
    if (target.isStage) {
        return <Icon name="stage" size={size - 3} />;
    }
    const costume = target.getCostumes?.()[target.currentCostume];
    return (
        <span className="gdp2-thumb" style={{width: size, height: size}}>
            {costume?.asset ? <AssetThumb asset={costume.asset} size={64} /> : null}
        </span>
    );
};

/* ---- 一行 -------------------------------------------------------------------- */

type Editing = {target: Any; key: string; draft: string} | null;

/**
 * 实例表的一行。自己按节拍读这一行每一格的字，拼成一串比较，没变就不重画 —— 一万个不动的克隆体，
 * 每一拍一行都不重画；表本身只在行数变了、排序筛选重算完、滚动时重画。
 */
const InstanceRow = React.memo(({target, n, dead, cols, top, selected, editing, onSelect, setEditing, measure}: {
    target: Any;
    n: number;
    dead: boolean;
    cols: Col[];
    top: number;
    selected: boolean;
    editing: Editing;
    onSelect: (target: Any) => void;
    setEditing: (e: Editing) => void;
    measure?: (el: HTMLElement | null) => void;
}) => {
    const sig = useTicked(() => (dead ? '' : cols.map(c => {
        const v = c.read(target);
        return `${fmtCell(v)}\u0002${isNumeric(v) ? 1 : 0}\u0002${typeof v === 'number' && fmtCell(v) !== String(v) ? String(v) : ''}`;
    }).join('\u0001')), [target, cols, dead]);
    const cells = dead ? [] : sig.split('\u0001').map(x => x.split('\u0002'));
    return (
        <div
            ref={measure}
            className={`gdp2-irow${selected ? ' is-selected' : ''}${dead ? ' is-dead' : ''}`}
            style={{top}}
            onMouseDown={() => onSelect(target)}
        >
            <span className="gdp2-icell is-idx">{dead ? t('已删除') : n === 0 ? t('本体') : n < 0 ? '—' : `#${n}`}</span>
            {cols.map((col, ci) => {
                if (editing && editing.key === col.key && col.write) {
                    const commit = (): void => {
                        col.write?.(target, editing.draft);
                        touched(target);
                        setEditing(null);
                    };
                    return (
                        <span key={col.key} className="gdp2-icell">
                            <input
                                className="gdp2-cell-input"
                                autoFocus
                                value={editing.draft}
                                onChange={e => setEditing({...editing, draft: e.target.value})}
                                onBlur={commit}
                                onMouseDown={e => e.stopPropagation()}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                        commit();
                                    } else if (e.key === 'Escape') {
                                        setEditing(null);
                                    }
                                }}
                            />
                        </span>
                    );
                }
                const [text, numeric, raw] = cells[ci] ?? ['', '0', ''];
                return (
                    <span
                        key={col.key}
                        className={`gdp2-icell is-${col.group}${numeric === '1' ? ' is-num' : ''}`}
                        title={raw || undefined}
                        onDoubleClick={() => {
                            if (col.write && !dead) {
                                const v = col.read(target);
                                setEditing({target, key: col.key, draft: typeof v === 'boolean' ? String(v) : String(v ?? '')});
                            }
                        }}
                    >{text}</span>
                );
            })}
        </div>
    );
});

/* ---- 实例表 ------------------------------------------------------------------ */

const InstanceTable: React.FC<{
    sprite: Any;
    cols: Col[];
    allCols: Col[];
    selected: Any | null;
    onSelect: (target: Any) => void;
}> = ({sprite, cols, allCols, selected, onSelect}) => {
    const ui = useUi();
    const [sort, setSort] = useState<{key: string; dir: 1 | -1} | null>(null);
    const [filter, setFilter] = useState('');
    const [pass, setPass] = useState<Pass>(EMPTY_PASS);
    const [editing, setEditing] = useState<Editing>(null);
    const [colPop, setColPop] = useState<PopRect | null>(null);
    // 表本身只在实例个数变了时跟着重画（克隆体建了、删了）；每一格的值由行自己读
    useTicked(() => instancesOfTarget(sprite).length, [sprite]);

    const live = instancesOfTarget(sprite);
    const cond = useMemo(() => parseCond(filter, cols), [filter, cols]);

    // 扫全部的活：分片做，克隆体越多隔得越久
    const job = useRef<Job | null>(null);
    useEffect(() => {
        let stopped = false;
        let timer = 0;
        const run = (): void => {
            job.current?.cancel();
            const list = instancesOfTarget(sprite).slice();
            const index = new Map<Any, number>();
            const keep: Any[] = [];
            const acc = new Map<string, {min: number; max: number; n: number; distinct: Set<string>}>();
            let i = 0;
            const sortCol = sort ? allCols.find(c => c.key === sort.key) : null;
            job.current = runSliced(until => {
                while (i < list.length && performance.now() < until) {
                    const to = Math.min(list.length, i + 200);
                    for (let k = i; k < to; k++) {
                        index.set(list[k], k);
                        if (!cond || test(cond, list[k], cols)) {
                            keep.push(list[k]);
                        }
                    }
                    i = to;
                }
                return i >= list.length;
            }, () => {
                if (stopped) {
                    return;
                }
                if (sortCol) {
                    const keyOf = new Map<Any, unknown>(keep.map(x => [x, sortCol.read(x)]));
                    keep.sort((a, b) => {
                        const x = keyOf.get(a);
                        const y = keyOf.get(b);
                        const d = isNumeric(x) && isNumeric(y) ? toNumber(x) - toNumber(y)
                            : fmtCell(x).localeCompare(fmtCell(y), 'zh-Hans-CN', {numeric: true});
                        return d * (sort?.dir ?? 1);
                    });
                }
                // 汇总只算筛出来的那些；一万个也就一两毫秒一列，分成小段做
                let j = 0;
                job.current = runSliced(until => {
                    while (j < keep.length && performance.now() < until) {
                        const to = Math.min(keep.length, j + 500);
                        summarize(cols, keep, j, to, acc);
                        j = to;
                    }
                    return j >= keep.length;
                }, () => {
                    if (stopped) {
                        return;
                    }
                    const summary = new Map<string, string>();
                    for (const [key, a] of acc) {
                        summary.set(key, a.n ? `${fmtStat(a.min)} ~ ${fmtStat(a.max)}` : t('{n} 种', {n: fmtCount(a.distinct.size)}));
                    }
                    setPass({order: cond || sortCol ? keep : null, index, summary, matched: keep.length, total: list.length});
                    const wait = Math.min(3000, Math.max(500, list.length / 5));
                    timer = window.setTimeout(run, wait);
                });
            });
        };
        run();
        return () => {
            stopped = true;
            job.current?.cancel();
            window.clearTimeout(timer);
        };
    }, [sprite, cond, sort, cols, allCols]);

    const rows = pass.order ?? live;
    // 被删掉的克隆体还留在上一次排好的结果里：那一行画成「已删除」，下一轮重算时消失。
    // 判断用的那张表只在实例个数变了时重建（一万个时建一次约零点几毫秒），不是每一拍都建
    const aliveRef = useRef<{len: number; order: Any[] | null; set: Set<Any>} | null>(null);
    if (pass.order && (!aliveRef.current || aliveRef.current.len !== live.length || aliveRef.current.order !== pass.order)) {
        aliveRef.current = {len: live.length, order: pass.order, set: new Set(live)};
    }
    const alive = pass.order ? aliveRef.current?.set ?? null : null;
    const virtual = useVirtualRows(rows.length, 30);
    const template = `64px ${cols.map(c => `${c.w}px`).join(' ')} minmax(0, 1fr)`;
    // 整行的宽度：列宽（行内样式，不经过界面缩放）+ 列间距和左右留白（样式表里的，跟着 --g-ui）。
    // 行是绝对定位的，撑不开滚动区，所以要明说这么宽，横滚到右边行才是完整的
    const rowWidth = `max(100%, calc(${64 + cols.reduce((a, c) => a + c.w, 0)}px + ${(cols.length + 1) * 12 + 36}px * var(--g-ui, 1)))`;
    const headRef = useRef<HTMLDivElement>(null);
    const footRef = useRef<HTMLDivElement>(null);
    const onBodyScroll = (e: React.UIEvent<HTMLElement>): void => {
        virtual.onScroll(e);
        const x = e.currentTarget.scrollLeft;
        if (headRef.current) {
            headRef.current.scrollLeft = x;
        }
        if (footRef.current) {
            footRef.current.scrollLeft = x;
        }
    };

    const body: React.ReactNode[] = [];
    for (let i = virtual.start; i < Math.min(virtual.end, rows.length); i++) {
        const target = rows[i];
        body.push(
            <InstanceRow
                key={target.id}
                measure={i === virtual.start ? virtual.measure : undefined}
                target={target}
                n={pass.order ? pass.index.get(target) ?? -1 : i}
                dead={alive ? !alive.has(target) : false}
                cols={cols}
                top={virtual.top(i)}
                selected={selected === target}
                editing={editing && editing.target === target ? editing : null}
                onSelect={onSelect}
                setEditing={setEditing}
            />
        );
    }

    const name = sprite.isStage ? t('舞台') : displayName(sprite.sprite?.name ?? '', true);
    const counting = pass.total === 0 && live.length > 0;
    return (
        <div className="gdp2-itable" style={{'--gdp2-icols': template, '--gdp2-iwidth': rowWidth} as React.CSSProperties}>
            <div className="gdp2-ibar">
                <TargetGlyph target={sprite} size={20} />
                <span className="gdp2-ctitle">{name}</span>
                <span className="gdp2-dim">
                    {sprite.isStage ? t('舞台') : t('本体 + {n} 个克隆体', {n: fmtCount(Math.max(0, live.length - 1))})}
                    {cond ? ` · ${t('符合 {n} 个', {n: fmtCount(pass.matched)})}` : ''}
                </span>
                <span className="gdp2-spacer" />
                <label className="gdp2-search is-small">
                    <Icon name="filter" size={13} />
                    <input
                        value={filter}
                        placeholder={t('筛选，如 血量 < 0')}
                        spellCheck={false}
                        onChange={e => setFilter(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === 'Escape') {
                                setFilter('');
                            }
                        }}
                    />
                </label>
                <button className="gdp2-tool" onClick={e => setColPop(colPop ? null : popRect(e.currentTarget))}>
                    <Icon name="table" />
                    <span>{t('列')}</span>
                </button>
            </div>
            <div className="gdp2-ihx" ref={headRef}>
            <div className="gdp2-irow is-head">
                <span className="gdp2-icell is-idx">#</span>
                {cols.map(col => (
                    <button
                        key={col.key}
                        className={`gdp2-icell is-sort is-${col.group}${sort?.key === col.key ? ' is-on' : ''}`}
                        title={col.group === 'field' ? t(col.label) : undefined}
                        onClick={() => setSort(s => (s?.key === col.key ? (s.dir === 1 ? {key: col.key, dir: -1} : null) : {key: col.key, dir: 1}))}
                    >
                        {col.group === 'var' ? <Icon name="variable" size={12} /> : col.group === 'list' ? <Icon name="list" size={12} /> : col.group === 'field' ? <Icon name="sparkle" size={12} /> : null}
                        <span>{t(col.label)}</span>
                        {sort?.key === col.key ? <span className="gdp2-arrow">{sort.dir === 1 ? '↑' : '↓'}</span> : null}
                    </button>
                ))}
            </div>
            </div>
            <div className="gdp2-ibody2" ref={virtual.scroller} onScroll={onBodyScroll}>
                {rows.length === 0
                    ? <div className="gdp2-empty">{cond ? t('没有符合条件的实例') : t('没有实例')}</div>
                    : <div className="gdp2-ispace" style={{height: virtual.space}}>{body}</div>}
            </div>
            <div className="gdp2-ihx" ref={footRef}>
            <div className="gdp2-irow is-foot">
                <span className="gdp2-icell is-idx">{counting ? t('统计中…') : t('汇总')}</span>
                {cols.map(col => <span key={col.key} className="gdp2-icell" title={pass.summary.get(col.key)}>{pass.summary.get(col.key) ?? ''}</span>)}
            </div>
            </div>
            {colPop ? (
                <AnchorPop anchor={colPop} align="end" label={t('列')} className="gdp2-pop" onClose={() => setColPop(null)}>
                    <div className="gdp2-menu" role="menu">
                        {(['prop', 'var', 'list', 'field'] as const).map(g => {
                            const list = allCols.filter(c => c.group === g);
                            if (!list.length) {
                                return null;
                            }
                            const head = g === 'prop' ? t('属性') : g === 'var' ? t('私有变量') : g === 'list' ? t('私有列表') : t('扩展字段');
                            return (
                                <React.Fragment key={g}>
                                    <div className="gdp2-mhead">{head}</div>
                                    {list.map(c => {
                                        const on = !ui.layout.instHidden.includes(c.key);
                                        return (
                                            <button
                                                key={c.key}
                                                className={`gdp2-mrow${on ? ' is-on' : ''}`}
                                                onClick={() => setLayout({instHidden: on ? [...ui.layout.instHidden, c.key] : ui.layout.instHidden.filter(k => k !== c.key)})}
                                            >
                                                <span className="gdp2-mcheck" aria-hidden="true" />
                                                <span className="gdp2-mlabel">{t(c.label)}</span>
                                            </button>
                                        );
                                    })}
                                </React.Fragment>
                            );
                        })}
                    </div>
                </AnchorPop>
            ) : null}
        </div>
    );
};

/* ---- 实例详情 ---------------------------------------------------------------- */

const FieldValue: React.FC<{value: unknown; onCommit?: (raw: string) => void}> = ({value, onCommit}) => {
    const [draft, setDraft] = useState<string | null>(null);
    if (draft !== null && onCommit) {
        const commit = (): void => {
            onCommit(draft);
            setDraft(null);
        };
        return (
            <input
                className="gdp2-input is-field"
                autoFocus
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={e => {
                    if (e.key === 'Enter') {
                        commit();
                    } else if (e.key === 'Escape') {
                        setDraft(null);
                    }
                }}
            />
        );
    }
    return (
        <span
            className={`gdp2-fval${onCommit ? ' is-editable' : ''}${isNumeric(value) ? ' is-num' : ''}`}
            title={onCommit ? t('点击修改') : undefined}
            onClick={() => onCommit && setDraft(typeof value === 'boolean' ? String(value) : String(value ?? ''))}
        >{fmtCell(value) || <span className="gdp2-dim">{t('（空）')}</span>}</span>
    );
};

interface DetailItem {
    key: string;
    label: string;
    value: unknown;
    commit?: (raw: string) => void;
    /** 私有列表原来仍显示项数，展开时读取这一实例的列表内容。 */
    list?: {value: unknown};
}

const Rows: React.FC<{title: string; icon: IconName; items: DetailItem[]; target?: object}> = ({title, icon, items, target}) => (
    items.length === 0 ? null : (
        <section className="gdp2-sec">
            <header><h4><Icon name={icon} size={14} />{title}</h4></header>
            <div className="gdp2-fields">
                {items.map(it => (
                    target ? (
                        <SpriteJsonField
                            key={it.key}
                            target={target}
                            label={it.label}
                            value={it.list ? it.list.value : it.value}
                            list={!!it.list}
                        >
                            <FieldValue value={it.value} onCommit={it.commit} />
                        </SpriteJsonField>
                    ) : (
                        <div key={it.key} className="gdp2-field">
                            <span className="gdp2-flabel" title={it.label}>{it.label}</span>
                            <FieldValue value={it.value} onCommit={it.commit} />
                        </div>
                    )
                ))}
            </div>
        </section>
    )
);

const InstanceDetail: React.FC<{target: Any; entries: Entry[]; index: number}> = ({target, entries, index}) => {
    const [, tick] = useReducer((n: number) => n + 1, 0);
    const ui = useUi();
    useEffect(() => {
        const timer = window.setInterval(tick, 250);
        return () => window.clearInterval(timer);
    }, []);
    const gone = !target.isStage && !rt()?.targets?.includes(target);
    const name = target.isStage ? t('舞台') : displayName(target.sprite?.name ?? '', true);
    const which = target.isStage ? '' : target.isOriginal ? t('本体') : index > 0 ? t('克隆体 #{n}', {n: index}) : t('克隆体');
    useStageHighlight(ui.layout.highlight && !gone ? target : null, `${name} ${which}`);
    if (gone) {
        return <div className="gdp2-empty">{t('这个克隆体已被删除')}</div>;
    }
    const commit = (fn: (raw: string) => void) => (raw: string): void => {
        fn(raw);
        touched(target);
    };
    const prop = (key: string, label: string): {key: string; label: string; value: unknown; commit?: (raw: string) => void} => {
        const col = PROPS.find(c => c.key === key) as Col;
        return {key, label, value: col.read(target), commit: col.write ? commit(raw => col.write?.(target, raw)) : undefined};
    };
    const motion = target.isStage ? [] : [
        prop('x', 'x'), prop('y', 'y'), prop('direction', t('方向')), prop('rotation', t('旋转方式')), prop('draggable', t('可拖动'))
    ];
    const looks = [
        target.isStage ? {...prop('costume', t('背景'))} : prop('costume', t('造型')),
        ...(target.isStage ? [] : [prop('size', t('大小')), prop('visible', t('显示')), prop('layer', t('图层'))]),
        ...EFFECTS.map(k => ({
            key: `fx:${k}`, label: t(EFFECT_LABEL[k]), value: target.effects?.[k] ?? 0,
            commit: commit(raw => num(raw) !== null && target.setEffect(k, num(raw)))
        }))
    ];
    const sound = [prop('volume', t('音量'))];
    const vars = entries.filter(e => e.kind === 'var').map(e => ({
        key: e.key, label: e.name, value: target.variables?.[e.varId]?.value,
        commit: (raw: string) => {
            writeValue(e, parseInput(raw), target);
        }
    }));
    const lists: DetailItem[] = entries.filter(e => e.kind === 'list').map(e => {
        const value = target.variables?.[e.varId]?.value;
        return {
            key: e.key, label: e.name, value: t('{n} 项', {n: fmtCount((value ?? []).length)}),
            list: {value}
        };
    });
    const byProvider = new Map<string, {key: string; label: string; value: unknown; commit?: (raw: string) => void}[]>();
    for (const f of fieldsFor(target)) {
        const list = byProvider.get(f.provider) ?? [];
        list.push({key: f.key, label: t(f.label), value: readField(f, target), commit: f.set ? commit(raw => f.set?.(target, parseInput(raw))) : undefined});
        byProvider.set(f.provider, list);
    }
    const canDelete = !target.isStage && !target.isOriginal;
    return (
        <div className="gdp2-inspector">
            <div className="gdp2-ihead">
                <div className="gdp2-ititle">
                    <div className="gdp2-ititle-row">
                        <TargetGlyph target={target} size={20} />
                        <h3>{name}</h3>
                    </div>
                    <div className="gdp2-isub">
                        {which ? <span className="gdp2-chip-s">{which}</span> : null}
                        {target.DollyPro?.ID !== undefined ? <span className="gdp2-chip-s">{t('多莉 ID')} {String(target.DollyPro.ID)}</span> : null}
                    </div>
                </div>
                <div className="gdp2-iactions">
                    {!target.isStage ? (
                        <button
                            className={`gdp2-ibtn${ui.layout.highlight ? ' is-on' : ''}`}
                            title={ui.layout.highlight ? t('不在舞台上标出') : t('在舞台上标出')}
                            aria-pressed={ui.layout.highlight}
                            onClick={() => setLayout({highlight: !ui.layout.highlight})}
                        ><Icon name="eye" /></button>
                    ) : null}
                    {canDelete ? (
                        <button
                            className="gdp2-ibtn is-danger"
                            title={t('删除这个克隆体')}
                            onClick={() => {
                                const r = rt();
                                r?.stopForTarget?.(target);
                                r?.disposeTarget?.(target);
                                toast.success(t('已删除这个克隆体'));
                            }}
                        ><Icon name="trash" /></button>
                    ) : null}
                </div>
            </div>
            <div className="gdp2-ibody">
                <Rows title={t('运动')} icon="activity" items={motion} />
                <Rows title={t('外观')} icon="eye" items={looks} />
                <Rows title={t('声音')} icon="broadcast" items={sound} />
                <Rows title={t('私有变量')} icon="variable" items={vars} target={target} />
                <Rows title={t('私有列表')} icon="list" items={lists} target={target} />
                {[...byProvider].map(([provider, items]) => <Rows key={provider} title={t(provider)} icon="sparkle" items={items} target={target} />)}
            </div>
        </div>
    );
};

/* ---- 整页 -------------------------------------------------------------------- */

const TargetsView: React.FC<{structure: Structure; width: number}> = ({structure, width}) => {
    const ui = useUi();
    const [, tick] = useReducer((n: number) => n + 1, 0);
    // 左边名单上的克隆体数、隐藏与否：一秒两次就够
    useEffect(() => {
        const timer = window.setInterval(tick, 500);
        return () => window.clearInterval(timer);
    }, []);
    const [provVer, setProvVer] = useState(0);
    useEffect(() => subscribeProviders(() => setProvVer(v => v + 1)), []);
    const stage = editingStage();
    const sprites: Any[] = [
        ...(stage ? [stage] : []),
        ...editingTargets().filter((tg: Any) => tg && !tg.isStage)
    ];
    const chosen = sprites.find(s => s.id === ui.cloneSprite) ?? sprites.find(s => !s.isStage) ?? sprites[0] ?? null;
    const [picked, setPicked] = useState<Any | null>(null);
    useEffect(() => setPicked(null), [chosen?.id]);
    const instance = picked && instancesOfTarget(chosen).includes(picked) ? picked : picked && !picked.isOriginal ? picked : chosen;

    const group = structure.groups.find(g => g.targetId === chosen?.id && (g.kind === 'sprite' || (chosen?.isStage && g.kind === 'stage')));
    const entries = chosen?.isStage ? [] : group?.entries ?? [];

    /*
     * 扩展字段的列：从前 50 个实例里收集（多莉的键值每个实例可能不同），每两秒对一次。列的集合
     * 没变就沿用上一份对象 —— 列一换，后台那一轮排序 / 筛选就得从头来，一万个实例时会永远做不完。
     * 字段的 get(target) 拿的是参数里的实例，所以样本实例上的字段对谁都能用，不必每读一格就
     * 重新问一遍扩展有哪些字段。
     */
    const fieldCache = useRef<{sig: string; cols: Map<string, Col>}>({sig: '', cols: new Map()});
    const fieldSig = useMemo(() => {
        const seen = new Map<string, Col>();
        for (const target of instancesOfTarget(chosen).slice(0, 50)) {
            for (const f of fieldsFor(target)) {
                if (!seen.has(f.key)) {
                    seen.set(f.key, {
                        key: `field:${f.key}`, label: f.label, group: 'field', w: 110,
                        read: (tg: Any) => readField(f, tg),
                        write: f.set ? (tg: Any, raw: string) => f.set?.(tg, parseInput(raw)) : undefined
                    });
                }
            }
        }
        const sig = `${chosen?.id}|${[...seen.keys()].join('|')}`;
        if (sig !== fieldCache.current.sig) {
            fieldCache.current = {sig, cols: seen};
        }
        return fieldCache.current.cols;
    }, [chosen, provVer, Math.floor(performance.now() / 2000)]); // eslint-disable-line react-hooks/exhaustive-deps

    const allCols: Col[] = useMemo(() => {
        if (!chosen) {
            return [];
        }
        const props = PROPS.filter(p => (chosen.isStage ? p.stage : p.sprite)).map(p => (chosen.isStage && p.key === 'costume' ? {...p, label: tm('背景')} : p));
        const vars: Col[] = entries.filter(e => e.kind === 'var').map(e => ({
            key: `var:${e.name}`, label: e.short, group: 'var', w: 110,
            read: (tg: Any) => tg.variables?.[e.varId]?.value,
            write: (tg: Any, raw: string) => writeValue(e, parseInput(raw), tg)
        }));
        const lists: Col[] = entries.filter(e => e.kind === 'list').map(e => ({
            key: `list:${e.name}`, label: e.short, group: 'list', w: 80,
            read: (tg: Any) => (tg.variables?.[e.varId]?.value ?? []).length
        }));
        /* 多莉 ID 是克隆体的身份，排在位置、方向这些前面：窄窗口里右边的列要横向滚才看得到。 */
        const extra = [...fieldSig.values()];
        const dollyId = extra.filter(c => c.key === 'field:witCat.dollyPro:id');
        return [...dollyId, ...props, ...vars, ...lists, ...extra.filter(c => !dollyId.includes(c))];
    }, [chosen, entries, fieldSig]);
    const cols = useMemo(() => allCols.filter(c => !ui.layout.instHidden.includes(c.key)), [allCols, ui.layout.instHidden]);

    const index = instance && !instance.isStage ? instancesOfTarget(chosen).indexOf(instance) : 0;
    const detail = ui.layout.detail;
    const panePx = Math.max(280, Math.min(ui.layout.inspectorPx, width - 560));
    if (!chosen) {
        return <div className="gdp2-empty">{t('作品里还没有角色')}</div>;
    }
    return (
        <div className="gdp2-targets" style={{gridTemplateColumns: detail ? `220px 1px minmax(0, 1fr) 1px ${panePx}px` : '220px 1px minmax(0, 1fr)'}}>
            <div className="gdp2-sprites" role="listbox">
                {sprites.map(s => {
                    const n = s.isStage ? 0 : Math.max(0, (s.sprite?.clones?.length ?? 1) - 1);
                    return (
                        <button
                            key={s.id}
                            role="option"
                            aria-selected={chosen?.id === s.id}
                            className={`gdp2-sprite${chosen?.id === s.id ? ' is-on' : ''}${!s.isStage && !s.visible ? ' is-hidden' : ''}`}
                            onClick={() => setUi({cloneSprite: s.id})}
                        >
                            <TargetGlyph target={s} size={18} />
                            <span className="gdp2-sname">{s.isStage ? t('舞台') : displayName(s.sprite?.name ?? '', true)}</span>
                            {n ? <span className="gdp2-scount" title={t('{n} 个克隆体', {n: fmtCount(n)})}><Icon name="clones" size={12} />{fmtCount(n)}</span> : null}
                        </button>
                    );
                })}
            </div>
            <div className="gdp2-vline" />
            <InstanceTable key={chosen.id} sprite={chosen} cols={cols} allCols={allCols} selected={instance} onSelect={setPicked} />
            {detail ? (
                <>
                    <div className="gdp2-vline" />
                    {instance ? <InstanceDetail target={instance} entries={entries} index={index} /> : <div className="gdp2-empty">{t('选中一个实例查看它的数据')}</div>}
                </>
            ) : null}
        </div>
    );
};

export default TargetsView;
