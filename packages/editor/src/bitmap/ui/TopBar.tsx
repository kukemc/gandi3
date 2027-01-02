import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {
    LuArrowUp, LuCrop, LuPanelRight,
    LuAlignCenterHorizontal, LuAlignCenterVertical, LuAlignEndHorizontal, LuAlignEndVertical, LuAlignHorizontalSpaceBetween, LuAlignStartHorizontal,
    LuAlignStartVertical, LuAlignVerticalSpaceBetween, LuBrush, LuChevronDown, LuChevronLeft, LuCircle, LuRuler, LuSquareDashedMousePointer, LuFlipHorizontal2, LuFlipVertical2, LuFrame, LuGrid3X3, LuLasso, LuMinus, LuPentagon,
    LuDiamond, LuRedo2, LuRotateCcw, LuRotateCw, LuSlidersHorizontal, LuSpline, LuSquare, LuSquareDashed, LuUndo2, LuWandSparkles, LuX
} from 'react-icons/lu';
import {paletteFrom} from '../model/colour';
import {flattenDoc} from '../model/doc';
import {Dither, PALETTES} from '../model/palette';
import {BLENDS} from '../model/blend';
import {enlarged, patternsOf} from '../model/pattern';
import {parseHex} from '../model/colour';
import {InkBlend} from '../model/stroke';
import {Piece, Sampling} from '../model/transform';
import {BitmapSession, CutModal, CutTo, Fabric, LiquifyModal, Look, PinModal, TextModal, ToneKind, TransformModal, inkToolOf} from './session';
import {SaveAs, saveDoc} from '../io/drawing';
import {DOWNLOAD, SmartState, onSmart, smartState} from '../io/smart';
import {setPrefs} from '../io/prefs';
import {CurveModal} from './gestures';
import {RESOLUTION} from '../io/costume';
import {BrushArt, Btn, Pop, imagePiece, pickFile, usePrefs, useSession} from './use';
import {PinnedParams} from './BrushPanels';
import {DeskApi, DeskIcons, DeskLayout} from './Desk';
import CentreOptions from './CentreOptions';
import {t} from '@/i18n';
import {canEdit} from '@/collab/session';
import {NumberField, Segmented, Select, SliderField} from '@/paint2/ui/bits';
import {Switch} from '@/paint2/ui/kit';
import {Scrub} from '@/paint2/ui/Scrub';
import FontSelect from '@/ui/FontSelect';
import {comboFor, readable} from '@/ui/keymap';
import {toast} from '@/ui/toast';
import {cssFamily, ensureFont, parseFamily} from '@/paint2/model/fonts';

const looks = (): {value: Look; label: string}[] => [
    {value: 'current', label: t('当前图层')}, {value: 'reference', label: t('参考图层')}, {value: 'all', label: t('所有图层')}
];

const Check: React.FC<{label: string; title?: string; on: boolean; onChange: (on: boolean) => void}> = ({label, title, on, onChange}) => (
    <label className="be-check" title={title}><Switch on={on} title={label} onChange={onChange} /><span>{label}</span></label>
);

const Swatch: React.FC<{piece: Piece}> = ({piece}) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current as HTMLCanvasElement;
        const big = enlarged(piece, Math.max(1, Math.floor(16 / Math.max(piece.width, piece.height))));
        const tile = document.createElement('canvas');
        tile.width = big.width;
        tile.height = big.height;
        tile.getContext('2d')?.putImageData(new ImageData(big.data as Uint8ClampedArray<ArrayBuffer>, big.width, big.height), 0, 0);
        canvas.width = canvas.height = 48;
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
        ctx.fillStyle = ctx.createPattern(tile, 'repeat') as CanvasPattern;
        ctx.fillRect(0, 0, 48, 48);
    }, [piece]);
    return <canvas ref={ref} aria-hidden="true" />;
};

/** 选图案：内置的按当前两个颜色画，自己的从选区取。 */
const Fabrics: React.FC<{session: BitmapSession}> = ({session}) => {
    const {fabric, colour, back, doc} = useSession(session);
    const set = (next: Fabric | null): void => session.set({fabric: next});
    return <>
        <div className="be-tips">
            <button type="button" className={fabric ? '' : 'is-on'} title={t('不用图案')} onClick={() => set(null)}><LuX size={16} /></button>
            {patternsOf(parseHex(colour), parseHex(back)).map(p => <button key={p.id} type="button" title={t(p.name)}
                className={fabric?.id === p.id ? 'is-on' : ''} onClick={() => set({id: p.id, piece: p.piece, scale: fabric?.scale ?? (doc.pixel ? 1 : 4)})}>
                <Swatch piece={p.piece} /></button>)}
            {fabric && !fabric.id ? <button type="button" className="is-on" title={t('从选区取的图案')}><Swatch piece={fabric.piece} /></button> : null}
        </div>
        {fabric ? <SliderField label={t('放大')} value={fabric.scale} min={1} max={16} suffix="×" onChange={scale => set({...fabric, scale: Math.round(scale)})} /> : null}
        <button type="button" className="be-wide" disabled={!doc.selection} onClick={() => {
            const piece = session.copy();
            if (piece) set({id: '', piece, scale: 1});
        }}>{t('把选区取成图案')}</button>
    </>;
};

/** 靠边、居中、等距。 */
const Align: React.FC<{session: BitmapSession; close: () => void}> = ({session, close}) => {
    const {doc} = useSession(session);
    const many = session.chosen.length;
    const act = (how: Parameters<BitmapSession['align']>[0], title: string, icon: React.ReactNode, off = false): React.ReactNode =>
        <Btn title={title} disabled={off} onClick={() => {
            session.align(how);
            close();
        }}>{icon}</Btn>;
    return <>
        <p className="be-note">{doc.selection ? t('按选区对齐') : many > 1 ? t('选中的 {n} 层互相对齐', {n: many}) : t('按画布对齐')}</p>
        <div className="be-row">
            {act('left', t('靠左'), <LuAlignStartVertical />)}{act('centre', t('水平居中'), <LuAlignCenterVertical />)}{act('right', t('靠右'), <LuAlignEndVertical />)}
            {act('top', t('靠上'), <LuAlignStartHorizontal />)}{act('middle', t('垂直居中'), <LuAlignCenterHorizontal />)}{act('bottom', t('靠下'), <LuAlignEndHorizontal />)}
        </div>
        <div className="be-row">
            {act('across', t('水平等距'), <LuAlignHorizontalSpaceBetween />, many < 3)}{act('down', t('垂直等距'), <LuAlignVerticalSpaceBetween />, many < 3)}
        </div>
    </>;
};

