import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {
    LuArrowDown, LuArrowUp, LuChevronRight, LuFlipHorizontal2, LuFlipVertical2, LuImagePlus, LuLayoutGrid, LuPlus,
    LuShapes, LuSlidersHorizontal, LuSquare, LuTrash2
} from 'react-icons/lu';
import {NumberField, Segmented, Select} from '@/paint2/ui/bits';
import Popover from '@/paint2/ui/Popover';
import {AddCard, Card, Tag} from '@/paint2/ui/kit';
import {ColourPicker} from '@/ui/ColourPicker';
import ContextMenu, {type ContextMenuState} from '@/ui/ContextMenu';
import {ask} from '@/ui/ask';
import {focusOnClick, itemKeys} from '@/ui/listKeys';
import {toast} from '@/ui/toast';
import {engine} from '@/vm/engine';
import {t, tm as mark} from '@/i18n';
import {
    PLATFORM, SOLID, TAG_BASE, canPlaceSprites, isFlat, manager, mapOf, markersOf, tagNames, terrainBounds, tileBits,
    type Pattern, type Rule, type Ruleset, type Terrain, type Tilemap, type TileLayer, type TilemapStore, type Tileset
} from '../api';
import {stampFromPalette} from '../edit';
import {removePatternOp, updateTerrainOp} from '../ops';
import TileSheet, {rangeOfTile, tileAtSheetCell, type TileRange} from '../Palette';
import {update, type Session} from '../session';
import {holding, patternSource, pickPattern, savePattern} from './actions';
import {setUi, type Content, type Ui} from './state';
import {PatternThumb, RegionThumb, SpriteThumb, TileThumb, markColour} from './thumbs';
import {displayName} from '@/vm/displayName';
import {isSourceReadOnly} from '@/client/sourcePolicy';
import {TilesetExportButton, tilesetExportItems} from './TilesetIO';

/**
 * 左卡片下半：「拿什么画」。选中的是哪种层，这里就给哪种层能画的东西——
 * 瓦片层是四个页签（瓦片、地形、图案、染色），标记是种类，规则层是它的规则。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

interface Props {
    spriteId: string;
    target: Any;
    store: TilemapStore;
    map: Tilemap;
    layer: TileLayer | null;
    tileset: Tileset | null;
    session: Session;
    ui: Ui;
    readOnly: boolean;
    revision: number;
    /** 加一套瓦片集：从图片（先切）、用这个角色的一张造型、一张空白的。 */
    onAddTileset: (from: {kind: 'file'; file: File} | {kind: 'costume'; name: string} | {kind: 'blank'} |
        {kind: 'tileset'; file: File}) => void;
    onRemoveTileset: (tileset: Tileset) => void;
}

const TABS: Array<{value: Content; label: string}> = [
    {value: 'tiles', label: mark('瓦片')},
    {value: 'terrain', label: mark('地形')},
    {value: 'pattern', label: mark('图案')},
    {value: 'tint', label: mark('染色')}
];

/** 一块瓦片的一句摘要：挡不挡、带哪些标签、占几格、几帧。 */
export const tileSummary = (store: TilemapStore, tileset: Tileset, index: number): string => {
    const bits = tileBits(tileset, index);
    const info = tileset.tiles[index] ?? {};
    const parts = [bits & SOLID ? t('实心') : bits & PLATFORM ? t('平台') : t('不挡')];
    tagNames(store).forEach((name, i) => {
        if (bits & (1 << (i + TAG_BASE))) {
            parts.push(name);
        }
    });
    if (info.span && (info.span[0] > 1 || info.span[1] > 1)) {
        parts.push(t('占 {w} × {h} 格', {w: info.span[0], h: info.span[1]}));
    }
    if ((info.frames ?? 0) > 1) {
        parts.push(t('{n} 帧', {n: info.frames ?? 0}));
    }
    return parts.join(' · ');
};

/** 地形在瓦片集上占哪一片（它用到的瓦片的外框）。 */
export const terrainRegion = (tileset: Tileset, terrain: Terrain): {col: number; row: number; w: number; h: number} =>
    terrainBounds(tileset, terrain);

/* ---- 手上拿着的那一块 ---- */

const Hand: React.FC<Pick<Props, 'spriteId' | 'store' | 'session' | 'ui' | 'revision'>> = ({spriteId, store, session, ui, revision}) => {
    const stamp = session.stamp;
    const tileset = stamp ? store.getTileset(stamp.tilesetId) : null;
    if (!stamp || !tileset) {
        return null;
    }
    const filled = stamp.tiles.filter(index => index > 0);
    if (stamp.tiles.length === 1 && filled.length === 1) {
        const index = filled[0];
        const on = ui.inspect?.kind === 'tile' && ui.inspect.index === index && ui.inspect.tilesetId === tileset.id;
        return (
            <button
                type="button"
                className={`tme-hand${on ? ' is-on' : ''}`}
                title={t('此瓦片的设置')}
                onClick={() => setUi(spriteId, {inspect: on ? null : {kind: 'tile', tilesetId: tileset.id, index}})}
            >
                <TileThumb tileset={tileset} index={index} size={28} revision={revision} />
                <b>{tileset.tiles[index]?.name || t('{n} 号', {n: index})}</b>
                <span className="tme-count">{tileSummary(store, tileset, index)}</span>
                <LuChevronRight size={16} />
            </button>
        );
    }
    return (
        <button type="button" className="tme-hand" disabled>
            <PatternThumb pattern={stamp} tileset={tileset} size={28} revision={revision} />
            <b>{t('{w} × {h} 格', {w: stamp.width, h: stamp.height})}</b>
            <span className="tme-count">{session.random ? t('随机') : ''}</span>
        </button>
    );
};

