/**
 * Load gandi-blocks and hand back the global it defines.
 *
 * gandi-blocks is a Closure-compiled library that installs itself on window,
 * and its npm entry is a chain of webpack loaders (imports-loader,
 * exports-loader) that only webpack understands.  Rather than translate those
 * too, the compiled bundles are loaded as scripts, in the same order and with
 * the same files the project's own playground pages use.
 *
 * The files are served straight out of the sibling checkout by the dev
 * server, so rebuilding the blocks and reloading picks the new build up.
 */

declare const __BLOCKS_BASE__: string;
declare const __BLOCKS_VERSION__: string;

// 构建出来的是 `./blocks`：相对的是包目录，不是页面（嵌进别的网站时两者不同）。
const BASE = __BLOCKS_BASE__.startsWith('./') ? assetUrl(__BLOCKS_BASE__).replace(/\/$/, '') : __BLOCKS_BASE__;

/**
 * 地址后面那个 `?v=`。
 *
 * 这几个文件的名字里没有哈希（是 Closure 编好的成品，照原名拷过去），而页面里
 * 其余的 JS 都带哈希。不加这一笔，部署之后浏览器会拿缓存里的旧积木配新应用，
 * 积木栏当场报错，而用户只能靠清缓存。内容变了指纹才变，没变的照旧命中缓存。
 * 见 vite.config 的 blocksVersion。
 */
const V = __BLOCKS_VERSION__ ? `?v=${__BLOCKS_VERSION__}` : '';

