export type SettingsStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export interface SettingsImportResult {
    applied: number;
    removed: number;
}

export const applySettingsImport = (
    store: SettingsStorage,
    rawItems: unknown,
    isSyncedKey: (key: string) => boolean
): SettingsImportResult => {
    if (!rawItems || typeof rawItems !== 'object' || Array.isArray(rawItems)) {
        return {applied: 0, removed: 0};
    }
    const incoming = new Map<string, string>();
    for (const [key, value] of Object.entries(rawItems)) {
        if (isSyncedKey(key) && typeof value === 'string') {
            incoming.set(key, value);
        }
    }

    let applied = 0;
    for (const [key, value] of incoming) {
        try {
            store.setItem(key, value);
            applied++;
        } catch {
            continue;
        }
    }

    const stale: string[] = [];
    for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key && isSyncedKey(key) && !incoming.has(key)) {
            stale.push(key);
        }
    }
    let removed = 0;
    for (const key of stale) {
        try {
            store.removeItem(key);
            removed++;
        } catch {
            continue;
        }
    }
    return {applied, removed};
};