/* ---- 瓦片 ---- */

const TilesTab: React.FC<Props> = props => {
    const {spriteId, target, store, tileset, session, ui, readOnly, revision, onAddTileset, onRemoveTileset} = props;
    const [sel, setSel] = useState<TileRange | null>(null);
    const start = useRef<{c: number; r: number; whole: number} | null>(null);
    // 松手时要读「此刻选中的范围」，而那一刻的 state 还是上一次渲染的
    const now = useRef<TileRange | null>(null);
    now.current = sel;
    const [tip, setTip] = useState<{x: number; y: number; text: string} | null>(null);
    const [adding, setAdding] = useState<{x: number; y: number} | null>(null);
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const addEl = useRef<HTMLButtonElement>(null);
    const fileEl = useRef<HTMLInputElement>(null);
    const tilesetFileEl = useRef<HTMLInputElement>(null);
    const sheetEl = useRef<HTMLDivElement>(null);

    // 手上的印章是这套瓦片集里的一块（一开始、吸管取的、从图案换回来的）：选中框跟过去
    const stamp = session.stamp;
    useEffect(() => {
        if (!tileset || !stamp || stamp.tilesetId !== tileset.id) {
            setSel(null);
            return;
        }
        if (stamp.tiles.length === 1 && stamp.tiles[0] > 0) {
            const range = rangeOfTile(tileset, stamp.tiles[0]);
            setSel(was => (was && was.c0 === range.c0 && was.r0 === range.r0 && was.c1 === range.c1 && was.r1 === range.r1 ? was : range));
        }
    }, [stamp, tileset]);

    const tilesetInput = (
        <input ref={tilesetFileEl} type="file" accept=".json,application/json" hidden
            onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onAddTileset({kind: 'tileset', file});
            }} />
    );

    if (!tileset) {
        return (
            <div className="tme-empty">
                {t('此地图尚无瓦片集')}
                <button type="button" className="p2-text-button" disabled={readOnly} onClick={() => fileEl.current?.click()}>
                    <LuImagePlus size={14} />{t('从图片添加')}
                </button>
                <input ref={fileEl} type="file" accept="image/png,image/jpeg,image/svg+xml,image/gif,image/bmp" hidden
                    onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) {
                            onAddTileset({kind: 'file', file});
                        }
                    }} />
                <button type="button" className="p2-text-button" disabled={readOnly} onClick={() => tilesetFileEl.current?.click()}>
                    <LuImagePlus size={14} />{t('从瓦片集文件（JSON）…')}
                </button>
                {tilesetInput}
            </div>
        );
    }

    const tilesetItems = (): ContextMenuState['items'] => [
        {label: t('瓦片集设置'), onClick: () => setUi(spriteId, {setup: true, setupTool: 'look', inspect: null})},
        ...(isSourceReadOnly() ? [] : [{label: t('导出瓦片集'), children: tilesetExportItems(target, store, tileset)}]),
        {label: t('删除这套瓦片集'), dangerous: true, disabled: readOnly, onClick: () => onRemoveTileset(tileset)}
    ];
    const costumes: Any[] = target.sprite.costumes;
    const used = new Set(store.tilesets.map(item => item.costumeName));
    const spare = costumes.filter(costume => !used.has(costume.name));

    /** 指针在瓦片集那张图的哪一块上。 */
    const tileAt = (e: React.PointerEvent | React.MouseEvent): number => {
        const canvas = sheetEl.current?.querySelector('canvas');
        const box = canvas?.getBoundingClientRect();
        if (!box || box.width <= 0) {
            return 0;
        }
        const cell = box.width / Math.max(1, tileset.columns);
        const c = Math.floor((e.clientX - box.left) / cell);
        const r = Math.floor((e.clientY - box.top) / cell);
        if (c < 0 || r < 0 || c >= tileset.columns || r >= tileset.rows) {
            return 0;
        }
        return tileAtSheetCell(tileset, c, r);
    };

    return (
        <>
            <div className="tme-pal-head">
                <span className="tme-pal-pick" onContextMenu={e => {
                    e.preventDefault();
                    setMenu({x: e.clientX, y: e.clientY, items: tilesetItems()});
                }}>
                    {store.tilesets.length > 1 ? (
                        <Select
                            value={tileset.id}
                            options={store.tilesets.map(item => ({value: item.id, label: item.name}))}
                            onChange={id => {
                                update(spriteId, {tilesetId: id, stamp: null});
                                setSel(null);
                            }}
                        />
                    ) : (
                        <span className="tme-pal-name">
                            {tileset.name}<span className="tme-pal-dim">{t('{n} 块', {n: tileset.count})}</span>
                        </span>
                    )}
                </span>
                <button type="button" className="p2-icon" title={t('瓦片集设置：切法、碰撞、标签、动画、地形')}
                    onClick={() => setUi(spriteId, {setup: true, setupTool: 'look', inspect: null})}>
                    <LuSlidersHorizontal size={14} />
                </button>
                <TilesetExportButton target={target} store={store} tileset={tileset} />
                <button ref={addEl} type="button" className="p2-icon" title={t('添加瓦片集')} disabled={readOnly}
                    onClick={() => {
                        const box = addEl.current?.getBoundingClientRect();
                        setAdding(adding ? null : {x: (box?.right ?? 0) - 180, y: box?.bottom ?? 0});
                    }}><LuPlus size={14} /></button>
            </div>
            {tileset.image ? (
                <div
                    className="tme-sheet"
                    ref={sheetEl}
                    onPointerMove={e => {
                        const index = tileAt(e);
                        const name = index ? tileset.tiles[index]?.name : '';
                        setTip(name ? {x: e.clientX + 14, y: e.clientY + 16, text: name} : null);
                    }}
                    onPointerLeave={() => setTip(null)}
                    onContextMenu={e => {
                        e.preventDefault();
                        const index = tileAt(e);
                        if (index) {
                            setMenu({
                                x: e.clientX, y: e.clientY,
                                items: [
                                    {label: t('瓦片设置'), onClick: () => setUi(spriteId, {inspect: {kind: 'tile', tilesetId: tileset.id, index}})},
                                    {
                                        label: t('在瓦片集设置里看'),
                                        onClick: () => {
                                            update(spriteId, {tileIndex: index});
                                            setUi(spriteId, {setup: true, setupTool: 'look', inspect: {kind: 'tile', tilesetId: tileset.id, index}});
                                        }
                                    }
                                ]
                            });
                        }
                    }}
                >
                    <TileSheet
                        tileset={tileset}
                        selection={sel}
                        revision={revision}
                        onDown={(c, r) => {
                            // 点在大瓦片上选的是它整块，点在动画的后几帧上选的是第一帧
                            const index = tileAtSheetCell(tileset, c, r);
                            const range = rangeOfTile(tileset, index);
                            const whole = index !== (r * tileset.columns) + c + 1 || range.c1 > range.c0 ||
                                range.r1 > range.r0 ? index : 0;
                            start.current = {c, r, whole};
                            now.current = whole ? range : {c0: c, r0: r, c1: c, r1: r};
                            setSel(now.current);
                        }}
                        onDrag={(c, r) => {
                            const from = start.current;
                            if (from && from.whole && (c !== from.c || r !== from.r)) {
                                from.whole = 0;
                            }
                            if (from && !from.whole) {
                                now.current = {
                                    c0: Math.min(from.c, c), r0: Math.min(from.r, r),
                                    c1: Math.max(from.c, c), r1: Math.max(from.r, r)
                                };
                                setSel(now.current);
                            }
                        }}
                        onUp={() => {
                            const whole = start.current?.whole ?? 0;
                            start.current = null;
                            const range = now.current;
                            if (!range) {
                                return;
                            }
                            const next = whole ?
                                {width: 1, height: 1, tiles: [whole], tilesetId: tileset.id} :
                                stampFromPalette(tileset, range.c0, range.r0, range.c1, range.r1);
                            const first = next.tiles.find(x => x > 0) ?? 0;
                            update(spriteId, {stamp: next, tilesetId: tileset.id, flip: 0, tileIndex: first});
                            // 选了瓦片就是要画：手上不是能画的工具就换成画笔。右卡片开着在看瓦片的话跟过去
                            setUi(spriteId, {
                                tool: ['brush', 'rect', 'bucket'].includes(ui.tool) ? ui.tool : 'brush',
                                ...(ui.inspect?.kind === 'tile' && next.tiles.length === 1 && first ?
                                    {inspect: {kind: 'tile' as const, tilesetId: tileset.id, index: first}} : {})
                            });
                        }}
                    />
                </div>
            ) : <div className="tme-note">{t('瓦片集图片尚未加载完成。')}</div>}
            <Hand {...props} />
            {/* 卡片带毛玻璃，里面的 fixed 会以卡片为准、还被它裁掉：提示挂到 body 上 */}
            {tip ? createPortal(<div className="tme-tip" style={{left: tip.x, top: tip.y}}>{tip.text}</div>, document.body) : null}
            {adding ? (
                <Popover at={adding} title={t('添加瓦片集')} onClose={() => setAdding(null)}>
                    <div className="tme-menu">
                        <button type="button" onClick={() => {
                            setAdding(null);
                            fileEl.current?.click();
                        }}><LuImagePlus size={14} />{t('从图片…')}</button>
                        {spare.map(costume => (
                            <button key={costume.name} type="button" onClick={() => {
                                setAdding(null);
                                onAddTileset({kind: 'costume', name: costume.name});
                            }}><LuLayoutGrid size={14} />{t('用造型「{name}」', {name: displayName(costume.name)})}</button>
                        ))}
                        <button type="button" onClick={() => {
                            setAdding(null);
                            tilesetFileEl.current?.click();
                        }}><LuImagePlus size={14} />{t('从瓦片集文件（JSON）…')}</button>
                        <button type="button" onClick={() => {
                            setAdding(null);
                            onAddTileset({kind: 'blank'});
                        }}><LuSquare size={14} />{t('空白的一套，自己画')}</button>
                    </div>
                </Popover>
            ) : null}
            <input ref={fileEl} type="file" accept="image/png,image/jpeg,image/svg+xml,image/gif,image/bmp" hidden
                onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                        onAddTileset({kind: 'file', file});
                    }
                }} />
            {tilesetInput}
            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </>
    );

};

