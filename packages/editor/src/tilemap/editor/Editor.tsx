import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import Drawer from '@/paint2/ui/Drawer';
import {ask} from '@/ui/ask';
import {toast} from '@/ui/toast';
import {canEdit} from '@/collab/session';
import {t} from '@/i18n';
import '@/paint2/ui/paint2.css';
import '@/paint/paint.css';
import {
    addBlankTileset, addTilesetFromCostume, addTilesetFromFile, isFlat, mapOf, markersOf, storeOf, tilesetUsage,
    type Slice, type Terrain, type TileLayer, type Tileset
} from '../api';
import {redo, undo} from '../edit';
import MapView, {type HoverInfo, type MapViewOptions} from '../MapView';
import {removeObjectOp, removeTilesetOp, updateLayerOp} from '../ops';
import {cancelStroke, isStroking} from '../pixels';
import {sessionOf, update, useSession, type Session, type Tool} from '../session';
import {clearSelection, flipSelection, liftSelection, openInPaint, paintable, savePattern} from './actions';
import Inspector, {resolveInspect} from './Inspector';
import Layers from './Layers';
import MapStrip from './MapStrip';
import PaintBox from './PaintBox';
import {SetupSide, SetupView, clampSheetZoom} from './Setup';
import SliceDialog from './SliceDialog';
import {importTilesets} from './TilesetIO';
import {setPrefs, setUi, usePrefs, useUi, type Ui} from './state';
import {Hud, ToolOptions, Tools, rotated} from './Toolbar';
import './editor.css';

/**
 * 地图页的总装。画布（真舞台）铺满，别的都浮在上面：
 * 左卡片 = 图层 + 拿什么画；顶上 = 工具条、选项条、撤销和缩放；右卡片 = 选中东西的设置；底下 = 地图条。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 地图页窄于这个宽度：左卡片默认收着，盖在画布上用。 */
const NARROW = 760;

/** 外壳的六把工具 + 页签 + 选中的行，折成画布认的那一把。 */
const toolFor = (ui: Ui, flat: boolean): Tool => {
    if (ui.markers) {
        return ui.markTool === 'pan' ? 'pan' : 'object';
    }
    if (ui.tool === 'brush') {
        return ui.content === 'terrain' && flat ? 'terrain' : ui.content === 'tint' ? 'tint' : 'brush';
    }
    if (ui.tool === 'rect') {
        return ui.rectMode === 'line' ? 'line' : 'rect';
    }
    return ui.tool;
};

