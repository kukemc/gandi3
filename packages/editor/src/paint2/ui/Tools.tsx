import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useCanvasTheme, useRulers, useSnapping, useStageFrame} from './canvasPrefs';
import {ColourPicker} from '@/ui/ColourPicker';
import {icons} from './icons';

/**
 * 工具条。
 *
 * 图标一律是 icons.tsx 那一套，不用字符 —— 一个绘图编辑器的工具条是它给人的第一
 * 印象，而 emoji 在不同系统上是不同的画。
 *
 * 分四段：选择 | 画（钢笔、画笔、橡皮）| 图形和对象 | 颜色（取色、油漆桶、当前颜色），
 * 最后隔开一段画布的显示开关。每段之间一道发丝线，段内不再画线。
 */

export type ToolId =
    | 'select'
    | 'node'
    | 'pen'
    /* 铅笔并进了画笔，是它的一种笔型；这个名字只留给 N 键和存下来的状态，见 useEditor 的 setTool。 */
    | 'pencil'
    /* 画笔：几种笔型（铅笔、毛笔、马克笔、色块），见 brushes.ts。 */
    | 'brush'
    /* 橡皮：擦掉图形上经过的地方。 */
    | 'eraser'
    | 'rect'
    | 'ellipse'
    | 'line'
    | 'text'
    | 'polygon'
    | 'star'
    | 'eyedropper'
    /* 油漆桶：点一个图形，把当前颜色（或选项条里选的渐变，见 PaintBar 的 BucketBar）倒进点到的那一层。 */
    | 'fill'
    /* 拉出一块空白位图，松手就进像素模式。 */
    | 'bitmap'
    /* 不是工具，是一个动作：选文件、落一张位图、直接进像素模式（GIF 动图落成会动的组件）。见 CostumeEditor。 */
    | 'image'
    /* 同上：选一段视频（mp4 / webm），落成一个会动的组件。 */
    | 'video';
import {comboFor, readable} from '@/ui/keymap';
import {t as i18nT, tm} from '@/i18n';
import {useSettings} from '@/settings';

interface Tool {
    id: ToolId;
    name: string;
    key: string;
    icon: React.ReactNode;
    /** 还没做的工具照常显示，但点不动 —— 点了没反应比灰着更让人困惑。 */
    soon?: boolean;
}

/**
 * 工具栏上写的那个键位。
 *
 * 读设置里的表，不读工具定义里那个写死的 `key` —— 用户在设置里把工具键改掉之后，
 * 工具栏上还写着出厂那个字母就是在骗人。
 *
 * 清空了这一条就返回空串：`readable('')` 给的是「未设置」，那是设置页里要说的话，
 * 工具提示上写「取色 未设置」不如什么都不写。
 */
const toolKey = (id: string): string => {
    const combo = comboFor(`paint.vec.${id}`);
    return combo ? readable(combo) : '';
};

/** 工具按钮上的提示：名字加键位。选项条里那排形状（PaintBar 的 ShapeBar）写的是同一句。 */
export const toolTitle = (id: ToolId): string => {
    const tool = TOOLS.find(each => each.id === id);
    return tool ? `${i18nT(tool.name)}  ${toolKey(id)}` : '';
};

export const TOOLS: Tool[] = [
    {id: 'select', name: tm('选择'), key: 'V', icon: icons.select},
    {id: 'node', name: tm('节点'), key: 'A', icon: icons.node},
    {id: 'pen', name: tm('钢笔'), key: 'P', icon: icons.pen},
    // 画笔、橡皮、油漆桶、取色跟位图模式竖栏里那几颗是同一幅图（见 icons.tsx）。
    {id: 'brush', name: tm('画笔', '工具'), key: 'B', icon: icons.brush},
    {id: 'eraser', name: tm('橡皮'), key: 'E', icon: icons.eraser},
    {id: 'rect', name: tm('矩形'), key: 'R', icon: icons.rect},
    {id: 'ellipse', name: tm('椭圆'), key: 'O', icon: icons.ellipse},
    {id: 'line', name: tm('直线'), key: 'L', icon: icons.line},
    {id: 'polygon', name: tm('多边形'), key: 'Y', icon: icons.polygon},
    {id: 'star', name: tm('星形'), key: 'K', icon: icons.star},
    {id: 'bitmap', name: tm('位图'), key: 'M', icon: icons.bitmap},
    {id: 'text', name: tm('文字'), key: 'T', icon: icons.text},
    {id: 'image', name: tm('导入图片'), key: '', icon: icons.image},
    {id: 'video', name: tm('导入视频'), key: '', icon: icons.video},
    {id: 'eyedropper', name: tm('取色'), key: 'I', icon: icons.eyedropper},
    {id: 'fill', name: tm('油漆桶'), key: 'G', icon: icons.fill}
];