/* ---- 地形 ---- */

const TerrainTab: React.FC<Props> = ({spriteId, target, store, map, session, readOnly, revision}) => {
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const [renaming, setRenaming] = useState<{tileset: Tileset; terrain: Terrain; x: number; y: number; card: HTMLElement} | null>(null);
    const list: Array<{tileset: Tileset; terrain: Terrain}> = [];
    for (const tileset of store.tilesets) {
        for (const terrain of tileset.terrains) {
            list.push({tileset, terrain});
        }
    }
    const held = list.find(item => item.terrain.id === session.terrainId) ?? list[0] ?? null;
    const define = (tileset: Tileset | undefined, terrainId: string | null): void => {
        if (!tileset) {
            return;
        }
        update(spriteId, {tilesetId: tileset.id});
        setUi(spriteId, {setup: true, setupTool: 'terrain', setupTerrain: terrainId, inspect: null});
    };
    const startRename = (tileset: Tileset, terrain: Terrain, card: HTMLElement): void => {
        const box = card.getBoundingClientRect();
        setRenaming({tileset, terrain, x: box.left, y: box.bottom, card});
    };
    /** 右键「删除」和 Delete 键共用：先问一句。 */
    const askRemove = (tileset: Tileset, terrain: Terrain): void => {
        ask({
            title: t('删除地形「{name}」？', {name: terrain.name}),
            body: t('地图上已拼接的瓦片将保留，但不再自动拼接。'),
            okLabel: t('删除'),
            danger: true
        }).then(ok => ok && manager().removeTerrain(target, tileset, terrain)).catch(() => undefined);
    };
    if (!isFlat(map)) {
        return <div className="tme-empty">{t('此类网格不支持地形')}</div>;
    }
    if (!list.length) {
        return (
            <div className="tme-empty">
                {t('此瓦片集尚无地形')}
                <button type="button" className="p2-text-button" disabled={readOnly || !store.tilesets.length}
                    onClick={() => define(store.tilesets.find(x => x.id === session.tilesetId) ?? store.tilesets[0], null)}>
                    <LuPlus size={14} />{t('定义地形')}
                </button>
            </div>
        );
    }
    return (
        <>
            <div className="p2-cards">
                {list.map(({tileset, terrain}) => {
                    const region = terrainRegion(tileset, terrain);
                    return (
                        <Card
                            key={terrain.id}
                            name={terrain.name}
                            pixel
                            on={held?.terrain === terrain}
                            onClick={e => {
                                update(spriteId, {terrainId: terrain.id});
                                focusOnClick(e);
                            }}
                            onDoubleClick={e => !readOnly && startRename(tileset, terrain, e.currentTarget as HTMLElement)}
                            onKeyDown={e => itemKeys({
                                disabled: readOnly,
                                rename: () => startRename(tileset, terrain, e.currentTarget as HTMLElement),
                                remove: () => askRemove(tileset, terrain)
                            })(e)}
                            onContextMenu={e => {
                                e.preventDefault();
                                const card = e.currentTarget as HTMLElement;
                                setMenu({
                                    x: e.clientX, y: e.clientY,
                                    items: [
                                        {label: t('设置'), onClick: () => define(tileset, terrain.id)},
                                        {label: t('重命名'), hint: 'F2', disabled: readOnly, onClick: () => startRename(tileset, terrain, card)},
                                        {
                                            label: t('删除'), dangerous: true, hint: 'Delete', disabled: readOnly,
                                            onClick: () => askRemove(tileset, terrain)
                                        }
                                    ]
                                });
                            }}
                        ><RegionThumb tileset={tileset} {...region} size={72} revision={revision} /></Card>
                    );
                })}
                <AddCard title={t('定义新地形')} disabled={readOnly}
                    onClick={() => define(store.tilesets.find(x => x.id === session.tilesetId) ?? store.tilesets[0], null)} />
            </div>
            {renaming ? (
                <Popover at={renaming} title={t('地形的名字')} onClose={() => setRenaming(null)}>
                    <PopInput
                        className="tme-text"
                        defaultValue={renaming.terrain.name}
                        onKeyDown={e => {
                            if (e.key !== 'Enter') {
                                return;
                            }
                            const {tileset, terrain, card} = renaming;
                            const name = e.currentTarget.value.trim();
                            if (name && name !== terrain.name) {
                                // 积木按名字点地形：同一套瓦片集里不能重名（和右卡片里改名同一条规矩）
                                if (tileset.terrains.some(other => other !== terrain && other.name === name)) {
                                    toast.error(t('此名称不可用'));
                                    return;
                                }
                                updateTerrainOp(spriteId, target, tileset, terrain, {name});
                            }
                            setRenaming(null);
                            card.focus({preventScroll: true});
                        }}
                    />
                </Popover>
            ) : null}
            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </>
    );
};

