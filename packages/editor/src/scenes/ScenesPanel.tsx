import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import ContextMenu, {type ContextMenuItem, type ContextMenuState} from '@/ui/ContextMenu';
import NameDialog from '@/ui/NameDialog';
import {
    sceneStatus, SCENE_STATUS_TEXT, useScenePending, useScenes,
    type SceneStatus, type SceneSummary
} from './useScenes';
import {refreshCurrentThumbnail, useThumbnail} from './thumbnails';
import {addScene, deleteScene, duplicateScene, editScene, exportScene, importScene, loadScene, moveScene, pauseScene, renameScene, reorderScene, resumeScene, runFromScene, sceneLabel, setEntryScene, showSceneOnly, startSceneInBackground, stopScene, supportsUnload, switchScene, unloadIdleScenes, unloadScene} from './scenes';
import './scenes.css';
import {t} from '@/i18n';

/**
 * 场景面板：一片卡片，点哪张舞台就是哪张。
 *
 * 卡片定尺寸、流式换行，面板什么形状都摆得下（排法在 scenes.css 里由容器查询
 * 决定）。当前场景靠自己的描边说话；卡片换位置时用 FLIP 滑过去，眼睛跟着卡片走
 * 就知道它去了哪。
 */

/** 拖动时只能读类型不能读内容，所以拖的是什么先写在类型里。 */
const SCENE_MIME = 'application/x-gandi-scene';

/** 删除的退场动画有多长；放完再叫 VM。 */
const LEAVE_MS = 180;

/** 卡片滑到新位置用多久。 */
const FLIP_MS = 220;

/*
 * 模块级：dock 每次重建面板列表都会重挂这个面板。
 *
 * `seenIds` 是「上一次画过的场景」，新来的才放进场动画。
 */
let seenIds = new Set<string>();

type DropSide = 'before' | 'after';

/* --- 进程动作 -------------------------------------------------------------- */

interface SceneAction {
    key: 'run' | 'resume' | 'pause' | 'stop' | 'unload' | 'load';
    label: string;
    /** 此刻有没有意义。小键只画有意义的，右键菜单全画、把没意义的灰掉。 */
    shown: boolean;
    disabled: boolean;
    /** 禁用的原因；能点的时候不写，按钮上那两个字自己说得清。 */
    why: string;
    run: () => void;
}

/**
 * 卡片上那枚身份牌的字。
 *
 * 一张卡可能同时是两种身份，那时**只画一枚牌**（「编辑中 · 舞台」），不是两个东西挤在一起。
 * 两种身份都没有的卡片不画牌。
 * @param scene 场景
 * @returns 牌上的字；没有身份时 null
 */
const roleLabel = (scene: SceneSummary): string | null => {
    if (scene.isEditing && scene.isCurrent) {
        return t('编辑中 · 舞台');
    }
    return scene.isEditing ? t('编辑中') : (scene.isCurrent ? t('舞台') : null);
};

/** 「运行中」「已暂停」「已卸载」值得有个词；就绪 / 休眠 / 加载中 说不出什么。 */
const statusWord = (scene: SceneSummary): string | undefined => {
    const status = sceneStatus(scene);
    return status === 'running' ? t('运行中') :
        status === 'paused' ? t('已暂停') :
            status === 'unloaded' ? t('已卸载') : undefined;
};

/**
 * 卡片右下角那排小键和右键菜单里那一组，是同一份名单。
 *
 * 「卸载」永远画出来（前台、入口、老引擎上都画），因为它禁用是有原因的，得有地方
 * 说；别的按钮没意义就直接不画 —— 画出来又点不动只是噪音。
 */
