import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
    LuBlend, LuCircleDashed, LuDroplet, LuEllipsis, LuEye, LuEyeOff, LuFlipHorizontal2, LuFlipVertical2, LuGroup, LuLayers, LuPlus,
    LuRotateCw, LuSlidersHorizontal, LuStretchHorizontal, LuStretchVertical, LuUngroup
} from 'react-icons/lu';
import {t, tm} from '@/i18n';
import {ColourPicker, type ColourStore} from '@/ui/ColourPicker';
import {comboFor, readable} from '@/ui/keymap';
import {toast} from '@/ui/toast';
import {ExportFormat, exportNow} from '../io/exportFile';
import {BooleanOp} from '../model/booleanCurve';
import {
    Align, align, booleanOp, distribute, editEffects, editFills, editStrokes, flattenOutlineCmd, flip, hasPath, nextEffect, nextFill,
    nextStroke, nudge, outlineOf, setOutlineCmd, setProps
} from '../model/commands';
import {BlendMode, Doc, Effect, Fill, NodeId, OutlineStyle, PathNode, SceneNode, Stroke, findNode, solid, updateNode} from '../model/doc';
import {vec} from '../model/geom';
import {effectiveCornerRadius, pathBounds} from '../model/path';
import {parseColour} from '../model/recolor';
import {docPalette, swapDoc, topColours} from '../model/replaceColour';
import {starGeometry, starMatchesPath, updateStarSpec, type StarSpecPatch} from '../model/starShape';
import {angleOf, bakeOwnTransform, isDistorted, selectionBounds, setAngle} from '../model/transform';
import {ColourField, Field, IconButton, NumberField, RowActions, Segmented, SliderField, icons as marks, joinColour, splitColour, useStopKeys} from './bits';
import {Fly, Item, Strip, useTry} from './Fly';
import FontPicker from './FontPicker';
import {FillKind, PaintRow, asKind, kindIcon, pickImage} from './GradientEditor';
import {kindName} from './LayerMark';
import {More, glyph} from './More';
import {Btn, toolOptions} from './Shell';
import {ALIGN_ICONS, CAP_ICONS, DASH_ICONS, JOIN_ICONS} from './strokeIcons';
import {addSwatch, onSwatchesChanged, removeSwatch, swatches} from './swatches';
import TextContentField from './TextContentField';
import {SHAPE_TOOLS, TOOLS} from './Tools';
import type {Editor} from './useEditor';

/**
 * 右栏：选中的东西长什么样，以及怎么改。
 *
 * 每一行都是两列加一个图标位；常用的摆在外面，成套的设置收在行尾那颗钮里。
 * 多选时显示大家共同的值，不一样就空着 —— 空着改一下就是全部设成那个值。
 */

/* 图标和选项 ---------------------------------------------------------------- */

const ANGLE = glyph('M3 3v10h10M3 7.5A5.5 5.5 0 0 1 8.5 13');
const CORNER = glyph('M3 13V8a5 5 0 0 1 5-5h5');
const OUTER = glyph('M2.5 2.5h8v8h-8zM5.5 13.5h8v-8');
const INNER = glyph('M2.5 2.5h11v11h-11zM5.5 11V5.5H11');
const OPACITY = (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="M8 4h2v2H8zM6 6h2v2H6zM10 6h2v2h-2zM8 8h2v2H8zM6 10h2v2H6zM10 10h2v2h-2z" fill="currentColor" />
    </svg>
);
const WEIGHT = (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 3h12v1H2zM2 6.5h12v2H2zM2 11h12v3H2z" /></svg>
);
const ORDER = [
    {to: 'front', name: tm('移到最前'), icon: glyph('M3 2.6h10M8 13.4V6M4.4 9.4L8 5.8L11.6 9.4')},
    {to: 'forward', name: tm('往前一层'), icon: glyph('M8 13.2V4.4M4.4 8L8 4.4L11.6 8')},
    {to: 'backward', name: tm('往后一层'), icon: glyph('M8 2.8v8.8M4.4 8L8 11.6L11.6 8')},
    {to: 'back', name: tm('移到最后'), icon: glyph('M3 13.4h10M8 2.6V10M4.4 6.6L8 10.2L11.6 6.6')}
] as const;
const BOOLEANS: {op: BooleanOp; title: string; solid: string; line?: string}[] = [
    {op: 'union', title: tm('合并选中的形状'), solid: 'M2 2h9v3h3v9H5v-3H2z'},
    {op: 'subtract', title: tm('从最底层形状中减去上方形状'), solid: 'M2 2h9v3H5v6H2z', line: 'M5.5 5.5h8v8h-8z'},
    {op: 'intersect', title: tm('仅保留重叠的部分'), solid: 'M5 5h6v6H5z', line: 'M2.5 2.5h8v8h-8zM5.5 5.5h8v8h-8z'},
    {op: 'exclude', title: tm('仅保留不重叠的部分'), solid: 'M2 2h9v3H5v6H2zM11 5h3v9H5v-3h6z'}
];
/** 按「变暗 / 变亮 / 对比 / 相减 / 换色」分组，和别的画图软件一个顺序。 */
const BLENDS: [BlendMode, string][][] = [
    [['normal', tm('正常')]],
    [['darken', tm('变暗')], ['multiply', tm('正片叠底')], ['color-burn', tm('颜色加深')]],
    [['lighten', tm('变亮')], ['screen', tm('滤色')], ['color-dodge', tm('颜色减淡')]],
    [['overlay', tm('叠加')], ['soft-light', tm('柔光')], ['hard-light', tm('强光')]],
    [['difference', tm('差值')], ['exclusion', tm('排除')]],
    [['hue', tm('色相')], ['saturation', tm('饱和度')], ['color', tm('颜色')], ['luminosity', tm('明度')]]
];
const PAINTS: Record<FillKind, string> = {
    solid: tm('纯色'), linear: tm('线性渐变'), radial: tm('径向渐变'), angular: tm('角度渐变'), diamond: tm('菱形渐变'), image: tm('图片填充')
};
/** 描边的颜料只有这三种：别的是按包围盒铺的图案，描边伸出包围盒的那一半接不上。 */
const STROKE_PAINTS: FillKind[] = ['solid', 'linear', 'radial'];
const EFFECTS: {name: string; icon: React.ReactNode; is: (e: Effect) => boolean; make: () => Effect}[] = [
    {name: tm('外发光'), icon: <LuCircleDashed />, is: e => e.kind === 'dropShadow' && e.style === 'glow', make: () => (
        {kind: 'dropShadow', offset: vec(0, 0), blur: 12, spread: 4, colour: 'rgba(255,255,255,0.9)', style: 'glow'})},
    {name: tm('内发光'), icon: <LuCircleDashed />, is: e => e.kind === 'innerShadow' && e.style === 'glow', make: () => (
        {kind: 'innerShadow', offset: vec(0, 0), blur: 10, spread: 2, colour: 'rgba(255,255,255,0.9)', style: 'glow'})},
    {name: tm('外阴影'), icon: OUTER, is: e => e.kind === 'dropShadow', make: () => nextEffect('dropShadow')},
    {name: tm('内阴影'), icon: INNER, is: e => e.kind === 'innerShadow', make: () => nextEffect('innerShadow')},
    {name: tm('图层模糊'), icon: <LuDroplet />, is: e => e.kind === 'layerBlur', make: () => nextEffect('layerBlur')},
    {name: tm('背景模糊'), icon: <LuBlend />, is: e => e.kind === 'backgroundBlur', make: () => nextEffect('backgroundBlur')}
];
/**
 * 玻璃预设：一次写入可继续调的背景模糊、高光和淡色底色，并把不透明底色压成半透明，
 * 让背景模糊透得出来。每种只用一层背景模糊，高光用内阴影代替额外的离屏图层。
 */
