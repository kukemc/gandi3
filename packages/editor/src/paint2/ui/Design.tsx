import React from 'react';
import {createPortal} from 'react-dom';
import {LuBoxes, LuGroup, LuImage, LuSpline, LuType} from 'react-icons/lu';
import {
    BlendMode, Doc, Effect, Fill, NodeId, PathNode, SceneNode, Stroke, findNode, solid, updateNode
} from '../model/doc';
import {vec} from '../model/geom';
import {effectiveCornerRadius, pathBounds} from '../model/path';
import {starGeometry, starMatchesPath, updateStarSpec, type StarSpecPatch} from '../model/starShape';
import {
    Align, align as alignCmd, booleanOp, buildClip, buildCompound, canClip,
    applyStyle, blend, canBlend, canReleaseCompound, canTextOnPath, distribute,
    editEffects, editFills, editStrokes, flip, GraphicStyle, styleOf,
    flattenOutlineCmd, hasClip, hasPath, nextEffect, nextFill, nextStroke, nudge, offsetCmd,
    outlineOf, Pathfinder, pathfinder, releaseClip, releaseCompound,
    recolorCmd, roughenCmd, setOutlineCmd, setProps, simplifyCmd, Warp, warpCmd,
    zigzagCmd
} from '../model/commands';
import {BooleanOp} from '../model/booleanCurve';
import FontPicker from './FontPicker';
import {addSwatch, onSwatchesChanged, removeSwatch, swatches} from './swatches';
import {addStyle, onStylesChanged, removeStyle, styles} from './styles';

import {ExportFormat, exportNow} from '../io/exportFile';
import {angleOf, bakeOwnTransform, isDistorted, selectionBounds, setAngle} from '../model/transform';
import {
    ColourField, Field, Group, IconButton, NumberField, RowActions, Segmented,
    Select, SliderField, icons, joinColour, splitColour, useStopKeys
} from './bits';
import {ALIGN_ICONS, CAP_ICONS, DASH_ICONS, JOIN_ICONS} from './strokeIcons';
import {FillKind, PaintRow, pickImage, toGradient} from './GradientEditor';
import {Editor, MAX_EXPAND} from './useEditor';
import {compass} from './icons';
import {t as i18nT, tm} from '@/i18n';
import {useSettings} from '@/settings';
import {toast} from '@/ui/toast';
import {comboFor, readable, useKeymap} from '@/ui/keymap';

/**
 * 右边那一栏：选中的东西长什么样，以及怎么改。
 *
 * 排布跟 Figma 一样，因为那套排布是对的：位置和对齐在最上面（要用的时候通常
 * 是先摆好），接着是尺寸，然后是外观，最后是一层层的填充、描边和效果。每一
 * 组都能折起来，东西多的时候不至于要滚很远。
 *
 * 多选的时候显示的是所有人的共同值，不一致就留空 —— 空着改一下就是全部设成
 * 那个值，这比显示第一个人的值再悄悄改掉所有人要诚实。
 */

const BOOLEANS: {op: BooleanOp; label: string; title: string}[] = [
    {op: 'union', label: tm('合并'), title: tm('合并选中的形状')},
    {op: 'subtract', label: tm('减去'), title: tm('从最底层形状中减去上方形状')},
    {op: 'intersect', label: tm('相交'), title: tm('仅保留重叠的部分')},
    {op: 'exclude', label: tm('排除'), title: tm('仅保留不重叠的部分')}
];

const PATHFINDERS: {mode: Pathfinder; label: string; title: string}[] = [
    {mode: 'divide', label: tm('分割'), title: tm('将所有重叠处切分为独立区块')},
    {mode: 'trim', label: tm('修边'), title: tm('删除被上层覆盖的部分，各层保留各自颜色')},
    {mode: 'crop', label: tm('裁剪'), title: tm('仅保留最上层形状内的部分')},
    {mode: 'minusBack', label: tm('减后'), title: tm('最上层减去其下所有层')}
];

const NONE = Symbol('mixed');
type Maybe<T> = T | typeof NONE | undefined;

/** 一组节点上某个属性的共同值，不一致就是 NONE。 */
const shared = <T,>(nodes: SceneNode[], read: (node: SceneNode) => T): Maybe<T> => {
    if (nodes.length === 0) {
        return undefined;
    }
    const first = read(nodes[0]);
    for (const node of nodes.slice(1)) {
        if (read(node) !== first) {
            return NONE;
        }
    }
    return first;
};

const only = <T,>(value: Maybe<T>): T | null =>
    (value === NONE || value === undefined ? null : value);

const BLENDS: {value: BlendMode; label: string}[] = [
    {value: 'normal', label: tm('正常')},
    {value: 'multiply', label: tm('正片叠底')},
    {value: 'screen', label: tm('滤色')},
    {value: 'overlay', label: tm('叠加')},
    {value: 'darken', label: tm('变暗')},
    {value: 'lighten', label: tm('变亮')},
    {value: 'color-dodge', label: tm('颜色减淡')},
    {value: 'color-burn', label: tm('颜色加深')},
    {value: 'hard-light', label: tm('强光')},
    {value: 'soft-light', label: tm('柔光')},
    {value: 'difference', label: tm('差值')},
    {value: 'exclusion', label: tm('排除')},
    {value: 'hue', label: tm('色相')},
    {value: 'saturation', label: tm('饱和度')},
    {value: 'color', label: tm('颜色')},
    {value: 'luminosity', label: tm('明度')}
];

/* 色板 -------------------------------------------------------------------- */

/** 选中图形第一层纯色填充的颜色,没有就给黑 —— 存进色板时用。 */
const firstFillColour = (node?: SceneNode | null): string => {
    if (node && (node.kind === 'path' || node.kind === 'text')) {
        const solidFill = node.fills.find(f => f.kind === 'solid');
        if (solidFill && solidFill.kind === 'solid') {
            return solidFill.colour;
        }
    }
    return '#000000';
};

/** 点色板:改第一层纯色填充的颜色,没有纯色层就在最上面加一层。 */
const applyColour = (colour: string) => (fills: Fill[]): Fill[] => {
    const idx = fills.findIndex(f => f.kind === 'solid');
    if (idx >= 0) {
        const was = fills[idx];
        if (was.kind === 'solid' && was.colour === colour) {
            return fills;
        }
        return fills.map((f, i) => (i === idx ? {...f, colour} : f));
    }
    return [...fills, solid(colour)];
};

/** 样式的代表色:第一层纯色填充,没有就给个灰。 */
const styleColour = (style: GraphicStyle): string => {
    const solidFill = style.fills.find(f => f.kind === 'solid');
    return solidFill && solidFill.kind === 'solid' ? solidFill.colour : '#8891a0';
};

const StylesPanel: React.FC<{
    node: SceneNode | null;
    onApply: (style: GraphicStyle) => void;
}> = ({node, onApply}) => {
    const [list, setList] = React.useState(styles());
    React.useEffect(() => onStylesChanged(() => setList(styles())), []);
    return (
        <div className="p2-swatches">
            {list.map(style => (
                <button
                    type="button"
                    key={style.name}
                    className="p2-swatch"
                    style={{background: styleColour(style)}}
                    title={i18nT('{name}，右键删除', {name: style.name})}
                    onClick={() => onApply(style)}
                    onContextMenu={e => {
                        e.preventDefault();
                        removeStyle(style.name);
                    }}
                />
            ))}
            <button
                type="button"
                className="p2-swatch p2-swatch-add"
                title={i18nT('将当前外观存为样式')}
                disabled={!node}
                onClick={() => node && addStyle(i18nT('样式 {p}', {p: list.length + 1}), styleOf(node))}
            >＋</button>
        </div>
    );
};