const SCRIPTS = [
    `${BASE}/blockly_compressed_vertical.js${V}`,
    `${BASE}/msg/messages.js${V}`,
    `${BASE}/msg/scratch_msgs.js${V}`,
    `${BASE}/blocks_compressed.js${V}`,
    `${BASE}/blocks_compressed_vertical.js${V}`
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ScratchBlocks = any;

import {getSettings} from '@/settings';
import {reapplyBlockText, recordHostMessages} from './blockText';
import {installDialogs, installNativeAlert} from './dialogs';
import {installEyedropper} from './eyedropper';
import {installEasingMenu} from './easingMenu';
import {installTextDropdown} from './textDropdown';
import {installShaderFields} from './shaderFields';
import {installGlobalProcedureSync} from './globalProcedures';
import {installValueReportDismiss} from './valueReport';
import {installEnhancedBlockGates} from './enhancedBlocks';
import {installTernaryBlock} from './ternaryBlock';
import {installBroadcastBlocks, refreshBroadcastButtons} from './broadcastBlocks';
import {installInterpolationFramerate} from './interpolationFramerate';
import {installArgumentTooltip} from './argumentTooltip';
import {installBlocklyCrossWindowDrag} from '@/dock/tearOffBridge';
import {t} from '@/i18n';
import {assetUrl} from '@/embed/assetBase';

/**
 * Tell Blockly which language the blocks speak.
 *
 * messages.js only carries the strings upstream Blockly ships with.  Everything
 * scratch-blocks and Gandi added lives in scratch_msgs.js, keyed by locale, and
 * does not reach Blockly.Msg until a locale is chosen -- without this, blocks
 * whose label comes from one of those strings render as an empty shape,
 * `move () grids` among them.
 *
 * The strings are copied into Blockly.Msg, and blocks read them when they are
 * built, so changing this only shows after the workspaces are injected again.
 *
 * setLocale 是 `Blockly.Msg = Object.assign({}, Blockly.Msg, locales[locale])` ——
 * 整个对象换掉，主题改过的那几条会被冲回原文。所以每换一次语言都要再盖一遍；
 * 这是积木库唯一会重写 Msg 的地方，接在这里就不会有漏网的入口。
 */
export const applyLocale = (blockly: ScratchBlocks): void => {
    blockly.ScratchMsgs?.setLocale?.(getSettings().locale);
    /*
     * 积木库里我们自己加的那几条字，scratch_msgs.js 的各语言表里没有 —— 那张表是
     * 上游生成的，setLocale 只会盖上它有的键，剩下的留在 messages.js 的英文原文。
     * 所以在这儿补译文，排在 setLocale 后面（它会把 Blockly.Msg 整个换掉）。
     */
    // 经 recordHostMessages 写：编辑器自己补的积木字（原版增强那几块等）要进主题的「积木文案」清单
    const msg = recordHostMessages(blockly.Msg as Record<string, string>);
    msg.PROCEDURE_USED_DELETE_ALL = t('此积木仍有 %1 处被使用。是否连同这些调用一起删除？');
    msg.TEXTDROPDOWN_CUSTOM_INPUT = t('自定义输入…');
    msg.GANDI_ROWS = t('分行显示参数');
    msg.GANDI_FOLD = t('折叠为摘要');
    msg.GANDI_COMPACT = t('参数显示在一行');
    msg.GANDI_REMOVE_ROW = t('移除这一行参数');
    msg.GANDI_PARAM_COUNT = t('%1 项参数');
    /*
     * 补帧控制那一类，见 blocks_vertical/interpolation.js。
     *
     * 命名规则：带「我的」= 只管这个角色，不带 = 作品级。所以只有查询那块没有「我的」。
     */
    msg.CATEGORY_INTERPOLATION = t('插值');
    msg.INTERPOLATION_SETMODE = t('将我的插值设为 %1');
    msg.INTERPOLATION_MODE_AUTO = t('自动');
    msg.INTERPOLATION_MODE_ON = t('开');
    msg.INTERPOLATION_MODE_OFF = t('关');
    msg.INTERPOLATION_SNAP = t('我的 %1 本帧不插值');
    msg.INTERPOLATION_SNAP_ALL = t('全部');
    msg.INTERPOLATION_SNAP_POSITION = t('位置');
    msg.INTERPOLATION_SNAP_DIRECTION = t('方向');
    msg.INTERPOLATION_SNAP_SIZE = t('大小');
    msg.INTERPOLATION_SNAP_EFFECTS = t('特效');
    msg.INTERPOLATION_GOTOXY = t('瞬移到 x: %1 y: %2');
    msg.INTERPOLATION_POINTINDIRECTION = t('瞬间面向 %1 方向');
    msg.INTERPOLATION_SETSIZE = t('瞬间将大小设为 %1');
    msg.INTERPOLATION_SETEFFECT = t('瞬间将 %1 特效设定为 %2');
    msg.INTERPOLATION_SETTOLERANCE = t('将我的插值容差设为 %1');
    msg.INTERPOLATION_LABEL_INSTANT = t('本帧不插值');
    msg.INTERPOLATION_LABEL_SPRITE = t('这个角色');
    msg.INTERPOLATION_ENABLED = t('插值已启用？');
    msg.INTERPOLATION_PROJECTFRAMERATE = t('项目帧率');
    // 帧间隔那三块，见 blocks_vertical/sensing.js 和 scratch-vm Runtime.deltaTime
    msg.SENSING_DELTATIME = t('帧间隔（秒）');
    msg.SENSING_PERSECOND = t('每秒 %1');
    msg.SENSING_FRAMERATE = t('实际帧率');
    // 键帽名称不随界面翻译，便于与实体键盘对应；存档里的键值保持不变。
    msg.EVENT_WHENKEYPRESSED_SPACE = 'Space';
    msg.EVENT_WHENKEYPRESSED_ENTER = 'Enter';
    msg.EVENT_WHENKEYPRESSED_BACKSPACE = 'Backspace';
    msg.EVENT_WHENKEYPRESSED_DELETE = 'Delete';
    msg.EVENT_WHENKEYPRESSED_SHIFT = 'Shift';
    msg.EVENT_WHENKEYPRESSED_CAPS_LOCK = 'Caps Lock';
    msg.EVENT_WHENKEYPRESSED_SCROLL_LOCK = 'Scroll Lock';
    msg.EVENT_WHENKEYPRESSED_CONTROL = 'Ctrl';
    msg.EVENT_WHENKEYPRESSED_ESCAPE = 'Esc';
    msg.EVENT_WHENKEYPRESSED_INSERT = 'Insert';
    msg.EVENT_WHENKEYPRESSED_HOME = 'Home';
    msg.EVENT_WHENKEYPRESSED_END = 'End';
    msg.EVENT_WHENKEYPRESSED_PAGE_UP = 'Page Up';
    msg.EVENT_WHENKEYPRESSED_PAGE_DOWN = 'Page Down';
    // 条件在每轮执行前检查，不是只在开始时检查一次，也不是等待条件成立。
    msg.CONTROL_WHILE = t('当 %1 成立时重复执行', {_: '积木'});
    msg.RENAME_BROADCAST_MESSAGE = t('修改消息名');
    msg.RENAME_BROADCAST_MESSAGE_MODAL_TITLE = t('修改消息名');
    msg.RENAME_BROADCAST_MESSAGE_TITLE = t('把所有「%1」消息改名为：');
    applyCoreBlockText(msg);
    reapplyBlockText(blockly);
};

/**
 * 补全的核心积木（docs/core-blocks-design.md）的字。
 *
 * 英文原文在 gandi-blocks 的 msg/messages.js 里，这里按当前语言盖上去。积木上的
 * `%1` `%2` 是输入框的位置，译文里个数和顺序必须对得上，否则那一格会从积木上消失。
 * @param msg 当前的 Blockly.Msg。
 */
const applyCoreBlockText = (msg: Record<string, string>): void => {
    msg.MOTION_ROTATIONSTYLE = t('旋转方式', {_: '积木'});
    msg.MOTION_ISROTATIONSTYLE = t('旋转方式为 %1 ?', {_: '积木'});
    msg.MOTION_SETROTATIONCENTEROFFSET = t('将旋转中心偏移设为 x: %1 y: %2', {_: '积木'});
    msg.MOTION_ROTATIONCENTEROFFSET = t('旋转中心偏移 %1', {_: '积木'});
    msg.LOOKS_EFFECT_SATURATION = t('饱和度', {_: '积木'});
    msg.LOOKS_EFFECT_LIGHTNESS = t('明度', {_: '积木'});
    msg.LOOKS_VISIBLE = t('显示?', {_: '积木'});
    msg.LOOKS_LAYER = t('图层', {_: '积木'});
    msg.LOOKS_GOTOLAYER = t('移到第 %1 层', {_: '积木'});
    msg.LOOKS_EFFECTVALUE = t('%1 特效值', {_: '积木'});
    msg.LOOKS_SETSTRETCH = t('将拉伸设为 x: %1 y: %2 %', {_: '积木'});
    msg.LOOKS_CHANGESTRETCH = t('将拉伸增加 x: %1 y: %2', {_: '积木'});
    msg.LOOKS_STRETCH = t('拉伸 %1', {_: '积木'});
    msg.LOOKS_CHANGESTRETCHX = t('将x拉伸增加 %1', {_: '积木'});
    msg.LOOKS_SETSTRETCHX = t('将x拉伸设为 %1 %', {_: '积木'});
    msg.LOOKS_CHANGESTRETCHY = t('将y拉伸增加 %1', {_: '积木'});
    msg.LOOKS_SETSTRETCHY = t('将y拉伸设为 %1 %', {_: '积木'});
    msg.LOOKS_COSTUMEINFO = t('造型 %1 的 %2', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_CURRENT = t('当前造型', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_WIDTH = t('宽度', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_HEIGHT = t('高度', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_NAME = t('名称', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_NUMBER = t('编号', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_CENTERX = t('旋转中心 x', {_: '积木'});
    msg.LOOKS_COSTUMEINFO_CENTERY = t('旋转中心 y', {_: '积木'});
    msg.LOOKS_COSTUMECOUNT = t('%1 数量', {_: '积木'});
    msg.LOOKS_COSTUMECOUNT_COSTUME = t('造型', {_: '积木'});
    msg.LOOKS_COSTUMECOUNT_BACKDROP = t('背景', {_: '积木'});
    msg.LOOKS_SETBUBBLESTYLE = t('将对话框样式设为 %1', {_: '积木'});
    msg.LOOKS_BUBBLESTYLE_DEFAULT = t('默认', {_: '积木'});
    msg.LOOKS_BUBBLESTYLE_ROUNDED = t('圆角', {_: '积木'});
    msg.LOOKS_BUBBLESTYLE_SQUARE = t('直角', {_: '积木'});
    msg.LOOKS_BUBBLESTYLE_BORDERLESS = t('无边框', {_: '积木'});
    msg.LOOKS_BUBBLESTYLE_DARK = t('暗色', {_: '积木'});
    msg.LOOKS_VIDEOPLAY = t('从头播放视频', {_: '积木'});
    msg.LOOKS_VIDEOPAUSE = t('暂停视频', {_: '积木'});
    msg.LOOKS_VIDEORESUME = t('继续播放视频', {_: '积木'});
    msg.LOOKS_VIDEOSEEK = t('将视频跳到第 %1 秒', {_: '积木'});
    msg.LOOKS_VIDEOSPEED = t('将视频速度设为 %1 %', {_: '积木'});
    msg.LOOKS_VIDEOLOOP = t('将视频循环设为 %1', {_: '积木'});
    msg.LOOKS_VIDEOLOOP_ON = t('开');
    msg.LOOKS_VIDEOLOOP_OFF = t('关');
    msg.LOOKS_VIDEOTIME = t('视频当前时间', {_: '积木'});
    msg.LOOKS_VIDEODURATION = t('视频总时长', {_: '积木'});
    msg.LOOKS_VIDEOPLAYING = t('视频正在播放？', {_: '积木'});
    msg.LOOKS_WHENVIDEOENDED = t('当视频播放结束', {_: '积木'});
    msg.LOOKS_PLAYVIDEO = t('播放 %1 视频', {_: '积木'});
    msg.LOOKS_PLAYVIDEOUNTILDONE = t('播放 %1 视频直到结束', {_: '积木'});
    msg.LOOKS_LOOPVIDEO = t('循环播放 %1 视频', {_: '积木'});
    msg.LOOKS_VIDEOCONTROL = t('%1 %2 视频', {_: '积木'});
    msg.LOOKS_VIDEOCONTROL_PAUSE = t('暂停', {_: '积木'});
    msg.LOOKS_VIDEOCONTROL_RESUME = t('继续', {_: '积木'});
    msg.LOOKS_VIDEOCONTROL_STOP = t('停止', {_: '积木'});
    msg.LOOKS_SEEKVIDEO = t('将 %1 视频跳到第 %2 秒', {_: '积木'});
    msg.LOOKS_SETVIDEO = t('将 %1 视频的 %2 设为 %3 %', {_: '积木'});
    msg.LOOKS_WHENVIDEOENDS = t('当 %1 视频播放结束', {_: '积木'});
    msg.LOOKS_VIDEO_ANY = t('任意', {_: '积木'});
    msg.LOOKS_VIDEOINFO = t('%1 视频的 %2', {_: '积木'});
    msg.LOOKS_VIDEOISPLAYING = t('%1 视频正在播放？', {_: '积木'});
    msg.LOOKS_VIDEO_TIME = t('当前时间', {_: '积木'});
    msg.LOOKS_VIDEO_DURATION = t('总时长', {_: '积木'});
    msg.LOOKS_VIDEO_SPEED = t('速度', {_: '积木'});
    msg.LOOKS_VIDEO_VOLUME = t('音量', {_: '积木'});
    msg.LOOKS_SETBUBBLECOLOR = t('将对话框 %1 颜色设为 %2', {_: '积木'});
    msg.LOOKS_BUBBLECOLOR_FILL = t('背景', {_: '积木'});
    msg.LOOKS_BUBBLECOLOR_TEXT = t('文字', {_: '积木'});
    msg.LOOKS_BUBBLECOLOR_STROKE = t('边框', {_: '积木'});
    msg.SOUND_ALLSOUNDS = t('所有声音', {_: '积木'});
    // 以字开头：命令积木的第一格是下拉时，积木库会在左边留出一大块空白
    msg.SOUND_CONTROL = t('让 %2 %1', {_: '积木'});
    msg.SOUND_CONTROL_STOP = t('停止', {_: '积木'});
    msg.SOUND_CONTROL_PAUSE = t('暂停', {_: '积木'});
    msg.SOUND_CONTROL_RESUME = t('继续', {_: '积木'});
    msg.SOUND_PLAYFROM = t('播放声音 %1 从第 %2 秒开始', {_: '积木'});
    msg.SOUND_EFFECTVALUE = t('%1 音效值', {_: '积木'});
    msg.SOUND_DURATION = t('声音 %1 的时长', {_: '积木'});
    msg.SOUND_ISPLAYING = t('正在播放 %1 ?', {_: '积木'});
    // 声音标签（#602）
    msg.SOUND_SETTAG = t('给声音 %1 %2 标签 %3', {_: '积木'});
    msg.SOUND_SETTAG_ADD = t('添加', {_: '积木'});
    msg.SOUND_SETTAG_REMOVE = t('移除', {_: '积木'});
    msg.SOUND_SETTAGVOLUME = t('将标签 %1 的音量设为 %2 %', {_: '积木'});
    msg.SOUND_CHANGETAGVOLUME = t('将标签 %1 的音量增加 %2', {_: '积木'});
    msg.SOUND_TAGVOLUME = t('标签 %1 的音量', {_: '积木'});
    msg.SOUND_TAGCONTROL = t('让标签 %1 的声音 %2', {_: '积木'});
    msg.SOUND_TAG_DEFAULT = t('音乐', {_: '积木'});
    msg.CONTROL_ISCLONE = t('是克隆体?', {_: '积木'});
    msg.CONTROL_BREAK = t('跳出循环', {_: '积木'});
    msg.CONTROL_CONTINUE = t('跳过本次循环', {_: '积木'});
    msg.CONTROL_WARP = t('瞬时执行', {_: '积木'});
    msg.CONTROL_FOREACH = t('对 %1 从 1 数到 %2 重复执行', {_: '积木'});
    // 匹配（#601，gandi-blocks blocks_vertical/control.js 的 control_switch）
    msg.CONTROL_SWITCH = t('匹配 %1', {_: '积木'});
    msg.CONTROL_SWITCH_CASE = t('当等于 %1 时', {_: '积木'});
    msg.CONTROL_SWITCH_DEFAULT = t('其他情况', {_: '积木'});
    msg.CONTROL_SWITCH_ADD = t('再加一条分支', {_: '积木'});
    msg.CONTROL_SWITCH_REMOVE = t('少一条分支', {_: '积木'});
    msg.CONTROL_SWITCH_REMOVE_THIS = t('删除这一条分支', {_: '积木'});
    msg.SENSING_MOUSEBUTTON = t('按下鼠标 %1 ?', {_: '积木'});
    msg.SENSING_MOUSEBUTTON_LEFT = t('左键', {_: '积木'});
    msg.SENSING_MOUSEBUTTON_RIGHT = t('右键', {_: '积木'});
    msg.SENSING_MOUSEBUTTON_MIDDLE = t('中键', {_: '积木'});
    msg.SENSING_MOUSEBUTTON_ANY = t('任意键', {_: '积木'});
    msg.SENSING_OF_VISIBLE = t('显示?', {_: '积木'});
    msg.SENSING_OF_LAYER = t('图层', {_: '积木'});
    msg.SENSING_OF_ROTATIONSTYLE = t('旋转方式', {_: '积木'});
    msg.SENSING_OF_STRETCHX = t('拉伸 x', {_: '积木'});
    msg.SENSING_OF_STRETCHY = t('拉伸 y', {_: '积木'});
    msg.OPERATORS_POWER = '%1 ^ %2';
    msg.OPERATORS_STRICTEQUALS = '%1 ≡ %2';
    msg.OPERATORS_ROUNDTO = t('将 %1 四舍五入到 %2 位小数', {_: '积木'});
    // 原版增强第二批（反馈 #597 #600 #561）
    msg.OPERATORS_SIGN = t('%1 的符号', {_: '积木'});
    msg.OPERATORS_CLAMP = t('将 %1 限制在 %2 到 %3 之间', {_: '积木'});
    msg.OPERATORS_MAPRANGE = t('将 %1 从 %2 ~ %3 映射到 %4 ~ %5', {_: '积木'});
    msg.OPERATORS_LOG = t('以 %2 为底 %1 的对数', {_: '积木'});
    msg.OPERATORS_NTHROOT = t('%2 的 %1 次方根', {_: '积木'});
    msg.OPERATORS_PI = 'π';
    msg.OPERATORS_E = 'e';
    msg.MOTION_DIRECTIONBETWEEN = t('从 x: %1 y: %2 到 x: %3 y: %4 的方向', {_: '积木'});
    msg.MOTION_DISTANCEBETWEEN = t('从 x: %1 y: %2 到 x: %3 y: %4 的距离', {_: '积木'});
    // 原版增强：角色/克隆体父子跟随绑定（每帧物理/动画之后、渲染之前 0 帧延迟同步）
    msg.MOTION_FOLLOW = t('跟随 %1 偏移 x: %2 y: %3 同步 %4 目标删除时 %5', {_: '积木'});
    msg.MOTION_FOLLOW_MODE_POSITION = t('仅位置', {_: '积木'});
    msg.MOTION_FOLLOW_MODE_POSITION_DIRECTION = t('位置和方向', {_: '积木'});
    msg.MOTION_FOLLOW_MODE_ALL = t('位置、方向和大小', {_: '积木'});
    msg.MOTION_UNFOLLOW = t('取消跟随', {_: '积木'});
    msg.MOTION_FOLLOW_ON_DELETE_DELETE = t('删除此克隆体', {_: '积木'});
    msg.MOTION_FOLLOW_ON_DELETE_HIDE = t('隐藏并取消跟随', {_: '积木'});
    msg.MOTION_FOLLOW_ON_DELETE_DETACH = t('仅取消跟随', {_: '积木'});
    msg.CONTROL_TARGET_ID = t('当前对象ID', {_: '积木'});
    msg.DATA_ITEMCOUNTINLIST = t('%1 在 %2 中的数量', {_: '积木'});
    msg.EVENT_WHENTRUE = t('当 %1 时', {_: '积木'});
    msg.SENSING_STAGEWIDTH = t('舞台宽度', {_: '积木'});
    msg.SENSING_STAGEHEIGHT = t('舞台高度', {_: '积木'});
    msg.LOOKS_NEXTCOSTUME_OPTION = t('下一个造型', {_: '积木'});
    msg.LOOKS_PREVIOUSCOSTUME_OPTION = t('上一个造型', {_: '积木'});
    msg.OPERATORS_TERNARY = t('如果 %1 那么 %2 否则 %3', {_: '积木'});
    // 可扩展版（src/blocks/ternaryBlock.ts）一格一格搭，用的是下面这几个词
    msg.OPERATORS_TERNARY_IF = t('如果', {_: '积木'});
    msg.OPERATORS_TERNARY_THEN = t('那么', {_: '积木'});
    msg.OPERATORS_TERNARY_ELSEIF = t('否则如果', {_: '积木'});
    msg.OPERATORS_TERNARY_ELSE = t('否则', {_: '积木'});
    msg.OPERATORS_TERNARY_ADD = t('再加一条否则如果', {_: '积木'});
    msg.OPERATORS_TERNARY_REMOVE = t('少一条否则如果', {_: '积木'});
    // 「如果 那么」积木（gandi-blocks blocks_vertical/control.js）的 ➕、底边 ➖ 和每条「否则如果」行尾的 ➖
    msg.CONTROL_ELSEIF_ADD = t('再加一条否则如果', {_: '积木'});
    msg.CONTROL_ELSEIF_REMOVE = t('少一条否则如果', {_: '积木'});
    msg.CONTROL_ELSEIF_REMOVE_THIS = t('删除这一条否则如果', {_: '积木'});
    // 带参数的广播（src/blocks/broadcastBlocks.ts）
    msg.EVENT_BROADCAST_WITH_PARAMS = t('带参数', {_: '积木'});
    msg.EVENT_BROADCAST_PARAM_NAME = t('参数%1', {_: '积木'});
    msg.EVENT_BROADCAST_ADD_PARAM = t('加一个参数', {_: '积木'});
    msg.EVENT_BROADCAST_REMOVE_PARAM = t('少一个参数', {_: '积木'});
    // 原版增强新增积木（反馈 GANDI-936）
    msg.MOTION_MOVEINDIRECTION = t('向 %1 方向移动 %2 步', {_: '积木'});
    msg.MOTION_CHANGEXYBY = t('将 x 坐标增加 %1 y 坐标增加 %2', {_: '积木'});
    msg.LOOKS_PREVIOUSCOSTUME = t('上一个造型', {_: '积木'});
    msg.LOOKS_PREVIOUSBACKDROP_BLOCK = t('上一个背景', {_: '积木'});
    msg.CONTROL_WAITFRAMES = t('等待 %1 帧', {_: '积木'});
    msg.CONTROL_SETCLONELAYER = t('设置接下来克隆体克隆在我 %1', {_: '积木'});
    msg.CONTROL_SETCLONELAYER_FRONT = t('前面', {_: '积木'});
    msg.CONTROL_SETCLONELAYER_BEHIND = t('后面', {_: '积木'});
    msg.SENSING_ISTOPMOST = t('我在最上层？', {_: '积木'});
    msg.SENSING_ONSTAGE = t('我在舞台里？', {_: '积木'});
    msg.SENSING_MOUSECLICKEDME = t('鼠标点击我？', {_: '积木'});
};

let pending: Promise<ScratchBlocks> | null = null;

/**
 * The stock toolbox, saved before it is cleared.  Only the palette panel wants
 * it; every workspace is injected without one.
 */
let defaultToolboxXml: string | null = null;

export const getToolboxXml = (): string | null => defaultToolboxXml;

const loadScript = (src: string): Promise<void> => new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-blockly="${src}"]`);
    if (existing) {
        resolve();
        return;
    }
    const el = document.createElement('script');
    el.src = src;
    el.async = false;
    el.dataset.blockly = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(t('无法加载 {src}', {src})));
    document.head.appendChild(el);
});

/** Where Blockly finds its own icons and cursors. */
export const BLOCKS_MEDIA = `${BASE}/media/`;

/**
 * 让闭包库认出这台机器有触摸屏。
 *
 * `Blockly.Touch.TOUCH_MAP` 决定积木听不听 touchstart/touchmove/touchend，而它
 * 是在库脚本求值那一刻、按 `goog.events.BrowserFeature.TOUCH_ENABLED` 一次性定
 * 下来的。那个检测（2015 年的闭包库）看的是 `'ontouchstart' in window` —— 而
 * 桌面版 Chrome/Edge 即使接了触摸屏也**不暴露**这个属性，安卓上的桌面模式同理。
 * 于是 TOUCH_MAP 是空的，积木一个触摸事件都收不到：工作区能拖（那是别的代码
 * 路径），积木和积木栏完全拖不动。
 *
 * 判据换成 `navigator.maxTouchPoints > 0`，这是现在通用的做法。属性本身在
 * window 上补一个 undefined 的占位就够 —— `in` 只看键在不在，不看值。
 *
 * 必须在第一个库脚本加载**之前**做，之后再改 TOUCH_MAP 已经晚了。
 */
const enableTouch = (): void => {
    const w = window as unknown as Record<string, unknown>;
    if (!('ontouchstart' in window) && (navigator.maxTouchPoints ?? 0) > 0) {
        w.ontouchstart = undefined;
    }
};

/**
 * 触屏的三处修复在 gandi-blocks/core 的源码里，并且已经重新编译进
 * blockly_compressed_vertical.js（构建链见 gandi-blocks/rebuild-deps.mjs）。
 *
 * 这里一度还留着一份运行时补丁做同样的事。重编之后它成了第二层包装 ——
 * splitEventByTouches 被套两次，一根手指按下去页面当场卡死。所以删掉了：
 * 补丁和源码修复只能留一个。
 */

export const loadBlockly = (): Promise<ScratchBlocks> => {
    if (pending) {
        return pending;
    }
    pending = (async () => {
        enableTouch();
        /*
         * 五个脚本一起插进去：`async = false` 的动态脚本按插入顺序执行（库先定义全局，后面的往上挂），
         * 但下载是并行的。以前一个下完再插下一个，冷启动要多排四轮往返（反馈 #617，慢网上两秒多）。
         */
        await Promise.all(SCRIPTS.map(loadScript));
        const blockly = (window as unknown as {Blockly?: ScratchBlocks}).Blockly;
        if (!blockly) {
            throw new Error(t('gandi-blocks 已加载但没有定义 Blockly'));
        }
        /*
         * 扩展按 `window.ScratchBlocks` 找积木库。
         *
         * 社区扩展里凡是要动积木外观的（动态增减参数的积木、自定义字段、往
         * Blockly.Blocks 上挂 Proxy 的），都得先拿到积木库。它们按三条路找：
         * `runtime.scratchBlocks`（Gandi）、`window.ScratchBlocks`（TurboWarp），
         * 再不行就劫持 `Function.prototype.apply` 从事件监听器里把宿主掏出来。
         *
         * 我们的全局叫 `window.Blockly`，三条路一条都不通 —— 于是那类扩展的积木
         * 会加载成普通样子：参数加不了、加号按钮点了没反应，而且不报错，看不出
         * 哪里不对。补上这个别名，同时也让第三条劫持路不必被走到（那条路会临时
         * 改写 Function.prototype.apply，撞上别的代码就是灾难）。
         */
        (window as unknown as {ScratchBlocks?: ScratchBlocks}).ScratchBlocks = blockly;
        applyLocale(blockly);
        // 颜色字段上那颗吸管：挂钩在积木库的类上，接一次全局有效，所以放在这里
        // 而不是每个工作区注入的时候。
        installEyedropper(blockly);
        installTextDropdown(blockly);
        installShaderFields(blockly);
        installEasingMenu(blockly);
        // 积木库要说话时用这个编辑器的对话框，别弹浏览器自己那个框。
        installDialogs(blockly);
        installNativeAlert();
        // 改了全局积木的定义之后，把改动铺到所有角色上；连带着删除拦截和「查看
        // 定义」。跟吸管一样是一次性的全局接管，不是每个工作区一次。
        installGlobalProcedureSync(blockly);
        // 点报告积木弹出的那个值：去做别的事了就收起，不然它会浮在全屏舞台和设置上面
        installValueReportDismiss(blockly);
        // 「原版增强」关着时，原有积木下拉里新加的几项（^ ≠ ≡、饱和度、明度）不出现
        installEnhancedBlockGates(blockly);
        // 「如果 那么 否则」换成能加「否则如果」的版本
        installTernaryBlock(blockly);
        // 广播和「当接收到」换成能带参数的版本；开关关着时和原版一样
        installBroadcastBlocks(blockly);
        // 动态 import：projectSettings 经 engine 绕回这个文件，静态引入会成环
        void import('@/vm/projectSettings').then(({onProjectSettingsChanged}) =>
            onProjectSettingsChanged(() => refreshBroadcastButtons(blockly)));
        // 「项目帧率」：定义放在编辑器这边，见 interpolationFramerate.ts
        installInterpolationFramerate(blockly);
        // 自制积木的参数椭圆悬停显示它属于哪块自制积木
        installArgumentTooltip(blockly);
        // The palette panel still needs the toolbox definition, so keep it
        // before it goes.
        defaultToolboxXml = blockly.Blocks.defaultToolbox ?? null;
        // Injecting with `toolbox: null` is not enough to get a workspace
        // without a palette: Blockly substitutes Blocks.defaultToolbox whenever
        // no toolbox is given, and every workspace ends up carrying its own.
        // There is one palette for the whole editor, so the default is cleared
        // once, here, rather than worked around at each injection.
        blockly.Blocks.defaultToolbox = null;
        installBlocklyCrossWindowDrag();
        return blockly;
    })();
    return pending;
};

/**
 * 编辑器里，VM 跑扩展脚本之前先等积木库到齐。
 *
 * 要动积木外观的社区扩展（「高级数据结构」这类自带可扩展参数的）只在**构造时**找一次积木库
 * （`runtime.scratchBlocks` / `window.ScratchBlocks`），找到了才给 `Blockly.Blocks` 挂 Proxy、
 * 给积木加 ➕ 按钮；找不到就静默放弃，整场都不再补。可作品和扩展常比积木库先到：启动时的
 * 预装扩展、宿主导入的作品、刷新后装回的会话。于是同一个作品有时有 ➕、有时没有，已经展开的
 * 积木多出来的输入框也被丢掉（反馈 #420）。
 *
 * 只拦真正执行扩展脚本的两步（按地址装、按 id 从扩展库装），内置扩展不等。播放器不走这里
 * （它不加载积木库，这类扩展在播放器里本来也不改积木）。
 * @param vm 编辑器的 VM。
 */
export const loadBlocklyBeforeExtensions = (vm: ScratchBlocks): void => {
    const manager = vm.extensionManager;
    const ready = (): Promise<void> => loadBlockly().then(blockly => {
        // Gandi 的约定是 runtime.scratchBlocks，TurboWarp 的是 window.ScratchBlocks（loadBlockly 里给了）
        vm.runtime.scratchBlocks ??= blockly;
    }, () => undefined);
    for (const name of ['loadExternalExtensionToLibrary', 'loadExternalExtensionById']) {
        const original = manager[name].bind(manager);
        manager[name] = async (...args: unknown[]): Promise<unknown> => {
            await ready();
            return original(...args);
        };
    }
};
