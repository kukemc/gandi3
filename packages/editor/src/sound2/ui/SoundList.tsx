/*
 * 第一级：这个角色的声音库。
 *
 * 上一版是"一格网格 + 底下一条添加按钮"，一条声音就占左上角一个小方块，剩下
 * 整页是黑的；点添加会从底边弹出一列**通栏**的按钮，看着像出了什么问题。而且
 * 最要命的是**听不了** —— 一个音频编辑器的资源列表，点一条只能进编辑器，
 * 想知道这段是什么只能进去再退回来。
 *
 * 这一版按"资源浏览器"重做，四段式：
 *
 *   ┌ 顶栏：数量 · 搜索 · 排序 · 网格/列表 · 新建文件夹 · 添加 ▾（锚在按钮下面）
 *   ├ 面包屑：全部 / 鼓组 / 循环（每一段都能点，也都能往上拖东西）
 *   ├ 主体：文件夹卡片在前，声音卡片在后（带波形缩略图 + 播放键）
 *   └ 底栏：选中那条的详情 + 播放条（拖得动的进度条）+ 动作
 *
 * 四件事是这一版的骨架，别拆：
 *
 * 1. **能听**。卡片上的播放键、底栏的播放条、空格键，走的是同一个
 *    `audio/preview.ts` 单例 —— 同一时刻只有一段在响。
 * 2. **看得出是什么**。波形缩略图比"音频 · 3.4 秒"这行字有用得多；还没渲染的
 *    乐曲画不出波形，就明说"未渲染"并把渲染的入口摆在那儿。
 * 3. **选中 ≠ 打开**。点一下是选中（底栏跟着变，能试听、能改名），双击或回车
 *    才进编辑器。上一版点一下就进去了，于是"我只是想听听这条"这件事做不到。
 * 4. **文件夹是真的**。走 `files/assets.ts` / `vm/tree.ts` 那一套 —— 文件夹是声音自己的
 *    `folder` 字段（`鼓组/子组`），名字只是名字，所以它跟着工程存进 sb3，别的编辑器打开也还在。
 *    这里只是那套数据的一张脸：**不要**在这个文件里另发明一套分组。
 *
 * 搜索时**不分文件夹**：搜的是整个声音库，每条结果底下写着它在哪个文件夹。
 * 搜索的用途就是"我不记得放哪了"，按当前目录过滤等于把这件事做没了。
 */

import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import type {Seconds} from '../model/types';
import {playPreview, previewPosition, stopPreview, subscribePreview, togglePreview} from '../audio/preview';
import {cachedThumb, thumbPeaks, type Thumb} from '../render/thumb';
import {usePalette} from '../render/palette';
import ContextMenu, {type ContextMenuItem, type ContextMenuState} from '@/ui/ContextMenu';
import FileIcon from '@/files/FileIcon';
import {getLibrarySnapshot, useUsesOf} from '@/library/useLibrary';
import {
    hasAssetType, hasLibraryType, libEntryIdsOf, readAssetDrop, readLibraryDrop, startAssetDrag
} from '@/library/dnd';
import {Btn, Empty} from './bits';
import {Icon, type IconName} from './icons';
import {listPlaceOf, onListPlaceChanged, setListPlace} from './listPlace';
import {useSoundClipboard} from '../clipboard';
import './css/list.css';
import {t, tm} from '@/i18n';
import {addToBackpack, cloudBackpack} from '@/apps/backpack/service';
import {soundUpload} from '@/apps/backpack/payloads';

/** 文件夹分隔符。和 `vm/tree.ts` 的 `SEP` 是同一个，那边是真身。 */
const SEP = '/';

/** 和 SoundEditor 里那个是同一套三种。 */
export type SoundKind = 'sample' | 'score' | 'instrument';

export interface SoundListItem {
    index: number;
    /** 存下来的名字，纯名字，不带文件夹。 */
    name: string;
    /** 同 name；留着这个字段名是为了列表里的用法不用跟着改。 */
    base: string;
    /** 在哪个文件夹里，顶层是空串。 */
    folder: string;
    sampleCount: number;
    rate: number;
    kind: SoundKind;
    /** 资源 id。缩略图缓存拿它当键的一半。 */
    id: string | null;
    /** 资源库里的条目。角标「共用 N 处」和菜单里的「改为独立副本」看它。 */
    libraryId?: string | null;
}

/** 添加声音的六条路。由外壳提供，这里只负责摆。 */
export interface AddActions {
    /** Scratch 官方素材库：从网上的目录里下一份新的。 */
    library: () => void;
    /** 作品自己的资源库：把已经有的一条再引用一次，改一处两边都变。 */
    fromLibrary: () => void;
    upload: () => void;
    record: () => void;
    newScore: () => void;
    /** 新建后直接进 Plus 标签页。 */
    newScorePlus: () => void;
    importMidi: () => void;
    /** 拿声音编辑器里最近复制的那一段新建一条（反馈 #280）。 */
    fromClipboard: () => void;
}

export interface SoundListProps {
    items: SoundListItem[];
    /** 全部文件夹的路径，含还空着的那些。 */
    folders: string[];
    /** 从 VM 拿这一条的音频。还没解码时返回 null，缩略图就先空着。 */
    bufferOf: (index: number) => AudioBuffer | null;
    /** 进编辑器。 */
    onOpen: (index: number) => void;
    onDelete: (index: number) => void;
    /** 改名。收的是**不带文件夹**的那一截。 */
    onRename: (index: number, base: string) => void;
    /** 把一条采样做成乐器。不给就把菜单里那一项灰掉。 */
    onMakeInstrument?: (index: number) => void;
    onDuplicate: (index: number) => void;
    /** 把一条声音挪进某个文件夹。顶层是空串。 */
    onMove: (index: number, folder: string) => void;
    /** 把一首还没渲染的乐曲烤成音频。 */
    onRender: (index: number) => void;
    onExport: (index: number, as: 'wav' | 'midi') => void;
    /** 分轨导出：一条轨一个 WAV。只有乐曲有。 */
    onExportStems: (index: number) => void;
    /** 在 `parent` 里新建一个文件夹，返回真正建出来的路径（重名会加后缀）。 */
    onNewFolder: (parent: string) => string;
    onRenameFolder: (path: string, base: string) => void;
    onMoveFolder: (path: string, into: string) => void;
    onDeleteFolder: (path: string) => void;
    add: AddActions;
    /** 拖文件到页面上，落进 `into`（文件夹卡片、面包屑一段、空白处）。音频和 .mid 由外壳分流。 */
    onDropFiles: (files: File[], into: string) => void;
    /** 正在渲染哪一条、到几成。 */
    rendering: {index: number; value: number} | null;
    /** 资源库的一条声音拖进来了：给这个角色加一个引用，落进 `folder`。 */
    /** 一次可以落多条（资源面板的多选）：整批一起交上去，顺序就是库里选中的顺序。 */
    onDropLibrary?: (entryIds: string[], folder: string) => void;
    /** 别的角色的一条声音拖进来了：复制一份给这个角色，落进 `folder`。 */
    onCopyFrom?: (fromTargetId: string, index: number, folder: string) => void;
    /**
     * 外壳刚加进来一条，选中它。
     *
     * 传对象而不是下标：连着从资源库加同一条时下标会一样，只看下标那次不会再响应。
     */
    justAdded?: {index: number} | null;
    /** 把一条被共用的声音分成独立副本。 */
    onFork?: (index: number) => void;
    /** 角色名，拖放浮标上写「加到 玩家」。 */
    targetName?: string;
    /** 角色 id：拖一条声音出去时载荷里要说它是谁的，资源面板的左树按它移动所属条目。 */
    targetId?: string;
}

