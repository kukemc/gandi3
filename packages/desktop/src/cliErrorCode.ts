/**
 * 桌面端 `cli_connect_desktop` 把本机 CLI 的错误码放在错误消息里返回给 JS：
 * Rust 侧 `Err("E_ORIGIN")`、`Err("E_DEVICE_AUTH_REQUIRED")`，或带说明的
 * `E_NO_DEVICE_HUB: missing CLI pairing code`。编辑器靠错误码区分「来源不被信任」
 * 「需要本机授权」「hub 没起来」等不同情况，这里负责把错误码从消息里取出来透传。
 *
 * 历史 bug：以前把所有非 E_DEVICE_AUTH_REQUIRED 的错误一刀切压成 E_NO_DEVICE_HUB，
 * 于是来源校验失败（E_ORIGIN）也被显示成「无法连接 CLI，请检查本机服务或浏览器网络权限」，
 * 把排查方向引到网络权限上。透传真实码后编辑器才能给出对得上的提示。
 */
const CLI_ERROR_CODE = /\b(E_[A-Z][A-Z0-9_]*)\b/;

export const desktopCliErrorCode = (message: string): string =>
    CLI_ERROR_CODE.exec(message)?.[1] ?? 'E_NO_DEVICE_HUB';
