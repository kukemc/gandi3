import React, {useEffect, useRef, useState} from 'react';
import AnchorPop, {popRect, type PopRect} from '@/ui/AnchorPop';
import {t} from '@/i18n';
import {isMac, readable, useKeymap} from '@/ui/keymap';
import {useStageSize} from '@/vm/engine';
import {
    deviceRatio, getStageScale, getStageZoom, onStageZoomChanged, percentOf, setStageZoom
} from './stageZoom';
import './stage-zoom.css';

/**
 * 舞台控制条上的倍率读数：写着现在画的是百分之几，点开是一块调倍率的浮层。
 *
 * 逐像素画像素画、按坐标摆角色、截舞台当素材，都要求 1 个舞台像素正好是整数个屏幕像素；
 * 面板一大一小，倍率是跟着连续变的（640 × 360 的舞台拉成 720 宽就是 112.5%），像素画
 * 的线条粗细就不均了。所以这里给三样东西：一键的整数倍档位、「适应窗口 / 整数倍适应」两种
 * 自动模式、像素对齐开关，外加一个能填精确值的输入框。
 *
 * 实际的倍率由舞台面板量完尺寸算出来（见 panels/StagePanel 的 fit），这里只负责显示和改选择。
 */

/** 一键档位。640 × 360 的舞台在这几档下正好是 640×360、1280×720、1920×1080、2560×1440。 */
const PRESETS = [1, 2, 3, 4];

const StageZoomControl: React.FC = () => {
    const [zoom, setZoom] = useState(getStageZoom);
    const [scale, setScale] = useState(getStageScale);
    useEffect(() => onStageZoomChanged(() => {
        setZoom(getStageZoom());
        setScale(getStageScale());
    }), []);
    const stage = useStageSize();
    const keymap = useKeymap();
    const [open, setOpen] = useState<PopRect | null>(null);
    const button = useRef<HTMLButtonElement>(null);
    const input = useRef<HTMLInputElement>(null);
    /** 这次是用键盘（回车 / 空格）打开的：关掉之后焦点该留在钮上，见 close。 */
    const byKeys = useRef(false);

    const percent = percentOf(scale);
    const [draft, setDraft] = useState(() => String(percent));
    // 实际倍率变了（吸到整数倍、夹到上下限、换了一档）就把框里的数换成真的那个
    useEffect(() => setDraft(String(percent)), [percent]);
    // AnchorPop 量好位置之前是 visibility: hidden，autoFocus 落不上：等它摆好再聚焦
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const id = requestAnimationFrame(() => {
            input.current?.focus({preventScroll: true});
            input.current?.select();
        });
        return () => cancelAnimationFrame(id);
    }, [open]);

    const close = (): void => {
        setOpen(null);
        if (byKeys.current) {
            return;
        }
        /*
         * 浮层关掉之后 AnchorPop 会把焦点还给这颗钮，键就留在钮上、到不了作品（舞台的键只收
         * 落在页面本身上的，见 stage/stageInput）。鼠标点开的就顺手放掉；键盘打开的留着，
         * Tab 过来的人还得接着按。
         */
        window.setTimeout(() => {
            if (document.activeElement === button.current) {
                button.current?.blur();
            }
        }, 0);
    };

    const commit = (): void => {
        const value = Number(draft);
        if (Number.isFinite(value) && value > 0) {
            setStageZoom({mode: 'manual', scale: value / 100});
        } else {
            setDraft(String(percent));
        }
    };

    const dpr = deviceRatio();
    const deviceWidth = Math.round(stage.width * scale * dpr);
    const deviceHeight = Math.round(stage.height * scale * dpr);

    return (
        <>
            <button
                ref={button}
                type="button"
                className="tool is-text"
                title={t('舞台缩放 · 点击调整')}
                aria-expanded={Boolean(open)}
                onClick={e => {
                    byKeys.current = e.detail === 0;
                    // 再点一下这颗钮是收起：走 close()，焦点别留在钮上（见那里的说明）
                    if (open) {
                        close();
                    } else {
                        setOpen(popRect(button.current!));
                    }
                }}
            >{percent}%</button>
            {open ? (
                <AnchorPop
                    anchor={open}
                    align="end"
                    label={t('舞台缩放')}
                    className="stage-zoom-pop"
                    width={252}
                    opener={button.current}
                    onClose={close}
                >
                    <div className="anchor-pop-title">{t('舞台缩放')}</div>
                    <div className="stage-zoom-chips">
                        <button
                            type="button"
                            className={`stage-zoom-chip${zoom.mode === 'fit' ? ' is-on' : ''}`}
                            onClick={() => setStageZoom({mode: 'fit'})}
                        >{t('适应窗口')}</button>
                        <button
                            type="button"
                            className={`stage-zoom-chip${zoom.mode === 'fitInteger' ? ' is-on' : ''}`}
                            onClick={() => setStageZoom({mode: 'fitInteger'})}
                        >{t('整数倍适应')}</button>
                    </div>
                    <div className="stage-zoom-chips">
                        {PRESETS.map(preset => (
                            <button
                                key={preset}
                                type="button"
                                className={`stage-zoom-chip${zoom.mode === 'manual' &&
                                    Math.abs(zoom.scale - preset) < 1e-6 ? ' is-on' : ''}`}
                                onClick={() => setStageZoom({mode: 'manual', scale: preset})}
                            >{preset * 100}%</button>
                        ))}
                    </div>
                    <label className="stage-zoom-row">
                        <span>
                            {t('倍率', {_: '缩放'})}
                            <small>{t('回车生效')}</small>
                        </span>
                        <input
                            ref={input}
                            className="stage-zoom-input"
                            type="number"
                            min={1}
                            step="any"
                            value={draft}
                            onChange={e => setDraft(e.target.value)}
                            onBlur={commit}
                            onKeyDown={e => {
                                if (e.key === 'Enter') {
                                    commit();
                                }
                            }}
                        />
                        <span className="stage-zoom-unit">%</span>
                    </label>
                    <div className="stage-zoom-row">
                        <span>
                            {t('像素对齐')}
                            <small>{t('每个舞台像素正好对应整数个屏幕像素')}</small>
                        </span>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={zoom.pixelAlign}
                            aria-label={t('像素对齐')}
                            className={`stage-zoom-switch${zoom.pixelAlign ? ' is-on' : ''}`}
                            onClick={() => setStageZoom({pixelAlign: !zoom.pixelAlign})}
                        ><span /></button>
                    </div>
                    <div className="stage-zoom-size">
                        {t('{stage} → {shown} 屏幕像素', {
                            stage: `${stage.width} × ${stage.height}`,
                            shown: `${deviceWidth} × ${deviceHeight}`
                        })}
                    </div>
                    <div className="stage-zoom-hint">
                        {t('按住 {mod} 在舞台上滚动滚轮，或按 {in} / {out}，每次停在整数倍', {
                            mod: isMac() ? 'Cmd' : 'Ctrl',
                            in: readable(keymap['stage.zoomIn'] ?? ''),
                            out: readable(keymap['stage.zoomOut'] ?? '')
                        })}
                    </div>
                </AnchorPop>
            ) : null}
        </>
    );
};

export default StageZoomControl;
