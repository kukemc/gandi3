import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {LuBox, LuColumns2, LuLayoutDashboard, LuX} from 'react-icons/lu';
import BrandLogo, {BrandVersion} from '@/ui/BrandLogo';
import {blocklyColours} from '@/blocks/colours';
import {drawBlock} from '@/blocks/blockThumbs';
import {t} from '@/i18n';
import {useDock} from '@/dock/DockContext';
import LiveDemo, {isGalleryKind, SceneDemo, takeOrigin} from './live';
import {STEPS, type TourStep} from './steps';
import {automaticTourInterrupted, beginAutomaticTour, markTourSeen} from './open';
import './tour.css';

interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}

const PAD = 4;
const GAP = 16;
const EDGE = 12;
const SPOT_W = 340;
const DEMO_W = 400;
const WELCOME_W = 600;
const DONE_W = 440;
const GALLERY_W = 860;
const FULL_W = 460;

const measure = (step: TourStep): Box | null => {
    const els = step.targets?.() ?? [];
    if (!els.length) {
        return null;
    }
    const rects = els.map(el => el.getBoundingClientRect());
    const left = Math.min(...rects.map(r => r.left));
    const top = Math.min(...rects.map(r => r.top));
    const right = Math.max(...rects.map(r => r.right));
    const bottom = Math.max(...rects.map(r => r.bottom));
    return {
        x: Math.max(0, left - PAD),
        y: Math.max(0, top - PAD),
        w: Math.min(window.innerWidth, right + PAD) - Math.max(0, left - PAD),
        h: Math.min(window.innerHeight, bottom + PAD) - Math.max(0, top - PAD)
    };
};

/** 卡片摆在目标旁边放得下的那一侧；哪边都放不下就压在目标的左下角里。 */
const placeCard = (box: Box | null, width: number, cardH: number): {left: number; top: number} => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!box) {
        return {left: (vw - width) / 2, top: (vh - cardH) / 2};
    }
    const clampY = (y: number): number => Math.max(EDGE, Math.min(vh - cardH - EDGE, y));
    const clampX = (x: number): number => Math.max(EDGE, Math.min(vw - width - EDGE, x));
    if (box.x + box.w + GAP + width + EDGE <= vw) {
        return {left: box.x + box.w + GAP, top: clampY(box.y + 40)};
    }
    if (box.x - GAP - width - EDGE >= 0) {
        return {left: box.x - GAP - width, top: clampY(box.y + 40)};
    }
    if (box.y + box.h + GAP + cardH + EDGE <= vh) {
        return {left: clampX(box.x + (box.w - width) / 2), top: box.y + box.h + GAP};
    }
    return {left: box.x + GAP, top: clampY(box.y + box.h - cardH - GAP)};
};

interface Drawn {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

const HAT_XML = '<block type="event_whenflagclicked"/>';
const MOVE_XML = '<block type="motion_movesteps"><value name="STEPS"><shadow type="math_number">' +
    '<field name="NUM">10</field></shadow></value></block>';
/** 真积木按多大画。工作区默认比这大，放进卡片要缩一点才站得下。 */
const DEMO_SCALE = 0.8;
/** 小工作区标题条的高度，和 tour.css 的 .tour-pane b 行高对着。 */
const PANE_TOP = 24;
const PANE_LEFT = 12;
/** 积木底部凸块的高度（积木单位）：下一块的凹口要扣在它上面，不是接在它下面。 */
const NOTCH = 8;

const BlockImage: React.FC<{block: Drawn}> = ({block}) => (
    <svg
        viewBox={`${block.x} ${block.y} ${block.w} ${block.h}`}
        width={block.w * DEMO_SCALE}
        height={block.h * DEMO_SCALE}
    >
        <use href={`#${block.id}`} />
    </svg>
);

/**
 * 积木从一扇工作区拖到另一扇。
 *
 * 积木是积木库画的真积木（形状、字、主题色都对），和全局搜索的缩略图同一条路；
 * 手画的外形和真积木一比就露馅。落点也按真积木的高度算，松手时正好接在帽子下面。
 */
const DragDemo: React.FC = () => {
    const [blocks, setBlocks] = useState<{hat: Drawn; move: Drawn; top: number} | null>(null);
    useEffect(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const Blockly = (window as any).Blockly;
        const parse = (xml: string): Element =>
            new DOMParser().parseFromString(xml, 'text/xml').documentElement;
        const hat = drawBlock(Blockly, blocklyColours(), parse(HAT_XML));
        const move = drawBlock(Blockly, blocklyColours(), parse(MOVE_XML));
        if (!hat || !move) {
            hat?.dispose();
            move?.dispose();
            return undefined;
        }
        hat.node.setAttribute('id', 'tour-demo-hat');
        move.node.setAttribute('id', 'tour-demo-move');
        const hatHeight = hat.block.getHeightWidth().height as number;
        setBlocks({
            hat: {id: 'tour-demo-hat', x: hat.x, y: hat.y, w: hat.width, h: hat.height},
            move: {id: 'tour-demo-move', x: move.x, y: move.y, w: move.width, h: move.height},
            // 帽子的 bbox 从帽檐算起（y 是负的），积木原点在帽檐下面，所以是减 hat.y。
            top: PANE_TOP + 12 + ((hatHeight - NOTCH - hat.y + move.y) * DEMO_SCALE)
        });
        return () => {
            hat.dispose();
            move.dispose();
        };
    }, []);
    return (
        <div className="tour-drag" aria-hidden="true">
            {[t('角色1'), t('角色2')].map(name => (
                <div key={name} className="tour-pane">
                    <b>{name}</b>
                    <div className="tour-pane-body">{blocks ? <BlockImage block={blocks.hat} /> : null}</div>
                </div>
            ))}
            {blocks ? (
                <div className="tour-flying" style={{top: blocks.top, ['--pane-left' as string]: `${PANE_LEFT}px`}}>
                    <BlockImage block={blocks.move} />
                    <svg className="tour-cursor" width="14" height="18" viewBox="0 0 14 18">
                        <path d="M1 1v13l3.4-3 2.3 5.3 2.4-1-2.3-5.2H12z" fill="#fff" stroke="#111" strokeWidth="1" />
                    </svg>
                </div>
            ) : null}
        </div>
    );
};