/**
 * 卡片右上角的共用角标：这段声音别的角色也在用，用了几处。
 *
 * 单独一个组件，因为引用数来自 `useUsesOf` 这个 hook，卡片是在 map 里画的，
 * 不能在那儿调 hook。只有一处在用时什么都不画。
 */
const LinkTag: React.FC<{libraryId: string | null}> = ({libraryId}) => {
    const uses = useUsesOf(libraryId ?? '');
    if (!libraryId || uses <= 1) {
        return null;
    }
    return (
        <span className="s2-sl-tag is-link" aria-label={t('共用 {uses} 处', {uses})} title={t('共用 {uses} 处', {uses})}>
            {uses}
        </span>
    );
};

const KIND_ICON: Record<SoundKind, IconName> = {
    sample: 'wave',
    score: 'notes',
    instrument: 'knob'
};

const KIND_LABEL: Record<SoundKind, string> = {
    sample: tm('音频'),
    score: tm('乐曲'),
    instrument: tm('音色')
};

type SortKey = 'order' | 'name' | 'length' | 'kind';

const SORTS: {value: SortKey; label: string}[] = [
    {value: 'order', label: tm('默认顺序')},
    {value: 'name', label: tm('按名称')},
    {value: 'length', label: tm('按时长')},
    {value: 'kind', label: tm('按类型')}
];

/** 缩略图画多少列。180px 宽的卡片上，一列一个像素多一点。 */
const THUMB_COLUMNS = 160;

/**
 * 依次浮起来时每一格差多少毫秒。
 *
 * 22ms × 前 10 个 = 220ms，正好和一次页面切换差不多长。**只给前 10 个**：
 * 一个角色有五十条声音时，第五十张卡等一秒才出现，那不是动效是卡顿。
 */
const STAGGER_MS = 22;
const STAGGER_MAX = 10;

/** 第 i 格的入场延迟。 */
const stagger = (i: number): React.CSSProperties =>
    ({animationDelay: `${Math.min(i, STAGGER_MAX) * STAGGER_MS}ms`});

/** 拖动时放在 dataTransfer 里的记号，用来和"从桌面拖文件进来"区分开。 */
const DRAG_SOUND = 'application/x-gandi-sound';
const DRAG_FOLDER = 'application/x-gandi-sound-folder';
/**
 * 这次拖动是谁的列表起的。
 *
 * 上面那两个记号里只有下标和路径，没有角色 —— 同一个作品里两个角色的声音面板都
 * 开着时，A 拖到 B 就会被 B 当成"我的第 3 条"来搬，搬的是完全不相干的一条。
 */
const DRAG_FROM = 'application/x-gandi-sound-from';

/**
 * 正在拖的那条声音是哪个角色的；不是这个列表起的拖动就是 null。
 *
 * dragover 期间读不到载荷，而"复制到别人"和"搬进文件夹"得在松手**之前**就说清楚。
 * 拖动是卡片自己起的，记一份在模块里（两个列表实例共享同一份），dragEnd 清掉。
 */
let draggingFrom: string | null = null;

/** mm:ss。超过一小时的声音在这个编辑器里不存在，不做 h:mm:ss。 */
const clock = (sec: Seconds): string => {
    if (!Number.isFinite(sec) || sec < 0) {
        return '0:00';
    }
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
};

/** 一条声音有多长。还没渲染的乐曲是一帧占位，算出来是 0。 */
const lengthOf = (item: SoundListItem): Seconds =>
    (item.rate > 0 ? item.sampleCount / item.rate : 0);

/** 乐曲，而且还是那一帧占位 —— 也就是"写了但还没烤成音频"。 */
const isUnrendered = (item: SoundListItem): boolean =>
    item.kind === 'score' && item.sampleCount <= 1;

/** 文件夹路径的最后一截：它叫什么。 */
const folderBase = (path: string): string => {
    const at = path.lastIndexOf(SEP);
    return at === -1 ? path : path.slice(at + SEP.length);
};

/** 这个文件夹在哪个文件夹里。 */
const folderParent = (path: string): string => {
    const at = path.lastIndexOf(SEP);
    return at === -1 ? '' : path.slice(0, at);
};

/* ======================================================================
 * 添加声音
 * ==================================================================== */

/** 添加菜单里的一项。 */
interface AddItem {
    icon: IconName;
    label: string;
    run: () => void;
    /** 灰着不藏：菜单每次一样，点不了的说得出为什么点不了。 */
    disabled?: boolean;
}

/**
 * 「添加声音 ▾」：一个按钮 + 挂在它下面的下拉。
 *
 * 抽成组件是因为它要出现在**两个地方** —— 顶栏，和空状态的正中间。上一版
 * 空状态里摆的是把这五条路平铺开的六个按钮，一屏最显眼的位置上一排大小相同
 * 的按钮，等于让人先读完再挑：而这几条路里只有一条是常用的（新建乐曲），
 * 剩下的是"偶尔要用"。一个主按钮 + 一个下拉才是它们本来的权重。
 *
 * 两处各写一份 JSX 也能做到，但那样两个下拉迟早会长得不一样（这正是上一版
 * 空状态里少了「录一段」的原因）。
 */