const sceneActions = (scene: SceneSummary): SceneAction[] => {
    const status = sceneStatus(scene);
    const live = scene.state === 'live';
    const loaded = scene.state !== 'unloaded' && scene.state !== 'loading';
    const canUnload = supportsUnload();
    const unloadWhy = !canUnload ? t('此版本暂不支持') :
        scene.foreground ? t('前台场景无法卸载，请先切换到其他场景') :
            scene.isEditing ? t('正在编辑此场景，请先切换到其他场景') :
                scene.isEntry ? t('入口场景不能卸载') : '';
    return [
        {
            key: 'run',
            label: t('运行'),
            shown: status === 'dormant' || status === 'unloaded' || status === 'ready',
            disabled: false,
            why: '',
            run: () => startSceneInBackground(scene.id)
        },
        {
            key: 'pause',
            label: t('暂停'),
            shown: status === 'running',
            disabled: false,
            why: '',
            run: () => pauseScene(scene.id)
        },
        {
            key: 'resume',
            label: t('继续'),
            shown: status === 'paused',
            disabled: false,
            why: '',
            run: () => resumeScene(scene.id)
        },
        {
            // 前台场景闲着的时候没什么可停的（它停了也还是前台，还是 live）
            key: 'stop',
            label: t('停止'),
            shown: live && (status === 'running' || status === 'paused' || !scene.foreground),
            disabled: false,
            why: '',
            run: () => stopScene(scene.id)
        },
        {
            key: 'unload',
            label: t('卸载'),
            shown: loaded,
            disabled: unloadWhy !== '',
            why: unloadWhy,
            run: () => unloadScene(scene.id)
        },
        {
            key: 'load',
            label: t('加载'),
            shown: scene.state === 'unloaded',
            disabled: !canUnload,
            why: canUnload ? '' : t('此版本暂不支持'),
            run: () => {
                loadScene(scene.id);
            }
        }
    ];
};

/** 卡片左上角那颗点：颜色说状态，`title` 说得更清楚。 */
const StatusDot: React.FC<{status: SceneStatus; threads: number}> = ({status, threads}) => (
    <span
        className={`sc-dot sc-dot-${status}`}
        role="img"
        aria-label={t(SCENE_STATUS_TEXT[status])}
        title={status === 'running' && threads > 0 ?
            t('{p}（{threads} 条线程）', {p: t(SCENE_STATUS_TEXT[status]), threads}) :
            SCENE_STATUS_TEXT[status]}
    />
);

/**
 * FLIP：每次渲染完量一遍卡片的位置，和上一次比，挪过的从旧位置滑到新位置。
 *
 * 只在场景的顺序或数量变了才动（`key` 变化）；面板改大小引起的重排不动，但要把
 * 位置重新量一遍，不然下一次真正的挪动会从过时的起点滑。
 */
