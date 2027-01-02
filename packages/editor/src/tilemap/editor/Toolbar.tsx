import React from 'react';
import {
    LuDices, LuFlipHorizontal2, LuHand, LuFlipVertical2, LuGrid3X3, LuMapPin, LuMaximize, LuMinus, LuMousePointer2,
    LuListPlus, LuPlus, LuRedo2, LuRotateCw, LuTag, LuTrash2, LuUndo2
} from 'react-icons/lu';
import {NumberField} from '@/paint2/ui/bits';
import {icons as paintIcons} from '@/paint2/ui/icons';
import {Segmented} from '@/paint2/ui/bits';
import {ColourSwatch} from '@/ui/ColourPicker';
import {t} from '@/i18n';
import {isFlat, type Terrain, type Tilemap, type TilemapStore, type Tileset} from '../api';
import {redo, undo} from '../edit';
import {coloursOf} from '../pixels';
import {update, type Session} from '../session';
import {SHAPE_LIST, ShapeIcon} from '../shapes';
import {setUi, type Collide, type Ui, type UiTool} from './state';
import TagChips from './Tags';

/**
 * 顶上那条轨道里的三样：工具条、跟着工具换的选项条、右上的撤销和缩放。
 *
 * 工具只管「怎么画」；画什么在左卡片里选。原来藏在 Shift 里的变化（矩形只画边、油漆桶整层同一种）
 * 在选项条上是看得见的按钮，Shift 仍然能临时反过来。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 碰撞显示的图标：一个打了斜线的格子。 */
export const SolidIcon: React.FC<{size?: number}> = ({size = 18}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M3 14 14 3M8 21 21 8M3 21 21 3" />
    </svg>
);

/** 合成大瓦片的图标：四格并成一块。 */
export const SpanIcon: React.FC<{size?: number}> = ({size = 18}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M12 3v4M12 17v4M3 12h4M17 12h4" strokeDasharray="0" />
    </svg>
);

/** 地形的图标：一条起伏的线。 */
export const TerrainIcon: React.FC<{size?: number}> = ({size = 18}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 17c3 0 4-8 7-8s3 5 6 5 3-3 5-3" />
        <path d="M3 21h18" />
    </svg>
);

const ToolButton: React.FC<{
    on: boolean;
    off?: boolean;
    title: string;
    onClick: () => void;
    children: React.ReactNode;
}> = ({on, off, title, onClick, children}) => (
    <button
        type="button"
        className={`p2-tool${on ? ' is-on' : ''}${off ? ' is-off' : ''}`}
        title={title}
        aria-pressed={on}
        onClick={onClick}
    >{children}</button>
);

const Toggle: React.FC<{on: boolean; title: string; onClick: () => void; children: React.ReactNode}> = (
    {on, title, onClick, children}
) => (
    <button
        type="button"
        className={`p2-tool p2-toggle${on ? ' is-on' : ''}`}
        title={title}
        aria-pressed={on}
        onClick={onClick}
    >{children}</button>
);

/** 顺时针转 90°：转置和两个翻转的四种组合轮着来。 */
export const rotated = (flip: number): number => {
    const order = [0, 5, 3, 6];
    const at = order.indexOf(flip & 7);
    return order[(at < 0 ? 0 : at + 1) % 4];
};

interface ToolsProps {
    spriteId: string;
    session: Session;
    ui: Ui;
    /** 这一层画不了（锁着、规则层、只读、没有图层）：画的工具压暗。 */
    blocked: boolean;
    /** 不能画像素的原因；能画是空串。 */
    noPixels: string;
}