const Editor: React.FC<{
    spriteId: string;
    target: Any;
    revision: number;
    /** 打开「新建地图」那一屏。 */
    onNewMapSprite: () => void;
}> = ({spriteId, target, revision, onNewMapSprite}) => {
    const session = useSession(spriteId);
    const ui = useUi(spriteId);
    const prefs = usePrefs();
    const store = storeOf(target);
    const map = mapOf(target);
    const rootEl = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<HoverInfo | null>(null);
    const [narrow, setNarrow] = useState(false);
    /** 窄的时候左卡片另记一个「钉没钉」：默认收着。 */
    const [narrowOpen, setNarrowOpen] = useState(false);
    const [flash, setFlash] = useState<{text: string; action?: {label: string; run: () => void}} | null>(null);
    const flashTimer = useRef(0);
    const [slicing, setSlicing] = useState<File | null>(null);
    // 协作里没有编辑角色的权限：这一页只能看
    const readOnly = !canEdit('edit.sprites');

    const layer: TileLayer | null = map ?
        (map.layers.find(item => item.id === session.layerId) ?? map.layers[0] ?? null) : null;
    const tileset: Tileset | null = store ?
        (store.tilesets.find(item => item.id === session.tilesetId) ?? store.tilesets[0] ?? null) : null;

    // 这个角色所有瓦片集里的地形，和手上拿着的那一种
    const terrains: Array<{tileset: Tileset; terrain: Terrain}> = [];
    for (const item of store?.tilesets ?? []) {
        for (const terrain of item.terrains) {
            terrains.push({tileset: item, terrain});
        }
    }
    const held = terrains.find(item => item.terrain.id === session.terrainId) ?? terrains[0] ?? null;

    /* ---- 量宽度：窄了左卡片收起来 ---- */
    useLayoutEffect(() => {
        const el = rootEl.current;
        if (!el) {
            return undefined;
        }
        const measure = (): void => setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    /* ---- 第一次进来：手上先拿一块瓦片，拿起画笔就能画 ---- */
    useEffect(() => {
        if (!session.stamp && tileset && tileset.count > 0) {
            let first = 1;
            while (first < tileset.count && tileset.atlas?.blank?.[first] === 1) {
                first++;
            }
            update(spriteId, {stamp: {width: 1, height: 1, tiles: [first], tilesetId: tileset.id}, tilesetId: tileset.id});
        }
    }, [session.stamp, tileset, tileset?.count, spriteId]);

    /* ---- 选中了一个标记：右卡片跟着出来；不选了就收 ---- */
    useEffect(() => {
        if (ui.markers && session.objectId) {
            if (!(ui.inspect?.kind === 'marker' && ui.inspect.id === session.objectId)) {
                setUi(spriteId, {inspect: {kind: 'marker', id: session.objectId}});
            }
        } else if (ui.inspect?.kind === 'marker') {
            setUi(spriteId, {inspect: null});
        }
        // 只跟着「选中的标记」和「是不是在标记那一行」走
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ui.markers, session.objectId, spriteId]);

    /* ---- 换下选区工具：选区跟着收掉（留着的框别的工具用不上，还会让 Delete 去清它） ---- */
    const canvasTool: Tool = map ? toolFor(ui, isFlat(map)) : 'brush';
    useEffect(() => {
        if (canvasTool !== 'select' && sessionOf(spriteId).selection) {
            update(spriteId, {selection: null});
        }
    }, [canvasTool, spriteId]);

    useEffect(() => () => window.clearTimeout(flashTimer.current), []);

    if (!store || !map) {
        return null;
    }

    const flat = isFlat(map);
    const inspect = resolveInspect(store, map, ui.inspect);
    const sideOpen = narrow ? narrowOpen : prefs.sideOpen;
    const blocked = readOnly || (!ui.markers && !ui.setup && !paintable(layer));
    const noPixels = readOnly ? t('没有编辑权限') : !canEdit('edit.costumes') ? t('没有编辑造型的权限') :
        map.orientation === 'ortho' ? '' : t('画像素只支持方格地图');
    const say = (text: string, action?: {label: string; run: () => void}): void => {
        window.clearTimeout(flashTimer.current);
        setFlash({text, action});
        flashTimer.current = window.setTimeout(() => setFlash(null), action ? 4200 : 2600);
    };
    const fit = (): void => update(spriteId, {zoom: 0});

    /* ---- 画布认的那一份状态：外壳的工具折进去 ---- */
    const viewSession: Session = {...session, tool: toolFor(ui, flat)};
    const options: MapViewOptions = {
        rectOutline: ui.rectMode === 'outline',
        bucketAll: ui.bucketAll,
        content: ui.content === 'terrain' && flat ? 'terrain' : ui.content === 'tint' ? 'tint' : 'tiles',
        markTool: ui.markTool,
        markSprite: ui.markSprite,
        hideMarkers: ui.hideMarkers,
        pixel: noPixels ? undefined : {
            pen: {colour: ui.pixelColour, size: ui.pixelSize, erase: ui.pixelErase},
            onColour: pixelColour => setUi(spriteId, {pixelColour, pixelErase: false}),
            say: ({text, paint}) => say(text, paint && {label: t('在画板中绘制'), run: () => openInPaint(target, paint)})
        }
    };
    // 被卡片挡住的边：「看整张地图」把地图放进剩下那一块的正中
    const insets = {
        left: sideOpen && !narrow ? 272 + 24 : 34,
        top: 112,
        right: inspect && !narrow ? 248 + 24 : 12,
        bottom: prefs.stripOpen ? 176 : 60
    };

    /* ---- 加 / 删瓦片集 ---- */
    const adopt = (made: Tileset): void => {
        update(spriteId, {tilesetId: made.id, stamp: null});
        setUi(spriteId, {content: 'tiles'});
    };
    const fail = (error: unknown): void => {
        toast.error((error as Error).message || t('无法添加瓦片集'));
    };
    const onAddTileset = (from: {kind: 'file'; file: File} | {kind: 'costume'; name: string} | {kind: 'blank'} |
        {kind: 'tileset'; file: File}): void => {
        const size = tileset?.tileWidth ?? map.tileWidth;
        if (from.kind === 'tileset') {
            importTilesets(target, from.file).then(made => {
                if (made[0]) adopt(made[0]);
            }, fail);
        } else if (from.kind === 'file') {
            setSlicing(from.file);
        } else if (from.kind === 'costume') {
            adopt(addTilesetFromCostume(target, from.name, {
                tileWidth: size, tileHeight: tileset?.tileHeight ?? size, spacing: 0, margin: 0
            }));
            // 用现成的造型：切法多半要调，直接进设置
            setUi(spriteId, {setup: true, setupTool: 'look', inspect: null});
        } else {
            addBlankTileset(target, size).then(adopt, fail);
        }
    };
    const onRemoveTileset = (item: Tileset): void => {
        const used = tilesetUsage(target, item);
        ask({
            title: t('删除瓦片集「{name}」？', {name: item.name}),
            body: used > 0 ? t('有 {n} 格正在使用，删除后这些格子将变空。', {n: used}) : t('其地形和设置将一并删除，造型会保留。'),
            okLabel: t('删除'),
            danger: true
        }).then(ok => {
            if (ok) {
                removeTilesetOp(spriteId, target, item);
                setUi(spriteId, {inspect: null, setup: false});
            }
        }).catch(() => undefined);
    };

    /* ---- 画不了的时候，按下去才说为什么 ---- */
    const explain = (e: React.PointerEvent): void => {
        const el = e.target as HTMLElement;
        if (!el.classList?.contains('tmx-overlay') || e.button !== 0 || ui.setup) {
            return;
        }
        if (toolFor(ui, isFlat(map)) === 'pan') {
            return;
        }
        if (readOnly) {
            say(t('当前协作中你只能查看地图'));
            return;
        }
        if (ui.markers || ui.tool === 'picker' || ui.tool === 'select') {
            return;
        }
        if (ui.tool === 'pixel') {
            // 改的是图不是地图：图层锁着、是规则层都不碍事
            if (noPixels || !layer) {
                say(noPixels || t('请先添加图层'));
            }
            return;
        }
        if (!layer) {
            say(t('请先添加图层'));
        } else if (layer.locked) {
            say(t('「{name}」已锁定', {name: layer.name}), {
                label: t('解锁'),
                run: () => updateLayerOp(spriteId, target, map, layer, {locked: false})
            });
        } else if (layer.auto) {
            say(t('「{name}」为规则层，将根据「{source}」自动铺设', {
                name: layer.name, source: map.layers.find(item => item.id === layer.auto?.source)?.name ?? ''
            }));
        } else if (!blocked) {
            return;
        } else if (ui.content === 'terrain' && flat && !held) {
            say(t('尚无地形'));
        } else if (ui.content === 'tint' && session.tintIndex === 0 && (store.tints ?? []).length === 0) {
            say(t('请先在左侧添加颜色'));
        }
    };

    /* ---- 键盘 ---- */
    const stepLayer = (by: number): void => {
        const at = layer ? map.layers.indexOf(layer) : -1;
        const next = map.layers[at + by];
        if (next) {
            update(spriteId, {layerId: next.id});
            setUi(spriteId, {markers: false, pickTiles: false});
        }
    };
    const onKeyDown = (e: React.KeyboardEvent): void => {
        const tag = (e.target as HTMLElement).tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
            return;
        }
        const ctrl = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        const done = (): void => {
            e.preventDefault();
            e.stopPropagation();
        };
        if (isStroking() && (key === 'escape' || (ctrl && key === 'z'))) {
            cancelStroke();
            done();
            return;
        }
        if (key === 'escape') {
            if (session.selection) {
                update(spriteId, {selection: null});
            } else if (ui.setup && ui.setupTerrainPick) {
                // 正要套用排法、框一片：先退回点连接
                setUi(spriteId, {setupTerrainPick: null});
            } else if (inspect) {
                setUi(spriteId, {inspect: null});
                if (ui.markers) {
                    update(spriteId, {objectId: null});
                }
            } else if (ui.setup) {
                setUi(spriteId, {setup: false, setupJoin: false});
            } else if (ui.pickTiles) {
                setUi(spriteId, {pickTiles: false});
            } else {
                return;
            }
            done();
            return;
        }
        // 这几个不改东西，只读时也能用
        if (!ctrl && !e.altKey) {
            if (key === 'h') {
                if (ui.setup) {
                    setUi(spriteId, {setupTool: 'pan'});
                } else if (ui.markers) {
                    setUi(spriteId, {markTool: 'pan'});
                } else {
                    setUi(spriteId, {tool: 'pan'});
                }
                done();
                return;
            }
            if (key === '1') {
                if (ui.setup) {
                    setUi(spriteId, {setupZoom: 1});
                } else {
                    fit();
                }
                done();
                return;
            }
            if (e.key === '#') {
                update(spriteId, {showGrid: !session.showGrid});
                done();
                return;
            }
            if (e.key === '\\') {
                update(spriteId, {showCollision: !session.showCollision});
                done();
                return;
            }
        }
        if (readOnly) {
            return;
        }
        if (ctrl && key === 'z') {
            (e.shiftKey ? redo : undo)(spriteId, target);
        } else if (ctrl && key === 'y') {
            redo(spriteId, target);
        } else if (ui.setup) {
            if (ctrl || e.altKey) {
                return;
            }
            if (key === 'v') {
                setUi(spriteId, {setupTool: 'look'});
            } else if (key === 'c') {
                setUi(spriteId, {setupTool: 'collide'});
            } else if (key === 't') {
                setUi(spriteId, {setupTool: 'tag'});
            } else if (key === 'p') {
                setUi(spriteId, {setupTool: 'property'});
            } else if (key === 'g') {
                setUi(spriteId, {setupTool: 'span'});
            } else {
                return;
            }
        } else if (ctrl && key === 'c' && session.selection && !ui.markers) {
            liftSelection(spriteId, map, layer);
        } else if (key === 'delete' || key === 'backspace') {
            const marker = ui.markers ? markersOf(map).find(item => item.id === session.objectId) : null;
            if (marker) {
                removeObjectOp(spriteId, target, map, marker);
                update(spriteId, {objectId: null});
            } else if (session.selection && !ui.markers) {
                clearSelection(spriteId, target, map, layer);
            } else {
                // 图层、地图、图案、地形、染色、标签各自的列表在自己的 onKeyDown 里接 Delete / F2
                // （和右键「删除」同一条路），到不了这里。
                return;
            }
        } else if (ctrl || e.altKey) {
            return;
        } else if (key === 'o') {
            setUi(spriteId, {markers: !ui.markers, pickTiles: false});
        } else if (key === '[' || key === ']') {
            // 图层表里上面的在前：] 往前（上）一层，[ 往后（下）一层
            stepLayer(key === ']' ? 1 : -1);
        } else if (ui.markers) {
            if (key === 'v') {
                setUi(spriteId, {markTool: 'pick'});
            } else if (key === 'b') {
                setUi(spriteId, {markTool: 'place'});
            } else {
                return;
            }
        } else if (key === 'b') {
            setUi(spriteId, {tool: 'brush'});
        } else if (key === 'r') {
            setUi(spriteId, {tool: 'rect', rectMode: ui.rectMode === 'line' ? 'fill' : ui.rectMode});
        } else if (key === 'l') {
            setUi(spriteId, {tool: 'rect', rectMode: 'line'});
        } else if (key === 'g') {
            setUi(spriteId, {tool: 'bucket'});
        } else if (key === 'e') {
            setUi(spriteId, {tool: 'eraser'});
        } else if (key === 'p') {
            setUi(spriteId, {tool: 'pixel'});
        } else if (key === 'i') {
            setUi(spriteId, {tool: 'picker'});
        } else if (key === 'v') {
            setUi(spriteId, {tool: 'select'});
        } else if (key === 't') {
            setUi(spriteId, {content: 'terrain', tool: 'brush', pickTiles: false});
        } else if (key === 'c') {
            setUi(spriteId, {content: 'tint', tool: 'brush', pickTiles: false});
        } else if (key === 'x') {
            update(spriteId, {flip: session.flip ^ 1});
        } else if (key === 'y') {
            update(spriteId, {flip: session.flip ^ 2});
        } else if (key === 'z') {
            update(spriteId, {flip: rotated(session.flip)});
        } else {
            return;
        }
        done();
    };

    const rootClass = `tme${inspect ? ' is-dock-on' : ''}${sideOpen ? '' : ' is-side-off'}${readOnly ? ' is-readonly' : ''}${
        ui.setup ? ' is-setup' : ''}`;
    const side = (children: React.ReactNode): React.ReactNode => (
        <Drawer
            side="left"
            open={sideOpen}
            onToggle={() => (narrow ? setNarrowOpen(!narrowOpen) : setPrefs({sideOpen: !prefs.sideOpen}))}
            className="tme-side p2-layers-card"
            titles={{open: t('收起（将鼠标移到左边缘可临时展开）'), closed: t('保持展开')}}
        >{children}</Drawer>
    );
    const dock = inspect ? (
        <Inspector spriteId={spriteId} target={target} store={store} map={map} session={session} ui={ui}
            inspect={inspect} readOnly={readOnly} revision={revision} />
    ) : null;
    const selection = {
        lift: () => { liftSelection(spriteId, map, layer); },
        save: () => { savePattern(spriteId, target, store, map, layer); },
        flip: (axis: 'h' | 'v') => flipSelection(spriteId, target, map, layer, axis),
        clear: () => clearSelection(spriteId, target, map, layer),
        canEdit: paintable(layer)
    };
    const lane = (
        <div className="p2-lane">
            <div className="p2-toolbar">
                <Tools spriteId={spriteId} session={session} ui={ui} blocked={blocked} noPixels={noPixels} />
                <ToolOptions
                    spriteId={spriteId} target={target} store={store} map={map} session={session} ui={ui} readOnly={readOnly} tileset={tileset}
                    setupTerrain={tileset?.terrains.find(item => item.id === ui.setupTerrain) ?? null}
                    selection={selection}
                />
            </div>
            <Hud spriteId={spriteId} target={target} session={session} readOnly={readOnly} onFit={fit}
                sheet={ui.setup ? {zoom: ui.setupZoom, set: zoom => setUi(spriteId, {setupZoom: clampSheetZoom(zoom)})} : undefined} />
        </div>
    );

    /* ---- 瓦片集设置：画布换成瓦片图，外框不动 ---- */
    if (ui.setup && tileset) {
        const props = {spriteId, target, store, tileset, session, ui, readOnly, revision};
        return (
            <div className={rootClass} data-w={narrow ? 'narrow' : 'wide'} ref={rootEl} tabIndex={0} onKeyDown={onKeyDown}>
                <SetupView {...props} />
                {lane}
                {side(<SetupSide {...props} />)}
                {dock}
            </div>
        );
    }

    return (
        <div
            className={rootClass}
            data-w={narrow ? 'narrow' : 'wide'}
            ref={rootEl}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPointerDownCapture={blocked || noPixels ? explain : undefined}
        >
            <MapView
                spriteId={spriteId}
                target={target}
                store={store}
                map={map}
                layer={layer}
                session={viewSession}
                revision={revision}
                readOnly={readOnly}
                terrain={held}
                onHover={setHover}
                insets={insets}
                options={options}
                onPick={() => setUi(spriteId, {tool: 'brush', content: 'tiles', markers: false, pickTiles: false})}
            />
            {lane}
            {side(
                <>
                    <Layers spriteId={spriteId} target={target} store={store} map={map} layer={layer} tileset={tileset}
                        session={session} ui={ui} readOnly={readOnly} revision={revision} />
                    <PaintBox spriteId={spriteId} target={target} store={store} map={map} layer={layer} tileset={tileset}
                        session={session} ui={ui} readOnly={readOnly} revision={revision}
                        onAddTileset={onAddTileset} onRemoveTileset={onRemoveTileset} />
                </>
            )}
            {dock}
            <MapStrip spriteId={spriteId} target={target} store={store} map={map} ui={ui} open={prefs.stripOpen}
                hover={hover} readOnly={readOnly} revision={revision} onNewMapSprite={onNewMapSprite} />
            {flash ? (
                <div className="p2-flash tme-flash" key={flash.text}>
                    {flash.text}
                    {flash.action ? (
                        <button type="button" className="p2-text-button" onClick={() => {
                            flash.action?.run();
                            setFlash(null);
                        }}>{flash.action.label}</button>
                    ) : null}
                </div>
            ) : null}
            {slicing ? (
                <SliceDialog
                    file={slicing}
                    tile={tileset?.tileWidth ?? map.tileWidth}
                    title={t('切成瓦片')}
                    okLabel={t('加上')}
                    onCancel={() => setSlicing(null)}
                    onDone={(slice: Slice) => {
                        const file = slicing;
                        setSlicing(null);
                        addTilesetFromFile(target, file, slice).then(adopt, fail);
                    }}
                />
            ) : null}
        </div>
    );
};

export default Editor;
