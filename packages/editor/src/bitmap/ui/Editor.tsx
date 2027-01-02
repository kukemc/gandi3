import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
    LuBlend, LuBrush, LuCrosshair, LuDroplets, LuEllipsis, LuEraser, LuFlipHorizontal2, LuGrid2X2, LuHand, LuImage, LuLasso, LuMove, LuPaintBucket, LuPin,
    LuPinOff, LuPipette, LuPointer, LuScissors, LuGrid3X3, LuBandage, LuSquare, LuSquareDashed, LuStamp, LuType, LuWaves, LuX, LuSettings2, LuSunMoon, LuBoxes, LuZoomIn
} from 'react-icons/lu';
import {STRAIGHT} from '../model/adjust';
import {withKind} from '../model/guides';
import {Keeper} from '../io/keeper';
import {Costume, openCostume} from '../io/costume';
import {tellLost} from '../io/drawing';
import {isDrawingFile, readDrawing} from '../io/formats';
import {setPrefs} from '../io/prefs';
import {BitmapSession, CutModal, TextModal, TransformModal, Tool, inkToolOf, viewMatrix} from './session';
import {BrushLibrary, BrushStudio} from './BrushPanels';
import FilterPanel, {CurveBox} from './FilterPanel';
import {Pair} from './ColourPanel';
import {Column, DeskFloats, useClosePopup, useDesk, useRoom} from './Desk';
import TopBar, {ToolPane} from './TopBar';
import {BitmapCenterContext} from './CentreOptions';
import {canPaste, copyFrom, pasteInto} from './clipboard';
import View, {stepZoom} from './View';
import {Btn, imagePiece, pickFile, usePrefs, useSession} from './use';
import './editor.css';
import {canEdit} from '@/collab/session';
import {t, tm} from '@/i18n';
import {
    batchAtBoundary, batchHot, canRedoBatch, canUndoBatch, clearCostumeRedo, coolBatch, redoBatch, undoBatch
} from '@/paint/batchCostumes';
import {Segmented, SliderField} from '@/paint2/ui/bits';
import {Switch} from '@/paint2/ui/kit';
import type {OnionGhost} from '@/paint2/ui/CostumeEditor';
import {onFlushRequest, onHistoryPosition, onPendingEdits} from '@/paint2/ui/editorSync';
import {focusPaintSurface, isPaintTextInput, ownsPaintKey} from '@/paint2/ui/keyboard';
import '@/paint2/ui/paint2.css';
import '@/paint2/ui/kit.css';
import {comboFor, comboOf, readable} from '@/ui/keymap';
import {toast} from '@/ui/toast';
import {targetById, useStageSize} from '@/vm/engine';

/** 位图造型的编辑器。打开、存盘在 io/，工具手势在 gestures.ts，这里只管摆界面和分键盘。 */

type Panel = 'more' | 'library' | 'studio' | 'filter' | 'symmetry' | 'guide' | 'settings' | null;

const TOOLS: Record<Tool, {name: string; icon: React.ReactNode}> = {
    brush: {name: tm('画笔', '工具'), icon: <LuBrush />},
    smudge: {name: tm('涂抹'), icon: <LuPointer />},
    eraser: {name: tm('橡皮'), icon: <LuEraser />},
    fill: {name: tm('油漆桶'), icon: <LuPaintBucket />},
    select: {name: tm('选区'), icon: <LuSquareDashed />},
    cutout: {name: tm('抠图'), icon: <LuScissors />},
    move: {name: tm('变换'), icon: <LuMove />},
    shape: {name: tm('形状'), icon: <LuSquare />},
    lassoFill: {name: tm('圈填'), icon: <LuLasso />},
    gradient: {name: tm('渐变'), icon: <LuBlend />},
    clone: {name: tm('仿制图章'), icon: <LuStamp />},
    text: {name: tm('文字'), icon: <LuType />},
    pick: {name: tm('取色'), icon: <LuPipette />},
    liquify: {name: tm('液化'), icon: <LuWaves />},
    tone: {name: tm('局部处理'), icon: <LuSunMoon />},
    centre: {name: tm('旋转中心'), icon: <LuCrosshair />},
    remove: {name: tm('移除'), icon: <LuBandage />},
    plane: {name: tm('透视平面'), icon: <LuGrid3X3 />},
    hand: {name: tm('抓手'), icon: <LuHand />},
    zoom: {name: tm('缩放'), icon: <LuZoomIn />}
};
const RAIL: Tool[][] = [['brush', 'smudge', 'eraser', 'fill'], ['select', 'cutout', 'move', 'shape', 'text'], ['pick', 'hand', 'zoom']];
const EXTRA: Tool[] = ['lassoFill', 'gradient', 'clone', 'remove', 'plane', 'tone', 'liquify', 'centre'];

