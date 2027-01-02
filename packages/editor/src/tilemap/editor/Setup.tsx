import React, {useEffect, useRef, useState} from 'react';
import {LuArrowLeft, LuPencil, LuUpload} from 'react-icons/lu';
import {Field, NumberField, Select} from '@/paint2/ui/bits';
import {AddCard, Card, Fold, Switch} from '@/paint2/ui/kit';
import {toast} from '@/ui/toast';
import {t} from '@/i18n';
import {
    PLATFORM, SOLID, TAG_BASE, bitsPatch, manager, placeTerrainLayout, replaceTilesetImage, tagNames, terrainTilesOf, tileBits,
    type Terrain, type TilemapStore, type Tileset
} from '../api';
import {recordTerrainOp, recordTilesOp, tileSnapshot, updateTerrainOp} from '../ops';
import TileSheet, {rangeOfTile, tileAtSheetCell, type TileRange} from '../Palette';
import {update, type Session} from '../session';
import {openInPaint} from './actions';
import {terrainRegion} from './PaintBox';
import {TilesetExportButton} from './TilesetIO';
import {propertyBrush} from './propertyBrush';
import {setUi, type Ui} from './state';
import {freshMask, layoutById, layoutsSized, zoneAt} from './terrainEdit';
import {RegionThumb} from './thumbs';
import {displayName} from '@/vm/displayName';

/**
 * 瓦片集设置：画布的位置换成放大的瓦片图，外框不动。
 *
 * 默认的工具是「选择」——点一块只是看它的设置，不改它（以前点一下就把当前的标志刷上去了）。
 * 要成片地改，先拿起「刷碰撞」「刷标签」「刷属性」，松手记成一步撤销。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 标签在瓦片图上涂的颜色，按位号轮着用。第 0 位实心、第 1 位平台。 */
export const TAG_COLOURS = ['#fa594c', '#ffb454', '#b58cff', '#2d8cff', '#ff6b9a', '#3ecf8e', '#f2d544', '#5cd6e0'];

/** 瓦片图放大的范围。真正的上限还要看图多大：画布边长超过一万多像素浏览器就画不出来了。 */
const SHEET_ZOOM_MIN = 0.25;
const SHEET_ZOOM_MAX = 8;
/** 瓦片图画布的边长上限（CSS 像素；高分屏乘上去仍在浏览器能画的范围里）。 */
const SHEET_PX_LIMIT = 12000;

export const clampSheetZoom = (zoom: number): number => Math.max(SHEET_ZOOM_MIN, Math.min(SHEET_ZOOM_MAX, zoom));

/** 瓦片图上一格的边长：进来时让整张图大约 560 像素宽，再乘放大倍数。 */
const sheetCell = (tileset: Tileset, zoom: number): number => {
    const columns = Math.max(1, tileset.columns);
    const rows = Math.max(1, tileset.rows);
    const base = Math.max(12, Math.min(96, Math.floor(560 / columns)));
    const aspect = tileset.tileHeight / Math.max(1, tileset.tileWidth);
    const room = Math.min(SHEET_PX_LIMIT / (columns * base), SHEET_PX_LIMIT / (rows * base * aspect));
    return Math.max(4, Math.round(base * Math.min(clampSheetZoom(zoom), room)));
};

/**
 * 把一块瓦片设成占 w × h 格（1 × 1 是变回一格）。右卡片的「大小」和「合成大瓦片」工具共用。
 * 脚底默认在最下面一排的中间；动画留着，帧数截到新大小放得下的。
 */
export const spanPatch = (tileset: Tileset, index: number, w: number, h: number): Record<string, unknown> => {
    const info = tileset.tiles[index] ?? {};
    const frames = Math.max(1, info.frames ?? 1);
    if (w <= 1 && h <= 1) {
        // 变回一格：二维排的那两项不留，免得 1×1 的动画按大瓦片的排法跳格
        return frames > 1 ?
            {span: null, origin: null, animColumns: 0, animGap: null,
                frames: Math.min(frames, tileset.frameRoomOf(index, {...info, span: undefined, animColumns: 0, animGap: null}))} :
            {span: null, origin: null};
    }
    const c = Math.floor((w - 1) / 2);
    const next: Record<string, unknown> = {span: [w, h], origin: [-c * tileset.tileWidth, -(h - 1) * tileset.tileHeight]};
    if (frames > 1) {
        // 大瓦片按二维排（帧距不用了）
        next.step = 0;
        next.frames = Math.min(frames, tileset.frameRoomOf(index, {...info, span: [w, h], step: 0}));
    }
    return next;
};