/** 工具条：瓦片层七把，标记两把，瓦片集设置四把。 */
export const Tools: React.FC<ToolsProps> = ({spriteId, session, ui, blocked, noPixels}) => {
    const pick = (tool: UiTool): void => setUi(spriteId, {tool});
    const hand = (
        <ToolButton
            on={ui.setup ? ui.setupTool === 'pan' : ui.markers ? ui.markTool === 'pan' : ui.tool === 'pan'}
            title={t('抓手：按住左键拖动画布  H')}
            onClick={() => {
                if (ui.setup) {
                    setUi(spriteId, {setupTool: 'pan'});
                } else if (ui.markers) {
                    setUi(spriteId, {markTool: 'pan'});
                } else {
                    pick('pan');
                }
            }}
        >
            <LuHand size={18} />
        </ToolButton>
    );
    const toggles = (
        <>
            <Toggle on={session.showGrid} title={t('网格  #')}
                onClick={() => update(spriteId, {showGrid: !session.showGrid})}><LuGrid3X3 size={18} /></Toggle>
            <Toggle on={session.showCollision} title={t('碰撞  \\')}
                onClick={() => update(spriteId, {showCollision: !session.showCollision})}><SolidIcon /></Toggle>
        </>
    );
    if (ui.setup) {
        const set = (setupTool: Ui['setupTool']): void => setUi(spriteId, {setupTool});
        return (
            <div className="p2-tools">
                <ToolButton on={ui.setupTool === 'look'} title={t('选择：点击瓦片查看其设置  V')} onClick={() => set('look')}>
                    <LuMousePointer2 size={18} />
                </ToolButton>
                <div className="p2-sep" />
                <ToolButton on={ui.setupTool === 'collide'} off={blocked} title={t('刷碰撞  C')} onClick={() => set('collide')}>
                    <SolidIcon />
                </ToolButton>
                <ToolButton on={ui.setupTool === 'tag'} off={blocked} title={t('刷标签  T')} onClick={() => set('tag')}>
                    <LuTag size={18} />
                </ToolButton>
                <ToolButton on={ui.setupTool === 'property'} off={blocked} title={t('刷属性  P')} onClick={() => set('property')}>
                    <LuListPlus size={18} />
                </ToolButton>
                <ToolButton on={ui.setupTool === 'terrain'} off={blocked} title={t('地形：点击瓦片的连接，或框选区域套用排法')} onClick={() => set('terrain')}>
                    <TerrainIcon />
                </ToolButton>
                <ToolButton on={ui.setupTool === 'span'} off={blocked} title={t('合成大瓦片：框住几格合成一块，或者按宽高一块块切开  G')} onClick={() => set('span')}>
                    <SpanIcon />
                </ToolButton>
                <div className="p2-sep" />
                {hand}
            </div>
        );
    }
    if (ui.markers) {
        return (
            <div className="p2-tools">
                <ToolButton on={ui.markTool === 'pick'} title={t('选择、移动  V')} onClick={() => setUi(spriteId, {markTool: 'pick'})}>
                    <LuMousePointer2 size={18} />
                </ToolButton>
                <ToolButton on={ui.markTool === 'place'} off={blocked} title={t('放置标记：单击为点，拖动为区域  B')}
                    onClick={() => setUi(spriteId, {markTool: 'place'})}><LuMapPin size={18} /></ToolButton>
                {hand}
                <div className="p2-sep" />
                {toggles}
            </div>
        );
    }
    return (
        <div className="p2-tools">
            <ToolButton on={ui.tool === 'brush'} off={blocked} title={t('画笔  B')} onClick={() => pick('brush')}>
                {paintIcons.brush}
            </ToolButton>
            <ToolButton on={ui.tool === 'rect'} off={blocked} title={t('矩形  R')} onClick={() => pick('rect')}>
                {paintIcons.rect}
            </ToolButton>
            <ToolButton on={ui.tool === 'bucket'} off={blocked} title={t('油漆桶  G')} onClick={() => pick('bucket')}>
                {paintIcons.fill}
            </ToolButton>
            <ToolButton on={ui.tool === 'eraser'} off={blocked} title={t('橡皮  E')} onClick={() => pick('eraser')}>
                {paintIcons.eraser}
            </ToolButton>
            <div className="p2-sep" />
            <ToolButton on={ui.tool === 'pixel'} off={Boolean(noPixels)} title={noPixels || t('画像素：改瓦片图，用到这块瓦片的地方一起变  P')}
                onClick={() => pick('pixel')}>
                {paintIcons.pencil}
            </ToolButton>
            <div className="p2-sep" />
            <ToolButton on={ui.tool === 'picker'} title={t('吸管  I')} onClick={() => pick('picker')}>
                {paintIcons.eyedropper}
            </ToolButton>
            <ToolButton on={ui.tool === 'select'} title={t('选区  V')} onClick={() => pick('select')}>
                {paintIcons.marquee}
            </ToolButton>
            {hand}
            <div className="p2-sep" />
            {toggles}
        </div>
    );
};