const Highlights: React.FC = () => (
    <ul className="tour-highlights">
        <li><LuColumns2 /><div><b>{t('多目标编辑')}</b><span>{t('同时编辑多个角色')}</span></div></li>
        <li><LuLayoutDashboard /><div><b>{t('自由布局')}</b><span>{t('面板可停靠、可浮动')}</span></div></li>
        <li><LuBox /><div><b>{t('引擎能力')}</b><span>{t('物理、光照、粒子')}</span></div></li>
    </ul>
);

/**
 * 等编辑器画出来再开场。
 *
 * App 挂载的那一刻面板和积木都还没有：这时候筛步骤，每一步都「找不到目标」，只剩首尾两页。
 */
const Tour: React.FC<{onClose: () => void; automatic?: boolean; onCancel?: () => void}> = ({
    onClose, automatic = false, onCancel
}) => {
    const [ready, setReady] = useState(false);
    const options = useRef({automatic, cancel: onCancel ?? onClose});
    options.current = {automatic, cancel: onCancel ?? onClose};
    useEffect(() => {
        const since = Date.now();
        const timer = window.setInterval(() => {
            if (options.current.automatic && automaticTourInterrupted()) {
                window.clearInterval(timer);
                options.current.cancel();
                return;
            }
            // 加载遮罩还在就再等等：作品没装好时开场，遮罩会盖住引导，用户也看不到要讲的东西。
            // 场景胶囊要等作品装好才画，筛步骤时它不在，这一步就丢了；等一会儿，等不到才算没有。
            if (document.querySelector('.dock-tab[data-panel-id="blocks"]') &&
                document.querySelector('.blocklyToolboxDiv') &&
                !document.querySelector('.loader-inner') &&
                (document.querySelector('.scene-switcher') || Date.now() - since > 8000)) {
                window.clearInterval(timer);
                if (options.current.automatic && !beginAutomaticTour()) {
                    options.current.cancel();
                    return;
                }
                if (!options.current.automatic) markTourSeen();
                setReady(true);
            }
        }, 200);
        return () => window.clearInterval(timer);
    }, []);
    return ready ? <TourSteps onClose={onClose} /> : null;
};

