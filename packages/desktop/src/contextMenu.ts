/**
 * 桌面 WebView 里禁掉浏览器自带的右键菜单（「将图像另存为 / 复制图像 / 检查」等）。
 *
 * 捕获阶段挂载，免得编辑器里任何 stopPropagation() 把原生菜单放出来；
 * 只 preventDefault，不 stopPropagation —— 编辑器自己的右键菜单（积木、画布、面板）照常收到事件。
 * WebView 里连输入框也不放行原生菜单，复制粘贴照旧走 Ctrl+C / Ctrl+V / Ctrl+X。
 */
export const suppressBrowserMenu = (event: MouseEvent): void => {
    event.preventDefault();
};

let installed = false;

/** 幂等安装；编辑器早期脚本、宿主启动入口、启动器都会调，只挂一次捕获监听。 */
export const installBrowserMenuSuppression = (): void => {
    if (installed) return;
    installed = true;
    window.addEventListener('contextmenu', suppressBrowserMenu, true);
};