type GlassPreset = {label: string; apply: (doc: Doc, ids: NodeId[]) => Doc};
const glassApply = (
    blur: number, base: number, tint: number, rim: number, shadow?: number
): GlassPreset['apply'] => (doc, ids) => {
    const effects: Effect[] = [
        {kind: 'backgroundBlur', blur},
        {kind: 'innerShadow', offset: vec(0, 0), blur: 4, spread: 0,
            colour: `rgba(255,255,255,${rim})`}
    ];
    if (shadow !== undefined) {
        effects.push({kind: 'dropShadow', offset: vec(0, 3), blur: shadow, spread: 0,
            colour: 'rgba(0,0,0,0.18)'});
    }
    return editFills(editEffects(doc, ids, list => [...list, ...effects]), ids, fills => [
        ...fills.map(f => (f.on !== false && (f.opacity ?? 1) > 0.5 ? {...f, opacity: base} : f)),
        solid('#ffffff', tint)
    ]);
};
const GLASS_PRESETS: GlassPreset[] = [
    {label: tm('磨砂玻璃'), apply: glassApply(10, 0.32, 0.16, 0.22)},
    {label: tm('玻璃'), apply: glassApply(8, 0.22, 0.10, 0.40, 10)},
    {label: tm('亚克力'), apply: glassApply(16, 0.40, 0.24, 0.26, 6)}
];

const withKey = (text: string, id: string): string => {
    const combo = comboFor(id);
    return combo ? `${text}  ${readable(combo)}` : text;
};

/* 排版 -------------------------------------------------------------------- */

const Part: React.FC<{title: string; right?: React.ReactNode; children?: React.ReactNode}> = ({title, right, children}) => (
    <section className={`ve-part${React.Children.toArray(children).length ? '' : ' is-bare'}`}>
        <header><b>{title}</b><span className="ve-gap" />{right}</header>
        {children}
    </section>
);

const Row: React.FC<{labels?: string[]; slot?: React.ReactNode; className?: string; children: React.ReactNode}> = ({labels, slot, className, children}) => (
    <div className={className}>
        {labels ? <div className="ve-row ve-labels">{labels.map(label => <span key={label}>{label}</span>)}</div> : null}
        <div className="ve-row">{children}{slot ? <span className="ve-slot">{slot}</span> : null}</div>
    </div>
);

const Buttons: React.FC<{wide?: boolean; items: [React.ReactNode, string, () => void][]}> = ({wide, items}) => (
    <div className={`ve-buttons${wide ? ' is-wide' : ''}`}>
        {items.map(([icon, title, go]) => <button key={title} type="button" title={title} aria-label={title}
            onMouseDown={e => e.preventDefault()} onClick={go}>{icon}</button>)}
    </div>
);

/** 多选时各不相同的数：空着，写一句「不一致」，改了就是全部设成新值。 */
const Num: React.FC<React.ComponentProps<typeof NumberField>> = props => (
    <div className={`ve-num${props.value === null ? ' is-mixed' : ''}`} data-mixed={props.value === null ? t('不一致') : undefined}><NumberField {...props} /></div>
);

/* 颜料 -------------------------------------------------------------------- */

const useSwatches = (): {swatches: string[]; store: ColourStore} => {
    const [list, setList] = useState(swatches);
    useEffect(() => onSwatchesChanged(() => setList(swatches())), []);
    return {
        swatches: list,
        store: {
            add: colour => {
                if (addSwatch(colour) === 'same') toast.info(t('该颜色已在色板最前'));
            },
            drop: removeSwatch
        }
    };
};

/** 渐变的设置打开时，画布上亮出它的控制杆。 */
const Activate: React.FC<{run: () => void}> = ({run}) => {
    const latest = useRef(run);
    latest.current = run;
    useEffect(() => latest.current(), []);
    return null;
};

