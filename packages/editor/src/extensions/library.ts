import {useCallback, useEffect, useState} from 'react';
import {engine} from '@/vm/engine';
import {BUILTIN, ExtensionEntry, ExtensionTag, FROM_URL} from './catalogue';
import {loadExtensionServices} from './services';
import {marketplaceId, marketplaceURL} from './marketplace';
import {getScenesSnapshot} from '@/scenes/useScenes';
import {usesInterpolationBlocks} from '@/blocks/toolbox';
import {setProjectSetting} from '@/vm/projectSettings';
import {toast} from '@/ui/toast';
import {getLocale, t, tm} from '@/i18n';

/**
 * The whole extension library: what can be added, and what already has been.
 *
 * Beyond the built-ins, the VM keeps two registries of its own -- Gandi's
 * official extensions, fetched from an extension service, and any the user has
 * loaded from a URL.  Both describe themselves, so they need no catalogue entry
 * here; they are read out of the VM and shown alongside.
 *
 * The official ones come from an extension service: a JavaScript bundle the VM
 * loads as a script, which registers what it offers on window.  See
 * extensions/services for where that comes from.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * 扩展自带的译文里挑哪一份来读名字和简介。
 *
 * 跟界面语言走：先找一模一样的（`zh-tw`），再找同一种语言别的地区的（`pt-br` 界面
 * 读 `pt`），再退到英文、简体中文。以前这里写死了 `zh-cn`，英文界面里扩展库的卡片
 * 全是中文名 —— 扩展明明带着英文的那一份。键名大小写不一（`zh-CN` / `zh-cn`），
 * 一律不分大小写比。
 */
const wordsFor = (l10n: Record<string, Record<string, string>>): Record<string, string> => {
    const keys = Object.keys(l10n);
    const find = (test: (key: string) => boolean): string | undefined =>
        keys.find(key => test(key.toLowerCase()));
    const want = getLocale().toLowerCase();
    const lang = want.split('-')[0];
    const key = find(k => k === want) ??
        find(k => k === lang) ??
        find(k => k.split('-')[0] === lang) ??
        find(k => k === 'en') ??
        find(k => k === 'zh-cn');
    return key ? l10n[key] ?? {} : {};
};

/**
 * 扩展的署名表。
 *
 * 官方表里是 `collaboratorList: [{collaborator, collaboratorURL}]`，老一点的条目
 * 只有 `collaborator` 一个字符串（有的还另带一个 `collaboratorURL`）。两种都认，
 * 统一成 `{name, url}`；名字空的丢掉。
 */
const authorsOf = (info: Any): Array<{name: string; url?: string}> => {
    const list = Array.isArray(info?.collaboratorList) ? info.collaboratorList : null;
    const rows = list ?? (info?.collaborator ? [{collaborator: info.collaborator, collaboratorURL: info.collaboratorURL}] : []);
    return rows
        .map((row: Any) => ({
            name: String(row?.collaborator ?? '').trim(),
            url: typeof row?.collaboratorURL === 'string' && /^https?:\/\//i.test(row.collaboratorURL) ? row.collaboratorURL : undefined
        }))
        .filter((row: {name: string}) => row.name);
};

const fromVmRegistry = (
    registry: Record<string, Any> | undefined,
    fallbackTag: ExtensionTag
): ExtensionEntry[] => {
    if (!registry) {
        return [];
    }
    return Object.keys(registry).filter(key => registry[key]?.info).map(key => {
        const entry = registry[key] ?? {};
        const info = entry.info ?? {};
        // A remote extension names itself with message ids and ships its own
        // translations, so the card would otherwise read `foo.extensionName`.
        const words = entry.l10n ? wordsFor(entry.l10n) : {};
        const say = (value: Any): string =>
            (typeof value === 'string' ? (words[value] ?? value) : '');
        return {
            id: info.extensionId ?? key,
            name: say(info.name) || key,
            description: say(info.description),
            iconURL: info.iconURL ?? info.blockIconURI ?? FROM_URL.iconURL,
            insetIconURL: info.insetIconURL,
            collaborator: info.collaborator,
            collaborators: authorsOf(info),
            bluetoothRequired: info.bluetoothRequired,
            internetConnectionRequired: info.internetConnectionRequired,
            helpLink: info.helpLink,
            extensionURL: info.extensionURL ?? registry[key]?.url,
            // An extension files under the first tag it claims, which is how
            // the community's separate from Gandi's own.
            tag: (Array.isArray(info.tags) && info.tags.length > 0
                ? info.tags[0]
                : fallbackTag) as ExtensionTag,
            docURL: info.doc ? say(info.doc) : undefined,
            /*
             * `onlyVisibleOnShortcut` sits beside `info`, not inside it.
             *
             * That is where the VM puts it (`addOfficialExtensionInfo` spreads
             * whatever the bundle registered, minus the class), and where 2.0
             * reads it from -- `const {l10n, info, onlyVisibleOnShortcut} =
             * libs[id]`.  Looked for one level deeper it is always undefined,
             * which reads as "nothing is hidden".
             */
            hidden: !!entry.onlyVisibleOnShortcut
        } as ExtensionEntry;
    });
};

