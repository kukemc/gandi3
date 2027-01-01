import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ExtensionEntry, ExtensionTag} from './catalogue';
import {canUninstall, install, uninstall, uninstallLockReason, useExtensionLibrary}
    from './library';
import {toggleFavorite, useFavorites} from './favorites';
import {useScenes} from '@/scenes/useScenes';
import {useSettings} from '@/settings';
import docIcon from '@/ui/icons/doc.svg';
import {useDismissBlocklyChaff} from '@/ui/blocklyChaff';
import {releaseThumbStage} from '@/blocks/blockThumbs';
import ExtensionDetail from './ExtensionDetail';
import {hasMarketplace} from './marketplace';
import {extensionDocsURL} from '@/config/site';
import './library.css';
import {t as i18nT, tm} from '@/i18n';
import {docsLink} from '@/i18n/docs';

/**
 * The extension library.
 *
 * The bones are Gandi 2.0's, because they are the right bones: a search box
 * over a row of category pills carrying counts, and a wide grid of cards --
 * cover, the extension's own icon tucked into the cover's corner, name, blurb,
 * author, and a full-width install button.
 *
 * What is different is that it moves.  This is the one page in the editor that
 * is a shop window rather than a tool, the only screen a person looks at
 * without already knowing what they came for, so it is worth the frames: an
 * aurora drifting behind everything, cards that light up under the pointer and
 * lean very slightly towards it, a pill whose fill grows from the middle, and
 * an install button that sweeps while it works.
 *
 * All of the motion is transform and opacity -- nothing here asks the browser
 * to lay the page out again -- and all of it is off under
 * `prefers-reduced-motion`.  See library.css.
 */

const TAG_LABELS: Record<string, string> = {
    installed: tm('已安装'),
    favorites: tm('收藏'),
    all: tm('全部'),
    beginner: tm('新手推荐'),
    scratch: tm('原版扩展'),
    gandi: tm('Gandi 扩展'),
    developer: tm('社区扩展'),
    custom: tm('自定义扩展'),
    developing: tm('开发中的扩展'),
    experimental: tm('实验性扩展')
};

const TAG_ORDER: ExtensionTag[] =
    ['scratch', 'gandi', 'developer', 'custom', 'developing', 'experimental'];

/** 不是扩展自己声明的分类，而是按这个人的情况算出来的那几个丸子。 */
const VIRTUAL_TAGS = new Set(['installed', 'favorites', 'all', 'beginner']);

/** The extensions 2.0 recommends to someone starting out, by id. */
const BEGINNER = [
    'GandiQuake', 'box2d', 'GandiAchievementAndLeaderboard', 'GandiDolly',
    'witCat.dollyPro', 'GandiFermi', 'CCWCanvasV2', 'CCWData', 'Gandi4DPocket',
    'CCWSugar', 'GandiPureMath', 'GandiEconomy', 'GandiJoystick', 'GandiTerminal',
    'Consoles', 'lazyMusic', 'GandiMedia', 'GandiAsyncAssetManager'
];

/** 「文档中心」指向哪由部署决定（config/site.ts），没配置就不画这个链接。 */
const DOCS = extensionDocsURL();

/** 卡片上要画的署名：优先用带主页的那张表，没有就把 collaborator 当一个人。 */
const authorsOf = (entry: ExtensionEntry): Array<{name: string; url?: string}> => {
    if (entry.collaborators?.length) {
        return entry.collaborators;
    }
    return entry.collaborator ? [{name: entry.collaborator}] : [];
};

/**
 * How many cards get a staggered entrance before the rest simply appear.
 *
 * At 28ms apart, ninety-three cards would mean the last one arriving two and a
 * half seconds after the first -- which stops reading as a flourish and starts
 * reading as a slow page.  The eye only follows the first screenful anyway.
 */
const STAGGER_CAP = 14;