/**
 * 工具分组。
 *
 * 一条摆着十来个按钮的工具条，找一个工具要靠认图标；分组之后每组只露一个 ——
 * 上次用过的那个 —— 剩下的收在小三角里。这是 Figma、Illustrator、Sketch 共同
 * 的做法，也是工具越加越多之后唯一不会失控的排布。
 */
/**
 * 图形这一组不带小三角：换形状在底下的选项条里（PaintBar 的 ShapeBar），几种形状直接排开，
 * 跟画笔换笔型是同一个做法。工具条上照旧只露上次用过的那一个。
 */
export const SHAPE_TOOLS: ToolId[] = ['rect', 'ellipse', 'polygon', 'star', 'line'];

const GROUPS: ToolId[][] = [
    ['select'],
    ['node'],
    ['pen'],
    ['brush'],
    ['eraser'],
    SHAPE_TOOLS,
    ['bitmap', 'text', 'image', 'video'],
    ['eyedropper'],
    ['fill']
];

/**
 * 跟前一组之间不画分隔线的组 —— 分隔线只画在四段之间（见文件头）。
 *
 * 取色、油漆桶和后面那块当前颜色是同一件事：吸一个颜色、看一眼、倒进去。钢笔、画笔、
 * 橡皮都是「画」；图形和位图文字都是往画布上放一个东西。画笔、橡皮、油漆桶
 * 露在外面而不收进一组，是因为总是连着用 —— 收进小三角的那个，很多人根本不会去找。
 * 以前几乎每组之间都有一道线，一条工具条上七八道竖线，比图标还显眼。
 */
const JOINED: ToolId[] = ['node', 'brush', 'eraser', 'bitmap', 'fill'];

const byId = (id: ToolId): Tool =>
    TOOLS.find(t => t.id === id) as Tool;

