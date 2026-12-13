import React, {useEffect, useState} from 'react';
import greenFlagIcon from './icons/green-flag.svg';
import pauseIcon from './icons/pause.svg';
import resumeIcon from './icons/resume.svg';
import stopIcon from './icons/stop.svg';
import {engine} from '@/vm/engine';
import {useRunState} from '@/vm/useRunState';
import {onProjectSettingsChanged, readProjectSettings} from '@/vm/projectSettings';
import {openSettings} from './openSettings';
import {
    supported as pipSupported,
    isActive as pipActive,
    onChanged as onPipChanged,
    toggle as togglePip
} from '@/stage/pictureInPicture';
import './controls.css';
import {t} from '@/i18n';
import {MouseReadout} from '@/stage/MousePosition';
import StageZoomControl from '@/stage/StageZoomControl';
import {CompileIcon, FullscreenIcon, PipIcon, TurboIcon, UnfullscreenIcon} from './stageToolIcons';

/**
 * 点这一排的按钮不拿焦点。
 *
 * 按钮被点过就留着焦点，之后的按键全打在它身上：作品收不到（舞台的键盘只收落在
 * 页面本身上的键），按任何键浏览器都会把它当成在用键盘、画出焦点框 —— 全屏后按数字
 * 键「选中了全屏按钮」就是这个；回车、空格还会再按它一次，一按就退出了全屏。
 * 按下时拦掉默认的聚焦，顺手把别处的焦点也放掉（和点舞台画布一样），按键就回到页面上、
 * 交给作品。键盘用户照样能 Tab 到这些按钮上。
 * @param e 按下事件
 */
const keepKeysForProject = (e: React.MouseEvent<HTMLElement>): void => {
    e.preventDefault();
    const active = e.currentTarget.ownerDocument.activeElement as HTMLElement | null;
    active?.blur?.();
};

/**
 * The stage's bar, laid out the way Gandi 2.0 lays it out.
 *
 * On the left the three rounded buttons -- green, amber, red -- that go from
 * half to full opacity when there is something to act on, and beside them
 * where the pointer is on the stage.  On the right what changes how the stage
 * runs or how big it is: turbo, compile, and full screen.
 *
 * The stage's shape is not here.  It is a property of the work rather than
 * something reached for while working, so it lives in the settings, where 2.0
 * keeps it.
 *
 * The pause button swaps its icon for a play arrow once the project is paused,
 * which is what 2.0 does rather than putting a second button beside it.
 */
