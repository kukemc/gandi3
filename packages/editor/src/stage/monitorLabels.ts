import {engine} from '@/vm/engine';
import {t, tm} from '@/i18n';
import {displayName} from '@/vm/displayName';
import {categoryOfName, shortNameOf} from '@/blocks/variables';

/**
 * What a monitor calls itself.
 *
 * The runtime knows the opcode and the arguments the monitor was made with, but
 * not what to call it: "motion_xposition" is the block, "x 坐标" is the readout.
 * Extensions do carry their own label (getLabelForOpcode), so those are asked
 * first and only the built-in blocks are listed here.
 */

type Params = Record<string, string>;

type Entry = {label: string; category: string} | {labelFn: (p: Params) => string; category: string};

/** 特效下拉的值 → 显示的名字（「[颜色] 特效值」的监视器标签用）。 */
const effectName = (value: string): string => ({
    COLOR: t('颜色'),
    FISHEYE: t('鱼眼'),
    WHIRL: t('漩涡'),
    PIXELATE: t('像素化'),
    MOSAIC: t('马赛克'),
    BRIGHTNESS: t('亮度'),
    GHOST: t('虚像'),
    SATURATION: t('饱和度', {_: '积木'}),
    LIGHTNESS: t('明度', {_: '积木'})
}[String(value).toUpperCase()] ?? String(value));

/**
 * 监视器上显示的读数。
 *
 * 「旋转方式」返回的是内部值（left-right 这种，不随语言变，方便脚本比较），舞台上
 * 的读数换成当前语言的叫法；别的原样。
 * @param opcode 监视器的积木。
 * @param value 读数。
 * @returns 要显示的字。
 */
export const monitorValueText = (opcode: string, value: string): string => {
    if (opcode === 'motion_rotationstyle') {
        return ({
            'left-right': t('左右翻转'),
            'don\'t rotate': t('不可旋转'),
            'all around': t('任意旋转')
        } as Record<string, string>)[value] ?? value;
    }
    return value;
};

const LABELS: Record<string, Entry> = {
    motion_direction: {label: tm('方向'), category: 'motion'},
    motion_xposition: {label: tm('x 坐标'), category: 'motion'},
    motion_yposition: {label: tm('y 坐标'), category: 'motion'},
    motion_rotationstyle: {label: tm('旋转方式'), category: 'motion'},
    motion_isrotationstyle: {
        category: 'motion',
        labelFn: p => ({
            'left-right': t('旋转方式为左右翻转?'),
            'don\'t rotate': t('旋转方式为不可旋转?'),
            'all around': t('旋转方式为任意旋转?')
        } as Record<string, string>)[String(p.STYLE)] ?? t('旋转方式')
    },
    motion_rotationcenteroffset: {
        category: 'motion',
        labelFn: p => (p.AXIS === 'y' ? t('旋转中心偏移 y') : t('旋转中心偏移 x'))
    },

    looks_size: {label: tm('大小'), category: 'looks'},
    looks_visible: {label: tm('显示?'), category: 'looks'},
    looks_layer: {label: tm('图层'), category: 'looks'},
    looks_stretch: {
        category: 'looks',
        labelFn: p => (p.AXIS === 'y' ? t('拉伸 y') : t('拉伸 x'))
    },
    looks_effectvalue: {
        category: 'looks',
        labelFn: p => t('{effect}特效', {effect: effectName(p.EFFECT)})
    },
    looks_costumenumbername: {
        category: 'looks',
        labelFn: p => (p.NUMBER_NAME === 'number' ? t('造型编号') : t('造型名称'))
    },
    looks_backdropnumbername: {
        category: 'looks',
        labelFn: p => (p.NUMBER_NAME === 'number' ? t('背景编号') : t('背景名称'))
    },
    looks_backdropname: {label: tm('背景名称'), category: 'looks'},

    sound_volume: {label: tm('音量'), category: 'sound'},
    sound_effectvalue: {
        category: 'sound',
        labelFn: p => (String(p.EFFECT).toUpperCase() === 'PAN' ? t('左右平衡音效') : t('音调音效'))
    },
    control_isclone: {label: tm('是克隆体?'), category: 'control'},
    sound_tempo: {label: tm('演奏速度'), category: 'sound'},

    sensing_answer: {label: tm('回答'), category: 'sensing'},
    sensing_mousedown: {label: tm('按下鼠标?'), category: 'sensing'},
    sensing_istopmost: {label: tm('我在最上层？'), category: 'sensing'},
    sensing_onstage: {label: tm('我在舞台里？'), category: 'sensing'},
    sensing_mouseclickedme: {label: tm('鼠标点击我？'), category: 'sensing'},
    sensing_mousebutton: {
        category: 'sensing',
        labelFn: p => ({
            left: t('按下鼠标左键?'),
            right: t('按下鼠标右键?'),
            middle: t('按下鼠标中键?'),
            any: t('按下鼠标任意键?')
        }[String(p.BUTTON)] ?? t('按下鼠标?'))
    },
    sensing_mousex: {label: tm('鼠标的 x 坐标'), category: 'sensing'},
    sensing_mousey: {label: tm('鼠标的 y 坐标'), category: 'sensing'},
    sensing_dayssince2000: {label: tm('2000 年至今的天数'), category: 'sensing'},
    sensing_loudness: {label: tm('响度'), category: 'sensing'},
    sensing_username: {label: tm('用户名'), category: 'sensing'},
    sensing_timer: {label: tm('计时器'), category: 'sensing'},
    sensing_deltatime: {label: tm('帧间隔（秒）'), category: 'sensing'},
    sensing_framerate: {label: tm('实际帧率'), category: 'sensing'},
    sensing_stagewidth: {label: tm('舞台宽度'), category: 'sensing'},
    sensing_stageheight: {label: tm('舞台高度'), category: 'sensing'},
    interpolation_enabled: {label: tm('插值已启用？'), category: 'interpolation'},
    interpolation_projectframerate: {label: tm('项目帧率'), category: 'interpolation'},
    sensing_current: {
        category: 'sensing',
        labelFn: p => ({
            year: t('年'),
            month: t('月'),
            date: t('日'),
            dayofweek: t('星期'),
            hour: t('时'),
            minute: t('分'),
            second: t('秒')
        }[String(p.CURRENTMENU).toLowerCase()] ?? t('当前时间'))
    },

    data_variable: {category: 'data', labelFn: p => p.VARIABLE},
    // 列表有自己的一档色（比变量深一点的橙），原版的列表监视器用的就是它
    data_listcontents: {category: 'data_lists', labelFn: p => p.LIST}
};