const CtxButton: React.FC<{
    on?: boolean;
    title?: string;
    disabled?: boolean;
    onClick: () => void;
    children: React.ReactNode;
}> = ({on, title, disabled, onClick, children}) => (
    <button
        type="button"
        className={`p2-ctx-button${on ? ' is-on' : ''}`}
        title={title}
        disabled={disabled}
        aria-pressed={on}
        onClick={onClick}
    >{children}</button>
);

/** 翻转、旋转那三颗：画笔和矩形都有。 */
const FlipButtons: React.FC<{spriteId: string; session: Session}> = ({spriteId, session}) => (
    <>
        <CtxButton on={Boolean(session.flip & 1)} title={t('水平翻转  X')}
            onClick={() => update(spriteId, {flip: session.flip ^ 1})}><LuFlipHorizontal2 size={14} /></CtxButton>
        <CtxButton on={Boolean(session.flip & 2)} title={t('垂直翻转  Y')}
            onClick={() => update(spriteId, {flip: session.flip ^ 2})}><LuFlipVertical2 size={14} /></CtxButton>
        <CtxButton on={Boolean(session.flip & 4)} title={t('转 90°  Z')}
            onClick={() => update(spriteId, {flip: rotated(session.flip)})}><LuRotateCw size={14} /></CtxButton>
    </>
);

interface OptionsProps {
    spriteId: string;
    target: Any;
    store: TilemapStore;
    map: Tilemap;
    session: Session;
    ui: Ui;
    readOnly: boolean;
    tileset: Tileset | null;
    /** 瓦片集设置里摆的那种地形。 */
    setupTerrain: Terrain | null;
    /** 选区的几个动作，由外壳给（要用到当前图层）。 */
    selection: {
        lift: () => void;
        save: () => void;
        flip: (axis: 'h' | 'v') => void;
        clear: () => void;
        canEdit: boolean;
    };
}