/** 抠图时用哪种办法认主体。模型没下载过时，点「智能」就开始下载。 */
const CutHow: React.FC<{modal: CutModal; smart: SmartState}> = ({modal, smart}) => (smart.status === 'none' ? null :
    <Segmented value={modal.smart ? 'smart' : 'colour'} onChange={v => void modal.setSmart(v === 'smart')} options={[
        {value: 'smart', label: t('智能', {_: '抠图'}), title: smart.status === 'ready' ? t('用识别模型找主体，图片不会上传') :
            t('用识别模型找主体，图片不会上传。第一次使用要下载约 {n} MB', {n: Math.round(DOWNLOAD / 1e6)})},
        {value: 'colour', label: t('按颜色'), title: t('按颜色区分主体和背景，适合纯色背景、线稿和像素画')}
    ]} />);

/** 手上这个工具的参数。 */
const Options: React.FC<{session: BitmapSession; panel: string | null; setPanel: (panel: string | null) => void}> = ({session, panel, setPanel}) => {
    const state = useSession(session);
    const {tool, doc, hands, fill, select, shape, gradient, modal} = state;
    const slot = inkToolOf(tool);
    const smart = useSyncExternalStore(onSmart, smartState);
    const {ratio} = usePrefs();

    if (modal instanceof TransformModal) {
        const {width, height, angle} = modal.size;
        const {x, y} = modal.centre;
        return <>
            <span className={`be-name${modal.selection ? ' is-special' : ''}`}>{modal.selection ? t('变换选区') : t('变换')}</span>
            {([['X', x, (n: number) => modal.nudge(n - x, 0)], ['Y', y, (n: number) => modal.nudge(0, n - y)],
                ['W', width, (n: number) => modal.resize(Math.max(1, n), ratio ? height * Math.max(1, n) / Math.max(1e-6, width) : height)],
                ['H', height, (n: number) => modal.resize(ratio ? width * Math.max(1, n) / Math.max(1e-6, height) : width, Math.max(1, n))]
            ] as const).map(([label, value, set]) => <span key={label} className="be-num"><NumberField label={label} value={Math.round(value * 10) / 10} onChange={set} /></span>)}
            <span className="be-num"><NumberField label={t('角度')} value={Math.round(angle * 1800 / Math.PI) / 10} suffix="°"
                onChange={n => modal.rotate((n * Math.PI / 180) - angle)} /></span>
            <Check label={t('保持比例')} title={t('拖角、拖边和改宽高时宽高比不变，按住 Shift 临时反过来')} on={ratio} onChange={on => setPrefs({ratio: on})} />
            <Btn title={t('左右翻转')} onClick={() => modal.turn((dx, dy) => ({x: -dx, y: dy}))}><LuFlipHorizontal2 /></Btn>
            <Btn title={t('上下翻转')} onClick={() => modal.turn((dx, dy) => ({x: dx, y: -dy}))}><LuFlipVertical2 /></Btn>
            <Btn title={t('向左转 90°')} onClick={() => modal.rotate(-Math.PI / 2)}><LuRotateCcw /></Btn>
            <Btn title={t('向右转 90°')} onClick={() => modal.rotate(Math.PI / 2)}><LuRotateCw /></Btn>
            <Select value={String(modal.mesh?.side ?? 0)} onChange={side => modal.setMesh(Number(side))} options={[
                {value: '0', label: t('整体变换')}, ...[2, 3, 4].map(n => ({value: String(n), label: t('网格 {n}', {n: `${n} × ${n}`})}))]} />
            {modal.selection ? null : <Pop title={t('对齐')} width={252} label={<LuAlignCenterVertical />} className="p2-tool">{close => <Align session={session} close={close} />}</Pop>}
            <span className="be-hint">{modal.mesh ? t('拖动网格上的点') : t('框外拖动旋转；Ctrl 拖角是透视，拖边是斜切')}</span>
            <button type="button" className="be-text" onClick={() => modal.cancel()}>{t('取消')}</button>
            <button type="button" className="be-primary" onClick={() => modal.apply()}>{t('应用', {_: '变换'})}</button>
        </>;
    }
    if (modal instanceof LiquifyModal) {
        return <>
            <Segmented value={modal.tool} onChange={next => modal.change({tool: next})} options={[
                {value: 'push', label: t('推')}, {value: 'twirl', label: t('右旋')}, {value: 'untwirl', label: t('左旋')},
                {value: 'pinch', label: t('收缩')}, {value: 'bloat', label: t('膨胀')}, {value: 'restore', label: t('恢复')}
            ]} />
            <Scrub label={t('大小')} value={modal.radius} min={2} max={Math.max(doc.width, doc.height)} log onChange={radius => modal.change({radius})} />
            <Scrub label={t('强度')} value={Math.round(modal.strength * 100)} min={1} max={100} suffix="%" onChange={n => modal.change({strength: n / 100})} />
            <button type="button" className="be-text" onClick={() => modal.cancel()}>{t('取消')}</button>
            <button type="button" className="be-primary" onClick={() => modal.apply()}>{t('应用', {_: '变换'})}</button>
        </>;
    }
    if (modal instanceof CutModal) {
        const {options} = modal;
        return <>
            <span className="be-name">{t('抠图')}</span>
            <CutHow modal={modal} smart={smart} />
            <Segmented value={modal.keep ? 'keep' : 'drop'} onChange={v => modal.change({keep: v === 'keep'})} options={[
                {value: 'keep', label: t('保留', {_: '抠图'}), title: t('涂要留下的地方，按住 Alt 涂要去掉的')}, {value: 'drop', label: t('去除'), title: t('涂要去掉的地方，按住 Alt 涂要留下的')}
            ]} />
            <Scrub label={t('大小')} value={Math.round(modal.radius * 2)} min={1} max={Math.max(doc.width, doc.height) / 2} log onChange={n => modal.change({radius: n / 2})} />
            {modal.smart ? null : <><Scrub label={t('去除强度')} value={options.power} min={0} max={100} onChange={power => modal.change({options: {power}})} />
            {doc.pixel ? null : <Scrub label={t('边缘细化')} value={options.edge} min={0} max={40} onChange={edge => modal.change({options: {edge: Math.round(edge)}})} />}
            <Check label={t('去掉镂空')} title={t('被主体围住的背景也去掉')} on={options.holes} onChange={holes => modal.change({options: {holes}})} /></>}
            <Check label={t('显示去掉的')} title={t('去掉的部分淡淡地留在画面上')} on={modal.compare} onChange={compare => modal.change({compare})} />
            <Select value={modal.to} onChange={(to: CutTo) => modal.change({to})} options={[
                {value: 'erase', label: t('直接去掉背景')}, {value: 'mask', label: t('存成蒙版')}, {value: 'layer', label: t('抠到新图层')}, {value: 'select', label: t('变成选区')}
            ]} />
            <span className="be-hint" role="status">{smart.status === 'loading' ? t('正在下载识别模型 {n}%', {n: Math.floor(smart.progress * 100)}) : smart.error ? t('识别模型没有下载成功，再点一次「智能」重试') :
                modal.busy ? t('正在识别…') : modal.error ? t('识别失败：{why}', {why: modal.error}) : modal.lost ? t('没有认出主体，在要留下的地方涂几笔') : t('抠得不准的地方，涂几笔就会重算')}</span>
            {modal.marked ? <button type="button" className="be-text" onClick={() => modal.clearMarks()}>{t('清除涂抹')}</button> : null}
            <button type="button" className="be-text" onClick={() => modal.cancel()}>{t('取消')}</button>
            <button type="button" className="be-primary" disabled={modal.busy || modal.lost || Boolean(modal.error)} onClick={() => modal.apply()}>{t('应用', {_: '变换'})}</button>
        </>;
    }
    if (modal instanceof PinModal) {
        const {pin} = modal;
        return <>
            <span className="be-name">{t('平面贴图')}</span>
            <Check label={t('铺满平面')} title={t('图片四面重复，铺满整个平面')} on={pin.tile} onChange={tile => modal.change({tile})} />
            {doc.pixel ? null : <Scrub label={t('贴合明暗')} title={t('跟着照片原来的明暗变化，影子和光斑还在')} value={Math.round(modal.light * 100)} min={0} max={100} suffix="%"
                onChange={n => modal.change({light: n / 100})} />}
            <span className="be-num"><NumberField label={t('角度')} value={Math.round(pin.angle * 1800 / Math.PI) / 10} suffix="°" onChange={n => modal.change({angle: n * Math.PI / 180})} /></span>
            <span className="be-hint">{t('拖动移动，拖角缩放，在外面拖动旋转')}</span>
            <button type="button" className="be-text" onClick={() => modal.cancel()}>{t('取消')}</button>
            <button type="button" className="be-primary" onClick={() => modal.apply()}>{t('应用', {_: '变换'})}</button>
        </>;
    }
    if (modal instanceof TextModal) {
        const {spec} = modal;
        return <>
            <FontSelect value={parseFamily(spec.font)} onChange={name => {
                modal.change({font: cssFamily(name)});
                // 字体可能还没下载完，到了再画一遍。
                void ensureFont(name).then(() => session.state.modal === modal && modal.change({}));
            }} />
            <span className="be-num"><NumberField label={t('字号')} value={spec.size} min={4} max={1000} onChange={size => modal.change({size})} /></span>
            <Segmented value={spec.align} onChange={align => modal.change({align})} options={[
                {value: 'left', label: t('左')}, {value: 'center', label: t('中')}, {value: 'right', label: t('右')}
            ]} />
            <Check label={t('粗体')} on={spec.bold} onChange={bold => modal.change({bold})} />
            <Check label={t('斜体')} on={spec.italic} onChange={italic => modal.change({italic})} />
            <Check label={t('硬边')} title={t('关闭抗锯齿，像素画用')} on={spec.crisp} onChange={crisp => modal.change({crisp})} />
            <Scrub label={t('弯曲')} title={t('文字沿圆弧排列，正数往上拱，负数往下弯')} value={spec.curve ?? 0} min={-100} max={100} onChange={curve => modal.change({curve: Math.round(curve)})} />
            <Pop title={t('间距')} label={t('间距')}>{() => <>
                <SliderField label={t('行高')} value={Math.round(spec.lineHeight * 100)} min={60} max={300} suffix="%" onChange={n => modal.change({lineHeight: n / 100})} />
                <SliderField label={t('字距')} value={spec.letterSpacing} min={-20} max={60} onChange={letterSpacing => modal.change({letterSpacing})} />
            </>}</Pop>
            <button type="button" className="be-primary" onClick={() => modal.apply()}>{t('完成')}</button>
        </>;
    }

    const brushButton = slot ? (
        <>
            <button type="button" className={`be-brush${panel === 'library' ? ' is-on' : ''}`} title={t('笔刷库')} aria-expanded={panel === 'library'}
                onClick={() => setPanel(panel === 'library' ? null : 'library')}>
                {state.stamp && slot === 'brush' && tool === 'brush' ? <span className="be-stamp">{t('彩色笔刷')}</span> : <>
                    <BrushArt brush={hands[slot].brush} width={64} height={24} size={7} /><span>{t(hands[slot].brush.name)}</span></>}
                <LuChevronDown size={14} />
            </button>
            {state.stamp && tool === 'brush' ? <Btn title={t('不用彩色笔刷')} onClick={() => session.set({stamp: null})}><LuX /></Btn> :
                <Btn title={t('笔刷设置')} on={panel === 'studio'} onClick={() => setPanel(panel === 'studio' ? null : 'studio')}><LuSlidersHorizontal /></Btn>}
        </>
    ) : null;
    const pattern = (
        <Pop title={t('图案')} width={236} label={<>{state.fabric ? <span className="be-swatch"><Swatch piece={state.fabric.piece} /></span> : null}
            {t('图案')}<LuChevronDown size={13} /></>}>{() => <Fabrics session={session} />}</Pop>
    );
    const blend = (
        <Select value={state.blend} onChange={next => session.set({blend: next})} options={[
            ...BLENDS.flat().filter(b => b.id !== 'dissolve').map(b => ({value: b.id as InkBlend, label: t(b.name)})), {value: 'behind' as InkBlend, label: t('画在后面')}
        ]} />
    );
    if (modal instanceof CurveModal) {
        return <>
            <span className="be-name">{t('曲线')}</span>
            {brushButton}{pattern}{blend}
            <Check label={t('闭合', {_: '曲线'})} on={modal.closed} onChange={on => modal.points.length > 2 && modal.close(on)} />
            <span className="be-hint">{t('点空白处接着加点，拖线上任意一处弯曲，右键删除一个点')}</span>
            <button type="button" className="be-text" onClick={() => modal.cancel()}>{t('取消')}</button>
            <button type="button" className="be-primary" onClick={() => modal.apply()}>{t('应用', {_: '变换'})}</button>
        </>;
    }
    const smooth = <Scrub label={t('平滑')} value={Math.round(state.smoothing * 100)} min={0} max={100} suffix="%"
        title={t('越大线条越顺，也越跟不上手')} onChange={n => session.set({smoothing: n / 100})} />;

    switch (tool) {
    case 'brush':
    case 'eraser':
    case 'smudge':
    case 'clone': {
        const {pixel} = hands[slot ?? 'brush'].brush;
        return <>
            {brushButton}
            {pixel ? <>
                <Check label={t('像素完美')} title={t('画斜线时自动去掉拐角上多余的一格')} on={state.clean} onChange={clean => session.set({clean})} />
                {tool === 'brush' ? <Segmented value={String(state.shade) as '0' | '1' | '-1'} title={t('按调色板的先后顺序加深或提亮已有的颜色')}
                    onChange={v => session.set({shade: Number(v) as 0 | 1 | -1})} options={[
                        {value: '0', label: t('绘制')}, {value: '-1', label: t('加深')}, {value: '1', label: t('提亮')}
                    ]} /> : null}
            </> : <>{smooth}<PinnedParams session={session} brush={hands[slot ?? 'brush'].brush} /></>}
            {tool === 'brush' ? <>{blend}{pattern}</> : null}
            {tool === 'clone' && doc.planes?.length ? <Check label={t('跟随透视平面')} title={t('在透视平面里画时，复制的内容近大远小')} on={state.clonePlane}
                onChange={clonePlane => session.set({clonePlane})} /> : null}
            {tool === 'clone' ? <span className="be-hint">{t('按住 Alt 点一下，定复制的来源')}</span> : null}
        </>;
    }
    case 'remove':
        return <>
            <Scrub label={t('大小')} value={Math.round(hands.brush.size)} min={1} max={500} log onChange={size => session.setHand({size})} />
            <Check label={t('参考所有图层')} title={t('按看到的画面来补，结果画在当前图层')} on={state.mendAll} onChange={mendAll => session.set({mendAll})} />
            <span className="be-hint" role="status">{state.busy ? t('正在移除…') : t('涂抹要去掉的东西，松手后按周围的样子补上')}</span>
        </>;
    case 'plane':
        return doc.planes?.length ? <>
            <button type="button" className="be-primary" onClick={() => void pickFile('image/*').then(file => file && imagePiece(file).then(piece => session.pin(piece)))
                .catch((error: Error) => toast.error(error.message))}>{t('贴图片…')}</button>
            <button type="button" className="be-text" onClick={() => session.pinLayer()}>{t('贴当前图层')}</button>
            <button type="button" className="be-text" title={t('把平面这一块变成从正上方看的样子，可以拿来当纹理')} onClick={() => session.straightenPlane()}>{t('拉正到新图层')}</button>
            <button type="button" className="be-text" title={`${t('删除平面')}  Delete`} onClick={() => session.removePlane()}>{t('删除平面')}</button>
            <span className="be-hint">{t('拖角对齐透视，拖边改大小，按住 Ctrl 拖边拉出垂直的面')}</span>
        </> : <span className="be-hint">{t('在地面或墙面上找一块长方形，依次点出它的四个角')}</span>;
    case 'tone': {
        const kinds: {value: ToneKind; label: string}[] = [
            {value: 'dodge', label: t('加亮')}, {value: 'burn', label: t('变暗')}, {value: 'vivid', label: t('更鲜艳')},
            {value: 'dull', label: t('去色')}, {value: 'blur', label: t('模糊')}, {value: 'sharpen', label: t('锐化')}
        ];
        return <>{brushButton}<Segmented value={state.tone} onChange={next => session.set({tone: next})} options={kinds} /></>;
    }
    case 'fill':
        return <>
            <Segmented value={fill.look} onChange={look => session.setFill({look})} options={looks()} />
            <Scrub label={t('容差')} value={fill.tolerance} min={0} max={255} onChange={tolerance => session.setFill({tolerance})} />
            <Scrub label={t('扩展')} value={fill.grow} min={-10} max={20} title={t('向外多填几像素，压到线稿下面，不留白边')}
                onChange={n => session.setFill({grow: Math.round(n)})} />
            <Scrub label={t('闭合缝隙')} value={fill.gap} min={0} max={30} title={t('线稿有缺口时，不超过这个宽度就当成封上的')}
                onChange={n => session.setFill({gap: Math.round(n)})} />
            <Check label={t('连续')} title={t('只填和点击处相连的一片')} on={fill.contiguous} onChange={contiguous => session.setFill({contiguous})} />
            {pattern}{blend}
        </>;
    case 'lassoFill':
        return <>{pattern}{blend}<span className="be-hint">{t('圈一圈就填色，按住 Ctrl 圈是擦除')}</span></>;
    case 'gradient':
        return <>
            <Select value={gradient.kind} onChange={kind => session.set({gradient: {...gradient, kind}})} options={[
                {value: 'linear', label: t('线性')}, {value: 'reflect', label: t('对称')}, {value: 'radial', label: t('径向')},
                {value: 'angle', label: t('角度')}, {value: 'diamond', label: t('菱形')}
            ]} />
            <Segmented value={gradient.to} onChange={to => session.set({gradient: {...gradient, to}})} options={[
                {value: 'back', label: t('到背景色')}, {value: 'clear', label: t('到透明')}
            ]} />
            <Select value={String(gradient.dither) as '0' | '2' | '4' | '8'}
                onChange={v => session.set({gradient: {...gradient, dither: Number(v) as 0 | 2 | 4 | 8}})} options={[
                    {value: '0', label: t('平滑过渡')}, {value: '2', label: t('抖动 {n}', {n: '2 × 2'})},
                    {value: '4', label: t('抖动 {n}', {n: '4 × 4'})}, {value: '8', label: t('抖动 {n}', {n: '8 × 8'})}
                ]} />
            <Select value={gradient.repeat} onChange={repeat => session.set({gradient: {...gradient, repeat}})} options={[
                {value: 'none', label: t('不重复')}, {value: 'repeat', label: t('重复')}, {value: 'mirror', label: t('来回重复')}
            ]} />
        </>;
    case 'select': {
        const has = Boolean(doc.selection);
        return <>
            <Segmented value={select.kind} onChange={kind => session.set({select: {...select, kind}})} options={[
                {value: 'rect', label: <LuSquareDashed size={15} />, title: t('矩形')}, {value: 'ellipse', label: <LuCircle size={15} />, title: t('椭圆')},
                {value: 'lasso', label: <LuLasso size={15} />, title: t('套索')},
                {value: 'polygon', label: <LuDiamond size={15} />, title: t('多边形套索：点出各个角，回车闭合')}, {value: 'wand', label: <LuWandSparkles size={15} />, title: t('魔棒')},
                {value: 'brush', label: <LuBrush size={15} />, title: t('画笔选区')},
                ...(smart.status === 'none' ? [] : [{value: 'object' as const, label: <LuSquareDashedMousePointer size={15} />, title: t('对象选择：点一下选中物体，或者拉个框框住它')}])
            ]} />
            <Segmented value={select.how} onChange={how => session.set({select: {...select, how}})} options={[
                {value: 'new', label: t('新建')}, {value: 'add', label: t('添加')}, {value: 'subtract', label: t('减去')}, {value: 'intersect', label: t('相交')}
            ]} />
            {select.kind === 'object' ? <>
                <Select value={select.look} onChange={look => session.set({select: {...select, look}})} options={looks()} />
            </> : null}
            {select.kind === 'wand' ? <>
                <Scrub label={t('容差')} value={select.tolerance} min={0} max={255} onChange={tolerance => session.set({select: {...select, tolerance}})} />
                <Check label={t('连续')} on={select.contiguous} onChange={contiguous => session.set({select: {...select, contiguous}})} />
                <Select value={select.look} onChange={look => session.set({select: {...select, look}})} options={looks()} />
            </> : null}
            {doc.pixel ? null : <Scrub label={t('羽化')} value={select.feather} min={0} max={100} onChange={feather => session.set({select: {...select, feather}})} />}
            {smart.status === 'none' ? null : <button type="button" className="be-text" disabled={state.busy} title={t('自动选中画面里的主体')}
                onClick={() => void session.selectSmart()}>{state.busy ? t('正在识别…') : t('选择主体')}</button>}
            {has ? <button type="button" className="be-text" title={`${t('变换选中的内容')}  ${readable(comboFor('paint.be.move'))}`} onClick={() => session.setTool('move')}>{t('变换')}</button> : null}
            <Pop title={t('选区操作')} width={190} label={<>{t('选区')}<LuChevronDown size={13} /></>}>{close => {
                const act = (label: string, run: () => void, off = false): React.ReactNode => <button type="button" className="be-wide"
                    disabled={off} onClick={() => {
                        run();
                        close();
                    }}>{label}</button>;
                return <>
                    {act(t('全选'), () => session.selectAll())}
                    {act(t('取消选区'), () => session.select(null), !has)}
                    {act(t('反选'), () => session.invertSelection())}
                    {act(t('细化边缘'), () => void session.refineSelection(), !has || doc.pixel)}
                    {act(t('移除选中的内容'), () => session.healSelection(), !has || state.busy)}
                    {act(t('变换选区'), () => session.transformSelection(), !has)}
                    {act(t('扩展 1 像素'), () => session.growSelection(1), !has)}
                    {act(t('收缩 1 像素'), () => session.growSelection(-1), !has)}
                    {act(t('用前景色填充'), () => session.fillSelection(), !has)}
                    {act(t('清除'), () => session.clear(), !has)}
                    {act(t('裁剪画布到选区'), () => session.cropToSelection(), !has)}
                    {act(t('取成图案'), () => {
                        const piece = session.copy();
                        if (piece) {
                            session.setTool('fill');
                            session.set({fabric: {id: '', piece, scale: 1}});
                        }
                    }, !has)}
                    {act(t('取成彩色笔刷'), () => {
                        const stamp = session.copy();
                        if (stamp) {
                            session.setTool('brush');
                            session.set({stamp});
                        }
                    }, !has)}
                </>;
            }}</Pop>
        </>;
    }
    case 'shape': {
        const open = shape.kind === 'line' || shape.kind === 'curve';
        return <>
            <Segmented value={shape.kind} onChange={kind => session.set({shape: {...shape, kind}})} options={[
                {value: 'line', label: <LuMinus size={15} />, title: t('直线')}, {value: 'curve', label: <LuSpline size={15} />, title: t('曲线')},
                {value: 'rect', label: <LuSquare size={15} />, title: t('矩形')}, {value: 'ellipse', label: <LuCircle size={15} />, title: t('椭圆')},
                {value: 'polygon', label: <LuPentagon size={15} />, title: t('多边形')}
            ]} />
            {shape.kind === 'polygon' ? <Scrub label={t('边数')} value={shape.sides} min={3} max={16}
                onChange={n => session.set({shape: {...shape, sides: Math.round(n)}})} /> : null}
            {open ? null : <Segmented value={shape.fill ? shape.stroke ? 'both' : 'fill' : 'stroke'}
                onChange={v => session.set({shape: {...shape, fill: v !== 'stroke', stroke: v !== 'fill'}})} options={[
                    {value: 'stroke', label: t('描边')}, {value: 'fill', label: t('填充')}, {value: 'both', label: t('两者')}
                ]} />}
            {brushButton}{pattern}{blend}
            {shape.kind === 'curve' ? <span className="be-hint">{t('先拖出一段，再点别处接着画')}</span> : null}
        </>;
    }
    case 'hand':
    case 'zoom':
        return <>
            <button type="button" className="be-text" onClick={() => session.viewport && session.fitView(session.viewport.width, session.viewport.height)}>{t('适应窗口')}</button>
            <button type="button" className="be-text" onClick={() => session.zoomTo(1)}>100%</button>
            {state.view.angle ? <button type="button" className="be-text" onClick={() => session.turnTo(0)}>{t('转正')}</button> : null}
            <span className="be-hint">{tool === 'hand' ? t('拖动移动画布；用别的工具时按住空格也可以') : t('点一下放大，按住 Alt 点缩小，左右拖动连续缩放')}</span>
        </>;
    case 'pick':
        return <Segmented value={state.pickAll ? 'all' : 'one'} onChange={v => session.set({pickAll: v === 'all'})}
            options={[{value: 'all', label: t('所有图层')}, {value: 'one', label: t('当前图层')}]} />;
    case 'centre':
        return <CentreOptions session={session} />;
    case 'text':
        return <span className="be-hint">{t('点一下画布开始输入')}</span>;
    default:
        return <span className="be-hint">{t('这一层没有可以变换的内容')}</span>;
    }
};