const Swatches: React.FC<{current: string; onPick: (colour: string) => void}> = ({
    current, onPick
}) => {
    const [list, setList] = React.useState(swatches());
    React.useEffect(() => onSwatchesChanged(() => setList(swatches())), []);
    return (
        <div className="p2-swatches">
            {list.map(colour => (
                <button
                    type="button"
                    key={colour}
                    className="p2-swatch"
                    style={{background: colour}}
                    title={i18nT('{colour}，右键从色板删除', {colour})}
                    onClick={() => onPick(colour)}
                    onContextMenu={e => {
                        e.preventDefault();
                        removeSwatch(colour);
                    }}
                />
            ))}
            <button
                type="button"
                className="p2-swatch p2-swatch-add"
                title={i18nT('将当前填充色存入色板')}
                onClick={() => {
                    if (addSwatch(current) === 'same') {
                        toast.info(i18nT('该颜色已在色板最前'));
                    }
                }}
            >＋</button>
        </div>
    );
};

/** 选中的路径一共有多少个锚点；给简化报个数。 */
const anchorCount = (doc: Doc, ids: NodeId[]): number => {
    let n = 0;
    for (const id of ids) {
        const node = findNode(doc, id);
        if (node && node.kind === 'path') {
            for (const sub of node.path.subPaths) {
                n += sub.anchors.length;
            }
        }
    }
    return n;
};