const Paint: React.FC<{
    paint: Fill;
    kinds?: FillKind[];
    /** 多选时几个图形这一层不一样：色值空着，选一个颜色就全部换成它。 */
    mixed?: boolean;
    on: boolean;
    active: boolean;
    onChange: (next: Fill) => void;
    /** 拖色标的时候：先看、抬手记一步。 */
    onLive: (next: Fill) => void;
    onEnd: (next: Fill, before: Fill) => void;
    onActivate: () => void;
    onToggle: () => void;
    onRemove: () => void;
}> = ({paint, kinds, mixed, on, active, onChange, onLive, onEnd, onActivate, onToggle, onRemove}) => {
    const palette = useSwatches();
    /** 刚从纯色换过来：设置接着开着，不用再点一次。 */
    const fresh = useRef(false);
    const strip = (
        <Strip<FillKind> value={mixed ? null : paint.kind}
            items={(Object.keys(PAINTS) as FillKind[]).filter(kind => !kinds || kinds.includes(kind)).map(kind => ({id: kind, icon: kindIcon(kind), title: t(PAINTS[kind])}))}
            onPick={kind => {
                if (kind === 'image') {
                    void pickImage().then(picked => {
                        if (picked) onChange(asKind(paint, 'image', picked));
                    });
                    return;
                }
                fresh.current = kind !== 'solid';
                onChange(asKind(paint, kind));
            }} />
    );
    const {hex, opacity} = splitColour(paint.kind === 'solid' ? paint.colour : '#000000');
    const name = t(PAINTS[paint.kind]);
    return (
        <div className={`ve-paint${on ? '' : ' is-off'}`}>
            {mixed ? (
                <ColourField mixed value="#000000" top={strip} {...palette} onChange={colour => onChange({kind: 'solid', colour})} />
            ) : paint.kind === 'solid' ? (
                <ColourField value={paint.colour} alpha={(paint.opacity ?? 1) * opacity} top={strip} {...palette}
                    onChange={colour => onChange({...paint, colour})}
                    onAlpha={a => onChange({...paint, colour: joinColour(hex, 1), opacity: a})}
                    onPick={(h, a) => onChange({...paint, colour: joinColour(h, 1), opacity: a})} />
            ) : (
                <Fly title={name} className="ve-field" panel="is-form" start={fresh.current} label={<>
                    {paint.kind === 'image' ? kindIcon('image') :
                        <i style={{background: `linear-gradient(90deg, ${paint.stops.map(s => `${s.colour} ${Math.round(s.at * 100)}%`).join(', ')})`}} />}
                    <span>{name}</span>
                </>}>
                    {() => <>
                        <Activate run={onActivate} />
                        {strip}
                        <div className="fly-grad">
                            <PaintRow fill={paint} kinds={kinds} active={active} onActivate={onActivate} onChange={onChange} onLive={onLive}
                                onEnd={onEnd} onRemove={onRemove} />
                        </div>
                    </>}
                </Fly>
            )}
            <RowActions on={on} onToggle={onToggle} onRemove={onRemove} />
        </div>
    );
};

/**
 * 用到的颜色：改一个，用到它的地方一起变。
 *
 * 拾色器开着的这一段始终从打开时那份文档换：拖动时会路过别的颜色，从上一步的结果接着换的话，
 * 路过谁就和谁并成一个，再也分不开了。
 */
const Colours: React.FC<{editor: Editor; ids: NodeId[] | null}> = ({editor, ids}) => {
    const {doc} = editor;
    const key = ids?.join(' ');
    const list = useMemo(() => {
        const children = ids ? ids.map(id => findNode(doc, id)).filter((n): n is SceneNode => !!n) : doc.children;
        return topColours([docPalette({...doc, children})], 21);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc, key]);
    const [open, setOpen] = useState<{i: number; el: HTMLElement; list: string[]} | null>(null);
    const from = useRef<{base: Doc; made: Doc; colour: string; now: string} | null>(null);
    const change = (to: string): void => {
        let was = from.current;
        if (!was) return;
        // 期间文档被别人改过（协作、撤销）：从现在这份、现在这个颜色接着来。
        if (doc !== was.made) was = {base: doc, made: doc, colour: was.now, now: was.now};
        const [a, b] = [parseColour(was.colour), parseColour(to)];
        if (!a || !b) return;
        const swap = {from: a, to: b, tolerance: 0};
        const made = ids ? ids.reduce((d, id) => updateNode(d, id, n => swapDoc({...d, children: [n]}, swap).children[0]), was.base) : swapDoc(was.base, swap);
        from.current = {...was, made, now: to};
        editor.setDoc(made);
    };
    const shown = open ? open.list.map((c, i) => (i === open.i ? from.current?.now ?? c : c)) : list;
    return (
        <div className="ve-colours">
            {shown.map((colour, i) => (
                <button key={i} type="button" title={colour.toUpperCase()} aria-label={colour.toUpperCase()} style={{background: colour}} onClick={e => {
                    if (open) return;
                    from.current = {base: doc, made: doc, colour, now: colour};
                    setOpen({i, el: e.currentTarget, list});
                }} />
            ))}
            {open ? <ColourPicker value={from.current?.now ?? '#000000'} alpha={false} anchor={open.el.getBoundingClientRect()} home={open.el} onChange={change}
                onClose={() => {
                    from.current = null;
                    // 关它的那一下可能正落在色块上，等这一下过去再收，不然又打开了。
                    window.setTimeout(() => setOpen(null), 0);
                }} /> : null}
        </div>
    );
};

/* 几节单独的 ---------------------------------------------------------------- */

/** 指着哪一种，画布上就先看到哪一种。 */
const Blends: React.FC<{editor: Editor; value: BlendMode | null; close: () => void}> = ({editor, value, close}) => {
    const {show, keep} = useTry(editor);
    const made = (blend: BlendMode): Doc => setProps(editor.doc, editor.selection, {blend});
    return (
        <div onPointerLeave={() => show(editor.doc)}>
            {BLENDS.map((set, i) => <React.Fragment key={i}>
                {i ? <hr /> : null}
                {set.map(([id, name]) => <Item key={id} check={value === id} onPointerEnter={() => show(made(id))} onClick={() => {
                    keep(made(id));
                    close();
                }}>{t(name)}</Item>)}
            </React.Fragment>)}
        </div>
    );
};

