/*
 * 嵌入包对外的全部类型：宿主按地址 import 两个入口（gandi3.js、gandi3-player.js），拿不到源码里的类型，
 * 构建时从这个文件生成声明放进包里（tsconfig.embed-types.json → dist-embed/types/）。
 *
 * 这里只许 `import type`、只许相对路径：生成的声明原样保留引用，`@/` 别名在宿主那边解析不了。
 */
import type {GandiClientBridge} from '../client/mode';
import type {ReleasePlayer} from '../player/types';

export type {
    BackpackEntry,
    BackpackKind,
    BackpackUpload,
    GandiClientBridge,
    HostCloudBackpack,
    HostCloudSession,
    HostCollaboration,
    HostExport,
    HostExportFormat,
    HostPanel,
    HostPanelContext,
    HostPanelKind,
    HostProjectLoadState,
    LeaveGuardDocument
} from '../client/mode';
export type {PlayerEvent, ReleaseControls, ReleaseEvents, ReleasePlayer} from '../player/types';

export interface MountEditorOptions {
    /** 包里静态文件所在的目录；不给就是这个脚本所在的目录。 */
    assetBase?: string;
}

export interface MountedEditor {
    /** 编辑器用的那台 scratch-vm。宿主要读写运行时（虚拟按键、截图、扩展通知）就用它。 */
    vm: unknown;
    /** 舞台截图（data URL），扩展另加的画布一起合成，规则同 PlayerHandle.screenshot。 */
    screenshot: (width: number, height: number, format?: 'png' | 'jpeg') => string | null;
    /** 同上，等到下一帧动画回调里再拍，见 PlayerHandle.screenshotAsync。 */
    screenshotAsync: (width: number, height: number, format?: 'png' | 'jpeg') => Promise<string | null>;
}

export interface MountPlayerOptions {
    /** 包里静态文件所在的目录；不给就是这个脚本所在的目录。 */
    assetBase?: string;
    /** 作品里没带的素材从哪里取（`<assetHost>/<md5>.<ext>`）。 */
    assetHost?: string;
    /** 官方扩展服务的地址，同编辑器的 extensionServiceURLs；不给就用构建时的配置。 */
    extensionServiceURLs?: string[];
    /** 扩展问宿主要的东西（用户资料、作品编号之类），同编辑器的 extensionApi。 */
    extensionApi?: GandiClientBridge['extensionApi'];
    extensionServices?: GandiClientBridge['extensionServices'];
    extensionHosts?: GandiClientBridge['extensionHosts'];
    onExtensionContextChanged?: GandiClientBridge['onExtensionContextChanged'];
}

export interface MountReleaseOptions extends MountPlayerOptions {
    /** 只传即将加载的非官方扩展清单。拒绝或抛错会中止本次加载。 */
    confirmExtensions?: (entries: Array<{id: string; url?: string}>) => Promise<boolean>;
    /** 仅用于已由宿主确认的发布版本。两项均取自可信发布记录，缺省只接受普通作品。 */
    trustedRelease?: {projectSha256: string; programDigest: string};
}

/** gandi3.js 的导出。 */
export interface EditorModule {
    /** 当前嵌入包支持按宿主作品找回协作房间。 */
    supportsHostRooms?: boolean;
    supportsTeamUpgrade?: boolean;
    /**
     * 把编辑器挂进 el（宿主负责给它尺寸，编辑器铺满它）。一个文档只能挂一次；
     * 要换作品走 host.onProjectReceived，要卸掉就整页刷新。
     */
    mountEditor: (el: HTMLElement, host: GandiClientBridge, options?: MountEditorOptions) => Promise<MountedEditor>;
}

/** gandi3-player.js 的导出。 */
export interface PlayerModule {
    createPlaybackBridge: typeof import('../player/playbackBridge').createPlaybackBridge;
    /** 把播放器挂进 el。公开播放器始终在独立 Worker 中运行，页面拿不到 VM 引用。 */
    mountPlayer: (el: HTMLElement, options?: MountPlayerOptions) => Promise<ReleasePlayer>;
}