const keyOf = (id: string): string => comboFor(`paint.be.${id}`);
const tipOf = (tool: Tool): string => {
    const key = keyOf(tool);
    return key ? `${t(TOOLS[tool].name)}  ${readable(key)}` : t(TOOLS[tool].name);
};

const VSlider: React.FC<{label: string; title: string; value: number; text: string; onChange: (n: number) => void}> =
    ({label, title, value, text, onChange}) => {
        const box = useRef<HTMLDivElement>(null);
        const pick = (y: number): void => {
            const r = (box.current as HTMLDivElement).getBoundingClientRect();
            onChange(Math.max(0, Math.min(1, 1 - ((y - r.top) / r.height))));
        };
        return (
            <div className="be-vs" title={title}>
                <span>{label}</span>
                <div ref={box} role="slider" aria-label={title} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}
                    tabIndex={0} onPointerDown={e => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        pick(e.clientY);
                    }} onPointerMove={e => e.buttons & 1 && pick(e.clientY)} onKeyDown={e => {
                        const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
                        if (by) {
                            e.preventDefault();
                            onChange(Math.max(0, Math.min(1, value + (by * 0.02))));
                        }
                    }}><i style={{height: `${value * 100}%`}} /></div>
                <span>{text}</span>
            </div>
        );
    };

const Symmetry: React.FC<{session: BitmapSession}> = ({session}) => {
    const {symmetry, tiled, doc} = useSession(session);
    return (
        <div className="be-col be-more">
            <div className="be-head"><b>{t('对称和平铺')}</b></div>
            <div className="be-params">
                <Segmented value={symmetry.mode} onChange={mode => session.set({symmetry: {...symmetry, mode}})} options={[
                    {value: 'none', label: t('关')}, {value: 'x', label: t('左右')}, {value: 'y', label: t('上下')},
                    {value: 'xy', label: t('四向')}, {value: 'radial', label: t('环形')}
                ]} />
                {symmetry.mode === 'radial' ? <SliderField label={t('份数')} value={symmetry.count} min={2} max={24}
                    onChange={count => session.set({symmetry: {...symmetry, count}})} /> : null}
                {symmetry.mode === 'none' ? null : <>
                    <SliderField label={t('中心 {axis}', {axis: 'X'})} value={symmetry.x} min={0} max={doc.width} step={0.5} onChange={x => session.set({symmetry: {...symmetry, x}})} />
                    <SliderField label={t('中心 {axis}', {axis: 'Y'})} value={symmetry.y} min={0} max={doc.height} step={0.5} onChange={y => session.set({symmetry: {...symmetry, y}})} />
                </>}
                <label className="be-line"><span>{t('无缝平铺')}</span><Switch on={tiled} title={t('无缝平铺')} onChange={on => session.set({tiled: on})} /></label>
                <p className="be-note">{t('平铺时画布向四周重复，画出边界的从另一边接上，用来画无缝贴图。')}</p>
            </div>
        </div>
    );
};