/* ---- 图案 ---- */

/**
 * 浮层里的输入框。浮层是先量大小再摆位置的，挂上去那一刻还藏着，`autoFocus` 会落空；
 * 等它摆好了再把光标放进去、选中原来的字。
 */
const PopInput: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = props => {
    const el = useRef<HTMLInputElement>(null);
    useEffect(() => {
        const timer = window.setTimeout(() => {
            el.current?.focus();
            el.current?.select();
        }, 40);
        return () => window.clearTimeout(timer);
    }, []);
    return <input ref={el} {...props} />;
};

const PatternTab: React.FC<Props> = ({spriteId, target, store, map, layer, session, ui, readOnly, revision}) => {
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const [renaming, setRenaming] = useState<{pattern: Pattern; x: number; y: number; card: HTMLElement} | null>(null);
    const patterns = store.patterns ?? [];
    const source = patternSource(spriteId, map, layer);
    void session;
    const rename = (pattern: Pattern, card: HTMLElement): void => {
        const box = card.getBoundingClientRect();
        setRenaming({pattern, x: box.left, y: box.bottom, card});
    };
    if (!patterns.length && !source) {
        return <div className="tme-empty">{t('框选区域后，点击「保存为图案」')}</div>;
    }
    return (
        <>
            <div className="p2-cards">
                {patterns.map(pattern => (
                    <Card
                        key={pattern.id}
                        name={pattern.name}
                        pixel
                        title={`${pattern.width} × ${pattern.height}`}
                        on={holding(session.stamp, pattern)}
                        onClick={e => {
                            pickPattern(spriteId, pattern);
                            setUi(spriteId, {tool: ['brush', 'rect', 'bucket'].includes(ui.tool) ? ui.tool : 'brush'});
                            focusOnClick(e);
                        }}
                        onDoubleClick={e => !readOnly && rename(pattern, e.currentTarget as HTMLElement)}
                        onKeyDown={e => itemKeys({
                            disabled: readOnly,
                            rename: () => rename(pattern, e.currentTarget as HTMLElement),
                            remove: () => removePatternOp(spriteId, target, pattern)
                        })(e)}
                        onContextMenu={e => {
                            e.preventDefault();
                            const card = e.currentTarget as HTMLElement;
                            setMenu({
                                x: e.clientX, y: e.clientY,
                                items: [
                                    {label: t('重命名'), hint: 'F2', disabled: readOnly, onClick: () => rename(pattern, card)},
                                    {label: t('删除'), dangerous: true, hint: 'Delete', disabled: readOnly, onClick: () => removePatternOp(spriteId, target, pattern)}
                                ]
                            });
                        }}
                    >
                        <PatternThumb pattern={pattern} tileset={store.tilesets.find(x => x.id === pattern.tilesetId) ?? null}
                            size={72} revision={revision} />
                    </Card>
                ))}
                <AddCard
                    title={source ? t('将选区（或所持印章）保存为图案') : t('请先在地图上框选区域，或选择多个瓦片')}
                    disabled={readOnly || !source}
                    onClick={() => savePattern(spriteId, target, store, map, layer)}
                />
            </div>
            {renaming ? (
                <Popover at={renaming} title={t('图案的名字')} onClose={() => setRenaming(null)}>
                    <PopInput
                        className="tme-text"
                        defaultValue={renaming.pattern.name}
                        onKeyDown={e => {
                            if (e.key === 'Enter') {
                                const name = e.currentTarget.value.trim();
                                if (name) {
                                    manager().updatePattern(target, renaming.pattern, {name});
                                }
                                setRenaming(null);
                                // 键盘改完名，焦点回到这张卡上
                                renaming.card.focus({preventScroll: true});
                            }
                        }}
                    />
                </Popover>
            ) : null}
            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </>
    );
};