/**
 * Whether the extensions kept out of the shelf (`onlyVisibleOnShortcut`) should
 * be shown anyway.  A debugging switch: set `window.__GANDI_SHOW_HIDDEN_EXTENSIONS`
 * before the library opens.  `__XIGUA_SHORTCUT` is the name Gandi 2 used for the
 * same switch and is still honoured so the old trick keeps working.
 */
const showingHidden = (): boolean => {
    const flags = window as unknown as {__GANDI_SHOW_HIDDEN_EXTENSIONS?: boolean; __XIGUA_SHORTCUT?: boolean};
    return !!(flags.__GANDI_SHOW_HIDDEN_EXTENSIONS || flags.__XIGUA_SHORTCUT);
};

/**
 * Tell the VM where to look for official extensions.  Safe to call more than
 * once; the fetch happens once.
 *
 * The URL and the fetching live in extensions/services, because opening a
 * project needs them too and needs them earlier than this.
 */
export const initExtensionServices = (): Promise<void> =>
    loadExtensionServices(engine.vm.extensionManager);

export interface LibraryState {
    entries: ExtensionEntry[];
    loaded: Set<string>;
}

export interface Library extends LibraryState {
    refresh: () => void;
}

/**
 * 插值不是扩展，是引擎自带的一类积木，「装没装」就是作品设置里「动画插值」开没开，
 * 或者作品里已经用了它的积木（积木栏的类别在这两种情况下都留着，见 blocks/toolbox）。
 */
const INTERPOLATION_ID = 'interpolation';

const interpolationInstalled = (): boolean =>
    Boolean(engine.vm?.runtime?.interpolationEnabled) || usesInterpolationBlocks();

const read = (): LibraryState => {
    const manager = engine.vm.extensionManager;
    const official = fromVmRegistry(manager?._officialExtensionInfo, 'gandi');
    const custom = fromVmRegistry(manager?._customExtensionInfo, 'custom');
    // A built-in and an official one can share an id; the built-in wins,
    // because that is the one the VM will actually load by id.
    const seen = new Set(BUILTIN.map(e => e.id));
    const all = showingHidden();
    const extra = [...official, ...custom].filter(e => {
        if (seen.has(e.id)) {
            return false;
        }
        seen.add(e.id);
        /*
         * Hidden ones are dropped here, not further down.
         *
         * The category counts are computed from this list, and a 「实验性扩展
         * (5)」 that opens onto nothing would be worse than showing them.  The
         * VM keeps them either way -- it is only this shelf they are off.
         */
        return all || !e.hidden;
    });
    const loaded = new Set<string>(manager?._loadedExtensions?.keys?.() ?? []);
    if (interpolationInstalled()) {
        loaded.add(INTERPOLATION_ID);
    }
    return {
        entries: [...BUILTIN, ...extra, FROM_URL],
        loaded
    };
};

/** Non-React consumers (including the paired MCP editor) use the same catalogue as the UI. */
export const getExtensionLibraryState = async (): Promise<LibraryState> => {
    await initExtensionServices();
    return read();
};

/** The library, kept current as extensions arrive. */
export const useExtensionLibrary = (): Library => {
    const [state, setState] = useState<LibraryState>(() => ({
        entries: [...BUILTIN, FROM_URL],
        loaded: new Set<string>()
    }));

    const refresh = useCallback(() => setState(read()), []);

    useEffect(() => {
        // Official extensions arrive over the network, so the list fills in.
        Promise.resolve(initExtensionServices())
            .then(refresh)
            .catch(() => undefined);
        refresh();
        const runtime = engine.vm.runtime;
        runtime.on('EXTENSION_ADDED', refresh);
        runtime.on('EXTENSION_DELETED', refresh);
        runtime.on('EXTENSION_LIBRARY_UPDATED', refresh);
        runtime.on('INTERPOLATION_CHANGED', refresh);
        return () => {
            runtime.off('EXTENSION_ADDED', refresh);
            runtime.off('EXTENSION_DELETED', refresh);
            runtime.off('EXTENSION_LIBRARY_UPDATED', refresh);
            runtime.off('INTERPOLATION_CHANGED', refresh);
        };
    }, [refresh]);

    return {...state, refresh};
};

/** 场景扩展在多场景作品里卸不掉：场景管理本身靠它的积木栏分类和 hat。 */
export const SCENE_UNINSTALL_LOCKED = tm('有多个场景时不能卸载');