const Design: React.FC<{editor: Editor}> = ({editor}) => {
    const stop = useStopKeys();
    const {paintShowAdvancedPath} = useSettings();
    useKeymap();
    const keyTip = (text: string, id: string): string => {
        const combo = comboFor(id);
        return combo ? `${text}（${readable(combo)}）` : text;
    };
    const [offset, setOffset] = React.useState(4);
    const [rough, setRough] = React.useState(6);
    const [zig, setZig] = React.useState(8);
    const [traceThreshold, setTraceThreshold] = React.useState(50);
    const [traceSmooth, setTraceSmooth] = React.useState(true);
    const [traceColourN, setTraceColourN] = React.useState(6);
    const [warpMode, setWarpMode] = React.useState<Warp>('arch');
    const [warpAmt, setWarpAmt] = React.useState(30);
    const [blendSteps, setBlendSteps] = React.useState(5);
    const [hueShift, setHueShift] = React.useState(0);
    const [satMul, setSatMul] = React.useState(100);
    const [lightMul, setLightMul] = React.useState(100);
    const {doc, selection} = editor;
    const nodes = selection
        .map(id => findNode(doc, id))
        .filter((n): n is SceneNode => !!n);
    const box = selection.length ? selectionBounds(doc, selection) : null;
    // 位置 X / Y：选中图形包围盒的中心，相对造型的旋转中心（十字），按 Scratch 舞台坐标系（向上 Y 为正，#672）。
    const centreOf = box
        ? vec(box.x + (box.width / 2) - doc.rotationCentre.x, doc.rotationCentre.y - (box.y + (box.height / 2)))
        : null;
    /** 转了多少度（取一位小数）；选中的几个角度不一样时是 null，框里就空着。 */
    const angle = ((): number | null => {
        const all = selection.map(id => angleOf(doc, id)).filter((a): a is number => a !== null);
        if (all.length === 0 || all.some(a => Math.abs(a - all[0]) > 0.05)) {
            return null;
        }
        const rounded = Math.round(all[0] * 10) / 10;
        return Object.is(rounded, -0) || rounded === -180 ? Math.abs(rounded) : rounded;
    })();
    const one = nodes.length === 1 ? nodes[0] : null;
    const star = one?.kind === 'path' && starMatchesPath(one.star, one.path) ? one.star : null;
    const changeStar = (patch: StarSpecPatch): void => {
        if (!one || !star) return;
        const spec = updateStarSpec(star, patch);
        editor.setDoc(updateNode(doc, one.id, node => node.kind !== 'path' ? node : {
            ...node, star: spec, path: {subPaths: starGeometry(spec).subPaths.map((sub, s) => ({
                ...sub, anchors: sub.anchors.map((anchor, i) => ({...anchor,
                    cornerRadius: node.path.subPaths[s]?.anchors[i]?.cornerRadius}))
            }))}
        }));
    };
    const paths = nodes.filter(
        (n): n is PathNode => n.kind === 'path'
    );
    const cornerMax = cornerLimit(nodes);
    const painted = nodes.filter(n => n.kind === 'path' || n.kind === 'text');
    // 当前的描边画法（选中的几个不一致就是 null）。
    const outline = outlineOf(doc, selection);

    /** 改文档并记一步撤销。 */
    const change = (next: typeof doc): void => editor.setDoc(next);

    /** 把第 i 层填充换成 next 之后的那份文档。 */
    const withFill = (i: number, next: Fill): Doc =>
        editFills(doc, selection, fills => fills.map((f, j) => (j === i ? next : f)));

    /*
     * 描边一层一行，多选时也是：第 i 行管的是每个选中图形各自的第 i 层描边，没有这一层
     * 的图形不动。几个图形的值不一样的那一项留空，改一下就全部设成新值。
     */
    const strokeLayers: Stroke[][] = [];
    for (const node of nodes) {
        if (node.kind === 'path' || node.kind === 'text') {
            node.strokes.forEach((stroke, i) => (strokeLayers[i] ??= []).push(stroke));
        }
    }

    /** 每个选中图形的第 i 层描边各自过一遍 edit 之后的那份文档。 */
    const withStroke = (i: number, edit: (stroke: Stroke) => Stroke): Doc =>
        editStrokes(doc, selection, strokes => (i < strokes.length
            ? strokes.map((s, j) => (j === i ? edit(s) : s))
            : strokes));

    /*
     * 按选中的 id 找不到节点，就当没选。
     *
     * 撤销会把当时的选中一起恢复，而那些 id 指的东西在现在这份文档里可能已经
     * 不存在了 —— 比如撤销掉「新建一块位图」这一步。这时候 nodes 是空的，底下
     * 每一处 nodes[0] 都会炸，而 React 渲染里一炸，整个面板就白了。
     */
    if (selection.length === 0 || nodes.length === 0) {
        return (
            <div className="p2-design" ref={stop}>
                <Export editor={editor} />
                <div className="p2-hint">
                    {i18nT('未选择任何内容。')}<br />
                    {i18nT('滚轮平移，Ctrl+滚轮缩放，空格或中键拖动画布。')}<br />
                    {i18nT('V 选择 · A 节点 · P 钢笔 · R 矩形 · O 椭圆 · L 直线')}
                </div>
            </div>
        );
    }

    const alignButton = (how: Align, icon: React.ReactNode, title: string): React.ReactNode => (
        <IconButton title={title} onClick={() => change(alignCmd(doc, selection, how))}>
            {icon}
        </IconButton>
    );

    return (
        <div className="p2-design" ref={stop}>
            <div className="p2-what">
                <span className="p2-what-icon">
                    {selection.length > 1 ? <LuBoxes size={16} /> : whatIcon(nodes[0])}
                </span>
                {selection.length > 1
                    ? i18nT('{length} 个图形', {length: selection.length})
                    : kindName(nodes[0])}
            </div>

            <Group title={tm('位置')}>
                <div className="p2-aligns">
                    {alignButton('left', icons.alignLeft, i18nT('左对齐'))}
                    {alignButton('centreX', icons.alignCentreX, i18nT('水平居中'))}
                    {alignButton('right', icons.alignRight, i18nT('右对齐'))}
                    <span className="p2-gap" />
                    {alignButton('top', icons.alignTop, i18nT('顶对齐'))}
                    {alignButton('centreY', icons.alignCentreY, i18nT('垂直居中'))}
                    {alignButton('bottom', icons.alignBottom, i18nT('底对齐'))}
                </div>
                {selection.length >= 2 && paths.length === selection.length ? (
                    <div className="p2-aligns">
                        {BOOLEANS.map(({op, label, title}) => (
                            <button
                                key={op}
                                type="button"
                                className="p2-text-button"
                                title={i18nT(title)}
                                onClick={() => {
                                    const done = booleanOp(doc, selection, op);
                                    editor.setDoc(done.doc, done.id ? [done.id] : []);
                                }}
                            >{i18nT(label)}</button>
                        ))}
                    </div>
                ) : null}
                {canTextOnPath(doc, selection) ? (
                    <div className="p2-aligns">
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('将所选文字沿所选路径排布')}
                            onClick={() => editor.textOnPathSelection()}
                        >{i18nT('文字绕路径')}</button>
                    </div>
                ) : null}
                {canBlend(doc, selection) ? (
                    <div className="p2-aligns">
                        <span className="p2-mode-hint">{i18nT('混合')}</span>
                        <NumberField
                            value={blendSteps}
                            min={1}
                            max={40}
                            onChange={v => setBlendSteps(v ?? 1)}
                        />
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('在两个形状之间生成一系列过渡形状')}
                            onClick={() => {
                                const done = blend(doc, selection, blendSteps);
                                editor.setDoc(done.doc, done.ids);
                            }}
                        >{i18nT('生成')}</button>
                    </div>
                ) : null}
                {selection.length >= 2 && paths.length === selection.length ? (
                    <div className="p2-aligns">
                        {PATHFINDERS.map(({mode, label, title}) => (
                            <button
                                key={mode}
                                type="button"
                                className="p2-text-button"
                                title={i18nT(title)}
                                onClick={() => {
                                    const done = pathfinder(doc, selection, mode);
                                    editor.setDoc(done.doc, done.ids);
                                }}
                            >{i18nT(label)}</button>
                        ))}
                    </div>
                ) : null}
                {(selection.length >= 2 && paths.length === selection.length) ||
                    canReleaseCompound(doc, selection) ? (
                        <div className="p2-aligns">
                            {selection.length >= 2 && paths.length === selection.length ? (
                                <button
                                    type="button"
                                    className="p2-text-button"
                                    title={keyTip(i18nT('合成一个带洞的路径'), 'paint.vec.compound')}
                                    onClick={() => {
                                        const done = buildCompound(doc, selection);
                                        editor.setDoc(done.doc, done.id ? [done.id] : []);
                                    }}
                                >{i18nT('复合路径')}</button>
                            ) : null}
                            {canReleaseCompound(doc, selection) ? (
                                <button
                                    type="button"
                                    className="p2-text-button"
                                    title={keyTip(i18nT('拆回多个独立路径'), 'paint.vec.releaseCompound')}
                                    onClick={() => {
                                        const done = releaseCompound(doc, selection);
                                        editor.setDoc(done.doc, done.ids);
                                    }}
                                >{i18nT('释放复合')}</button>
                            ) : null}
                        </div>
                    ) : null}
                {canClip(doc, selection) || hasClip(doc, selection) ? (
                    <div className="p2-aligns">
                        {canClip(doc, selection) ? (
                            <button
                                type="button"
                                className="p2-text-button"
                                title={keyTip(i18nT('用最上层图形裁剪其下方内容'), 'paint.vec.clip')}
                                onClick={() => {
                                    const done = buildClip(doc, selection);
                                    editor.setDoc(done.doc, done.id ? [done.id] : []);
                                }}
                            >{i18nT('剪切蒙版')}</button>
                        ) : null}
                        {hasClip(doc, selection) ? (
                            <button
                                type="button"
                                className="p2-text-button"
                                title={keyTip(i18nT('释放剪切蒙版'), 'paint.vec.releaseClip')}
                                onClick={() => editor.setDoc(releaseClip(doc, selection))}
                            >{i18nT('释放蒙版')}</button>
                        ) : null}
                    </div>
                ) : null}
                {selection.length >= 3 ? (
                    <div className="p2-aligns">
                        <button
                            type="button"
                            className="p2-text-button"
                            onClick={() => change(distribute(doc, selection, 'x'))}
                        >{i18nT('横向等距')}</button>
                        <button
                            type="button"
                            className="p2-text-button"
                            onClick={() => change(distribute(doc, selection, 'y'))}
                        >{i18nT('纵向等距')}</button>
                    </div>
                ) : null}
                <Field>
                    <NumberField
                        label="X"
                        value={centreOf ? Math.round(centreOf.x) : null}
                        onChange={x => {
                            if (!centreOf) {
                                return;
                            }
                            let next = doc;
                            for (const id of selection) {
                                next = nudge(next, id, vec(x - centreOf.x, 0));
                            }
                            change(next);
                        }}
                    />
                    <NumberField
                        label="Y"
                        value={centreOf ? (Math.round(centreOf.y) || 0) : null}
                        onChange={y => {
                            if (!centreOf) {
                                return;
                            }
                            let next = doc;
                            for (const id of selection) {
                                // Scratch Y 向上为正，文档 Y 向下为正：用户输入增大则向上移（dy 为负）
                                next = nudge(next, id, vec(0, centreOf.y - y));
                            }
                            change(next);
                        }}
                    />
                </Field>
                {/*
                  * 转了多少度。选中几个时角度都一样才显示；填一个数就把每一个都转到这个
                  * 角度，各绕各的中心（见 model/transform 的 setAngle）。
                  */}
                <Field label={i18nT('旋转')}>
                    <NumberField
                        value={angle}
                        suffix="°"
                        onChange={v => change(setAngle(doc, selection, v))}
                    />
                </Field>
                <Field label={i18nT('翻转')}>
                    <IconButton
                        title={i18nT('水平翻转')}
                        onClick={() => change(flip(doc, selection, 'x'))}
                    >{icons.flipH}</IconButton>
                    <IconButton
                        title={i18nT('垂直翻转')}
                        onClick={() => change(flip(doc, selection, 'y'))}
                    >{icons.flipV}</IconButton>
                </Field>
            </Group>

            <Group title={tm('尺寸')}>
                <Field>
                    <NumberField
                        label="W"
                        value={box ? Math.round(box.width) : null}
                        min={0}
                        onChange={w => editor.resizeSelection(w, null)}
                    />
                    <NumberField
                        label="H"
                        value={box ? Math.round(box.height) : null}
                        min={0}
                        onChange={h => editor.resizeSelection(null, h)}
                    />
                </Field>
                {paths.length > 0 || nodes.some(n => n.kind === 'raster') ? (
                    <SliderField
                        label={i18nT('圆角')}
                        value={cornerOf(nodes)}
                        min={0}
                        // 到短边的一半为止：再大也切不出更圆的角。滑杆和数字框同一个范围，
                        // 拖滑杆也能停在小数上（#813）。
                        max={cornerMax}
                        sliderStep={0.01}
                        onChange={r => {
                            let next = setProps(undistorted(doc, selection), selection, {cornerRadius: r} as Partial<SceneNode>);
                            for (const id of selection) next = updateNode(next, id, node => node.kind !== 'path' ? node : {
                                ...node, path: {...node.path, subPaths: node.path.subPaths.map(sub => ({
                                    ...sub, anchors: sub.anchors.map(anchor => {
                                        const copy = {...anchor};
                                        delete copy.cornerRadius;
                                        return copy;
                                    })
                                }))}
                            });
                            change(next);
                        }}
                    />
                ) : null}
                {paths.length > 0 ? (
                    <SliderField
                        label={i18nT('平滑', {_: '圆角'})}
                        title={i18nT('圆角平滑度')}
                        value={(() => {
                            const v = only(shared(paths, n => (n as PathNode).cornerSmoothing ?? 0));
                            return v === null ? null : Math.round(v * 100);
                        })()}
                        min={0}
                        max={100}
                        suffix="%"
                        scale={0.5}
                        onChange={n => {
                            const smoothing = Math.max(0, Math.min(1, n / 100));
                            let next = undistorted(doc, selection);
                            for (const id of selection) next = updateNode(next, id, node => {
                                if (node.kind !== 'path') return node;
                                const copy: PathNode = {...node, cornerSmoothing: smoothing};
                                if (!smoothing) delete copy.cornerSmoothing;
                                return copy;
                            });
                            change(next);
                        }}
                    />
                ) : null}
            </Group>

            {star ? <Group title={i18nT('星形参数')}>
                <SliderField label={i18nT('内半径')} title={i18nT('半径使用拉伸前的设计单位；保留星形已有的拉伸比例')}
                    value={star.innerRadius} min={0} max={star.outerRadius}
                    onChange={value => changeStar({innerRadius: Math.max(0, Math.min(star.outerRadius, value))})} />
                <Field label={i18nT('外半径')} title={i18nT('半径使用拉伸前的设计单位；保留星形已有的拉伸比例')}>
                    <NumberField value={star.outerRadius} min={Math.max(0.01, star.innerRadius)}
                        onChange={value => changeStar({outerRadius: Math.max(0.01, star.innerRadius, value)})} />
                </Field>
            </Group> : null}

            {paintShowAdvancedPath && hasPath(doc, selection) ? (
                <Group title={tm('路径')}>
                    {/* 描边画法是个开关，不是一锤子买卖：存的还是原来那条线和它的描边，
                        每次切换都从原线重算，所以可以随便换、也能换回普通描边。 */}
                    <div className="p2-aligns">
                        {([
                            ['stroke', i18nT('轮廓化描边'), i18nT('将描边绘制为填充形状')],
                            ['taper', i18nT('锥化'), i18nT('按描边宽度锥化为画笔笔触（一端粗、一端尖）')],
                            ['leaf', i18nT('叶形'), i18nT('两端细、中间粗，形似叶片')]
                        ] as const).map(([style, label, tip]) => (
                            <button
                                key={style}
                                type="button"
                                className={`p2-text-button${outline === style ? ' is-on' : ''}`}
                                title={outline === style ? i18nT('{tip}（再次点击恢复普通描边）', {tip}) : tip}
                                aria-pressed={outline === style}
                                onClick={() => change(setOutlineCmd(
                                    doc, selection, outline === style ? null : style
                                ))}
                            >{label}</button>
                        ))}
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('减少节点、保持形状')}
                            onClick={() => {
                                /*
                                 * 简化改的是锚点，而锚点平时是看不见的 —— 形状本就要保持，
                                 * 开着描边画法时屏幕上画的又是由它算出的轮廓。没个回执，按钮
                                 * 看着就像坏了，所以把减了多少说出来。
                                 */
                                const before = anchorCount(doc, selection);
                                const next = simplifyCmd(doc, selection, 2);
                                const after = anchorCount(next, selection);
                                change(next);
                                // 没变 = 本来就够省（比如一段弧，抽稀反而会变成十几个直段），
                                // simplifyPath 会把这种情况原样退回来。
                                editor.say(before === after ?
                                    i18nT('无需简化') :
                                    i18nT('已简化 {before} → {after} 节点', {before, after}));
                            }}
                        >{i18nT('简化')}</button>
                        {outline ? (
                            <button
                                type="button"
                                className="p2-text-button"
                                title={i18nT('将当前画法转换为实际路径，可按节点编辑（不可逆）')}
                                onClick={() => {
                                    // 形状一模一样，变的是它从此是条真路径 —— 不说没人知道。
                                    change(flattenOutlineCmd(doc, selection));
                                    editor.say(i18nT('已转为路径'));
                                }}
                            >{i18nT('转为路径')}</button>
                        ) : null}
                    </div>
                    <Field label={i18nT('偏移')}>
                        <NumberField value={offset} onChange={v => setOffset(v ?? 0)} />
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('向外（正）或向内（负）等距偏移')}
                            onClick={() => change(offsetCmd(doc, selection, offset))}
                        >{i18nT('应用')}</button>
                    </Field>
                    <Field label={i18nT('粗糙化')}>
                        <NumberField value={rough} min={0} onChange={v => setRough(v ?? 0)} />
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('沿路径随机抖动，形成手绘或毛边效果')}
                            onClick={() => change(roughenCmd(doc, selection, rough, rough * 2))}
                        >{i18nT('应用')}</button>
                    </Field>
                    <Field label={i18nT('封套')}>
                        <Select
                            value={warpMode}
                            options={[
                                {value: 'arch', label: i18nT('弧形')},
                                {value: 'wave', label: i18nT('波浪')},
                                {value: 'bulge', label: i18nT('膨胀')}
                            ]}
                            onChange={m => setWarpMode(m as Warp)}
                        />
                        <NumberField value={warpAmt} onChange={v => setWarpAmt(v ?? 0)} suffix="%" />
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('按包围盒整体弯曲形状')}
                            onClick={() => change(warpCmd(doc, selection, warpMode, warpAmt / 100))}
                        >{i18nT('应用')}</button>
                    </Field>
                    <Field label={i18nT('锯齿')}>
                        <NumberField value={zig} min={0} onChange={v => setZig(v ?? 0)} />
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('沿路径来回摆动形成尖齿')}
                            onClick={() => change(zigzagCmd(doc, selection, zig, zig * 2, false))}
                        >{i18nT('尖齿')}</button>
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('沿路径来回摆动形成波浪')}
                            onClick={() => change(zigzagCmd(doc, selection, zig, zig * 2, true))}
                        >{i18nT('波浪')}</button>
                    </Field>
                </Group>
            ) : null}

            <Group title={tm('外观')}>
                <SliderField
                    label={i18nT('不透明度')}
                    value={Math.round((only(shared(nodes, n => n.opacity ?? 1)) ?? 1) * 100)}
                    min={0}
                    max={100}
                    scale={0.5}
                    suffix="%"
                    onChange={n => change(setProps(doc, selection, {opacity: n / 100}))}
                />
                <Field label={i18nT('混合')}>
                    <Select
                        value={only(shared(nodes, n => n.blend ?? 'normal')) ?? 'normal'}
                        options={BLENDS.map(b => ({...b, label: i18nT(b.label)}))}
                        onChange={blend => change(setProps(doc, selection, {blend}))}
                    />
                </Field>
            </Group>

            {editor.bitmap ? (
                <Group title={tm('画布')}>
                    <CanvasResolution editor={editor} />
                </Group>
            ) : null}

            {one && one.kind === 'raster' ? (
                <Group title={tm('位图')}>
                    <SliderField
                        label={i18nT('阈值')}
                        value={traceThreshold}
                        min={0}
                        max={100}
                        suffix="%"
                        onChange={v => setTraceThreshold(v ?? 50)}
                    />
                    <div className="p2-aligns">
                        <button
                            type="button"
                            className={`p2-text-button${traceSmooth ? ' is-on' : ''}`}
                            title={i18nT('平滑锯齿状阶梯边缘')}
                            onClick={() => setTraceSmooth(v => !v)}
                        >{i18nT('平滑')}</button>
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('按轮廓描摹为单色矢量')}
                            onClick={() => editor.traceSelection({
                                threshold: traceThreshold / 100,
                                smooth: traceSmooth,
                                mode: 'alpha'
                            })}
                        >{i18nT('描摹轮廓')}</button>
                    </div>
                    <Field label={i18nT('颜色数')}>
                        <NumberField
                            value={traceColourN}
                            min={2}
                            max={16}
                            onChange={v => setTraceColourN(v ?? 6)}
                        />
                        <button
                            type="button"
                            className="p2-text-button"
                            title={i18nT('按颜色分层描摹为一组彩色矢量')}
                            onClick={() => editor.traceColoursSelection(traceColourN, traceSmooth)}
                        >{i18nT('描摹为多色')}</button>
                    </Field>
                </Group>
            ) : null}

            {one && one.kind === 'text' ? (
                <Group title={tm('文字')}>
                    <Field label={i18nT('字体')}>
                        <FontPicker
                            value={one.font}
                            onChange={font => change(setProps(doc, selection, {
                                font
                            } as Partial<SceneNode>))}
                        />
                    </Field>
                    <div className="p2-aligns">
                        <button
                            type="button"
                            className="p2-text-button"
                            /*
                              * 原来写的是「变成可编辑的矢量轮廓」。本意是"可以当
                              * 矢量来编辑"，但读起来正好是"还能改"，而真相是反的：
                              * 转完这段文字就再也改不了字了。
                              */
                            title={keyTip(i18nT('将文字转换为矢量轮廓，转换后无法再编辑文字'), 'paint.vec.outline')}
                            onClick={() => editor.textToPathSelection()}
                        >{i18nT('转为轮廓')}</button>
                    </div>
                    <Field>
                        <NumberField
                            label={i18nT('字号')}
                            value={one.size}
                            min={1}
                            onChange={size => change(setProps(doc, selection, {
                                size
                            } as Partial<SceneNode>))}
                        />
                        <NumberField
                            label={i18nT('行高')}
                            value={Math.round((one.lineHeight ?? 1.2) * 100)}
                            min={0}
                            suffix="%"
                            onChange={n => change(setProps(doc, selection, {
                                lineHeight: n / 100
                            } as Partial<SceneNode>))}
                        />
                    </Field>
                    <Field>
                        <NumberField
                            label={i18nT('字重')}
                            value={one.weight ?? 400}
                            min={100}
                            max={900}
                            step={100}
                            scale={5}
                            onChange={weight => change(setProps(doc, selection, {
                                weight
                            } as Partial<SceneNode>))}
                        />
                        <NumberField
                            label={i18nT('字距')}
                            value={one.letterSpacing ?? 0}
                            scale={0.2}
                            onChange={letterSpacing => change(setProps(doc, selection, {
                                letterSpacing
                            } as Partial<SceneNode>))}
                        />
                    </Field>
                    <Field label={i18nT('对齐')}>
                        <Segmented
                            value={one.align ?? 'left'}
                            options={[
                                {value: 'left' as const, label: i18nT('左'), title: i18nT('左对齐')},
                                {value: 'center' as const, label: i18nT('中'), title: i18nT('居中')},
                                {value: 'right' as const, label: i18nT('右'), title: i18nT('右对齐')}
                            ]}
                            onChange={align => change(setProps(doc, selection, {
                                align
                            } as Partial<SceneNode>))}
                        />
                        <IconButton
                            title={i18nT('斜体')}
                            on={!!one.italic}
                            onClick={() => change(setProps(doc, selection, {
                                italic: !one.italic
                            } as Partial<SceneNode>))}
                        >{icons.italic}</IconButton>
                    </Field>
                </Group>
            ) : null}

            {painted.length > 0 ? (
                <>
                    <Group
                        title={tm('填充')}
                        collapsible
                        right={
                            <FillAdd
                                onAdd={made => change(editFills(doc, selection,
                                    fills => [...fills, made ?? nextFill(fills)]))}
                            />
                        }
                    >
                        {(one && (one.kind === 'path' || one.kind === 'text')
                            ? one.fills
                            : []
                        ).map((fill, i) => (
                            <PaintRow
                                key={i}
                                fill={fill}
                                active={editor.gradientTarget?.on !== 'stroke' &&
                                    editor.gradientTarget?.layer === i}
                                onActivate={() => editor.setGradientLayer(i)}
                                onChange={next => change(withFill(i, next))}
                                onLive={next => editor.previewDoc(withFill(i, next))}
                                onEnd={(next, before) => {
                                    // 先把「拖之前那份」记成撤销点，再落最终值：
                                    // 一次拖动就是一步，中间那几十帧不进栈。
                                    editor.markUndo(withFill(i, before));
                                    editor.previewDoc(withFill(i, next));
                                }}
                                onRemove={() => change(editFills(doc, selection,
                                    fills => fills.filter((_, j) => j !== i)))}
                            />
                        ))}
                        {!one && painted.length > 0 ? (
                            <div className="p2-hint p2-hint-tight">
                                {i18nT('多选时只能整体加减填充。')}
                            </div>
                        ) : null}
                        {one && (one.kind === 'path' || one.kind === 'text') &&
                            one.fills.length === 0 ? (
                                <div className="p2-hint p2-hint-tight">{i18nT('没有填充。')}</div>
                            ) : null}
                    </Group>

                    <Group title={tm('色板')} collapsible>
                        <Swatches
                            current={firstFillColour(one)}
                            onPick={colour => change(editFills(doc, selection, applyColour(colour)))}
                        />
                    </Group>

                    <Group title={tm('样式')} collapsible>
                        <StylesPanel
                            node={one}
                            onApply={style => change(applyStyle(doc, selection, style))}
                        />
                    </Group>

                    <Group title={tm('调色')} collapsible>
                        <SliderField
                            label={i18nT('色相')}
                            value={hueShift}
                            min={-180}
                            max={180}
                            suffix="°"
                            onChange={v => setHueShift(v ?? 0)}
                        />
                        <SliderField
                            label={i18nT('饱和')}
                            value={satMul}
                            min={0}
                            max={300}
                            suffix="%"
                            onChange={v => setSatMul(v ?? 100)}
                        />
                        <SliderField
                            label={i18nT('明度')}
                            value={lightMul}
                            min={0}
                            max={300}
                            suffix="%"
                            onChange={v => setLightMul(v ?? 100)}
                        />
                        <div className="p2-aligns">
                            <button
                                type="button"
                                className="p2-text-button"
                                title={i18nT('按上方数值调整所选图形的所有颜色')}
                                onClick={() => {
                                    change(recolorCmd(
                                        doc, selection, hueShift, satMul / 100, lightMul / 100
                                    ));
                                    setHueShift(0);
                                    setSatMul(100);
                                    setLightMul(100);
                                }}
                            >{i18nT('应用')}</button>
                        </div>
                    </Group>

                    <Group
                        title={tm('描边')}
                        collapsible
                        right={
                            <IconButton
                                title={i18nT('添加描边')}
                                onClick={() => change(editStrokes(doc, selection,
                                    strokes => [...strokes, nextStroke(strokes)]))}
                            >{icons.plus}</IconButton>
                        }
                    >
                        {strokeLayers.map((layer, i) => (
                            <StrokeRow
                                key={i}
                                strokes={layer}
                                active={editor.gradientTarget?.on === 'stroke' &&
                                    editor.gradientTarget.layer === i}
                                onActivate={() => editor.setGradientLayer(i, 'stroke')}
                                onEdit={edit => change(withStroke(i, edit))}
                                onLive={edit => editor.previewDoc(withStroke(i, edit))}
                                onEnd={(edit, before) => {
                                    // 和填充那一行一样：拖之前那份记成撤销点，再落最终值。
                                    editor.markUndo(withStroke(i, before));
                                    editor.previewDoc(withStroke(i, edit));
                                }}
                                onRemove={() => change(editStrokes(doc, selection,
                                    strokes => strokes.filter((_, j) => j !== i)))}
                            />
                        ))}
                        {strokeLayers.length === 0 ? (
                            <div className="p2-hint p2-hint-tight">{i18nT('没有描边。')}</div>
                        ) : null}
                    </Group>
                </>
            ) : null}

            <Export editor={editor} />

            <Group
                title={tm('效果')}
                collapsible
                right={
                    <EffectAdd
                        items={[
                            ...EFFECT_PRESETS.map(preset => ({
                                label: i18nT(preset.label),
                                onPick: () => change(editEffects(doc, selection,
                                    effects => [...effects, preset.make()]))
                            })),
                            ...GLASS_PRESETS.map(preset => ({
                                label: i18nT(preset.label),
                                onPick: () => change(preset.apply(doc, selection))
                            }))
                        ]}
                    />
                }
            >
                {(one?.effects ?? []).map((effect, i) => (
                    <EffectRow
                        key={i}
                        effect={effect}
                        onChange={next => change(editEffects(doc, selection,
                            effects => effects.map((e, j) => (j === i ? next : e))))}
                        onRemove={() => change(editEffects(doc, selection,
                            effects => effects.filter((_, j) => j !== i)))}
                    />
                ))}
                {one && (one.effects ?? []).length === 0 ? (
                    <div className="p2-hint p2-hint-tight">{i18nT('没有效果。')}</div>
                ) : null}
            </Group>
        </div>
    );
};