interface Props {
    spriteId: string;
    target: Any;
    store: TilemapStore;
    tileset: Tileset;
    session: Session;
    ui: Ui;
    readOnly: boolean;
    revision: number;
}

/** 起一个这套瓦片集里没用过的地形名。 */
const freshTerrainName = (tileset: Tileset): string => {
    let name = t('地形');
    for (let n = 2; tileset.terrains.some(item => item.name === name); n++) {
        name = `${t('地形')} ${n}`;
    }
    return name;
};

/** 左卡片：这套瓦片集的切法，和它的几种地形。 */
export const SetupSide: React.FC<Props> = ({spriteId, target, store, tileset, session, ui, readOnly, revision}) => {
    const tm = manager();
    const fileEl = useRef<HTMLInputElement>(null);
    const costumes: Any[] = target.sprite.costumes;
    const leave = (): void => setUi(spriteId, {setup: false, inspect: null, setupJoin: false});
    const set = (patch: Record<string, unknown>): void => tm.updateTileset(target, tileset, patch);
    const pickTerrain = (terrain: Terrain): void => setUi(spriteId, {
        setupTool: 'terrain', setupTerrain: terrain.id, inspect: {kind: 'terrain', tilesetId: tileset.id, id: terrain.id},
        setupTerrainPick: null, setupCandidates: null
    });
    const addTerrain = (): void => {
        // 新地形还没有瓦片：下一步是在图上框住它那一片，按大小认排法
        const made: Terrain = tm.addTerrain(target, tileset, {
            name: freshTerrainName(tileset), mode: 'blob', at: session.tileIndex >= 1 ? session.tileIndex : 1, tiles: {}
        });
        pickTerrain(made);
        setUi(spriteId, {setupTerrainPick: 'region'});
    };
    return (
        <>
            <div className="tme-setup-head">
                <button type="button" className="p2-icon" title={t('返回地图  Esc')} onClick={leave}><LuArrowLeft size={16} /></button>
                <b>{t('瓦片集设置')}</b>
                <button type="button" className="p2-text-button is-primary" style={{height: 26}} onClick={leave}>{t('完成')}</button>
            </div>
            <div className="tme-setup-form">
                <Fold id="tilemap.setup.slice" title={t('切分方式')}>
                    {store.tilesets.length > 1 ? (
                        <Field label={t('哪一套')}>
                            <Select
                                value={tileset.id}
                                options={store.tilesets.map(item => ({value: item.id, label: item.name}))}
                                onChange={id => {
                                    update(spriteId, {tilesetId: id, tileIndex: 0, stamp: null});
                                    setUi(spriteId, {inspect: null, setupTerrain: null});
                                }}
                            />
                        </Field>
                    ) : null}
                    <Field label={t('名字')}>
                        <input
                            className="tme-text"
                            key={tileset.name}
                            defaultValue={tileset.name}
                            disabled={readOnly}
                            onBlur={e => {
                                const name = e.target.value.trim();
                                if (name && name !== tileset.name) {
                                    set({name});
                                } else {
                                    e.target.value = tileset.name;
                                }
                            }}
                            onKeyDown={e => {
                                e.stopPropagation();
                                if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                }
                            }}
                        />
                    </Field>
                    <Field label={t('图片')} title={t('瓦片集的图是这个角色的一张造型')}>
                        <Select
                            value={tileset.costumeName ?? ''}
                            disabled={readOnly}
                            options={costumes.map(costume => ({value: costume.name as string, label: displayName(costume.name as string)}))}
                            onChange={costumeName => set({costumeId: null, costumeName})}
                        />
                    </Field>
                    <Field label={t('格子大小')}>
                        <NumberField value={tileset.tileWidth} label={t('宽')} min={1} max={1024} disabled={readOnly}
                            onChange={value => set({tileWidth: Math.max(1, Math.round(value))})} />
                        <NumberField value={tileset.tileHeight} label={t('高')} min={1} max={1024} disabled={readOnly}
                            onChange={value => set({tileHeight: Math.max(1, Math.round(value))})} />
                    </Field>
                    <Field label={t('留空')} title={t('格子之间的间距与图片四周的边距')}>
                        <NumberField value={tileset.spacing} label={t('间')} min={0} max={256} disabled={readOnly}
                            onChange={value => set({spacing: Math.max(0, Math.round(value))})} />
                        <NumberField value={tileset.margin} label={t('边')} min={0} max={256} disabled={readOnly}
                            onChange={value => set({margin: Math.max(0, Math.round(value))})} />
                    </Field>
                    <Field label={t('平滑')} title={t('放大时平滑像素。像素画建议关闭，手绘大图建议开启')}>
                        <Switch on={Boolean(tileset.smooth)} disabled={readOnly} onChange={smooth => set({smooth})} />
                    </Field>
                    <div className="tme-foot">
                        <button type="button" className="p2-text-button" onClick={() => openInPaint(target, tileset)}><LuPencil size={14} />{t('在画板中绘制')}</button>
                        <button type="button" className="p2-text-button" disabled={readOnly} onClick={() => fileEl.current?.click()}>
                            <LuUpload size={14} />{t('替换图片')}
                        </button>
                        <TilesetExportButton target={target} store={store} tileset={tileset} labeled />
                    </div>
                </Fold>
            </div>
            <div className="tme-pal">
                <div className="tme-pal-head" style={{height: 36}}>
                    <span className="tme-pal-name">{t('地形')}<span className="tme-pal-dim">{t('边角自动拼接')}</span></span>
                </div>
                <div className="p2-cards">
                    {tileset.terrains.map(terrain => (
                        <Card
                            key={terrain.id}
                            name={terrain.name}
                            pixel
                            on={ui.setupTool === 'terrain' && ui.setupTerrain === terrain.id}
                            onClick={() => pickTerrain(terrain)}
                        ><RegionThumb tileset={tileset} {...terrainRegion(tileset, terrain)} size={72} revision={revision} /></Card>
                    ))}
                    <AddCard title={t('新地形：框选已绘制的边角瓦片，绘制地图时将自动拼接边角')} disabled={readOnly} onClick={addTerrain} />
                </div>
            </div>
            <input ref={fileEl} type="file" accept="image/png,image/jpeg,image/svg+xml,image/gif,image/bmp" hidden
                onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                        replaceTilesetImage(target, tileset, file).catch(error =>
                            toast.error((error as Error).message || t('图片替换失败')));
                    }
                }} />
        </>
    );
};

