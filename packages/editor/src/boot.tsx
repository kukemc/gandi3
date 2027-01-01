import './bufferShim';
import './uuidShim';
import './tour/prepare';
import {createRoot} from 'react-dom/client';
import App from './App';
// 放在 App 之后：它要压过各组件自己的样式（见文件头）。
import './ui/touch.css';
import {initTheme} from './theme';
import {installUiScale} from './ui/uiScale';
import {installLongPress} from './ui/longPress';
import {installSidewaysWheel} from './ui/sidewaysWheel';
import {installNumpad} from './ui/numpad';
import {installInstantTips} from './ui/instantTips';
import {installUiFlags} from './ui/uiFlags';
import {installEngineStaleNotice} from './dev/engineStale';
import {I18nBoundary, installI18n} from './i18n';
import {installHost} from './client/hostBootstrap';
import {selectEntry} from './client/mode';
import {engine} from './vm/engine';
import {AppBoundary} from './history/Recovery';
import type {MountedEditor} from './embed/types';

let booted = false;

/**
 * 把编辑器挂进 el。独立页面（main.tsx）和嵌入（embed/index.ts）共用这一段。
 *
 * 一个页面只能挂一次：引擎、积木库、主题都是整个文档一份。
 */
export const boot = async (el: HTMLElement): Promise<MountedEditor> => {
    selectEntry('editor');
    if (booted) throw new Error('Gandi 3 is already mounted in this document');
    booted = true;
    // 编辑器的调试工具和自动化探针使用，只在真正启动编辑器时注册。
    (window as unknown as {__engine: typeof engine}).__engine = engine;

    // Before the first paint, or the page shows the default theme and then swaps.
    initTheme();
    // 界面大小也在第一帧之前定下来，不然先按 100% 画一遍再缩。
    installUiScale(el);

    /*
     * 语言要赶在第一帧之前装好。
     *
     * 不只是为了不闪一下中文：组件里 `useState(() => t('…'))` 那种初始值只求一次，
     * 早于语言包跑就永远是中文了。所以整个挂载都等它。
     */
    const ready = Promise.all([installI18n(), installHost()]);

    // 几条设置要让 CSS 也读得到（折叠面板的悬停展开、扩展库的精简模式），
    // 在根元素上立旗子。见 ui/uiFlags.ts。
    installUiFlags();

    // 触屏上长按 = 右键。装在这里而不是每个组件里：右键菜单有二十多处，逐个改既
    // 啰嗦又会漏。见 ui/longPress.ts。
    installLongPress();

    // 竖着的滚轮推动只能横着滚的条（窄屏上的筛选条、页签条）。同样是统一装一次，
    // 见 ui/sidewaysWheel.ts。
    installSidewaysWheel();

    // 触屏上点数字框弹自带的数字小键盘，不弹系统键盘。也是统一装一次，见 ui/numpad.tsx。
    installNumpad();

    // 按钮的文字提示停一下就出，不等浏览器那一秒多。只管编辑器这块，见 ui/instantTips.ts。
    el.setAttribute('data-quick-tips', '');
    installInstantTips();

    // 开发服务器上：引擎源码改了而页面还跑着预打包的旧副本时，说一声。
    // 见 dev/engineStale.ts 与 vite-plugin-engine-stale.ts。构建时整段会被摇掉。
    installEngineStaleNotice();

    await ready;
    // No StrictMode: the engine packages predate it, and its deliberate double
    // mount would create two renderers on one canvas.  Worth revisiting once the
    // panels that own external resources are all mounted through one place.
    createRoot(el).render(
        // 换语言时整棵树重挂一次 —— t() 返回的是普通字符串，见 i18n/react。
        // 整个编辑器出错：先把作品存成版本，给一页能下载、能从版本历史重开的（history/Recovery）
        <I18nBoundary><AppBoundary><App /></AppBoundary></I18nBoundary>
    );
    return {
        vm: engine.vm,
        screenshot: (width, height, format = 'jpeg') => engine.captureStage(width, height, format, true),
        screenshotAsync: (width, height, format = 'jpeg') => engine.captureStageNextFrame(width, height, format)
    };
};
