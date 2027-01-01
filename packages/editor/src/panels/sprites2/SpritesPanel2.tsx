import React from 'react';
import {followStage} from '@/scenes/scenes';
import {ROOT_PLACE} from '@/files/gandiFiles';
import {createSpriteFrom} from '@/library/library';
import {libEntryIdsOf, newSpriteHint, readLibraryDrop} from '@/library/dnd';
import {t} from '@/i18n';
import CollapsibleInspector from '../sprites/CollapsibleInspector';
import {isFileDrag, treeType, type DropSpot} from '../sprites/treeDnd';
import {useExplorer} from './useExplorer';
import {useStuck} from './useStuck';
import Toolbar from './Toolbar';
import StageHeader from './StageHeader';
import Tree from './Tree';
import Dialogs from './Dialogs';
import './sprites2.css';

/**
 * 角色栏（新版界面）：按资源管理器的规矩从零写的一套。
 *
 * 从上到下：搜索和工具条 → 舞台标题栏（固定）→ 树（只有一种行）→ 选中角色的数值栏。
 * 这个文件只管摆放和「列表空白处」的拖放 / 右键；每一行的画法在 Row，层次和顺序在 Tree，
 * 所有状态和旧逻辑模块的接线在 useExplorer。设计规则写在 sprites2.css 的头上。
 */
const SpritesPanel2: React.FC = () => {
    const x = useExplorer();
    const {dnd, marks} = x;
    useStuck(() => x.listRef.current);
    const editing = x.targets.find(one => one.id === x.editingTargetId);
    /** 列表空白处作为树里拖放的落点：舞台根这一层，能排序时就是这一层的最后。 */
    const blankSpot = (stageId: string): DropSpot => ({
        holds: {containerId: stageId, folder: ''}, sortable: !x.search && x.stageOpen, blank: true, depth: 0
    });

    return (
        <div
            className="sp2-panel"
            data-density={x.density}
            data-guides={x.guides}
            data-indent={x.indent}
            style={{'--sp2-indent-scale': x.indentScale} as React.CSSProperties}
        >
            <Toolbar x={x} />
            <div
                className="sp2-list"
                ref={x.setList}
                role="tree"
                aria-multiselectable="true"
                // 有焦点行时 Tab 直接落在那一行（roving tabindex），容器只在没有焦点行时进 Tab 序。
                tabIndex={x.selState.focus ? -1 : 0}
                onKeyDown={x.onKeyDown}
                onFocus={x.onFocus}
                // 空白处右键：行自己的菜单会 stopPropagation，到不了这里。
                onContextMenu={e => x.openMenu(e, x.menus.blankMenu())}
                // 靠近上 / 下边缘时自动滚动（捕获阶段：行认领了的拖动也算）。
                onDragOverCapture={e => marks.scrollTick(e)}
                // 指针真的离开了列表才清落点；行与行之间不清，先清再设就是闪。
                onDragLeave={e => {
                    const to = e.relatedTarget as Node | null;
                    if (to && !e.currentTarget.contains(to)) {
                        marks.clear();
                        marks.stop();
                    }
                }}
                // 落在空白处：树里拖来的排到舞台根的最后，库里的图新建角色，系统文件传给舞台。
                onDragOver={e => marks.sweep(() => {
                    // 和文件管理器一样：最后一行以下的空白 = 这一层的末尾（搜索过滤着、舞台收起时只是放进舞台根）
                    if (x.stage && dnd.flightOver(e, blankSpot(x.stage.id))) {
                        return;
                    }
                    if (dnd.overCode(e, ROOT_PLACE, {blank: true})) {
                        return;
                    }
                    dnd.allow(e, 'group:', treeType('sprite'));
                    dnd.allowLibrary(e, 'group:', ['image'], newSpriteHint());
                    dnd.allowFiles(e, 'group:', dnd.fileHint(e, x.stage?.id ?? ''));
                })}
                // 文件落下时亮着的是列表本身（没有哪一行认领）：在捕获阶段拿走，不然行的落下处理会把文件吞掉。
                onDropCapture={e => {
                    if (!isFileDrag(e) || marks.current() !== 'group:') {
                        return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    marks.clear();
                    dnd.uploadFiles([...e.dataTransfer.files], x.stage?.id ?? '', '');
                }}
                onDrop={e => {
                    if (x.stage && dnd.flightDrop(e, blankSpot(x.stage.id))) {
                        return;
                    }
                    if (dnd.dropCode(e, ROOT_PLACE)) {
                        return;
                    }
                    const lib = readLibraryDrop(e);
                    if (lib) {
                        e.preventDefault();
                        e.stopPropagation();
                        marks.clear();
                        // 一张图一个角色（声音建不出角色，跳过）。
                        for (const id of libEntryIdsOf(lib, 'image')) {
                            void createSpriteFrom(id);
                        }
                        return;
                    }
                    dnd.dropSpriteInFolder(e, '');
                }}
            >
                <StageHeader x={x} />
                {x.stageOpen || !x.stage ? <Tree x={x} /> : null}
                {/* 舞台演的和正在编辑的不是同一个场景时，贴着左下角的一小枚；一致时不在 DOM 里。 */}
                {x.stagePlaying ? (
                    <div className="sp2-chip">
                        <span>{t('舞台正在显示「{name}」', {name: x.stagePlaying.name})}</span>
                        <button type="button" onClick={followStage}>{t('跟随')}</button>
                    </div>
                ) : null}
                {/* 行尾插不下浮标的落点（空白处、条目行）的那句话，由 treeDropMarks 贴在这里。 */}
            </div>
            <CollapsibleInspector target={editing} />
            <Dialogs x={x} />
        </div>
    );
};

export default SpritesPanel2;
