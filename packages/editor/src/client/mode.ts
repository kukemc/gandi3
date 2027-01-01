// 能力契约不表示权限；权限与实现由宿主负责。
export interface LeaveGuardDocument {
    isDirty: () => boolean;
    save: () => Promise<void>;
}

/** 宿主打开的一个云变量会话；值的格式、限流、重连都由宿主负责。 */
export type HostPanelKind = 'achievements' | 'leaderboard' | 'data';

/** 宿主画面板时知道的事：编辑器现在是深色还是浅色、什么语言。变了会先卸载再重新挂。 */
export interface HostPanelContext {
    theme: 'dark' | 'light';
    locale: string;
}

/** 往 el 里画面板（el 已经铺满面板），返回卸载函数；面板关掉、切走时调。 */
export type HostPanel = (el: HTMLElement, context: HostPanelContext) => () => void;

/** 云背包里能放的四种东西，格式和 Scratch / Gandi 2 的背包一样，几个编辑器之间互通。 */
export type BackpackKind = 'sprite' | 'costume' | 'sound' | 'script';

export interface BackpackEntry {
    /** 宿主那边的 id，原样当字符串用（CCW 的 id 是 19 位数字，转成 number 会丢精度）。 */
    id: string;
    kind: BackpackKind | 'folder';
    name: string;
    /** 内容的地址：角色是 .sprite3，造型是图片，声音是音频，脚本是积木 JSON。文件夹没有。 */
    body: string | null;
    /** 缩略图地址。 */
    thumbnail: string | null;
    /** 字节数；不知道就是 null。 */
    size: number | null;
    /** 放进来的时间（毫秒）；不知道就是 null。 */
    createdAt: number | null;
}

/** 存进背包的一件东西。 */
export interface BackpackUpload {
    kind: BackpackKind;
    name: string;
    /** 造型、声音是原文件的类型（image/svg+xml、audio/wav…），角色是 application/zip，脚本是 application/json。 */
    mime: string;
    body: Blob;
    /** PNG 缩略图。 */
    thumbnail: Blob;
}

/**
 * 云背包：东西存在宿主的服务器上，跟着账号走。编辑器只管界面和拖放，存取由宿主做。
 * 文件夹用 id 认，null 是最外层。
 */
export interface HostCloudBackpack {
    /** 当前账号；null 表示没登录（面板只显示一个登录按钮）。 */
    account: () => Promise<{name: string} | null>;
    signIn: () => Promise<void>;
    onAccountChanged?: (handler: () => void) => () => void;
    /** 一个文件夹里的东西（文件夹排在前面）。给了 kind 或 name 时在整个背包里找，不分文件夹。 */
    list: (query: {folder: string | null; kind?: BackpackKind; name?: string; page: number; perPage: number}) =>
        Promise<{entries: BackpackEntry[]; total: number}>;
    /** 一个文件夹下面的文件夹，「移动到…」用。 */
    folders: (parent: string | null) => Promise<BackpackEntry[]>;
    quota: () => Promise<{used: number; total: number} | null>;
    rename: (id: string, name: string) => Promise<void>;
    remove: (ids: string[]) => Promise<void>;
    move: (ids: string[], folder: string | null) => Promise<void>;
    add: (items: BackpackUpload[], folder: string | null) => Promise<void>;
    /** 在 parent 里建一个空文件夹。不给就不露「新建文件夹」。 */
    createFolder?: (name: string, parent: string | null) => Promise<void>;
    /** 宿主自己的云背包管理页，面板底部给一个去那里的链接。只认 http(s)。 */
    manageUrl?: string;
}

export interface HostCloudSession {
    create: (name: string, value: unknown) => void;
    set: (name: string, value: unknown) => void;
    rename: (oldName: string, newName: string) => void;
    remove: (name: string) => void;
    close: () => void;
}

/**
 * 宿主管理协作账号时提供：编辑器不显示自己的登录，改用宿主的账号；开不开得了协作也由宿主说了算。
 */