const PIXEL_PRESETS = [16, 32, 48, 64, 96, 128, 256];

/**
 * 画布分辨率：当前像素数，以及把画布重采样成多少像素。
 *
 * 原来是「七颗大按钮铺成两行 + 一整条主按钮 + 三行说明」，占掉大半个面板，而且只有那
 * 七个档、打不了别的数（用户报过「很大、不支持自定义」）。现在数值是可以直接打字的
 * 输入框，预设缩成一行小格子，说明收进整行的悬停提示 —— 控件自己说得清的话不必再写
 * 一遍。
 */
const CanvasResolution: React.FC<{editor: Editor}> = ({editor}) => {
    const [size, setSize] = React.useState(64);
    const cur = editor.bitmap?.canvas;
    const long = cur ? Math.max(cur.width, cur.height) : 0;
    const hint = i18nT('仅改变像素数，舞台上的大小不变。像素越少，每格越大。');
    return (
        <>
            <Field label={i18nT('当前')}>
                <span className="p2-canvascfg-cur">
                    {cur ? `${cur.width}×${cur.height}` : '—'}
                </span>
            </Field>
            <Field label={i18nT('像素化到')} title={hint}>
                <NumberField
                    value={size}
                    min={2}
                    // 上限就是现在的长边：像素化是往下采样，放大没有意义。
                    max={long || 4096}
                    suffix="px"
                    title={hint}
                    onChange={setSize}
                />
                <button
                    type="button"
                    className="p2-canvascfg-apply"
                    disabled={!cur}
                    onClick={() => editor.pixelateBitmap(size)}
                >{i18nT('应用')}</button>
            </Field>
            <div className="p2-canvascfg-presets">
                {PIXEL_PRESETS.map(n => (
                    <button
                        type="button"
                        key={n}
                        className={`p2-canvascfg-preset${size === n ? ' is-on' : ''}`}
                        // 比现在的长边还大的档没有意义，灰掉而不是藏起来，免得格子数跳来跳去。
                        disabled={!!long && n > long}
                        onClick={() => setSize(n)}
                    >{n}</button>
                ))}
            </div>
            <CanvasExpand editor={editor} />
        </>
    );
};

