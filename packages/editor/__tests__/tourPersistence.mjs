// GANDI-933: automatic onboarding appears only for a fresh user on a suitable screen.
// Run: node --test packages/editor/__tests__/tourPersistence.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = await build({
    entryPoints: [path.join(root, 'src/tour/open.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent'
});
const code = built.outputFiles[0].text;
const define = (obj, key, value) => Object.defineProperty(obj, key, {value, configurable: true, writable: true});

async function scenario(options, run) {
    const dom = new JSDOM('<!doctype html><body></body>', {url: 'http://localhost/' + (options.search ?? '')});
    const w = dom.window;
    const names = ['window', 'navigator', 'localStorage'];
    const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const size = (width, height) => {
        define(w, 'innerWidth', width);
        define(w, 'innerHeight', height);
    };
    size(options.width ?? 1600, options.height ?? 1000);
    define(w.navigator, 'webdriver', options.webdriver ?? false);
    for (const [key, value] of Object.entries(options.storage ?? {})) w.localStorage.setItem(key, value);

    // JSDOM 的脚本事件不是 isTrusted；把测试明确标记的用户事件转成可信事件。
    const wrappers = new Map();
    const add = w.addEventListener.bind(w);
    const remove = w.removeEventListener.bind(w);
    w.addEventListener = (type, listener, opts) => {
        if (!wrappers.has(listener)) {
            wrappers.set(listener, e => listener({isTrusted: !!e.userInput || e.isTrusted}));
        }
        add(type, wrappers.get(listener), opts);
    };
    w.removeEventListener = (type, listener, opts) => remove(type, wrappers.get(listener) ?? listener, opts);

    define(globalThis, 'window', w);
    define(globalThis, 'navigator', w.navigator);
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
            if (options.blockStorage) throw new Error('SecurityError');
            return w.localStorage;
        }
    });
    if (options.blockStorage) {
        Object.defineProperty(w, 'localStorage', {configurable: true, get() { throw new Error('SecurityError'); }});
    }
    if (options.blockWrites) {
        w.Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); };
    }

    const load = () => {
        const module = {exports: {}};
        new Function('module', 'exports', code)(module, module.exports);
        return module.exports;
    };
    const interact = (type, trusted = true) => {
        const e = new w.Event(type, {bubbles: true});
        e.userInput = trusted;
        w.dispatchEvent(e);
    };
    try {
        await run({w, load, size, interact});
    } finally {
        for (const [name, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
        w.close();
    }
}

test('first visit shows the tour and records it before the user closes it', async () => {
    await scenario({storage: {hostPreference: 'unrelated'}}, ({w, load}) => {
        const tour = load();
        tour.prepareTour();
        w.localStorage.setItem('gandi3.settings', '{}');
        w.localStorage.setItem('gandi3.layout', '{}');
        w.localStorage.setItem('gandi.projectTitle', 'Untitled');
        assert.equal(tour.shouldShowTour(), true, 'defaults written during this startup are not previous activity');
        assert.equal(tour.beginAutomaticTour(), true);
        assert.equal(w.localStorage.getItem('gandi3.tourSeen'), '1');
        assert.equal(tour.shouldShowTour(), false, 'remounting must not reopen the tour');
        assert.equal(load().shouldShowTour(), false, 'reloading without closing must not reopen the tour');
    });
});

test('previously seen tours and existing editor records suppress automatic opening', async () => {
    for (const key of ['gandi3.tourSeen', 'gandi3.settings', 'gandi3.layout', 'gandi3.layouts',
        'gandi3.theme', 'gandi.projectTitle', 'gandi3.plugin.example']) {
        await scenario({storage: {[key]: '1'}}, ({load}) => {
            const tour = load();
            tour.prepareTour();
            assert.equal(tour.shouldShowTour(), false, key);
        });
    }
});

test('dismissal is persisted even before the tour is displayed', async () => {
    await scenario({}, ({load}) => {
        const tour = load();
        tour.prepareTour();
        assert.equal(tour.markTourSeen(), true);
        assert.equal(tour.shouldShowTour(), false);
        assert.equal(load().shouldShowTour(), false);
    });
});

test('automatic opening requires a landscape viewport of at least 1024 by 600', async () => {
    for (const [width, height, expected] of [
        [719, 600, false], [1023, 768, false], [1280, 599, false],
        [1024, 1366, false], [1024, 600, true], [1920, 1080, true]
    ]) {
        await scenario({width, height}, ({load}) => {
            const tour = load();
            assert.equal(tour.shouldShowTour(), expected, width + 'x' + height);
        });
    }
    await scenario({}, ({load, size}) => {
        const tour = load();
        assert.equal(tour.shouldShowTour(), true);
        size(800, 600);
        assert.equal(tour.beginAutomaticTour(), false, 'viewport is checked again when the editor is ready');
    });
});

test('user interaction during loading cancels the tour, while synthetic events do not', async () => {
    for (const type of ['pointerdown', 'keydown', 'drop']) {
        await scenario({}, ({load, interact}) => {
            const tour = load();
            tour.prepareTour();
            interact(type, false);
            assert.equal(tour.shouldShowTour(), true);
            interact(type, true);
            assert.equal(tour.automaticTourInterrupted(), true);
            assert.equal(tour.beginAutomaticTour(), false);
            assert.equal(load().shouldShowTour(), false);
        });
    }
});

test('another tab displaying the tour cancels a pending automatic tour', async () => {
    await scenario({}, ({load}) => {
        const first = load();
        const second = load();
        first.prepareTour();
        second.prepareTour();
        assert.equal(first.beginAutomaticTour(), true);
        assert.equal(second.automaticTourInterrupted(), true);
        assert.equal(second.beginAutomaticTour(), false);
    });
});

test('unavailable storage does not throw or repeatedly open the tour', async () => {
    await scenario({blockStorage: true}, ({load}) => {
        const tour = load();
        assert.doesNotThrow(() => tour.prepareTour());
        assert.equal(tour.shouldShowTour(), false);
        assert.equal(tour.beginAutomaticTour(), false);
        assert.equal(tour.markTourSeen(), false);
    });
    await scenario({blockWrites: true}, ({load}) => {
        const tour = load();
        tour.prepareTour();
        assert.equal(tour.beginAutomaticTour(), false);
        assert.equal(tour.shouldShowTour(), false);
    });
});

test('manual opening and preview remain available on small screens and for returning users', async () => {
    await scenario({width: 600, height: 900, storage: {'gandi3.tourSeen': '1'}}, ({load}) => {
        const tour = load();
        let opened = 0;
        const off = tour.onOpenTour(() => { opened++; });
        tour.openTour();
        assert.equal(opened, 1);
        off();
        tour.openTour();
        assert.equal(opened, 1);
    });
    await scenario({search: '?tour', width: 600, height: 900, blockStorage: true}, ({load}) => {
        const tour = load();
        assert.equal(tour.shouldShowTour(), true);
        assert.equal(tour.isAutomaticTour(), false);
    });
    await scenario({webdriver: true}, ({load}) => {
        assert.equal(load().shouldShowTour(), false);
    });
});
