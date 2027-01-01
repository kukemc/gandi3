import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {useDock} from '@/dock/DockContext';
import {installShareToSprite, onShareHover} from '@/blocks/shareToSprite';
import {engine, targetById} from '@/vm/engine';
import {useTargets, TargetSummary} from '@/vm/useTargets';
import {useScenes} from '@/scenes/useScenes';
import {followStage} from '@/scenes/scenes';
import {
    addModule,
    deleteSprite,
    isModuleName,
    moduleName,
    getSharedSprites,
    dormantCostumeUrl
} from '@/vm/sprites';
import {canEdit} from '@/collab/session';
import {transfer} from './treeMove';
import {containerOfFile, hiddenRootPageOf, listFolders, listItems, moveItem, parentOf, type TreeItem} from '@/vm/tree';
import {addRandomSprite, addSpriteFromLibrary, LibraryItem, SPRITES} from '@/libraries';
import LibraryPicker from '@/libraries/LibraryPicker';
import ContextMenu, {ContextMenuItem, ContextMenuState} from '@/ui/ContextMenu';
import NameDialog from '@/ui/NameDialog';
import {
    folderOf,
    listExtraFiles,
    listFiles,
    onCodeFilesChanged,
    isRootFile,
    rootFileId
} from '@/files/codeFiles';
import {noteOpened} from '@/files/QuickOpen';
import {onCurrentFileChanged, setCurrentFile}
    from '@/files/currentFile';
import {panelId} from '@/panels/registry';
import {eyeHide, eyeShow} from '@/ui/eyeIcons';
import moduleIcon from '@/ui/icons/am-box.svg';
import uploadIcon from '@/ui/icons/am-file-upload.svg';
import surpriseIcon from '@/ui/icons/am-surprise.svg';
import {LuChevronDown, LuPlus} from 'react-icons/lu';
import {highlightTarget} from '@/stage/highlightEvents';
import searchIcon from '@/ui/icons/am-search.svg';
import {
    addAssetInto,
    AssetItem,
    listAssets,
    onAssetFoldersChanged,
    type AssetKind
} from '@/files/assets';
import {onCurrentAssetChanged, setCurrentAsset} from '@/files/currentAsset';
import {onClipboardChanged} from '@/files/clipboard';
import {toast} from '@/ui/toast';
import {setSetting} from '@/settings';
import {
    addCostumeFromLibrary,
    addBackdropFromLibrary,
    addSoundFromLibrary,
    BACKDROPS,
    COSTUMES,
    SOUNDS
} from '@/libraries';
import NodeTree from './NodeTree';
import type {TreeCtx} from './TreeRows';
import {bindReveal} from './reveal';
import {shownRowOf, shownView} from './shownRow';
import Presence, {isOnItem, presenceOf} from './Presence';
import {useCodeFiles} from './useCodeFiles';
import {
    isContainerOpen, isFolderOpen, isStageOpen, openFolderChain, revealPlaceRow, setContainerOpen, setFolderOpen,
    setStageOpen
} from './treeOpen';
import {placeToContainer} from './treePlace';
import StageRoot from './StageRoot';
import {
    getFileById, ROOT_PLACE, useGandiFiles, type FilePlace
} from '@/files/gandiFiles';
import {useFollowView} from '@/files/followView';
import {usePeers} from '@/collab/usePeers';
import CollapsibleInspector from './CollapsibleInspector';
import SceneScopeDialog from './SceneScopeDialog';
import {createSpriteFrom} from '@/library/library';
import {
    libEntryIdsOf,
    newSpriteHint,
    readLibraryDrop
} from '@/library/dnd';
import {createMenus} from './menus';
import {
    dropSide, isFileDrag, startTreeDrag, treeType, useTreeDnd
} from './treeDnd';
import {filePlaceOf, makePaste, useTreeKeys, type TreeKeysCtx} from './treeKeys';
import {
    dropMissing, focusKey, getSel, keyOf, makeSelView, parseKey, pendingFocusKey, requestFocus,
    rowElement, selectOnly, useSelectAddedSprite, useTreeSel, type RowKey
} from './treeSelection';
import {canRenameRow, deleteRows, renameRow, transferCodes} from './treeOps';
import RenameInput, {type RenameView} from './RenameInput';
import Highlight from './Highlight';
import MoveToDialog from './MoveToDialog';
import type {AssetSpot} from './treeTypes';
import './sprites.css';
import {t as i18nT} from '@/i18n';

import {displayName as shownName} from '@/vm/displayName';
/**
 * The project explorer: the stage, the sprites, and each sprite's code files.
 *
 * A sprite is a folder of scripts -- see files/codeFiles -- so the pane that
 * lists sprites is the pane that lists files, and it is built like an
 * editor's explorer rather than like Scratch's sprite tray: a search box at
 * the top, entries that open into their own tree, and the numbers for
 * whatever is selected along the bottom.  The costume still comes first on
 * every row, because that is how a sprite is recognised.
 */

/*
 * 「跨场景」那一组是不是展开的。
 *
 * 和别的展开状态（treeOpen.ts）一样活在组件外面：切场景会把这个面板重挂，而这一组恰恰是切场景时
 * 唯一不该动的东西 —— 收起来的组不能因为换了个场景又自己弹开。默认展开，它通常只有
 * 一两个角色。
 */
let sharedGroupOpen = true;