const Guides: React.FC<{session: BitmapSession}> = ({session}) => {
    const {guide, doc} = useSession(session);
    useEffect(() => {
        session.set({guiding: true});
        return () => session.set({guiding: false});
    }, [session]);
    return (
        <div className="be-col be-more">
            <div className="be-head"><b>{t('透视辅助线')}</b></div>
            <div className="be-params">
                <Segmented value={guide.kind} onChange={kind => session.set({guide: withKind(guide, kind, doc.width)})} options={[
                    {value: 'none', label: t('关')}, {value: 'one', label: t('一点')}, {value: 'two', label: t('两点')},
                    {value: 'three', label: t('三点')}, {value: 'iso', label: t('等距')}
                ]} />
                {guide.kind === 'none' ? null : <label className="be-line"><span>{t('笔迹贴着线走')}</span>
                    <Switch on={guide.snap} title={t('笔迹贴着线走')} onChange={snap => session.set({guide: {...guide, snap}})} /></label>}
                {guide.kind === 'none' || guide.kind === 'iso' ? null : <p className="be-note">{t('拖动画面上的圆点改灭点，可以拖到画布外面。')}</p>}
            </div>
        </div>
    );
};

const PenSettings: React.FC = () => {
    const {pressure, quickShape, quickShapeDelay} = usePrefs();
    return (
        <div className="be-col be-more">
            <div className="be-head"><b>{t('手感')}</b></div>
            <div className="be-params">
                <b>{t('压感曲线')}</b>
                <CurveBox curve={pressure} onChange={curve => setPrefs({pressure: curve})} />
                <div className="be-presets">{([
                    [t('默认'), STRAIGHT], [t('更轻'), [{x: 0, y: 0}, {x: 0.35, y: 0.6}, {x: 1, y: 1}]],
                    [t('更重'), [{x: 0, y: 0}, {x: 0.6, y: 0.3}, {x: 1, y: 1}]]
                ] as const).map(([name, curve]) => <button key={name} type="button" onClick={() => setPrefs({pressure: curve})}>{name}</button>)}</div>
                <label className="be-line"><span>{t('停笔成形')}</span><Switch on={quickShape} title={t('停笔成形')} onChange={on => setPrefs({quickShape: on})} /></label>
                {quickShape ? <SliderField label={t('停多久')} value={quickShapeDelay / 1000} min={0.3} max={2} step={0.1} suffix="s"
                    onChange={n => setPrefs({quickShapeDelay: n * 1000})} /> : null}
                <p className="be-note">{t('画完不抬笔，停一下，线条会变成规整的直线、圆或多边形。')}</p>
            </div>
        </div>
    );
};

/** 参考图小窗：能拖、能缩放，点一下取色。 */
const Reference: React.FC<{url: string; onClose: () => void; onPick: (colour: string) => void}> = ({url, onClose, onPick}) => {
    const [at, setAt] = useState({x: 16, y: 16});
    return (
        <div className="be-ref" style={{right: at.x, top: at.y}}>
            <div className="be-head" onPointerDown={e => {
                if ((e.target as Element).closest('button')) return;
                e.currentTarget.setPointerCapture(e.pointerId);
            }} onPointerMove={e => e.currentTarget.hasPointerCapture(e.pointerId) &&
                setAt(p => ({x: Math.max(0, p.x - e.movementX), y: Math.max(0, p.y + e.movementY)}))}>
                <b>{t('参考图')}</b><span className="be-gap" /><Btn title={t('关闭')} onClick={onClose}><LuX /></Btn></div>
            <img src={url} alt={t('参考图')} title={t('点一下取色')} draggable={false} onClick={e => {
                const img = e.currentTarget;
                const box = img.getBoundingClientRect();
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 1;
                const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
                ctx.drawImage(img, -(e.clientX - box.left) / box.width * img.naturalWidth, -(e.clientY - box.top) / box.height * img.naturalHeight);
                const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                onPick(`#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`);
            }} />
        </div>
    );
};

/** 画面存到哪去。位图造型是 Keeper；矢量造型里的图片由 ImageEditor 自己存。 */
interface Home {
    where: {targetId: string | null; costumeId: string};
    dirty: boolean;
    preview: () => void;
}