const TourSteps: React.FC<{onClose: () => void}> = ({onClose}) => {
    // 这一屏的布局里没有目标的步骤（窄屏没有独立积木栏）开场就滤掉，进度才数得对。
    const steps = useMemo(() => STEPS.filter(s => !s.targets || s.targets().length > 0), []);
    const [index, setIndex] = useState(0);
    const step = steps[index];
    const dock = useDock();
    const [origin] = useState(() => takeOrigin(dock.layout));
    const [box, setBox] = useState<Box | null>(null);
    const [cardH, setCardH] = useState(320);
    const card = useRef<HTMLDivElement>(null);

    // 目标会动（抽屉在展开、布局被点换了、窗口缩放），所以每帧量，没变就不重画。
    useEffect(() => {
        let raf = 0;
        // 不能从空串起：没有目标的步骤量出来也是空串，会被当成「没变」，圈就停在上一步。
        let last: string | null = null;
        const tick = (): void => {
            const next = measure(step);
            const key = next ? `${next.x},${next.y},${next.w},${next.h}` : '';
            if (key !== last) {
                last = key;
                setBox(next);
            }
            raf = requestAnimationFrame(tick);
        };
        tick();
        return () => cancelAnimationFrame(raf);
    }, [step]);

    useLayoutEffect(() => {
        if (card.current) {
            setCardH(card.current.offsetHeight);
        }
    }, [step]);

    // 替用户打开的抽屉 / 菜单，离开这一步时收回去，不留痕迹。
    useEffect(() => {
        const open = step.open;
        if (!open) {
            return undefined;
        }
        const trigger = (): HTMLElement | null => document.querySelector(open.trigger);
        if (!document.querySelector(open.shown)) {
            trigger()?.click();
        }
        return () => {
            if (document.querySelector(open.shown)) {
                trigger()?.click();
            }
        };
    }, [step]);

    const go = useCallback((delta: number): void => {
        setIndex(i => {
            const next = i + delta;
            if (next >= steps.length) {
                onClose();
                return i;
            }
            return Math.max(0, next);
        });
    }, [steps.length, onClose]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            // 圈住的地方能当场试：正在往输入框里打字时，方向键和回车是它的。
            const el = e.target as HTMLElement | null;
            if (el?.closest?.('input, textarea, select, [contenteditable="true"]') && e.key !== 'Escape') {
                return;
            }
            if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
            } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                go(1);
            } else if (e.key === 'ArrowLeft') {
                e.stopPropagation();
                go(-1);
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [go, onClose]);

    const first = index === 0;
    const last = index === steps.length - 1;
    // 第一页和最后一页不算「步」，进度只数中间认路的那几步。
    const spots = steps.filter(s => s.targets || s.live);
    const spotAt = spots.indexOf(step);
    const width = Math.min(window.innerWidth - (EDGE * 2), first ? WELCOME_W : last ? DONE_W : step.live && isGalleryKind(step.live) ? GALLERY_W :
        step.full ? FULL_W : step.demo ? DEMO_W : SPOT_W);
    // 整屏展示时卡片靠下居中：要讲的是后面整个编辑器在变，别挡在正中间。
    const pos = step.full
        ? {left: (window.innerWidth - width) / 2, top: window.innerHeight - cardH - 24}
        : placeCard(box, width, cardH);
    const ring: Box = box ?? {x: window.innerWidth / 2, y: window.innerHeight / 2, w: 0, h: 0};

    return createPortal(
        <div className="tour" role="dialog" aria-modal="true" aria-label={t('新手引导')}>
            {/* 洞本身不挡鼠标：圈住的东西可以当场试。四条遮罩挡住其余地方。 */}
            <div className="tour-block-t" style={{height: ring.y}} />
            <div className="tour-block-b" style={{top: ring.y + ring.h}} />
            <div className="tour-block-l" style={{top: ring.y, height: ring.h, width: ring.x}} />
            <div className="tour-block-r" style={{top: ring.y, height: ring.h, left: ring.x + ring.w}} />
            {step.full ? <div className="tour-full-block" /> : null}
            <div
                className={`tour-ring${box && !step.full ? ' has-target' : ''}`}
                style={{left: ring.x, top: ring.y, width: ring.w, height: ring.h}}
            />
            <div
                ref={card}
                className={`tour-card${first ? ' is-welcome' : ''}${step.full ? ' is-full' : ''}`}
                style={{left: pos.left, top: pos.top, width}}
            >
                {first ? (
                    <div className="tour-hero">
                        <div className="tour-hero-logo"><BrandLogo /><BrandVersion /></div>
                    </div>
                ) : null}
                {/* 换步时内容重播进场动画，所以这一层按步骤 key。 */}
                <div key={step.id} className="tour-content">
                    {spotAt >= 0 ? (
                        <div className="tour-eyebrow">{`${spotAt + 1} / ${spots.length}`}</div>
                    ) : null}
                    {step.demo === 'drag' ? <DragDemo /> : null}
                    {step.demo === 'scenes' ? <SceneDemo /> : null}
                    <h2 className="tour-title">{t(step.title)}</h2>
                    <p className="tour-body">{t(step.body)}</p>
                    {first ? <Highlights /> : null}
                    {step.live ? <LiveDemo kind={step.live} origin={origin} /> : null}
                    {step.versus ? (
                        <p className="tour-versus">
                            <span>{t('与 2.0 的区别')}</span>{t(step.versus)}
                        </p>
                    ) : null}
                    {last ? (
                        <dl className="tour-keys">
                            <div><dt><kbd>Ctrl</kbd><kbd>F</kbd></dt><dd>{t('全局搜索')}</dd></div>
                            <div><dt><kbd>Ctrl</kbd><kbd>P</kbd></dt><dd>{t('转到文件')}</dd></div>
                            <div><dt><kbd>{t('鼠标中键')}</kbd></dt><dd>{t('在工作区中快捷添加积木')}</dd></div>
                        </dl>
                    ) : null}
                </div>
                {first ? (
                    <div className="tour-welcome-foot">
                        <button type="button" className="tour-btn is-main is-wide" onClick={() => go(1)}>{t('开始了解')}</button>
                        <button type="button" className="tour-btn is-link" onClick={onClose}>{t('跳过引导')}</button>
                    </div>
                ) : (
                    <div className="tour-foot">
                        {last ? null : (
                            <button type="button" className="tour-btn is-quiet" onClick={() => go(-1)}>{t('上一步')}</button>
                        )}
                        <span className="tour-spacer" />
                        <button type="button" className="tour-btn is-main" onClick={() => go(1)}>
                            {last ? t('开始使用') : t('下一步')}
                        </button>
                    </div>
                )}
                {first || last ? null : (
                    <button type="button" className="tour-close" aria-label={t('跳过引导')} title={t('跳过引导（Esc）')} onClick={onClose}><LuX /></button>
                )}
            </div>
        </div>,
        document.body
    );
};

export default Tour;