/**
 * 九宫格：原图停在哪一格，新像素就加在对面。跟 Photoshop「画布大小」的定位格一个意思，
 * 正中那格是四周一起扩。数组按格子的顺序（左上 → 右下）。
 */
type Anchor9 = 'nw' | 'n' | 'ne' | 'w' | 'all' | 'e' | 'sw' | 's' | 'se';
const ANCHOR9: {key: Anchor9; title: string}[] = [
    {key: 'nw', title: tm('向右下扩大')},
    {key: 'n', title: tm('向下和左右扩大')},
    {key: 'ne', title: tm('向左下扩大')},
    {key: 'w', title: tm('向右和上下扩大')},
    {key: 'all', title: tm('四周均匀扩大')},
    {key: 'e', title: tm('向左和上下扩大')},
    {key: 'sw', title: tm('向右上扩大')},
    {key: 's', title: tm('向上和左右扩大')},
    {key: 'se', title: tm('向左上扩大')}
];

/**
 * 「扩大」这么多像素，按九宫格分到四边。
 *
 * 原图贴着哪一边，那一边就不加；横竖各自看：原图在左列，新像素全加在右边；在中列，左右各一半
 * （奇数多的那个给右边 / 下边）。所以「四周」那格每一边都加满一个数 —— 那是 Figma / Aseprite 里
 * 「四周各加 N」的意思，比「总共加 N、两边各分一半」好算。只有中列 / 中行的边才对半分。
 */