/** 选项条：手上这把工具此刻能调的几样。没有可调的就不画。 */
export const ToolOptions: React.FC<OptionsProps> = (
    {spriteId, target, store, map, session, ui, readOnly, tileset, setupTerrain, selection}
) => {
    if (readOnly) {
        return null;
    }
    let groups: React.ReactNode[] = [];
    if (ui.setup) {
        if (ui.setupTool === 'collide') {
            const common = SHAPE_LIST.slice(0, 5);
            const others = SHAPE_LIST.slice(5);
            const shape = ui.setupShape || 'full';
            const showAll = others.some(def => def.name === shape);
            groups = [
                <div className="p2-ctx-group" key="kind">
                    <span className="tme-ctx-label">{t('碰撞')}</span>
                    <Segmented<Collide>
                        value={ui.setupCollide}
                        options={[
                            {value: 'none', label: t('不挡')},
                            {value: 'solid', label: t('实心')},
                            {value: 'platform', label: t('平台'), title: t('仅阻挡从上方落下的对象')}
                        ]}
                        onChange={setupCollide => setUi(spriteId, {setupCollide})}
                    />
                </div>,
                ui.setupCollide === 'solid' ? (
                    <div className="p2-ctx-group" key="shape">
                        {(showAll ? SHAPE_LIST : common).map(def => (
                            <button
                                key={def.name}
                                type="button"
                                className={`tme-shape${shape === def.name ? ' is-on' : ''}`}
                                title={t(def.label)}
                                onClick={() => setUi(spriteId, {setupShape: def.name === 'full' ? '' : def.name})}
                            ><ShapeIcon name={def.name} /></button>
                        ))}
                        {showAll ? null : (
                            <CtxButton title={t('其他形状')} onClick={() => setUi(spriteId, {setupShape: others[0].name})}>
                                {t('更多')}
                            </CtxButton>
                        )}
                    </div>
                ) : null
            ];
        } else if (ui.setupTool === 'property') {
            groups = [
                <div className="p2-ctx-group" key="property">
                    <label className="tme-ctx-label">{t('属性名')}
                        <input className="tme-prop-input" placeholder={t('例如：材质')} value={ui.propertyName}
                            onChange={e => setUi(spriteId, {propertyName: e.target.value})} />
                    </label>
                    <label className="tme-ctx-label">{t('属性值')}
                        <input className="tme-prop-input" placeholder={t('例如：石头')} value={ui.propertyValue}
                            disabled={ui.propertyMode === 'erase'}
                            onChange={e => setUi(spriteId, {propertyValue: e.target.value})} />
                    </label>
                    <Segmented<Ui['propertyMode']> value={ui.propertyMode}
                        options={[{value: 'write', label: t('写入')}, {value: 'erase', label: t('擦除')}]}
                        onChange={propertyMode => setUi(spriteId, {propertyMode})} />
                </div>
            ];
        } else if (ui.setupTool === 'tag') {
            groups = [
                <div className="p2-ctx-group" key="tags">
                    <span className="tme-ctx-label">{t('标签')}</span>
                    <TagChips
                        spriteId={spriteId} target={target} store={store} counts
                        isOn={i => ui.setupTag === i}
                        onPick={i => setUi(spriteId, {setupTag: i})}
                        onAdded={i => setUi(spriteId, {setupTag: i})}
                        // 删掉的在手上这枚前面：手上这枚的下标往前挪一位
                        onRemoved={i => setUi(spriteId, {setupTag: Math.max(0, ui.setupTag > i ? ui.setupTag - 1 : ui.setupTag)})}
                    />
                </div>
            ];
        } else if (ui.setupTool === 'terrain') {
            groups = [
                <div className="p2-ctx-group" key="terrain">
                    {setupTerrain ? (
                        <>
                            <span className="tme-ctx-label">{setupTerrain.name}</span>
                            <CtxButton
                                on={ui.setupTerrainPick === null}
                                title={t('点击瓦片的边和角：该边与此地形相连。点击中央可加入或移除该瓦片；可拖动连续绘制')}
                                onClick={() => setUi(spriteId, {setupTerrainPick: null})}
                            >{t('点连接')}</CtxButton>
                            <CtxButton
                                on={ui.setupTerrainPick === 'region'}
                                title={t('在图上框选此地形的整个区域，将按大小识别排法并一次性填入')}
                                onClick={() => setUi(spriteId, {setupTerrainPick: 'region'})}
                            >{t('框一片')}</CtxButton>
                            <span className="p2-ctx-hint">{
                                ui.setupTerrainPick === 'region' ? t('拖出一个框，框住这种地形的所有瓦片') :
                                    ui.setupTerrainPick ? t('点击一块瓦片，将排法的左上角放置于此。Esc 取消') :
                                        t('点击瓦片的边和角；按住 Shift 点击为「视为此地形」')
                            }</span>
                        </>
                    ) : <span className="p2-ctx-hint">{t('请先在左侧选择地形，或添加一种')}</span>}
                </div>,
                setupTerrain && setupTerrain.mode !== 'corner' ? (
                    <div className="p2-ctx-group" key="join">
                        <CtxButton
                            on={ui.setupJoin}
                            title={t('开启后，点击的瓦片视为此地形：相邻瓦片不朝它绘制边（斜坡接地面）。也可按住 Shift 点击')}
                            onClick={() => setUi(spriteId, {setupJoin: !ui.setupJoin})}
                        >{t('视为此地形')}</CtxButton>
                    </div>
                ) : null
            ];
        } else if (ui.setupTool === 'span') {
            groups = [
                <div className="p2-ctx-group" key="mode">
                    <Segmented<'whole' | 'each'>
                        value={ui.setupSpanMode}
                        options={[
                            {value: 'whole', label: t('合成一块'), title: t('框住的几格合成一块大瓦片')},
                            {value: 'each', label: t('按大小切'), title: t('框住的一整片按宽高切开，每一块都成一块大瓦片')}
                        ]}
                        onChange={setupSpanMode => setUi(spriteId, {setupSpanMode})}
                    />
                </div>,
                ui.setupSpanMode === 'each' ? (
                    <div className="p2-ctx-group" key="size">
                        <span className="tme-ctx-label">{t('每块')}</span>
                        <NumberField value={ui.setupSpanW} label={t('宽')} min={1} max={64}
                            onChange={w => setUi(spriteId, {setupSpanW: Math.max(1, Math.round(w))})} />
                        <NumberField value={ui.setupSpanH} label={t('高')} min={1} max={64}
                            onChange={h => setUi(spriteId, {setupSpanH: Math.max(1, Math.round(h))})} />
                    </div>
                ) : null,
                <div className="p2-ctx-group" key="hint">
                    <span className="p2-ctx-hint">{ui.setupSpanMode === 'whole' ?
                        t('在图上拖一个框。只框一格是拆回一格') :
                        t('在图上拖一个框，框里放得下的地方都切成这么大的一块')}</span>
                </div>
            ];
        }
    } else if (ui.markers) {
        groups = [];
    } else if (ui.tool === 'brush' && (ui.content === 'tiles' || ui.content === 'pattern')) {
        groups = [
            <div className="p2-ctx-group" key="flip"><FlipButtons spriteId={spriteId} session={session} /></div>,
            <div className="p2-ctx-group" key="random">
                <CtxButton
                    on={session.random}
                    title={t('选择多个瓦片时，每格随机取其一')}
                    onClick={() => update(spriteId, {random: !session.random})}
                ><LuDices size={14} />{t('随机')}</CtxButton>
            </div>
        ];
    } else if (ui.tool === 'pixel') {
        const ink = (pixelColour: string): void => setUi(spriteId, {pixelColour, pixelErase: false});
        groups = [
            <div className="p2-ctx-group" key="mode">
                <Segmented<'draw' | 'erase'>
                    value={ui.pixelErase ? 'erase' : 'draw'}
                    options={[{value: 'draw', label: t('画')}, {value: 'erase', label: t('擦')}]}
                    onChange={value => setUi(spriteId, {pixelErase: value === 'erase'})}
                />
            </div>,
            <div className="p2-ctx-group tme-pen-size" key="size">
                <NumberField value={ui.pixelSize} label={t('粗细')} min={1} max={8} title={t('1 到 8 像素')}
                    onChange={n => setUi(spriteId, {pixelSize: Math.max(1, Math.min(8, Math.round(n)))})} />
            </div>,
            <div className="p2-ctx-group" key="colour">
                <ColourSwatch value={ui.pixelColour} title={t('颜色。在地图上按住 Alt 点击或右键点击可取色')} onChange={ink} />
                <div className="tme-inks">
                    {coloursOf(tileset).map(colour => (
                        <button key={colour} type="button" className={!ui.pixelErase && colour === ui.pixelColour ? 'is-on' : ''}
                            style={{background: colour}} title={colour} aria-label={colour} onClick={() => ink(colour)} />
                    ))}
                </div>
            </div>
        ];
    } else if (ui.tool === 'rect') {
        groups = [
            <div className="p2-ctx-group" key="mode">
                <Segmented
                    value={ui.rectMode}
                    options={[
                        {value: 'fill', label: t('填满')},
                        {value: 'outline', label: t('仅边缘'), title: t('按住 Shift 临时切换')},
                        {value: 'line', label: t('直线')}
                    ]}
                    onChange={rectMode => setUi(spriteId, {rectMode})}
                />
            </div>,
            ui.content === 'tiles' || ui.content === 'pattern' ? (
                <div className="p2-ctx-group" key="flip"><FlipButtons spriteId={spriteId} session={session} /></div>
            ) : null
        ];
    } else if (ui.tool === 'bucket') {
        groups = [
            <div className="p2-ctx-group" key="mode">
                <Segmented
                    value={ui.bucketAll ? 'all' : 'near'}
                    options={[
                        {value: 'near', label: t('相连')},
                        {value: 'all', label: t('整层同一种'), title: t('按住 Shift 临时切换')}
                    ]}
                    onChange={value => setUi(spriteId, {bucketAll: value === 'all'})}
                />
            </div>
        ];
    } else if (ui.tool === 'select' && session.selection) {
        const sel = session.selection;
        groups = [
            <div className="p2-ctx-group" key="size">
                <span className="p2-ctx-hint">{t('{w} × {h} 格', {w: sel.c1 - sel.c0 + 1, h: sel.r1 - sel.r0 + 1})}</span>
            </div>,
            <div className="p2-ctx-group" key="actions">
                <CtxButton title={t('用作印章  Ctrl+C')} onClick={selection.lift}>{t('用作印章')}</CtxButton>
                <CtxButton onClick={selection.save}>{t('保存为图案')}</CtxButton>
                <CtxButton title={t('水平翻转')} disabled={!selection.canEdit || !isFlat(map)}
                    onClick={() => selection.flip('h')}><LuFlipHorizontal2 size={14} /></CtxButton>
                <CtxButton title={t('垂直翻转')} disabled={!selection.canEdit || !isFlat(map)}
                    onClick={() => selection.flip('v')}><LuFlipVertical2 size={14} /></CtxButton>
                <CtxButton title={t('清空  Delete')} disabled={!selection.canEdit} onClick={selection.clear}>
                    <LuTrash2 size={14} />{t('清空')}
                </CtxButton>
            </div>
        ];
    }
    const shown = groups.filter(Boolean);
    return shown.length ? <div className="p2-nodebar p2-ctx">{shown}</div> : null;
};

