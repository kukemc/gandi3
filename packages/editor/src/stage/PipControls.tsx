import React, {useEffect, useState} from 'react';
import {engine} from '@/vm/engine';
import StageControls from '@/ui/StageControls';

/**
 * 画中画窗口里那一排控制按钮。
 *
 * 和网页里那一排是**同一个组件**，所以绿旗、暂停、停止、加速、编译、帧率角标
 * 都一样 —— 样式表是整份拷过去的，画出来也一样。
 *
 * 它在画中画那个文档里自己挂一个 React 根（见 pictureInPicture.ts）：React 的事件是
 * 委托在根容器上的，把主树的东西 portal 过去，那边点了不会有反应。
 *
 * 两样东西这里不画：
 *
 * - **全屏**。画中画窗口里 `document.fullscreenEnabled` 是 false，浏览器不允许，
 *   点了什么都不会发生。要更大就拉这扇窗，或者用它自己的最大化。
 * - **鼠标坐标**。那个读数跟的是网页那边的指针，在这扇窗里永远不动。
 * - **倍率**。小窗里的画面是照这扇窗自己的大小算的，不听网页那边的倍率。
 */
const PipControls: React.FC = () => {
    const [turbo, setTurbo] = useState(engine.isTurbo());
    const [compiled, setCompiled] = useState(engine.isCompiled());

    // 积木也能改这两个开关，所以问引擎要、不自己记
    useEffect(() => engine.onModesChanged(() => {
        setTurbo(engine.isTurbo());
        setCompiled(engine.isCompiled());
    }), []);


    return (
        <StageControls
            turbo={turbo}
            onTurbo={() => {
                const next = !turbo;
                engine.setTurbo(next);
                setTurbo(next);
            }}
            compiled={compiled}
            onCompile={() => {
                const next = !compiled;
                engine.setCompiled(next);
                setCompiled(next);
            }}
            fullscreen={false}
            onFullscreen={() => undefined}
            showFullscreen={false}
            showZoom={false}
            mouse={false}
        />
    );
};

export default PipControls;