const StageControls: React.FC<{
    turbo: boolean;
    onTurbo: () => void;
    compiled: boolean;
    onCompile: () => void;
    /** Filling the screen with the stage, and coming back out of it. */
    fullscreen: boolean;
    onFullscreen: () => void;
    /** The pointer's place on the stage, when it is being shown. */
    /** 要不要显示指针坐标。数字自己跟着指针走，不经过 React，见 stage/MousePosition。 */
    mouse?: boolean;
    /**
     * 要不要画全屏那颗。
     *
     * 画中画窗口里不画 —— 那边 `document.fullscreenEnabled` 是 false，浏览器根本
     * 不允许，点了只会静静地什么都不发生。
     */
    showFullscreen?: boolean;
    /**
     * 要不要画倍率读数。
     *
     * 画中画窗口里不画 —— 小窗里的画面是照那扇窗自己的大小算的（见 stage/pictureInPicture 的 fit），
     * 不听这份倍率，摆在上面只会让人以为改了没用。
     */
    showZoom?: boolean;
}> = ({turbo, onTurbo, compiled, onCompile, fullscreen, onFullscreen, mouse, showFullscreen = true, showZoom = true}) => {
    const [inPip, setInPip] = useState(pipActive());
    useEffect(() => onPipChanged(setInPip), []);
    const run = useRunState();
    const [fps, setFps] = useState(() => readProjectSettings().framerate);
    useEffect(() => onProjectSettingsChanged(now => setFps(now.framerate)), []);

    return (
        <div className="controls">
            <img
                className={`control is-go${run.running ? ' is-active' : ''}`}
                src={greenFlagIcon}
                alt=""
                draggable={false}
                onMouseDown={keepKeysForProject}
                title={t('运行（Shift：从当前场景开始）')}
                onClick={e => engine.greenFlag({fromEntry: !e.shiftKey})}
            />
            <img
                // 暂停永远可用：作品里没有脚本在跑时（只靠扩展、物理、定时器推着走）
                // 也要能冻住它，不能因为「没线程」就变暗、点不动。
                className="control is-pause is-active"
                src={run.paused ? resumeIcon : pauseIcon}
                alt=""
                draggable={false}
                onMouseDown={keepKeysForProject}
                title={run.paused ? t('继续') : t('暂停')}
                onClick={() => engine.setPaused()}
            />
            <img
                className={`control is-stop${run.running ? ' is-active' : ''}`}
                src={stopIcon}
                alt=""
                draggable={false}
                onMouseDown={keepKeysForProject}
                title={t('停止')}
                onClick={() => engine.stopAll()}
            />

            {/* Where the pointer is, which 2.0 puts right here beside the
                buttons -- the one number a project is always being checked
                against while it is being built. */}
            {mouse ? <MouseReadout /> : null}

            {/*
              * 右边这一组：一种按钮、一套图标（见 stageToolIcons），三组之间一条细竖线。
              *
              *   倍率 │ 帧率 │ 加速 编译 │ 画中画 全屏
              *
              * 以前这里四种样子挤在一起：帧率是带底色的胶囊，加速 / 编译装在一个凹槽里、
              * 用蒙版图片，画中画是线条图，全屏是一张 <img>。现在全都是
              * 同样大小的透明按钮，悬停同一层底色，「开着」统一是橙色图标加一层淡橙底 ——
              * 编辑器里到处都是蓝色，用蓝色表示「开着」认不出来（2.0 的加速 / 编译也是橙色）。
              */}
            <span className="controls-tools">
                {/*
                  * 倍率读数：现在画的是百分之几，点开调档位 / 像素对齐（见 stage/StageZoomControl）。
                  * 舞台在画中画里的时候不画：那边的画面不归这份倍率管。
                  */}
                {showZoom && !inPip ? (
                    <>
                        <StageZoomControl />
                        <i className="controls-sep" aria-hidden="true" />
                    </>
                ) : null}
                {/*
                  * 帧率角标：作品跑多快是作品自己的设置，改过之后别处看不出来。
                  *
                  * 没有它的时候，「我的作品怎么比别人的慢一倍」这种问题根本无从查起 ——
                  * 30 和 60 的差别在画面上就是「感觉有点卡」，不会有人想到去翻设置。
                  * 点一下直接去改。
                  */}
                <button
                    type="button"
                    onMouseDown={keepKeysForProject}
                    className="tool is-text"
                    title={t('作品帧率 · 点击修改')}
                    onClick={() => openSettings('project')}
                >{fps === 0 ? t('不限帧率') : t('{n} 帧', {n: Number(fps.toFixed(1))})}</button>
                <i className="controls-sep" aria-hidden="true" />
                <button
                    type="button"
                    onMouseDown={keepKeysForProject}
                    className={`tool${turbo ? ' is-on' : ''}`}
                    title={t('加速模式：不再等待屏幕刷新')}
                    aria-pressed={turbo}
                    onClick={onTurbo}
                ><TurboIcon /></button>
                <button
                    type="button"
                    onMouseDown={keepKeysForProject}
                    className={`tool${compiled ? ' is-on' : ''}`}
                    title={t('编译模式：把脚本编译成 JavaScript 再运行')}
                    aria-pressed={compiled}
                    onClick={onCompile}
                ><CompileIcon /></button>
                <i className="controls-sep" aria-hidden="true" />
                {/*
                  * 画中画：把舞台搬进一扇始终置顶的小窗，可以拖到副屏。
                  * 只有 Chromium 系有这个 API，别的浏览器里这颗按钮不出现。
                  */}
                {pipSupported() ? (
                    <button
                        type="button"
                        onMouseDown={keepKeysForProject}
                        className={`tool${inPip ? ' is-on' : ''}`}
                        title={inPip ? t('收回舞台') : t('将舞台移至画中画')}
                        aria-pressed={inPip}
                        onClick={() => void togglePip()}
                    ><PipIcon /></button>
                ) : null}
                {showFullscreen ? (
                    <button
                        type="button"
                        onMouseDown={keepKeysForProject}
                        className="tool"
                        title={fullscreen ? t('退出全屏') : t('全屏')}
                        onClick={onFullscreen}
                    >{fullscreen ? <UnfullscreenIcon /> : <FullscreenIcon />}</button>
                ) : null}
            </span>
        </div>
    );
};

export default StageControls;