export interface HostCollaboration {
    /** 宿主当前账号；null 表示宿主还没登录。 */
    account: () => Promise<{name: string; avatar: string} | null>;
    /** 让宿主打开它自己的登录界面。 */
    signIn: () => Promise<void>;
    /** 用宿主账号换一个协作会话（宿主去问协作服务，编辑器拿不到宿主凭证）。 */
    session: () => Promise<{token: string; profile: {uid: string; name: string; avatar: string}}>;
    /** 按当前作品查找房间。只有用户确认开启后才传 true，失败时保留绑定供重试。 */
    resolveRoom?: (create: boolean) => Promise<{
        roomId: string;
        expectedGeneration?: number;
        session: Awaited<ReturnType<HostCollaboration['session']>>;
    } | null>;
    /** 已初始化的云端房间可直接打开，不要求宿主先下载一份旧作品。 */
    onRoomReceived?: (handler: () => Promise<void>) => () => void;
    /** 由宿主统一管理的团队作品不支持单独删除房间。 */
    managedTeam?: boolean;
    /** 宿主专用的邀请页，不装载或写回作者的原作品。 */
    invitation?: string;
    /** 关闭协作前先把最近的协作内容存回宿主，失败时保留房间。 */
    beforeRoomClose?: () => Promise<void>;
    /** 当前作品能不能开启协作；不能时给一句原因和一个宿主动作（比如先切换为在线作品）。 */
    startGate: () => Promise<{ok: true} | {ok: false; reason: string; action?: {label: string}}>;
    /** 执行 startGate 给出的动作。 */
    runGateAction?: () => Promise<void>;
    /** 协作开启后通知宿主（宿主据此锁定作品的编辑器选择等）。 */
    onRoomCreated?: (roomId: string) => void;
    /** 宿主账号变了。 */
    onAccountChanged?: (handler: () => void) => () => void;
}

/** 宿主的导出能力；设置的形状见 client/exportSettings。 */
export interface HostExportFormat {
    value: string;
    label: string;
    /** 一句话说明，显示在格式卡片上。 */
    hint: string;
    /** 选了这个格式才出现的设置页，如 'desktop' / 'android'。 */
    pages?: string[];
    /** 这台电脑现在打不了这个格式时的原因（比如缺编译工具）；给了就置灰并显示原因。 */
    unavailable?: string;
}

export interface HostBuildPlanStep {
    step: string;
    label: string;
    weight?: number;
}

export interface HostBuildEvent {
    /** 整个构建的步骤清单（通常在开始时发一次）。 */
    plan?: HostBuildPlanStep[];
    /** 当前正在推进的步骤 id。 */
    step?: string;
    /** 步骤显示名（可选，覆盖 plan 里的 label）。 */
    label?: string;
    completed?: number;
    total?: number;
    done?: boolean;
    /** 终端日志一行。 */
    log?: string;
    level?: 'info' | 'warn' | 'error';
}

export interface HostExport {
    formats: HostExportFormat[];
    unsupported: string[];
    /** 宿主希望直接隐藏的设置点路径（例如独立客户端隐藏 'includeCCWAPI'）。 */
    hidden?: string[];
    /** 两种开场动画的预览图（宿主随打包器带的真实截图）；不给就画一个色块。 */
    introPreviews?: {classic?: string; unity?: string};
    settings?: {
        load: () => Promise<unknown | null>;
        save: (value: unknown) => Promise<void>;
    };
    run: (data: {
        title: string;
        sb3: ArrayBuffer;
        cover: string | null;
        settings: unknown;
        onProgress: (stage: string, progress?: number) => void;
        onEvent?: (event: HostBuildEvent) => void;
        signal: AbortSignal;
    }) => Promise<{canceled: boolean}>;
}

/** 宿主那边存着的一个版本（云端版本）。 */
export interface HostCloudVersion {
    id: string;
    /** 毫秒 */
    at: number;
    /** 存的时候写的说明 */
    desc: string;
    /** 自动存的（定期上传）还是手动的 */
    auto: boolean;
    /** 谁存的（协作作品） */
    author?: {name: string; avatar?: string};
}

/** 作品发布过的一个版本。 */
export interface HostRelease {
    id: string;
    at: number;
    /** 版本号（v1.2） */
    version: string;
    /** 发布说明，纯文本 */
    notes?: string;
}

/**
 * 版本历史里宿主那两类：云端版本、发布记录。编辑器管本机版本、预览、还原；宿主只管存取。
 * 作品还没有存进宿主（没有文档）时 available() 返回 false，界面上这两类就不出现。
 */