export const Workspace: React.FC<{
    session: BitmapSession; keeper: Home; ghosts: OnionGhost[] | null; frame: OnionGhost | null;
    /** 改的是一张图片，不是整张造型时是 null：没有旋转中心和舞台框。 */
    stage: {width: number; height: number} | null;
    onVector?: (session: BitmapSession) => void;
    onBack?: () => void;
    /** 可以提高精细度，见 BitmapDoc.detail。 */
    sharpens?: boolean;
    name?: string;
}> = ({session, keeper, ghosts, frame, stage, onVector, onBack, sharpens, name}) => {
    const state = useSession(session);
    const {pinned, backdrop} = usePrefs();
    const {tool, hands, doc, modal, blocked, view} = state;
    const root = useRef<HTMLDivElement>(null);
    const size = useRef({width: 0, height: 0});
    const [panel, setPanel] = useState<Panel>(null);
    const [side, setSide] = useState(true);
    const [reference, setReference] = useState<string | null>(null);
    const {targetId, costumeId} = keeper.where;
    const slot = inkToolOf(tool);
    const readOnly = !canEdit('edit.costumes');

    useEffect(() => () => {
        if (reference) URL.revokeObjectURL(reference);
    }, [reference]);

    /* 撤销：造型条上的批量修改和这里谁是最近的一下，先撤谁。 */
    const sheet = `${targetId}/${costumeId}`;
    const undo = useCallback(() => {
        const batch = !session.state.modal && canUndoBatch(targetId) &&
            (batchHot(targetId) === 'undo' || batchAtBoundary(targetId, sheet, session.history.depth, true) || !session.history.canUndo);
        if (batch) {
            void undoBatch(targetId);
        } else {
            coolBatch();
            session.undo();
        }
    }, [session, targetId, sheet]);
    const redo = useCallback(() => {
        const batch = canRedoBatch(targetId) &&
            (batchHot(targetId) === 'redo' || batchAtBoundary(targetId, sheet, session.history.depth, false) || !session.history.canRedo);
        if (batch) {
            void redoBatch(targetId);
        } else {
            coolBatch();
            session.redo();
        }
    }, [session, targetId, sheet]);
    // 画板里有了新的一步：造型条上的批量修改不再是最近的那一下，它的重做也作废。
    useEffect(() => {
        let {art} = session;
        return session.onState(() => {
            if (session.art !== art) {
                art = session.art;
                if (!session.history.canRedo) {
                    coolBatch();
                    clearCostumeRedo(targetId);
                }
            }
        });
    }, [session, targetId]);
    useEffect(() => {
        if (import.meta.env.DEV) {
            (window as unknown as {__bitmap?: unknown}).__bitmap = {session, keeper};
        }
    }, [session, keeper]);
    useEffect(() => {
        // 刚新建、刚点开：焦点没落在别处就接过来，不用先点一下画布才能按快捷键。
        const at = document.activeElement;
        if (!at || at === document.body) root.current?.focus({preventScroll: true});
    }, []);
    useEffect(() => onHistoryPosition(() => ({sheet, depth: session.history.depth})), [session, sheet]);

    const choose = useCallback((next: Tool): void => {
        session.setTool(next);
        setPanel(was => (was === 'library' || was === 'studio' ? was : null));
    }, [session]);

    const latest = useRef({undo, redo, choose, side, onBack});
    latest.current = {undo, redo, choose, side, onBack};
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            const plain = comboOf(e).replace(/^meta\+/, 'ctrl+').replace(/\+meta\+/, '+ctrl+');
            const history = ['ctrl+z', 'ctrl+shift+z', 'ctrl+y'].includes(plain);
            // 单按修饰键是空串，会和没绑键位的工具对上。
            if (!plain || !ownsPaintKey(root.current, e, history)) {
                return;
            }
            if ((e.target as Element | null)?.closest?.('.p2-tl-track') && ['delete', 'backspace', 'ctrl+a', 'ctrl+c', 'ctrl+v'].includes(plain)) {
                return;
            }
            if (e.key === 'Escape' && document.querySelector('.anchor-pop, .context-menu, .cp[role="dialog"]')) {
                return;
            }
            const now = session.state;
            const act = (run: () => void): void => {
                e.preventDefault();
                e.stopPropagation();
                run();
            };
            const arrow = ({arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1]} as Record<string, number[]>)[e.key.toLowerCase()];
            if (arrow && !e.ctrlKey && !e.altKey) {
                act(() => {
                    if (!session.state.modal) session.setTool('move');
                    const {modal: open} = session.state;
                    const by = e.shiftKey ? 10 : 1;
                    if (open instanceof TransformModal) open.nudge(arrow[0] * by, arrow[1] * by);
                });
                return;
            }
            const middle = {x: size.current.width / 2, y: size.current.height / 2};
            const hand = now.hands[inkToolOf(now.tool) ?? 'brush'];
            const resize = (up: boolean): void => {
                if (now.modal instanceof CutModal) {
                    const {radius} = now.modal;
                    now.modal.change({radius: Math.max(0.5, up ? radius * 1.2 : radius / 1.2)});
                    return;
                }
                const by = hand.brush.pixel || hand.size < 10 ? 1 : Math.max(1, Math.round(hand.size * 0.1));
                session.setHand({size: Math.min(500, Math.max(1, Math.round(hand.size) + (up ? by : -by)))});
            };
            const remove = (): void => (now.tool === 'plane' && !now.modal ? session.removePlane() :
                now.modal?.kind === 'curve' || now.modal?.kind === 'pin' ? now.modal.cancel() : session.erase());
            const fixed: Record<string, () => void> = {
                'ctrl+z': latest.current.undo, 'ctrl+shift+z': latest.current.redo, 'ctrl+y': latest.current.redo,
                'enter': () => (now.modal instanceof CutModal && now.modal.busy ? undefined : now.modal?.apply()), 'escape': () => (now.modal ? now.modal.cancel() : now.doc.selection ? session.select(null) : latest.current.onBack?.()),
                'ctrl+a': () => session.selectAll(), 'delete': () => remove(), 'backspace': () => remove(),
                'alt+backspace': () => session.fillSelection(), 'alt+delete': () => session.fillSelection(),
                'ctrl+c': () => void copyFrom(session), 'ctrl+x': () => {
                    if (copyFrom(session)) session.clear();
                },
                // 普通的浏览器标签页会先把 Ctrl + T 拿去开新标签，到不了这里；桌面版和装成应用的窗口里能用。
                'ctrl+t': () => latest.current.choose('move'),
                'ctrl+=': () => stepZoom(session, middle, 1), 'ctrl+-': () => stepZoom(session, middle, -1),
                'ctrl+0': () => session.fitView(size.current.width, size.current.height), 'tab': () => setSide(!latest.current.side)
            };
            const bound: Record<string, () => void> = {
                swap: () => session.swapColours(), reset: () => session.set({colour: '#000000', back: '#ffffff'}),
                sizeUp: () => resize(true), sizeDown: () => resize(false),
                deselect: () => session.select(null), invert: () => session.invertSelection(),
                duplicate: () => session.duplicate(now.doc.active), merge: () => session.mergeDown(now.doc.active),
                group: () => session.group(now.doc.active), addLayer: () => session.addLayer(),
                mirror: () => session.mirrorView(size.current.width),
                turnLeft: () => session.turnView(size.current.width, size.current.height, -Math.PI / 12),
                turnRight: () => session.turnView(size.current.width, size.current.height, Math.PI / 12)
            };
            if ((plain === 'enter' || plain === 'tab') && (e.target as Element | null)?.closest?.('button')) {
                return;
            }
            const digit = /^[0-9]$/.exec(plain);
            if (fixed[plain]) {
                act(fixed[plain]);
            } else if (digit && inkToolOf(now.tool)) {
                act(() => session.setHand({opacity: Number(digit[0]) / 10 || 1}));
            } else {
                const command = Object.keys(bound).find(id => keyOf(id) === plain);
                const next = (Object.keys(TOOLS) as Tool[]).find(id => keyOf(id) === plain);
                if (command) {
                    act(bound[command]);
                } else if (next) {
                    act(() => latest.current.choose(next));
                }
            }
        };
        const onPaste = (e: ClipboardEvent): void => {
            const el = root.current;
            if (!el || isPaintTextInput(e.target) || !(el.contains(document.activeElement) || el.matches(':hover'))) {
                return;
            }
            if (canPaste() || [...e.clipboardData?.files ?? []].some(f => f.type.startsWith('image/'))) {
                e.preventDefault();
                void pasteInto(session, e.clipboardData).catch((error: Error) => toast.error(error.message));
            }
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('paste', onPaste, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('paste', onPaste, true);
        };
    }, [session]);

    // 滤镜那一栏关掉、换工具，等于放弃没应用的预览。
    const open = (next: Panel): void => {
        if (panel === 'filter' && next !== 'filter' && modal?.kind === 'filter') {
            modal.cancel();
        }
        setPanel(panel === next ? null : next);
    };
    const extras: {id: string; name: string; icon: React.ReactNode; on: boolean; run: () => void}[] = [
        // 改一张图片时没有旋转中心。
        ...EXTRA.filter(id => id !== 'centre' || stage).map(id => ({id, name: tipOf(id), icon: TOOLS[id].icon, on: tool === id, run: () => choose(id)})),
        {id: 'filter', name: t('调色和滤镜'), icon: <LuDroplets />, on: panel === 'filter', run: () => open('filter')},
        {id: 'symmetry', name: t('对称和平铺'), icon: state.tiled ? <LuGrid2X2 /> : <LuFlipHorizontal2 />,
            on: panel === 'symmetry' || state.symmetry.mode !== 'none' || state.tiled, run: () => open('symmetry')},
        {id: 'guide', name: t('透视辅助线'), icon: <LuBoxes />, on: panel === 'guide' || state.guide.kind !== 'none', run: () => open('guide')},
        {id: 'reference', name: t('参考图'), icon: <LuImage />, on: Boolean(reference), run: () => {
            if (reference) {
                setReference(null);
                return;
            }
            void pickFile('image/*').then(file => file && setReference(URL.createObjectURL(file)));
        }},
        {id: 'settings', name: t('手感'), icon: <LuSettings2 />, on: panel === 'settings', run: () => open('settings')}
    ];
    // 没固定的工具拿在手上时，临时出现在工具栏里。
    const onRail = extras.filter(x => pinned.includes(x.id) || (x.on && EXTRA.includes(x.id as Tool)));

    const room = useRoom(root);
    const desk = useDesk(session, root, room, side, {
        name: t(TOOLS[tool].name), body: <ToolPane session={session} panel={panel} setPanel={p => open(p as Panel)} />
    });
    useClosePopup(desk);
    // 笔刷库、滤镜这一栏开着、又摆不下时，先把左栏让给它。
    const crowded = Boolean(panel) && room < 1240;
    const left = desk.shown.left.length && !crowded ? <Column side="left" api={desk} /> : null;
    const sliders = desk.shown.sliders || (crowded && desk.shown.left.some(g => g.tabs.includes('tool')));
    const colourShown = [...(left ? desk.shown.left : []), ...desk.shown.right, ...desk.shown.floats].some(g => g.tabs.includes('colour'));

    const maxSize = doc.pixel ? 32 : 500;
    const hand = hands[slot ?? 'brush'];
    const screen = blocked ? viewMatrix(view).transformPoint(blocked) : null;
    const text = modal instanceof TextModal ? modal : null;
    const textAt = text ? viewMatrix(view).transformPoint({x: text.spec.x, y: text.spec.y}) : null;
    return (
        <BitmapCenterContext.Provider value={keeper}>
        <div ref={root} className="p2 be" data-instant-tips="" data-pixel={doc.pixel || undefined} data-backdrop={backdrop} tabIndex={-1}
            onPointerDownCapture={e => focusPaintSurface(e.currentTarget, e.target)}
            onContextMenu={e => !isPaintTextInput(e.target) && e.preventDefault()}
            onDragOver={e => e.dataTransfer.types.includes('Files') && e.preventDefault()}
            onDrop={e => {
                const file = [...e.dataTransfer.files].find(f => f.type.startsWith('image/') || isDrawingFile(f));
                if (file && isDrawingFile(file)) {
                    e.preventDefault();
                    void readDrawing(file).then(({frames, lost}) => {
                        session.insertDoc(frames[0], file.name.replace(/\.[^.]+$/, ''));
                        tellLost(lost);
                    }).catch((error: Error) => toast.error(error.message));
                } else if (file) {
                    e.preventDefault();
                    void imagePiece(file).then(piece => session.paste(piece)).catch((error: Error) => toast.error(error.message));
                }
            }}>
            {/* 先量有多宽再摆，画布第一次适应窗口用的才是对的大小。 */}
            {room ? <>
            <TopBar session={session} panel={panel} setPanel={p => open(p as Panel)} side={side} setSide={setSide} desk={desk} size={size}
                undo={undo} redo={redo} onVector={onVector && (() => onVector(session))} onBack={onBack} sharpens={sharpens} stage={stage} name={name ?? t('图片')} />
            <div className="be-body">
                <div className="be-rail" role="toolbar" aria-orientation="vertical" aria-label={t('工具')}>
                    {RAIL.map((group, i) => <React.Fragment key={i}>
                        {i ? <i /> : null}
                        {group.map(id => <Btn key={id} title={tipOf(id)} on={tool === id} onClick={() => choose(id)}>{TOOLS[id].icon}</Btn>)}
                    </React.Fragment>)}
                    {onRail.length ? <i /> : null}
                    {onRail.map(x => <Btn key={x.id} title={x.name} on={x.on} onClick={x.run}>{x.icon}</Btn>)}
                    <Btn title={t('更多工具')} on={panel === 'more'} onClick={() => open('more')}><LuEllipsis /></Btn>
                    <span className="be-gap" />
                    {slot && !modal && sliders ? <>
                        <VSlider label={t('大小')} title={`${t('笔刷大小')}  [`} value={Math.log(Math.max(1, hand.size)) / Math.log(maxSize)}
                            text={String(Math.round(hand.size))} onChange={n => session.setHand({size: Math.max(1, Math.round(maxSize ** n))})} />
                        {tool === 'remove' ? null : <VSlider label={tool === 'smudge' ? t('强度') : t('不透明度')} title={tool === 'smudge' ? t('涂抹强度') : t('不透明度')}
                            value={hand.opacity} text={String(Math.round(hand.opacity * 100))} onChange={n => session.setHand({opacity: n})} />}
                    </> : null}
                    {/* 颜色面板没摆在外面时，当前颜色还看得见，点一下打开它。 */}
                    {colourShown ? null : <Pair session={session} onOpen={() => (side && !crowded ? desk.reveal('colour') : crowded ? setPanel(null) : setSide(true))} />}
                </div>
                {left}
                {panel === 'more' ? <div className="be-col be-more">
                    <div className="be-head"><b>{t('更多工具')}</b></div>
                    {extras.map(x => <div className="be-more-row" key={x.id}>
                        <button type="button" onClick={x.run}>{x.icon}<span>{x.name.split('  ')[0]}</span></button>
                        <Btn title={pinned.includes(x.id) ? t('从工具栏移除') : t('固定到工具栏')} on={pinned.includes(x.id)}
                            onClick={() => setPrefs({pinned: pinned.includes(x.id) ? pinned.filter(p => p !== x.id) : [...pinned, x.id]})}>
                            {pinned.includes(x.id) ? <LuPinOff /> : <LuPin />}</Btn>
                    </div>)}
                </div> : null}
                {panel === 'library' ? <BrushLibrary session={session} onEdit={() => setPanel('studio')} /> : null}
                {panel === 'studio' ? <BrushStudio session={session} onClose={() => setPanel(null)} /> : null}
                {panel === 'filter' ? <FilterPanel session={session} /> : null}
                {panel === 'symmetry' ? <Symmetry session={session} /> : null}
                {panel === 'guide' ? <Guides session={session} /> : null}
                {panel === 'settings' ? <PenSettings /> : null}
                <div className={`be-stage${readOnly ? ' is-readonly' : ''}`}>
                    <View session={session} ghosts={ghosts} frame={frame} stage={stage} size={size} where={targetId ? costumeId : undefined}
                        onSettled={() => keeper.dirty && keeper.preview()} />
                    {screen && blocked ? <div className="be-block" role="status" style={{left: screen.x + 14, top: screen.y + 14}}>
                        <span>{blocked.text}</span>
                        {blocked.fix ? <button type="button" onClick={blocked.fix.run}>{blocked.fix.label}</button> : null}
                    </div> : null}
                    {text && textAt ? <textarea key={costumeId} className="be-type" autoFocus value={text.spec.text} spellCheck={false}
                        aria-label={t('文字内容')} placeholder={t('输入文字')}
                        style={{left: textAt.x, top: textAt.y + (text.spec.size * text.spec.lineHeight * view.scale * Math.max(1, text.spec.text.split('\n').length)) + 10}}
                        onChange={e => text.change({text: e.target.value})}
                        onKeyDown={e => {
                            e.stopPropagation();
                            if (e.key === 'Escape') text.apply();
                        }} /> : null}
                    {reference ? <Reference url={reference} onClose={() => setReference(null)} onPick={c => session.set({colour: c})} /> : null}
                    <DeskFloats api={desk} />
                </div>
                {desk.shown.right.length ? <Column side="right" api={desk} /> : null}
            </div>
            </> : null}
        </div>
        </BitmapCenterContext.Provider>
    );
};

