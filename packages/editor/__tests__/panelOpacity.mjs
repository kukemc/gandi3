// GANDI-914: persisted panel opacity changes backgrounds without fading panel content.
// Run: node --test packages/editor/__tests__/panelOpacity.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import postcss from 'postcss';
import {JSDOM} from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

async function bundle(options) {
    const result = await build({
        absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', write: false,
        logLevel: 'silent', alias: {'@': path.join(root, 'src')},
        loader: {'.css': 'empty', '.svg': 'empty', '.png': 'empty'},
        define: {'import.meta.env': '{}', 'import.meta.glob': 'noFiles'},
        plugins: [{
            name: 'stub-font-loading',
            setup(builder) {
                builder.onResolve({filter: /^@\/paint2\/model\/fonts$/}, () => ({path: 'fonts', namespace: 'test-stub'}));
                builder.onLoad({filter: /.*/, namespace: 'test-stub'}, () => ({
                    contents: 'export const restoreFonts = async () => {}; export const fontURL = async () => null;',
                    loader: 'js'
                }));
            }
        }],
        ...options
    });
    const code = result.outputFiles[0].text;
    return () => {
        const module = {exports: {}};
        new Function('module', 'exports', 'require', 'noFiles', code)(module, module.exports, require, () => ({}));
        return module.exports;
    };
}

const loadApp = await bundle({
    stdin: {
        contents: [
            "export * as settings from './src/settings';",
            "export * as theme from './src/themes/apply';",
            "export * as model from './src/themes/model';",
            "export {DARK, LIGHT} from './src/themes/presets';",
            "export {installUiFlags} from './src/ui/uiFlags';",
            "export * as colour from './src/themes/colour';",
            "export * as compat from './src/themes/colorMixCompat';"
        ].join('\n'),
        resolveDir: root,
        loader: 'ts'
    }
});
const loadPlugin = await bundle({entryPoints: [path.join(root, 'vite-plugin-color-mix.ts')]});

async function scenario(saved, run) {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {url: 'http://localhost/'});
    const w = dom.window;
    const names = ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'SVGElement', 'Node', 'CSS', 'getComputedStyle'];
    const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    if (saved !== undefined) w.localStorage.setItem('gandi3.settings', JSON.stringify({version: 2, ...saved}));
    w.CSS = {supports: () => true};
    for (const name of names) {
        const value = name === 'window' ? w : name === 'getComputedStyle' ? w.getComputedStyle.bind(w) : w[name];
        Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    }
    try {
        const app = loadApp();
        await run({w, app, style: w.document.documentElement.style, html: w.document.documentElement});
    } finally {
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
        w.close();
    }
}

const wallpaper = (app, doc, target = 'app') => ({
    ...doc,
    background: {...app.model.DEFAULT_BACKGROUND, image: 'url:https://example.com/white.png', target, surfaceAlpha: 0.5},
    shape: {...doc.shape, floatAlpha: 0.4}
});

test('missing panel opacity preserves the existing theme', async () => {
    await scenario({minimap: true}, ({app, style}) => {
        app.theme.applyTheme(app.DARK);
        app.installUiFlags();
        assert.equal(app.settings.getSettings().panelOpacity, null);
        assert.equal(app.settings.getSettings().minimap, true);
        assert.equal(style.getPropertyValue('--g-ui-panel-bg'), '');
        assert.equal(style.getPropertyValue('--g-panel'), app.model.resolveColours(app.DARK).panel);
    });
});

test('panel opacity is clamped, persisted and restored after reloading', async () => {
    await scenario(undefined, ({w, app, style}) => {
        app.theme.applyTheme(app.DARK);
        app.installUiFlags();
        const stored = () => JSON.parse(w.localStorage.getItem('gandi3.settings'));
        app.settings.setSetting('panelOpacity', 92.4);
        assert.equal(app.settings.getSettings().panelOpacity, 92);
        assert.equal(stored().panelOpacity, 92);
        assert.equal(loadApp().settings.getSettings().panelOpacity, 92);
        assert.equal(app.colour.parseColour(style.getPropertyValue('--g-ui-panel-bg')).a, 0.92);

        app.settings.setSetting('panelOpacity', 200);
        assert.equal(stored().panelOpacity, 100);
        assert.equal(style.getPropertyValue('--g-ui-panel-bg'), style.getPropertyValue('--g-panel-solid'));

        app.settings.setSetting('panelOpacity', -10);
        assert.equal(stored().panelOpacity, 35);

        app.settings.setSetting('panelOpacity', null);
        assert.equal(stored().panelOpacity, null);
        assert.equal(style.getPropertyValue('--g-ui-panel-bg'), '');
    });
});

test('saved panel opacity values are normalized when loading', async () => {
    for (const [input, expected] of [[-1, 35], [0, 35], [35, 35], [87.6, 88], [100, 100], [150, 100],
        [null, null], ['90', null], [true, null], [{}, null]]) {
        await scenario({panelOpacity: input}, ({app, style}) => {
            app.theme.applyTheme(app.DARK);
            app.installUiFlags();
            assert.equal(app.settings.getSettings().panelOpacity, expected);
            assert.equal(style.getPropertyValue('--g-ui-panel-bg') !== '', expected !== null);
        });
    }
});