const expandSides = (anchor: Anchor9, amount: number): {top: number; right: number; bottom: number; left: number} => {
    const n = Math.max(0, Math.round(amount));
    if (anchor === 'all') {
        return {top: n, right: n, bottom: n, left: n};
    }
    const col = anchor.includes('w') ? 0 : anchor.includes('e') ? 2 : 1;
    const row = anchor.includes('n') ? 0 : anchor.includes('s') ? 2 : 1;
    const half = Math.floor(n / 2);
    const left = col === 0 ? 0 : col === 2 ? n : half;
    const right = col === 0 ? n : col === 2 ? 0 : n - half;
    const top = row === 0 ? 0 : row === 2 ? n : half;
    const bottom = row === 0 ? n : row === 2 ? 0 : n - half;
    return {top, right, bottom, left};
};

/**
 * 扩大画布：加多少像素、往哪边加。新加的是透明像素，原来的像素和它在画布上的位置都不动。
 *
 * 选九宫格而不是「上下左右」四个勾：一格就说清了方向，四周均匀、只往一边、往一个角都是点一下，
 * 画像素画时最常用的「往右边接一块」「往下加一行」不用算。下面一行写着扩完多大，免得点下去才知道。
 */
const CanvasExpand: React.FC<{editor: Editor}> = ({editor}) => {
    const [amount, setAmount] = React.useState(16);
    const [anchor, setAnchor] = React.useState<Anchor9>('all');
    const cur = editor.bitmap?.canvas;
    const sides = expandSides(anchor, amount);
    const nextW = cur ? cur.width + sides.left + sides.right : 0;
    const nextH = cur ? cur.height + sides.top + sides.bottom : 0;
    const tooBig = nextW > MAX_EXPAND || nextH > MAX_EXPAND;
    const nothing = !(sides.top || sides.right || sides.bottom || sides.left);
    return (
        <>
            <Field label={i18nT('扩大')} title={i18nT('新加的是透明像素，原有像素不动')}>
                <NumberField
                    value={amount}
                    min={1}
                    max={MAX_EXPAND}
                    suffix="px"
                    onChange={n => setAmount(Math.max(1, Math.round(n)))}
                />
                <button
                    type="button"
                    className="p2-canvascfg-apply"
                    disabled={!cur || nothing || tooBig}
                    onClick={() => editor.expandBitmap(sides)}
                >{i18nT('扩大')}</button>
            </Field>
            <div className="p2-canvascfg-expand">
                <div className="p2-canvascfg-anchor" role="radiogroup" aria-label={i18nT('扩大方向')}>
                    {ANCHOR9.map(({key, title}) => (
                        <button
                            type="button"
                            key={key}
                            role="radio"
                            aria-checked={anchor === key}
                            aria-label={i18nT(title)}
                            title={i18nT(title)}
                            className={anchor === key ? 'is-on' : ''}
                            onClick={() => setAnchor(key)}
                        >{compass[key]}</button>
                    ))}
                </div>
                <span className={`p2-canvascfg-next${tooBig ? ' is-bad' : ''}`}>
                    {cur ? (tooBig
                        ? i18nT('最大 {max} 像素', {max: MAX_EXPAND})
                        : `→ ${nextW}×${nextH}`) : '—'}
                </span>
            </div>
        </>
    );
};

const kindName = (node: SceneNode): string => {
    switch (node.kind) {
    case 'path':
        return i18nT('路径');
    case 'raster':
        return i18nT('图片');
    case 'text':
        return i18nT('文字');
    case 'group':
        return node.clip ? i18nT('蒙版组') : i18nT('组');
    default:
        return i18nT('图形');
    }
};

const whatIcon = (node: SceneNode): React.ReactNode => {
    switch (node.kind) {
    case 'text':
        return <LuType size={15} />;
    case 'raster':
        return <LuImage size={15} />;
    case 'group':
        return <LuGroup size={15} />;
    default:
        return <LuSpline size={15} />;
    }
};

const cornerOf = (nodes: SceneNode[]): number | null => {
    const radii = nodes.flatMap(node => node.kind === 'path'
        ? node.path.subPaths.flatMap((sub, s) => sub.anchors.map((_, i) =>
            effectiveCornerRadius(node.path, node.cornerRadius, s, i)))
        : node.kind === 'raster' ? [node.cornerRadius ?? 0] : []);
    return radii.length && radii.some(r => r !== radii[0]) ? null : radii[0] ?? 0;
};

/** 圆角滑杆的上限：选中的每个图形短边的一半里最小的那个（拉伸过的路径按烘完的尺寸算）。 */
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

/** 被拉伸过的路径先烘成真实尺寸，圆角才是圆的（见 isDistorted）。 */
const undistorted = (doc: Doc, selection: NodeId[]): Doc => {
    let baked = doc;
    for (const id of selection) {
        baked = updateNode(baked, id, node =>
            node.kind === 'path' && isDistorted(node.transform) ? bakeOwnTransform(node) : node);
    }
    return baked;
};

/* 导出 -------------------------------------------------------------------- */

/**
 * 导出这一块。
 *
 * 范围跟着选中走：选了东西就只导出那些，没选就是整幅。这跟 Figma 一样，也是
 * 无限画布上唯一说得通的取景 —— 屏幕上看到多少只取决于画布拖到了哪里。
 */
