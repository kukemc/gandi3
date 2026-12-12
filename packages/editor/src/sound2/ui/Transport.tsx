/*
 * 顶栏走带条 —— 浮在画布上那条 40px 高的岛（UI-SPEC §3）。
 *
 * 第一版这里堆成了四行、一百七十像素高的表单，所以这一版只有一条铁律：**一行**。
 * 宽度不够时不换行、不长第二行，而是从右往左**整组整组**地收进 `⋯`：先收乐谱
 * 参数，再收撤销，最后收开关。走带键和读数永远在外面 —— 它们是这条上唯一
 * "闭着眼也要能按到"的东西。
 *
 * 收几档由 `ResizeObserver` 量出来，外加一条硬上限：默认露在外面的可点控件
 * 不许超过 `MAX_CONTROLS` 个（UI-SPEC §0）。宽度够也照收 —— 清爽不是靠塞得更
 * 紧，是靠同时露出来的东西更少。
 *
 * 这里不持有任何状态：播放与否、位置、乐谱全部由外面传进来。走带条只负责
 * "把它画出来"和"把用户的意思报回去"，因为真正的播放头来自
 * `audio/transport.ts` 的 `ctx().currentTime` 反推，走带条自己数帧一定会飘。
 *
 * 形态切换**不在这条上**：它是右上角单独一个浮岛（`.s2-float.is-shapes`），由
 * 外壳画。这里只把 `EditorShape` 和 `SHAPES` 导出去给外壳用。
 *
 * 空格键的全局快捷键挂在这里 —— 它是整个编辑器的空格键，不是某个视图的。
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {Beats, KeyChange, ScaleMode, Score, TransportState} from '../model/types';
import {formatPosition, formatSeconds} from '../model/time';
import {pitchClassName} from '../model/scale';
import {GRIDS} from '../model/quantize';
/* 这个文件里的 `Transport` 是走带条组件，走带本体只好改个名字进来。 */
import type {Transport as TransportHandle} from '../audio/transport';
import {Btn, NumInput, Row, Select, Sep} from './bits';
import type {IconName} from './icons';
import './css/transport.css';
import {t, tm} from '@/i18n';

/* ======================================================================
 * 形态
 * ==================================================================== */

/**
 * 四种形态（设计文档 D1）。
 *
 * 和 `DocKind` 不是一回事：一份 sample 文档有波形和频谱两张脸，形态是"现在
 * 看哪张脸"，文档类型是"它本质上是什么"。
 */
export type EditorShape = 'wave' | 'spectrum' | 'score' | 'plus' | 'instrument';

/**
 * 形态表。
 *
 * 走带条自己不画形态切换了（它搬去了右上角的浮岛），但这张表跟着 `EditorShape`
 * 走，外壳直接拿这一份，省得两边各写一份图标和文案、改一处忘一处。
 */
export const SHAPES: {value: EditorShape; label: string; icon: IconName}[] = [
    {value: 'wave', label: tm('波形'), icon: 'wave'},
    {value: 'spectrum', label: tm('频谱'), icon: 'spectrum'},
    {value: 'score', label: tm('编谱'), icon: 'notes'},
    {value: 'instrument', label: tm('音色'), icon: 'knob'}
];

/* ======================================================================
 * 拍号与调号的备选项
 * ==================================================================== */

/** 常见拍号。要别的自己去 ⚙ 里加变化拍号，顶栏只摆这几个（设计文档 §2.3 第三层）。 */
const METERS: {num: number; den: number}[] = [
    {num: 4, den: 4}, {num: 3, den: 4}, {num: 2, den: 4},
    {num: 6, den: 8}, {num: 5, den: 4}, {num: 7, den: 8}, {num: 12, den: 8}
];

const MODE_LABELS: Record<ScaleMode, string> = {
    major: tm('大调'),
    minor: tm('小调'),
    pentatonic: tm('五声'),
    blues: tm('蓝调'),
    dorian: tm('多利亚'),
    chromatic: tm('半音')
};

const MODES = Object.keys(MODE_LABELS) as ScaleMode[];

/* ======================================================================
 * 收起的档位
 * ==================================================================== */