const Group: React.FC<{
    ids: ToolId[];
    value: ToolId;
    compact?: boolean;
    onChange: (tool: ToolId) => void;
}> = ({ids, value, compact, onChange}) => {
    /*
     * 露在外面的是哪个。
     *
     * 组里有一个正在用就露它；否则露上次在这组里选过的。这样反复用同一个工具
     * 的时候，它一直在原地，不会因为中途用了别的组就跳回默认。
     */
    const [last, setLast] = useState<ToolId>(ids[0]);
    const shown = ids.includes(value) ? value : last;
    const tool = byId(shown);
    const active = ids.includes(value);
    const more = ids.length > 1 && ids !== SHAPE_TOOLS;

    /*
     * 钉住展开。
     *
     * 悬停展开（写在 CSS 里）归设置里的「靠近自动展开」管，关掉之后就只剩这一条
     * 路了 —— 所以这一条不能也跟着关：点开的菜单一直摆着，点别处或 Esc 才收。
     */
    const [open, setOpen] = useState(false);
    const [hovered, setHovered] = useState(false);
    const hoverTimer = useRef<number | undefined>(undefined);
    const {hoverExpand} = useSettings();
    const wrap = useRef<HTMLDivElement | null>(null);
    const menu = useRef<HTMLDivElement | null>(null);
    /** 小三角，Esc 之后焦点要还回去 —— 键盘的人不能被丢回页面开头。 */
    const arrow = useRef<HTMLButtonElement | null>(null);
    /** 露在外面那颗工具按钮，选完之后焦点回到它身上。 */
    const button = useRef<HTMLButtonElement | null>(null);
    const portalDoc = compact ? wrap.current?.ownerDocument : undefined;
    const portalOpen = Boolean(portalDoc && (open || (hoverExpand && hovered)));

    const onHover = (e: React.PointerEvent): void => {
        if (e.pointerType === 'touch') return;
        window.clearTimeout(hoverTimer.current);
        setHovered(true);
    };
    const onLeave = (): void => {
        window.clearTimeout(hoverTimer.current);
        // Leave time to cross the gap between the button and the portaled menu.
        hoverTimer.current = window.setTimeout(() => setHovered(false), 180);
    };
    useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

    useLayoutEffect(() => {
        const host = portalDoc?.defaultView;
        const anchor = wrap.current;
        const popup = menu.current;
        if (!portalOpen || !host || !anchor || !popup) return;
        const place = (): void => {
            const {left, top, bottom} = anchor.getBoundingClientRect();
            const y = bottom + 6 + popup.offsetHeight <= host.innerHeight - 8
                ? bottom + 6 : top - popup.offsetHeight - 6;
            popup.style.left = `${Math.max(8, Math.min(left, host.innerWidth - popup.offsetWidth - 8))}px`;
            popup.style.top = `${Math.max(8, y)}px`;
        };
        place();
        host.addEventListener('resize', place);
        host.addEventListener('scroll', place, true);
        return () => {
            host.removeEventListener('resize', place);
            host.removeEventListener('scroll', place, true);
        };
    }, [portalDoc, portalOpen]);

    /*
     * 开着的时候盯住外面那一下。
     *
     * 用 pointerdown 的捕获阶段而不是 click：画布上的手势是在 pointerdown 就起来
     * 的，等到 click 菜单还盖着，那一笔会画在菜单底下。
     */
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const doc = wrap.current?.ownerDocument;
        const onDown = (e: PointerEvent): void => {
            const target = e.target as Node;
            if (!wrap.current?.contains(target) && !menu.current?.contains(target)) {
                setOpen(false);
                setHovered(false);
            }
        };
        doc?.addEventListener('pointerdown', onDown, true);
        return () => doc?.removeEventListener('pointerdown', onDown, true);
    }, [open]);

    /** 菜单里的项，键盘要在它们之间走。 */
    const items = (): HTMLButtonElement[] =>
        Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);

    /**
     * 展开并把焦点交给菜单。
     *
     * 落在当前选中的那一项上而不是第一项：从键盘展开的人多半想换成邻近的那个，
     * 从自己现在的位置开始按方向键最短。
     */
    const openByKey = (): void => {
        setOpen(true);
        window.requestAnimationFrame(() => {
            const list = items();
            const at = ids.indexOf(value);
            (list[at >= 0 ? at : 0] ?? list[0])?.focus();
        });
    };

    const close = (toArrow: boolean): void => {
        setOpen(false);
        setHovered(false);
        if (toArrow) {
            arrow.current?.focus();
        }
    };

    const choose = (id: ToolId): void => {
        // 「导入图片」「导入视频」是一次性的动作，不是要留在外面的工具。
        if (id !== 'image' && id !== 'video') {
            setLast(id);
        }
        onChange(id);
        /*
         * 从菜单里选完，焦点落回工具按钮上。
         *
         * 菜单一收，刚才那一项就从版面上没了，焦点会掉回 <body> —— 键盘的人再按
         * Tab 得从整页开头重新走一遍。落到这颗按钮上：它正是刚选中的那个工具。
         */
        if (menu.current?.contains(menu.current.ownerDocument.activeElement)) {
            button.current?.focus();
        }
        setOpen(false);
        setHovered(false);
    };

    /*
     * 菜单里的键盘，照 ui/ContextMenu.tsx 那一套：上下首尾相接，Home / End 跳两头，
     * Esc 收起，Enter / 空格交给按钮自己的 click。
     *
     * 事件不往上冒 —— 工具条外面还有一层管方向键的（画布上方向键是挪选中的图形），
     * 在菜单里按方向键不该把画布上的东西也挪一格。
     */
    const onMenuKey = (e: React.KeyboardEvent): void => {
        const list = items();
        if (!list.length) {
            return;
        }
        const now = list.indexOf(menu.current?.ownerDocument.activeElement as HTMLButtonElement);
        let next: number;
        switch (e.key) {
        case 'ArrowDown':
            next = now < 0 ? 0 : (now + 1) % list.length;
            break;
        case 'ArrowUp':
            next = now < 0 ? list.length - 1 : ((now - 1) + list.length) % list.length;
            break;
        case 'Home':
            next = 0;
            break;
        case 'End':
            next = list.length - 1;
            break;
        case 'Escape':
            e.preventDefault();
            e.stopPropagation();
            close(true);
            return;
        default:
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        list[next].focus();
    };

    const toolMenu = more ? (
        <div
            className={`p2-tool-menu${compact ? ' is-portaled' : ''}`}
            role="menu"
            ref={menu}
            onKeyDown={onMenuKey}
            onPointerEnter={compact ? onHover : undefined}
            onPointerLeave={compact ? onLeave : undefined}
        >
            {ids.map(id => {
                const each = byId(id);
                return (
                    <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={value === id}
                        className={value === id ? 'is-on' : ''}
                        onClick={() => choose(id)}
                    >
                        <span className="p2-tool-menu-icon">{each.icon}</span>
                        <span className="p2-tool-menu-name">{i18nT(each.name)}</span>
                        <span className="p2-tool-menu-key">{toolKey(each.id)}</span>
                    </button>
                );
            })}
        </div>
    ) : null;

    return (
        <div
            className={`p2-group-tool${more ? ' has-more' : ''}${open ? ' is-open' : ''}`}
            ref={wrap}
            onPointerEnter={compact && more ? onHover : undefined}
            onPointerLeave={compact && more ? onLeave : undefined}
            // 悬停时菜单从下面展开，提示放上面，别把菜单盖住；见 ui/instantTips
            data-tip-side={more ? 'top' : undefined}
        >
            <button
                type="button"
                ref={button}
                className={`p2-tool${active ? ' is-on' : ''}`}
                /* 提示里不提小三角：它自己带一句，指过去就看见了。 */
                title={toolTitle(tool.id)}
                aria-pressed={active}
                onClick={() => choose(shown)}
                /*
                 * 下箭头展开，但回车 / 空格不 —— 它们在这颗按钮上已经有意思了，
                 * 就是「选中露在外面的这个工具」，抢过来键盘就选不了工具了。想用
                 * 回车展开的话，Tab 一下就到旁边那颗小三角上。
                 */
                onKeyDown={more ? e => {
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        e.stopPropagation();
                        openByKey();
                    }
                } : undefined}
            >{tool.icon}</button>
            {more ? (
                <>
                    <button
                        type="button"
                        ref={arrow}
                        className="p2-tool-more"
                        title={i18nT('此组另有 {p} 个工具', {p: ids.length - 1})}
                        aria-label={i18nT('展开{name}所在的工具组', {name: i18nT(tool.name)})}
                        aria-haspopup="menu"
                        aria-expanded={open || portalOpen}
                        onClick={() => (open ? close(true) : setOpen(true))}
                        /*
                         * 回车 / 空格 / 下箭头都是展开，而且展开之后焦点直接进菜单 ——
                         * 键盘的人按一下就该站在菜单里，不用再按一次方向键。
                         *
                         * 回车和空格本来会由浏览器补一次 click（就是上面那个 onClick），
                         * 所以这里 preventDefault，不然一开一关等于没按。
                         */
                        onKeyDown={e => {
                            if (e.key !== 'ArrowDown' && e.key !== 'Enter' && e.key !== ' ' &&
                                !(e.key === 'Escape' && open)) {
                                return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.key === 'Escape' || open) {
                                // 焦点还在小三角上时按 Esc：菜单的那份键盘收不到，这里收。
                                close(false);
                                return;
                            }
                            openByKey();
                        }}
                    ><span className="p2-tool-more-mark" aria-hidden="true" /></button>
                    {compact ? portalOpen && portalDoc && createPortal(toolMenu, portalDoc.body) : toolMenu}
                </>
            ) : null}
        </div>
    );
};