export interface HostHistory {
    available: () => boolean;
    /** 新的在前；page 从 1 起 */
    listCloud: (page: number) => Promise<{items: HostCloudVersion[]; total: number}>;
    /** 存一个云端版本：一份完整的 .sb3 */
    saveCloud: (data: {sb3: ArrayBuffer; desc: string; auto: boolean; at: number}) => Promise<HostCloudVersion>;
    deleteCloud: (id: string) => Promise<void>;
    /** 取回一个云端版本的 .sb3 */
    loadCloud: (id: string) => Promise<ArrayBuffer>;
    listReleases?: (page: number) => Promise<{items: HostRelease[]; total: number}>;
    loadRelease?: (id: string) => Promise<ArrayBuffer>;
    /** 作品的文档变了（第一次存进宿主、换了作品）：云端那两类要重新拉 */
    onDocumentChanged?: (handler: () => void) => () => void;
}

/** 宿主替编辑器按账号存一份偏好。 */
export interface HostPreferences {
    /** 当前账号的 id，没登录是 null。偏好按它分开，换号时经 onAccountChanged 通知。 */
    account: () => string | null;
    /** 这个账号存过的那份原文；从没存过返回 null。读不到（断网等）就拒绝。 */
    load: () => Promise<string | null>;
    /** 整份覆盖写。 */
    save: (text: string) => Promise<void>;
    /** 账号变了（登录、退出、切号）。不给就只在打开编辑器时对一次。 */
    onAccountChanged?: (handler: () => void) => () => void;
}

export interface HostWindowControls {
    startDragging: () => void;
    toggleMaximize: () => void;
    minimize: () => void;
    close: () => void;
    isMaximized: () => Promise<boolean>;
    isAlwaysOnTop?: () => Promise<boolean>;
    setAlwaysOnTop?: (pinned: boolean) => Promise<void>;
    onMaximizedChanged: (handler: (maximized: boolean) => void) => () => void;
    platform?: 'windows' | 'macos' | 'linux';
}

export interface HostTearOffPlacement {
    screenX: number;
    screenY: number;
    width: number;
    height: number;
    alwaysOnTop: boolean;
    maximized: boolean;
}

export interface HostTearOffDragEnd {
    token: string;
    /** true 表示松手时已经实时合并在主窗口内；false 表示保持为独立窗口。 */
    merged: boolean;
    /** 松手时窗口左上角相对主窗口客户区的 CSS 坐标、屏幕 CSS 坐标与当前宽高。 */
    relX: number;
    relY: number;
    screenX: number;
    screenY: number;
    width: number;
    height: number;
}