const SpritesPanel: React.FC = () => {
    const dock = useDock();
    const {targets, editingTargetId} = useTargets();
    const peers = usePeers();
    // 右键菜单里的「复制到场景 / 移到场景 / 在哪些场景出现」，以及跨场景角标上
    // 那串场景名，都要这份。列表本身仍然只装此刻在场上的角色。
    const {scenes, currentId: currentSceneId, editingId: editingSceneId} = useScenes();
    /*
     * 舞台在演的那个场景，当它不是正在编辑的那个时。
     *
     * 积木在运行时切场景**不动编辑器**，所以这两个会分家。分家时列表里列的是编辑场景
     * 的角色 —— 说一句是哪儿在演，再给一条过去的路，别的什么都不做（作品一秒能切好
     * 几次场景，弹一次提示就废了）。
     */
    const stagePlaying = (editingSceneId && currentSceneId && editingSceneId !== currentSceneId) ?
        (scenes.find(s => s.id === currentSceneId) ?? null) :
        null;
    /** 正在设置场景名单的角色 id；对话框从 targets 里现取它的名单。 */
    const [scoping, setScoping] = useState<string | null>(null);
    // The record lives on the VM; this is how the pane hears that it changed.
    const [filesTick, setFilesTick] = useState(0);
    React.useEffect(() => onCodeFilesChanged(() => setFilesTick(n => n + 1)), []);
    // Which file each sprite is open at, so the tree can mark it.
    React.useEffect(() => onCurrentFileChanged(() => setFilesTick(n => n + 1)), []);
    // Costume and sound folders, and which of them is being edited.
    React.useEffect(() => onAssetFoldersChanged(() => setFilesTick(n => n + 1)), []);
    React.useEffect(() => onCurrentAssetChanged(() => setFilesTick(n => n + 1)), []);
    // What is on the clipboard decides what the paste items say.
    React.useEffect(() => onClipboardChanged(() => setFilesTick(n => n + 1)), []);
    /*
     * The sprite a stack of blocks is currently being held over.
     *
     * That drag is Blockly's, not the browser's, so it does not arrive as
     * dragover on these rows -- see blocks/shareToSprite, which watches the
     * pointer and works out which row it is on.
     */
    const [shareHover, setShareHover] = useState<string | null>(null);
    useEffect(() => {
        installShareToSprite();
        return onShareHover(id => setShareHover(id));
    }, []);
    const [query, setQuery] = useState('');
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    /** 上一个右键菜单弹在哪：二级菜单（选场景）要弹在同一个地方。 */
    const [picking, setPicking] = useState(false);
    const [namingModule, setNamingModule] = useState(false);
    const [foldering, setFoldering] = useState<{id: string; name: string; ids?: string[]} | null>(null);
    /** One dialog for every "what should it be called": see askForName. */
    const [asking, setAsking] = useState<{
        title: string;
        label?: string;
        initial?: string;
        onOk: (name: string) => void;
    } | null>(null);
    /*
     * 哪些角色和文件夹是展开的活在 treeOpen.ts 里：打开一个面板会重建停靠栏的面板列表、
     * 把这个面板重挂，每打开一个文件树就全折起来没法用。这里只负责在它们变了之后重画。
     */
    const [, redraw] = useState(0);
    /** 展开容器（角色或舞台）和里面的文件夹，让刚放进去的东西看得见。 */
    const reveal = (containerId: string, folder = ''): void => {
        revealPlaceRow(containerId, folder);
        redraw(n => n + 1);
    };
    // 代码文件（JSON / GLSL / Python / JS / 扩展）：新建、上传、改名、删除、挪位置都在这个 hook 里。
    const codeFiles = useGandiFiles();
    const code = useCodeFiles(codeFiles);
    // 工作区换成文件 / 换回积木时，「正在看的那一行」要跟着换（见 shownRow.ts）
    const followView = useFollowView();
    // 协作里别人在看哪一项：头像画在行尾，悬停时换成按钮。
    const presence = useMemo(
        () => presenceOf(peers, (tid, fid) => {
            const page = listFiles(tid).find(f => f.id === fid);
            return page ? folderOf(page.path) : '';
        }, fid => {
            const file = codeFiles.find(f => f.id === fid);
            return file && file.folder ? {owner: containerOfFile(file), folder: file.folder} : null;
        }, (tid, kind, id) => {
            // 造型 / 声音所在的文件夹：折叠的文件夹行靠它知道里面有人。
            const target = targetById(tid);
            const list = kind === 'costume' ? target?.getCostumes?.() : target?.getSounds?.();
            const item = (list ?? []).find((one: {id: string}) => one.id === id);
            return item ? (item.folder ?? '') : null;
        }, tid => {
            // 角色在舞台级的哪个文件夹里：折叠的文件夹行靠它知道里面有人。
            const one = targetById(tid);
            const stageId = stageRef.current?.id;
            return one && !one.isStage && stageId ? {container: stageId, folder: String(one.folder ?? '')} : null;
        }),
        // filesTick：造型 / 声音改名、挪文件夹、新建文件夹时也要重算，不然头像落在旧的位置上。
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [peers, codeFiles, filesTick]
    );
    /** Which sprite a library pick is for, and which folder it lands in. */
    const [pickingAsset, setPickingAsset] = useState<AssetSpot | null>(null);

    const search = query.trim().toLowerCase();



    const stage = targets.find(t => t.isStage);
    // 「在角色栏中显示」的订阅只挂一次，读到的舞台要是最新的。
    const stageRef = useRef(stage);
    stageRef.current = stage;
    const sprites = targets.filter(t => !t.isStage);

    const displayName = (target: TargetSummary): string =>
        (isModuleName(target.name) ? moduleName(target.name) : shownName(target.name, true));

    /**
     * 有场景名单的角色 —— 「跨场景」那一组装的就是它们。
     *
     * 模块不算：`#modules/` 的角色在 VM 里恒为 `'*'`（全局自制积木要在所有场景
     * 可用），那是它的身份，不是谁设的名单。把它们也拢进这一组，等于把每个作品的
     * 角色列表重排一遍，而且右键还会给出一个改不动的开关。
     */
    const isShared = (target: TargetSummary): boolean =>
        target.sceneSet !== null && !isModuleName(target.name);

    /** 角标和 tooltip 上那串场景名，按场景面板的顺序。 */
    const sceneNamesOf = (target: TargetSummary): string[] => {
        if (target.sceneSet === '*') {
            return scenes.map(scene => scene.name);
        }
        const wanted = new Set(target.sceneSet ?? []);
        return scenes.filter(scene => wanted.has(scene.id)).map(scene => scene.name);
    };

    /** 一个条目在界面上的字（搜索认的就是它）：积木页没名字时叫「积木页」，文件带后缀。 */
    const itemText = (item: TreeItem): string => {
        if (item.kind === 'file') {
            return item.fileName ?? item.name;
        }
        return item.kind === 'page' && !item.name ? i18nT('积木页') : item.name;
    };

    /** 一个角色（或舞台）里有没有东西的名字命中了搜索词：造型、声音、积木页、文件、文件夹都算。 */
    const containerHits = (id: string): boolean =>
        listItems(id).some(item => item.kind !== 'sprite' && itemText(item).toLowerCase().includes(search)) ||
        listFolders(id).some(path => path.toLowerCase().includes(search));

    /** A sprite is shown if its own name matches, or something in it does. */
    const hits = (target: TargetSummary): boolean => {
        if (!search) {
            return true;
        }
        return displayName(target).toLowerCase().includes(search) || containerHits(target.id);
    };

    /*
     * 跨场景角色单独一组，不进文件夹，也不排进普通角色里。
     *
     * 它们切场景时是不动的，列表里也就不该跟着别人重排 —— 摆在一起、一直在同一个
     * 位置，才看得出「这几个是常驻的」。
     */
    const shared = useMemo(
        () => sprites.filter(target => isShared(target) && hits(target)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [sprites, search, codeFiles, filesTick]
    );

    /*
     * 名单里没有当前场景的跨场景角色。
     *
     * 它们此刻不在 `runtime.targets` 里，targetsUpdate 一个字都不会提 —— 只按
     * targetsUpdate 画的话，用户把一个角色挪出当前场景之后就再也找不到它了。所以
     * 这一组的名单走 `vm.getSharedSprites()`，缺的那几个补成一行只读的。
     */
    const absentShared = useMemo(() => {
        const present = new Set(targets.map(t => t.id));
        return getSharedSprites()
            .filter(one => !present.has(one.id) && !isModuleName(one.name))
            .filter(one => !search || one.name.toLowerCase().includes(search))
            .map(one => ({
                id: one.id,
                name: one.name,
                folder: '',
                isStage: false,
                costumeUrl: dormantCostumeUrl(one.id),
                costumeCount: 0,
                soundCount: 0,
                x: 0,
                y: 0,
                size: 100,
                direction: 90,
                visible: true,
                sceneSet: one.sceneSet
            } as TargetSummary));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targets, scenes, currentSceneId, search]);

    /** 模块：它们不在舞台的文件夹树里（只放代码），统一画在角色后面。 */
    const modules = sprites.filter(target => isModuleName(target.name) && hits(target));

    /*
     * 树里只有一行是「正在看的」（名字用强调色）：工作区此刻真正显示的那个东西，见 shownRow.ts。
     * 整行的底色只跟选中集合走；编辑目标角色只有名字 500 字重。
     */
    const shown = shownView(shownRowOf(dock.layout, followView, editingTargetId));
    /** 工作区正显示着这个角色 / 舞台没起名的根页：它没有自己的行，强调色画在容器行的名字上。 */
    const isRootOpen = (tid: string): boolean => {
        const hidden = hiddenRootPageOf(tid);
        return hidden !== null && shown.openPageId(tid) === hidden;
    };

    /*
     * 选中模型（见 treeSelection.ts）：点行 = 选中并打开，Ctrl 点 = 切换成员，Shift 点 = 范围选；
     * 键盘焦点就是 DOM 焦点，停在某一行上。Ctrl+C / V 拷贝和粘贴的是焦点行，和文件管理器一样。
     */
    const sel = useTreeSel();
    const listRef = useRef<HTMLDivElement | null>(null);
    const selView = makeSelView(sel, () => listRef.current);
    useSelectAddedSprite(targets, editingTargetId);
    /** 正在行内改名的那一行，和它的红字（重名之类）。 */
    const [renaming, setRenaming] = useState<{key: RowKey; problem: string | null} | null>(null);
    /** 「移动到…」选择器里要移动的代码文件 id。 */
    const [moving, setMoving] = useState<string[] | null>(null);



    const openMenu = (e: React.MouseEvent, items: ContextMenuItem[]): void => {
        e.preventDefault();
        e.stopPropagation();
        // A click made by the keyboard -- tab to the ⋮ and press Enter -- has
        // no pointer to open at, so the menu opens under the button instead of
        // in the corner of the window.
        if (e.clientX === 0 && e.clientY === 0 && e.currentTarget) {
            const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setMenu({x: box.left, y: box.bottom, items, scope: 'sprite.explorer'});
            return;
        }
        setMenu({x: e.clientX, y: e.clientY, items, scope: 'sprite.explorer'});
    };

    const openPanel = (targetId: string, kind: 'blocks' | 'costumes' | 'sounds' | 'rig'): void => {
        dock.openBeside(panelId(kind, targetId), 'blocks');
    };

    /*
     * Opening a file switches the workspace over to it.
     *
     * The editor already has a workspace on screen; opening a file is not
     * opening a window, any more than clicking a file in an editor's sidebar
     * opens a second editor.  The sprite is selected too, because a file
     * belongs to a sprite and the rest of the editor -- the palette, the
     * costumes, the inspector -- should be looking at the same one.
     *
     * A panel of its own is still one keystroke away: see openInNewPanel,
     * which is what the menu and a double-click offer.
     *
     * @param reveal 要不要把工作区弄到眼前来：不在布局里就添进来，被别的标签盖着
     *     就顶到前面。只在用户明确要求打开时才为真。
     */
    const openCodeFile = (
        targetId: string, fileId: string, reveal = false
    ): void => {
        noteOpened(targetId, fileId);
        setCurrentFile(targetId, fileId);
        engine.setEditingTarget(targetId);
        /*
         * 选个角色而已，不动布局，也不动当前聚焦的窗口。
         *
         * 布局是用户自己摆的：往里塞一个工作区、或者把他正看着的面板顶掉换成工作区，
         * 都是替他做了决定。换目标这件事只发生在后台 —— 等他下次真的看向工作区，
         * 那里就是这个角色。
         *
         * 明确要求打开的那几条路（双击角色、点角色里的某个脚本页、右键菜单「打开」、
         * 新建积木页）走 reveal，该添的添、该顶到前面的顶到前面。
         */
        if (reveal) {
            dock.openBeside('blocks', 'blocks');
        }
    };

    /**
     * A window of its own, which is what a double-click asks for.
     *
     * Placed a little in from the top left of the dock and given a workable
     * size; the dock keeps it inside itself from there.
     */
    const floatPanel = (panel: string): void => {
        const root = document.querySelector('.dock-root')?.getBoundingClientRect();
        const width = Math.min(560, Math.max(320, (root?.width ?? 900) * 0.42));
        const height = Math.min(520, Math.max(280, (root?.height ?? 700) * 0.55));
        dock.float(panel, {
            x: Math.round(((root?.width ?? 900) - width) / 2),
            y: Math.round(((root?.height ?? 700) - height) / 3),
            width: Math.round(width),
            height: Math.round(height)
        });
    };

    const openInNewPanel = (targetId: string, fileId: string): void => {
        noteOpened(targetId, fileId);
        floatPanel(panelId('blocks', targetId, fileId));
    };

    const askForName = (
        title: string, initial: string, onOk: (name: string) => void, label?: string
    ): void => setAsking({title, initial, label, onOk});

    /** Opening an asset shows it in its editor, in place, like opening a page. */
    const openAsset = (targetId: string, asset: AssetItem): void => {
        engine.setEditingTarget(targetId);
        setCurrentAsset(targetId, asset.kind, asset.index);
        // Into the tab strip the workspace is in: the editors belong together,
        // and a costume opened from the explorer is not a new window.
        dock.openBeside(asset.kind === 'costume' ? 'costumes' : 'sounds', 'blocks');
    };

    /** The same thing in a window of its own, for a double-click. */
    const openAssetInWindow = (targetId: string, asset: AssetItem): void => {
        engine.setEditingTarget(targetId);
        setCurrentAsset(targetId, asset.kind, asset.index);
        floatPanel(panelId(asset.kind === 'costume' ? 'costumes' : 'sounds', targetId));
    };

    /**
     * 选中一个角色（或舞台）当编辑目标，并打开它自己的那一页（根页）：根页就是「角色本身」，
     * 没起名时不在树里占一行；别的页各有各的行。别的面板（积木栏、造型……）跟着看它。
     */
    const selectSprite = (id: string): void => {
        engine.setEditingTarget(id);
        // 就算已经在这一页上也要叫一声：让文件预览窗口变回积木视图（见 files/followView）
        setCurrentFile(id, rootFileId(id));
        if (!targetById(id)?.isStage) {
            highlightTarget(id);
        }
    };

    /**
     * 单击角色（或舞台）行：选中，并展开 / 收起。
     *
     * 已经展开着、却还不是编辑目标的角色只选中、不收起：连续点几个展开着的角色，不该每点一下
     * 就有一个悄悄折起来。双击的第二下（detail > 1）也不再翻转。
     */
    const clickSprite = (id: string, detail = 1): void => {
        const wasEditing = id === editingTargetId;
        selectSprite(id);
        if (detail > 1) {
            return;
        }
        const open = isContainerOpen(id);
        if (!open || wasEditing) {
            setContainerOpen(id, !open);
            redraw(n => n + 1);
        }
    };

    /**
     * 「打开」一行的唯一入口：单击、双击、Enter、Space、Ctrl+Enter、菜单的「打开」都走这里。
     *
     * @param opts.pin 固定新开（双击 / Ctrl+Enter）：别的行是在新面板里打开；代码文件目前和单击一样，
     *     预览与固定的区别由文件窗口那一层在这里接。
     * 文件夹这类容器没有「打开」，就是展开 / 折叠；角色行是选中并展开 / 收起（见 clickSprite）。
     */
    const openRow = (key: RowKey, opts: {pin?: boolean; detail?: number} = {}): void => {
        const pin = Boolean(opts.pin);
        const {kind, args} = parseKey(key);
        if (kind === 'sprite') {
            const id = args[0];
            if (pin) {
                selectSprite(id);
                openInNewPanel(id, rootFileId(id));
                return;
            }
            clickSprite(id, opts.detail ?? 1);
        } else if (kind === 'page') {
            // 展开角色之后点里面的某个脚本页 —— 这是明确要看它，工作区不在就添上。
            if (pin) {
                openInNewPanel(args[0], args[1]);
            } else {
                openCodeFile(args[0], args[1], true);
            }
        } else if (kind === 'code') {
            const file = getFileById(args[0]);
            if (file) {
                (pin ? code.openPinned : code.open)(file);
            }
        } else if (kind === 'asset') {
            const asset = listAssets(args[0], args[1] as AssetKind).find(a => a.id === args[2]);
            if (asset) {
                (pin ? openAssetInWindow : openAsset)(args[0], asset);
            }
        } else {
            setExpanded(key, rowElement(listRef.current, key)?.getAttribute('aria-expanded') !== 'true');
        }
    };

    /** 展开 / 折叠一行（键盘 → ←、Enter）。各种行的展开表不在一处，按种类分发。 */
    const setExpanded = (key: RowKey, open: boolean): void => {
        const {kind, args} = parseKey(key);
        if (kind === 'sprite') {
            // 舞台是整棵树的根：折叠舞台 = 折叠整棵树
            setContainerOpen(args[0], open);
        } else if (kind === 'folder') {
            setFolderOpen(args[0], args[1], open);
        } else if (kind === 'group' && args[0] === '*') {
            sharedGroupOpen = open;
        } else {
            return;
        }
        redraw(n => n + 1);
    };

    /*
     * 「在角色栏中显示」（路径条、标签菜单）：展开祖先、选中、滚进视野、把焦点给树。
     * 选中和滚动交给下面 layout effect 里的「待办焦点」，那一行画出来之后它才找得到。
     */
    useEffect(() => bindReveal(target => {
        const stageId = stageRef.current?.id ?? '';
        // 路径条上的「根目录」段 = 空 owner = 舞台
        const ownerId = target.ownerId || stageId;
        const owner = targetById(ownerId);
        if (!owner) {
            return;
        }
        // 整棵树以舞台为根；角色在舞台级的文件夹里时，先把那串文件夹展开
        setStageOpen(true);
        if (!owner.isStage) {
            openFolderChain(stageId, String(owner.folder ?? ''));
        }
        if (target.kind !== 'owner') {
            setContainerOpen(ownerId, true);
            openFolderChain(ownerId, target.kind === 'folder' ? parentOf(target.folder) : target.folder);
        }
        const key = target.kind === 'owner' ? keyOf.sprite(ownerId) :
            target.kind === 'folder' ? keyOf.folder(ownerId, target.folder) : keyOf.code(target.fileId);
        setQuery('');
        requestFocus(key);
        redraw(n => n + 1);
    }), []);

    /** 开始行内改名；没有权限 / 不能改名的行（舞台、模块、跨场景组）什么都不做。 */
    const startRename = (key: RowKey): void => {
        if (!canRenameRow(key)) {
            return;
        }
        const {kind} = parseKey(key);
        if ((kind === 'code' && !canEdit('edit.code')) ||
            (kind === 'folder' && !(canEdit('edit.blocks') && canEdit('edit.code')))) {
            return;
        }
        setRenaming({key, problem: null});
    };

    const renameView: RenameView = {
        key: renaming?.key ?? null,
        problem: renaming?.problem ?? null,
        commit: (key, raw, how) => {
            const result = renameRow(key, raw);
            if (result.error) {
                setRenaming({key, problem: result.error});
                return;
            }
            setRenaming(null);
            if (result.key !== key) {
                selectOnly(result.key);
            }
            // 回车确认后焦点还给这一行；点别处失焦确认的，焦点已经在别处了，不抢。
            if (how === 'enter') {
                requestFocus(result.key);
            }
        },
        cancel: key => {
            setRenaming(null);
            requestFocus(key);
        }
    };

    /**
     * 菜单 / 对话框关掉之后，要是没有谁接走焦点（点了「新建文件」会有输入框接走），就还给树里的焦点行 ——
     * 不然键盘用户关了菜单，焦点掉到页面上，树的快捷键（含 Ctrl+Z）就收不到了。
     */
    const restoreFocus = (): void => {
        window.setTimeout(() => {
            const here = document.activeElement;
            const wanted = getSel().focus;
            if ((!here || here === document.body) && wanted) {
                rowElement(listRef.current, wanted)?.focus({preventScroll: true});
            }
        }, 60);
    };

    /** 右键的行在选中集合里就对整个集合做，否则只对它自己。 */
    const keysFor = (key: RowKey): RowKey[] => {
        const now = getSel();
        return now.set.has(key) && now.set.size > 1 ? [...now.set] : [key];
    };

    const deleteKeys = (keys: RowKey[]): void => deleteRows(keys, noun);

    const moveCodesTo = (ids: string[]): void => {
        if (ids.length > 0) {
            setMoving(ids);
        }
    };

    /*
     * 键盘、菜单、拖放各在自己的文件里：
     *   treeKeys.ts  焦点、方向键、F2 / Delete / Ctrl+C X V D / Alt+Shift+N、类型跳转、撤销
     *   menus.tsx    每一种行的右键菜单（ctx 里是它们用到的面板状态和动作）
     *   treeDnd.ts   dragover / drop 和落点高亮
     * 这里只留渲染和接线。
     */
    const paste = makePaste({reveal});
    const {
        noun, assetMenu, applyScope, joinHere, scopeHint, spriteMenu, stageMenu, pageMenu, codeFileMenu,
        folderMenu, toolbarNewMenu, blankMenu, newFileAt
    } = createMenus({
        dock, stage, scenes, currentSceneId, editingSceneId, code, displayName, isShared,
        askForName, reveal, openCodeFile, openInNewPanel, openPanel, openAsset, paste,
        openRow, startRename, deleteKeys, keysFor, moveCodesTo,
        setPickingAsset, setScoping, setFoldering, setPicking, setNamingModule
    });

    /** 一行的右键菜单（ContextMenu 键 / Shift+F10 在焦点行上弹它）。 */
    const menuFor = (key: RowKey): ContextMenuItem[] | null => {
        const {kind, args} = parseKey(key);
        if (kind === 'sprite') {
            const target = targets.find(one => one.id === args[0]);
            return !target ? null : (target.isStage ? stageMenu() : spriteMenu(target));
        }
        if (kind === 'page') {
            const item = listItems(args[0]).find(one => one.kind === 'page' && one.id === args[1]);
            return item ? pageMenu(item) : null;
        }
        if (kind === 'code') {
            const file = getFileById(args[0]);
            return file ? codeFileMenu(file) : null;
        }
        if (kind === 'folder') {
            return folderMenu(args[0], args[1]);
        }
        if (kind === 'asset') {
            const asset = listAssets(args[0], args[1] as AssetKind).find(a => a.id === args[2]);
            return asset ? assetMenu(args[0], asset) : null;
        }
        return null;
    };

    const keyCtx = useRef<TreeKeysCtx>(null as unknown as TreeKeysCtx);
    keyCtx.current = {
        list: () => listRef.current,
        spriteName: id => {
            const target = targets.find(one => one.id === id);
            return target ? displayName(target) : '';
        },
        openRow,
        setExpanded,
        startRename,
        rowMenu: key => {
            const items = menuFor(key);
            const el = rowElement(listRef.current, key);
            if (items && el) {
                const box = el.getBoundingClientRect();
                setMenu({x: box.left + 32, y: box.bottom - 2, items});
            }
        },
        newFileAt: (place: FilePlace) => newFileAt(place),
        deleteKeys,
        paste
    };
    const {onKeyDown: onTreeKeyDown, onFocus: onTreeFocus} = useTreeKeys(keyCtx);

    // 行被删 / 折叠 / 搜索过滤掉之后，选中和焦点里不留悬空的键；该把焦点放回某一行的（改名结束、
    // 删除之后）这时候放，那一行已经画出来了。
    useLayoutEffect(() => {
        const list = listRef.current;
        dropMissing(key => Boolean(rowElement(list, key)));
        const wanted = pendingFocusKey();
        if (wanted && !renaming) {
            const el = rowElement(list, wanted);
            if (el) {
                pendingFocusKey(true);
                selectOnly(wanted);
                focusKey(wanted);
                el.focus({preventScroll: true});
                el.scrollIntoView({block: 'nearest'});
            }
        }
    });
    const {
        marks, allow, allowFiles, allowLibrary, allowStage, overCode, branchOver, branchDrop, armSprite, overInto, dropInto,
        rowDnd, dropSpriteBeside, dropSpriteInFolder, dropSpriteInShared, dropCode, fileHint, uploadFiles
    } = useTreeDnd({
        targets, code, isShared, reveal,
        openSharedGroup: () => {
            sharedGroupOpen = true;
        },
        redraw: () => redraw(n => n + 1),
        isSpriteOpen: id => isContainerOpen(id),
        // 多选里拖起其中一个代码文件，就把选中的全部代码文件一起带走。
        codeSelection: () => [...getSel().set].filter(k => k.startsWith('code:')).map(k => parseKey(k).args[0]),
        // 积木页同理：同一个角色里选中的那几页一起走（主积木页不能移动，不带）。
        pageSelection: targetId => [...getSel().set].map(parseKey)
            .filter(k => k.kind === 'page' && k.args[0] === targetId && !isRootFile(targetId, k.args[1]))
            .map(k => k.args[1])
    });
    const setList = useCallback((el: HTMLDivElement | null): void => {
        listRef.current = el;
        marks.attach(el);
    }, [marks]);






    /*
     * 名单从 targets 里现取，不存进 state。
     *
     * 改完 VM 会发 targetsUpdate，对话框跟着拿到新值；把名单抄进 state 的话，改完
     * 再打开看到的还是上一份。角色被删掉时这里变成 null，对话框自己就关了。
     */
    const scopingTarget = scoping ?
        (targets.find(target => target.id === scoping) ??
            absentShared.find(target => target.id === scoping) ?? null) :
        null;


    /*
     * 行尾那枚角标。点它直接开名单对话框 —— 这是改名单最短的一条路。
     *
     * tooltip 里列出场景名 —— 「3 个场景」本身说不清是哪三个，而把三个名字都摆进
     * 行里会把角色名挤没。
     */
    const sceneTag = (target: TargetSummary): React.ReactNode => {
        const label = scopeHint(target);
        if (!label) {
            return null;
        }
        return (
            <span
                className="sx-scene-tag"
                title={i18nT('{p} · 点击改名单', {p: sceneNamesOf(target).join('、')})}
                onClick={e => {
                    e.stopPropagation();
                    setScoping(target.id);
                }}
                onDoubleClick={e => e.stopPropagation()}
            >
                {label}
            </span>
        );
    };


    // --- the rows ------------------------------------------------------------

    /** The guide lines that say how deep a row sits. */
    const guides = (depth: number): React.ReactNode => (
        <span className="sx-guides">
            {Array.from({length: depth}, (_, i) => <span className="sx-guide" key={i} />)}
        </span>
    );

    /**
     * 一个此刻不在当前场景的跨场景角色。
     *
     * 它在引擎里是休眠的：没有 drawable、没有线程、积木页和造型都取不到，所以这
     * 一行只读 —— 点不开、拖不动，右键只有把它弄回来的几条路（加入当前场景 / 设为
     * 跨场景 / 改名单）。留着它是为了让用
     * 户能把角色改回来；不画的话，挪出当前场景等于弄丢。
     */
    const absentEntry = (target: TargetSummary): React.ReactNode => (
        <div
            key={target.id}
            className="sx-row is-sprite is-absent"
            title={i18nT('{p}（不在当前场景）', {p: displayName(target)})}
            onContextMenu={e => openMenu(e, [
                {label: i18nT('加入当前场景'), onClick: () => joinHere(target)},
                {label: i18nT('设为跨场景'), hint: i18nT('所有场景'), onClick: () => applyScope(target, '*')},
                {
                    label: i18nT('在哪些场景出现…'),
                    hint: scopeHint(target),
                    onClick: () => setScoping(target.id)
                },
                {
                    label: i18nT('删除'),
                    dangerous: true,
                    border: true,
                    onClick: () => {
                        // eslint-disable-next-line no-alert
                        if (window.confirm(i18nT('删除角色「{p}」？', {p: displayName(target)}))) {
                            deleteSprite(target.id);
                        }
                    }
                }
            ])}
        >
            {guides(2)}
            <span className="sx-chevron is-empty" />
            <span className="sx-thumb">
                {target.costumeUrl ?
                    <img src={target.costumeUrl} alt="" draggable={false} /> :
                    null}
            </span>
            <span className="sx-name">{displayName(target)}</span>
            {sceneTag(target)}
        </div>
    );

    /**
     * 树里每一行（文件夹、积木页、造型、声音、代码文件）用的那一组状态和回调；全是同一份，
     * 舞台下、各角色下、各文件夹里共用。
     */
    const addingAt = code.adding ? placeToContainer(code.adding.place) : null;
    const treeCtx: TreeCtx = {
        sel: selView,
        rename: renameView,
        query: search,
        presence,
        peers,
        openPageId: shown.openPageId,
        openAssetIndex: shown.openAssetIndex,
        openCodeId: shown.openCodeId,
        isOpen: (cid, path) => isFolderOpen(cid, path),
        toggle: (cid, path) => {
            setFolderOpen(cid, path, !isFolderOpen(cid, path));
            redraw(n => n + 1);
        },
        openRow,
        menu: {
            folder: (e, cid, path) => openMenu(e, folderMenu(cid, path)),
            page: (e, item) => openMenu(e, pageMenu(item)),
            asset: (e, item, asset) => openMenu(e, assetMenu(item.targetId, asset)),
            code: (e, file) => openMenu(e, codeFileMenu(file))
        },
        dnd: rowDnd,
        adding: code.adding && addingAt ? {
            containerId: addingAt.containerId,
            folder: addingAt.folder,
            root: !code.adding.place.owner,
            draft: code.adding.draft,
            problem: code.adding.problem
        } : null,
        onAddDraft: code.setDraft,
        onAddCommit: code.commitAdd,
        onAddCancel: code.cancelAdd
    };

    /**
     * 这个人是不是在这个角色（或舞台）的某个具体一项上（积木页、造型、声音、代码文件）。
     * 在的话头像画在那一项上，角色行就不再重复；只有他没落在任何一项上时头像才留在角色行上。
     */
    const peerElsewhere = (clientId: number, targetId: string): boolean => {
        const peer = peers.find(p => p.clientId === clientId);
        return Boolean(peer?.where && (peer.where.target ?? null) === targetId && isOnItem(peer));
    };

    const spriteEntry = (target: TargetSummary, depth: number): React.ReactNode => {
        const isModule = isModuleName(target.name);
        const open = isContainerOpen(target.id) || Boolean(search);
        const extra = listExtraFiles(target.id);
        const rowKey = keyOf.sprite(target.id);
        const renamingThis = renaming?.key === rowKey;
        const people = presence.get(`t:${target.id}`) ?? [];
        const here = people.filter(id => !peerElsewhere(id, target.id));
        // 收起时，在它里面某一项上的人半透明地留在这一行上：那一项看不见，不能让人在列表里凭空消失。
        const inside = open ? [] : people.filter(id => !here.includes(id));
        return (
            // 角色行 + 它的子行是一个真实的块：子行没认领的拖动冒泡到这里，落进这个角色。
            <div
                key={target.id}
                className="sx-branch"
                data-owner={target.id}
                onDragOver={e => branchOver(e, target.id)}
                onDrop={e => branchDrop(e, target.id)}
            >
                <div
                    // A stack of blocks carried out of a workspace is dropped
                    // by Blockly, not by the browser's own drag, so it finds
                    // this row by looking for the attribute; see
                    // blocks/shareToSprite.
                    data-share-target={target.id}
                    data-drop={`sprite:${target.id}`}
                    className={`sx-row is-sprite${
                        target.id === editingTargetId ? ' is-selected' : ''}${
                        isRootOpen(target.id) ? ' is-open' : ''}${
                        shareHover === target.id ? ' is-drop' : ''}${
                        !isModule && !target.visible ? ' is-hidden' : ''}${selView.cls(rowKey)}`}
                    {...selView.attrs(rowKey, depth + 1, open)}
                    draggable={!renamingThis}
                    onDragStart={e => startTreeDrag(e, {what: 'sprite', targetId: target.id})}
                    onDragOver={e => {
                        // 角色落在角色上：落在旁边是排顺序，落在中间什么都不做。
                        if (e.dataTransfer.types.includes(treeType('sprite'))) {
                            const side = dropSide(e, true);
                            allow(e, side === 'into' ?
                                `sprite:${target.id}` :
                                `sprite#${target.id}|${side}`, treeType('sprite'));
                        }
                        // 其余的（积木页、造型、声音、文件夹、代码文件、系统文件、库条目）落在这个角色的根上。
                        overInto(e, target.id, '');
                        // 悬停在折叠的角色上一会儿就自动展开。
                        if (!open) {
                            armSprite(target.id);
                        }
                    }}
                    onDrop={e => {
                        const side = dropSide(e, true);
                        if (side === 'into' ||
                            !e.dataTransfer.types.includes(treeType('sprite'))) {
                            dropInto(e, target.id, '');
                        } else {
                            dropSpriteBeside(e, target, side);
                        }
                    }}
                    // 角色是纯文件夹：单击 = 选中为编辑目标并展开 / 收起，它自己的积木页是里面的第一个积木页行。
                    onClick={e => selView.click(e, rowKey, () => openRow(rowKey, {detail: e.detail}))}
                    onContextMenu={e => openMenu(e, spriteMenu(target))}
                    title={displayName(target)}
                >
                    {guides(depth)}
                    <span
                        className={`sx-chevron${open ? ' is-turned' : ''}`}
                        onDoubleClick={e => e.stopPropagation()}
                        title={open ? i18nT('收起') : i18nT('展开')}
                        onClick={e => {
                            e.stopPropagation();
                            setContainerOpen(target.id, !isContainerOpen(target.id));
                            redraw(n => n + 1);
                        }}
                    />
                    <span className={`sx-thumb${isModule ? ' is-module' : ''}`}>
                        {isModule
                            ? <img src={moduleIcon} alt={i18nT('模块')} />
                            : (target.costumeUrl
                                ? <img src={target.costumeUrl} alt="" draggable={false} />
                                : null)}
                    </span>
                    {renamingThis ? (
                        <RenameInput
                            initial={displayName(target)}
                            problem={renaming?.problem}
                            onCommit={(v, how) => renameView.commit(rowKey, v, how)}
                            onCancel={() => renameView.cancel(rowKey)}
                        />
                    ) : <span className="sx-name"><Highlight text={displayName(target)} query={search} /></span>}
                    {isModule ? <span className="sx-tag">{i18nT('模块')}</span> : null}
                    {sceneTag(target)}
                    <span className="sx-note">
                        {isModule
                            // A module has no costume to name, so it says what
                            // it does have -- and nothing at all when it has
                            // only its own scripts.
                            ? (extra.length > 0 ? i18nT('{length} 个积木页', {length: extra.length}) : '')
                            : costumeName(target.id)}
                    </span>
                    {/* 谁在这个角色上：没落在任何一项上的人实心，收起时里面某一项上的人半透明。 */}
                    <Presence peers={peers} ids={here} />
                    <Presence peers={peers} ids={inside} inside />
                    <span className="sx-actions">
                        {isModule ? null : (
                            <button
                                type="button"
                                className="sx-action"
                                onDoubleClick={e => e.stopPropagation()}
                                title={target.visible ? i18nT('隐藏') : i18nT('显示')}
                                onClick={e => {
                                    e.stopPropagation();
                                    // The target is the second argument, not a
                                    // key: passing it inside the object left
                                    // the VM working on whichever sprite was
                                    // selected, so this button did nothing on
                                    // every row but the current one.
                                    engine.vm.postSpriteInfo(
                                        {visible: !target.visible}, target.id
                                    );
                                }}
                            >
                                {target.visible ? eyeShow : eyeHide}
                            </button>
                        )}
                        <button
                            type="button"
                            className="sx-action"
                            onDoubleClick={e => e.stopPropagation()}
                            title={i18nT('更多')}
                            onClick={e => {
                                e.stopPropagation();
                                openMenu(e, spriteMenu(target));
                            }}
                        >⋮</button>
                    </span>
                </div>
                {open ? (
                    <NodeTree containerId={target.id} depth={depth} ctx={treeCtx} skipAssets={isModule} />
                ) : null}
            </div>
        );
    };

    /**
     * The costume showing, which is what each row says about itself.
     *
     * The stage says which backdrop it is on; a sprite says which costume it
     * is wearing.  Same row, same thing in the same place -- the stage is a
     * sprite that cannot move, not a different kind of entry.
     */
    const costumeName = (targetId: string): string => {
        const t = targetById(targetId);
        const name = t?.getCostumes?.()[t.currentCostume]?.name ?? '';
        return shownName(name);
    };

    // 舞台是整棵树的根：下面是 listTree 合并后的一棵树 —— 文件夹在前，然后是角色、积木页（舞台自己的第一页
    // 就是第一个）、背景、声音、代码文件，混放在同一层；模块和「跨场景」组接在角色后面。
    const stageOpenNow = isStageOpen() || Boolean(search);
    const stageShown = Boolean(stage) && (!search || i18nT('舞台').includes(search) ||
        (stage ? containerHits(stage.id) : false) ||
        sprites.some(hits) || shared.length + absentShared.length > 0);
    const stagePeople = (presence.get(`t:${stage?.id}`) ?? []);
    const stageHere = stage ? stagePeople.filter(id => !peerElsewhere(id, stage.id)) : [];
    // 展开时只有「在舞台名下某一项上」的人没有别的行可去、不画（他们各在自己那一行）；折叠时树里任何位置的人
    // （含休眠的跨场景角色）都半透明地并上来。
    const stageInside = !stage || stageOpenNow ? [] :
        [...new Set([...presence.values()].flat())].filter(id => !stageHere.includes(id));

    /** 舞台这棵树里的角色行：跨场景角色另有一组，这里让开。 */
    const renderStageSprite = (item: TreeItem, at: number): React.ReactNode => {
        const target = targets.find(one => one.id === item.id);
        return target && !isShared(target) && hits(target) ? spriteEntry(target, at) : null;
    };

    const afterSprites = (
        <>
            {modules.map(target => spriteEntry(target, 1))}

            {/*
              * 「跨场景」永远排在角色的最后一行。
              *
              * 它在 DOM 里的位置不随场景变，React 也就不会把这些行拆了重建 ——
              * 它们在引擎里本来就没动过，界面上更不该闪一下。
              *
              * 多场景作品里这一组空着也画：它是「设为跨场景」的拖放落点，没有
              * 它，第一个跨场景角色只能从右键菜单来。空着的时候画得淡、不报数，
              * 免得看起来像下面那个角色的标题。
              */}
            {shared.length + absentShared.length > 0 || scenes.length > 1 ? (
                <React.Fragment key="shared">
                    <div
                        className={`sx-row is-group is-shared-group${
                            shared.length + absentShared.length === 0 ? ' is-empty' : ''}${
                            selView.cls(keyOf.group('*'))}`}
                        {...selView.attrs(keyOf.group('*'), 2, sharedGroupOpen)}
                        data-drop="group:*"
                        onDragOver={e => allow(e, 'group:*', treeType('sprite'))}
                        onDrop={dropSpriteInShared}
                        onClick={e => selView.click(e, keyOf.group('*'), () => {
                            sharedGroupOpen = !sharedGroupOpen;
                            redraw(n => n + 1);
                        })}
                        title={i18nT('切换场景时保留在舞台上的角色。将角色拖入此处可设为跨场景，拖回上方普通角色区可恢复为单场景')}
                    >
                        {guides(1)}
                        <span
                            className={`sx-chevron${sharedGroupOpen ? ' is-turned' : ''}`}
                            onDoubleClick={e => e.stopPropagation()}
                        />
                        <span className="sx-dot is-shared" />
                        <span className="sx-name">{i18nT('跨场景')}</span>
                        {shared.length + absentShared.length > 0 ? (
                            <span className="sx-note">{shared.length + absentShared.length}</span>
                        ) : null}
                        {sharedGroupOpen ? null : (
                            <Presence
                                peers={peers}
                                ids={[...new Set(shared.flatMap(target => presence.get(`t:${target.id}`) ?? []))]}
                                inside
                            />
                        )}
                    </div>
                    {sharedGroupOpen ? (
                        <>
                            {shared.map(target => spriteEntry(target, 2))}
                            {absentShared.map(target => absentEntry(target))}
                        </>
                    ) : null}
                </React.Fragment>
            ) : null}
            {sprites.length === 0 ? (
                <div className="sx-empty">{i18nT('尚无角色')}</div>
            ) : null}
        </>
    );

    const stageBody = stage ? (
        <NodeTree
            containerId={stage.id}
            depth={0}
            ctx={treeCtx}
            renderSprite={renderStageSprite}
            afterSprites={afterSprites}
            spriteHit={id => {
                const target = targets.find(one => one.id === id);
                return Boolean(target) && hits(target as TargetSummary);
            }}
        />
    ) : afterSprites;

    return (
        <div className="sx-panel">
            <div className="sx-toolbar">
                <input
                    className="sx-search"
                    value={query}
                    placeholder={i18nT('搜索角色或文件')}
                    onChange={e => setQuery(e.target.value)}
                />
                {/*
                  * 第二行：一个带字的「＋ 新建」主按钮 + 素材库 / 上传 / 随机三个小按钮。
                  * 主按钮打开完整的新建菜单（角色、文件、积木页、文件夹、模块都在第一层），
                  * 位置按当前选中的行算，和 Alt+Shift+N 同一条规则。面板窄到放不下就整体换行，
                  * 不压小任何一个；三个小按钮的文字标签只在宽度够时出现（样式里按容器宽度）。
                  */}
                <div className="sx-bar-actions">
                    <button
                        type="button"
                        className="sx-tool sx-new"
                        title={i18nT('新建')}
                        aria-haspopup="menu"
                        onClick={e => {
                            // 菜单开在按钮正下方，不跟着指针：不然会盖住按钮自己。
                            const box = e.currentTarget.getBoundingClientRect();
                            const focus = getSel().focus;
                            const key = focus && rowElement(listRef.current, focus) ? focus : null;
                            e.preventDefault();
                            e.stopPropagation();
                            setMenu({
                                x: box.left,
                                y: box.bottom + 2,
                                items: toolbarNewMenu(filePlaceOf(key), stage?.id ?? '')
                            });
                        }}
                    ><LuPlus size={16} /><span className="sx-new-label">{i18nT('新建')}</span><LuChevronDown size={14} /></button>
                    <div className="sx-bar-tools">
                        <button
                            type="button"
                            className="sx-tool"
                            title={i18nT('从库中选择角色')}
                            aria-label={i18nT('从库中选择角色')}
                            onClick={() => setPicking(true)}
                        ><img src={searchIcon} alt="" /><span className="sx-tool-label">{i18nT('素材库')}</span></button>
                        <button
                            type="button"
                            className="sx-tool"
                            title={i18nT('上传')}
                            aria-label={i18nT('上传')}
                            onClick={() => {
                                // 传到当前焦点行的位置，和「新建」同一条规则（图片是那里的造型 / 背景）
                                const focus = getSel().focus;
                                code.pick(filePlaceOf(focus && rowElement(listRef.current, focus) ? focus : null));
                            }}
                        ><img src={uploadIcon} alt="" /><span className="sx-tool-label">{i18nT('上传')}</span></button>
                        <button
                            type="button"
                            className="sx-tool"
                            title={i18nT('随机一个角色')}
                            aria-label={i18nT('随机一个角色')}
                            onClick={() => {
                                addRandomSprite().catch((e: Error) => toast.error(e.message));
                            }}
                        ><img src={surpriseIcon} alt="" /><span className="sx-tool-label">{i18nT('随机')}</span></button>
                    </div>
                </div>
            </div>

            <div
                className="sx-list"
                ref={setList}
                role="tree"
                aria-multiselectable="true"
                // 有焦点行时 Tab 直接落在那一行（roving tabindex），容器只在没有焦点行时进 Tab 序。
                tabIndex={sel.focus ? -1 : 0}
                onKeyDown={onTreeKeyDown}
                onFocus={onTreeFocus}
                // 空白处右键：行自己的菜单会 stopPropagation，到不了这里。
                onContextMenu={e => openMenu(e, blankMenu())}
                // 靠近上 / 下边缘时自动滚动（捕获阶段：行认领了的拖动也算）。
                onDragOverCapture={e => marks.scrollTick(e)}
                /*
                 * 指针真的离开了列表才清落点。行与行之间的 dragleave 不清 —— 下一个 dragover 会
                 * 换成新的落点，先清再设就是闪。relatedTarget 取不到（Safari）时不清，由下一次
                 * dragover / dragend 收拾。
                 */
                onDragLeave={e => {
                    const to = e.relatedTarget as Node | null;
                    if (to && !e.currentTarget.contains(to)) {
                        marks.clear();
                        marks.stop();
                    }
                }}
                // Dropped on the space itself: out of whatever folder it is in.
                onDragOver={e => marks.sweep(() => {
                    // 代码文件落在空白处 = 根目录。
                    if (overCode(e, ROOT_PLACE, {blank: true})) {
                        return;
                    }
                    allow(e, 'group:', treeType('sprite'));
                    /*
                     * 资源库的一张图落在空白处 = 用它新建一个角色。声音不行：一个
                     * 角色至少要有一张造型，光有声音建不出来。
                     */
                    allowLibrary(e, 'group:', ['image'], newSpriteHint());
                    // 系统文件落在空白处 = 传给舞台（图片是背景），浮标说它会变成什么。
                    allowFiles(e, 'group:', fileHint(e, stage?.id ?? ''));
                })}
                /*
                 * 文件落下时亮着的是列表本身（没有哪一行认领）：传给舞台。在捕获阶段拿走，
                 * 角色行、文件夹行自己的落下处理只认树里的拖动，轮到它们会把文件吞掉。
                 * 「造型」「声音」那几行认领了文件，亮的是它们，这里放过。
                 */
                onDropCapture={e => {
                    if (!isFileDrag(e) || marks.current() !== 'group:') {
                        return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    marks.clear();
                    uploadFiles([...e.dataTransfer.files], stage?.id ?? '', '');
                }}
                onDrop={e => {
                    // 代码文件落在空白处：回根目录（Alt / Ctrl 是复制）。
                    if (dropCode(e, ROOT_PLACE)) {
                        return;
                    }
                    const lib = readLibraryDrop(e);
                    if (lib) {
                        e.preventDefault();
                        e.stopPropagation();
                        marks.clear();
                        // 一张图一个角色：多选就一次建好几个（声音建不出角色，跳过）。
                        for (const id of libEntryIdsOf(lib, 'image')) {
                            void createSpriteFrom(id);
                        }
                        return;
                    }
                    dropSpriteInFolder(e, '');
                }}
            >
                {stageShown && stage ? (
                    <StageRoot
                        stage={stage}
                        open={stageOpenNow}
                        backdropName={costumeName(stage.id)}
                        editing={stage.id === editingTargetId}
                        rootOpen={isRootOpen(stage.id)}
                        shareHover={shareHover === stage.id}
                        sel={selView}
                        peers={peers}
                        here={stageHere}
                        inside={stageInside}
                        onToggle={() => {
                            setContainerOpen(stage.id, !isContainerOpen(stage.id));
                            redraw(n => n + 1);
                        }}
                        onOpen={detail => openRow(keyOf.sprite(stage.id), {detail})}
                        // 菜单底下多一项临时的开关：回到新版界面（panels/sprites2）。
                        onMenu={e => openMenu(e, [...stageMenu(), {
                            label: i18nT('切换到新版界面'),
                            border: true,
                            onClick: () => setSetting('spritesPanelStyle', 'new')
                        }])}
                        onNew={e => openMenu(e, toolbarNewMenu(ROOT_PLACE, stage.id))}
                        onDragOver={e => {
                            // 角色落在舞台行上 = 移出文件夹（带说明）；其余的落在舞台根上：代码文件 = 根目录，
                            // 积木页、造型、声音、文件夹、库条目放进舞台根。它不在角色顺序里，旁边落不了东西。
                            allowStage(e, stage.id);
                            overInto(e, stage.id, '');
                            if (!stageOpenNow) {
                                armSprite(stage.id);
                            }
                        }}
                        onDrop={e => dropInto(e, stage.id, '')}
                    >
                        {stageBody}
                    </StageRoot>
                ) : stageBody}
                {/*
                  * 贴着列表左下角的一小枚：不是横幅、不占一整行，也不挡着行。
                  * 两个场景一致时整枚不在 DOM 里。
                  */}
                {stagePlaying ? (
                    <div className="sx-stage-chip">
                        <span className="sx-stage-chip-text">{i18nT('舞台正在显示「{name}」', {name: stagePlaying.name})}</span>
                        <button
                            type="button"
                            className="sx-stage-chip-go"
                            onClick={followStage}
                        >{i18nT('跟随')}</button>
                    </div>
                ) : null}
                {search && !stageShown ? (
                        <div className="sx-empty">{i18nT('没有匹配的角色')}</div>
                    ) : null}
                {/* 行尾插不下浮标的那些落点（空白处、文件夹行、条目行）的那句话，由 treeDropMarks 贴在这里。 */}
            </div>

            <CollapsibleInspector target={targets.find(t => t.id === editingTargetId)} />

            {/* 唯一的文件选择框：工具条的上传按钮和各菜单里的「上传…」都开它 */}
            <input
                ref={code.fileInput}
                type="file"
                multiple
                hidden
                onChange={e => {
                    const picked = [...(e.target.files ?? [])];
                    e.target.value = '';
                    // 传到开选择框时记下的位置，按类型分流
                    const at = placeToContainer(code.pickPlace());
                    uploadFiles(picked, at.containerId, at.folder);
                }}
            />

            {menu ? <ContextMenu menu={menu} onClose={() => {
                setMenu(null);
                restoreFocus();
            }} /> : null}

            {moving ? (
                <MoveToDialog
                    ids={moving}
                    onPick={place => {
                        setMoving(null);
                        transferCodes(moving, place, false);
                        // 落点展开、焦点跟着挪过去的那一行：键盘用户接着还能 Ctrl+Z。
                        const at = placeToContainer(place);
                        reveal(at.containerId, at.folder);
                        requestFocus(keyOf.code(moving[0]));
                    }}
                    onCancel={() => {
                        setMoving(null);
                        restoreFocus();
                    }}
                />
            ) : null}

            {scopingTarget ? (
                <SceneScopeDialog
                    spriteName={displayName(scopingTarget)}
                    scenes={scenes}
                    currentSceneId={currentSceneId}
                    value={scopingTarget.sceneSet}
                    onOk={spec => {
                        setScoping(null);
                        applyScope(scopingTarget, spec);
                    }}
                    onCancel={() => setScoping(null)}
                />
            ) : null}

            {asking ? (
                <NameDialog
                    title={asking.title}
                    label={asking.label}
                    initial={asking.initial}
                    onOk={name => {
                        asking.onOk(name);
                        setAsking(null);
                    }}
                    onCancel={() => setAsking(null)}
                />
            ) : null}

            {foldering ? (
                <NameDialog
                    title={i18nT('移到角色文件夹')}
                    label={i18nT('文件夹不存在时将自动新建。')}
                    placeholder={i18nT('文件夹名字')}
                    initial={targets.find(t => t.id === foldering.id)?.folder ?? ''}
                    okLabel={i18nT('移动')}
                    onOk={folder => {
                        const dest = folder.split('/').map(part => part.trim()).filter(Boolean).join('/');
                        const many = foldering.ids && foldering.ids.length > 1 ? foldering.ids : null;
                        if (many) {
                            // 多选的角色一起搬（一步撤销、搬不动的汇总提示），和拖放同一条路
                            const stageId = stageRef.current?.id ?? '';
                            void transfer(many.map(id => ({kind: 'sprite' as const, id})),
                                {containerId: stageId, folder: dest}, false)
                                .then(() => reveal(stageId, dest));
                            setFoldering(null);
                            return;
                        }
                        try {
                            moveItem('sprite', stageRef.current?.id ?? '', foldering.id, dest);
                        } catch (err) {
                            // 那个文件夹放着舞台的背景或声音：对话框留着，换个名字
                            toast.warn((err as Error).message);
                            return;
                        }
                        reveal(stageRef.current?.id ?? '', dest);
                        setFoldering(null);
                    }}
                    onCancel={() => setFoldering(null)}
                />
            ) : null}

            {namingModule ? (
                <NameDialog
                    title={i18nT('新建模块')}
                    label={i18nT('模块是只放代码的角色，只有模块能定义全局积木。')}
                    placeholder={i18nT('模块名字')}
                    okLabel={i18nT('创建')}
                    onOk={name => {
                        setNamingModule(false);
                        addModule(name).catch((e: Error) => toast.error(e.message));
                    }}
                    onCancel={() => setNamingModule(false)}
                />
            ) : null}

            {pickingAsset ? (
                <LibraryPicker
                    title={i18nT('选择一个{p}', {p: noun(pickingAsset.targetId, pickingAsset.kind)})}
                    items={pickingAsset.kind === 'sound' ?
                        SOUNDS :
                        (engine.vm.runtime.getTargetById(pickingAsset.targetId)?.isStage ?
                            BACKDROPS : COSTUMES)}
                    onPick={(item: LibraryItem) => {
                        const {targetId, kind, folder} = pickingAsset;
                        setPickingAsset(null);
                        const isStage = !!engine.vm.runtime.getTargetById(targetId)?.isStage;
                        addAssetInto(targetId, kind, folder, () => (kind === 'sound' ?
                            addSoundFromLibrary(item, targetId) :
                            (isStage ?
                                addBackdropFromLibrary(item, targetId) :
                                addCostumeFromLibrary(item, targetId))))
                            .then(() => reveal(targetId, folder))
                            .catch((e: Error) => toast.error(e.message));
                    }}
                    onClose={() => setPickingAsset(null)}
                />
            ) : null}

            {picking ? (
                <LibraryPicker
                    title={i18nT('选择一个角色')}
                    items={SPRITES}
                    onPick={(item: LibraryItem) => {
                        setPicking(false);
                        addSpriteFromLibrary(item).catch((e: Error) => toast.error(e.message));
                    }}
                    onClose={() => setPicking(false)}
                />
            ) : null}
        </div>
    );
};

export default SpritesPanel;