const EffectForm: React.FC<{name: string; effect: Effect; onChange: (next: Effect) => void}> = ({name, effect: e, onChange}) => (
    <>
        <b>{name}</b>
        {'offset' in e ? <>
            <div className="fly-two">
                <NumberField label="X" value={e.offset.x} onChange={x => onChange({...e, offset: vec(x, e.offset.y)})} />
                <NumberField label="Y" value={e.offset.y} onChange={y => onChange({...e, offset: vec(e.offset.x, y)})} />
            </div>
            <div className="fly-two">
                <NumberField label={t('模糊')} value={e.blur} min={0} onChange={blur => onChange({...e, blur})} />
                <NumberField label={t('扩展')} value={e.spread ?? 0} onChange={spread => onChange({...e, spread})} />
            </div>
            <div className="ve-paint">
                <ColourField value={e.colour} alpha={splitColour(e.colour).opacity} onChange={colour => onChange({...e, colour})}
                    onAlpha={a => onChange({...e, colour: joinColour(splitColour(e.colour).hex, a)})}
                    onPick={(h, a) => onChange({...e, colour: joinColour(h, a)})} />
            </div>
        </> : <NumberField label={t('模糊')} value={e.blur} min={0} onChange={blur => onChange({...e, blur})} />}
    </>
);

/** 选了东西就只导出那些，没选就是整幅。 */
const Export: React.FC<{editor: Editor}> = ({editor}) => {
    const [open, setOpen] = useState(false);
    const [format, setFormat] = useState<ExportFormat>('png');
    const [scale, setScale] = useState('1');
    const [busy, setBusy] = useState(false);
    const some = editor.selection.length > 0;
    return (
        <Part title={t('导出')} right={<Btn title={t('导出')} on={open} onClick={() => setOpen(!open)}><LuPlus /></Btn>}>
            {open ? <>
                <Row labels={format === 'png' ? [t('格式'), t('倍数')] : [t('格式')]}>
                    <Segmented value={format} options={[{value: 'png', label: 'PNG', title: t('位图')}, {value: 'svg', label: 'SVG', title: t('矢量')}]} onChange={setFormat} />
                    {format === 'png' ? <Segmented value={scale} options={['1', '2', '4'].map(n => ({value: n, label: `${n}×`}))} onChange={setScale} /> : null}
                </Row>
                <button type="button" className="ve-wide" disabled={busy} onClick={() => {
                    setBusy(true);
                    exportNow(editor.doc, editor.selection, some ? t('选中') : t('造型'), {format, scale: Number(scale), padding: 2}).finally(() => setBusy(false));
                }}>{some ? t('导出选中的') : t('导出整幅')}</button>
            </> : null}
        </Part>
    );
};

/** 把图片描成矢量。 */
const Trace: React.FC<{editor: Editor}> = ({editor}) => {
    const [threshold, setThreshold] = useState(50);
    const [colours, setColours] = useState(6);
    const [smooth, setSmooth] = useState(true);
    return (
        <Part title={t('描摹为矢量')}>
            <Row labels={[t('边缘'), t('阈值')]}>
                <Segmented value={smooth ? 'smooth' : 'sharp'} onChange={v => setSmooth(v === 'smooth')}
                    options={[{value: 'smooth', label: t('平滑'), title: t('平滑锯齿状阶梯边缘')}, {value: 'sharp', label: t('原样')}]} />
                <NumberField value={threshold} min={0} max={100} suffix="%" onChange={setThreshold} />
            </Row>
            <button type="button" className="ve-wide" title={t('按轮廓描摹为单色矢量')}
                onClick={() => editor.traceSelection({threshold: threshold / 100, smooth, mode: 'alpha'})}>{t('描摹轮廓')}</button>
            <Row labels={[t('颜色数')]}>
                <NumberField value={colours} min={2} max={16} onChange={n => setColours(Math.round(n))} />
                <button type="button" className="ve-wide" title={t('按颜色分层描摹为一组彩色矢量')}
                    onClick={() => editor.traceColoursSelection(colours, smooth)}>{t('描摹为多色')}</button>
            </Row>
        </Part>
    );
};

/* 选中的东西 ---------------------------------------------------------------- */

/** 圆角最多到短边的一半：再大也切不出更圆的角。 */
const cornerLimit = (nodes: SceneNode[]): number => {
    let limit = Infinity;
    for (const node of nodes) {
        if (node.kind === 'path') {
            const own = isDistorted(node.transform) ? bakeOwnTransform(node) : node;
            const b = own.kind === 'path' ? pathBounds(own.path) : null;
            if (b) limit = Math.min(limit, Math.min(b.width, b.height) / 2);
        } else if (node.kind === 'raster') {
            limit = Math.min(limit, Math.min(node.width, node.height) / 2);
        }
    }
    return Number.isFinite(limit) ? Math.max(0, Math.round(limit * 100) / 100) : 0;
};

const cornerOf = (nodes: SceneNode[]): number | null => {
    const radii = nodes.flatMap(node => (node.kind === 'path'
        ? node.path.subPaths.flatMap((sub, s) => sub.anchors.map((_, i) => effectiveCornerRadius(node.path, node.cornerRadius, s, i)))
        : node.kind === 'raster' ? [node.cornerRadius ?? 0] : []));
    return radii.some(r => r !== radii[0]) ? null : radii[0] ?? 0;
};

/** 被拉伸过的路径先烘成真实尺寸，圆角才是圆的（见 isDistorted）。 */
const undistorted = (doc: Doc, ids: NodeId[]): Doc => ids.reduce((d, id) => updateNode(d, id, node =>
    (node.kind === 'path' && isDistorted(node.transform) ? bakeOwnTransform(node) : node)), doc);

/** 坐标来回换算会差一点点，差到这么小算同一个值。 */
const print = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)) ?? '';