/** 右上：撤销 重做 │ − 百分比 ＋ │ 看整张。 */
export const Hud: React.FC<{
    spriteId: string;
    target: Any;
    session: Session;
    readOnly: boolean;
    /** 瓦片集设置里缩放的是瓦片图，不是地图：缩放钮改的是它（没有「看整张地图」）。 */
    sheet?: {zoom: number; set: (zoom: number) => void};
    onFit: () => void;
}> = ({spriteId, target, session, readOnly, sheet, onFit}) => {
    const zoom = sheet ? sheet.zoom : session.zoom || 1;
    const zoomBy = (k: number): void => (sheet ? sheet.set(zoom * k) :
        update(spriteId, {zoom: Math.max(0.02, Math.min(24, zoom * k))}));
    return (
        <div className="p2-hud">
            <div className="p2-zoom">
                <button type="button" title={t('撤销  Ctrl+Z')} disabled={readOnly || session.undo.length === 0}
                    onClick={() => undo(spriteId, target)}><LuUndo2 size={17} /></button>
                <button type="button" title={t('重做  Ctrl+Shift+Z')} disabled={readOnly || session.redo.length === 0}
                    onClick={() => redo(spriteId, target)}><LuRedo2 size={17} /></button>
                <div className="p2-sep" />
                <button type="button" title={sheet ? t('缩小  Ctrl+滚轮') : t('缩小')} onClick={() => zoomBy(1 / 1.25)}><LuMinus size={17} /></button>
                <button type="button" className="p2-zoom-pct" title={sheet ? t('回到进来时的大小  1') : t('实际大小')}
                    onClick={() => (sheet ? sheet.set(1) : update(spriteId, {zoom: 1}))}>
                    {sheet || session.zoom ? `${Math.round(zoom * 100)}%` : ''}
                </button>
                <button type="button" title={sheet ? t('放大  Ctrl+滚轮') : t('放大')} onClick={() => zoomBy(1.25)}><LuPlus size={17} /></button>
                {sheet ? null : (
                    <>
                        <div className="p2-sep" />
                        <button type="button" title={t('查看整张地图  1')} onClick={onFit}><LuMaximize size={17} /></button>
                    </>
                )}
            </div>
        </div>
    );
};