const AddMenu: React.FC<{items: AddItem[]; up?: boolean}> = ({items, up}) => {
    const [open, setOpen] = useState(false);

    /* 点别处收起来。挂在 window 上，所以按钮本身要拦住冒泡，否则点它就是开了又关。 */
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const close = (): void => setOpen(false);
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [open]);

    return (
        <div className="s2-sl-add" onPointerDown={e => e.stopPropagation()}>
            <Btn icon="plus" variant="primary" onClick={() => setOpen(v => !v)}>
                {t('添加声音')}
            </Btn>
            {open ? (
                <div className={`s2-sl-drop${up ? ' is-up' : ''}`}>
                    {items.map(a => (
                        <button
                            key={a.label}
                            type="button"
                            className="s2-sl-drop-item"
                            disabled={a.disabled}
                            onClick={() => {
                                setOpen(false);
                                a.run();
                            }}
                        >
                            <Icon name={a.icon} size={14} />
                            {a.label}
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
};

/* ======================================================================
 * 波形缩略图
 * ==================================================================== */

/**
 * 一张小波形。
 *
 * 宽度跟着容器走（卡片是弹性网格），所以要 ResizeObserver —— 面板被拖宽之后
 * 不重画的话，canvas 会被 CSS 拉伸成一张糊图。
 */
const Wave: React.FC<{
    thumb: Thumb | null;
    /** 播放进度，0~1；没在放是 null。 */
    progress: number | null;
    /** 画成一根根竖条还是一条实心包络。列表行那种一行高的地方用实心。 */
    bars?: boolean;
}> = ({thumb, progress, bars = true}) => {
    const ref = useRef<HTMLCanvasElement | null>(null);
    const [size, setSize] = useState({w: 0, h: 0});
    const p = usePalette();

    /*
     * 宽**和高**都要观察。
     *
     * 卡片的图区是按比例（aspect-ratio）算高的，面板一拖宽高度就跟着变；
     * 只盯宽度的话，canvas 会被 CSS 纵向拉伸成一张糊图。
     */
    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) {
            return undefined;
        }
        const read = (): void => setSize({
            w: Math.round(canvas.clientWidth),
            h: Math.round(canvas.clientHeight)
        });
        const ro = new ResizeObserver(read);
        ro.observe(canvas);
        read();
        return () => ro.disconnect();
    }, []);

    useEffect(() => {
        const canvas = ref.current;
        const {w: width, h: height} = size;
        if (!canvas || width <= 0 || height <= 0) {
            return;
        }
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.floor(width * dpr));
        const h = Math.max(1, Math.floor(height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        if (!thumb) {
            return;
        }
        const mid = height / 2;
        /*
         * 很轻的录音（远处说话、指弹）峰值只有 0.05，照实画就是一条直线。
         * 按整段峰值归一化，但**不放大到满格** —— 留 0.82，一是留出上下的呼吸，
         * 二是不让每条声音看起来都一样满（那样就分不出响的和轻的了）。
         */
        const scale = thumb.peak > 0.001 ? (0.82 / thumb.peak) : 0;
        const n = thumb.max.length;
        const played = progress === null ? -1 : progress * width;

        /*
         * 一根根竖条，不是一片实心。
         *
         * 实心包络在缩略图这个尺寸上会糊成一坨黑影，十条声音长得一模一样；
         * 竖条有间隙，节奏和密度看得出来 —— 而"这段是密集的鼓还是一个长音"
         * 正是缩略图唯一要回答的问题。
         */
        const step = bars ? 3 : 1;
        const bar = bars ? 2 : 1;
        const radius = bars ? 1 : 0;

        for (let x = 0; x < width; x += step) {
            // 一根条覆盖的那一段里取最大值，别只取起点那一列 —— 抽样会漏掉瞬态。
            const from = Math.floor((x / width) * n);
            const to = Math.max(from + 1, Math.floor(((x + step) / width) * n));
            let hi = 0;
            let lo = 0;
            for (let i = from; i < to && i < n; i++) {
                if (thumb.max[i] > hi) {
                    hi = thumb.max[i];
                }
                if (thumb.min[i] < lo) {
                    lo = thumb.min[i];
                }
            }
            const top = mid - Math.min(mid, Math.max(hi * scale * mid, 1));
            const bottom = mid + Math.min(mid, Math.max(-lo * scale * mid, 1));
            ctx.fillStyle = x <= played ? p.accent : p.textDim;
            ctx.beginPath();
            ctx.roundRect(x, top, bar, bottom - top, radius);
            ctx.fill();
        }
    }, [thumb, size, progress, bars, p]);

    return <canvas className="s2-sl-wave" ref={ref} />;
};

/* ======================================================================
 * 列表
 * ==================================================================== */

const SoundList: React.FC<SoundListProps> = ({
    items, folders, bufferOf, onOpen, onDelete, onRename, onMakeInstrument, onDuplicate, onMove,
    onRender, onExport, onExportStems, onNewFolder, onRenameFolder, onMoveFolder, onDeleteFolder,
    add, onDropFiles, rendering, onDropLibrary, onCopyFrom, justAdded, onFork,
    targetName, targetId
}) => {
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<SortKey>('order');
    const [view, setView] = useState<'grid' | 'list'>('grid');
    /** 现在在哪个文件夹里。空串是顶层。 */
    const path = useSyncExternalStore(onListPlaceChanged, () => listPlaceOf(targetId));
    const setPath = useCallback((next: string) => setListPlace(targetId, next), [targetId]);
    const [selected, setSelected] = useState<number | null>(null);
    const [moving, setMoving] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [renaming, setRenaming] = useState(false);
    /** 正在就地改名的文件夹路径。新建出来的文件夹直接进这个状态。 */
    const [folderRenaming, setFolderRenaming] = useState<string | null>(null);
    /** 拖到哪儿了：`null` 没拖，`'files'` 外部文件，别的是要落进的文件夹路径。 */
    const [dropInto, setDropInto] = useState<string | null>(null);
    const [dragFiles, setDragFiles] = useState(false);
    /** 资源库的声音正拖在页面上：浮标「加到 玩家」亮着。 */
    const [libOver, setLibOver] = useState(false);
    /** 别的角色的一条声音正拖在页面上：浮标「复制到 玩家」亮着。 */
    const [copyOver, setCopyOver] = useState(false);
    /** 右键菜单。`null` = 没开。 */
    const [menu, setMenu] = useState<ContextMenuState | null>(null);

    /* ---- 试听 ---- */

    const [preview, setPreview] = useState(
        () => ({key: null as string | null, duration: 0, playing: false})
    );
    const [position, setPosition] = useState(0);

    useEffect(() => subscribePreview(setPreview), []);

    /*
     * 进度靠 rAF 从 ctx 的时钟反推，不用定时器自己加 —— 主线程卡一帧，数出来的
     * 位置就和听到的对不上，而进度条是最容易看出这种漂移的地方。没在放的时候
     * 一帧都不排。
     */
    useEffect(() => {
        if (!preview.playing) {
            setPosition(0);
            return undefined;
        }
        let raf = 0;
        const tick = (): void => {
            setPosition(previewPosition());
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [preview.playing]);

    /* 关掉这一页时别让声音还在响。 */
    useEffect(() => () => stopPreview(), []);

    /* 外壳加进来的那一条：选中它，底栏立刻就是它，能试听、能改名。 */
    useEffect(() => {
        if (justAdded) {
            setSelected(justAdded.index);
        }
    }, [justAdded]);

    const keyOf = useCallback((item: SoundListItem) => `${item.id ?? 'i'}:${item.index}`, []);

    const play = useCallback((item: SoundListItem) => {
        const buffer = bufferOf(item.index);
        if (!buffer) {
            return;
        }
        togglePreview(keyOf(item), buffer);
    }, [bufferOf, keyOf]);

    /* ---- 缩略图 ---- */

    const thumbOf = useCallback((item: SoundListItem): Thumb | null => {
        if (isUnrendered(item)) {
            return null;
        }
        /*
         * 键要带上采样数：渲染一首乐曲之后 `soundId` 不一定换（VM 是原地换资源
         * 的），但长度一定从 1 帧变成几百万帧 —— 不带它，渲染完列表上还是那张
         * "没波形"的图。
         */
        return cachedThumb(`${item.id ?? item.index}:${item.sampleCount}`, () => {
            const buffer = bufferOf(item.index);
            return buffer && buffer.length > 1 ? thumbPeaks(buffer, THUMB_COLUMNS) : null;
        });
    }, [bufferOf]);

    /* ---- 当前这一层有什么 ---- */

    const searching = query.trim().length > 0;

    /** 这一层里的子文件夹（搜索时不列文件夹，结果是平铺的）。 */
    const childFolders = useMemo(() => {
        if (searching) {
            return [];
        }
        return folders.filter(f => folderParent(f) === path).sort();
    }, [folders, path, searching]);

    /** 每个文件夹里有多少条声音（含子文件夹里的）。 */
    const folderCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const f of folders) {
            counts.set(f, 0);
        }
        for (const item of items) {
            let at = item.folder;
            while (at) {
                counts.set(at, (counts.get(at) ?? 0) + 1);
                at = folderParent(at);
            }
        }
        return counts;
    }, [folders, items]);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = q
            ? items.filter(i => i.base.toLowerCase().includes(q))
            : items.filter(i => i.folder === path);
        switch (sort) {
        case 'name':
            list.sort((a, b) => a.base.localeCompare(b.base, 'zh-Hans-CN'));
            break;
        case 'length':
            list.sort((a, b) => lengthOf(b) - lengthOf(a));
            break;
        case 'kind':
            list.sort((a, b) =>
                KIND_LABEL[a.kind].localeCompare(KIND_LABEL[b.kind], 'zh-Hans-CN')
                || (a.index - b.index));
            break;
        default:
            break;
        }
        return list;
    }, [items, query, path, sort]);

    /** 选中的那一条。被删掉了就当没选。 */
    const current = useMemo(
        () => (selected === null ? null : items.find(i => i.index === selected) ?? null),
        [items, selected]
    );

    /* 当前目录被删掉（或者改名了）就退回顶层，别停在一个不存在的地方。 */
    useEffect(() => {
        if (path && !folders.includes(path)) {
            setPath('');
        }
    }, [folders, path, setPath]);

    /* ---- 键盘 ---- */

    const move = useCallback((delta: number) => {
        if (!shown.length) {
            return;
        }
        const at = shown.findIndex(i => i.index === selected);
        const next = at < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, at + delta));
        setSelected(shown[next].index);
    }, [shown, selected]);

    const onKeyDown = useCallback((e: React.KeyboardEvent) => {
        // 在搜索框或改名框里打字时，方向键和空格都归输入框。
        if ((e.target as HTMLElement).tagName === 'INPUT') {
            if (e.key === 'Escape') {
                (e.target as HTMLElement).blur();
            }
            return;
        }
        const cols = view === 'grid' ? 4 : 1;
        switch (e.key) {
        case 'ArrowRight':
            move(1);
            break;
        case 'ArrowLeft':
            move(-1);
            break;
        case 'ArrowDown':
            move(cols);
            break;
        case 'ArrowUp':
            move(-cols);
            break;
        case 'Enter':
            if (current) {
                onOpen(current.index);
            }
            break;
        case ' ':
            if (current) {
                e.preventDefault();
                play(current);
            }
            break;
        case 'F2':
            if (current) {
                setRenaming(true);
            }
            break;
        case 'Delete':
        case 'Backspace':
            if (current) {
                onDelete(current.index);
            }
            break;
        case 'Escape':
            // 在根目录时这一下没事可做，留给 dock：面板全屏时它靠 Esc 退出
            if (!path) {
                return;
            }
            setPath(folderParent(path));
            break;
        default:
            return;
        }
        e.preventDefault();
    }, [view, move, current, onOpen, play, onDelete, path, setPath]);

    /* ---- 拖动 ---- */

    /** 从桌面拖文件进来。内部拖卡片时 `types` 里没有 `Files`。 */
    const isFileDrag = (e: React.DragEvent): boolean =>
        [...(e.dataTransfer?.types ?? [])].includes('Files');

    /** 一个能接东西的地方（文件夹卡片、面包屑一段、空白处）。 */
    const dropTarget = (into: string) => ({
        onDragOver: (e: React.DragEvent) => {
            /*
             * 资源库来的只接声音。图片、文件落在这儿没有意义 —— 不 preventDefault，
             * 浏览器自己会画禁止标记，不用我们说。加引用是复制不是移动。
             */
            if (hasLibraryType(e)) {
                if (!hasLibraryType(e, 'sound')) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                setDropInto(into);
                setDragFiles(false);
                if (!libOver) {
                    setLibOver(true);
                }
                return;
            }
            /*
             * 别的角色的一条声音：复制过来。自己列表里拖的还是搬进文件夹，两者
             * 在 dragover 期间只能靠 `draggingFrom` 分辨 —— 载荷这时读不到。
             */
            if (hasAssetType(e, 'sound')) {
                e.preventDefault();
                e.stopPropagation();
                const foreign = draggingFrom !== (targetId ?? null);
                e.dataTransfer.dropEffect = foreign ? 'copy' : 'move';
                setDropInto(into);
                setDragFiles(false);
                setCopyOver(foreign);
                if (libOver) {
                    setLibOver(false);
                }
                return;
            }
            // 一张造型落在声音列表上没有意义：不接，浏览器自己画禁止标记。
            if (hasAssetType(e, 'costume')) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            setDropInto(into);
            setDragFiles(isFileDrag(e));
            if (libOver) {
                setLibOver(false);
            }
        },
        onDragLeave: () => {
            setDropInto(null);
            setCopyOver(false);
        },
        onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setDropInto(null);
            setDragFiles(false);
            setLibOver(false);
            setCopyOver(false);
            const lib = readLibraryDrop(e);
            if (lib) {
                // 混着图片的一批只收声音那几条，剩下的静静丢掉。
                const ids = libEntryIdsOf(lib, 'sound');
                if (ids.length) {
                    onDropLibrary?.(ids, into);
                }
                return;
            }
            const files = [...(e.dataTransfer?.files ?? [])];
            if (files.length) {
                onDropFiles(files, into);
                return;
            }
            /*
             * 一条声音的用法。载荷里写着它是谁的：自己的就是搬进文件夹，别人的
             * 就复制一份过来。**必须在 DRAG_SOUND 之前读** —— 那个记号里只有下标。
             */
            const asset = readAssetDrop(e);
            if (asset) {
                if (asset.kind === 'sound') {
                    if (asset.fromTargetId === targetId) {
                        onMove(asset.index, into);
                    } else {
                        onCopyFrom?.(asset.fromTargetId, asset.index, into);
                    }
                }
                return;
            }
            const soundAt = e.dataTransfer.getData(DRAG_SOUND);
            if (soundAt) {
                onMove(Number(soundAt), into);
                return;
            }
            // 别的角色的列表里拖来的文件夹不认：同名的两个文件夹不是同一个。
            if (e.dataTransfer.getData(DRAG_FROM) !== (targetId ?? '')) {
                return;
            }
            const folder = e.dataTransfer.getData(DRAG_FOLDER);
            // 文件夹不能拖进自己或自己的子孙里，那边 `moveAssetFolder` 也会挡。
            if (folder && folder !== into && !into.startsWith(`${folder}${SEP}`)) {
                onMoveFolder(folder, into);
            }
        }
    });

    /* 点空白处收起菜单。 */
    useEffect(() => {
        if (!menuOpen && !moving) {
            return undefined;
        }
        const close = (): void => {
            setMenuOpen(false);
            setMoving(false);
        };
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [menuOpen, moving]);

    /*
     * 添加声音的六条路。
     *
     * 顶栏的下拉和空状态里那一排用的是**同一份**：两处各写一份，迟早会变成
     * "菜单里有录音、空状态里没有"这种说不清的差别。
     */
    const clipboardPiece = useSoundClipboard();
    const addItems: AddItem[] = [
        {icon: 'notes', label: t('新建乐曲'), run: add.newScore},
        {icon: 'notes', label: t('新建乐曲Plus'), run: add.newScorePlus},
        {icon: 'upload', label: t('导入 MIDI'), run: add.importMidi},
        {icon: 'grid', label: t('从资源库'), run: add.fromLibrary},
        {icon: 'search', label: t('Scratch 素材库'), run: add.library},
        {icon: 'upload', label: t('上传音频'), run: add.upload},
        {icon: 'mic', label: t('录制'), run: add.record},
        {icon: 'paste', label: t('从剪贴板新建声音'), run: add.fromClipboard, disabled: !clipboardPiece}
    ];

    /* ---- 一个文件夹的样子 ---- */

    const folderCard = (folder: string, at: number): React.ReactNode => {
        const over = dropInto === folder;
        return (
            <div
                key={`f:${folder}`}
                className={`${view === 'grid' ? 's2-sl-card' : 's2-sl-row'} is-folder${over ? ' is-over' : ''}`}
                style={stagger(at)}
                role="button"
                tabIndex={-1}
                title={folderBase(folder)}
                draggable={folderRenaming !== folder}
                onDragStart={e => {
                    e.dataTransfer.setData(DRAG_FOLDER, folder);
                    e.dataTransfer.setData(DRAG_FROM, targetId ?? '');
                }}
                onClick={() => setPath(folder)}
                onContextMenu={e => openMenu(e, folderMenu(folder))}
                {...dropTarget(folder)}
            >
                <div className="s2-sl-art is-folder">
                    <FileIcon folder="closed" size={view === 'grid' ? 30 : 15} />
                    <span className="s2-sl-tag is-time">
                        {t('{p} 条', {p: folderCounts.get(folder) ?? 0})}
                    </span>
                </div>
                <div className="s2-sl-text">
                    {folderRenaming === folder ? (
                        <input
                            className="s2-sl-rename"
                            defaultValue={folderBase(folder)}
                            autoFocus
                            onClick={e => e.stopPropagation()}
                            onBlur={e => {
                                setFolderRenaming(null);
                                // 文件夹名里的 / 会让它悄悄变成嵌套，换成空格
                                const next = e.target.value.replace(/\//g, ' ').trim();
                                if (next && next !== folderBase(folder)) {
                                    onRenameFolder(folder, next);
                                }
                            }}
                            onKeyDown={e => {
                                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                                    return;
                                }
                                if (e.key === 'Enter') {
                                    (e.target as HTMLInputElement).blur();
                                } else if (e.key === 'Escape') {
                                    // 同底栏的名字：收起时的失焦会提交，先放回原样
                                    (e.target as HTMLInputElement).value = folderBase(folder);
                                    setFolderRenaming(null);
                                }
                            }}
                        />
                    ) : (
                        <span className="s2-sl-name">{folderBase(folder)}</span>
                    )}
                    {view === 'list' ? (
                        <span className="s2-sl-meta">
                            {t('文件夹 · {p} 条', {p: folderCounts.get(folder) ?? 0})}
                        </span>
                    ) : null}
                </div>
                {/*
                  * 重命名和删除**只在右键菜单里**。
                  *
                  * 上一版是悬停时冒出来的两个小按钮，压在卡片右上角 —— 它们盖住
                  * 图区，而且"删除"离"打开"只有十几个像素。右键是这类操作的通用
                  * 位置，一屏卡片上最显眼的应该是内容本身。
                  */}
            </div>
        );
    };

    /* ---- 一条声音的样子 ---- */

    const soundCard = (item: SoundListItem, at: number): React.ReactNode => {
        const key = keyOf(item);
        const playing = preview.playing && preview.key === key;
        const unrendered = isUnrendered(item);
        const busy = rendering?.index === item.index;
        const progress = playing && preview.duration > 0
            ? Math.min(1, position / preview.duration)
            : null;

        return (
            <div
                key={item.index}
                className={[
                    view === 'grid' ? 's2-sl-card' : 's2-sl-row',
                    selected === item.index ? ' is-on' : '',
                    playing ? ' is-playing' : ''
                ].join('')}
                style={stagger(childFolders.length + at)}
                role="button"
                tabIndex={-1}
                title={item.base}
                draggable
                onDragStart={e => {
                    e.dataTransfer.setData(DRAG_SOUND, String(item.index));
                    e.dataTransfer.setData(DRAG_FROM, targetId ?? '');
                    // 落到别的角色是复制，落回自己是搬进文件夹，两种都要允许。
                    e.dataTransfer.effectAllowed = 'copyMove';
                    draggingFrom = targetId ?? null;
                    // 资源面板的左树按这个载荷把这条所属的条目挪进文件夹；角色列表用的是同一个形状。
                    if (targetId) {
                        startAssetDrag(e, {
                            kind: 'sound', fromTargetId: targetId, index: item.index, name: item.name
                        });
                    }
                }}
                onDragEnd={() => {
                    draggingFrom = null;
                }}
                onClick={() => setSelected(item.index)}
                onDoubleClick={() => onOpen(item.index)}
                onContextMenu={e => {
                    // 右键先选中：菜单里的每一项说的都是"这一条"，选中态得跟上。
                    setSelected(item.index);
                    openMenu(e, soundMenu({x: e.clientX, y: e.clientY}, item));
                }}
            >
                {/*
                  * 图区。**按比例，不是固定高度。**
                  *
                  * 上一版是 180px 宽 × 44px 高的一条信箱格，卡片扁得像个进度条，
                  * 而里面那张波形被压成一道黑影，十条声音长得一模一样。现在是
                  * 4:3，波形有地方展开，角标也才放得下。
                  */}
                <div className="s2-sl-art">
                    {unrendered ? (
                        <div className="s2-sl-art-blank">
                            <Icon name="notes" size={view === 'grid' ? 26 : 14} />
                        </div>
                    ) : (
                        <Wave
                            thumb={thumbOf(item)}
                            progress={progress}
                            bars={view === 'grid'}
                        />
                    )}

                    {/*
                      * 角标。类型在左上，时长/状态在右下 —— 这是缩略图的通用语言
                      *（视频、相册都这么放），不用学。
                      *
                      * 把它们从名字底下那行搬上来，卡片的正文就只剩名字一件事，
                      * 一屏扫过去读的是"有哪些声音"而不是一堆「乐曲 · 0:00」。
                      */}
                    <span className="s2-sl-tag is-kind" title={t(KIND_LABEL[item.kind])}>
                        <Icon name={KIND_ICON[item.kind]} size={11} />
                    </span>
                    {/* 右上：这段声音别的角色也在用。 */}
                    <LinkTag libraryId={item.libraryId ?? null} />
                    {unrendered ? (
                        <span className="s2-sl-tag is-todo">{t('未渲染')}</span>
                    ) : (
                        <span className="s2-sl-tag is-time">{clock(lengthOf(item))}</span>
                    )}

                    {/* 未渲染的乐曲不在卡片正中放快捷渲染按钮，避免编辑时误触渲染（反馈 #711）；可通过右键菜单或底部「渲染」按钮渲染。 */}
                    {(!unrendered || busy) ? (
                        <button
                            type="button"
                            className="s2-sl-play"
                            title={busy ? t('渲染中…') : (playing ? t('停止') : t('试听'))}
                            onClick={e => {
                                e.stopPropagation();
                                setSelected(item.index);
                                if (!busy) {
                                    play(item);
                                }
                            }}
                        >
                            <Icon
                                name={busy ? 'loop' : (playing ? 'stop' : 'play')}
                                size={view === 'grid' ? 18 : 13}
                                className={busy ? 'is-busy' : undefined}
                            />
                        </button>
                    ) : null}
                    {busy ? (
                        <div
                            className="s2-sl-bake"
                            style={{width: `${Math.round((rendering?.value ?? 0) * 100)}%`}}
                        />
                    ) : null}
                </div>

                <div className="s2-sl-text">
                    {/* 铁律 3：名字折行，不许省略号 —— 一堆同前缀的曲子会全变成「乐曲…」。 */}
                    <span className="s2-sl-name">{item.base}</span>
                    {/* 列表行里角标放不下，那行信息还留在文字这一侧。 */}
                    {view === 'list' ? (
                        <span className="s2-sl-meta">
                            <Icon name={KIND_ICON[item.kind]} size={11} />
                            {t(KIND_LABEL[item.kind])}
                            {unrendered
                                ? <em className="s2-sl-chip">{t('未渲染')}</em>
                                : <span className="s2-sl-time">{clock(lengthOf(item))}</span>}
                        </span>
                    ) : null}
                    {/* 搜索时不分文件夹，那就得写清楚这条在哪儿。 */}
                    {searching && item.folder ? (
                        <span className="s2-sl-where">{item.folder.split(SEP).join(' / ')}</span>
                    ) : null}
                </div>
            </div>
        );
    };

    /** 面包屑的每一段：`全部 / 鼓组 / 循环`。 */
    const crumbs = useMemo(() => {
        const out: {label: string; at: string}[] = [{label: t('全部'), at: ''}];
        if (path) {
            let sofar = '';
            for (const part of path.split(SEP)) {
                sofar = sofar ? `${sofar}${SEP}${part}` : part;
                out.push({label: part, at: sofar});
            }
        }
        return out;
    }, [path]);

    const newFolderHere = (parent = path): string => {
        const made = onNewFolder(parent ? `${parent}${SEP}${t('新文件夹')}` : t('新文件夹'));
        if (made) {
            // 建完直接进改名状态：不弹对话框，也不留一个叫「新文件夹」的东西。
            setPath(parent);
            setFolderRenaming(made);
        }
        return made;
    };

    /* ======================================================================
     * 右键菜单
     *
     * 三份：空白处、一条声音、一个文件夹。三份都遵守同一套规矩：
     *
     * 1. **第一项是最常做的那件事**，不按字母也不按危险程度排。声音是"试听"，
     *    文件夹是"打开"，空白处是"新建乐曲"。
     * 2. **不适用的项留着并置灰**，不删掉 —— 位置会动的菜单每次都得重读一遍，
     *    而且"这里为什么没有导出 MIDI"这个问题，置灰能回答，消失不能。
     * 3. **有快捷键的写在右边**。菜单在这儿的另一半作用是教键盘：一个人打开
     *    两次「删除」看见旁边写着 Delete，第三次就不开菜单了。
     * 4. **删除永远在最后、红色、上面有分隔线**。手滑代价最高的那一项，离别的
     *    项最远。
     * 5. 需要挑目标的（移动到哪个文件夹）**原地换成第二层菜单**，不做飞出子菜单
     *    ——飞出子菜单在触摸板上很难对准，而这里的层级只有一层，不值得。
     * ==================================================================== */

    const icon = (name: IconName): React.ReactNode => <Icon name={name} size={14} />;

    const openMenu = (e: React.MouseEvent, items: ContextMenuItem[]): void => {
        e.preventDefault();
        e.stopPropagation();
        setMenu({x: e.clientX, y: e.clientY, items, scope: 'sound.list', subject: {targetId}});
    };

    /** 一条声音的菜单。`at` 是打开的位置，第二层菜单要在原地展开。 */
    const soundMenu = (at: {x: number; y: number}, item: SoundListItem): ContextMenuItem[] => {
        const playing = preview.playing && preview.key === keyOf(item);
        const unrendered = isUnrendered(item);

        /** 「移动到」的第二层：顶层 + 全部文件夹，外加一条回上一层。 */
        const moveMenu = (): ContextMenuItem[] => [
            {
                label: t('返回'),
                icon: icon('back'),
                onClick: () => setMenu({x: at.x, y: at.y, items: soundMenu(at, item)})
            },
            {
                label: t('顶层'),
                icon: icon('folder'),
                border: true,
                disabled: !item.folder,
                onClick: () => onMove(item.index, '')
            },
            ...folders.map(f => ({
                label: f.split(SEP).join(' / '),
                icon: icon('folder'),
                disabled: f === item.folder,
                onClick: () => onMove(item.index, f)
            }))
        ];

        return [
            {
                label: playing ? t('停止试听') : t('试听'),
                icon: icon(playing ? 'stop' : 'play'),
                hint: t('空格'),
                disabled: unrendered,
                onClick: () => play(item)
            },
            {
                label: t('打开编辑器'),
                icon: icon('pencil'),
                hint: t('双击'),
                onClick: () => onOpen(item.index)
            },
            {
                label: unrendered ? t('渲染成音频') : t('重新渲染'),
                icon: icon('save'),
                border: true,
                // 只有乐曲有音符可烤；采样和音色本来就已经是音频。
                disabled: item.kind !== 'score',
                onClick: () => onRender(item.index)
            },
            {
                /*
                 * 把这段音频做成一个能弹的乐器。
                 *
                 * 放在这里而不是只留「新建音色」那条路：手上已经有一段声音的
                 * 时候，"用它做个乐器"才是脑子里那句话；再让人去新建一个空音色、
                 * 回头再来找这段声音，中间隔了三步。
                 *
                 * 只看**有没有真的音频**，不看它是采样还是乐曲。
                 *
                 * 一首渲染过的乐曲同样是一段能拿来当音源的声音（拿自己写的一段
                 * 和弦做成乐器是很自然的用法）。而没渲染过的乐曲，音频只是一帧
                 * 静音的壳 —— 那个才是真正要挡住的，`unrendered` 就是它。
                 */
                label: t('做成乐器'),
                icon: icon('knob'),
                border: true,
                disabled: unrendered || !onMakeInstrument,
                onClick: () => onMakeInstrument?.(item.index)
            },
            {
                label: t('重命名'),
                icon: icon('pencil'),
                hint: 'F2',
                border: true,
                onClick: () => {
                    setSelected(item.index);
                    setRenaming(true);
                }
            },
            {
                label: t('创建副本'),
                icon: icon('copy'),
                onClick: () => onDuplicate(item.index)
            },
            ...(cloudBackpack() && targetId ? [{
                label: t('添加到云背包'),
                onClick: () => addToBackpack(async () => [await soundUpload(targetId, item.index)])
            }] : []),
            /*
             * 这段声音别的角色也在用时才给：分开之后编辑器里的改动只落在这个角色上。
             * 引用数从快照读（不是 hook，菜单是在事件里拼的）。
             */
            ...(onFork && item.libraryId && getLibrarySnapshot().usesOf(item.libraryId) > 1 ? [{
                label: t('改为独立副本'),
                icon: icon('copy'),
                hint: t('共用 {p} 处', {p: getLibrarySnapshot().usesOf(item.libraryId)}),
                onClick: () => onFork(item.index)
            }] : []),
            {
                label: t('移动到…'),
                icon: icon('folder'),
                /*
                 * 一个文件夹都没有、而且这条本来就在顶层时，这一项无处可去。
                 * 仍然留着并置灰 —— 它顺带告诉了用户"这里是可以分文件夹的"。
                 */
                disabled: !folders.length && !item.folder,
                onClick: () => setMenu({x: at.x, y: at.y, items: moveMenu()})
            },
            {
                label: t('导出 WAV…'),
                icon: icon('download'),
                border: true,
                disabled: unrendered,
                onClick: () => onExport(item.index, 'wav')
            },
            {
                label: t('导出 MIDI…'),
                icon: icon('download'),
                disabled: item.kind !== 'score',
                onClick: () => onExport(item.index, 'midi')
            },
            {
                /*
                 * 排在两个导出下面：它是"导出"这一族里最重的一个（要把每条轨
                 * 各渲一遍），放在最后，顺手点错的机会最小。
                 */
                label: t('导出分轨…'),
                icon: icon('download'),
                disabled: item.kind !== 'score',
                onClick: () => onExportStems(item.index)
            },
            {
                label: t('删除'),
                icon: icon('trash'),
                hint: 'Delete',
                border: true,
                dangerous: true,
                onClick: () => onDelete(item.index)
            }
        ];
    };

    /** 一个文件夹的菜单。 */
    const folderMenu = (folder: string): ContextMenuItem[] => {
        const n = folderCounts.get(folder) ?? 0;
        return [
            {
                label: t('打开'),
                icon: icon('folder'),
                hint: t('{n} 条', {n}),
                onClick: () => setPath(folder)
            },
            {
                label: t('重命名'),
                icon: icon('pencil'),
                hint: 'F2',
                border: true,
                onClick: () => setFolderRenaming(folder)
            },
            {
                label: t('新建子文件夹'),
                icon: icon('plus'),
                onClick: () => newFolderHere(folder)
            },
            {
                label: t('移出到上一层'),
                icon: icon('back'),
                // 已经在顶层的文件夹没有"上一层"可去。
                disabled: !folderParent(folder),
                onClick: () => onMoveFolder(folder, folderParent(folderParent(folder)))
            },
            {
                label: n ? t('删除文件夹及其中的 {n} 条', {n}) : t('删除文件夹'),
                icon: icon('trash'),
                border: true,
                dangerous: true,
                onClick: () => {
                    if (!n || window.confirm(
                        t('删除文件夹「{p}」及其中的 {n} 条声音？', {p: folderBase(folder), n})
                    )) {
                        onDeleteFolder(folder);
                    }
                }
            }
        ];
    };

    /** 空白处的菜单：站在这一层能做什么。 */
    const blankMenu = (): ContextMenuItem[] => [
        ...addItems.map(a => ({label: a.label, icon: icon(a.icon), onClick: a.run, disabled: a.disabled})),
        {
            label: t('新建文件夹'),
            icon: icon('folder'),
            border: true,
            onClick: () => newFolderHere()
        },
        /*
         * 站在某个文件夹里时，"这个文件夹本身"的操作也放进来。
         *
         * 进去之后想给它改名却要先退出去、在一屏格子里找到那一格、再右键，
         * 是这套界面里最没道理的一段路。
         */
        ...(path ? [
            {
                label: t('重命名「{p}」', {p: folderBase(path)}),
                icon: icon('pencil'),
                border: true,
                onClick: () => {
                    setPath(folderParent(path));
                    setFolderRenaming(path);
                }
            },
            {
                label: t('删除「{p}」', {p: folderBase(path)}),
                icon: icon('trash'),
                dangerous: true,
                onClick: () => {
                    const n = folderCounts.get(path) ?? 0;
                    if (!n || window.confirm(
                        t('删除文件夹「{p}」及其中的 {n} 条声音？', {p: folderBase(path), n})
                    )) {
                        setPath(folderParent(path));
                        onDeleteFolder(path);
                    }
                }
            }
        ] : [])
    ];

    return (
        <div
            className={`s2-sl${dragFiles && dropInto !== null ? ' is-drop' : ''}`}
            tabIndex={0}
            onKeyDown={onKeyDown}
        >
            {/* ---- 顶栏 ---- */}
            <div className="s2-sl-top">
                <span className="s2-sl-title">{t('声音')}</span>
                <span className="s2-sl-count">{items.length}</span>

                <label className="s2-sl-search">
                    <Icon name="search" size={13} />
                    <input
                        type="text"
                        value={query}
                        placeholder={t('搜索全部文件夹')}
                        onChange={e => setQuery(e.target.value)}
                    />
                    {query ? (
                        <Btn icon="close" size="sm" title={t('清除搜索')} onClick={() => setQuery('')} />
                    ) : null}
                </label>

                <select
                    className="s2-sl-sort"
                    value={sort}
                    title={t('排序')}
                    onChange={e => setSort(e.target.value as SortKey)}
                >
                    {SORTS.map(s => <option key={s.value} value={s.value}>{t(s.label)}</option>)}
                </select>

                <div className="s2-sl-views">
                    <Btn
                        icon="grid" size="sm" title={t('网格')}
                        on={view === 'grid'} onClick={() => setView('grid')}
                    />
                    <Btn
                        icon="row" size="sm" title={t('列表')}
                        on={view === 'list'} onClick={() => setView('list')}
                    />
                </div>

                <Btn
                    icon="folder"
                    title={t('在当前文件夹中新建文件夹')}
                    onClick={() => newFolderHere()}
                >{t('新建文件夹')}</Btn>

                {/*
                  * 添加菜单锚在按钮**下面**。
                  *
                  * 上一版是从页面底边往上弹一列通栏按钮，占满整个宽度，看着像界面
                  * 坏了 —— 而且它离"我想加一条声音"这个念头出现的地方（右上角）最远。
                  */}
                <AddMenu items={addItems} />
            </div>

            {/*
              * 面包屑。
              *
              * 只在进了文件夹之后出现 —— 顶层永远显示一条「全部」是一行没有信息的
              * 装饰。每一段都是**落点**：把卡片拖到上一层的名字上就是移出去。
              */}
            {path && !searching ? (
                <div className="s2-sl-crumbs">
                    {crumbs.map((c, i) => (
                        <React.Fragment key={c.at || 'root'}>
                            {i ? <span className="s2-sl-crumb-sep">{'/'}</span> : null}
                            <button
                                type="button"
                                className={`s2-sl-crumb${dropInto === c.at ? ' is-over' : ''}`}
                                onClick={() => setPath(c.at)}
                                onContextMenu={e => openMenu(
                                    e, c.at ? folderMenu(c.at) : blankMenu()
                                )}
                                {...dropTarget(c.at)}
                            >{c.label}</button>
                        </React.Fragment>
                    ))}
                </div>
            ) : null}

            {/* ---- 主体 ---- */}
            <div
                className={`s2-sl-body${dropInto === path && !dragFiles ? ' is-over' : ''}`}
                onContextMenu={e => openMenu(e, blankMenu())}
                {...dropTarget(path)}
            >
                {childFolders.length || shown.length ? (
                    /*
                     * key 里带着"现在看的是哪一批"：换文件夹、改搜索词、切视图
                     * 都会让这一整块重挂一次，入场动画自然重放，不用手写一套
                     * "内容变了要放动画"的状态机。
                     */
                    <div
                        key={`${view}:${path}:${query.trim()}`}
                        className={view === 'grid' ? 's2-sl-grid' : 's2-sl-rows'}
                    >
                        {childFolders.map(folderCard)}
                        {shown.map(soundCard)}
                    </div>
                ) : searching ? (
                    <Empty icon="search">{t('没有名称包含「{query}」的声音。', {query})}</Empty>
                ) : (
                    /*
                     * 空状态里摆的是**添加声音的全部六条路**，不是其中一条。
                     *
                     * 上一版这里只有「新建乐曲」，于是一个空文件夹能干的事看起来
                     * 就只有自制音乐 —— 而这一屏正是最需要把出路摆全的时候：
                     * 页面上没有别的东西可点，这几个按钮就是唯一的下一步。
                     * 顶栏那个下拉里有什么，这里就有什么。
                     */
                    <Empty
                        icon={path ? 'folder' : 'mic'}
                        action={
                            <div className="s2-sl-empty-acts">
                                <AddMenu items={addItems} />
                                <Btn
                                    icon="folder"
                                    onClick={() => newFolderHere()}
                                >{path ? t('子文件夹') : t('新建文件夹')}</Btn>
                            </div>
                        }
                    >
                        {path ? (
                            <>
                                {t('这个文件夹是空的。')}<br />
                                {t('可在此新建，或从其他位置拖入声音。')}
                            </>
                        ) : (
                            <>
                                {t('这个角色还没有声音。')}<br />
                                {t('可编写乐曲、导入 MIDI，或拖入音频文件。')}
                            </>
                        )}
                    </Empty>
                )}
            </div>

            {/* 拖过来的东西松手会发生什么，说清楚。 */}
            {(libOver || copyOver) && dropInto !== null ? (
                <div className="s2-sl-drop-hint">
                    {`${copyOver ? t('复制到') : t('加到')} ${targetName || t('这个角色')}`}
                </div>
            ) : null}

            {/* ---- 底栏：选中那条的详情 + 播放条 ---- */}
            {current ? (
                <Detail
                    item={current}
                    folders={folders}
                    playing={preview.playing && preview.key === keyOf(current)}
                    position={position}
                    duration={preview.duration}
                    renaming={renaming}
                    menuOpen={menuOpen}
                    moving={moving}
                    busy={rendering?.index === current.index}
                    onSetRenaming={setRenaming}
                    onRename={base => {
                        setRenaming(false);
                        if (base && base !== current.base) {
                            onRename(current.index, base);
                        }
                    }}
                    onPlay={() => play(current)}
                    onSeek={sec => {
                        const buffer = bufferOf(current.index);
                        if (buffer) {
                            playPreview(keyOf(current), buffer, sec);
                        }
                    }}
                    onOpen={() => onOpen(current.index)}
                    onRender={() => onRender(current.index)}
                    onDuplicate={() => onDuplicate(current.index)}
                    onExport={as => onExport(current.index, as)}
                    onDelete={() => onDelete(current.index)}
                    onMove={folder => {
                        setMoving(false);
                        setMenuOpen(false);
                        onMove(current.index, folder);
                    }}
                    onMenu={setMenuOpen}
                    onMoving={setMoving}
                />
            ) : (
                <div className="s2-sl-foot is-hint">
                    {items.length ? t('单击试听，双击编辑，右键查看更多操作，拖到文件夹上可归类') : ''}
                </div>
            )}

            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </div>
    );
};