/* ---- 染色 ---- */

const hexOf = (tint: number[]): string =>
    `#${[0, 1, 2].map(i => Math.round(tint[i] * 255).toString(16).padStart(2, '0')).join('')}`;
const rgbaOf = (text: string): number[] => {
    const n = parseInt(text.slice(1, 7), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
};
/** 新加一种颜色时先给的那几个，轮着来：暖、冷、暗、绿。 */
const TINT_STARTS = ['#ffb873', '#8cb4ff', '#9a9a9a', '#9fe6a0', '#ff8a8a', '#d6a8ff'];

const TintTab: React.FC<Props> = ({spriteId, target, store, session, readOnly}) => {
    const tm = manager();
    const tints = store.tints ?? [];
    const [editing, setEditing] = useState<{index: number; anchor: DOMRect} | null>(null);
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const pick = (index: number): void => update(spriteId, {tintIndex: index});
    const remove = async (index: number): Promise<void> => {
        const used: number = tm.tintUsage(target, index);
        if (used > 0 && !(await ask({
            title: t('删除此颜色？'),
            body: t('有 {n} 格使用此颜色，删除后这些格子将恢复原色。', {n: used}),
            okLabel: t('删除'),
            danger: true
        }))) {
            return;
        }
        tm.removeTint(target, index);
        // 格子里记的号变了，之前的撤销记录对不上了
        update(spriteId, {undo: [], redo: [], tintIndex: 0});
    };
    return (
        <>
            <div className="tme-swatches">
                <button type="button" className={`tme-swatch is-none${session.tintIndex === 0 ? ' is-on' : ''}`}
                    title={t('移除染色')} onClick={() => pick(0)} />
                {tints.map((tint, i) => (
                    <button
                        key={i}
                        type="button"
                        className={`tme-swatch${session.tintIndex === i + 1 ? ' is-on' : ''}`}
                        style={{background: hexOf(tint)}}
                        title={t('双击修改此颜色')}
                        onClick={e => {
                            pick(i + 1);
                            focusOnClick(e);
                        }}
                        onDoubleClick={e => !readOnly && setEditing({index: i + 1, anchor: e.currentTarget.getBoundingClientRect()})}
                        // 颜色没有名字，只认 Delete
                        onKeyDown={itemKeys({disabled: readOnly, rename: null, remove: () => { remove(i + 1).catch(() => undefined); }})}
                        onContextMenu={e => {
                            e.preventDefault();
                            const anchor = e.currentTarget.getBoundingClientRect();
                            setMenu({
                                x: e.clientX, y: e.clientY,
                                items: [
                                    {label: t('修改颜色'), hint: t('双击'), disabled: readOnly, onClick: () => setEditing({index: i + 1, anchor})},
                                    {label: t('删除'), dangerous: true, hint: 'Delete', disabled: readOnly, onClick: () => { remove(i + 1).catch(() => undefined); }}
                                ]
                            });
                        }}
                    />
                ))}
                <button
                    type="button"
                    className="tme-swatch is-add"
                    disabled={readOnly || tints.length >= 127}
                    title={tints.length >= 127 ? t('最多 127 种颜色') : t('添加颜色')}
                    onClick={e => {
                        // 先加一种现成的颜色并拿在手上，拾色器接着改的就是它
                        const anchor = e.currentTarget.getBoundingClientRect();
                        let start = TINT_STARTS.find(hex => !tints.some(tint => hexOf(tint) === hex));
                        if (!start) {
                            start = `#${Math.floor((Math.random() * 0x7f7f7f) + 0x808080).toString(16)}`;
                        }
                        const index: number = tm.tintIndex(target, rgbaOf(start));
                        pick(index);
                        setEditing({index, anchor});
                    }}
                ><LuPlus size={14} /></button>
            </div>
            {editing && tints[editing.index - 1] ? (
                <ColourPicker
                    value={hexOf(tints[editing.index - 1])}
                    alpha={false}
                    anchor={editing.anchor}
                    onChange={hex => tm.setTint(target, editing.index, rgbaOf(hex))}
                    onClose={() => setEditing(null)}
                />
            ) : null}
            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </>
    );
};

/* ---- 标记的种类 ---- */

/** 一个种类都没有时给的几个常用名字。 */
const KIND_STARTS = [mark('出生点'), mark('敌人'), mark('宝箱'), mark('存档点'), mark('传送区')];

const MarkerKinds: React.FC<Props> = ({spriteId, target, map, session, ui, readOnly}) => {
    const kinds: Array<{type: string; n: number; area: boolean}> = [];
    for (const marker of markersOf(map)) {
        const kind = kinds.find(k => k.type === marker.type);
        if (kind) {
            kind.n++;
        } else {
            kinds.push({type: marker.type, n: 1, area: marker.w > 0 || marker.h > 0});
        }
    }
    if (session.objectType && !kinds.some(k => k.type === session.objectType)) {
        kinds.push({type: session.objectType, n: 0, area: false});
    }
    const hold = (type: string): void => {
        update(spriteId, {objectType: type, objectId: null});
        setUi(spriteId, {markTool: 'place', markSprite: null});
    };
    const sprites: Any[] = canPlaceSprites() ? engine.vm.runtime.targets.filter((x: Any) =>
        x.isOriginal && !x.isStage && x !== target && !mapOf(x)) : [];
    return (
        <>
            <div className="tme-pal-head"><span className="tme-pal-name">{t('种类')}</span></div>
            <div className="tme-kinds">
                {kinds.map(kind => (
                    <button
                        key={kind.type}
                        type="button"
                        className={`tme-kind${!ui.markSprite && session.objectType === kind.type ? ' is-on' : ''}`}
                        onClick={() => hold(kind.type)}
                    >
                        <i className={kind.area ? 'is-area' : ''} style={{background: markColour(kind.type), borderColor: markColour(kind.type)}} />
                        <b>{kind.type}</b>
                        {kind.n ? <span className="tme-count">{kind.n}</span> : null}
                    </button>
                ))}
                <input
                    className="tme-text"
                    placeholder={t('＋ 新种类')}
                    disabled={readOnly}
                    onKeyDown={e => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                            const name = e.currentTarget.value.trim();
                            if (name) {
                                e.currentTarget.value = '';
                                e.currentTarget.blur();
                                hold(name);
                            }
                        }
                    }}
                />
                {kinds.length === 0 ? (
                    <div className="p2-tags">
                        {KIND_STARTS.map(name => (
                            <Tag key={name} disabled={readOnly} onClick={() => hold(t(name))}>{t(name)}</Tag>
                        ))}
                    </div>
                ) : null}
            </div>
            {sprites.length ? (
                <>
                    <div className="tme-pal-head" style={{borderTop: '1px solid var(--p2-hairline)', height: 34, marginTop: 4}}>
                        <span className="tme-pal-name">{t('放置角色')}<span className="tme-pal-dim">{t('开始时出现在此处')}</span></span>
                    </div>
                    <div className="p2-cards">
                        {sprites.map(sprite => (
                            <Card
                                key={sprite.id}
                                name={sprite.getName()}
                                on={ui.markSprite === sprite.getName()}
                                disabled={readOnly}
                                onClick={() => {
                                    update(spriteId, {objectType: sprite.getName(), objectId: null});
                                    setUi(spriteId, {markTool: 'place', markSprite: sprite.getName()});
                                }}
                            ><SpriteThumb target={sprite} /></Card>
                        ))}
                    </div>
                </>
            ) : null}
        </>
    );
};