/** The colour of the value pill, which follows the block's category. */
/* 走主题的类别色令牌（theme.css `--g-cat-*`），只进 CSS，所以能是 var()。 */
export const CATEGORY_COLOURS: Record<string, string> = {
    motion: 'var(--g-cat-motion)',
    looks: 'var(--g-cat-looks)',
    sound: 'var(--g-cat-sounds)',
    data: 'var(--g-cat-data)',
    data_lists: 'var(--g-cat-data_lists)',
    sensing: 'var(--g-cat-sensing)',
    interpolation: 'var(--g-cat-interpolation)',
    control: 'var(--g-cat-control)',
    extension: 'var(--g-cat-extension)'
};

/**
 * 变量 / 列表监视器的名字：和积木上一样只写名字，同一个角色（或舞台）里有同名的
 * 才带上分类（`tag`，画成名字后面的小字）。真名原样留在作品里。
 */
const variableLabel = (raw: string, type: '' | 'list', spriteName: string | null): {own: string; tag: string} => {
    const cat = categoryOfName(raw);
    if (!cat) {
        return {own: raw, tag: ''};
    }
    const short = shortNameOf(raw);
    const {runtime} = engine.vm;
    const owner = spriteName ?
        runtime.getSpriteTargetByName?.(spriteName) :
        runtime.getTargetForStage?.();
    let same = 0;
    for (const variable of Object.values(owner?.variables ?? {}) as Array<{name: string; type: string}>) {
        if (variable.type === type && shortNameOf(variable.name) === short) {
            same += 1;
        }
    }
    return {own: short, tag: same > 1 ? cat : ''};
};

export const monitorLabel = (
    opcode: string,
    params: Params,
    spriteName: string | null
): {label: string; category: string; tag: string} => {
    // An extension's monitors are the extension's business.
    const fromRuntime = engine.vm.runtime.getLabelForOpcode?.(opcode);
    const builtin = LABELS[opcode];
    const entry = fromRuntime ?? builtin ?? {label: opcode, category: 'extension'};
    const raw = 'labelFn' in entry && entry.labelFn
        ? entry.labelFn(params)
        : ('label' in entry ? entry.label : opcode);
    /*
     * 上面那张表里的名字是 tm() 标记的中文（表在模块顶层，写 t() 切语言不会变），
     * 到这里才翻。扩展的标签由 VM 自己按语言给，变量名和 opcode 是数据，都不翻。
     */
    let own = !fromRuntime && builtin && 'label' in builtin ? t(raw) : raw;
    let tag = '';
    if (!fromRuntime && (opcode === 'data_variable' || opcode === 'data_listcontents')) {
        ({own, tag} = variableLabel(raw, opcode === 'data_listcontents' ? 'list' : '', spriteName));
    }
    return {
        label: spriteName ? `${displayName(spriteName, true)}: ${own}` : own,
        category: entry.category ?? 'extension',
        tag
    };
};