/** 工具设置那一块面板：大小和不透明度，下面是这个工具自己的参数。 */
export const ToolPane: React.FC<{session: BitmapSession; panel: string | null; setPanel: (panel: string | null) => void}> = ({session, panel, setPanel}) => {
    const {tool, hands, doc, modal} = useSession(session);
    const slot = inkToolOf(tool);
    const hand = hands[slot ?? 'brush'];
    return (
        <div className="be-options is-pane">
            {slot && !modal && tool !== 'remove' ? <>
                <Scrub label={t('大小')} title={`${t('笔刷大小')}  [`} value={hand.size} min={1} max={doc.pixel ? 32 : 500} log onChange={size => session.setHand({size})} />
                <Scrub label={tool === 'smudge' ? t('强度') : t('不透明度')} value={Math.round(hand.opacity * 100)} min={0} max={100} suffix="%"
                    onChange={n => session.setHand({opacity: n / 100})} />
            </> : null}
            <Options session={session} panel={panel} setPanel={setPanel} />
        </div>
    );
};

/** 舞台有多大，换成画布上的像素。 */
const stageSize = ({width, height}: {width: number; height: number}, cell: number): [number, number] =>
    [Math.ceil(width * RESOLUTION / cell), Math.ceil(height * RESOLUTION / cell)];

