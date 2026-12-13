import {useEffect, useState} from 'react';
import {t, tm} from '@/i18n';

/**
 * 快捷键：一张能改的表，以及按下时谁来响应。
 *
 * 以前每个组件自己 `if (e.key === 'x' && e.ctrlKey)`，散在十几个文件里。那样有两
 * 个坏处：用户没法改，而且没人说得清一共有哪些键、有没有撞车。这里把「按什么」和
 * 「做什么」分开 —— 组件注册一个命令，键位从这张表来，用户改了立刻生效。
 *
 * 只收**全局**的那些（切布局、开关面板一类）。画布里的 V/A/P、积木工作区里的
 * Ctrl+C，都跟当前焦点在哪儿有关，留在各自的组件里更清楚。
 */

/** 一个命令：id 是存档用的键，label 是设置里显示的名字。 */
export interface Command {
    id: string;
    label: string;
    /** 分在设置里的哪一组。 */
    group: string;
    /** 出厂键位，用户没改过就用它。 */
    fallback: string;
    /**
     * 组合键的「按住」那一条的 id：按住它再按这一条的键才算（像 Minecraft 的 F3 + B）。
     * 这种命令的键位只记后按的那个键，前面那个跟着「按住」那条走，那条改了这些一起变。
     * 它们不走这里的派发器，由 debug/f3/keys 自己认。
     */
    chord?: string;
}

/**
 * 键位写成一个字符串，像 `ctrl+arrowright`。
 *
 * 修饰键按固定顺序（ctrl、alt、shift、meta）拼在前面，主键用 KeyboardEvent.key 的
 * 小写形式 —— 这样同一组键无论用户按的顺序如何，算出来都是同一个字符串，比较时不
 * 用再排序。
 */
export const comboOf = (e: KeyboardEvent): string => {
    const parts: string[] = [];
    if (e.ctrlKey) {
        parts.push('ctrl');
    }
    if (e.altKey) {
        parts.push('alt');
    }
    if (e.shiftKey) {
        parts.push('shift');
    }
    if (e.metaKey) {
        parts.push('meta');
    }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
    // 光按着修饰键不算一个组合 —— 那是还没按完。
    if (['control', 'alt', 'shift', 'meta'].includes(key)) {
        return '';
    }
    parts.push(key);
    return parts.join('+');
};

/**
 * 同一个组合的 Ctrl 写法：`shift+meta+z` -> `ctrl+shift+z`，不带 Meta 的给空串。
 *
 * Mac 上够得着的那颗是 Cmd，不是 Ctrl —— 全世界的编辑器在那儿都用 Cmd 复制粘贴。
 * 出厂键位写的是 `ctrl+`，于是 Mac 用户按 Cmd+F 什么也不会发生。
 *
 * 治法是**匹配时**把 Meta 当 Ctrl 的等价物，而不是按平台改出厂值：出厂值同时是
 * 「这条用户改没改过」的判据（见 isFactoryCombo），一条命令也只放得下一组键，
 * 按平台分叉会让同一份 localStorage 在两台机器上意思不一样，Mac 上还会白白丢掉
 * Ctrl+F 那条路。
 *
 * 只单向等价：绑定是 `ctrl+` 开头的，Cmd 也认；用户自己录成 `meta+` 的那条只认
 * Cmd —— 他要的就是 Cmd。两个都按着（Ctrl+Cmd+F）不算，那是另一个组合。
 * @param combo 事件算出来的组合
 * @return Ctrl 写法的同义组合；没有就是空串
 */
export const asCtrl = (combo: string): string => {
    const parts = combo.split('+');
    if (!parts.includes('meta') || parts.includes('ctrl')) {
        return '';
    }
    // ctrl 在修饰键里排第一位，meta 排最后 —— 换写法得按 comboOf 的顺序重排。
    return ['ctrl', ...parts.filter(p => p !== 'meta')].join('+');
};

/**
 * 这台机器上，Ctrl 那个位置的键是不是 Cmd。
 *
 * 依次问三处：userAgentData 是新的那份（只有 Chromium 给），navigator.platform 老
 * 但一直准，userAgent 兜底。
 *
 * **只用来显示。** 派发那边一律不看平台 —— 见 asCtrl：Cmd 当 Ctrl 用是匹配时的
 * 事，出厂值和存档格式两边机器上是同一份。
 * @return 是 Mac 就 true
 */
export const isMac = (): boolean => {
    const nav = window.navigator as Navigator & {userAgentData?: {platform?: string}};
    return /mac/i.test(nav.userAgentData?.platform || nav.platform || nav.userAgent || '');
};

