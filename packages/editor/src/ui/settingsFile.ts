import {isSyncedKey} from '@/client/prefsSync';
import {t} from '@/i18n';
import {toast} from './toast';
import {importSyncedSettings} from './settingsFileModel';

/**
 * 把编辑器的偏好导出成一个文件、再导回来（#790）：换电脑、把自己的设置发给别人。
 *
 * 带哪些键和「跟着账号走」那一份是同一张名单（client/prefsSync.ts 的 isSyncedKey）：设置、主题、
 * 快捷键、插件、顶栏、积木栏、布局……只放用户的选择，跟这台机器有关的不带。
 * 导入后要刷新：这些存储在 import 时就把 localStorage 读进了缓存。
 */

interface SettingsFile {
    app: 'gandi3-settings';
    v: 1;
    exportedAt: string;
    items: Record<string, string>;
}

const storage = (): Storage | null => {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
};

export const exportSettingsFile = (): void => {
    const store = storage();
    if (!store) {
        toast.error(t('浏览器不允许读取本地设置'));
        return;
    }
    const items: Record<string, string> = {};
    for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key && isSyncedKey(key)) {
            const value = store.getItem(key);
            if (value !== null) {
                items[key] = value;
            }
        }
    }
    const doc: SettingsFile = {app: 'gandi3-settings', v: 1, exportedAt: new Date().toISOString(), items};
    const blob = new Blob([JSON.stringify(doc, null, 1)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gandi3-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** 选一个导出过的文件，覆盖本机的这些偏好，然后提示刷新。 */
export const importSettingsFile = (): void => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
            return;
        }
        let doc: Partial<SettingsFile>;
        try {
            doc = JSON.parse(await file.text()) as Partial<SettingsFile>;
        } catch {
            toast.error(t('这不是 Gandi 3 导出的设置文件'));
            return;
        }
        if (doc.app !== 'gandi3-settings' || !doc.items || typeof doc.items !== 'object') {
            toast.error(t('这不是 Gandi 3 导出的设置文件'));
            return;
        }
        const store = storage();
        if (!store) {
            toast.error(t('浏览器不允许读取本地设置'));
            return;
        }
        // Only keys in the synced-name list are touched; file-local and other
        // machine-specific keys stay on this device.
        const n = importSyncedSettings(store, doc.items, isSyncedKey);
        toast.success(t('已导入 {n} 项设置，刷新页面后生效', {n}));
    };
    input.click();
};