/**
 * 画布自己的显示开关：亮/暗底色、舞台边界、标尺、捕捉。
 *
 * 和工具放在同一条上，因为它们改的都是"眼前这块画布"，而不是作品里的任何东
 * 西 —— 底色、边框、标尺、吸不吸附，一样都不会被存进造型。
 */
export const CanvasView: React.FC<{
    /**
     * 像素模式下不画捕捉那颗。
     *
     * 像素的每一笔本来就落在格子上（见 model/raster 的 squareDab），没有任何一处
     * 像素手势走捕捉 —— 留着一颗点了不算数的按钮，比没有更糟。
     */
    pixel?: boolean;
}> = ({pixel}) => {
    const {theme, toggle: flip} = useCanvasTheme();
    const {shown, toggle: toggleStage} = useStageFrame();
    const {on: rulers, toggle: toggleRulers} = useRulers();
    const {on: snap, toggle: toggleSnap} = useSnapping();
    const {paintShowBoardToggle} = useSettings();

    return (
        <>
            {paintShowBoardToggle ? (
                <button
                    type="button"
                    className="p2-tool p2-toggle"
                    title={i18nT('画布底色：{mode}', {mode: theme === 'dark'
                        ? i18nT('深色（点击切换为浅色）')
                        : i18nT('浅色（点击切换为深色）')})}
                    onClick={flip}
                >{theme === 'dark' ? icons.moon : icons.sun}</button>
            ) : null}
            <button
                type="button"
                className={`p2-tool p2-toggle${shown ? ' is-on' : ''}`}
                title={i18nT('显示舞台边界')}
                aria-pressed={shown}
                onClick={toggleStage}
            >{icons.stage}</button>
            <button
                type="button"
                className={`p2-tool p2-toggle${rulers ? ' is-on' : ''}`}
                title={i18nT('显示标尺（舞台坐标，中心为 0,0）')}
                aria-pressed={rulers}
                onClick={toggleRulers}
            >{icons.rulers}</button>
            {pixel ? null : (
                <button
                    type="button"
                    className={`p2-tool p2-toggle${snap ? ' is-on' : ''}`}
                    title={i18nT('对齐捕捉：吸到网格、别的图形的边与中心、舞台边界\n') +
                        i18nT('移动和绘制形状时按住 Alt 可临时关闭；缩放时按住 Ctrl（Alt 用于以中心缩放）')}
                    aria-pressed={snap}
                    onClick={toggleSnap}
                >{icons.snap}</button>
            )}
        </>
    );
};