/* ======================================================================
 * 底栏
 * ==================================================================== */

const Detail: React.FC<{
    item: SoundListItem;
    folders: string[];
    playing: boolean;
    position: Seconds;
    duration: Seconds;
    renaming: boolean;
    menuOpen: boolean;
    moving: boolean;
    busy: boolean;
    onSetRenaming: (v: boolean) => void;
    onRename: (base: string) => void;
    onPlay: () => void;
    onSeek: (sec: Seconds) => void;
    onOpen: () => void;
    onRender: () => void;
    onDuplicate: () => void;
    onExport: (as: 'wav' | 'midi') => void;
    onDelete: () => void;
    onMove: (folder: string) => void;
    onMenu: (open: boolean) => void;
    onMoving: (open: boolean) => void;
}> = ({
    item, folders, playing, position, duration, renaming, menuOpen, moving, busy,
    onSetRenaming, onRename, onPlay, onSeek, onOpen, onRender,
    onDuplicate, onExport, onDelete, onMove, onMenu, onMoving
}) => {
    const unrendered = isUnrendered(item);
    const total = playing && duration > 0 ? duration : lengthOf(item);
    const bar = useRef<HTMLDivElement | null>(null);

    /** 点进度条上任意一处就从那儿放。没在放的时候点也一样 —— 那正是"从中间听"。 */
    const seekAt = (clientX: number): void => {
        const box = bar.current?.getBoundingClientRect();
        if (!box || total <= 0 || unrendered) {
            return;
        }
        onSeek(Math.max(0, Math.min(total, ((clientX - box.left) / box.width) * total)));
    };

    return (
        <div className="s2-sl-foot">
            <button
                type="button"
                className="s2-sl-foot-play"
                title={unrendered ? t('渲染成音频') : (playing ? t('停止') : t('试听'))}
                onClick={unrendered ? onRender : onPlay}
            >
                <Icon
                    name={busy ? 'loop' : (unrendered ? 'save' : (playing ? 'stop' : 'play'))}
                    size={17}
                    className={busy ? 'is-busy' : undefined}
                />
            </button>

            <div className="s2-sl-foot-main">
                <div className="s2-sl-foot-line">
                    {renaming ? (
                        <input
                            className="s2-sl-foot-name is-edit"
                            defaultValue={item.base}
                            autoFocus
                            onBlur={e => onRename(e.target.value.trim())}
                            onKeyDown={e => {
                                // 输入法选词的那一下回车不是确认。
                                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                                    return;
                                }
                                if (e.key === 'Enter') {
                                    (e.target as HTMLInputElement).blur();
                                } else if (e.key === 'Escape') {
                                    // 收起时的失焦会走 onBlur 提交：先把字放回原样，Esc 才是取消。
                                    (e.target as HTMLInputElement).value = item.base;
                                    onSetRenaming(false);
                                }
                            }}
                        />
                    ) : (
                        <button
                            type="button"
                            className="s2-sl-foot-name"
                            title={t('{base}（点击重命名）', {base: item.base})}
                            onClick={() => onSetRenaming(true)}
                        >{item.base}</button>
                    )}
                    <span className="s2-sl-foot-meta">
                        {item.folder ? `${item.folder.split(SEP).join(' / ')} · ` : ''}
                        {t(KIND_LABEL[item.kind])}
                        {unrendered
                            ? t(' · 尚未渲染为音频')
                            : ` · ${clock(total)} · ${(item.rate / 1000).toFixed(1)} kHz`}
                    </span>
                </div>

                {/* 进度条。还没渲染的乐曲没有进度可言，画成一条灰底就行。 */}
                <div
                    className={`s2-sl-bar${unrendered ? ' is-off' : ''}`}
                    ref={bar}
                    role="slider"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(total)}
                    aria-valuenow={Math.round(position)}
                    tabIndex={-1}
                    onPointerDown={e => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        seekAt(e.clientX);
                    }}
                    onPointerMove={e => {
                        if (e.buttons === 1) {
                            seekAt(e.clientX);
                        }
                    }}
                >
                    <div
                        className="s2-sl-bar-fill"
                        style={{width: total > 0 ? `${(position / total) * 100}%` : '0%'}}
                    />
                </div>
            </div>

            <span className="s2-sl-foot-clock">
                {`${clock(playing ? position : 0)} / ${clock(total)}`}
            </span>

            <Btn icon="pencil" onClick={onOpen}>{t('编辑')}</Btn>
            {item.kind === 'score' ? (
                <Btn
                    icon="save"
                    variant={unrendered ? 'primary' : 'default'}
                    title={unrendered
                        ? t('将乐曲渲染为音频，之后才能在 Scratch 中播放')
                        : t('修改音符后重新渲染')}
                    onClick={onRender}
                >{unrendered ? t('渲染') : t('重新渲染')}</Btn>
            ) : null}

            <div className="s2-sl-more" onPointerDown={e => e.stopPropagation()}>
                <Btn icon="more" title={t('更多')} onClick={() => onMenu(!menuOpen)} />
                {menuOpen ? (
                    <div className="s2-sl-drop is-up">
                        {/*
                          * 「移动到」摊开成一列文件夹，不弹对话框 —— 一个角色的
                          * 文件夹是屈指可数的几个，让人从里面挑比让人**打**出路径
                          * 可靠得多（打错一个字就是新建一个文件夹）。
                          */}
                        <button
                            type="button"
                            className="s2-sl-drop-item"
                            onClick={e => {
                                e.stopPropagation();
                                onMoving(!moving);
                            }}
                        >
                            <Icon name="folder" size={14} />
                            {t('移动到')}
                            <Icon name="chevron" size={12} className="s2-sl-drop-arrow" />
                        </button>
                        {moving ? (
                            <div className="s2-sl-sub">
                                <button
                                    type="button"
                                    className="s2-sl-drop-item"
                                    disabled={!item.folder}
                                    onClick={() => onMove('')}
                                >{t('顶层')}</button>
                                {folders.map(f => (
                                    <button
                                        key={f}
                                        type="button"
                                        className="s2-sl-drop-item"
                                        disabled={f === item.folder}
                                        onClick={() => onMove(f)}
                                    >{f.split(SEP).join(' / ')}</button>
                                ))}
                            </div>
                        ) : null}
                        <div className="s2-sl-drop-sep" />
                        <button
                            type="button"
                            className="s2-sl-drop-item"
                            onClick={() => {
                                onMenu(false);
                                onDuplicate();
                            }}
                        ><Icon name="copy" size={14} />{t('创建副本')}</button>
                        <button
                            type="button"
                            className="s2-sl-drop-item"
                            onClick={() => {
                                onMenu(false);
                                onExport('wav');
                            }}
                        ><Icon name="download" size={14} />{t('导出 WAV')}</button>
                        {item.kind === 'score' ? (
                            <button
                                type="button"
                                className="s2-sl-drop-item"
                                onClick={() => {
                                    onMenu(false);
                                    onExport('midi');
                                }}
                            ><Icon name="download" size={14} />{t('导出 MIDI')}</button>
                        ) : null}
                        <div className="s2-sl-drop-sep" />
                        <button
                            type="button"
                            className="s2-sl-drop-item is-danger"
                            onClick={() => {
                                onMenu(false);
                                onDelete();
                            }}
                        ><Icon name="trash" size={14} />{t('删掉')}</button>
                    </div>
                ) : null}
            </div>
        </div>
    );
};

export default SoundList;
