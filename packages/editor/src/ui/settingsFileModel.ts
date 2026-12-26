/** The subset of Storage used by settings import; kept small so it is easy to unit-test. */
export interface SettingsStorage {
    readonly length: number;
    key(index: number): string | null;
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

/**
 * Apply the synced entries from a settings file as a complete replacement of the
 * local synced settings. Files exported by an older/default device only contain
 * keys that existed in localStorage, so synced keys missing from the file must be
 * removed rather than left behind at their previous local values.
 *
 * Non-synced keys (device-local data, caches, session state) are never touched.
 */
export const importSyncedSettings = (
    store: SettingsStorage,
    items: Record<string, unknown>,
    isSyncedKey: (key: string) => boolean
): number => {
    const incoming = new Map<string, string>();
    for (const [key, value] of Object.entries(items)) {
        if (isSyncedKey(key) && typeof value === 'string') {
            incoming.set(key, value);
        }
    }

    const stale: string[] = [];
    for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key && isSyncedKey(key) && !incoming.has(key)) {
            stale.push(key);
        }
    }
    for (const key of stale) {
        store.removeItem(key);
    }

    let count = 0;
    for (const [key, value] of incoming) {
        try {
            store.setItem(key, value);
            count++;
        } catch {
            // One item that does not fit (for example, a full quota) should not
            // prevent the remaining settings from being imported.
        }
    }
    return count;
};