/** 最近开过的几张留着会话：切走再切回来，撤销记录还在。 */
const kept = new Map<string, {session: BitmapSession; assetId: string | null; centre: string}>();
const centreKey = (costume: Costume | null | undefined): string =>
    costume ? [costume.rotationCenterX, costume.rotationCenterY, costume.bitmapResolution].join('|') : '';
const KEEP = 4;

const BitmapEditor: React.FC<{
    targetId: string; costume: Costume; ghosts: OnionGhost[] | null; frame: OnionGhost | null; onVector: (session: BitmapSession) => void;
}> = ({targetId, costume, ghosts, frame, onVector}) => {
    const costumeId = String(costume.id);
    const [live, setLive] = useState<{session: BitmapSession; keeper: Keeper} | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [again, setAgain] = useState(0);
    const latest = useRef(costume);
    latest.current = costume;
    const stage = useStageSize();

    useEffect(() => {
        let gone = false;
        let keeper: Keeper | null = null;
        const key = `${targetId}/${costumeId}`;
        const open = (session: BitmapSession): void => {
            keeper = new Keeper({targetId, costumeId}, session, latest.current.assetId ?? null, () => setAgain(n => n + 1));
            setProblem(null);
            setLive({session, keeper});
        };
        const had = kept.get(key);
        if (had && had.assetId === latest.current.assetId && had.centre === centreKey(latest.current)) {
            open(had.session);
        } else {
            openCostume(latest.current).then(doc => {
                if (!gone) open(new BitmapSession(doc));
            }).catch((error: Error) => {
                if (!gone) setProblem(error.message);
            });
        }
        return () => {
            gone = true;
            if (keeper) {
                keeper.dispose();
                kept.delete(key);
                const record = targetById(targetId)?.getCostumes?.().find((c: Costume) => String(c.id) === costumeId);
                kept.set(key, {session: keeper.session, assetId: keeper.assetId, centre: centreKey(record)});
                if (kept.size > KEEP) {
                    kept.delete(kept.keys().next().value as string);
                }
            }
            setLive(null);
        };
    }, [targetId, costumeId, again]);

    useEffect(() => {
        if (!live) {
            return undefined;
        }
        const {keeper} = live;
        const offs = [onFlushRequest(quiet => keeper.flush(quiet)), onPendingEdits(() => keeper.dirty)];
        return () => offs.forEach(off => off());
    }, [live]);

    return live ? <Workspace key={`${costumeId}${again}`} session={live.session} keeper={live.keeper} ghosts={ghosts} frame={frame} stage={stage} onVector={onVector} name={String(costume.name)} /> :
        <div className="p2 be"><div className="be-loading">{problem}</div></div>;
};

export default BitmapEditor;