const useFlip = (host: React.RefObject<HTMLElement>, key: string): void => {
    const rects = useRef(new Map<string, DOMRect>());
    const lastKey = useRef(key);

    const measure = (): Map<string, DOMRect> => {
        const next = new Map<string, DOMRect>();
        host.current?.querySelectorAll<HTMLElement>('[data-scene-id]').forEach(el => {
            next.set(el.dataset.sceneId as string, el.getBoundingClientRect());
        });
        return next;
    };

    useLayoutEffect(() => {
        const before = rects.current;
        const after = measure();
        if (lastKey.current !== key && before.size > 0) {
            host.current?.querySelectorAll<HTMLElement>('[data-scene-id]').forEach(el => {
                const id = el.dataset.sceneId as string;
                const from = before.get(id);
                const to = after.get(id);
                if (!from || !to) {
                    return;
                }
                const dx = from.left - to.left;
                const dy = from.top - to.top;
                if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
                    return;
                }
                el.animate(
                    [{transform: `translate(${dx}px, ${dy}px)`}, {transform: 'none'}],
                    {duration: FLIP_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)'}
                );
            });
        }
        lastKey.current = key;
        rects.current = after;
    });

    useEffect(() => {
        const el = host.current;
        if (!el || typeof ResizeObserver === 'undefined') {
            return undefined;
        }
        const ro = new ResizeObserver(() => {
            rects.current = measure();
        });
        ro.observe(el);
        return () => ro.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
};

const SceneCard: React.FC<{
    scene: SceneSummary;
    entering: boolean;
    leaving: boolean;
    dragging: boolean;
    dropSide: DropSide | null;
    onSelect: () => void;
    /** 没有就不画删除按钮（只剩一个场景时）。 */
    onDelete: (() => void) | null;
    onMenu: (e: React.MouseEvent) => void;
    onKey: (e: React.KeyboardEvent) => void;
    onDragStart: (e: React.DragEvent) => void;
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
    onDragEnd: () => void;
}> = ({
    scene, entering, leaving, dragging, dropSide,
    onSelect, onDelete, onMenu, onKey, onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd
}) => {
    const thumb = useThumbnail(scene.id);
    const pending = useScenePending(scene.id);
    const initial = sceneLabel(scene.name).trim().charAt(0) || '?';
    const status = pending ? 'loading' : sceneStatus(scene);
    const isRunning = status === 'running';
    // 只有「运行中」才看线程数：停一个场景是把线程置成 DONE，摘掉要等下一帧，
    // 那一瞬间读到的还是旧值，不然会闪一下「休眠 · 3 条线程」。
    const threads = isRunning ? scene.threadCount : 0;
    // 「运行中」「已暂停」「已卸载」值得有个词；就绪 / 休眠 / 加载中 交给那颗点。
    const badge = status === 'running' ? t('运行中') :
        status === 'paused' ? t('已暂停') :
            status === 'unloaded' ? t('已卸载') : null;
    const role = roleLabel(scene);
    return (
        <div
            className={`sc-card${scene.isEditing ? ' is-editing' : ''}${
                scene.isCurrent ? ' is-showing' : ''}${
                entering ? ' sc-card-in' : ''}${
                leaving ? ' is-leaving' : ''}${
                dragging ? ' is-dragging' : ''}${
                status === 'unloaded' ? ' is-unloaded' : ''}${
                dropSide === 'before' ? ' is-insert-before' : ''}${
                dropSide === 'after' ? ' is-insert-after' : ''}`}
            data-scene-id={scene.id}
            data-scene-status={status}
            role="option"
            aria-selected={scene.isEditing}
            tabIndex={0}
            draggable
            title={sceneLabel(scene.name)}
            onClick={onSelect}
            onContextMenu={onMenu}
            onKeyDown={onKey}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onDragEnd={onDragEnd}
        >
            <div className={`sc-thumb${thumb ? '' : ' is-blank'}`}>
                {thumb
                    ? <img src={thumb} alt="" draggable={false} />
                    : <span className="sc-thumb-letter">{initial}</span>}
                {scene.isEntry ? (
                    <span className="sc-flag" title={t('入口场景')}>
                        ⚑<span className="sc-flag-text">{t('入口')}</span>
                    </span>
                ) : null}
                {badge ? (
                    <span className={`sc-running sc-badge-${status}`}>{badge}</span>
                ) : null}
                {role ? (
                    <span
                        className={`sc-role${scene.isEditing ? ' is-editing' : ''}`}
                        title={scene.isEditing && scene.isCurrent ?
                            t('正在编辑此场景，舞台同时显示该场景') :
                            (scene.isEditing ? t('正在编辑此场景') : t('舞台正在显示此场景'))}
                    >{role}</span>
                ) : null}
            </div>
            {/*
              * 悬停才浮出来的一排小键，落在卡片右下角。
              *
              * 此刻没意义的不画（画出来又点不动只是噪音），唯独「卸载」永远在：它禁
              * 用是有原因的，得有地方说。
              */}
            <div className="sc-keys" onClick={e => e.stopPropagation()}>
                {sceneActions(scene).filter(a => a.shown).map(a => (
                    <button
                        key={a.key}
                        type="button"
                        className="sc-key"
                        data-scene-action={a.key}
                        title={a.why || undefined}
                        disabled={a.disabled || pending}
                        tabIndex={-1}
                        draggable={false}
                        onClick={a.run}
                        onDragStart={e => {
                            e.preventDefault();
                            e.stopPropagation();
                        }}
                    >{a.label}</button>
                ))}
            </div>
            {/*
              * 直接的删除按钮，照造型条的徽章：悬停或当前时露出来。键盘上不用停在
              * 它上面 —— 卡片自己接 Delete 键。
              */}
            {onDelete ? (
                <button
                    type="button"
                    className="sc-del"
                    title={t('删除场景')}
                    aria-label={t('删除场景 {name}', {name: sceneLabel(scene.name)})}
                    tabIndex={-1}
                    draggable={false}
                    onClick={e => {
                        e.stopPropagation();
                        onDelete();
                    }}
                    onDragStart={e => {
                        e.preventDefault();
                        e.stopPropagation();
                    }}
                >×</button>
            ) : null}
            <div className="sc-card-body">
                {/* 只有 VM 那个默认名会被翻译，用户起的名字原样，见 scenes.sceneLabel */}
                <div className="sc-name">{sceneLabel(scene.name)}</div>
                <div className="sc-meta">
                    {/* 宽卡片里 CSS 把它绝对定位到卡片左上角；矮条 / 窄列里它就留在这行开头 */}
                    <StatusDot status={status} threads={threads} />
                    <span className="sc-note">{t('{spriteCount} 个角色', {spriteCount: scene.spriteCount})}</span>
                    {/* 跨场景角色不算这个场景的，但它们确实在场上，分开说 */}
                    {scene.sharedCount > 0 ? (
                        <span className="sc-note" title={t('切场景时留在场上的角色')}>
                            {t('+{sharedCount} 跨场景', {sharedCount: scene.sharedCount})}
                        </span>
                    ) : null}
                    {threads > 0 ? (
                        <span className="sc-note sc-threads">{t('{threads} 条线程', {threads})}</span>
                    ) : null}
                    {/* 矮条里缩略图上放不下，牌子挪到这里；宽卡片里这份被 CSS 藏起来 */}
                    {badge ? (
                        <span className={`sc-running sc-running-inline sc-badge-${status}`}>{badge}</span>
                    ) : null}
                    {/* 缩略图上那枚在矮条里挂不下，这份顶上；宽卡片里这份被 CSS 藏起来 */}
                    {role ? (
                        <span className={`sc-role sc-role-inline${scene.isEditing ? ' is-editing' : ''}`}>
                            {role}
                        </span>
                    ) : null}
                </div>
            </div>
        </div>
    );
};

const ScenesPanel: React.FC = () => {
    // `live` = 连线程数一起要：面板开着的时候 useScenes 才去轮询，关了就停。
    const {scenes, editingId} = useScenes({live: true});
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const [renaming, setRenaming] = useState<SceneSummary | null>(null);
    /** 导入用的那个隐藏 input，以及这一次要替换谁（null = 新建）。 */
    const fileInput = useRef<HTMLInputElement>(null);
    const replaceInto = useRef<string | null>(null);
    const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
    const [dragId, setDragId] = useState<string | null>(null);
    const [dropMark, setDropMark] = useState<{id: string; side: DropSide} | null>(null);
    const strip = useRef<HTMLDivElement>(null);
    const prevCurrent = useRef<string | null>(null);
    /*
     * 这次挂载期间进场过的卡片。
     *
     * 进场动画的 class 一直留在卡片上（动画只放一次，留着没副作用），而不是下一
     * 次渲染就摘掉 —— 新建紧接着切换是两次渲染，间隔几毫秒，摘早了动画就断了。
     */
    const entering = useRef(new Set<string>());

    // 只有列表里还留着旧场景才算「新来了几张」；换作品时全是新的，那是装载，
    // 不是新建，一排卡片齐刷刷弹出来反而吵。
    const fresh = scenes.filter(s => !seenIds.has(s.id));
    if (seenIds.size > 0 && fresh.length > 0 && fresh.length < scenes.length) {
        for (const s of fresh) {
            entering.current.add(s.id);
        }
    }
    useEffect(() => {
        seenIds = new Set(scenes.map(s => s.id));
        // 已经不在了的就别再当作正在退场。
        setLeaving(prev => {
            const alive = new Set(scenes.map(s => s.id));
            const next = new Set([...prev].filter(id => alive.has(id)));
            return next.size === prev.size ? prev : next;
        });
    }, [scenes]);

    useEffect(() => {
        refreshCurrentThumbnail();
    }, []);

    useFlip(strip, scenes.map(s => s.id).join('\n'));

    /*
     * 换到看不见的那张，把它滚进来。
     *
     * 跟着**编辑场景**滚，不跟着舞台滚：作品跑起来时积木一秒能切好几次场景，跟着舞台
     * 滚等于面板自己一直在动。
     */
    useEffect(() => {
        if (prevCurrent.current === editingId) {
            return;
        }
        prevCurrent.current = editingId;
        const card = editingId ?
            strip.current?.querySelector<HTMLElement>(`[data-scene-id="${CSS.escape(editingId)}"]`) :
            null;
        card?.scrollIntoView?.({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
    }, [editingId]);

    /** 卡片是横着排还是竖着排，由 CSS 的容器查询决定，这里只读结果。 */
    const isColumn = (): boolean =>
        !!strip.current && getComputedStyle(strip.current).flexDirection === 'column';

    /** 键盘打开的没有指针位置，就开在卡片下面。 */
    const openMenuUnder = (el: HTMLElement, items: ContextMenuItem[]): void => {
        const box = el.getBoundingClientRect();
        setMenu({x: box.left, y: box.bottom, items, scope: 'scene.manager'});
    };

    const openMenu = (e: React.MouseEvent, items: ContextMenuItem[]): void => {
        e.preventDefault();
        e.stopPropagation();
        // 触屏长按派发的 contextmenu 也带坐标；只有真正的键盘触发才是 0,0。
        if (e.clientX === 0 && e.clientY === 0 && e.currentTarget) {
            openMenuUnder(e.currentTarget as HTMLElement, items);
            return;
        }
        setMenu({x: e.clientX, y: e.clientY, items, scope: 'scene.manager'});
    };

    const focusCard = (index: number): void => {
        const cards = strip.current?.querySelectorAll<HTMLElement>('[data-scene-id]');
        if (!cards || cards.length === 0) {
            return;
        }
        const at = Math.max(0, Math.min(index, cards.length - 1));
        cards[at].focus();
    };

    const remove = (scene: SceneSummary, index: number): void => {
        deleteScene(scene.id, () => {
            setLeaving(prev => new Set(prev).add(scene.id));
            return new Promise<void>(resolve => window.setTimeout(resolve, LEAVE_MS));
        }).then(ok => {
            if (!ok) {
                setLeaving(prev => {
                    const next = new Set(prev);
                    next.delete(scene.id);
                    return next;
                });
                return;
            }
            // 卡片卸掉之后焦点会掉到 body 上，下一下键盘就没地方去了：落到顶上来的那
            // 张（删的是最后一张就落到新的最后一张）。焦点本来就在别处的话不抢。
            window.setTimeout(() => {
                const active = document.activeElement;
                if (active === document.body || (strip.current?.contains(active) ?? false)) {
                    focusCard(index);
                }
            }, 0);
        });
    };

    /*
     * 进程那一组，和卡片上的小键同一份名单（sceneActions），只是菜单把没意义的留着
     * 灰掉 —— 菜单里的项换来换去，每次打开都得重读一遍才知道点哪儿。
     *
     * 六项收进「运行 ›」：一张卡片同时能做的进程动作至多两三个，剩下几项常年是灰的，
     * 摆在外面只是让菜单长了一倍。真常用的那几个在卡片上本来就有小键。
     */
    const processMenu = (scene: SceneSummary): ContextMenuItem[] => {
        const labels: Record<SceneAction['key'], string> = {
            run: t('运行（后台）'),
            pause: t('暂停'),
            resume: t('继续'),
            stop: t('停止'),
            unload: t('卸载'),
            load: t('加载')
        };
        const order: SceneAction['key'][] = ['run', 'pause', 'resume', 'stop', 'unload', 'load'];
        const actions = sceneActions(scene);
        return order.map(key => {
            const action = actions.find(a => a.key === key) as SceneAction;
            return {
                label: labels[key],
                disabled: !action.shown || action.disabled,
                hint: action.shown && action.why ? action.why : undefined,
                onClick: action.run
            };
        });
    };

    const sceneMenu = (scene: SceneSummary, index: number): ContextMenuItem[] => {
        const count = scenes.length;
        return [
            {
                label: t('切换到此场景'),
                hint: t('舞台和编辑器一同切换'),
                disabled: scene.isCurrent && scene.isEditing,
                onClick: () => switchScene(scene.id)
            },
            {
                label: t('在此编辑'),
                hint: t('舞台保持不变'),
                disabled: scene.isEditing || !scene.loaded,
                onClick: () => editScene(scene.id)
            },
            {
                // 只换舞台画面：那个场景得已经在场上（先「运行（后台）」），不然没什么可显示的
                label: t('显示到舞台'),
                hint: scene.state === 'live' ? t('无需重新打开，编辑器位置不变') : t('需先运行该场景'),
                disabled: scene.isCurrent || scene.state !== 'live',
                onClick: () => showSceneOnly(scene.id)
            },
            {label: t('从此场景开始运行'), onClick: () => runFromScene(scene.id)},
            {
                label: t('运行'),
                // 收起来了也得看得见它此刻是什么状态，跟卡片上那个角标同一份词。
                hint: statusWord(scene),
                children: processMenu(scene)
            },
            {label: t('重命名'), border: true, hint: 'F2', onClick: () => setRenaming(scene)},
            {
                label: t('创建副本'),
                onClick: () => {
                    duplicateScene(scene.id);
                }
            },
            {
                label: t('设为入口场景'),
                disabled: scene.isEntry,
                hint: scene.isEntry ? t('当前') : undefined,
                onClick: () => setEntryScene(scene.id)
            },
            {
                label: t('移动'),
                // 拖也能排，Alt + 方向键也能排；菜单里这两项是给记不住的人留的后路。
                children: [
                    {
                        label: t('前移'),
                        hint: 'Alt+←',
                        disabled: index === 0,
                        onClick: () => moveScene(scene.id, -1)
                    },
                    {
                        label: t('后移'),
                        hint: 'Alt+→',
                        disabled: index === count - 1,
                        onClick: () => moveScene(scene.id, 1)
                    }
                ]
            },
            {
                label: t('导出为 .sb3'),
                border: true,
                hint: t('每个场景可单独导出为一个作品'),
                onClick: () => {
                    void exportScene(scene.id, scene.name);
                }
            },
            {
                label: t('用文件替换…'),
                hint: t('名称和位置将保留'),
                onClick: () => pickFile(scene.id)
            },
            {
                label: t('删除'),
                dangerous: true,
                border: true,
                disabled: count <= 1,
                hint: count <= 1 ? t('至少一个') : 'Delete',
                onClick: () => remove(scene, index)
            }
        ];
    };

    /*
     * 选文件导入。
     *
     * `replaceInto` 记着这一次是「新建一个场景」还是「替换掉某个场景」—— 两条路走的是同一个
     * input，选完文件才知道要往哪儿放。每次都把 value 清空，不然连着选同一个文件不会触发 change。
     */
    const pickFile = (replaceId?: string): void => {
        replaceInto.current = replaceId ?? null;
        fileInput.current?.click();
    };

    const onKey = (e: React.KeyboardEvent, scene: SceneSummary, index: number): void => {
        switch (e.key) {
        case 'Enter':
        case ' ':
            e.preventDefault();
            switchScene(scene.id);
            break;
        case 'F2':
            e.preventDefault();
            setRenaming(scene);
            break;
        case 'Delete':
            e.preventDefault();
            if (scenes.length > 1) {
                remove(scene, index);
            }
            break;
        case 'ArrowLeft':
        case 'ArrowUp':
            e.preventDefault();
            if (e.altKey) {
                moveScene(scene.id, -1);
            } else {
                focusCard(index - 1);
            }
            break;
        case 'ArrowRight':
        case 'ArrowDown':
            e.preventDefault();
            if (e.altKey) {
                moveScene(scene.id, 1);
            } else {
                focusCard(index + 1);
            }
            break;
        case 'ContextMenu':
            e.preventDefault();
            openMenuUnder(e.currentTarget as HTMLElement, sceneMenu(scene, index));
            break;
        case 'F10':
            if (e.shiftKey) {
                e.preventDefault();
                openMenuUnder(e.currentTarget as HTMLElement, sceneMenu(scene, index));
            }
            break;
        default:
            break;
        }
    };

    /** 指针在卡片的前一半还是后一半 —— 横排看 x，竖排看 y。 */
    const sideOf = (e: React.DragEvent): DropSide => {
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const at = isColumn() ?
            (e.clientY - box.top) / box.height :
            (e.clientX - box.left) / box.width;
        return at < 0.5 ? 'before' : 'after';
    };

    const place = (fromId: string, targetId: string | null, side: DropSide): void => {
        const ids = scenes.map(s => s.id);
        const from = ids.indexOf(fromId);
        if (from < 0) {
            return;
        }
        let to = targetId ? ids.indexOf(targetId) : ids.length - 1;
        if (to < 0) {
            return;
        }
        if (side === 'after') {
            to += 1;
        }
        // 先拿出来，后面的都往前挪了一位。
        if (from < to) {
            to -= 1;
        }
        if (from === to) {
            return;
        }
        reorderScene(fromId, to);
    };

    const clearDrag = (): void => {
        setDragId(null);
        setDropMark(null);
    };

    const carries = (e: React.DragEvent): boolean =>
        e.dataTransfer.types.includes(SCENE_MIME);

    /*
     * 顶上那一行「进程」概览。
     *
     * 三个数原样照 VM 的状态表算，零也照写 —— 位置固定的一行数字比几段忽隐忽现的
     * 文字好读。矮条排法里放不下，CSS 把整行藏掉。
     */
    const runningCount = scenes.filter(s => sceneStatus(s) === 'running').length;
    const threadCount = scenes.reduce((sum, s) => sum + s.threadCount, 0);
    const unloadedCount = scenes.filter(s => s.state === 'unloaded').length;
    // 「闲置」跟 VM 的 unloadIdleScenes 一个判据：休眠着、不是前台、不是入口、没线程。
    const idleCount = scenes.filter(s =>
        s.state === 'dormant' && !s.foreground && !s.isEntry && s.threadCount === 0).length;
    const canUnload = supportsUnload();
    // 舞台上显示的场景可以和编辑器不同；这里只指出显示的是哪个场景，是否在运行看运行状态。
    const stagePlaying = scenes.find(s => s.isCurrent && !s.isEditing) ?? null;
    /*
     * 多场景作品要常驻一句「这个文件在别处只剩入口场景」。
     *
     * 场景是我们加的，存进 .sb3 是三个非标准顶层键；别的编辑器读不出来，却也不报错
     * —— 它们当成一个普通的单场景作品打开，在那里存一次，其余场景连同它们独占的素材
     * 就都没了。保存时会问一句（见 scenes 的 confirmSaveLosesScenes），但那是事到临头
     * 才说；这一行是让用户从一开始就知道这个作品是「带场景的」。单场景作品不说。
     */
    const entry = scenes.find(s => s.isEntry) ?? scenes[0] ?? null;

    return (
        <div className="sc-panel">
            <div className="sc-proc">
                <span className="sc-proc-nums">
                    {t('正在运行 {runningCount} · 线程 {threadCount} · 已卸载 {unloadedCount}', {runningCount, threadCount, unloadedCount})}
                </span>
                {stagePlaying ? (
                    <button
                        type="button"
                        className="sc-proc-follow"
                        title={t('舞台正在显示「{name}」，编辑器位于其他场景', {name: sceneLabel(stagePlaying.name)})}
                        onClick={() => switchScene(stagePlaying.id)}
                    >{t('舞台：{name}', {name: sceneLabel(stagePlaying.name)})}</button>
                ) : null}
                <button
                    type="button"
                    className="sc-proc-btn"
                    disabled={!canUnload || idleCount === 0}
                    title={canUnload ?
                        (idleCount === 0 ? t('没有闲置的场景') : undefined) :
                        t('此版本暂不支持')}
                    onClick={unloadIdleScenes}
                >{t('卸载闲置场景')}</button>
            </div>
            {scenes.length > 1 && entry ? (
                <p className="sc-portable">
                    {t('不支持场景的编辑器仅能看到入口场景「{name}」，在其中保存将丢失其余场景。', {name: sceneLabel(entry.name)})}
                </p>
            ) : null}
            <div
                className="sc-strip"
                ref={strip}
                onDragOver={e => {
                    // 空白处也能放：落到最后。
                    if (carries(e)) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                    }
                }}
                onDrop={e => {
                    // 卡片自己接住的不会冒到这里；到这里的都是落在空白处的。
                    if (!carries(e)) {
                        return;
                    }
                    e.preventDefault();
                    const from = e.dataTransfer.getData(SCENE_MIME) || dragId;
                    if (from) {
                        place(from, null, 'after');
                    }
                    clearDrag();
                }}
            >
                {/* listbox 里只能有选项：「新建」留在外面，辅助技术才不会把按钮报成一个场景 */}
                <div className="sc-list" role="listbox" aria-label={t('场景')}>
                    {scenes.map((scene, index) => (
                        <SceneCard
                            key={scene.id}
                            scene={scene}
                            entering={entering.current.has(scene.id)}
                            leaving={leaving.has(scene.id)}
                            dragging={dragId === scene.id}
                            dropSide={dropMark?.id === scene.id ? dropMark.side : null}
                            onSelect={() => switchScene(scene.id)}
                            onDelete={scenes.length > 1 ? () => remove(scene, index) : null}
                            onMenu={e => openMenu(e, sceneMenu(scene, index))}
                            onKey={e => onKey(e, scene, index)}
                            onDragStart={e => {
                                e.dataTransfer.setData(SCENE_MIME, scene.id);
                                e.dataTransfer.effectAllowed = 'move';
                                setDragId(scene.id);
                            }}
                            onDragOver={e => {
                                if (!carries(e)) {
                                    return;
                                }
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                const side = sideOf(e);
                                setDropMark(prev => (
                                    prev && prev.id === scene.id && prev.side === side ?
                                        prev : {id: scene.id, side}
                                ));
                            }}
                            onDragLeave={e => {
                                // 从卡片挪到它自己的缩略图上也会来一次 dragleave，
                                // 那不算离开，否则插入线会闪。
                                const to = e.relatedTarget as Node | null;
                                if (to && e.currentTarget.contains(to)) {
                                    return;
                                }
                                setDropMark(prev => (prev?.id === scene.id ? null : prev));
                            }}
                            onDrop={e => {
                                if (!carries(e)) {
                                    return;
                                }
                                e.preventDefault();
                                e.stopPropagation();
                                const from = e.dataTransfer.getData(SCENE_MIME) || dragId;
                                if (from) {
                                    place(from, scene.id, sideOf(e));
                                }
                                clearDrag();
                            }}
                            onDragEnd={clearDrag}
                        />
                    ))}
                </div>
                <button
                    type="button"
                    className="sc-card sc-add"
                    title={t('新建场景')}
                    onClick={() => {
                        addScene();
                    }}
                >
                    <span className="sc-thumb">
                        <span className="sc-add-plus" aria-hidden="true">+</span>
                    </span>
                    <span className="sc-card-body">
                        <span className="sc-name">{t('新建场景')}</span>
                    </span>
                </button>
                <button
                    type="button"
                    className="sc-card sc-add"
                    title={t('从 .sb3 文件导入一个场景')}
                    onClick={() => pickFile()}
                >
                    <span className="sc-thumb">
                        <span className="sc-add-plus" aria-hidden="true">↓</span>
                    </span>
                    <span className="sc-card-body">
                        <span className="sc-name">{t('导入场景')}</span>
                    </span>
                </button>
            </div>

            <input
                ref={fileInput}
                type="file"
                accept=".sb3,application/x.scratch.sb3"
                style={{display: 'none'}}
                onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                        void importScene(file, replaceInto.current ?? undefined);
                    }
                    replaceInto.current = null;
                }}
            />

            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}

            {renaming ? (
                <NameDialog
                    title={t('重命名场景')}
                    initial={renaming.name}
                    onOk={name => {
                        if (renameScene(renaming.id, name)) {
                            setRenaming(null);
                        }
                    }}
                    onCancel={() => setRenaming(null)}
                />
            ) : null}
        </div>
    );
};

export default ScenesPanel;