export interface HostTearOffWindow {
    /** 打开一个由宿主托管的无边框同源原生子窗口，返回其 token 与同源 Window。 */
    allocate: () => Promise<{token: string; win: Window}>;
    /** 在当前光标位置立即显示独立窗口，并不中断当前按住的鼠标左键继续拖拽。 */
    showAndDrag: (params: {
        token: string;
        title: string;
        width: number;
        height: number;
        grabX: number;
        grabY: number;
        alwaysOnTop: boolean;
    }) => Promise<void>;
    /** 在指定屏幕位置显示独立窗口（自带多屏可见性检测，原屏不可用时自动回退主屏）。 */
    showAt: (params: {
        token: string;
        title: string;
        screenX: number;
        screenY: number;
        width: number;
        height: number;
        alwaysOnTop: boolean;
        maximized: boolean;
    }) => Promise<HostTearOffPlacement>;
    /** 刷新前将活跃独立子窗口登记为占位窗（保留在屏幕上显示加载动画），其余空闲窗口销毁。 */
    markReloading: (entries: Array<[string, string]>) => Promise<void>;
    /** 刷新后新页面加载完毕：把新窗口精确摆到旧占位窗原位并显示，同一瞬间销毁旧占位窗。 */
    swapIntoReloading: (params: {windowId: string; newToken: string; title: string}) => Promise<HostTearOffPlacement | null>;
    /** 清理未被接管的刷新占位窗口。 */
    cleanupReloading: () => Promise<void>;
    /** 销毁当前编辑器窗口名下的全部独立子窗口。 */
    destroyAll: () => Promise<void>;
    /** 从独立窗口标题栏按下开始拖拽，持续跟踪跨屏移动与实时拖回主窗口。 */
    beginDrag: (params: {token: string; grabX: number; grabY: number}) => Promise<void>;
    /** 从独立窗口四边或四角按下触发 Windows 原生缩放。 */
    beginResize: (token: string, edge: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw') => Promise<void>;
    /** 最小化独立窗口。 */
    minimize: (token: string) => Promise<void>;
    /** 切换独立窗口最大化/还原，返回切换后是否处于最大化。 */
    toggleMaximize: (token: string) => Promise<boolean>;
    /** 切换独立窗口在当前所在显示器上的原生全屏。 */
    setFullscreen: (token: string, fullscreen: boolean) => Promise<void>;
    /** 切换独立窗口是否始终置顶。 */
    setAlwaysOnTop: (token: string, alwaysOnTop: boolean) => Promise<void>;
    /** 同步客户端多窗口自动合并策略（是否自动合并、置顶窗口是否跳过合并）。 */
    setMergePolicy?: (params: {autoMerge: boolean; noMergeWhenPinned: boolean}) => Promise<void>;
    /** 隐藏独立窗口以便后续零延迟复用。 */
    hide: (token: string) => Promise<void>;
    /** 销毁独立窗口。 */
    destroy: (token: string) => Promise<void>;
    /** 拖动进入主窗口内部时立即触发，无需松手即切换回主窗口悬浮窗。 */
    onLiveMerge: (handler: (payload: {token: string; relX: number; relY: number; width: number; height: number}) => void) => () => void;
    /** 已实时切回主窗口但左键仍按住时，随光标持续更新悬浮窗相对主窗口客户区坐标。 */
    onLiveMove: (handler: (payload: {token: string; relX: number; relY: number}) => void) => () => void;
    /** 已切回主窗口且左键仍按住时再次拖出主窗口边界，立即切回独立窗口。 */
    onLiveDetach: (handler: (payload: {token: string}) => void) => () => void;
    onDragEnd: (handler: (payload: HostTearOffDragEnd) => void) => () => void;
    onCloseRequest: (handler: (payload: {token: string}) => void) => () => void;
    onResized: (handler: (payload: {token: string; width: number; height: number}) => void) => () => void;
    onMaximizedChanged: (handler: (payload: {token: string; maximized: boolean}) => void) => () => void;
    onFullscreenChanged: (handler: (payload: {token: string; fullscreen: boolean}) => void) => () => void;
    /** 在操作系统顶层显示跨窗口透明拖拽幽灵（离开任意窗口后仍跟随鼠标显示积木/造型）。 */
    showDragGhost?: (params: {
        rgba: Uint8Array;
        width: number;
        height: number;
        grabX: number;
        grabY: number;
    }) => Promise<void>;
    /** 隐藏跨窗口透明拖拽幽灵。 */
    hideDragGhost?: () => Promise<void>;
    /** 当拖拽幽灵激活期间鼠标左键在窗口外松开时触发，便于前端清理未完成的拖拽手势。 */
    onDragGhostRelease?: (handler: (payload: {physX: number; physY: number}) => void) => () => void;
    /** 跨多个独立编辑器窗口发送拖放数据（积木 XML 或画板组件 JSON）。 */
    sendCrossEditorDrop?: (params: {
        dropId?: string;
        kind: 'blocks' | 'paint';
        payload: string;
        screenX: number;
        screenY: number;
    }) => Promise<void>;
    /** 监听来自其他编辑器窗口的跨编辑器拖放数据。 */
    onCrossEditorDrop?: (handler: (payload: {
        sourceLabel: string;
        dropId: string;
        kind: 'blocks' | 'paint';
        payload: string;
        screenX: number;
        screenY: number;
    }) => void) => () => void;
    /** 向源编辑器回传跨编辑器拖放结果（例如拖入目标编辑器积木栏时通知源端删除原积木）。 */
    ackCrossEditorDrop?: (params: {
        targetLabel: string;
        dropId: string;
        action: 'delete';
    }) => Promise<void>;
    /** 监听目标编辑器回传的跨编辑器拖放结果。 */
    onCrossEditorDropAck?: (handler: (payload: {
        dropId: string;
        action: 'delete';
    }) => void) => () => void;
}

export interface HostDesktopCliConnection {
    editorId: string;
    wsEndpoint: string;
    pairingToken: string;
    grant: {persistent: true; capabilities: Array<'project' | 'extensions' | 'network'>};
    capabilities: Array<'project' | 'extensions' | 'network'>;
}

export interface HostDesktopCliShimStatus {
    installed: boolean;
    command: string;
    binDir: string;
    onPath: boolean;
    nodeAvailable: boolean;
}

export interface HostDesktopCollabLaunch {
    roomId: string;
    role: 'owner' | 'collaborator';
    roomName?: string;
    autoClose?: boolean;
}

/** 协作里的一个人：协作服务按登录身份给出的资料。 */
export interface HostCollabUser {
    uid: string;
    name: string;
    /** 协作服务给的头像地址，可能为空串 */
    avatar: string;
}

/**
 * 协作账号资料由宿主决定（接入其他社区的协作时换成那边的账号体系）。
 * 不提供时直接用协作服务给的名字和头像。
 */
export interface HostCollabIdentity {
    /**
     * 按 uid 给出要显示的名字 / 头像；返回 null 或不填某项就沿用协作服务的。
     * 同一个 uid 编辑器只问一次（结果缓存），头像只接受 http(s) / data:image / blob: 地址。
     */
    resolveUser?: (user: HostCollabUser) => {name?: string; avatar?: string} | null
        | Promise<{name?: string; avatar?: string} | null>;
    /** 宿主账号资料变了（换头像、改昵称、切换账号体系）时通知编辑器清缓存重新问；返回取消订阅。 */
    onChanged?: (handler: () => void) => () => void;
}

export interface HostDesktopCollabAuth {
    /** 打开项目管理器进行登录（桌面端账号登录统一收口在项目列表）。 */
    openSignIn: () => Promise<void> | void;
    /** 当编辑器检测到令牌过期（401）时通知宿主清理共享登录态。 */
    clearSession?: () => Promise<void> | void;
    /** 读取并消费当前窗口启动时附带的协作房间信息（重新打开协作作品时立刻拉取云端最新内容）。 */
    consumeLaunchRoom?: () => HostDesktopCollabLaunch | null;
    /** 订阅宿主随后切入的协作房间（例如在同一窗口加载已绑定协作的本地 .sb3）。 */
    onLaunchRoom?: (handler: (launch: HostDesktopCollabLaunch) => void) => () => void;
    /**
     * 告诉宿主启动时的协作房间进没进去。打开已绑定协作的作品时宿主不先载入本地副本，
     * 进不去（离线、未登录、协作已关闭）时由宿主改为载入本地副本。
     */
    settleLaunchRoom?: (joined: boolean) => Promise<void>;
    /** 开启协作前确保当前作品已绑定并保存到一个本地 .sb3 文件。 */
    ensureLocalFile?: (title: string) => Promise<void>;
    /** 开启协作后将本地 .sb3 与云端协作房间绑定。 */
    onRoomBound?: (info: {roomId: string; role: 'owner' | 'collaborator'; roomName: string}) => Promise<void> | void;
    /** 将当前编辑器中的云端最新内容立即同步写回本地 .sb3 文件。 */
    syncLocalNow?: () => Promise<void>;
    /** 所有者关闭协作并删除云端数据后解除本地项目的协作绑定。 */
    onRoomClosed?: (roomId: string) => Promise<void> | void;
    /** 检测到协作作品已被所有者关闭或删除时，在项目列表中标记为已删除。 */
    onRoomDeleted?: (roomId: string) => Promise<void> | void;
}

export interface HostDesktopCli {
    /** 桌面版内置 CLI，不需要用户手动 npm install -g。 */
    bundled: boolean;
    /** 连接本机 CLI hub（仅在用户确认授权或已记住授权后调用）。 */
    connect: (data: {editorId: string; title: string; previous?: string; prompt?: boolean}) => Promise<HostDesktopCliConnection>;
    /** 查询桌面版是否已记住对本机 CLI 的授权。 */
    status: () => Promise<{authorized: boolean; capabilities: Array<'project' | 'extensions' | 'network'>}>;
    /** 撤销桌面端与本机 CLI 的授权。 */
    revoke: () => Promise<void>;
    /** 当终端运行 `gandi up` 等待连接时通知编辑器主动弹窗询问。 */
    onUpRequest?: (handler: (req: {requestId: string; since?: number}) => void) => () => void;
    /** 用户拒绝某次 `gandi up` 请求后记录，避免同一次等待重复弹窗。 */
    dismissUpRequest?: (requestId: string) => void;
    /** 查询内置 CLI 命令行垫片是否已注册到系统 PATH。 */
    shimStatus?: () => Promise<HostDesktopCliShimStatus>;
    /** 注册或修复 `gandi` 命令行垫片到用户 PATH。 */
    ensureShim?: () => Promise<HostDesktopCliShimStatus>;
}

/**
 * 桌面版自动更新的状态。状态只在桌面端原生那边有一份，所有窗口看到的都一样（见 packages/desktop/src-tauri/src/updater.rs）。
 *  - disabled：这个构建没配更新服务；
 *  - latest：查过了，已是最新；available：有新版本；ready：安装包已下好并校验过；installing：正在关窗口准备安装。
 */
export interface HostDesktopUpdateState {
    phase: 'disabled' | 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';
    currentVersion: string;
    channel: 'stable' | 'beta';
    autoCheck: boolean;
    skippedVersion: string | null;
    /** 上次检查的时间（毫秒时间戳） */
    lastChecked: number | null;
    latest: {
        version: string;
        /** Markdown */
        changelog: string;
        publishedAt: string | null;
        /** 当前版本太旧、必须更新才能继续用 */
        forced: boolean;
        fileName: string | null;
        size: number | null;
        url: string | null;
    } | null;
    progress: {downloaded: number; total: number | null} | null;
    error: string | null;
    /** 这个系统上能自己下载安装；不能的话界面给「去下载」 */
    canInstall: boolean;
}

export interface HostDesktopUpdate {
    getState: () => Promise<HostDesktopUpdateState>;
    onState: (handler: (state: HostDesktopUpdateState) => void) => () => void;
    /** 用户手动检查（忽略「跳过此版本」） */
    check: () => Promise<HostDesktopUpdateState>;
    download: () => Promise<HostDesktopUpdateState>;
    cancel: () => void;
    /** 关掉所有窗口后安装；有没保存的作品会先问 */
    install: () => Promise<void>;
    skip: (version: string) => Promise<void>;
    setAutoCheck: (on: boolean) => void;
    setChannel: (channel: 'stable' | 'beta') => Promise<HostDesktopUpdateState>;
    /** 后台定时检查发现了新版本（只发给一个窗口，强制更新时发给所有窗口） */
    onAvailable?: (handler: (state: HostDesktopUpdateState) => void) => () => void;
}

/** 宿主准备作品的阶段；failed 的 message 是给人看的一句话。 */
export type HostProjectLoadState =
    | {state: 'preparing'; title?: string}
    | {state: 'failed'; message: string};

export interface GandiClientBridge {
    /*
     * 作品里没带、只记了 md5 的素材从哪里取（`<assetHost>/<md5>.<ext>`）。不给就用构建时的
     * VITE_GANDI_ASSET_HOST，那个也没有就只问 Scratch 官方的素材站。编辑器启动时读一次。
     */
    assetHost?: string;
    /*
     * 下面三项和 assetHost 一样是「这个部署连哪里」，规则见 config/site.ts：宿主给了用宿主的，
     * 没给用构建时的 VITE_GANDI_*，都没有就是没有这项功能。编辑器启动时读一次。
     *  - extensionServiceURLs：官方扩展服务（一个注册一批扩展的脚本包）的地址；
     *  - extensionMarketplace：社区扩展集市，lookup / page 是带 `{id}` 的地址模板；
     *  - extensionDocsURL：扩展库「文档中心」链接；
     *  - modelBase：位图编辑器「智能识别」的模型目录，文件见 scripts/fetch-models.mjs。
     */
    extensionServiceURLs?: string[];
    extensionMarketplace?: {lookup: string; page?: string};
    extensionDocsURL?: string;
    modelBase?: string;
    /** 宿主提供的协作服务地址（优先级高于 VITE_COLLAB_URL，低于地址栏 ?collab= 与用户自定义）。 */
    collabUrl?: string;
    /** 宿主提供的协作邀请链接前缀（桌面端复制邀请链接时拼在该地址后）。 */
    collabInviteBase?: string;
    preparePublishDialog?: (data: {title: string}) => Promise<void>;
    /*
     * sb3 是完整的作品，宿主可以拿它存成作者自己的一份。真正公开的那份先过一遍 forPlayers：
     * 去掉位图造型的图层（隐藏的图层别人看不到，文件也小），画面不变。
     */
    openPublishDialog?: (data: {title: string; sb3: ArrayBuffer; cover: string | null;
        forPlayers?: (sb3: ArrayBuffer) => Promise<ArrayBuffer>}) => Promise<{opened: boolean}>;
    /*
     * 导出成可独立运行的作品（网页、桌面程序、安卓应用…）。设置界面在编辑器里（跟着主题走），
     * 宿主只说它能做什么、怎么做：
     *  - formats：宿主能出的格式；
     *  - unsupported：宿主不支持的选项（设置里的点路径，如 'compiler.precompile'），界面置灰并提示仅支持 Gandi 2；
     *  - settings：设置按作品存哪里（不给就不记）；
     *  - run：用设置打包并交付，onProgress 报进度，signal 取消。
     */
    exportProject?: HostExport;
    // 文档绑定、权限与版本冲突由宿主处理；编辑器只交付本次保存的完整快照。
    // cover 是舞台截图（PNG data URL），宿主可用作文件列表缩略图，可为空。
    // auto：这次是定时自动保存（见 autoSaveInterval），宿主可以不弹登录之类的界面、失败不打扰人。
    // 存不了时拒绝。错误上带 `handled: true` 表示宿主已经跟用户说过了（比如弹了登录框），编辑器不再提示一遍。
    saveDocument?: (data: {title: string; bytes: ArrayBuffer; operationId: string; cover?: string | null;
        auto?: boolean}) => Promise<{revision: string}>;
    // 「文件 → 新作品」交给宿主：宿主的一份文档对应编辑器里的一个作品，原地清空的话下一次保存会写进原来那份。
    // 宿主自己开一份新文档（比如跳到新建页）。不填就在编辑器里清空。
    newProject?: () => void;
    // 有改动时每隔几秒自动存一次（调 saveDocument，auto 为 true）。不给就不自动存。
    autoSaveInterval?: number;
    // 宿主必须等待接收回调完成后才认为文档已装载；拒绝表示装载失败。
    onProjectReceived?: (handler: (file: File) => Promise<void> | void) => () => void;
    /*
     * 宿主要交一份作品过来时，编辑器从第一帧起就盖着加载界面，而不是先露出一个空作品再等。
     * 宿主给出的是「这次有没有作品要载入」和准备阶段的状态：
     *  - expectsProject：这个页面打开就会收到一份作品（打开已有作品时为 true，新建空作品为 false）。
     *    它要在编辑器渲染之前就能读到，所以是同步的。
     *  - onProjectLoadState：宿主准备作品（下载、解码…）期间的状态；'failed' 带一句原因，
     *    编辑器把它显示在加载界面上，不在页面角落另放一行字。
     * 两项都可以不给；不给就和以前一样，直接进入编辑器。
     */
    expectsProject?: boolean;
    onProjectLoadState?: (handler: (state: HostProjectLoadState) => void) => () => void;
    // 宿主管理的插件：只给源码，编辑器按 Gandi 3 插件格式装；装不上的跳过，不影响其它。
    // 返回的取消函数在宿主那边列表变了时由编辑器调用。
    getHostPlugins?: () => Promise<Array<{id: string; name?: string; code: string}>>;
    onHostPluginsChanged?: (handler: () => void) => () => void;
    // 扩展问宿主要的东西（用户资料、作品编号之类）：宿主给哪个名字就用哪个，其余照编辑器默认。
    // 编辑器给 VM 用的那几个（扩展地址、宿主舞台、VM 本身）不能被替换。
    extensionApi?: Record<string, (...args: unknown[]) => unknown>;
    // 宿主那边的账号或作品变了（登录、切号、作品载入）时通知；编辑器让扩展重新读用户和作品信息。
    onExtensionContextChanged?: (handler: () => void) => () => void;
    // 扩展按自己的 id 到 getOnlineExtensionsConfig() 里取服务（如 {api: {...}}）。宿主可以按扩展 id 补这些段，
    // 扩展脚本从哪里加载（fileSrc）不由宿主改；服务地址走下面的 extensionHosts。
    extensionServices?: () => Record<string, unknown>;
    // 扩展连的云服务地址（getOnlineExtensionsConfig().hosts），宿主决定给哪些；值只能是 http(s)/ws(s) 地址。
    extensionHosts?: () => Record<string, string>;
    // 作品里有云变量时编辑器来要会话；宿主按自己的规则决定给不给（返回 null 就是不给）。
    cloudVariables?: {
        connect: (handlers: {onUpdate: (name: string, value: unknown) => void}) =>
            Promise<HostCloudSession | null> | HostCloudSession | null;
    };
    collaboration?: HostCollaboration;
    // 成就、排行榜、数据管理这几个应用面板要用站点自己的账号和后端，编辑器只给一块地方，由宿主往里画。
    // 给了哪个就用哪个，没给的照旧显示「不可用」。
    hostPanels?: Partial<Record<HostPanelKind, HostPanel>>;
    // 云背包：给了就用宿主的（跟着账号走），没给就是存在这台机器上的本地背包。
    cloudBackpack?: HostCloudBackpack;
    // 编辑器偏好（设置、主题、插件、键位等）跟着账号存在宿主那里，换台电脑也是同一套。不给就只存在这台机器上。
    // 内容是编辑器自己的一段 JSON 文本，宿主原样存取，不用懂。见 client/prefsSync.ts。
    preferences?: HostPreferences;
    // 版本历史里的云端版本和发布记录。不给就只有本机版本。见 history/。
    history?: HostHistory;
    // 填 false 时编辑器不露协作的入口（顶栏的协作按钮、在线的人、评论）。不填就是有。
    offerCollaboration?: boolean;
    // 作品只开放查看源码（社区站「仅查看源码」）：能看、能运行，但存到电脑、导出（作品、角色、场景、素材、
    // 代码文件）、打包、放进本地背包、连本机 CLI 都关掉。见 client/sourcePolicy.ts。
    sourceReadOnly?: boolean;
    // 编辑器把「拍当前作品快照」交给宿主，宿主需要时自己调（比如把本地作品转存到别处）。返回取消函数。
    provideSnapshot?: (take: () => Promise<{title: string; bytes: ArrayBuffer; cover: string | null}>) => () => void;
    documentNamespace?: string;
    onTitleChanged?: (title: string) => void | Promise<unknown>;
    // 公告由宿主给（比如后台配置的）。给了就以它为准，不再读包里的 announcements.json；格式见 announcements/store.ts。
    // 返回的内容只当纯文本显示，链接只认 http(s)。
    announcements?: () => Promise<unknown> | unknown;
    // 编辑器告诉宿主有没有未保存的改动、怎么保存；询问方式与离开策略由宿主决定。
    installLeaveGuard?: (document: LeaveGuardDocument) => () => void;
    // 点击左上角品牌标返回首页；给了 goHome 就调它，否则跳 homeUrl（只认 http(s) 或以 / 开头的站内路径）。
    homeUrl?: string;
    goHome?: () => void;
    // 宿主新建作品时预填的初始作品名（例如桌面端项目管理器新建作品传入）。
    initialTitle?: string;
    // 无边框桌面窗口的控制条（拖动、最小化、最大化、关闭），直接融进顶栏替代系统标题栏。
    windowControls?: HostWindowControls;
    // 宿主里用不了的功能，按钮不画。'stagePictureInPicture'：舞台画中画（桌面 WebView 里那个浮窗不好用）。
    disabledFeatures?: Array<'stagePictureInPicture'>;
    // 桌面宿主原生打开本地 .sb3（记住磁盘路径，后续 Ctrl+S 直接覆写）。
    openDocument?: () => Promise<void>;
    // 编辑器在原地新建空作品后通知宿主清空当前绑定的磁盘路径。
    onDocumentReset?: () => void;
    // 桌面宿主原生另存文件（用于「保存到电脑」和各类导出，避开 WKWebView/WebKitGTK 的 <a download> 失效）。
    saveFile?: (data: {name: string; bytes: ArrayBuffer; mime?: string}) => Promise<boolean>;
    // 桌面宿主用系统默认浏览器打开外链。
    openExternal?: (url: string) => Promise<void> | void;
    // 桌面宿主内置 CLI 集成（检测 gandi up 主动弹窗、免安装使用 CLI）。
    desktopCli?: HostDesktopCli;
    // 桌面宿主统一管理的协作账号会话（登录在项目管理器中完成，编辑器窗口自动共享）。
    desktopCollabAuth?: HostDesktopCollabAuth;
    /** 协作账号资料（名字、头像）的来源，见 HostCollabIdentity。 */
    collabIdentity?: HostCollabIdentity;
    // 桌面版自动更新（检查、下载、安装）。不给就没有更新相关的界面。
    desktopUpdate?: HostDesktopUpdate;
    /** 清除当前 WebView2 页面麦克风拒绝状态，随后由编辑器重新请求权限。 */
    resetMicrophonePermission?: () => Promise<void>;
    // 桌面宿主原生独立子窗口（把悬浮窗拖出主窗口成为真正的系统窗口，拖回自动合并）。
    tearOffWindow?: HostTearOffWindow;
}

type HostWindow = Window & {GandiEditorHost?: GandiClientBridge};
// 发布播放器的桥只在当前挂载期间有效。编辑器和旧播放器持有完整 VM，不能混用同一个单例。
let playerBridge: GandiClientBridge | null = null;
let entry: 'editor' | 'player' | 'release' | undefined;

export const selectEntry = (next: NonNullable<typeof entry>): void => {
    if (entry && entry !== next) throw new Error('Switching Gandi entry points requires a new document');
    entry = next;
};

export const setPlayerBridge = (bridge: GandiClientBridge | null): void => {
    playerBridge = bridge;
};

export const clientBridge = (host: HostWindow = window as HostWindow): GandiClientBridge | null =>
    entry === 'release' ? playerBridge : host.GandiEditorHost || null;
