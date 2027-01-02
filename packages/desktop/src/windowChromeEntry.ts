// 编辑器页面的第一个脚本：赶在编辑器本体之前把窗口按钮挂上。见 windowChrome.ts。
import {installWindowChrome} from './windowChrome';
import {installBrowserMenuSuppression} from './contextMenu';

installBrowserMenuSuppression();
installWindowChrome();