const Export: React.FC<{editor: Editor}> = ({editor}) => {
    const [format, setFormat] = React.useState<ExportFormat>('png');
    const [scale, setScale] = React.useState(1);
    const [busy, setBusy] = React.useState(false);

    return (
        <Group title={tm('导出')} collapsible open={false}>
            <Field label={i18nT('格式')}>
                <Segmented
                    value={format}
                    options={[
                        {value: 'png' as const, label: 'PNG', title: i18nT('位图')},
                        {value: 'svg' as const, label: 'SVG', title: i18nT('矢量')}
                    ]}
                    onChange={setFormat}
                />
                {format === 'png' ? (
                    <Segmented
                        value={String(scale)}
                        options={[
                            {value: '1', label: '1×', title: i18nT('原始大小')},
                            {value: '2', label: '2×', title: i18nT('两倍')},
                            {value: '4', label: '4×', title: i18nT('四倍')}
                        ]}
                        onChange={v => setScale(Number(v))}
                    />
                ) : null}
            </Field>
            <button
                type="button"
                className="p2-text-button"
                disabled={busy}
                onClick={() => {
                    setBusy(true);
                    exportNow(
                        editor.doc, editor.selection,
                        editor.selection.length ? i18nT('选中') : i18nT('造型'),
                        {format, scale, padding: 2}
                    ).finally(() => setBusy(false));
                }}
            >{editor.selection.length ? i18nT('导出选中的') : i18nT('导出整幅')}</button>
        </Group>
    );
};

/* 加一层填充 -------------------------------------------------------------- */

/**
 * 挑一张本地图片。
 *
 * 用一个临时的 file input，而不是常驻在 DOM 里的隐藏元素：这是个一次性的动
 * 作，留一个隐藏 input 在那里只会在别处被 Tab 键找到。
 */
/**
 * 一个加号，以及它展开的那些选项。
 *
 * 点开、点外面关，而不是悬停展开 —— 悬停式的菜单跟按钮之间隔着一道缝，
 * 鼠标往下走去点里面的东西，一穿过那道缝 hover 就断了，菜单当场消失。
 * 菜单本来就是给人点的，那就讲明白：点开，选一个，或者点到别处去。
 */
const AddMenu: React.FC<{
    title: string;
    items: {label: string; onPick: () => void}[];
}> = ({title, items}) => {
    const [open, setOpen] = React.useState(false);
    const root = React.useRef<HTMLDivElement>(null);
    const menu = React.useRef<HTMLDivElement>(null);
    const [pos, setPos] = React.useState<React.CSSProperties>({});

    /*
     * 菜单 portal 到 body，不留在右栏里。
     *
     * 右栏是个 overflow-y: auto 的滚动区，而“效果”这组往往靠下，菜单往下展
     * 会被容器裁掉一截。挂到 body 上就不受那个裁剪管，位置按按钮算。
     */
    const place = (): void => {
        const r = root.current?.getBoundingClientRect();
        if (!r) {
            return;
        }
        const below = window.innerHeight - r.bottom;
        // 下面实在不够就往上开，菜单右边跟按钮右边对齐。
        const drop = below >= 200 || below >= r.top;
        setPos(drop
            ? {right: window.innerWidth - r.right, top: r.bottom + 5,
                maxHeight: Math.max(120, below - 12)}
            : {right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 5,
                maxHeight: Math.max(120, r.top - 12)});
    };

    React.useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onDown = (e: PointerEvent): void => {
            const t = e.target as Node;
            if (root.current?.contains(t) || menu.current?.contains(t)) {
                return;
            }
            setOpen(false);
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                setOpen(false);
            }
        };
        /*
         * 右栏一滚，按钮就跑了，菜单再挂在原处就是错的 —— 但菜单自己滚不算。
         *
         * 滚动事件一路 capture 到 window 上，和「右栏滚了」长得一模一样；照单全收
         * 的话，鼠标停在菜单上滑一下滚轮菜单就没了。和 bits.tsx 的下拉、FontPicker
         * 是同一处毛病。
         */
        const reflow = (): void => setOpen(false);
        const onScroll = (e: Event): void => {
            if (menu.current?.contains(e.target as Node)) {
                return;
            }
            setOpen(false);
        };
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', reflow);
        window.addEventListener('scroll', onScroll, true);
        return () => {
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('resize', reflow);
            window.removeEventListener('scroll', onScroll, true);
        };
    }, [open]);

    return (
        <div className="p2-add-menu" ref={root}>
            <IconButton
                title={title}
                onClick={() => {
                    if (!open) {
                        place();
                    }
                    setOpen(o => !o);
                }}
            >{icons.plus}</IconButton>
            {open ? createPortal(
                <div ref={menu} className="p2-add-list" style={pos}>
                    {items.map(item => (
                        <button
                            type="button"
                            key={item.label}
                            onClick={() => {
                                item.onPick();
                                setOpen(false);
                            }}
                        >{item.label}</button>
                    ))}
                </div>,
                document.body
            ) : null}
        </div>
    );
};

const FillAdd: React.FC<{onAdd: (fill: Fill | null) => void}> = ({onAdd}) => (
    <AddMenu
        title={i18nT('添加填充')}
        items={[
            {label: i18nT('纯色'), onPick: () => onAdd(null)},
            {label: i18nT('渐变'), onPick: () => onAdd(toGradient(solid('#4c97ff')))},
            {label: i18nT('图片…'), onPick: () => {
                pickImage().then(fill => {
                    if (fill) {
                        onAdd(fill);
                    }
                });
            }}
        ]}
    />
);

/* 描边一行 ---------------------------------------------------------------- */

/** 描边的颜料只有这三种：角度、菱形、图片是按包围盒铺的图案，描边伸出包围盒的那一半接不上。 */
const STROKE_KINDS: FillKind[] = ['solid', 'linear', 'radial'];

/**
 * 一层描边。
 *
 * `strokes` 是这一层在每个选中图形上的那一条：单选时就一条；多选时有几条，哪一项几条
 * 不一样就留空（颜色画成斜纹），改它就是全部设成新值。所以改动不是「换成这条描边」，
 * 而是一个作用在每一条上的 edit —— 改粗细不该顺手把别人的颜色、端点也抹平。
 */