/** 九宫格：圆点是原来的画，箭头指着画布往哪边长、从哪边裁。 */
const Anchors: React.FC<{spot: number; onChange: (spot: number) => void; grows: [boolean, boolean]}> = ({spot, onChange, grows}) => (
    <div className="be-spots" role="radiogroup" aria-label={t('原图放在哪')}>{Array.from({length: 9}, (_, i) => {
        const [dx, dy] = [(i % 3) - (spot % 3), Math.floor(i / 3) - Math.floor(spot / 3)];
        const near = Math.abs(dx) < 2 && Math.abs(dy) < 2;
        const turn = Math.atan2(grows[1] ? dy : -dy, grows[0] ? dx : -dx) * 180 / Math.PI;
        return <button key={i} type="button" role="radio" aria-checked={i === spot} className={i === spot ? 'is-on' : ''} onClick={() => onChange(i)}>
            {i === spot ? <i /> : near ? <LuArrowUp size={14} style={{transform: `rotate(${turn + 90}deg)`}} /> : null}</button>;
    })}</div>
);

/** 画布尺寸、图像大小、裁剪、转像素画。 */
const CanvasPop: React.FC<{session: BitmapSession; close: () => void; onVector?: () => void; sharpens?: boolean; room: React.MutableRefObject<{width: number; height: number}>;
    stage: {width: number; height: number} | null; name: string;
}> = ({session, close, onVector, sharpens, room, stage, name}) => {
    const {doc} = useSession(session);
    const {expand, expandPixel} = usePrefs();
    const {frame} = session;
    const [mode, setMode] = useState<'canvas' | 'image' | 'finer' | 'pixel'>('canvas');
    /** 选中的预设；手改过宽高就不算了。 */
    const [preset, setPreset] = useState('');
    const [times, setTimes] = useState(2);
    const [width, setWidth] = useState(frame.width);
    const [height, setHeight] = useState(frame.height);
    const [spot, setSpot] = useState(4);
    const [sampling, setSampling] = useState<Sampling>(session.sampling);
    const [grid, setGrid] = useState(48);
    const [palette, setPalette] = useState('auto');
    const [dither, setDither] = useState<Dither>('none');
    const clamp = (n: number): number => Math.min(4096, Math.max(1, Math.round(n)));
    const size = (n: number, across: boolean): void => {
        const v = clamp(n);
        setPreset('');
        if (across) setWidth(v); else setHeight(v);
        if (mode === 'image') {
            // 图像大小等比改。
            if (across) setHeight(clamp(v * frame.height / frame.width)); else setWidth(clamp(v * frame.width / frame.height));
        }
    };
    const apply = (): void => {
        // 变换、文字还没落定时画布是临时放大的，先收回来再算。
        session.finish();
        const {doc} = session.state;
        if (mode === 'canvas' && preset === 'stage' && stage) {
            // 旋转中心落在正中，画在舞台外面的留着。
            session.matchStage(...stageSize(stage, doc.cell));
            session.fitView(room.current.width, room.current.height, false);
        } else if (mode === 'finer') {
            session.sharpen(times);
            session.fitView(room.current.width, room.current.height, false);
        } else if (mode === 'canvas') {
            session.resizeCanvas(width, height, Math.round((width - doc.width) * (spot % 3) / 2), Math.round((height - doc.height) * Math.floor(spot / 3) / 2));
        } else if (mode === 'image') {
            session.resizeImage(width, height, sampling);
        } else {
            const k = grid / Math.max(doc.width, doc.height);
            const colours = palette === 'auto' ? paletteFrom(flattenDoc(doc), 24) : PALETTES.find(p => p.id === palette)?.colours ?? [];
            session.toPixelArt(Math.max(1, Math.round(doc.width * k)), Math.max(1, Math.round(doc.height * k)), colours, dither);
        }
        close();
    };
    const finer = [2, 4].filter(n => Math.max(frame.width, frame.height) * n <= 4096);
    return <>
        <Segmented value={mode} onChange={next => {
            setMode(next);
            setWidth(frame.width);
            setHeight(frame.height);
            setPreset('');
        }} options={[
            {value: 'canvas', label: t('画布大小')}, {value: 'image', label: t('图像大小')},
            ...(sharpens && !doc.pixel && finer.length ? [{value: 'finer' as const, label: t('精细度')}] : []),
            ...(doc.pixel ? [] : [{value: 'pixel' as const, label: t('转像素画')}])
        ]} />
        {mode === 'finer' ? <>
            <Segmented value={String(times)} onChange={n => setTimes(Number(n))} options={finer.map(n => ({value: String(n), label: `${n}× · ${frame.width * n} × ${frame.height * n}`}))} />
            <p className="be-note">{t('像素变多，画得更细；在造型里的大小不变')}</p>
        </> : mode === 'pixel' ? <>
            <SliderField label={t('长边格数')} value={grid} min={8} max={256} onChange={setGrid} />
            <Select value={palette} onChange={setPalette} options={[{value: 'auto', label: t('颜色从图片提取')}, ...PALETTES.map(p => ({value: p.id, label: t(p.name)}))]} />
            <Select value={dither} onChange={setDither} options={[
                {value: 'none', label: t('不抖动')}, {value: 'bayer4', label: t('有序抖动 {n}', {n: '4 × 4'})}, {value: 'diffuse', label: t('误差扩散')}
            ]} />
        </> : <>
            <div className="be-row"><NumberField label={t('宽')} value={width} min={1} max={4096} onChange={n => size(n, true)} />
                <NumberField label={t('高')} value={height} min={1} max={4096} onChange={n => size(n, false)} /></div>
            {mode === 'canvas' ? <>
                <Select value={preset} onChange={id => {
                    const [w, h] = id === 'stage' && stage ? stageSize(stage, doc.cell) : [Number(id), Number(id)];
                    if (w) {
                        setWidth(w);
                        setHeight(h);
                    }
                    setPreset(id);
                }} options={[
                    {value: '', label: t('选择预设尺寸')}, ...(stage ? [{value: 'stage', label: `${t('舞台大小')} · ${stageSize(stage, doc.cell).join(' × ')}`}] : []),
                    ...(doc.pixel ? [16, 32, 48, 64, 128] : [512, 720, 1024, 1600, 2048]).map(n => ({value: String(n), label: `${n} × ${n}`}))
                ]} />
                {preset === 'stage' ? <p className="be-note">{t('旋转中心放到正中，画在舞台外面的部分保留')}</p> : <div className="be-anchor">
                    <Anchors spot={spot} onChange={setSpot} grows={[width >= frame.width, height >= frame.height]} />
                    <p className="be-note">{t('原来的画放在画布的哪里。箭头是画布变大或裁掉的方向。')}</p>
                </div>}
            </> : <Select value={sampling} onChange={setSampling} options={[
                {value: 'sharp', label: t('清晰')}, {value: 'smooth', label: t('平滑')}, {value: 'nearest', label: t('硬边')},
                {value: 'pixel', label: t('像素画放大')}
            ]} />}
        </>}
        <button type="button" className="be-primary" onClick={apply}>{t('应用', {_: '变换'})}</button>
        <div className="be-row">
            <Btn title={t('整张左右翻转')} onClick={() => session.flipCanvas(true)}><LuFlipHorizontal2 /></Btn>
            <Btn title={t('整张上下翻转')} onClick={() => session.flipCanvas(false)}><LuFlipVertical2 /></Btn>
            <Btn title={t('整张向左转 90°')} onClick={() => session.turnCanvas('left')}><LuRotateCcw /></Btn>
            <Btn title={t('整张向右转 90°')} onClick={() => session.turnCanvas('right')}><LuRotateCw /></Btn>
            <button type="button" className="be-text" onClick={() => {
                session.trim();
                close();
            }}>{t('裁掉空白')}</button>
        </div>
        <label className="be-line" title={t('像素笔、像素网格、变换不模糊。画面不变，随时可以换回来')}><span>{t('像素画模式')}</span>
            <Switch on={doc.pixel} title={t('像素画模式')} onChange={on => session.setPixel(on)} /></label>
        {session.fixed ? null : <label className="be-line"><span>{t('画出边界时自动扩大')}</span>
            <Switch on={doc.pixel ? expandPixel : expand} title={t('画出边界时自动扩大')} onChange={on => setPrefs(doc.pixel ? {expandPixel: on} : {expand: on})} /></label>}
        <div className="be-out"><span>{t('导出，保留图层')}</span>
            <div className="be-presets">{([['psd', 'PSD'], ['ora', 'ORA'], ['aseprite', 'Aseprite']] as [SaveAs, string][]).map(([as, label]) =>
            <button key={as} type="button" title={{psd: 'Photoshop', ora: 'Krita、GIMP', aseprite: 'Aseprite'}[as]} onClick={() => {
                close();
                session.finish();
                saveDoc(session.state.doc, name, as).catch((error: Error) => toast.error(error.message));
            }}>{label}</button>)}</div></div>
        {onVector ? <button type="button" className="be-wide" onClick={() => {
            close();
            onVector();
        }}>{t('转为矢量造型')}</button> : null}
    </>;
};