/**
 * 当前颜色。
 *
 * 新画的图形、油漆桶用的都是它，取色取到的也落在这里 —— 没有这一块的时候，吸完
 * 一个颜色，只能画一笔才知道手上拿的是什么。
 *
 * 点开是跟属性栏同一个拾色器。选着图形时改的也是选中的图形（#596，跟 Gandi 2 一样）；
 * 选中一个图形时这里会换成它的颜色（#595），见 useEditor 的 setCurrentColour。
 */
export const CurrentColour: React.FC<{
    value: string;
    onChange: (colour: string) => void;
}> = ({value, onChange}) => {
    const [at, setAt] = useState<DOMRect | null>(null);
    const chip = useRef<HTMLButtonElement | null>(null);
    /*
     * 拾色器开着时再点这一块是收起。
     *
     * 拾色器在 pointerdown 时就把「点在外面」当成关闭，这一下的 click 到的时候它已经关
     * 了 —— 不拦着的话 click 又把它打开，看起来像点了没反应。
     */
    const closedAt = useRef(0);
    return (
        <>
            <button
                type="button"
                ref={chip}
                className={`p2-tool p2-current${at ? ' is-open' : ''}`}
                title={i18nT('当前颜色')}
                aria-label={i18nT('当前颜色')}
                onClick={() => {
                    if (performance.now() - closedAt.current < 400) {
                        return;
                    }
                    setAt(at ? null : chip.current?.getBoundingClientRect() ?? null);
                }}
            >
                <span className="p2-current-chip">
                    <span style={{background: value}} />
                </span>
            </button>
            {at ? (
                <ColourPicker
                    value={value}
                    onChange={onChange}
                    anchor={at}
                    onClose={() => {
                        closedAt.current = performance.now();
                        setAt(null);
                    }}
                />
            ) : null}
        </>
    );
};

const Tools: React.FC<{
    value: ToolId;
    compact?: boolean;
    onChange: (tool: ToolId) => void;
    /** 当前颜色那一块，跟在油漆桶后面。 */
    colour?: React.ReactNode;
    children?: React.ReactNode;
}> = ({value, compact, onChange, colour, children}) => (
    <div className="p2-tools">
        {GROUPS.map((ids, i) => (
            <React.Fragment key={ids[0]}>
                {i > 0 && !JOINED.includes(ids[0]) ? <div className="p2-sep" /> : null}
                <Group ids={ids} value={value} compact={compact} onChange={onChange} />
            </React.Fragment>
        ))}
        {colour}
        <div className="p2-sep" />
        <CanvasView />
        {children}
    </div>
);

export default Tools;