/* ---- 规则层的规则 ---- */

const ANY = 0;
const FILLED = 1;
const EMPTY = 2;

const Rules: React.FC<Props> = ({spriteId, target, store, map, layer, tileset, session, readOnly, revision}) => {
    const tm = manager();
    const auto = layer?.auto;
    const ruleset: Ruleset | undefined = (store.rulesets ?? []).find(item => item.id === auto?.rules);
    if (!layer || !auto || !ruleset) {
        return null;
    }
    const sheet = store.getTileset(ruleset.tilesetId ?? '') ?? null;
    const source = map.layers.find(item => item.id === auto.source);
    // 手上拿着的瓦片：在瓦片面板上选的那几块（得是这套规则用的瓦片集）
    const held: number[] = sheet && session.stamp && session.stamp.tilesetId === sheet.id ?
        [...new Set(session.stamp.tiles.filter(index => index > 0))] : [];
    const save = (rules: Rule[]): void => tm.updateRuleset(target, ruleset, {rules});
    const patch = (at: number, change: Partial<Rule>): void =>
        save(ruleset.rules.map((rule, i) => (i === at ? {...rule, ...change} : rule)));
    const add = (): void => save([...ruleset.rules, {
        // 新的一条：这一格有东西就铺手上这块
        id: '', size: 3, cells: [ANY, ANY, ANY, ANY, FILLED, ANY, ANY, ANY, ANY], out: held.slice(0, 16), chance: 100,
        flipX: false, flipY: false
    }]);
    const move = (at: number, by: number): void => {
        const next = ruleset.rules.slice();
        const [rule] = next.splice(at, 1);
        next.splice(at + by, 0, rule);
        save(next);
    };
    const resize = (at: number, size: number): void => {
        const rule = ruleset.rules[at];
        if (rule.size === size) {
            return;
        }
        // 正中间对正中间，多出来的不管、放不下的丢掉
        const cells = new Array(size * size).fill(ANY);
        const shift = (size - rule.size) / 2;
        for (let y = 0; y < rule.size; y++) {
            for (let x = 0; x < rule.size; x++) {
                const nx = x + shift;
                const ny = y + shift;
                if (nx >= 0 && ny >= 0 && nx < size && ny < size) {
                    cells[(ny * size) + nx] = rule.cells[(y * rule.size) + x];
                }
            }
        }
        patch(at, {size, cells});
    };
    const setCell = (at: number, i: number, value: number): void => {
        const cells = ruleset.rules[at].cells.slice();
        cells[i] = value;
        patch(at, {cells});
    };
    void tileset;
    return (
        <>
            <div className="tme-pal-head">
                <span className="tme-pal-name">{t('规则')}<span className="tme-pal-dim">{t('依据「{name}」', {name: source?.name ?? ''})}</span></span>
                <button type="button" className="p2-icon" title={t('选择瓦片：先在瓦片中选定规则要放置的瓦片')}
                    onClick={() => setUi(spriteId, {pickTiles: true, content: 'tiles'})}><LuShapes size={14} /></button>
                <button type="button" className="p2-icon" disabled={readOnly}
                    title={held.length ? t('添加规则：此格非空时放置所持瓦片') : t('添加规则（请先选择瓦片，新规则将放置该瓦片）')}
                    onClick={add}><LuPlus size={14} /></button>
            </div>
            {ruleset.rules.length === 0 ? (
                <div className="tme-empty">{t('暂无规则。选择瓦片后点击「＋」，「{name}」中非空的格子将放置该瓦片', {name: source?.name ?? ''})}</div>
            ) : null}
            <div className="tme-rules">
                {ruleset.rules.map((rule, at) => (
                    <div key={rule.id || at} className="tme-rule">
                        <div className={`tme-rule-grid is-${rule.size}`} style={{gridTemplateColumns: `repeat(${rule.size}, auto)`}}>
                            {rule.cells.map((value, i) => {
                                const tile = value > 2 ? (value - 3) >> 1 : 0;
                                const not = value > 2 && ((value - 3) & 1) === 1;
                                const centre = i === (rule.cells.length - 1) / 2;
                                return (
                                    <button
                                        key={i}
                                        type="button"
                                        disabled={readOnly}
                                        className={`tme-rule-cell${value === FILLED ? ' is-filled' : value === EMPTY ? ' is-empty' : ''}${
                                            centre ? ' is-centre' : ''}${not ? ' is-not' : ''}`}
                                        title={value === FILLED ? t('非空') : value === EMPTY ? t('空') :
                                            value > 2 ? (not ? t('不是此瓦片') : t('恰为此瓦片')) :
                                                t('不限。单击：非空 / 空；右键：恰为所持瓦片 / 不是')}
                                        onClick={() => setCell(at, i, value === ANY ? FILLED : value === FILLED ? EMPTY : ANY)}
                                        onContextMenu={e => {
                                            e.preventDefault();
                                            const one = held[0];
                                            if (!one) {
                                                return;
                                            }
                                            // 正好是手上这块 → 不是手上这块 → 不管
                                            setCell(at, i, value === 3 + (2 * one) ? 4 + (2 * one) : value === 4 + (2 * one) ? ANY : 3 + (2 * one));
                                        }}
                                    >{tile ? <TileThumb tileset={sheet} index={tile} size={rule.size === 5 ? 13 : 18} revision={revision} /> : null}</button>
                                );
                            })}
                        </div>
                        <span className="tme-rule-arrow">→</span>
                        <div className="tme-rule-out">
                            {rule.out.map((index, k) => (
                                <button
                                    key={`${index}:${k}`} type="button" className="tme-rule-tile" title={t('单击移除')} disabled={readOnly}
                                    onClick={() => patch(at, {out: rule.out.filter((_, j) => j !== k)})}
                                ><TileThumb tileset={sheet} index={index} size={26} revision={revision} /></button>
                            ))}
                            {rule.out.length === 0 ? <span className="tme-count">{t('不放置任何瓦片')}</span> : null}
                            <button
                                type="button" className="tme-rule-tile is-add" disabled={readOnly || held.length === 0 || rule.out.length >= 16}
                                title={held.length ? t('加入所持瓦片；有多个时随机选用其一') : t('请先选择瓦片')}
                                onClick={() => patch(at, {out: [...rule.out, ...held].slice(0, 16)})}
                            ><LuPlus size={12} /></button>
                        </div>
                        <div className="tme-rule-side">
                            <button type="button" className="p2-icon" disabled={readOnly || at === 0} title={t('上移：优先检查')}
                                onClick={() => move(at, -1)}><LuArrowUp size={12} /></button>
                            <button type="button" className="p2-icon" disabled={readOnly || at === ruleset.rules.length - 1} title={t('下移')}
                                onClick={() => move(at, 1)}><LuArrowDown size={12} /></button>
                        </div>
                        <div className="tme-rule-opts">
                            <Segmented
                                value={String(rule.size)}
                                title={t('检查范围')}
                                disabled={readOnly}
                                options={[{value: '1', label: '1'}, {value: '3', label: '3'}, {value: '5', label: '5'}]}
                                onChange={value => resize(at, Number(value))}
                            />
                            <button type="button" className={`p2-icon${rule.flipX ? ' is-on' : ''}`} disabled={readOnly}
                                title={t('同时匹配左右翻转，瓦片随之翻转')}
                                onClick={() => patch(at, {flipX: !rule.flipX})}><LuFlipHorizontal2 size={14} /></button>
                            <button type="button" className={`p2-icon${rule.flipY ? ' is-on' : ''}`} disabled={readOnly}
                                title={t('同时匹配上下翻转，瓦片随之翻转')}
                                onClick={() => patch(at, {flipY: !rule.flipY})}><LuFlipVertical2 size={14} /></button>
                            <NumberField
                                value={rule.chance} min={0} max={100} suffix="%" disabled={readOnly}
                                title={t('匹配后的放置概率；未命中时继续检查下一条规则')}
                                onChange={chance => patch(at, {chance: Math.round(chance)})}
                            />
                            <span style={{flex: '1 1 auto'}} />
                            <button type="button" className="p2-icon" disabled={readOnly} title={t('删除此规则')}
                                onClick={() => save(ruleset.rules.filter((_, i) => i !== at))}><LuTrash2 size={14} /></button>
                        </div>
                    </div>
                ))}
            </div>
        </>
    );
};