const StrokeRow: React.FC<{
    strokes: Stroke[];
    onEdit: (edit: (stroke: Stroke) => Stroke) => void;
    /** 拖色标时的实时预览和落地，见 PaintRow。 */
    onLive: (edit: (stroke: Stroke) => Stroke) => void;
    onEnd: (edit: (stroke: Stroke) => Stroke, before: (stroke: Stroke) => Stroke) => void;
    onRemove: () => void;
    active: boolean;
    onActivate: () => void;
}> = ({strokes, onEdit, onLive, onEnd, onRemove, active, onActivate}) => {
    const stroke = strokes[0];
    /** 这一项在几条描边上是不是同一个值（浮点坐标按 1e-3 容差，避免 SVG 往返舍入误判 mixed）。 */
    const canonical = (val: unknown): string => JSON.stringify(val, (_k, v) =>
        (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v));
    const same = (read: (s: Stroke) => unknown): boolean => {
        const first = canonical(read(stroke));
        return strokes.every(s => canonical(read(s)) === first);
    };
    // 有一条开着就算开着：点眼睛是全部关掉，全关着时再点是全部打开。
    const on = strokes.some(s => s.on !== false);
    const paint = (fill: Fill) => (s: Stroke): Stroke => ({...s, fill});
    return (
        <PaintRow
            fill={stroke.fill}
            kinds={STROKE_KINDS}
            mixed={!same(s => s.fill)}
            shown={on}
            onToggle={() => onEdit(s => ({...s, on: !on}))}
            onRemove={onRemove}
            // 画布上的渐变把手一次只管一个图形，多选时不点亮。
            active={active && strokes.length === 1}
            onActivate={onActivate}
            onChange={next => onEdit(paint(next))}
            onLive={next => onLive(paint(next))}
            onEnd={(next, before) => onEnd(paint(next), paint(before))}
        >
            <div className="p2-row-line p2-row-indent">
                <NumberField
                    label={i18nT('粗')}
                    value={same(s => s.width) ? stroke.width : null}
                    min={0}
                    step={0.5}
                    scale={0.2}
                    onChange={width => onEdit(s => ({...s, width}))}
                    title={i18nT('粗细')}
                />
                <Segmented
                    value={same(s => s.align ?? 'center') ? stroke.align ?? 'center' : null}
                    options={[
                        {value: 'inside' as const, label: ALIGN_ICONS.inside, title: i18nT('内描边')},
                        {value: 'center' as const, label: ALIGN_ICONS.center, title: i18nT('居中')},
                        {value: 'outside' as const, label: ALIGN_ICONS.outside, title: i18nT('外描边')}
                    ]}
                    onChange={align => onEdit(s => ({...s, align}))}
                />
            </div>
            {/* 端点、实线虚线、拐角三组八颗：窄的属性栏里一行放不下，折到下一行（p2-row-wrap） */}
            <div className="p2-row-line p2-row-indent p2-row-wrap">
                <Segmented
                    value={same(s => s.cap ?? 'round') ? stroke.cap ?? 'round' : null}
                    options={[
                        {value: 'butt' as const, label: CAP_ICONS.butt, title: i18nT('平头')},
                        {value: 'round' as const, label: CAP_ICONS.round, title: i18nT('圆头')},
                        {value: 'square' as const, label: CAP_ICONS.square, title: i18nT('方头')}
                    ]}
                    onChange={cap => onEdit(s => ({...s, cap}))}
                />
                <Segmented
                    value={same(s => !!s.dash?.length) ? (stroke.dash?.length ? 'dash' : 'solid') : null}
                    options={[
                        {value: 'solid' as const, label: DASH_ICONS.solid, title: i18nT('实线')},
                        {value: 'dash' as const, label: DASH_ICONS.dash, title: i18nT('虚线')}
                    ]}
                    // 虚线的节奏跟着各自的粗细走，粗细不一样的几条线各算各的。
                    onChange={k => onEdit(s => ({
                        ...s,
                        dash: k === 'dash' ? [s.width * 3, s.width * 2] : undefined
                    }))}
                />
                <Segmented
                    value={same(s => s.join ?? 'round') ? stroke.join ?? 'round' : null}
                    options={[
                        {value: 'miter' as const, label: JOIN_ICONS.miter, title: i18nT('尖角')},
                        {value: 'round' as const, label: JOIN_ICONS.round, title: i18nT('圆角')},
                        {value: 'bevel' as const, label: JOIN_ICONS.bevel, title: i18nT('斜角')}
                    ]}
                    onChange={join => onEdit(s => ({...s, join}))}
                />
            </div>
        </PaintRow>
    );
};


/* 效果一行 ---------------------------------------------------------------- */

const EFFECT_NAMES: Record<Effect['kind'], string> = {
    dropShadow: tm('外阴影'),
    innerShadow: tm('内阴影'),
    layerBlur: tm('图层模糊'),
    backgroundBlur: tm('背景模糊')
};

/** 一个效果在表里叫什么；发光是阴影的一种用法，但得叫自己的名字。 */
const effectName = (effect: Effect): string => {
    if (effect.kind === 'dropShadow' && effect.style === 'glow') {
        return i18nT('外发光');
    }
    if (effect.kind === 'innerShadow' && effect.style === 'glow') {
        return i18nT('内发光');
    }
    return i18nT(EFFECT_NAMES[effect.kind]);
};

/**
 * 效果预设。
 *
 * 底下只有四种效果，菜单里不该出现两个名字指同一件事的项 —— “羽化”就是图层
 * 模糊，选完那一行也写着“图层模糊”，区别只在默认 blur 是 8 还是 6，已去掉。
 *
 * 发光留着：它确实是用阴影做的，但“零偏移 + 扩展”这组参数手调要改好几项，
 * 值得给个入口，不用让人自己去想“外发光 = offset 0 的外阴影”。
 */
const EFFECT_PRESETS: {label: string; make: () => Effect}[] = [
    {label: tm('外阴影'), make: () => nextEffect('dropShadow')},
    {label: tm('内阴影'), make: () => nextEffect('innerShadow')},
    {label: tm('外发光'), make: () => ({
        kind: 'dropShadow', offset: {x: 0, y: 0}, blur: 12, spread: 4,
        colour: 'rgba(255,255,255,0.9)', style: 'glow'
    })},
    {label: tm('内发光'), make: () => ({
        kind: 'innerShadow', offset: {x: 0, y: 0}, blur: 10, spread: 2,
        colour: 'rgba(255,255,255,0.9)', style: 'glow'
    })},
    {label: tm('图层模糊'), make: () => nextEffect('layerBlur')},
    {label: tm('背景模糊'), make: () => nextEffect('backgroundBlur')}
];

/**
 * 玻璃预设：一次写入可继续调整的效果，加一层很淡的白色填充当底色。
 *
 * 只用一层背景模糊 —— 每多一层都要多一次离屏复制和模糊；描边高光也用内阴影
 * 代替，免得再开一次图层模糊。选完照样能在效果表里逐个改参数。
 */
type GlassPreset = {label: string; apply: (doc: Doc, ids: NodeId[]) => Doc};

const glassApply = (
    blur: number, tint: number, rim: number, shadow?: number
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
    return editFills(editEffects(doc, ids, list => [...list, ...effects]),
        ids, fills => [...fills, solid('#ffffff', tint)]);
};

const GLASS_PRESETS: GlassPreset[] = [
    {label: tm('磨砂玻璃'), apply: glassApply(10, 0.16, 0.22)},
    {label: tm('玻璃'), apply: glassApply(8, 0.10, 0.40, 10)},
    {label: tm('亚克力'), apply: glassApply(16, 0.24, 0.26, 6)}
];

const EffectAdd: React.FC<{
    items: {label: string; onPick: () => void}[];
}> = ({items}) => (
    <AddMenu title={i18nT('添加效果')} items={items} />
);

const EffectRow: React.FC<{
    effect: Effect;
    onChange: (effect: Effect) => void;
    onRemove: () => void;
}> = ({effect, onChange, onRemove}) => {
    const on = effect.on !== false;
    const shadow = effect.kind === 'dropShadow' || effect.kind === 'innerShadow';
    return (
        <div className={`p2-row p2-row-tall${on ? '' : ' is-off'}`}>
            <div className="p2-row-line">
                <span className="p2-row-name">{effectName(effect)}</span>
                <RowActions
                    on={on}
                    onToggle={() => onChange({...effect, on: !on} as Effect)}
                    onRemove={onRemove}
                />
            </div>
            <div className="p2-row-line p2-row-indent">
                {shadow ? (
                    <>
                        <NumberField
                            label="X"
                            value={(effect as {offset: {x: number}}).offset.x}
                            onChange={x => onChange({
                                ...effect,
                                offset: vec(x, (effect as {offset: {y: number}}).offset.y)
                            } as Effect)}
                        />
                        <NumberField
                            label="Y"
                            value={(effect as {offset: {y: number}}).offset.y}
                            onChange={y => onChange({
                                ...effect,
                                offset: vec((effect as {offset: {x: number}}).offset.x, y)
                            } as Effect)}
                        />
                    </>
                ) : null}
                <NumberField
                    label={i18nT('模糊')}
                    value={effect.blur}
                    min={0}
                    onChange={blur => onChange({...effect, blur} as Effect)}
                />
            </div>
            {shadow ? (
                <div className="p2-row-line p2-row-indent">
                    <NumberField
                        label={i18nT('扩展')}
                        value={(effect as {spread?: number}).spread ?? 0}
                        onChange={spread => onChange({...effect, spread} as Effect)}
                    />
                    <ColourField
                        value={(effect as {colour: string}).colour}
                        onChange={colour => onChange({...effect, colour} as Effect)}
                        alpha={splitColour((effect as {colour: string}).colour).opacity}
                        onAlpha={a => onChange({
                            ...effect,
                            colour: joinColour(
                                splitColour((effect as {colour: string}).colour).hex, a
                            )
                        } as Effect)}
                        onPick={(h, a) => onChange({...effect, colour: joinColour(h, a)} as Effect)}
                    />
                </div>
            ) : null}
        </div>
    );
};

export default Design;