export interface PanelProps {
    editor: Editor;
    onArray: (at: {x: number; y: number}) => void;
    onRecolour: (at: {x: number; y: number}) => void;
}

const Picked: React.FC<PanelProps & {nodes: SceneNode[]}> = ({editor, nodes, onArray, onRecolour}) => {
    const {doc, selection} = editor;
    const head = useRef<HTMLDivElement>(null);
    const one = nodes.length === 1 ? nodes[0] : null;
    const many = nodes.length > 1;
    const go = (next: Doc): void => editor.setDoc(next);
    const props = (patch: Partial<SceneNode>): void => go(setProps(doc, selection, patch));
    const same = <T,>(read: (node: SceneNode) => T): T | null => {
        const first = read(nodes[0]);
        return nodes.every(node => read(node) === first) ? first : null;
    };
    const box = selectionBounds(doc, selection);
    // 位置是选中图形包围盒的中心，相对造型的旋转中心，按舞台坐标（向上 Y 为正，#672）。
    const x = box ? Math.round(box.x + (box.width / 2) - doc.rotationCentre.x) : null;
    const y = box ? Math.round(doc.rotationCentre.y - (box.y + (box.height / 2))) || 0 : null;
    const move = (dx: number, dy: number): void => go(selection.reduce((d, id) => nudge(d, id, vec(dx, dy)), doc));
    const angle = ((): number | null => {
        const all = selection.map(id => angleOf(doc, id)).filter((a): a is number => a !== null);
        if (!all.length || all.some(a => Math.abs(a - all[0]) > 0.05)) return null;
        const rounded = Math.round(all[0] * 10) / 10;
        return Object.is(rounded, -0) || rounded === -180 ? Math.abs(rounded) : rounded;
    })();
    const lay = (how: Align) => (): void => go(align(doc, selection, how));
    const paths = nodes.filter((node): node is PathNode => node.kind === 'path');
    const allPaths = paths.length === nodes.length;
    const painted = nodes.flatMap(node => (node.kind === 'path' || node.kind === 'text' ? [node] : []));
    const round = nodes.every(node => node.kind === 'path' || node.kind === 'raster');
    const blend = same(node => node.blend ?? 'normal');
    const opacity = same(node => node.opacity ?? 1);
    const outline = outlineOf(doc, selection);
    const star = one?.kind === 'path' && starMatchesPath(one.star, one.path) ? one.star : null;
    const changeStar = (patch: StarSpecPatch): void => {
        if (!one || !star) return;
        const spec = updateStarSpec(star, patch);
        go(updateNode(doc, one.id, node => (node.kind !== 'path' ? node : {
            ...node, star: spec, path: {subPaths: starGeometry(spec).subPaths.map((sub, s) => ({
                ...sub, anchors: sub.anchors.map((anchor, i) => ({...anchor, cornerRadius: node.path.subPaths[s]?.anchors[i]?.cornerRadius}))
            }))}
        })));
    };
    const corner = (r: number): void => {
        // 整条统一设一个数时，各个点自己的圆角让位。
        const next = setProps(undistorted(doc, selection), selection, {cornerRadius: r} as Partial<SceneNode>);
        go(selection.reduce((d, id) => updateNode(d, id, node => (node.kind !== 'path' ? node : {
            ...node, path: {...node.path, subPaths: node.path.subPaths.map(sub => ({
                ...sub, anchors: sub.anchors.map(({cornerRadius: _, ...anchor}) => anchor)
            }))}
        })), next));
    };
    const smoothing = (n: number): void => go(selection.reduce((d, id) => updateNode(d, id, node => {
        if (node.kind !== 'path') return node;
        const {cornerSmoothing: _, ...rest} = node;
        return n > 0 ? {...rest, cornerSmoothing: Math.min(1, n / 100)} : rest;
    }), undistorted(doc, selection)));

    const withFill = (i: number, next: Fill): Doc => editFills(doc, selection, list => list.map((f, j) => (j === i ? next : f)));
    /*
     * 描边一层一行，多选时也是：第 i 行管每个选中图形各自的第 i 层，没有这一层的不动。
     * 改的是「作用在每一条上的一个改动」，不是「都换成这一条」—— 改粗细不该顺手把别人的颜色抹平。
     */
    const layers: Stroke[][] = [];
    for (const node of painted) {
        node.strokes.forEach((stroke, i) => (layers[i] ??= []).push(stroke));
    }
    const withStroke = (i: number, edit: (s: Stroke) => Stroke): Doc =>
        editStrokes(doc, selection, list => (i < list.length ? list.map((s, j) => (j === i ? edit(s) : s)) : list));
    const effects = (edit: (list: Effect[]) => Effect[]): void => go(editEffects(doc, selection, edit));

    const strokeRow = (list: Stroke[], i: number): React.ReactNode => {
        const s = list[0];
        const alike = (read: (stroke: Stroke) => unknown): boolean => list.every(other => print(read(other)) === print(read(s)));
        const pick = <T,>(read: (stroke: Stroke) => T): T | null => (alike(read) ? read(s) : null);
        const edit = (patch: (stroke: Stroke) => Partial<Stroke>): void => go(withStroke(i, stroke => ({...stroke, ...patch(stroke)})));
        const on = list.some(stroke => stroke.on !== false);
        const paint = (fill: Fill) => (stroke: Stroke): Stroke => ({...stroke, fill});
        return (
            <React.Fragment key={i}>
                <Paint paint={s.fill} kinds={STROKE_PAINTS} mixed={!alike(stroke => stroke.fill)} on={on}
                    active={list.length === 1 && editor.gradientTarget?.on === 'stroke' && editor.gradientTarget.layer === i}
                    onActivate={() => editor.setGradientLayer(i, 'stroke')}
                    onChange={fill => go(withStroke(i, paint(fill)))}
                    onLive={fill => editor.previewDoc(withStroke(i, paint(fill)))}
                    onEnd={(fill, before) => {
                        editor.markUndo(withStroke(i, paint(before)));
                        editor.previewDoc(withStroke(i, paint(fill)));
                    }}
                    onToggle={() => edit(() => ({on: !on}))}
                    onRemove={() => go(editStrokes(doc, selection, all => all.filter((_, j) => j !== i)))} />
                <Row labels={[t('位置'), t('粗细')]} slot={
                    <Fly title={t('描边样式')} panel="is-form" className="ve-btn" label={<LuSlidersHorizontal />}>{() => <>
                        <b>{t('描边样式')}</b>
                        <Field label={t('端点')}><Segmented value={pick(k => k.cap ?? 'round')} onChange={cap => edit(() => ({cap}))} options={[
                            {value: 'butt', label: CAP_ICONS.butt, title: t('平头')}, {value: 'round', label: CAP_ICONS.round, title: t('圆头')},
                            {value: 'square', label: CAP_ICONS.square, title: t('方头')}]} /></Field>
                        <Field label={t('拐角')}><Segmented value={pick(k => k.join ?? 'round')} onChange={join => edit(() => ({join}))} options={[
                            {value: 'miter', label: JOIN_ICONS.miter, title: t('尖角')}, {value: 'round', label: JOIN_ICONS.round, title: t('圆角')},
                            {value: 'bevel', label: JOIN_ICONS.bevel, title: t('斜角')}]} /></Field>
                        <Field label={t('线型')}><Segmented value={pick(k => (k.dash?.length ? 'dash' : 'solid'))}
                            onChange={k => edit(({width}) => ({dash: k === 'dash' ? [width * 3, width * 2] : undefined}))} options={[
                                {value: 'solid', label: DASH_ICONS.solid, title: t('实线')}, {value: 'dash', label: DASH_ICONS.dash, title: t('虚线')}]} /></Field>
                        {i === 0 && hasPath(doc, selection) ? <>
                            <hr />
                            <Segmented<OutlineStyle | 'line'> value={outline ?? 'line'} onChange={v => go(setOutlineCmd(doc, selection, v === 'line' ? null : v))} options={[
                                {value: 'line', label: t('普通')}, {value: 'stroke', label: t('轮廓'), title: t('将描边绘制为填充形状')},
                                {value: 'taper', label: t('锥形'), title: t('按描边宽度锥化为画笔笔触（一端粗、一端尖）')},
                                {value: 'leaf', label: t('叶形'), title: t('两端细、中间粗，形似叶片')}]} />
                            {outline ? <button type="button" className="fly-wide" title={t('将当前画法转换为实际路径，可按节点编辑（不可逆）')} onClick={() => {
                                go(flattenOutlineCmd(doc, selection));
                                editor.say(t('已转为路径'));
                            }}>{t('转为路径')}</button> : null}
                        </> : null}
                    </>}</Fly>}>
                    <Segmented value={pick(k => k.align ?? 'center')} onChange={v => edit(() => ({align: v}))} options={[
                        {value: 'inside', label: ALIGN_ICONS.inside, title: t('内描边')}, {value: 'center', label: ALIGN_ICONS.center, title: t('居中')},
                        {value: 'outside', label: ALIGN_ICONS.outside, title: t('外描边')}]} />
                    <Num label={WEIGHT} title={t('粗细')} value={pick(k => k.width)} min={0} step={0.5} scale={0.2} onChange={width => edit(() => ({width}))} />
                </Row>
            </React.Fragment>
        );
    };

    return (
        <>
            <div className="ve-head" ref={head}>
                <b>{many ? t('{length} 个图形', {length: nodes.length}) : kindName(nodes[0])}</b>
                <span className="ve-gap" />
                {one?.kind === 'group'
                    ? <Btn title={withKey(t('取消编组'), 'paint.vec.ungroup')} onClick={editor.ungroupSelection}><LuUngroup /></Btn>
                    : <Btn title={withKey(t('编组'), 'paint.vec.group')} onClick={editor.groupSelection}><LuGroup /></Btn>}
                <Fly title={t('更多操作')} panel="is-more" className="ve-btn" label={<LuEllipsis />}>
                    {close => <More editor={editor} nodes={nodes} close={close} onArray={onArray} onRecolour={onRecolour} at={() => {
                        const r = (head.current as HTMLDivElement).getBoundingClientRect();
                        return {x: r.right - 280, y: r.bottom};
                    }} />}
                </Fly>
            </div>
            {many && allPaths ? <div className="ve-under-head"><Row>
                <Buttons wide items={BOOLEANS.map(({op, title, solid, line}) => [
                    <svg key={op} viewBox="0 0 16 16" aria-hidden="true"><path d={solid} fill="currentColor" />
                        {line ? <path d={line} fill="none" stroke="currentColor" strokeOpacity=".5" /> : null}</svg>,
                    t(title), () => {
                        const made = booleanOp(doc, selection, op);
                        editor.setDoc(made.doc, made.id ? [made.id] : []);
                    }])} />
            </Row></div> : null}

            <Part title={t('位置')}>
                <Row labels={[t('对齐')]} slot={nodes.length > 2 ? <Fly title={t('等距分布')} className="ve-btn" label={<LuStretchHorizontal />}>{close => <>
                    <Item icon={<LuStretchVertical />} onClick={() => {
                        close();
                        go(distribute(doc, selection, 'x'));
                    }}>{t('横向等距')}</Item>
                    <Item icon={<LuStretchHorizontal />} onClick={() => {
                        close();
                        go(distribute(doc, selection, 'y'));
                    }}>{t('纵向等距')}</Item>
                </>}</Fly> : null}>
                    <Buttons items={[[marks.alignLeft, t('左对齐'), lay('left')], [marks.alignCentreX, t('水平居中'), lay('centreX')], [marks.alignRight, t('右对齐'), lay('right')]]} />
                    <Buttons items={[[marks.alignTop, t('顶对齐'), lay('top')], [marks.alignCentreY, t('垂直居中'), lay('centreY')], [marks.alignBottom, t('底对齐'), lay('bottom')]]} />
                </Row>
                <Row labels={[t('坐标')]} slot={<Fly title={t('前后顺序')} className="ve-btn" label={<LuLayers />}>{close => ORDER.map(({to, name, icon}) =>
                    <Item key={to} icon={icon} onClick={() => {
                        close();
                        editor.reorderSelection(to);
                    }}>{t(name)}</Item>)}</Fly>}>
                    <NumberField label="X" value={x} onChange={v => x !== null && move(v - x, 0)} />
                    {/* 舞台的 Y 向上为正，文档的向下为正。 */}
                    <NumberField label="Y" value={y} onChange={v => y !== null && move(0, y - v)} />
                </Row>
                <Row labels={[t('旋转')]}>
                    <Num label={ANGLE} title={t('旋转')} value={angle} suffix="°" onChange={a => go(setAngle(doc, selection, a))} />
                    <Buttons items={[
                        [<LuRotateCw key="r" />, t('顺时针转 90°'), () => {
                            // 角度不一样的几个，各自再转 90°。
                            go(selection.reduce((d, id) => setAngle(d, [id], ((((angleOf(d, id) ?? 0) + 270) % 360) + 360) % 360 - 180), doc));
                        }],
                        [<LuFlipHorizontal2 key="h" />, t('水平翻转'), () => go(flip(doc, selection, 'x'))],
                        [<LuFlipVertical2 key="v" />, t('垂直翻转'), () => go(flip(doc, selection, 'y'))]]} />
                </Row>
            </Part>

            <Part title={t('尺寸')}>
                <Row>
                    <NumberField label="W" title={t('宽')} value={box ? Math.round(box.width) : null} min={0} onChange={w => editor.resizeSelection(w, null)} />
                    <NumberField label="H" title={t('高')} value={box ? Math.round(box.height) : null} min={0} onChange={h => editor.resizeSelection(null, h)} />
                </Row>
            </Part>

            {star ? <Part title={t('星形参数')}>
                <Row labels={[t('内半径'), t('外半径')]}>
                    <NumberField title={t('半径使用拉伸前的设计单位；保留星形已有的拉伸比例')} value={star.innerRadius} min={0} max={star.outerRadius}
                        onChange={v => changeStar({innerRadius: v})} />
                    <NumberField title={t('半径使用拉伸前的设计单位；保留星形已有的拉伸比例')} value={star.outerRadius} min={Math.max(0.01, star.innerRadius)}
                        onChange={v => changeStar({outerRadius: v})} />
                </Row>
            </Part> : null}

            <Part title={t('外观')} right={
                <Fly title={t('混合模式')} className={`ve-btn${blend === 'normal' ? '' : ' is-used'}`} label={<LuDroplet />}>
                    {close => <Blends editor={editor} value={blend} close={close} />}</Fly>}>
                <Row labels={round ? [t('不透明度'), t('圆角')] : [t('不透明度')]} slot={paths.length ? <Fly title={t('圆角平滑度')} panel="is-form" className="ve-btn"
                    label={<LuSlidersHorizontal />}>{() => <>
                        <b>{t('圆角平滑度')}</b>
                        <SliderField label={t('平滑', {_: '圆角'})} min={0} max={100} suffix="%"
                            value={((v: number | null) => (v === null ? null : Math.round(v * 100)))(same(node => (node.kind === 'path' ? node.cornerSmoothing ?? 0 : 0)))}
                            onChange={smoothing} />
                    </>}</Fly> : null}>
                    <Num label={OPACITY} title={t('不透明度')} value={opacity === null ? null : Math.round(opacity * 100)} min={0} max={100} scale={0.5} suffix="%"
                        onChange={n => props({opacity: n / 100})} />
                    {round ? <Num label={CORNER} title={t('圆角')} value={cornerOf(nodes)} min={0} max={cornerLimit(nodes)} scale={0.2} onChange={corner} /> : null}
                </Row>
            </Part>

            {one?.kind === 'text' ? <Part title={t('文字')}>
                <TextContentField key={one.id} editor={editor} node={one} />
                <div className="ve-font"><FontPicker value={one.font} onChange={font => props({font} as Partial<SceneNode>)} /></div>
                <Row labels={[t('字号'), t('行高')]}>
                    <NumberField title={t('字号')} value={one.size} min={1} onChange={size => props({size} as Partial<SceneNode>)} />
                    <NumberField title={t('行高')} value={Math.round((one.lineHeight ?? 1.2) * 100)} min={0} suffix="%" onChange={n => props({lineHeight: n / 100} as Partial<SceneNode>)} />
                </Row>
                <Row labels={[t('字重'), t('字距')]}>
                    <NumberField title={t('字重')} value={one.weight ?? 400} min={100} max={900} step={100} scale={5} onChange={weight => props({weight} as Partial<SceneNode>)} />
                    <NumberField title={t('字距')} value={one.letterSpacing ?? 0} scale={0.2} onChange={letterSpacing => props({letterSpacing} as Partial<SceneNode>)} />
                </Row>
                <Row slot={<IconButton title={t('斜体')} on={!!one.italic} onClick={() => props({italic: !one.italic} as Partial<SceneNode>)}>{marks.italic}</IconButton>}>
                    <div className="is-wide"><Segmented value={one.align ?? 'left'} onChange={v => props({align: v} as Partial<SceneNode>)} options={[
                        {value: 'left', label: t('左'), title: t('左对齐')}, {value: 'center', label: t('中'), title: t('居中')}, {value: 'right', label: t('右'), title: t('右对齐')}]} /></div>
                </Row>
            </Part> : null}

            {painted.length ? <>
                <Part title={t('填充')} right={<Btn title={t('添加填充')} onClick={() => go(editFills(doc, selection, list => [...list, nextFill(list)]))}><LuPlus /></Btn>}>
                    {one && 'fills' in one ? one.fills.map((fill, i) => <Paint key={i} paint={fill} on={fill.on !== false}
                        active={editor.gradientTarget?.on !== 'stroke' && editor.gradientTarget?.layer === i}
                        onActivate={() => editor.setGradientLayer(i)}
                        onChange={next => go(withFill(i, next))}
                        onLive={next => editor.previewDoc(withFill(i, next))}
                        onEnd={(next, before) => {
                            // 先把拖之前那份记成撤销点，再落最终值：一次拖动就是一步。
                            editor.markUndo(withFill(i, before));
                            editor.previewDoc(withFill(i, next));
                        }}
                        onToggle={() => go(withFill(i, {...fill, on: fill.on === false}))}
                        onRemove={() => go(editFills(doc, selection, list => list.filter((_, j) => j !== i)))} />) : null}
                </Part>
                <Part title={t('描边')} right={<Btn title={t('添加描边')} onClick={() => go(editStrokes(doc, selection, list => [...list, nextStroke(list)]))}><LuPlus /></Btn>}>
                    {layers.map(strokeRow)}
                </Part>
            </> : null}
            {many || one?.kind === 'group' ? <Part title={t('所选颜色')}><Colours editor={editor} ids={selection} /></Part> : null}
            {one?.kind === 'raster' ? <Trace editor={editor} /> : null}

            <Part title={t('效果')} right={<Fly title={t('添加效果')} className="ve-btn" label={<LuPlus />}>{close => <>
                {EFFECTS.map(({name, icon, make}) =>
                    <Item key={name} icon={icon} onClick={() => {
                        close();
                        effects(list => [...list, make()]);
                    }}>{t(name)}</Item>)}
                <hr />
                {GLASS_PRESETS.map(({label, apply}) =>
                    <Item key={label} icon={<LuBlend />} onClick={() => {
                        close();
                        go(apply(doc, selection));
                    }}>{t(label)}</Item>)}
            </>}</Fly>}>
                {(one?.effects ?? []).map((effect, i) => {
                    const kind = EFFECTS.find(each => each.is(effect)) ?? EFFECTS[2];
                    const put = (next: Effect): void => effects(list => list.map((e, j) => (j === i ? next : e)));
                    const on = effect.on !== false;
                    return <div key={i} className={`ve-paint${on ? '' : ' is-off'}`}>
                        <Fly title={t(kind.name)} className="ve-field" panel="is-form" align="start" label={<>{kind.icon}<span>{t(kind.name)}</span></>}>
                            {() => <EffectForm name={t(kind.name)} effect={effect} onChange={put} />}</Fly>
                        <RowActions on={on} onToggle={() => put({...effect, on: !on})} onRemove={() => effects(list => list.filter((_, j) => j !== i))} />
                    </div>;
                })}
            </Part>
            <Export editor={editor} />
        </>
    );
};