/** 作品里还有插值积木时不能卸：关掉设置类别也会留着，卸载就成了一个没有效果的动作。 */
export const INTERPOLATION_UNINSTALL_LOCKED = tm('作品中仍在使用插值积木');

/** 卸不掉的理由；能卸就是 null。 */
export const uninstallLockReason = (
    id: string,
    sceneCount: number = getScenesSnapshot().scenes.length
): string | null => {
    if (id === 'gandiScene' && sceneCount > 1) {
        return SCENE_UNINSTALL_LOCKED;
    }
    if (id === INTERPOLATION_ID && usesInterpolationBlocks()) {
        return INTERPOLATION_UNINSTALL_LOCKED;
    }
    return null;
};

export const canUninstall = (
    id: string,
    sceneCount: number = getScenesSnapshot().scenes.length
): boolean => uninstallLockReason(id, sceneCount) === null;

/**
 * Remove an extension from the project.
 *
 * VM 有积木还在用它时会抛，那是它拒绝的方式而不是这里的失败；拒绝的理由直接
 * 提示出来，返回 false。多场景时的场景扩展在 VM 那边同样会抛，这里先一步用
 * 自己的话说清楚。
 */
export const uninstall = (id: string): boolean => {
    const locked = uninstallLockReason(id);
    if (locked) {
        toast.error(t(locked));
        return false;
    }
    if (id === INTERPOLATION_ID) {
        setProjectSetting('interpolation', false);
        return true;
    }
    try {
        engine.vm.extensionManager.deleteExtensionById(id);
        return true;
    } catch (err) {
        toast.error((err as Error).message || t('卸载失败'));
        return false;
    }
};

/**
 * Add an extension.  Built-ins load by id; anything else loads by URL, which
 * is the same call -- the VM decides which it is.
 */
export const install = async (entry: ExtensionEntry, url?: string, options: {guard?: () => void; signal?: AbortSignal} = {}): Promise<void> => {
    options.guard?.();
    if (entry.id === INTERPOLATION_ID && !url) {
        // 打开设置，积木栏自己长出「插值」类别（ToolboxPanel 订阅了设置变化）
        setProjectSetting('interpolation', true);
        return;
    }
    let target = url || entry.extensionURL || entry.id;
    if (!target) {
        throw new Error(t('没有可加载的扩展地址'));
    }
    /*
     * 填的是集市页面的网址就翻成代码地址。
     *
     * 集市页面是一个网页，直接喂给 VM 只会拿回一篇 HTML。用户手里通常就是这个
     * 地址（从集市复制来的），所以先翻译。没配置集市时 marketplaceId 一律是 null。
     */
    const fromPage = marketplaceId(target);
    if (fromPage) {
        target = (await marketplaceURL(fromPage)) ?? target;
    }
    options.guard?.();
    return engine.vm.extensionManager.loadExtensionURL(target, false, options).catch(async (err: Error) => {
        options.guard?.();
        /*
         * 光凭一个 id 找不到，就去集市问问。
         *
         * 官方扩展服务只带一部分，集市上的社区扩展不在其中。部署配置了集市
         * 就去问一次（见 marketplace），没配置或查不到就把原来的错抛回去，那才是用户该看到的。
         */
        if (/^(?:https?:\/\/|data:)/i.test(target) || target.startsWith('/')) {
            throw err;
        }
        const found = await marketplaceURL(target);
        if (!found) {
            throw err;
        }
        target = found;
        options.guard?.();
        return engine.vm.extensionManager.loadExtensionURL(found, false, options);
    }).then(() => {
        options.guard?.();
        // The VM reports some failures by logging rather than rejecting, so
        // the only trustworthy answer to "did it load" is to ask afterwards.
        //
        /*
         * 用什么去问，取决于 target 是 id 还是网址。
         *
         * `isExtensionLoaded` 认的是**扩展自己声明的 id**（_loadedExtensions 的键）。
         * 从网址装的扩展，注册进去的是它在代码里写的那个 id —— 比如一个装在
         * .../foo.js 的扩展注册成 `WitCatHTML`，拿网址去问必然是 false。
         *
         * 于是每一个从网址装的扩展，装成功了也照样弹「没有加载成功」：积木栏里
         * 分类好好地在那儿，红字却说它失败了。VM 备了 `isExtensionURLLoaded`
         * 专门answer这一问，网址就走它。
         */
        const em = engine.vm.extensionManager;
        const ok = /^https?:\/\//i.test(target) || target.startsWith('/') ||
            target.startsWith('data:text/javascript;charset=utf-8,')
            ? (em.isExtensionURLLoaded?.(target) ?? em.isExtensionLoaded(target))
            : em.isExtensionLoaded(target);
        if (!ok) {
            throw new Error(t('{name} 加载失败', {name: t(entry.name)}));
        }
    });
};
