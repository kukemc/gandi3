import React, {useRef, useState} from 'react';
import {useDock} from '@/dock/DockContext';
import ContextMenu, {type ContextMenuItem, type ContextMenuState} from '@/ui/ContextMenu';
import {navIcons} from '@/ui/navIcons';
import {useRunState} from '@/vm/useRunState';
import {useScenes} from './useScenes';
import {openScenesPanel, useSceneManageButton} from './managePanel';
import {addScene, followStage, sceneLabel, switchScene} from './scenes';
import './scenes.css';
import {t} from '@/i18n';

/**
 * 顶栏上的场景胶囊：写着**你在改哪个场景**，点开是一份能直接切的清单。
 *
 * 舞台在演的可以是另一个（积木在运行时切走了），那时胶囊后面多一句「舞台：X」，
 * 点它就跟过去。一致时一个字都不多。
 *
 * 场景是作品的状态，所以放在左簇、跟作品名挨着，不放右边那排全局动作里。下拉
 * 用右键菜单那套（有 ✓ / 提示 / 分隔 / 禁用），锚在按钮下沿。
 */
const SceneSwitcher: React.FC = () => {
    const dock = useDock();
    const {scenes, currentId, editingId} = useScenes();
    const run = useRunState();
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const button = useRef<HTMLButtonElement>(null);
    /*
     * 菜单开着时再点按钮应该是「收起」。
     *
     * 可菜单在 mousedown 的捕获阶段就已经关了，等 click 到这儿时 state 早是空的，
     * 会当成「打开」又弹出来。所以在 mousedown 时记一下当时开没开。
     */
    const wasOpen = useRef(false);
    // 积木栏「场景」分类里那颗「管理场景…」按钮也开这扇窗；胶囊是常驻的，听在这儿。
    useSceneManageButton(dock);

    // 胶囊写的是编辑场景 —— 顶栏说的是「你在哪儿」，不是「舞台在演什么」
    const current = scenes.find(s => s.id === editingId) ??
        scenes.find(s => s.id === currentId) ?? null;
    const playing = scenes.find(s => s.isCurrent && !s.isEditing) ?? null;
    if (!current) {
        return null;
    }

    const open = (): void => {
        const box = button.current?.getBoundingClientRect();
        const items: ContextMenuItem[] = scenes.map(scene => ({
            label: sceneLabel(scene.name),
            // ✓ 标的是「你在改哪个」；舞台在演别的那一项右边写一句，两种身份一眼分得开
            icon: scene.isEditing ? '✓' : undefined,
            hint: scene.isCurrent && !scene.isEditing ? t('舞台显示') : (scene.isEntry ? t('入口') : undefined),
            onClick: () => switchScene(scene.id)
        }));
        items.push(
            {
                label: t('新建场景'),
                border: true,
                onClick: () => {
                    addScene();
                }
            },
            // 弹一扇悬浮窗，从胶囊底下长出来；怎么开、开在哪见 managePanel。
            // 积木栏里那颗同名的按钮走的是同一个函数。
            {
                label: t('管理场景…'),
                onClick: () => openScenesPanel(dock, button.current?.getBoundingClientRect())
            }
        );
        setMenu({x: box?.left ?? 0, y: box?.bottom ?? 0, items});
    };

    return (
        <div className="file-menu scene-switcher">
            <button
                ref={button}
                type="button"
                className={`app-action${menu ? ' is-open' : ''}`}
                title={t('当前场景')}
                aria-haspopup="menu"
                aria-expanded={!!menu}
                // pointerdown 而不是 mousedown：手指点下去时菜单在 pointerdown 就关了（见 ui/touchDown）。
                onPointerDown={() => {
                    wasOpen.current = !!menu;
                }}
                onClick={() => {
                    if (wasOpen.current) {
                        wasOpen.current = false;
                        return;
                    }
                    open();
                }}
            >
                {navIcons.scenes}
                <span className="scene-switcher-name">{sceneLabel(current.name)}</span>
                {run.running ? <span className="scene-switcher-run">{t('· 运行中')}</span> : null}
                <span className="scene-switcher-caret" aria-hidden="true">▾</span>
            </button>
            {playing ? (
                <button
                    type="button"
                    className="scene-switcher-stage"
                    title={t('舞台正在显示「{name}」，当前编辑「{name2}」。点击切换到该场景。', {name: sceneLabel(playing.name), name2: sceneLabel(current.name)})}
                    onClick={followStage}
                >{t('舞台：{name}', {name: sceneLabel(playing.name)})}</button>
            ) : null}
            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </div>
    );
};

export default SceneSwitcher;