/* 整栏 -------------------------------------------------------------------- */

/** 用造型做界面的那一半。 */
export interface InterfaceProps {
    /** 这张造型已经是界面了。 */
    on: boolean;
    /** 能不能做成界面：舞台、图片文件、动图不行。 */
    can: boolean;
    draw: boolean;
    setDraw: (draw: boolean) => void;
    preview: boolean;
    setPreview: (on: boolean) => void;
    controls: React.ReactNode;
}

const Inspector: React.FC<PanelProps & {
    ui?: InterfaceProps;
    onBitmap?: () => void;
    /** 手上工具的设置放在最上面；场景布局里它们在工具条下面。 */
    options?: boolean;
}> = ({ui, onBitmap, options = true, ...rest}) => {
    const {editor} = rest;
    const stop = useStopKeys();
    const scroll = useRef<HTMLDivElement>(null);
    const drawing = !ui || ui.draw || !(ui.on || ui.can);
    useLayoutEffect(() => {
        if (ui?.on) scroll.current?.scrollTo(0, 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drawing, ui?.on, editor.selection[0]]);
    const nodes = editor.selection.map(id => findNode(editor.doc, id)).filter((node): node is SceneNode => !!node);
    const tool = options ? toolOptions(editor) : null;
    const name = TOOLS.find(each => each.id === editor.tool)?.name;
    return (
        <>
            {ui && (ui.on || ui.can) ? <div className="ve-bar" role="tablist">
                <button type="button" role="tab" className="ve-tab" aria-selected={drawing} onClick={() => ui.setDraw(true)}>{t('绘制')}</button>
                <button type="button" role="tab" className="ve-tab" aria-selected={!drawing} onClick={() => ui.setDraw(false)}>{t('界面')}</button>
                <span className="ve-gap" />
                {ui.on && !drawing ? <Btn title={t('预览数据')} on={ui.preview} onClick={() => ui.setPreview(!ui.preview)}>{ui.preview ? <LuEye /> : <LuEyeOff />}</Btn> : null}
            </div> : null}
            <div className="ve-scroll" ref={scroll}>
                <div ref={stop}>
                    {tool ? <section className={`ve-part ve-options${SHAPE_TOOLS.includes(editor.tool) ? ' is-shape' : ''}`}>
                        <header><b>{name ? t(name) : ''}</b></header>{tool}
                    </section> : null}
                    {!drawing ? <div className="ve-ui">
                        {ui?.on ? null : <p className="ve-note">{t('做成能在舞台上点的界面：加按钮、输入框、滑杆，再给图层设置交互。')}</p>}
                        {ui?.controls}
                    </div> : nodes.length ? <Picked {...rest} nodes={nodes} /> : <>
                        <Part title={t('造型颜色')}><Colours editor={editor} ids={null} /></Part>
                        <Export editor={editor} />
                        {onBitmap || (ui && !ui.can && ui.controls) ? <section className="ve-part is-last ve-ui">
                            {ui && !ui.can && !ui.on ? ui.controls : null}
                            {onBitmap ? <button type="button" className="ve-wide" title={t('新建一张位图造型，用笔刷和图层接着画；这张保留')}
                                onClick={onBitmap}>{t('转为位图造型')}</button> : null}
                        </section> : null}
                    </>}
                </div>
            </div>
        </>
    );
};

export default Inspector;