/*
 * 一档一档地收。
 *
 * 顺序是固定的：越靠右、越少按的先走。走带键和读数不在任何一档里，它们永远在。
 * 写成一组常量而不是 enum —— `isolatedModules` 开着，const enum 在这套构建里
 * 是个坑，普通 enum 又会白白多出一份运行时对象。
 */
/** 全露。 */
const TIER_FULL = 0;
/** 乐谱参数进 `⋯`。 */
const TIER_NO_FIELDS = 1;
/** 撤销重做也进 `⋯`。 */
const TIER_NO_HISTORY = 2;
/** 开关也进 `⋯`，只剩走带 + 读数 + `⋯`。 */
const TIER_NO_TOGGLES = 3;

/** 默认露在外面的可点控件上限，见 UI-SPEC §0。数一遍，超了就往下收。 */
const MAX_CONTROLS = 10;

/**
 * 量可用宽度时要先扣掉的右边那一截。
 *
 * 右上角还站着形态浮岛（四个 32px 方钮）和右栏那条 40px 图标带，工具条不能长到
 * 它们底下去。这个数不精确也不会出 bug，只会早一档或者晚一档收起来。
 */
const RESERVE_PX = 220;

/** 回弹的滞回量：宽回去了也要多出这么些才展开，不然拖窗口边缘会来回抖。 */
const SLACK_PX = 16;

/* 没有文档时不许显示 `00:16.000` 那种假时长（UI-SPEC §8），画成一排横杠。 */
const BLANK_SECONDS = '--:--.---';
const BLANK_BARS = '--:--:---';

/**
 * 读数多久刷一次（毫秒）。
 *
 * **不是每帧。** 播放头要 60 Hz，一个毫秒读数不要 —— 一秒钟跳六十次的三位小数
 * 本来就看不清。而每改一次这段文字，浏览器就得把这一页重新排一次版；波形那层
 * 每帧都要读画布尺寸，那次排版于是变成**同步强制布局**，落在画播放头的那个回调
 * 里。实测（158 秒的曲子放 5 秒）：每帧刷是 305 次布局 / 主线程忙 1.21 秒，
 * 50 毫秒刷一次是 89 次 / 0.78 秒，肉眼看不出区别。
 */
const CLOCK_MS = 50;

/* ======================================================================
 * 组件
 * ==================================================================== */

export interface TransportProps {
    /**
     * 走带状态。
     *
     * 这里只读**低频的那几项**（在放没在放、多长、循环、节拍器）和静止时的位置
     * —— 外壳不再每帧把位置塞进来（见 `ui/playhead.ts`）。
     */
    state: TransportState;
    /**
     * 走带本体。给了就自己订阅，播放时把读数**直接写进 DOM**，不重渲染。
     *
     * 读数是这条工具栏上唯一跟着播放走的东西，为它整条工具栏（十几个按钮、
     * 三个下拉、一个溢出菜单）每秒重渲染几十次不划算：写一次文本节点就够，
     * React 一次都不用醒。
     */
    transport?: TransportHandle | null;
    /**
     * 手上有没有一份打开的文档。
     *
     * `false` 时读数画成横杠、走带键变灰 —— 空编辑器显示 `00:16.000` 是第一版
     * 被点名的那个假数字（UI-SPEC §8）。不给当 `true`，老的调用方不受影响。
     */
    hasDoc?: boolean;
    onPlay: () => void;
    onPause: () => void;
    onStop: () => void;
    /** 不给就不画录音键。 */
    onRecord?: () => void;
    onMetronome: (on: boolean) => void;
    onLoop: (on: boolean) => void;
    /**
     * 播放时画面跟不跟着播放头走。
     *
     * 不进 `TransportState` —— 走带不知道屏幕上有没有画面，这是"我喜欢怎么看"。
     * 值从 `ui/follow.ts` 来，那里也是编曲台和卷帘读它的地方。不给就不画这个键
     * （采样、音色那两页没有可以翻的页）。
     */
    follow?: boolean;
    onFollow?: (on: boolean) => void;
    /**
     * 当前乐谱。
     *
     * 给了就是在编一首曲子：读数按小节:拍:细分念，工具栏上多出 BPM / 拍号 /
     * 调号 / 量化那一组。不给（采样、音色）就一个都不画。
     */
    score?: Score | null;
    /** 改 BPM、拍号、调号时回报一份新的乐谱。不给就把这几个框变灰。 */
    onScoreChange?: (score: Score) => void;
    /** 量化格，单位拍。取值来自 `model/quantize.ts` 的 GRIDS。 */
    grid?: Beats;
    onGrid?: (grid: Beats) => void;
    canUndo?: boolean;
    canRedo?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
    /**
     * 视图自己的工具往这儿挂。
     *
     * 收到的是这条槽位的 DOM 节点，视图用 `createPortal` 把自己的工具画进来。
     * 走带条不需要知道那些工具是什么，视图也不用把内部状态（缩放、描图纸…）
     * 搬到外壳上 —— 上一版卷帘为此在正下方另起了一条浮动工具条，两条并排、
     * 「量化」还各有一个，看着就是两条栏在干同一件事。
     */
    toolsRef?: (host: HTMLDivElement | null) => void;
    /**
     * 塞进 ⋯ 菜单里的额外内容（音色库这类**全局但不常改**的设置）。
     *
     * 给了它就一定画得出 ⋯ 按钮 —— `hasMenu` 原本只在栏窄到装不下时才为真，
     * 宽屏上根本没有这个按钮，挂在里面的东西就永远找不到。
     */
    menuExtra?: React.ReactNode;
}