/**
 * 一次挂多少张卡片，以及滚到底再补多少。
 *
 * 九十三张卡片、九十三张封面图全挂在文档里，滚动时每一帧浏览器都要走一遍它们 ——
 * 而同屏最多看得见十二张。分批之后首屏只有二十四张，剩下的滚到跟前再来。
 *
 * 试过 `content-visibility: auto`（本该正是干这个的），实测反而更慢；原因写在
 * library.css 里 `.extlib-card` 那一段。
 */
const FIRST_BATCH = 24;
const NEXT_BATCH = 16;

/** 条目在列表里的身份：「自定义扩展」那张没有 id，用名字顶。 */
const keyOf = (entry: ExtensionEntry): string => entry.id || `url:${entry.name}`;

const ExtensionLibrary: React.FC<{onClose: () => void}> = ({onClose}) => {
    const {entries, loaded, refresh} = useExtensionLibrary();
    /** 开着详情的那张卡片（keyOf）；详情里的积木预览见 ExtensionDetail。 */
    const [detailKey, setDetailKey] = useState<string | null>(null);
    // 场景扩展的卸载按钮跟着场景数走：库开着的时候新建了场景，按钮也要变灰。
    const {scenes} = useScenes();
    /*
     * 精简动效下连跟踪都不做。
     *
     * 倾斜、光斑、封面视差在 CSS 那边已经被关掉了（library.css 末尾那一段），但写
     * 变量这件事本身也不便宜：指针在卡片上动一下就是一次 rAF 加四次 setProperty，
     * 而那四个值此刻没有任何规则在读。没人读就别写。
     */
    const {reducedEffects} = useSettings();
    const favorites = useFavorites();
    const favored = useMemo(() => new Set(favorites), [favorites]);
    const [tag, setTag] = useState<string>('all');
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    /** Just finished installing, for the one-shot ring; cleared on a timer. */
    const [cheered, setCheered] = useState<string | null>(null);
    const [urlPromptEntry, setUrlPromptEntry] = useState<ExtensionEntry | null>(null);
    const [urlPromptValue, setUrlPromptValue] = useState('');
    const [sourcePromptValue, setSourcePromptValue] = useState('');
    const urlPromptInput = useRef<HTMLInputElement>(null);
    const pendingFile = useRef<File | null>(null);
    const [fileError, setFileError] = useState(false);
    const grid = useRef<HTMLDivElement>(null);

    /*
     * The pointer, handed to the cards as two numbers.
     *
     * One listener on the grid rather than ninety-three on the cards, and one
     * write per frame rather than one per sample: a 1000Hz mouse delivers
     * several moves per frame and each one would otherwise set a custom
     * property, which is a style recalculation apiece.
     */
    const frame = useRef(0);
    const at = useRef<{x: number; y: number} | null>(null);
    /**
     * 正亮着的那张卡片，连同它里面真正要用这些变量的两个元素和它的尺寸。
     *
     * 三样都在进卡片的那一下查好存住：`querySelector` 和 `getBoundingClientRect`
     * 都不该每帧做一次 —— 后者还是一次强制布局。卡片的位置在悬停期间不会变（抬起
     * 和倾斜都是 transform，不动布局），所以量一次就够。
     */
    const lit = useRef<{
        card: HTMLElement;
        spot: HTMLElement | null;
        art: HTMLElement | null;
        box: DOMRect;
    } | null>(null);

    const clear = (): void => {
        const now = lit.current;
        if (!now) {
            return;
        }
        for (const el of [now.card, now.art]) {
            el?.style.removeProperty('--tx');
            el?.style.removeProperty('--ty');
        }
        lit.current = null;
    };

    const paint = useCallback(() => {
        frame.current = 0;
        const now = lit.current;
        const pointer = at.current;
        if (!now || !pointer) {
            return;
        }
        const x = pointer.x - now.box.left;
        const y = pointer.y - now.box.top;
        // -1..1 from the middle, which is what the lean is in terms of.
        const tx = `${(x / now.box.width) * 2 - 1}`;
        const ty = `${(y / now.box.height) * 2 - 1}`;
        /*
         * 写在真正用它的那个元素上，一个变量都不多写。
         *
         * 这四个变量声明了 `inherits: false`（见 library.css），所以谁用写给谁；
         * 全写在卡片上的话后代根本读不到。
         */
        now.card.style.setProperty('--tx', tx);
        now.card.style.setProperty('--ty', ty);
        if (now.spot) {
            now.spot.style.setProperty('--mx', `${x}px`);
            now.spot.style.setProperty('--my', `${y}px`);
        }
        if (now.art) {
            now.art.style.setProperty('--tx', tx);
            now.art.style.setProperty('--ty', ty);
        }
    }, []);

    const track = useCallback((e: React.PointerEvent) => {
        // 认外面那一格（不动的），不认卡片本身（抬起、倾斜之后边缘会从指针底下挪开），见 library.css 的 .extlib-cell。
        const cell = (e.target as HTMLElement).closest?.('.extlib-cell') as HTMLElement | null;
        const card = cell?.querySelector<HTMLElement>(':scope > .extlib-card') ?? null;
        if (card !== lit.current?.card) {
            // Leave the card behind flat rather than frozen mid-lean.
            clear();
            if (cell && card) {
                lit.current = {
                    card,
                    spot: card.querySelector('.extlib-spot'),
                    art: card.querySelector('.extlib-art'),
                    box: cell.getBoundingClientRect()
                };
            }
        }
        if (!card) {
            return;
        }
        at.current = {x: e.clientX, y: e.clientY};
        if (!frame.current) {
            frame.current = requestAnimationFrame(paint);
        }
    }, [paint]);

    const untrack = useCallback(() => {
        clear();
        at.current = null;
    }, []);

    useEffect(() => () => {
        if (frame.current) {
            cancelAnimationFrame(frame.current);
        }
    }, []);

    // 整页盖上来之前，积木里开着的输入框 / 下拉 / 右键菜单先收掉（它们的层级比这一页高）。
    useDismissBlocklyChaff();

    // 详情里画积木用的离屏工作区，只在这一页开着时留着（同积木栏设置页）。
    useEffect(() => releaseThumbStage, []);

    // Escape closes it, as it does every other overlay in the editor.
    // 一层一层来：网址输入框 → 详情 → 整个扩展库。
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape' && !e.defaultPrevented) {
                if (urlPromptEntry) {
                    setUrlPromptEntry(null);
                    return;
                }
                if (detailKey) {
                    setDetailKey(null);
                    return;
                }
                onClose();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, urlPromptEntry, detailKey]);

    useEffect(() => {
        if (urlPromptEntry) {
            window.requestAnimationFrame(() => urlPromptInput.current?.focus());
        }
    }, [urlPromptEntry]);

    const tags = useMemo(() => {
        const declared = new Map<string, number>();
        for (const entry of entries) {
            declared.set(entry.tag, (declared.get(entry.tag) ?? 0) + 1);
        }
        const rest = TAG_ORDER
            .filter(name => declared.has(name))
            .map(name => ({name: name as string, count: declared.get(name) ?? 0}));
        const beginner = entries.filter(e => BEGINNER.includes(e.id)).length;
        return [
            {name: 'installed', count: entries.filter(e => e.id && loaded.has(e.id)).length},
            // 一个都没收藏也摆着：不然没人知道有这个功能。点进去是一句怎么收藏。
            {name: 'favorites', count: entries.filter(e => e.id && favored.has(e.id)).length},
            {name: 'all', count: entries.length},
            // 推荐的都在官方扩展服务里；没配置服务的部署一个都没有，就不摆一个空分类
            ...(beginner > 0 ? [{name: 'beginner', count: beginner}] : []),
            ...rest
        ];
    }, [entries, loaded, favored]);

    /** 当前这一批挂了多少张；换分类或改搜索词就退回第一批。 */
    const [batch, setBatch] = useState(FIRST_BATCH);
    useEffect(() => setBatch(FIRST_BATCH), [tag, query]);

    const matched = useMemo(() => {
        const needle = query.trim().toLowerCase();
        const hits = entries.filter(e => {
            if (tag === 'installed' && !(e.id && loaded.has(e.id))) {
                return false;
            }
            if (tag === 'favorites' && !(e.id && favored.has(e.id))) {
                return false;
            }
            if (tag === 'beginner' && !BEGINNER.includes(e.id)) {
                return false;
            }
            if (!VIRTUAL_TAGS.has(tag) && e.tag !== tag) {
                return false;
            }
            if (!needle) {
                return true;
            }
            // 译文和原文都搜：英文界面里搜「音乐」也找得到 Music。
            return `${i18nT(e.name)} ${e.name} ${i18nT(e.description)} ${e.description} ${
                e.collaborator ?? ''} ${authorsOf(e).map(a => a.name).join(' ')}`
                .toLowerCase()
                .includes(needle);
        });
        if (tag === 'favorites') {
            // 「收藏」一栏按收藏的先后排，最近收的在前，而不是按目录里的顺序。
            hits.sort((a, b) => favorites.indexOf(a.id) - favorites.indexOf(b.id));
        }
        return hits;
    }, [entries, tag, query, loaded, favored, favorites]);

    const detailEntry = useMemo(
        () => (detailKey ? entries.find(e => keyOf(e) === detailKey) ?? null : null),
        [detailKey, entries]);
    useEffect(() => {
        // 开着详情时条目没了（扩展服务重读之类）：别留一个看不见的「详情」吃掉下一次 Esc
        if (detailKey && !detailEntry) {
            setDetailKey(null);
        }
    }, [detailKey, detailEntry]);

    const shown = useMemo(() => matched.slice(0, batch), [matched, batch]);
    const more = matched.length - shown.length;

    /*
     * 快滚到底就再挂一批。
     *
     * 提前 900 像素动手，所以正常速度滚下去是接得上的 —— 看不到「滚到底、停一下、
     * 又冒出来一截」。这个 handler 挂在滚动容器上，滚动本身是合成器的事，它只是
     * 每帧读两个已经算好的数，不碰布局。
     */
    const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
        // 卡片的位置是进卡片那一下量的，滚动之后就不对了：指针还在同一格里时倾斜和光斑会按旧位置算，
        // 滚走的那张也会一直斜着。放平，等下一次指针移动重新量。
        clear();
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 900) {
            setBatch(n => (n >= matched.length ? n : n + NEXT_BATCH));
        }
    }, [matched.length]);

    const installEntry = (entry: ExtensionEntry, url?: string): void => {
        setFailed(null);
        setBusy(entry.id || url || '');
        install(entry, url)
            .then(() => {
                setCheered(entry.id);
                window.setTimeout(() => setCheered(now => (now === entry.id ? null : now)), 1100);
            })
            .catch((err: Error) => setFailed(err.message))
            .finally(() => {
                setBusy(null);
                refresh();
            });
    };

    const add = (entry: ExtensionEntry): void => {
        if (entry.promptForUrl) {
            pendingFile.current = null;
            setFileError(false);
            setUrlPromptValue('');
            setSourcePromptValue('');
            setUrlPromptEntry(entry);
            return;
        }
        installEntry(entry);
    };

    const submitUrlPrompt = (e: React.FormEvent): void => {
        e.preventDefault();
        if (!urlPromptEntry) {
            return;
        }
        /*
         * 三种都收：.js 网址、扩展集市的扩展 ID、集市页面地址（后两种要部署配置了集市）。
         *
         * 底下先原样交给 VM（内置和官方扩展按 id 就能找到），失败了再拿 id 去
         * 问集市要真正的代码地址；填的要是集市页面地址，先翻成 id。见 marketplace。
         */
        const typed = urlPromptValue.trim();
        const source = sourcePromptValue;
        if (!typed && !source.trim()) return;
        const entry = urlPromptEntry;
        setUrlPromptEntry(null);
        if (source.trim()) {
            installEntry(entry, `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`);
        } else {
            installEntry(entry, typed);
        }
    };

    const remove = (entry: ExtensionEntry): void => {
        setFailed(null);
        // 卸不掉的理由 uninstall 自己会提示。
        uninstall(entry.id);
        refresh();
    };

    return (
        <div className="extlib" role="dialog" aria-label={i18nT('扩展库')}>
            {/* 背景那层极光。纯装饰，不吃指针，只动 transform 和 opacity。 */}
            <div className="extlib-aurora" aria-hidden="true">
                <span className="extlib-blob is-a" />
                <span className="extlib-blob is-b" />
                <span className="extlib-blob is-c" />
                <span className="extlib-mesh" />
            </div>

            {/*
              * 关闭这件事给足了口子。
              *
              * 之前只有右上角一个 34 像素的叉，那是「知道它在那儿的人才找得到」
              * 的做法。现在三条路：这个带字的按钮、Esc、以及顶栏那个扩展库开关
              * 再点一下 —— 它开着的时候是亮的，跟旁边那排面板开关一个意思。
              *
              * 「点空白处关闭」试过，去掉了：这一整页铺满屏幕，空白处就是内容两侧
              * 那两条边，而人在这页上本来就是一路滚一路点，误关的代价（分类和搜索
              * 词全没了）比省下来那点力气大。
              */}
            <button
                type="button"
                className="extlib-close"
                onClick={onClose}
                aria-label={i18nT('关闭扩展库')}
            >
                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                    <path
                        d="M4 4l8 8M12 4l-8 8"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                    />
                </svg>
                <span className="extlib-close-text">{i18nT('关闭')}</span>
                <kbd className="extlib-kbd">Esc</kbd>
            </button>

            {/*
              * 点空白处也关。
              *
              * 只认打在滚动容器**自己**身上的那一下 —— 卡片、丸子、搜索框都是它的
              * 子元素，事件从它们身上冒上来时 target 不是它，所以不会误关。这块
              * 空白在宽屏上是内容两侧那两条几百像素的边，够大也够明确。
              */}
            {urlPromptEntry ? (
                <div className="extlib-prompt-backdrop" role="presentation">
                    <form
                        className="extlib-prompt"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="extlib-prompt-title"
                        aria-describedby="extlib-prompt-help"
                        onSubmit={submitUrlPrompt}
                    >
                        <h2 id="extlib-prompt-title">{i18nT('安装扩展')}</h2>
                        <p id="extlib-prompt-help">
                            {hasMarketplace()
                                ? i18nT('输入扩展网址，或扩展集市中的扩展 ID')
                                : i18nT('输入扩展网址')}
                        </p>
                        <input
                            ref={urlPromptInput}
                            type="text"
                            value={urlPromptValue}
                            aria-label={i18nT('扩展网址或 ID')}
                            onChange={e => {
                                pendingFile.current = null;
                                setFileError(false);
                                setSourcePromptValue('');
                                setUrlPromptValue(e.target.value);
                            }}
                        />
                        <p className="extlib-prompt-or">{i18nT('或粘贴扩展源码')}</p>
                        <textarea
                            className="extlib-prompt-source"
                            value={sourcePromptValue}
                            aria-label={i18nT('扩展源码')}
                            rows={7}
                            spellCheck={false}
                            onChange={e => {
                                pendingFile.current = null;
                                setFileError(false);
                                setUrlPromptValue('');
                                setSourcePromptValue(e.target.value);
                            }}
                        />
                        <label className="extlib-prompt-file">
                            {i18nT('从文件读取 .js 扩展')}
                            <input
                                type="file"
                                accept=".js,text/javascript,application/javascript"
                                onChange={async e => {
                                    const file = e.currentTarget.files?.[0];
                                    e.currentTarget.value = '';
                                    if (!file) return;
                                    pendingFile.current = file;
                                    setUrlPromptValue('');
                                    setSourcePromptValue('');
                                    setFileError(false);
                                    try {
                                        const contents = await file.text();
                                        if (pendingFile.current !== file) return;
                                        setSourcePromptValue(contents);
                                        setFileError(!contents.trim());
                                    } catch {
                                        if (pendingFile.current === file) setFileError(true);
                                    }
                                }}
                            />
                        </label>
                        {fileError && <p role="alert">{i18nT('无法读取扩展文件或文件为空')}</p>}
                        <p>{i18nT('仅安装可信扩展。源码会随作品保存，请勿包含密钥。')}</p>
                        <div className="extlib-prompt-actions">
                            <button
                                type="button"
                                className="extlib-prompt-cancel"
                                onClick={() => setUrlPromptEntry(null)}
                            >
                                {i18nT('取消')}
                            </button>
                            <button type="submit" className="extlib-prompt-submit"
                                disabled={!urlPromptValue.trim() && !sourcePromptValue.trim()}>
                                {i18nT('安装')}
                            </button>
                        </div>
                    </form>
                </div>
            ) : null}

            {detailEntry ? (
                <ExtensionDetail
                    entry={detailEntry}
                    tagLabel={i18nT(TAG_LABELS[detailEntry.tag] ?? detailEntry.tag)}
                    authors={authorsOf(detailEntry)}
                    installed={!!detailEntry.id && loaded.has(detailEntry.id)}
                    working={busy === (detailEntry.id || '')}
                    lockReason={detailEntry.id && loaded.has(detailEntry.id) ?
                        i18nT(uninstallLockReason(detailEntry.id, scenes.length) ?? '') || null : null}
                    onInstall={() => add(detailEntry)}
                    onRemove={() => remove(detailEntry)}
                    onClose={() => setDetailKey(null)}
                />
            ) : null}

            <div
                className="extlib-scroll"
                onScroll={onScroll}
            >
                <header className="extlib-top">
                    <h1 className="extlib-heading">
                        <span className="extlib-heading-text">{i18nT('Gandi 扩展库')}</span>
                        <span className="extlib-heading-count">{entries.length}</span>
                    </h1>
                    {DOCS ? (
                        <a className="extlib-docs" href={docsLink(DOCS)} target="_blank" rel="noopener noreferrer">
                            {i18nT('文档中心')}
                            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                                <path
                                    d="M3 6h6M6.2 3.2L9 6l-2.8 2.8"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.4"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                        </a>
                    ) : null}
                    <div className="extlib-search">
                        <svg
                            className="extlib-search-icon"
                            viewBox="0 0 20 20"
                            width="17"
                            height="17"
                            aria-hidden="true"
                        >
                            <circle
                                cx="8.6"
                                cy="8.6"
                                r="5.6"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.7"
                            />
                            <path
                                d="M12.8 12.8L17 17"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.7"
                                strokeLinecap="round"
                            />
                        </svg>
                        <input
                            placeholder={i18nT('使用扩展名、作者名、描述进行搜索')}
                            value={query}
                            aria-label={i18nT('搜索扩展')}
                            onChange={e => setQuery(e.target.value)}
                            onKeyDown={e => {
                                if (e.key === 'Escape' && query) {
                                    // 先清搜索框，别一下把整个库关了。
                                    e.stopPropagation();
                                    setQuery('');
                                }
                            }}
                        />
                        {query ? (
                            <button
                                type="button"
                                className="extlib-search-clear"
                                title={i18nT('清空')}
                                onClick={() => setQuery('')}
                            >✕</button>
                        ) : null}
                    </div>
                </header>

                <nav className="extlib-tags" aria-label={i18nT('分类')}>
                    {tags.map((t, i) => (
                        <button
                            key={t.name}
                            type="button"
                            className={`extlib-tag${tag === t.name ? ' is-on' : ''}`}
                            style={{['--i' as string]: i}}
                            aria-pressed={tag === t.name}
                            onClick={() => setTag(t.name)}
                        >
                            <span className="extlib-tag-label">
                                {i18nT(TAG_LABELS[t.name] ?? t.name)}
                            </span>
                            <span className="extlib-tag-count">{t.count}</span>
                        </button>
                    ))}
                </nav>

                {failed ? <div className="extlib-error">{failed}</div> : null}

                {/*
                  * key={tag}：换分类时整格重建，入场动画才会重放。搜索不换 key ——
                  * 每敲一个字重建九十几张卡片，那是卡顿不是动效。
                  */}
                <div
                    key={tag}
                    className="extlib-grid"
                    ref={grid}
                    onPointerMove={reducedEffects ? undefined : track}
                    onPointerLeave={reducedEffects ? undefined : untrack}
                >
                    {shown.map((entry, i) => {
                        const on = !!entry.id && loaded.has(entry.id);
                        const working = busy === (entry.id || '');
                        // 不给 is-installed：那个样式悬停时会变红说「卸载」，
                        // 而这里恰恰是卸不了。
                        const locked = on && !canUninstall(entry.id, scenes.length);
                        const starred = !!entry.id && favored.has(entry.id);
                        return (
                            <div key={keyOf(entry)} className="extlib-cell">
                                <article
                                    className={`extlib-card${on ? ' is-on' : ''}${
                                        starred ? ' is-starred' : ''}${
                                        working ? ' is-working' : ''}${
                                        cheered && cheered === entry.id ? ' is-cheering' : ''}`}
                                    style={{['--i' as string]: Math.min(i, STAGGER_CAP)}}
                                    onClick={e => {
                                        // 卡片上原有的按钮、链接（装 / 卸、文档、收藏、作者）自己管自己的点击
                                        if (!(e.target as HTMLElement).closest('a, button')) {
                                            setDetailKey(keyOf(entry));
                                        }
                                    }}
                                >
                                    <span className="extlib-ring" aria-hidden="true" />
                                    <span className="extlib-spot" aria-hidden="true" />
                                    <div className="extlib-cover">
                                        {/* decoding=async：图片解码别占主线程，
                                            不然滚动时每张新图都是一次卡顿。 */}
                                        <img
                                            className="extlib-art"
                                            src={entry.iconURL}
                                            alt=""
                                            loading="lazy"
                                            decoding="async"
                                        />
                                        <span className="extlib-sheen" aria-hidden="true" />
                                    </div>
                                    {/*
                                      * 收藏。封面右上角一颗星，收了常亮，没收的悬停时才浮出来。
                                      *
                                      * 跟图标一样放在封面外面、按卡片定位 —— 封面上悬停时图片会放大
                                      * 和平移，星要是它的子元素就会跟着一起晃。只按 URL 添加的那种
                                      * 条目没有稳定的 id，记不住，也就不给星。
                                      */}
                                    {entry.id ? (
                                        <button
                                            type="button"
                                            className={`extlib-fav${starred ? ' is-on' : ''}`}
                                            aria-pressed={starred}
                                            aria-label={starred ? i18nT('取消收藏') : i18nT('收藏')}
                                            title={starred ? i18nT('取消收藏') : i18nT('收藏')}
                                            onClick={() => toggleFavorite(entry.id)}
                                        >
                                            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
                                                <path
                                                    className="extlib-fav-star"
                                                    d="M10 2.6l2.3 4.8 5.2.7-3.8 3.6.9 5.2L10 14.4l-4.6 2.5.9-5.2L2.5 8.1l5.2-.7z"
                                                    strokeWidth="1.5"
                                                    strokeLinejoin="round"
                                                />
                                            </svg>
                                        </button>
                                    ) : null}
                                    {/*
                                      * 图标在封面**外面**。
                                      *
                                      * 它要探出封面下沿一截,而封面为了让图片能放大、
                                      * 让高光能扫过去是 `overflow: hidden` 的 ——
                                      * 放在里面的话,探出去的那半截正好被裁掉。
                                      */}
                                    {entry.insetIconURL ? (
                                        <img
                                            className="extlib-inset"
                                            src={entry.insetIconURL}
                                            alt=""
                                            loading="lazy"
                                        />
                                    ) : null}
                                    <div className="extlib-body">
                                        <div className="extlib-name">
                                            {/* 内置扩展的名字是 tm() 标的原文；官方扩展的已经按界面语言挑好，查不到键原样返回。 */}
                                            {/* 名字也是个按钮：键盘靠它打开详情，样子还是一段字 */}
                                            <button
                                                type="button"
                                                className="extlib-title extlib-title-btn"
                                                onClick={() => setDetailKey(keyOf(entry))}
                                            >{i18nT(entry.name)}</button>
                                            {entry.docURL || entry.helpLink ? (
                                                <a
                                                    className="extlib-doc"
                                                    href={docsLink(entry.docURL || entry.helpLink || '')}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    title={i18nT('说明文档')}
                                                ><img src={docIcon} alt="" /></a>
                                            ) : null}
                                            {entry.bluetoothRequired ? (
                                                <span className="extlib-flag">{i18nT('蓝牙')}</span>
                                            ) : null}
                                        </div>
                                        {/* 名字和说明在 catalogue.ts 的顶层表里（tm 标记过），在这里翻。 */}                                    <div className="extlib-desc">{i18nT(entry.description)}</div>
                                        <div className="extlib-by">
                                            {/*
                                              * 署名能点进主页。链接要挡住冒泡：卡片本身也接点击，
                                              * 不挡的话点作者名会顺手把扩展装上。
                                              */}
                                            {authorsOf(entry).map((who, i) => (
                                                <React.Fragment key={`${who.name}-${i}`}>
                                                    {i > 0 ? <span className="extlib-by-sep" aria-hidden="true" /> : null}
                                                    {who.url ? (
                                                        <a
                                                            className="extlib-by-link"
                                                            href={who.url}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title={i18nT('查看 {who} 的主页', {who: i18nT(who.name)})}
                                                            onClick={e => e.stopPropagation()}
                                                        >{i18nT(who.name)}</a>
                                                    ) : i18nT(who.name)}
                                                </React.Fragment>
                                            ))}
                                        </div>
                                        <button
                                            type="button"
                                            className={`extlib-btn${on && !locked ? ' is-installed' : ''}`}
                                            disabled={working || locked}
                                            title={locked ? i18nT(uninstallLockReason(entry.id, scenes.length) ?? '') : undefined}
                                            onClick={() => (on ? remove(entry) : add(entry))}
                                        >
                                            {/*
                                              * 「已安装 / 卸载」这一下由 CSS 换，不由 React 换。
                                              *
                                              * 以前是一个 hovered 状态：鼠标进任何一张卡片都要
                                              * setState，整格几十张卡片重新渲染一遍 —— 为的只是
                                              * 其中一张上的两个字。两个字都写出来，谁显形交给
                                              * .extlib-card:hover（见 library.css）。
                                              */}
                                            <span className="extlib-btn-text">
                                                {working ? i18nT('安装中') : on ? (
                                                    <>
                                                        <span className="extlib-btn-idle">{i18nT('已安装')}</span>
                                                        <span className="extlib-btn-hot">{i18nT('卸载')}</span>
                                                    </>
                                                ) : i18nT('安装')}
                                            </span>
                                            {working ? (
                                                <span className="extlib-btn-dots" aria-hidden="true">
                                                    <i /><i /><i />
                                                </span>
                                            ) : null}
                                        </button>
                                    </div>
                                </article>
                            </div>
                        );
                    })}
                </div>

                {/*
                  * 还没挂上来的那些。
                  *
                  * 正常滚下去是碰不到它的 —— onScroll 提前 900 像素就把下一批接上
                  * 了。它是给「一把拖到底」那种情况兜底的：与其到底了什么都没有，
                  * 不如说清楚还有多少、正在来。
                  */}
                {more > 0 ? (
                    <div className="extlib-more" aria-live="polite">
                        <span className="extlib-more-dots" aria-hidden="true"><i /><i /><i /></span>
                        {i18nT('还有')} {more} {i18nT('个')}
                    </div>
                ) : null}

                {matched.length === 0 ? (
                    <div className="extlib-empty">
                        <div className="extlib-empty-mark" aria-hidden="true" />
                        {tag === 'favorites' && !query
                            ? i18nT('尚无收藏的扩展。将指针移至卡片上，点击封面右上角的星标即可收藏。')
                            : i18nT('没有符合条件的扩展')}
                    </div>
                ) : null}
            </div>
        </div>
    );
};

export default ExtensionLibrary;