/* ---- 总装 ---- */

const PaintBox: React.FC<Props> = props => {
    const {spriteId, layer, ui} = props;
    if (ui.markers) {
        return <div className="tme-pal"><MarkerKinds {...props} /></div>;
    }
    if (layer?.auto && !ui.pickTiles) {
        return <div className="tme-pal"><Rules {...props} /></div>;
    }
    return (
        <div className="tme-pal">
            {layer?.auto ? (
                <div className="tme-pal-head">
                    <span className="tme-pal-name">{t('选择瓦片')}<span className="tme-pal-dim">{t('供规则使用')}</span></span>
                    <button type="button" className="p2-text-button is-primary" style={{height: 24}}
                        onClick={() => setUi(spriteId, {pickTiles: false})}>{t('返回规则')}</button>
                </div>
            ) : (
                <div className="tme-tabs">
                    <Segmented
                        value={ui.content}
                        options={TABS.map(tab => ({value: tab.value, label: t(tab.label)}))}
                        onChange={content => setUi(spriteId, {
                            content,
                            // 地形、染色只有画笔、矩形、油漆桶能画
                            tool: ['brush', 'rect', 'bucket'].includes(ui.tool) ? ui.tool : 'brush'
                        })}
                    />
                </div>
            )}
            {layer?.auto || ui.content === 'tiles' ? <TilesTab {...props} /> :
                ui.content === 'terrain' ? <TerrainTab {...props} /> :
                    ui.content === 'pattern' ? <PatternTab {...props} /> : <TintTab {...props} />}
        </div>
    );
};

export default PaintBox;