/**
 * 走带条。
 *
 * 位置显示跟着在放什么换算：采样是 `00:01.234 / 00:03.500`，乐曲是
 * `2:3:120 / 9:1:000`（小节:拍:细分）。两种格式都出自 `model/time.ts` ——
 * 这里一个字符串拼接都不要自己写，小节的算法在变拍号时很容易错。
 *
 * 什么都没打开时（`hasDoc` 为 false）读数是一排横杠，不是 `00:16.000`。
 */
export const Transport: React.FC<TransportProps> = ({
    state, transport, hasDoc = true, onPlay, onPause, onStop, onRecord,
    onMetronome, onLoop, follow, onFollow, score, onScoreChange, grid, onGrid,
    canUndo, canRedo, onUndo, onRedo, toolsRef, menuExtra
}) => {
    /*
     * 有没有乐谱就是"是不是在编谱"。
     *
     * 不看形态：`TransportState` 的位置单位是跟着**在放什么**走的（乐曲按拍、
     * 采样按秒），和你此刻在看哪张脸无关。从形态推单位的话，在音色形态下听一首
     * 乐曲，读数就会把拍数当秒念出来。
     */
    const scoring = !!score;
    const host = useRef<HTMLDivElement>(null);
    const [menu, setMenu] = useState(false);

    /*
     * 空格是整个编辑器的播放键，所以挂在 window 上而不是某个容器上。
     * 输入框里按空格是打空格，按钮上按空格是按那个按钮 —— 两种都得让开，
     * 不然用户在 BPM 框里输不进空格、或者播放键被按两次（浏览器一次、我们
     * 一次）互相抵消。
     */
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (e.code !== 'Space' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) {
                return;
            }
            const el = document.activeElement;
            if (el instanceof HTMLElement) {
                const tag = el.tagName;
                if (el.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' ||
                    tag === 'SELECT' || tag === 'BUTTON') {
                    return;
                }
            }
            if (!hasDoc) {
                return;
            }
            e.preventDefault();
            if (state.playing) {
                onPause();
            } else {
                onPlay();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [state.playing, hasDoc, onPlay, onPause]);

    /* ---- 收几档 ------------------------------------------------------- */

    /* 乐谱那一组有几个控件。量化格只在外面接了 onGrid 时才有意义。 */
    const fieldCount = scoring ? 3 + (onGrid ? 1 : 0) : 0;
    const runCount = 2 + (onRecord ? 1 : 0);
    /* 节拍器、循环，外加接了 onFollow 时的跟随。 */
    const toggleCount = 2 + (onFollow ? 1 : 0);

    /** 某一档下，露在外面的可点控件有几个（`⋯` 自己也算一个）。 */
    const countAt = useCallback((at: number): number => {
        const hidden = at >= TIER_NO_HISTORY || (at >= TIER_NO_FIELDS && fieldCount > 0);
        return runCount +
            (at < TIER_NO_TOGGLES ? toggleCount : 0) +
            (at < TIER_NO_FIELDS ? fieldCount : 0) +
            (at < TIER_NO_HISTORY ? 2 : 0) +
            (hidden ? 1 : 0);
    }, [runCount, toggleCount, fieldCount]);

    /*
     * 量出来的那一档。
     *
     * 工具条是浮岛，宽度由内容撑，所以"放不下"不是它自己变窄了，而是它比可用
     * 宽度长了 —— 两边都得量，因此 observer 同时盯着自己和父元素。
     *
     * `need` 记下每一档撑不住时的宽度：回弹要比它再宽 SLACK_PX 才展开，不然
     * 收起来变窄、变窄又想展开，会在窗口边缘上无限抖。
     */
    const [measured, setMeasured] = useState(TIER_FULL);
    const measuredRef = useRef(TIER_FULL);
    const need = useRef<number[]>([]);

    useEffect(() => {
        const el = host.current;
        const box = el?.parentElement;
        if (!el || !box) {
            return;
        }
        const check = (): void => {
            const avail = box.clientWidth - RESERVE_PX;
            const own = el.getBoundingClientRect().width;
            const now = measuredRef.current;
            if (own > avail && now < TIER_NO_TOGGLES) {
                need.current[now] = own;
                measuredRef.current = now + 1;
                setMeasured(now + 1);
            } else if (now > TIER_FULL && (need.current[now - 1] ?? Infinity) + SLACK_PX <= avail) {
                measuredRef.current = now - 1;
                setMeasured(now - 1);
            }
        };
        const ro = new ResizeObserver(check);
        ro.observe(el);
        ro.observe(box);
        return () => ro.disconnect();
    }, []);

    /* 宽度够也不许全摆出来：先按控件数的上限压一档，再取和量出来的那档里更狠的。 */
    const tier = useMemo(() => {
        let floor = TIER_FULL;
        while (floor < TIER_NO_TOGGLES && countAt(floor) > MAX_CONTROLS) {
            floor++;
        }
        return Math.max(measured, floor);
    }, [measured, countAt]);

    const showToggles = tier < TIER_NO_TOGGLES;
    const showFields = scoring && tier < TIER_NO_FIELDS;
    const showHistory = tier < TIER_NO_HISTORY;
    /* 编谱时 ⋯ 一定要有：摇摆只住在里面，没有这个按钮就够不着它。 */
    const hasMenu = !!menuExtra
        || (scoring && !!onScoreChange)
        || tier >= TIER_NO_HISTORY
        || (tier >= TIER_NO_FIELDS && fieldCount > 0);

    /* 收进去的东西又露出来了，菜单就没有内容了，别留一个空的浮层挂着。 */
    useEffect(() => {
        if (!hasMenu) {
            setMenu(false);
        }
    }, [hasMenu]);

    useEffect(() => {
        if (!menu) {
            return;
        }
        const away = (e: PointerEvent): void => {
            if (!host.current?.contains(e.target as Node)) {
                setMenu(false);
            }
        };
        const esc = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                setMenu(false);
            }
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', esc);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', esc);
        };
    }, [menu]);

    /* ---- 乐谱参数 ----------------------------------------------------- */

    const meter = score?.meter[0] ?? {bar: 0, num: 4, den: 4};
    const key: KeyChange = score?.key[0] ?? {bar: 0, tonic: 0, mode: 'major'};
    const locked = !score || !onScoreChange;

    const patch = (next: Partial<Score>): void => {
        if (score && onScoreChange) {
            onScoreChange({...score, ...next});
        }
    };

    const meterOptions = useMemo(
        () => METERS.map(m => ({value: `${m.num}/${m.den}`, label: `${m.num}/${m.den}`})),
        []
    );

    /*
     * 主音和调式合成一个下拉。
     *
     * 分成两个框就是两个控件，一条工具栏上的额度只有十个（UI-SPEC §0），而
     * "C 大调"本来就是一个概念，拆开读着也别扭。pitchClassName 按调号拼写，
     * 所以列表里出现的是 F♯ 还是 G♭ 跟着调式走。
     */
    const keyOptions = useMemo(() => {
        const out: {value: string; label: string}[] = [];
        for (const mode of MODES) {
            for (let tonic = 0; tonic < 12; tonic++) {
                const name = pitchClassName(60 + tonic, {bar: 0, tonic, mode});
                out.push({value: `${tonic}:${mode}`, label: `${name}${t(MODE_LABELS[mode])}`});
            }
        }
        return out;
    }, []);

    const gridOptions = useMemo(
        () => GRIDS.map(g => ({value: g.beats, label: t(g.label)})),
        []
    );

