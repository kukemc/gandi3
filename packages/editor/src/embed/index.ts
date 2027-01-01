/*
 * 嵌入入口：别的网站在自己的页面里挂 Gandi 3 编辑器。
 *
 *   const {mountEditor} = await import('https://站点/static/gandi3/gandi3.js');
 *   const {vm} = await mountEditor(document.getElementById('editor'), host);
 *
 * host 的形状就是 window.GandiEditorHost（client/mode.ts 的 GandiClientBridge）：保存、发布、
 * 装载作品、扩展要的用户信息都由宿主实现，编辑器里没有任何站点的业务。
 *
 * 这个文件只静态引 assetBase 和 prefsSync：静态文件的位置、云端的偏好都要在编辑器其余模块求值之前定下来，
 * 所以编辑器本体走下面那个动态 import。
 */
import {setAssetBase} from './assetBase';
import {showFatal} from '@/ui/fatalScreen';
import {startPreferencesSync, syncPreferencesEarly} from '@/client/prefsSync';
import {selectEntry, type GandiClientBridge} from '@/client/mode';

import type {MountEditorOptions, MountedEditor} from './types';

export type {GandiClientBridge} from '@/client/mode';
export type {MountEditorOptions, MountedEditor} from './types';

export const supportsHostRooms = true;
export const supportsTeamUpgrade = true;

/**
 * 把编辑器挂进 el（宿主负责给它尺寸，编辑器铺满它）。一个文档只能挂一次；
 * 要换作品走 host.onProjectReceived，要卸掉就整页刷新。
 */
export const mountEditor = async (el: HTMLElement, host: GandiClientBridge,
    options: MountEditorOptions = {}): Promise<MountedEditor> => {
    selectEntry('editor');
    // 不写成 new URL('./', import.meta.url)：Vite 会把它当成对一个资源的引用改写掉。
    setAssetBase(options.assetBase ?? import.meta.url.replace(/[?#].*$/, '').replace(/[^/]*$/, ''));
    (window as Window & {GandiEditorHost?: GandiClientBridge}).GandiEditorHost = host;
    // 云端的偏好要在编辑器模块读 localStorage 之前落回来，见 client/prefsSync.ts
    await syncPreferencesEarly(host);
    let mounted: MountedEditor;
    try {
        const {boot} = await import('../boot');
        mounted = await boot(el);
    } catch (error) {
        // 起不来（WebGL 被浏览器停了、文件没下载完……）：在宿主给的地方说清楚原因，再照常抛给宿主
        showFatal(error, el);
        throw error;
    }
    startPreferencesSync(host);
    return mounted;
};