/** 缩放比例：左边直接打数字，右边选预设。 */
const Zoom: React.FC<{session: BitmapSession}> = ({session}) => {
    const {view: {scale}} = useSession(session);
    const [text, setText] = useState<string | null>(null);
    const {viewport} = session;
    return (
        <div className="be-zoom">
            <input value={text ?? `${Math.round(scale * 100)}%`} aria-label={t('缩放比例')} title={t('缩放比例')} spellCheck={false}
                onFocus={e => e.currentTarget.select()} onChange={e => setText(e.target.value)} onKeyDown={e => {
                    e.stopPropagation();
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                        e.currentTarget.value = '';
                        e.currentTarget.blur();
                    }
                }} onBlur={e => {
                    setText(null);
                    const n = parseFloat(e.target.value);
                    if (n > 0 && `${Math.round(scale * 100)}%` !== e.target.value) session.zoomTo(n / 100);
                }} />
            <Pop title={t('选择缩放比例')} width={132} className="be-zoom-more" label={<LuChevronDown size={13} />}>{close => <>
                <button type="button" className="be-item" onClick={() => {
                    if (viewport) session.fitView(viewport.width, viewport.height);
                    close();
                }}>{t('适应窗口')}<small>Ctrl 0</small></button>
                {[25, 50, 100, 200, 300, 400, 800, 1600].map(n => <button key={n} type="button" className={`be-item${Math.round(scale * 100) === n ? ' is-on' : ''}`} onClick={() => {
                    session.zoomTo(n / 100);
                    close();
                }}>{n}%</button>)}
            </>}</Pop>
        </div>
    );
};