/*
 * 摇摆。
 *
 * 这个值在播放和渲染里一直是生效的（`model/time.ts` 的 `applySwing`），只是
 * 从来没有一个地方能改它 —— 它在数据结构里躺了一整轮，永远是 0。
 *
 * 给档位不给滑块：0.55 和 0.6 的区别听不出来，而"轻/中/强"是能一眼选中的。
 * 2/3 那一档单独列出来，因为它是爵士实际在用的那个值（前后八分变成三连音的
 * 2:1），不是"最大值"。
 */
    const swingOptions = useMemo(() => [
        {value: 0, label: t('关')},
        {value: 0.3, label: t('轻')},
        {value: 0.55, label: t('中')},
        {value: 1, label: t('三连')}
    ], []);

    const swingSelect = (
        <Select
            className="is-sm"
            value={score?.swing ?? 0}
            options={swingOptions}
            disabled={locked}
            aria-label={t('摇摆')}
            onChange={swing => patch({swing})}
        />
    );

    const onKeyPick = (value: string): void => {
        const [tonic, mode] = value.split(':');
        patch({key: [
            {bar: 0, tonic: Number(tonic), mode: mode as ScaleMode},
            ...(score?.key.slice(1) ?? [])
        ]});
    };

    const onMeterPick = (value: string): void => {
        const [num, den] = value.split('/').map(Number);
        patch({meter: [{bar: 0, num, den}, ...(score?.meter.slice(1) ?? [])]});
    };

    const bpmInput = (
        <NumInput
            value={score?.bpm ?? 120}
            min={20}
            max={300}
            step={1}
            width={44}
            disabled={locked}
            aria-label={t('速度')}
            onChange={bpm => patch({bpm})}
        />
    );

    const meterSelect = (
        <Select
            className="is-sm"
            value={`${meter.num}/${meter.den}`}
            options={meterOptions}
            disabled={locked}
            aria-label={t('拍号')}
            onChange={onMeterPick}
        />
    );

    const keySelect = (
        <Select
            className="is-sm"
            value={`${key.tonic}:${key.mode}`}
            options={keyOptions}
            disabled={locked}
            aria-label={t('调号')}
            onChange={onKeyPick}
        />
    );

    const gridSelect = onGrid ? (
        <Select
            className="is-sm"
            value={grid ?? 0.25}
            options={gridOptions}
            aria-label={t('量化格')}
            onChange={onGrid}
        />
    ) : null;

    /* ---- 读数 --------------------------------------------------------- */

    /* 编谱看小节:拍:细分，别的看秒 —— 单位由 TransportState 定义。 */
    const clock = (value: number): string => {
        if (!hasDoc) {
            return scoring ? BLANK_BARS : BLANK_SECONDS;
        }
        return scoring && score ? formatPosition(score.meter, value) : formatSeconds(value);
    };

    /*
     * 播放中的读数**绕开 React**。
     *
     * 它是这条工具栏上唯一跟着播放走的东西。走它一次 setState，整条工具栏（十几
     * 个按钮、三个下拉、一个溢出菜单）就要重渲染一次，一秒几十次 —— 而屏幕上
     * 真正变的只有一个文本节点。所以直接写那个文本节点。
     *
     * `fmt` 用 ref 存：格式化要看 hasDoc / score，那两样一变就换一个新闭包，
     * 而这个 effect 只想跟着 `transport` 建一次订阅。
     */
    const clockRef = useRef<HTMLSpanElement>(null);
    const fmt = useRef(clock);
    fmt.current = clock;

    useEffect(() => {
        if (!transport) {
            return;
        }
        let raf = 0;
        let running = false;
        let last = -1;
        /*
         * 改的是**文本节点的值**，不是 `textContent`。
         *
         * `el.textContent = s` 会把原来那个文本节点删掉再插一个新的，那是一次
         * 结构性的 DOM 改动 —— 这一页的 CSS 里有 `:has()`，任何结构改动都会
         * 触发一轮样式失效。实测每帧写一次 `textContent` 是 322 次样式重算 /
         * 0.28 秒；改成写 `nodeValue` 之后是 12 次 / 0.006 秒。
         */
        const write = (force: boolean): void => {
            const now = performance.now();
            if (!force && now - last < CLOCK_MS) {
                return;
            }
            last = now;
            const node = clockRef.current?.firstChild;
            if (node) {
                node.nodeValue = fmt.current(transport.state.position);
            }
        };
        const tick = (): void => {
            write(false);
            raf = requestAnimationFrame(tick);
        };
        const start = (): void => {
            running = true;
            raf = requestAnimationFrame(tick);
        };
        const stop = (): void => {
            running = false;
            if (raf) {
                cancelAnimationFrame(raf);
                raf = 0;
            }
            /* 停下来时补一次，否则读数停在最后一帧之前那个值上。 */
            write(true);
        };
        /* 订阅只看"起播了没"——它每帧都被叫，里面不许有 setState。 */
        const off = transport.subscribe(next => {
            if (next.playing !== running) {
                if (next.playing) {
                    start();
                } else {
                    stop();
                }
            }
        });
        if (transport.state.playing) {
            start();
        }
        return () => {
            if (raf) {
                cancelAnimationFrame(raf);
            }
            off();
        };
    }, [transport]);

    return (
        <div ref={host} className="s2 s2-float is-toolbar s2-tb">
            {/* 走带。图标钮，24px 方的，播放键是这一屏唯一一个强调色的东西。 */}
            <Btn
                className="s2-tb-key"
                size="sm"
                icon={state.playing ? 'pause' : 'play'}
                variant="primary"
                disabled={!hasDoc}
                title={state.playing ? t('暂停（空格）') : t('播放（空格）')}
                onClick={state.playing ? onPause : onPlay}
            />
            <Btn
                className="s2-tb-key"
                size="sm"
                icon="stop"
                disabled={!hasDoc}
                title={t('停止：回到开头')}
                onClick={onStop}
            />
            {onRecord ? (
                <Btn
                    className="s2-tb-key"
                    size="sm"
                    icon="record"
                    variant="danger"
                    on={state.recording}
                    title={t('录音')}
                    onClick={onRecord}
                />
            ) : null}

            {showToggles ? (
                <>
                    <Sep />
                    <Btn
                        className="s2-tb-key"
                        size="sm"
                        icon="metronome"
                        on={state.metronome}
                        title={t('节拍器')}
                        onClick={() => onMetronome(!state.metronome)}
                    />
                    <Btn
                        className="s2-tb-key"
                        size="sm"
                        icon="loop"
                        on={state.looping}
                        title={t('循环')}
                        onClick={() => onLoop(!state.looping)}
                    />
                    {onFollow ? (
                        <Btn
                            className="s2-tb-key"
                            size="sm"
                            icon="follow"
                            on={follow}
                            title={t('跟随播放头：播放头走到边上就翻一页')}
                            onClick={() => onFollow(!follow)}
                        />
                    ) : null}
                </>
            ) : null}

            <Sep />

            {/*
              * 读数。单位是 11px 的灰字，和数字之间那道空隙由 `.s2-readout` 的
              * gap 撑开（UI-SPEC 铁律 4）—— 所以单位必须是 `.s2-readout` 的直接
              * 子元素，bits 的 `Readout` 只有 children 和 dim 两个口子，塞不进去。
              */}
            <div className="s2-tb-clock">
                <span className="s2-readout">
                    <span className="s2-tb-now" ref={clockRef}>{clock(state.position)}</span>
                    <span className="s2-readout-dim">{`/ ${clock(state.duration)}`}</span>
                    <span className="s2-unit">{scoring ? t('小节:拍:细分') : t('分:秒')}</span>
                </span>
            </div>

            {showFields ? (
                <>
                    <Sep />
                    <div className="s2-tb-fields">
                        <label className="s2-tb-field" title={t('速度')}>
                            <span className="s2-tb-name">♩</span>
                            {bpmInput}
                        </label>
                        <label className="s2-tb-field" title={t('拍号')}>{meterSelect}</label>
                        <label className="s2-tb-field" title={t('调号')}>{keySelect}</label>
                        {gridSelect ? (
                            <label className="s2-tb-field" title={t('量化格')}>
                                <span className="s2-tb-name">♪</span>
                                {gridSelect}
                            </label>
                        ) : null}
                    </div>
                </>
            ) : null}

            {/*
              * 视图自己的工具（卷帘的画笔 / 框选 / 跟着音阶 / ⚙）挂在这儿。
              * 没人挂东西时它是个零宽的空 div，`:empty` 把外边距也收掉。
              */}
            <div className="s2-tb-tools" ref={toolsRef} />

            {showHistory ? (
                <>
                    <Sep />
                    <Btn
                        className="s2-tb-key"
                        size="sm"
                        icon="undo"
                        title={t('撤销')}
                        disabled={!canUndo || !onUndo}
                        onClick={onUndo}
                    />
                    <Btn
                        className="s2-tb-key"
                        size="sm"
                        icon="redo"
                        title={t('重做')}
                        disabled={!canRedo || !onRedo}
                        onClick={onRedo}
                    />
                </>
            ) : null}

            {hasMenu ? (
                <div className="s2-overflow-host">
                    <Btn
                        className="s2-tb-more"
                        size="sm"
                        on={menu}
                        title={t('更多')}
                        aria-expanded={menu}
                        onClick={() => setMenu(v => !v)}
                    >⋯</Btn>
                    {menu ? (
                        <div className="s2-overflow s2-tb-menu">
                            {showToggles ? null : (
                                <>
                                    <Btn
                                        icon="metronome"
                                        on={state.metronome}
                                        onClick={() => onMetronome(!state.metronome)}
                                    >{t('节拍器')}</Btn>
                                    <Btn
                                        icon="loop"
                                        on={state.looping}
                                        onClick={() => onLoop(!state.looping)}
                                    >{t('循环')}</Btn>
                                    {onFollow ? (
                                        <Btn
                                            icon="follow"
                                            on={follow}
                                            onClick={() => onFollow(!follow)}
                                        >{t('跟随播放头')}</Btn>
                                    ) : null}
                                </>
                            )}
                            {scoring && !showFields ? (
                                <>
                                    <Row label={t('速度')}>{bpmInput}</Row>
                                    <Row label={t('拍号')}>{meterSelect}</Row>
                                    <Row label={t('调号')}>{keySelect}</Row>
                                    {gridSelect ? <Row label={t('量化')}>{gridSelect}</Row> : null}
                                </>
                            ) : null}
                            {/*
                              * 摇摆**只在这儿**，不去外面那一排。
                              *
                              * 一首曲子里改它的次数一只手数得过来，而外面那排的
                              * 额度只有十个（UI-SPEC §0）—— 挤进去的代价是速度框
                              * 被顶进菜单，那个是真的要随时改的。
                              */}
                            {scoring ? <Row label={t('摇摆')}>{swingSelect}</Row> : null}
                            {menuExtra}
                            {showHistory ? null : (
                                <>
                                    <Btn
                                        icon="undo"
                                        disabled={!canUndo || !onUndo}
                                        onClick={onUndo}
                                    >{t('撤销')}</Btn>
                                    <Btn
                                        icon="redo"
                                        disabled={!canRedo || !onRedo}
                                        onClick={onRedo}
                                    >{t('重做')}</Btn>
                                </>
                            )}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
};

export default Transport;