test('opacity follows light and dark themes and makes wallpaper panels fully opaque', async () => {
    await scenario({panelOpacity: 75}, ({app, style, html}) => {
        const {DARK, LIGHT, theme, model, settings, colour} = app;
        theme.applyTheme(DARK);
        app.installUiFlags();
        for (const doc of [DARK, LIGHT]) {
            const darkOrLight = wallpaper(app, doc);
            settings.setSetting('panelOpacity', 75);
            theme.applyTheme(darkOrLight);
            const panel = style.getPropertyValue('--g-panel-solid');
            assert.equal(colour.parseColour(style.getPropertyValue('--g-ui-panel-bg')).a, 0.75);
            assert.deepEqual(
                {...colour.parseColour(style.getPropertyValue('--g-ui-panel-bg')), a: 1},
                colour.parseColour(panel)
            );
            assert.equal(colour.parseColour(style.getPropertyValue('--g-panel')).a, 0.75);
            assert.equal(colour.parseColour(style.getPropertyValue('--g-float-panel')).a, 0.75);
            assert.equal(html.dataset.float, 'glass');

            const text = style.getPropertyValue('--g-text');
            settings.setSetting('panelOpacity', 100);
            for (const key of model.SURFACE_TOKENS) {
                assert.match(style.getPropertyValue('--g-' + key), /^#[0-9a-f]{6}$/i);
                assert.match(style.getPropertyValue('--g-float-' + key), /^#[0-9a-f]{6}$/i);
            }
            for (const name of ['--g-ui-panel-bg', '--g-ui-panel-bg-hover', '--g-ui-solid-bg', '--g-ui-solid-bg-strong']) {
                assert.equal(style.getPropertyValue(name), panel);
            }
            assert.equal(style.getPropertyValue('--g-text'), text);
            assert.equal(style.getPropertyValue('--g-surface-alpha'), '1');
            assert.equal(html.dataset.float, undefined);

            // Without a wallpaper, main panels remain opaque even when floating cards are translucent.
            settings.setSetting('panelOpacity', 40);
            theme.applyTheme(doc);
            const original = model.cssVariables(doc, null);
            for (const key of model.SURFACE_TOKENS) {
                assert.equal(style.getPropertyValue('--g-' + key), original['--g-' + key]);
            }
            assert.equal(colour.parseColour(style.getPropertyValue('--g-ui-panel-bg')).a, 0.4);

            settings.setSetting('panelOpacity', null);
            theme.applyTheme(darkOrLight);
            assert.equal(style.getPropertyValue('--g-ui-panel-bg'), '');
            assert.equal(colour.parseColour(style.getPropertyValue('--g-panel')).a, 0.5);
            assert.equal(colour.parseColour(style.getPropertyValue('--g-float-panel')).a, 0.4);
        }

        const workspace = model.cssVariables(wallpaper(app, DARK, 'workspace'), null, 100);
        assert.equal(colour.parseColour(workspace['--g-blocks-workspace']).a, 1);
    });
});

test('shared panel CSS preserves defaults and supports Chromium 109', async () => {
    const {colorMixCompat} = loadPlugin();
    const files = {
        'paint2/ui/paint2.css': ['--p2-glass', '--p2-glass-strong'],
        'solid/ui/editor.css': ['--p2-glass', '--p2-glass-strong'],
        'collab/comments/comments.css': ['--gc-glass'],
        'paint2/ui/drawer.css': ['background'],
        'paint/paint.css': ['background'],
        'tour/tour.css': ['background']
    };
    await scenario({panelOpacity: 90}, async ({app, style}) => {
        app.theme.applyTheme(app.DARK);
        app.installUiFlags();
        let count = 0;
        for (const [file, props] of Object.entries(files)) {
            const from = path.join(root, 'src', file);
            const css = (await postcss([colorMixCompat(path.join(root, 'src'))]).process(fs.readFileSync(from, 'utf8'), {from})).css;
            const definitions = new Map();
            const values = [];
            postcss.parse(css).walkDecls(decl => {
                if (decl.prop.startsWith('--g3-mixdef-')) {
                    definitions.set('--g3-mix-' + decl.prop.slice('--g3-mixdef-'.length), JSON.parse(decl.value));
                } else if (props.includes(decl.prop) && /--g-ui-/.test(decl.value)) {
                    values.push(decl.value);
                }
            });
            assert.ok(values.length > 0, file);
            for (const value of values) {
                count++;
                const get = name => style.getPropertyValue(name);
                const before = app.compat.resolveMixColour(value, get, definitions);
                assert.ok(before, file + ': ' + value);
                assert.ok(before.a > 0 && before.a <= 1);

                app.settings.setSetting('panelOpacity', 100);
                const solid = app.compat.resolveMixColour(value, get, definitions);
                assert.equal(solid?.a, 1, file + ': ' + value);

                app.settings.setSetting('panelOpacity', null);
                const fallback = app.compat.resolveMixColour(value, get, definitions);
                assert.ok(fallback, file + ': default ' + value);
                assert.ok(fallback.a < 1);

                app.settings.setSetting('panelOpacity', 90);
            }
        }
        assert.equal(count, 11);
    });
});