const TopBar: React.FC<{
    session: BitmapSession; panel: string | null; setPanel: (panel: string | null) => void; side: boolean; setSide: (on: boolean) => void; desk: DeskApi;
    size: React.MutableRefObject<{width: number; height: number}>; undo: () => void; redo: () => void; onVector?: () => void;
    /** 改的是矢量造型里的一张图片：左上角给一条回去的路。 */
    onBack?: () => void;
    sharpens?: boolean;
    stage: {width: number; height: number} | null;
    /** 导出时的文件名。 */
    name: string;
}> = ({session, panel, setPanel, side, setSide, desk, size, undo, redo, onVector, onBack, sharpens, stage, name}) => {
    const {doc, view, grid, tiled, cells} = useSession(session);
    const {rulers, snap, stageFrame, backdrop, wheel} = usePrefs();
    const lines = doc.lines ? doc.lines.x.length + doc.lines.y.length : 0;
    return (
        <div className="be-top" role="toolbar" aria-label={t('工具选项')}>
            {onBack ? <><button type="button" className="be-text" onClick={onBack}><LuChevronLeft size={15} />{t('返回造型')}</button><i className="be-sep" /></> : null}
            {desk.shown.top ? <div className="be-options"><Options session={session} panel={panel} setPanel={setPanel} /></div> : <span className="be-gap" />}
            <Btn title={`${t('撤销')}  Ctrl + Z`} onClick={undo}><LuUndo2 /></Btn>
            <Btn title={`${t('重做')}  Ctrl + Shift + Z`} onClick={redo}><LuRedo2 /></Btn>
            <i className="be-sep" />
            <DeskIcons api={desk} />
            <Pop title={t('视图选项')} width={260} className="p2-tool"
                label={doc.pixel ? <LuGrid3X3 /> : <LuRuler />}>{() => <>
                <label className="be-line"><span>{t('标尺和参考线')}</span><Switch on={rulers} title={t('标尺和参考线')} onChange={on => setPrefs({rulers: on})} /></label>
                <label className="be-line"><span>{t('移动时吸附')}</span><Switch on={snap} title={t('移动时吸附')} onChange={on => setPrefs({snap: on})} /></label>
                {rulers ? <p className="be-note">{t('从标尺往画布上拖，拉出参考线；拖回标尺删除。按住 Alt 不吸附。')}</p> : null}
                {lines ? <button type="button" className="be-wide" onClick={() => session.setLines(() => ({x: [], y: []}))}>{t('清除 {n} 条参考线', {n: lines})}</button> : null}
                <label className="be-line" title={t('放大到 600% 以上时显示')}><span>{t('像素网格')}</span><Switch on={grid} title={t('像素网格')} onChange={on => session.set({grid: on})} /></label>
                {stage ? <label className="be-line" title={t('画出舞台有多大')}><span>{t('舞台框')}</span><Switch on={stageFrame} title={t('舞台框')} onChange={on => setPrefs({stageFrame: on})} /></label> : null}
                <div className="p2-field"><span className="p2-field-label">{t('图块线')}</span>
                    <Segmented value={String(cells)} onChange={v => session.set({cells: Number(v)})}
                        options={[{value: '0', label: t('关')}, ...(doc.pixel ? ['8', '16', '32'] : ['32', '64', '128']).map(n => ({value: n, label: n}))]} /></div>
                <div className="p2-field" title={t('透明的地方显示的方格，不会画进造型')}><span className="p2-field-label">{t('画布背景')}</span>
                    <Segmented value={backdrop} onChange={to => setPrefs({backdrop: to})} options={[
                        {value: 'theme', label: t('跟随主题')}, {value: 'light', label: t('浅色')}, {value: 'dark', label: t('深色')}
                    ]} /></div>
                <div className="p2-field" title={t('按住 Ctrl 滚动是另一种')}><span className="p2-field-label">{t('滚轮')}</span>
                    <Segmented value={wheel} onChange={to => setPrefs({wheel: to})} options={[{value: 'pan', label: t('移动画布')}, {value: 'zoom', label: t('缩放')}]} /></div>
            </>}</Pop>
            <Btn title={`${t('镜像查看')}  ${readable(comboFor('paint.be.mirror'))}`} on={view.flip} onClick={() => session.mirrorView(size.current.width)}><LuFlipHorizontal2 /></Btn>
            <DeskLayout api={desk} />
            <Btn title={`${side ? t('收起所有面板') : t('打开面板')}  Tab`} on={side} onClick={() => setSide(!side)}><LuPanelRight /></Btn>
            <i className="be-sep" />
            <Zoom session={session} />
            <button type="button" className="be-text be-trim"
                title={t('裁掉四周透明的空白，造型在舞台上的位置不变')}
                aria-label={t('裁掉空白')}
                disabled={!canEdit('edit.costumes')}
                onClick={() => {
                    if (!session.trim()) {
                        toast.info(t('画布没有可裁掉的空白'));
                    }
                }}>
                <LuCrop size={15} /><span>{t('裁掉空白')}</span>
            </button>
            <Pop title={t('画布大小、图像大小、翻转')} width={300} label={<><LuFrame size={15} />{session.frame.width} × {session.frame.height}{tiled ? ` · ${t('平铺')}` : ''}</>}>
                {close => <CanvasPop session={session} close={close} onVector={onVector} sharpens={sharpens} room={size} stage={stage} name={name} />}
            </Pop>
        </div>
    );
};

export default TopBar;