/**
 * 同一个组合的 Meta 写法：`ctrl+shift+z` -> `shift+meta+z`；不是 `ctrl+` 开头的给空串。
 *
 * asCtrl 反过来。派发器自己用不上它 —— 那边是拿一个事件去比一张表，归一化一次就够。
 * 要把键位**推给别的库**时才用得上：积木库只会拿字符串全等去比，两种写法都得列给
 * 它。见 blocks/blockKeys。
 * @param combo 一条绑定
 * @return Meta 写法的同义组合；不该有就是空串
 */
export const asMeta = (combo: string): string => {
    const parts = combo.split('+');
    // 光一个 ctrl 不是组合（comboOf 也给不出来），换了也没意义。
    if (parts[0] !== 'ctrl' || parts.length < 2 || parts.includes('meta')) {
        return '';
    }
    const rest = parts.slice(1);
    // meta 排在修饰键的最后一个，主键之前。
    return [...rest.slice(0, -1), 'meta', rest[rest.length - 1]].join('+');
};

/** 把键位写成人看的样子：`ctrl+arrowright` -> `Ctrl + →`。 */
export const readable = (combo: string): string => {
    if (!combo) {
        return t('未设置');
    }
    const NAMES: Record<string, string> = {
        ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Cmd',
        arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓',
        ' ': t('空格'), escape: 'Esc', enter: t('回车'), tab: 'Tab',
        backspace: t('退格'), delete: 'Delete'
    };
    return combo.split('+')
        .map(p => NAMES[p] ?? (p.length === 1 || /^f\d{1,2}$/.test(p) ? p.toUpperCase() : p))
        .join(' + ');
};

/* --- 命令表 -------------------------------------------------------------- */