/** 画布的位置：放大的瓦片图。 */
export const SetupView: React.FC<Props> = ({spriteId, target, store, tileset, session, ui, readOnly, revision}) => {
    const tm = manager();
    const viewEl = useRef<HTMLDivElement>(null);
    /** 缩放时指针底下那一点：换了大小以后把它挪回指针底下。 */
    const anchor = useRef<{fx: number; fy: number; px: number; py: number} | null>(null);
    /** 按住空格、或者按住中键：拖着走。 */
    const spaceHeld = useRef(false);
    const pan = useRef<{x: number; y: number; left: number; top: number} | null>(null);
    const [panning, setPanning] = useState(false);
    const cell = sheetCell(tileset, ui.setupZoom);
    const zoomRef = useRef(ui.setupZoom);
    zoomRef.current = ui.setupZoom;
    /** 以屏幕上的 (px, py) 为中心换到 next 倍。 */
    const zoomAt = (next: number, px: number, py: number): void => {
        const canvas = viewEl.current?.querySelector('canvas');
        const rect = canvas?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
            anchor.current = {fx: (px - rect.left) / rect.width, fy: (py - rect.top) / rect.height, px, py};
        }
        setUi(spriteId, {setupZoom: clampSheetZoom(next)});
    };
    const zoomAtRef = useRef(zoomAt);
    zoomAtRef.current = zoomAt;
    // 滚轮放大缩小，和地图画布一样（触控板捏合是带 Ctrl 的滚轮，也走这里）；挪着看用空格 / 中键拖。
    // React 的 onWheel 是被动的，拦不住浏览器自己的滚动和整页缩放，所以挂原生的
    const hasImage = Boolean(tileset.image);
    useEffect(() => {
        const el = viewEl.current;
        if (!el) {
            return undefined;
        }
        const onWheel = (e: WheelEvent): void => {
            e.preventDefault();
            // 捏合给的 deltaY 小，乘得狠一点；鼠标一格和地图画布的手感一样
            const rate = e.ctrlKey || e.metaKey ? 0.0025 : 0.0015;
            zoomAtRef.current(zoomRef.current * Math.exp(-e.deltaY * rate), e.clientX, e.clientY);
        };
        el.addEventListener('wheel', onWheel, {passive: false});
        return () => el.removeEventListener('wheel', onWheel);
    }, [hasImage]);
    // 换了大小：瓦片图的画布在它自己的 effect 里改尺寸，这里在它之后把刚才指针下那一点挪回去
    useEffect(() => {
        const a = anchor.current;
        const el = viewEl.current;
        const canvas = el?.querySelector('canvas');
        anchor.current = null;
        if (!a || !el || !canvas) {
            return;
        }
        const rect = canvas.getBoundingClientRect();
        el.scrollLeft += rect.left + (a.fx * rect.width) - a.px;
        el.scrollTop += rect.top + (a.fy * rect.height) - a.py;
    }, [cell]);
    useEffect(() => {
        const down = (e: KeyboardEvent): void => {
            const tag = (e.target as HTMLElement | null)?.tagName;
            if (e.code === 'Space' && !e.repeat && tag !== 'INPUT' && tag !== 'TEXTAREA' &&
                viewEl.current?.closest('.tme')?.contains(document.activeElement)) {
                spaceHeld.current = true;
                setPanning(true);
                e.preventDefault();
            }
        };
        const up = (e: KeyboardEvent): void => {
            if (e.code === 'Space') {
                spaceHeld.current = false;
                if (!pan.current) {
                    setPanning(false);
                }
            }
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
        };
    }, []);
    /** 地形工具「框一片」正在拖的框；「套用排法」指针下的那一块（虚影的左上角）。 */
    const [region, setRegion] = useState<TileRange | null>(null);
    const regionFrom = useRef<[number, number] | null>(null);
    const [hover, setHover] = useState(0);
    /** 地形工具「点连接」这一笔：刷的是哪种（加上还是去掉），改到哪儿了，开始前是什么样（撤销用）。 */
    const linkStroke = useRef<{on: boolean; transition: boolean; tiles: Record<string, number>; before: Record<string, unknown>; touched: Set<string>} | null>(null);
    /** 这一笔是在刷上还是在擦掉：看按下的那一块原来是不是已经是这个样子。 */
    const stroke = useRef<{
        setting: boolean;
        touched: Set<number>;
        col: number;
        row: number;
        before: Array<[number, Record<string, unknown>]>;
        after: Array<[number, Record<string, unknown>]>;
    } | null>(null);
    if (!tileset.image) {
        return <div className="tme-setup-view"><div className="tme-note">{t('造型尚未加载完成')}</div></div>;
    }
    const terrain = ui.setupTool === 'terrain' ? tileset.terrains.find(item => item.id === ui.setupTerrain) ?? null : null;
    const tagBit = 1 << (ui.setupTag + TAG_BASE);
    const property = ui.setupTool === 'property' ?
        propertyBrush(ui.propertyName, ui.propertyValue, ui.propertyMode === 'erase') : null;

    /** 这块瓦片是不是已经是手上这把刷子要刷成的样子。 */
    const matches = (index: number): boolean => {
        const bits = tileBits(tileset, index);
        if (ui.setupTool === 'tag') {
            return (bits & tagBit) !== 0;
        }
        if (ui.setupCollide === 'solid') {
            return (bits & SOLID) !== 0 && (tileset.tiles[index]?.shape || '') === ui.setupShape;
        }
        if (ui.setupCollide === 'platform') {
            return (bits & PLATFORM) !== 0 && (bits & SOLID) === 0;
        }
        return false;
    };
    const brush = (c: number, r: number): void => {
        const now = stroke.current;
        // 落在大瓦片上（或者动画的后几帧上）：改的是那一整块
        const index = tileAtSheetCell(tileset, c, r);
        if (!now || index > tileset.count || now.touched.has(index)) {
            return;
        }
        now.touched.add(index);
        const bits = tileBits(tileset, index);
        let patch: Record<string, unknown>;
        if (property) {
            const change = property.patch(tileset.tiles[index]?.props);
            if (!change) return;
            patch = change;
        } else if (ui.setupTool === 'tag') {
            patch = bitsPatch(store, now.setting ? bits | tagBit : bits & ~tagBit);
        } else {
            const cleared = bits & ~(SOLID | PLATFORM);
            const want = now.setting ? ui.setupCollide : 'none';
            patch = want === 'solid' ? {...bitsPatch(store, cleared | SOLID), shape: ui.setupShape, poly: null} :
                // 不再实心的瓦片，形状也不留
                {...bitsPatch(store, want === 'platform' ? cleared | PLATFORM : cleared), shape: '', poly: null};
        }
        now.before.push([index, tileSnapshot(tileset, index, patch)]);
        now.after.push([index, patch]);
        tm.setTile(target, tileset, index, patch);
    };

    let highlightFlag = -1;
    if (ui.setupTool === 'collide') {
        highlightFlag = ui.setupCollide === 'platform' ? 1 : 0;
    } else if (ui.setupTool === 'tag') {
        highlightFlag = ui.setupTag + TAG_BASE;
    }
    const selected = session.tileIndex >= 1 && session.tileIndex <= tileset.count ? rangeOfTile(tileset, session.tileIndex) : null;
    const placing = terrain && ui.setupTerrainPick && ui.setupTerrainPick !== 'region' ? layoutById(ui.setupTerrainPick) : null;

    /**
     * 点连接落在哪块瓦片的哪一处：大瓦片整块算一块，九宫按整块分（不然点它右下那一格，记到的是
     * 一块不存在的瓦片上）。返回 [瓦片号, 块内 x 0–1, 块内 y 0–1]。
     */
    const linkAt = (c: number, r: number, fx: number, fy: number): [number, number, number] => {
        const index = tileAtSheetCell(tileset, c, r);
        const range = rangeOfTile(tileset, index);
        const w = range.c1 - range.c0 + 1;
        const h = range.r1 - range.r0 + 1;
        return [index, (c - range.c0 + fx) / w, (r - range.r0 + fy) / h];
    };
    /** 点连接：这一块的这一处（边、角、中间）改成 on。没在这种地形里的块先加进来。 */
    const link = (c: number, r: number, fx: number, fy: number): void => {
        const now = linkStroke.current;
        if (!terrain || !now) {
            return;
        }
        const [index, zx, zy] = linkAt(c, r, fx, fy);
        const zone = zoneAt(terrain.mode, zx, zy);
        if (zone === null || index > tileset.count || now.touched.has(`${index}:${zone}`)) {
            return;
        }
        now.touched.add(`${index}:${zone}`);
        const tiles = now.tiles;
        const has = index in tiles;
        if (zone === 'center') {
            if (now.transition) return;
            if (now.on && !has) {
                tiles[index] = freshMask(terrain.mode);
            } else if (!now.on && has) {
                delete tiles[index];
            } else {
                return;
            }
        } else {
            if (!has && !now.on) {
                return;
            }
            const mask = has ? tiles[index] : freshMask(terrain.mode);
            const bits = zone | (zone << 8);
            const next = (mask & ~bits) | (now.on ? (now.transition ? bits : zone) : 0);
            if (has && next === mask) {
                return;
            }
            tiles[index] = next;
        }
        tm.updateTerrain(target, tileset, terrain, {tiles: {...tiles}});
    };
    /** 框好了一片：大小对得上的排法套第一种，几种都对得上的留给右卡片换。 */
    const finishRegion = (range: TileRange): void => {
        if (!terrain) {
            return;
        }
        const at = (range.r0 * tileset.columns) + range.c0 + 1;
        const fits = layoutsSized(range.c1 - range.c0 + 1, range.r1 - range.r0 + 1);
        setUi(spriteId, {
            setupTerrainPick: null,
            setupCandidates: {at, w: range.c1 - range.c0 + 1, h: range.r1 - range.r0 + 1, ids: fits.map(item => item.id)},
            inspect: {kind: 'terrain', tilesetId: tileset.id, id: terrain.id}
        });
        if (fits.length) {
            updateTerrainOp(spriteId, target, tileset, terrain, {mode: fits[0].mode, tiles: placeTerrainLayout(tileset, fits[0], at), at});
        }
    };

    /** 合成大瓦片：框好了一片，整片合成一块，或者按宽高一块块切开。 */
    const finishSpan = (range: TileRange): void => {
        const columns = Math.max(1, tileset.columns);
        const blocks: Array<[number, number, number, number]> = [];
        if (ui.setupSpanMode === 'whole') {
            blocks.push([range.c0, range.r0, range.c1 - range.c0 + 1, range.r1 - range.r0 + 1]);
        } else {
            const bw = Math.max(1, ui.setupSpanW);
            const bh = Math.max(1, ui.setupSpanH);
            for (let r = range.r0; r + bh - 1 <= range.r1; r += bh) {
                for (let c = range.c0; c + bw - 1 <= range.c1; c += bw) {
                    blocks.push([c, r, bw, bh]);
                }
            }
        }
        if (blocks.length === 0) {
            toast.info(t('框小了，放不下一块 {w} × {h} 的', {w: ui.setupSpanW, h: ui.setupSpanH}));
            return;
        }
        const before: Array<[number, Record<string, unknown>]> = [];
        const after: Array<[number, Record<string, unknown>]> = [];
        const change = (index: number, patch: Record<string, unknown>): void => {
            before.push([index, tileSnapshot(tileset, index, patch)]);
            after.push([index, patch]);
            tm.setTile(target, tileset, index, patch);
        };
        for (const [c0, r0, bw, bh] of blocks) {
            // 框进来的别的块原来自己是大瓦片的，拆回一格：不然两块大瓦片叠在同一片图上
            for (let r = r0; r < r0 + bh; r++) {
                for (let c = c0; c < c0 + bw; c++) {
                    const index = (r * columns) + c + 1;
                    if ((r !== r0 || c !== c0) && index <= tileset.count && tileset.tiles[index]?.span) {
                        change(index, spanPatch(tileset, index, 1, 1));
                    }
                }
            }
            const head = (r0 * columns) + c0 + 1;
            if (head <= tileset.count) {
                change(head, spanPatch(tileset, head, bw, bh));
            }
        }
        recordTilesOp(spriteId, target, tileset, before, after);
        const first = (blocks[0][1] * columns) + blocks[0][0] + 1;
        update(spriteId, {tileIndex: first});
        setUi(spriteId, {inspect: {kind: 'tile', tilesetId: tileset.id, index: first}});
    };
    const spanning = ui.setupTool === 'span';

    return (
        <div
            ref={viewEl}
            className={`tme-setup-view${panning || ui.setupTool === 'pan' ? ' is-panning' : ''}`}
            onPointerDownCapture={e => {
                const el = viewEl.current;
                // 中键、按住空格，或者在图外的空白处按下去：拖着走，不碰瓦片
                // 留白长在 .tmx-sheet 上，按在留白里 target 是它
                const blank = e.target === el || (e.target as Element).parentElement === el;
                if (ui.setupTool === 'pan' && e.button !== 0 && e.button !== 1) {
                    // 抓手工具不改瓦片
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                if (!el || !(e.button === 1 || (e.button === 0 && (spaceHeld.current || blank || ui.setupTool === 'pan')))) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                pan.current = {x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop};
                el.setPointerCapture(e.pointerId);
                setPanning(true);
            }}
            onPointerMove={e => {
                const el = viewEl.current;
                const now = pan.current;
                if (el && now) {
                    el.scrollLeft = now.left - (e.clientX - now.x);
                    el.scrollTop = now.top - (e.clientY - now.y);
                }
            }}
            onPointerUp={e => {
                if (pan.current) {
                    pan.current = null;
                    if (viewEl.current?.hasPointerCapture(e.pointerId)) {
                        viewEl.current.releasePointerCapture(e.pointerId);
                    }
                    setPanning(spaceHeld.current);
                }
            }}
        >
            <TileSheet
                tileset={tileset}
                cell={cell}
                highlightFlag={terrain || spanning ? undefined : highlightFlag}
                highlightTile={property ? i => property.matches(tileset.tiles[i]?.props) : undefined}
                highlightColour={TAG_COLOURS[Math.max(0, highlightFlag) % TAG_COLOURS.length]}
                selection={terrain ? region : spanning ? region ?? selected : selected}
                guide={terrain ? {
                    mode: terrain.mode, tiles: terrainTilesOf(tileset, terrain), joins: terrain.joins,
                    ghost: placing && hover ? {...placing, at: hover} : null
                } : null}
                revision={revision}
                onHover={cell => setHover(cell ? (cell[1] * tileset.columns) + cell[0] + 1 : 0)}
                onDown={(c, r, e, fx, fy) => {
                    const index = tileAtSheetCell(tileset, c, r);
                    if (index > tileset.count) {
                        return;
                    }
                    if (terrain) {
                        if (readOnly) {
                            return;
                        }
                        const at = (r * tileset.columns) + c + 1;
                        if (ui.setupTerrainPick === 'region') {
                            regionFrom.current = [c, r];
                            setRegion({c0: c, r0: r, c1: c, r1: r});
                            return;
                        }
                        if (placing) {
                            // 套用排法：左上角放在点的这一块，这片瓦片的连接按排法填好（原来的连接换掉）
                            updateTerrainOp(spriteId, target, tileset, terrain, {mode: placing.mode, tiles: placeTerrainLayout(tileset, placing, at), at});
                            setUi(spriteId, {setupTerrainPick: null, setupCandidates: null});
                            return;
                        }
                        // 「也算这种」（或者按住 Shift）：点的瓦片记进 joins
                        if ((ui.setupJoin || e.shiftKey) && terrain.mode !== 'corner') {
                            const joins = terrain.joins.includes(index) ? terrain.joins.filter(x => x !== index) : [...terrain.joins, index];
                            updateTerrainOp(spriteId, target, tileset, terrain, {joins});
                            return;
                        }
                        // 点连接：按下的那一处现在是什么样，这一笔就刷成反过来的样子
                        const tiles = {...terrainTilesOf(tileset, terrain)};
                        const [head, zx, zy] = linkAt(c, r, fx, fy);
                        const zone = zoneAt(terrain.mode, zx, zy);
                        if (zone === null) {
                            return;
                        }
                        const has = head in tiles;
                        const transition = e.altKey && terrain.mode !== 'corner';
                        if (transition && zone === 'center') return;
                        const on = zone === 'center' ? !has :
                            !(tiles[head] & zone) || Boolean(tiles[head] & (zone << 8)) !== transition;
                        linkStroke.current = {on, transition, tiles, before: {tiles: terrain.tiles ? {...terrain.tiles} : null}, touched: new Set()};
                        link(c, r, fx, fy);
                        return;
                    }
                    if (spanning) {
                        if (readOnly) {
                            return;
                        }
                        regionFrom.current = [c, r];
                        setRegion({c0: c, r0: r, c1: c, r1: r});
                        return;
                    }
                    update(spriteId, {tileIndex: index});
                    if (ui.setupTool === 'look' || readOnly || ui.inspect?.kind === 'tile') {
                        setUi(spriteId, {inspect: {kind: 'tile', tilesetId: tileset.id, index}});
                    }
                    if (ui.setupTool === 'look' || ui.setupTool === 'terrain' || readOnly) {
                        return;
                    }
                    // 一枚标签都没有（都删了）：没东西可刷
                    if (ui.setupTool === 'tag' && ui.setupTag >= tagNames(store).length) {
                        return;
                    }
                    if (property && !property.key) {
                        toast.warn(t('请先填写属性名'));
                        return;
                    }
                    stroke.current = {setting: !matches(index), col: c, row: r, touched: new Set(), before: [], after: []};
                    brush(c, r);
                }}
                onDrag={(c, r, fx, fy) => {
                    if (regionFrom.current) {
                        const [c0, r0] = regionFrom.current;
                        setRegion({c0: Math.min(c0, c), r0: Math.min(r0, r), c1: Math.max(c0, c), r1: Math.max(r0, r)});
                    } else if (linkStroke.current) {
                        link(c, r, fx, fy);
                    } else if (stroke.current) {
                        // Fast pointer moves can skip several cells of a small tile sheet.
                        const {col, row} = stroke.current;
                        const steps = Math.max(Math.abs(c - col), Math.abs(r - row));
                        for (let i = 1; i < steps; i++) {
                            brush(Math.round(col + (c - col) * i / steps), Math.round(row + (r - row) * i / steps));
                        }
                        stroke.current.col = c;
                        stroke.current.row = r;
                        brush(c, r);
                    }
                }}
                onUp={() => {
                    if (regionFrom.current) {
                        regionFrom.current = null;
                        const range = region;
                        setRegion(null);
                        if (range && spanning) {
                            finishSpan(range);
                        } else if (range) {
                            finishRegion(range);
                        }
                        return;
                    }
                    const linked = linkStroke.current;
                    linkStroke.current = null;
                    if (linked && terrain) {
                        recordTerrainOp(spriteId, target, tileset, terrain, linked.before, {tiles: {...linked.tiles}});
                        return;
                    }
                    const done = stroke.current;
                    stroke.current = null;
                    if (done) {
                        recordTilesOp(spriteId, target, tileset, done.before, done.after);
                    }
                }}
            />
        </div>
    );
};