export const COMMANDS: Command[] = [
    {
        id: 'blocks.toggleCodeMode',
        label: tm('切换积木 / 代码视图'),
        group: tm('积木'),
        fallback: 'ctrl+`'
    },
    {
        id: 'layout.prev',
        label: tm('上一个布局'),
        group: tm('布局'),
        fallback: 'ctrl+arrowleft'
    },
    {
        id: 'layout.next',
        label: tm('下一个布局'),
        group: tm('布局'),
        fallback: 'ctrl+arrowright'
    },
    {
        id: 'layout.lock',
        label: tm('锁定 / 解锁布局'),
        group: tm('布局'),
        fallback: 'ctrl+alt+l'
    },
    {
        id: 'search.open',
        label: tm('全局搜索'),
        group: tm('搜索'),
        fallback: 'ctrl+f'
    },
    {
        id: 'replace.open',
        label: tm('查找替换'),
        group: tm('搜索'),
        fallback: 'ctrl+h'
    },
    {
        id: 'files.quickOpen',
        label: tm('转到文件'),
        group: tm('搜索'),
        fallback: 'ctrl+p'
    },
    {
        id: 'files.searchInFiles',
        label: tm('在文件中搜索'),
        group: tm('搜索'),
        fallback: 'ctrl+shift+f'
    },
    /*
     * F3 调试信息，照 Minecraft：F3 单按是开关，按住 F3 再按别的键是组合（组合不触发开关）。
     * 执行在 debug/f3/keys：要在窗口的捕获阶段先拿到，拦下的键不传给作品。
     */
    {id: 'debug.f3.toggle', label: tm('打开 / 关闭调试信息'), group: tm('调试信息'), fallback: 'f3'},
    {id: 'debug.f3.profile', label: tm('耗时分析'), group: tm('调试信息'), fallback: 'shift+f3'},
    {id: 'debug.f3.page1', label: tm('切换到第 1 页'), group: tm('调试信息'), fallback: '1', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.page2', label: tm('切换到第 2 页'), group: tm('调试信息'), fallback: '2', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.page3', label: tm('切换到第 3 页'), group: tm('调试信息'), fallback: '3', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.page4', label: tm('切换到第 4 页'), group: tm('调试信息'), fallback: '4', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.edit', label: tm('编辑调试信息'), group: tm('调试信息'), fallback: 'e', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.boxes', label: tm('显示碰撞框'), group: tm('调试信息'), fallback: 'b', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.cloneIds', label: tm('显示克隆体编号'), group: tm('调试信息'), fallback: 'c', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.grid', label: tm('显示坐标网格'), group: tm('调试信息'), fallback: 'g', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.pause', label: tm('暂停 / 继续作品'), group: tm('调试信息'), fallback: 'p', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.step', label: tm('暂停时单步一帧'), group: tm('调试信息'), fallback: 'n', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.lock', label: tm('锁定 / 解锁指向'), group: tm('调试信息'), fallback: 'l', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.copy', label: tm('复制全部调试信息'), group: tm('调试信息'), fallback: 's', chord: 'debug.f3.toggle'},
    {id: 'debug.f3.keys', label: tm('列出组合键'), group: tm('调试信息'), fallback: 'q', chord: 'debug.f3.toggle'},
    /*
     * 在同一组标签里切换（工作区、文件窗口都在那一组）。
     * Ctrl+Tab / Ctrl+W 浏览器自己吞掉了，网页里收不到，所以用 Alt+←/→。
     * 执行在 files/FileWindows：Monaco 里按键也要生效，而全局派发器在打字时是让开的。
     */
    {
        id: 'dock.prevTab',
        label: tm('上一个标签'),
        group: tm('布局'),
        fallback: 'alt+arrowleft'
    },
    {
        id: 'dock.nextTab',
        label: tm('下一个标签'),
        group: tm('布局'),
        fallback: 'alt+arrowright'
    },
    /*
     * 舞台缩放：一步一整倍，停在整数倍上（见 stage/stageZoom 的 stepScale）。
     *
     * Ctrl + = / Ctrl + - 在浏览器里是页面缩放，网页拦得下来（派发器会 preventDefault），
     * 所以直接用。ctrl+0 不行：那是装配编辑器的「实际大小」，派发器在窗口上先拿到键，
     * 绑上去装配那边就再也收不到了。
     */
    {id: 'stage.zoomIn', label: tm('舞台放大'), group: tm('舞台'), fallback: 'ctrl+='},
    {id: 'stage.zoomOut', label: tm('舞台缩小'), group: tm('舞台'), fallback: 'ctrl+-'},
    /*
     * 积木工作区里的那几条。
     *
     * 它们不由这里的派发器执行 —— 按下时要知道选中的是哪块积木、在哪个工作区，那是
     * 积木库的事。这里只管「按什么」：keymap 一变就把这张表推给
     * `Blockly.Keys`，积木库照着认。见 blocks/blockKeys。
     */
    {
        id: 'blocks.undo',
        label: tm('撤销'),
        group: tm('积木工作区'),
        fallback: 'ctrl+z'
    },
    {
        id: 'blocks.redo',
        label: tm('重做'),
        group: tm('积木工作区'),
        fallback: 'ctrl+shift+z'
    },
    {
        id: 'blocks.copy',
        label: tm('复制选中的积木'),
        group: tm('积木工作区'),
        fallback: 'ctrl+c'
    },
    {
        id: 'blocks.cut',
        label: tm('剪切选中的积木'),
        group: tm('积木工作区'),
        fallback: 'ctrl+x'
    },
    {
        id: 'blocks.paste',
        label: tm('粘贴积木'),
        group: tm('积木工作区'),
        fallback: 'ctrl+v'
    },
    {
        id: 'blocks.delete',
        label: tm('删除选中的积木或代码框'),
        group: tm('积木工作区'),
        fallback: 'delete'
    },
    {
        id: 'blocks.createFrame',
        label: tm('创建代码框'),
        group: tm('积木工作区'),
        fallback: 'ctrl+a'
    },
    {
        id: 'blocks.cancel',
        label: tm('取消画代码框、关掉积木的菜单'),
        group: tm('积木工作区'),
        fallback: 'escape'
    },
    /*
     * 造型编辑器的工具键。
     *
     * 矢量和位图是**两套**：同一个字母在两边意思可以不一样（外面 V 是选择，进了
     * 像素模式 V 是移动），所以分成两组、各自能改。同一组里撞车会被清空，两组之间
     * 不算撞车 —— 它们本来就不会同时生效。
     *
     * 执行还在造型编辑器自己的 keydown 里（要判断焦点在不在画布上、钢笔画到一半
     * 时不换工具这些），这里只定「按什么」。见 paint2/ui/CostumeEditor。
     */
    {
        id: 'paint.vec.select',
        label: tm('选择'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'v'
    },
    {
        id: 'paint.vec.node',
        label: tm('节点'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'a'
    },
    {
        id: 'paint.vec.pen',
        label: tm('钢笔'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'p'
    },
    /*
     * 画笔 B、铅笔 N、橡皮 E，跟位图那一组同一套字母：换了模式手不用换。铅笔原来
     * 是 B，画笔来了就让给它 —— 几乎所有画图软件里 B 都是画笔。
     */
    {
        id: 'paint.vec.pencil',
        label: tm('铅笔'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'n'
    },
    {
        id: 'paint.vec.brush',
        label: tm('画笔', '工具'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'b'
    },
    {
        id: 'paint.vec.eraser',
        label: tm('橡皮'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'e'
    },
    {
        id: 'paint.vec.rect',
        label: tm('矩形'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'r'
    },
    {
        id: 'paint.vec.ellipse',
        label: tm('椭圆'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'o'
    },
    {
        id: 'paint.vec.line',
        label: tm('直线'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'l'
    },
    {
        id: 'paint.vec.polygon',
        label: tm('多边形'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'y'
    },
    {
        id: 'paint.vec.star',
        label: tm('星形'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'k'
    },
    {
        id: 'paint.vec.bitmap',
        label: tm('位图'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'm'
    },
    {
        id: 'paint.vec.text',
        label: tm('文字'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 't'
    },
    {
        id: 'paint.vec.eyedropper',
        label: tm('取色'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'i'
    },
    {
        id: 'paint.vec.fill',
        label: tm('油漆桶'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'g'
    },
    {
        id: 'paint.vec.sizeUp',
        label: tm('画笔 / 橡皮加粗'),
        group: tm('造型编辑器 · 矢量'),
        fallback: ']'
    },
    {
        id: 'paint.vec.sizeDown',
        label: tm('画笔 / 橡皮变细'),
        group: tm('造型编辑器 · 矢量'),
        fallback: '['
    },
    {
        id: 'paint.vec.bringFront',
        label: tm('移到最前'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+shift+}'
    },
    {
        id: 'paint.vec.bringForward',
        label: tm('往前一层'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+]'
    },
    {
        id: 'paint.vec.sendBackward',
        label: tm('往后一层'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+['
    },
    {
        id: 'paint.vec.sendBack',
        label: tm('移到最后'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+shift+{'
    },
    {
        id: 'paint.vec.duplicate',
        label: tm('创建副本'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+d'
    },
    {
        id: 'paint.vec.group',
        label: tm('编组'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+g'
    },
    {
        id: 'paint.vec.ungroup',
        label: tm('取消编组'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+shift+g'
    },
    {
        id: 'paint.vec.compound',
        label: tm('复合路径'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+8'
    },
    {
        id: 'paint.vec.releaseCompound',
        label: tm('释放复合路径'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+alt+8'
    },
    {
        id: 'paint.vec.clip',
        label: tm('剪切蒙版'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+7'
    },
    {
        id: 'paint.vec.releaseClip',
        label: tm('释放剪切蒙版'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+alt+7'
    },
    {
        id: 'paint.vec.outline',
        label: tm('转为轮廓'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'ctrl+shift+o'
    },
    {
        id: 'paint.vec.toggleCorner',
        label: tm('切换角点/平滑点'),
        group: tm('造型编辑器 · 矢量'),
        fallback: 'c'
    },
    {
        id: 'paint.bmp.marquee',
        label: tm('选框'),
        group: tm('造型编辑器 · 位图'),
        fallback: 's'
    },
    {
        id: 'paint.bmp.lasso',
        label: tm('套索'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'q'
    },
    {
        id: 'paint.bmp.brush',
        label: tm('画笔', '工具'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'b'
    },
    {
        id: 'paint.bmp.eraser',
        label: tm('橡皮'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'e'
    },
    {
        id: 'paint.bmp.fill',
        label: tm('油漆桶'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'g'
    },
    {
        id: 'paint.bmp.rect',
        label: tm('矩形'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'r'
    },
    {
        id: 'paint.bmp.ellipse',
        label: tm('椭圆'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'o'
    },
    {
        id: 'paint.bmp.pick',
        label: tm('取色'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'i'
    },
    {
        id: 'paint.bmp.wand',
        label: tm('魔棒'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'w'
    },
    {
        id: 'paint.bmp.pencil',
        label: tm('铅笔'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'n'
    },
    {
        id: 'paint.bmp.line',
        label: tm('直线'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'l'
    },
    {
        id: 'paint.bmp.move',
        label: tm('移动'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'v'
    },
    {
        id: 'paint.bmp.crop',
        label: tm('裁剪到选区'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'c'
    },
    {
        id: 'paint.bmp.swap',
        label: tm('前后景互换'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'x'
    },
    {
        id: 'paint.bmp.reset',
        label: tm('恢复黑白'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'd'
    },
    {
        id: 'paint.bmp.sizeUp',
        label: tm('画笔加粗'),
        group: tm('造型编辑器 · 位图'),
        fallback: ']'
    },
    {
        id: 'paint.bmp.sizeDown',
        label: tm('画笔变细'),
        group: tm('造型编辑器 · 位图'),
        fallback: '['
    },
    {
        id: 'paint.bmp.hardnessUp',
        label: tm('硬度加'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'shift+}'
    },
    {
        id: 'paint.bmp.hardnessDown',
        label: tm('硬度减'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'shift+{'
    },
    {
        id: 'paint.bmp.deselect',
        label: tm('取消选区'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'ctrl+d'
    },
    {
        id: 'paint.bmp.invert',
        label: tm('反选'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'ctrl+shift+i'
    },
    {
        id: 'paint.bmp.transform',
        label: tm('自由变换'),
        group: tm('造型编辑器 · 位图'),
        fallback: 'ctrl+t'
    },
    /*
     * 装配编辑器。
     *
     * 只在焦点落在装配面板、或角色栏 / 舞台栏的引擎分节里时生效（见 engine/keys），
     * 所以和积木工作区、造型编辑器那几组重名不算撞车 —— 它们不会同时在场。和上面
     * 全局的那几条（切布局、搜索）才会撞：全局的在 window 上先拿到键。
     *
     * 扩展注册的工具（光源、碰撞体……）不在这张表里：它们是运行时才知道的，由
     * engine/keys 用 provideCommands 补进来，同样归「装配」组、同样能改。
     */
    {id: 'engine.undo', label: tm('撤销'), group: tm('装配'), fallback: 'ctrl+z'},
    {id: 'engine.redo', label: tm('重做'), group: tm('装配'), fallback: 'ctrl+shift+z'},
    {id: 'engine.delete', label: tm('删除选中的件'), group: tm('装配'), fallback: 'delete'},
    {id: 'engine.selectAll', label: tm('全选'), group: tm('装配'), fallback: 'ctrl+a'},
    {id: 'engine.copy', label: tm('复制'), group: tm('装配'), fallback: 'ctrl+c'},
    {id: 'engine.duplicate', label: tm('创建副本'), group: tm('装配'), fallback: 'ctrl+d'},
    {id: 'engine.paste', label: tm('粘贴'), group: tm('装配'), fallback: 'ctrl+v'},
    {id: 'engine.pasteInPlace', label: tm('原位粘贴'), group: tm('装配'), fallback: 'ctrl+shift+v'},
    {id: 'engine.focus', label: tm('聚焦选中'), group: tm('装配'), fallback: 'f'},
    {id: 'engine.fitAll', label: tm('看全部'), group: tm('装配'), fallback: 'shift+f'},
    {id: 'engine.zoom100', label: tm('实际大小'), group: tm('装配'), fallback: 'ctrl+0'},
    {id: 'engine.framePrev', label: tm('上一帧'), group: tm('装配'), fallback: ','},
    {id: 'engine.frameNext', label: tm('下一帧'), group: tm('装配'), fallback: '.'},
    {id: 'engine.nudgeLeft', label: tm('左移 1（Shift ×10）'), group: tm('装配'), fallback: 'arrowleft'},
    {id: 'engine.nudgeRight', label: tm('右移 1（Shift ×10）'), group: tm('装配'), fallback: 'arrowright'},
    {id: 'engine.nudgeUp', label: tm('上移 1（Shift ×10）'), group: tm('装配'), fallback: 'arrowup'},
    {id: 'engine.nudgeDown', label: tm('下移 1（Shift ×10）'), group: tm('装配'), fallback: 'arrowdown'},
    {id: 'engine.tool.select', label: tm('选择'), group: tm('装配'), fallback: 'v'},
    {id: 'engine.toggleSnap', label: tm('吸附'), group: tm('装配'), fallback: ''},
    {id: 'engine.toggleOnion', label: tm('洋葱皮'), group: tm('装配'), fallback: 'o'},
    {id: 'engine.toggleDim', label: tm('压暗底图'), group: tm('装配'), fallback: ''},
    {id: 'engine.escape', label: tm('退出当前状态'), group: tm('装配'), fallback: 'escape'},
    {id: 'engine.enter', label: tm('放下工具'), group: tm('装配'), fallback: 'enter'}
];

/**
 * 现在这套键位的反查表：组合 -> 命令 id。
 *
 * 给自己接管键盘的面板用 —— 它们不走 `registerCommand`（执行要看焦点、看模式），
 * 但得知道用户把某个动作改成了哪个键。同一个组合可能对应多个命令（分在不同组里，
 * 比如矢量的 B 和位图的 B），所以给的是一张 id 列表。
 */
export const idsForCombo = (combo: string): string[] =>
    allCommands().filter(c => comboFor(c.id) === combo).map(c => c.id);

/** 这个命令还是出厂键位吗（没被改过）。 */
export const isFactoryCombo = (id: string): boolean => {
    const c = allCommands().find(x => x.id === id);
    return !!c && comboFor(id) === c.fallback;
};

/**
 * 写死在各处、改不了的键位。
 *
 * 这些不归这套键位表管：它们在积木库里（`Blockly.onKeyDown_`）、在拖动手势里、
 * 在各个面板自己的处理器里，认的是「焦点在哪儿」而不是一张全局表。列在这里是因为
 * **用的人不该为了知道有什么键可按而去翻文档** —— 设置里那一页把能改的和不能改的
 * 一起摊开，只是后者没有那颗录制按钮。
 *
 * 上面那张表里能改的越来越多，这里只剩下**本来就不是一个键**的那些：鼠标的按键、
 * 拖动时按住的修饰键、以及 `Esc` —— 「取消眼前这件事」到处都得管用，把它挪到别的
 * 键上只会让人以为编辑器坏了。
 *
 * 每一条都对着代码核对过；改了实现记得回来改这里。
 */
export interface FixedKey {
    /** 已经排好版的按键写法，直接画。 */
    keys: string;
    /**
     * Mac 上写成什么，和别处不一样的才填。
     *
     * 这些不是「Ctrl 也认、Cmd 也认」，而是**在 Mac 上认的就是 Cmd**：框选和拖单块
     * 走 plugins/builtin/code-batch-select 的 ctrlOf（Mac 上读 metaKey），积木库那边
     * 也一样（Blockly.utils.isDisableBlockClickWithKeyCode）—— Mac 上 Ctrl + 点击被
     * 系统当成右键，本来也腾不出来给这个手势用。
     */
    macKeys?: string;
    label: string;
    group: string;
}

export const FIXED_KEYS: FixedKey[] = [
    // 鼠标手势：core/gesture.js 与 plugins/builtin/code-batch-select
    {group: tm('鼠标'), keys: tm('右键'), label: tm('积木 / 工作区 / 代码框的菜单')},
    {group: tm('拖动时按住'), keys: tm('Ctrl + 拖动'), macKeys: tm('Cmd + 拖动'), label: tm('仅拖动此积木，其下方相连的积木留在原处')},
    {group: tm('拖动时按住'), keys: tm('Ctrl + 框选'), macKeys: tm('Cmd + 框选'), label: tm('框选一组积木，整体拖出')},
    {group: tm('拖动时按住'), keys: tm('Alt + 拖动'), label: tm('拖出的是副本')},
    // 编辑器外壳
    {group: tm('编辑器'), keys: 'Esc', label: tm('关闭当前层，或取消当前操作')},
    // 全局搜索面板里
    {group: tm('全局搜索里'), keys: '↑ / ↓', label: tm('上下选择')},
    {group: tm('全局搜索里'), keys: '→ / ←', label: tm('展开 / 收起同一处的多条')},
    {group: tm('全局搜索里'), keys: tm('回车'), label: tm('跳转到选中的条目')},
    {group: tm('全局搜索里'), keys: 'Tab', label: tm('在上面那排分类开关之间转')}
];

/* --- 用户改过的键位 ------------------------------------------------------ */

/**
 * 能改的鼠标手势。
 *
 * 和键盘那套共用一个存储（都是 id → 串），区别只在录的时候听的是 `mousedown` 不是
 * `keydown`，串里写的是键位名（`middle`、`alt+left`）而不是按键。
 *
 * 只有做在这个仓库里的才列进来：右键菜单归积木库的 `core/gesture.js` 管，改不动，
 * 它留在 FIXED_KEYS 里当说明。
 */
export interface MouseAction {
    id: string;
    label: string;
    group: string;
    /** 出厂绑的是哪个键。 */
    fallback: string;
    /** 这一条是「双击」才触发；录的只是用哪个键双击。 */
    double?: boolean;
    hint?: string;
}

export const MOUSE_ACTIONS: MouseAction[] = [
    {
        id: 'mouse.quickadd',
        group: tm('鼠标'),
        label: tm('在工作区空白处：快捷添加积木'),
        fallback: 'middle'
    },
    {
        id: 'mouse.maxpanel',
        group: tm('鼠标'),
        label: tm('最大化 / 还原此面板'),
        fallback: 'left',
        double: true,
        hint: tm('双击页签')
    }
];

/** 一次鼠标按下 → 键位串。认不出来的键（侧键）给空串。 */
export const mouseComboOf = (e: MouseEvent): string => {
    const parts: string[] = [];
    if (e.ctrlKey) {
        parts.push('ctrl');
    }
    if (e.altKey) {
        parts.push('alt');
    }
    if (e.shiftKey) {
        parts.push('shift');
    }
    if (e.metaKey) {
        parts.push('meta');
    }
    const name = e.button === 0 ? 'left' : e.button === 1 ? 'middle' : e.button === 2 ? 'right' : '';
    if (!name) {
        return '';
    }
    parts.push(name);
    return parts.join('+');
};

const BUTTON_TEXT: Record<string, string> = {left: tm('左键'), middle: tm('中键'), right: tm('右键')};

/** 键位串 → 写给人看的。空串是「关掉」。 */
export const readableMouse = (combo: string, double = false): string => {
    if (!combo) {
        return t('停用');
    }
    const parts = combo.split('+');
    const button = parts.pop() ?? '';
    const mods = parts.map(m => (m === 'ctrl' ? 'Ctrl' : m === 'alt' ? 'Alt' :
        m === 'shift' ? 'Shift' : m === 'meta' ? (isMac() ? 'Cmd' : 'Win') : m));
    return [...mods, (double ? t('双击') : '') + (BUTTON_TEXT[button] ?? button)].join(' + ');
};

/** 这一下鼠标是不是这个手势。没绑（空串）就谁也不是。 */
export const matchMouse = (combo: string, e: MouseEvent): boolean =>
    Boolean(combo) && mouseComboOf(e) === combo;

const KEY = 'gandi3.keymap';

/** 只存改过的那些；没改过的跟着 fallback 走，将来调默认值老用户也能受益。 */
let overrides: Record<string, string> = (() => {
    try {
        const raw = window.localStorage.getItem(KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
    } catch {
        return {};
    }
})();

const listeners = new Set<() => void>();

const announce = (): void => {
    for (const fn of [...listeners]) {
        fn();
    }
};

export const onKeymapChanged = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

/* --- 运行时才知道的命令 -------------------------------------------------- */

/**
 * 补进命令表的活来源。
 *
 * 装配工具是扩展装上才有的：装了光照才有「光源」这条键。它们不能写死在 COMMANDS
 * 里，又得和写死的那些一样能查、能改、能在设置里露面 —— 所以让来源自己报一张表，
 * `allCommands` 把两边拼起来。来源那边的表变了（装了 / 卸了扩展）调
 * `notifyCommandsChanged`，设置页跟着重画。
 */
const providers = new Set<() => Command[]>();

export const provideCommands = (fn: () => Command[]): (() => void) => {
    providers.add(fn);
    announce();
    return () => {
        providers.delete(fn);
        announce();
    };
};

/** 来源那边的表变了：让设置页和反查表重新算。 */
export const notifyCommandsChanged = (): void => announce();

/** 写死的加上活来源的，一整张。同 id 的以写死的为准。 */
export const allCommands = (): Command[] => {
    if (providers.size === 0) {
        return COMMANDS;
    }
    const out = [...COMMANDS];
    for (const fn of providers) {
        for (const c of fn()) {
            if (!out.some(x => x.id === c.id)) {
                out.push(c);
            }
        }
    }
    return out;
};

/** 这个命令现在绑的是什么键。 */
export const comboFor = (id: string): string => {
    if (id in overrides) {
        return overrides[id];
    }
    return allCommands().find(c => c.id === id)?.fallback ??
        MOUSE_ACTIONS.find(m => m.id === id)?.fallback ?? '';
};

/** 现在这套键位，命令 id -> 组合（含活来源补进来的那些）。 */
export const currentKeymap = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const c of allCommands()) {
        out[c.id] = comboFor(c.id);
    }
    return out;
};

const save = (): void => {
    try {
        window.localStorage.setItem(KEY, JSON.stringify(overrides));
    } catch {
        // 记不住而已，这一次还是能用。
    }
    announce();
};

/**
 * 改一个命令的键位；传空字符串表示不绑。
 *
 * 撞车的那个会被清空 —— 一个组合同时触发两件事只会让人以为编辑器坏了。
 */
/**
 * 这个命令属于哪一套并排的工具，不属于就是空。
 *
 * 造型编辑器的矢量和位图是两套：进了像素模式，矢量那一组整组不生效。所以同一个字母
 * 在两边各有各的意思（出厂就有 B / R / O / I 四对重名），它们不该互相挤掉。
 */
const laneOf = (id: string): string =>
    (allCommands().find(c => c.id === id)?.chord ? 'chord' :
        id.startsWith('paint.vec.') ? 'vec' :
        id.startsWith('paint.bmp.') ? 'bmp' :
            id.startsWith('engine.') ? 'engine' :
                id.startsWith('blocks.') ? 'blocks' : '');

/**
 * 两条命令是不是永远不会同时在场。
 *
 * 矢量和位图两套工具互不在场（原有的规矩）；装配那组只在装配面板里生效，和积木
 * 工作区、两套造型工具都不在场。积木工作区和造型工具之间照旧算撞车 —— 那是原来
 * 的行为，这里不动它。没有 lane 的是全局命令，跟谁都撞。
 */
const apartLanes = (a: string, b: string): boolean =>
    // 组合键只记后按的那个键（F3 + B 记的是 b），跟单按的 B 不是一回事
    (a !== b && (a === 'chord' || b === 'chord')) ||
    Boolean(a && b && a !== b && (a === 'engine' || b === 'engine' || (a !== 'blocks' && b !== 'blocks')));

export const setCombo = (id: string, combo: string): void => {
    if (combo) {
        const lane = laneOf(id);
        for (const c of allCommands()) {
            // 不会同时在场的之间不算撞车，别的都算。
            const apart = apartLanes(lane, laneOf(c.id));
            if (c.id !== id && !apart && comboFor(c.id) === combo) {
                overrides[c.id] = '';
            }
        }
    }
    overrides[id] = combo;
    save();
};

/** 把一个命令恢复成出厂键位。 */
export const resetCombo = (id: string): void => {
    delete overrides[id];
    save();
};

/** 全部恢复出厂。 */
export const resetAllCombos = (): void => {
    overrides = {};
    save();
};

export const useKeymap = (): Record<string, string> => {
    const [map, setMap] = useState(currentKeymap);
    useEffect(() => onKeymapChanged(() => setMap(currentKeymap())), []);
    return map;
};

/* --- 谁来响应 ------------------------------------------------------------ */

const handlers = new Map<string, () => void>();

/**
 * 认领一个命令。
 *
 * 同一个命令只该有一个主人，后来的覆盖先来的 —— 比如布局切换只有一处在管。
 */
export const registerCommand = (id: string, run: () => void): (() => void) => {
    handlers.set(id, run);
    return () => {
        if (handlers.get(id) === run) {
            handlers.delete(id);
        }
    };
};

/**
 * 正在打字的时候别抢键。
 *
 * 输入框、文本域、可编辑区，还有 Monaco 那种自己接管键盘的编辑器 —— 在里面按
 * Ctrl+→ 是「跳一个词」，不是切布局。
 */
export const typing = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el || !el.tagName) {
        return false;
    }
    if (el.isContentEditable) {
        return true;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
        return true;
    }
    // Monaco / xterm 这类把焦点放在自己容器里的
    return Boolean(el.closest?.('.monaco-editor, .xterm, .blocklyHtmlInput'));
};

let installed = false;

/**
 * 装上总的键盘监听。
 *
 * 用捕获阶段：面板自己的 keydown 多半在冒泡阶段，全局命令要先拿到 —— 否则一个
 * 「按下就阻止默认」的面板会把切布局吃掉。
 */
export const installKeymap = (): (() => void) => {
    if (installed) {
        return () => undefined;
    }
    installed = true;
    const onKey = (e: KeyboardEvent): void => {
        if (typing(e.target)) {
            return;
        }
        const combo = comboOf(e);
        if (!combo) {
            return;
        }
        /*
         * 先按原样找一遍，找不到再把 Mac 上的 Cmd 当 Ctrl 比一遍（见 asCtrl）。
         *
         * 两遍分开而不是一遍里两个条件都试：谁真的绑着这个组合，就该轮到谁 ——
         * 有人专门把一条录成了 Cmd+F，不能被另一条出厂的 Ctrl+F 按表的先后顺序抢走。
         */
        const alias = asCtrl(combo);
        /*
         * 只在认领了处理器的命令里找：装配、积木、造型那几组和全局的出厂键位有重名
         * （Ctrl+Z 就有三条），它们不走这里，不能因为排在前面就把键截住。
         */
        const claimed = (c: Command): boolean => handlers.has(c.id);
        const commands = allCommands();
        const hit = commands.find(c => claimed(c) && comboFor(c.id) === combo) ??
            (alias ? commands.find(c => claimed(c) && comboFor(c.id) === alias) : undefined);
        if (!hit) {
            return;
        }
        const run = handlers.get(hit.id);
        if (!run) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        run();
    };
    /*
     * 焦点不在可编辑的东西里时，Ctrl+Z / Ctrl+Y 不交给浏览器。
     *
     * 浏览器的撤销栈是整页一份：在工作区里按 Ctrl+Z，它照样去撤之前在某个输入框里打的字，
     * 还把焦点挪回那个框，于是下一下重做落进输入框、工作区反而重做不了（反馈 #436）。
     * 输入框之外没有任何东西要浏览器原生的撤销。挂在冒泡阶段、最后一个跑：积木库和各面板
     * 自己的撤销先处理（它们看 defaultPrevented，捕获阶段拦就把它们一起拦了）。
     */
    const onNativeUndo = (e: KeyboardEvent): void => {
        if (typing(e.target) || !(e.ctrlKey || e.metaKey) || e.altKey) {
            return;
        }
        const key = e.key.toLowerCase();
        if (key === 'z' || key === 'y') {
            e.preventDefault();
        }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keydown', onNativeUndo);
    return () => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('keydown', onNativeUndo);
        installed = false;
    };
};
