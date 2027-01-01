import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import postcss from 'postcss';
import esbuild from 'esbuild';
import {JSDOM} from 'jsdom';

const base = fileURLToPath(new URL('../', import.meta.url));
const src = base + 'src';
const load = async (file, format = 'cjs', globalName) => {
    const result = await esbuild.build({
        entryPoints: [base + file], bundle: true, write: false, format, globalName,
        platform: format === 'cjs' ? 'node' : 'browser'
    });
    if (format !== 'cjs') return result.outputFiles[0].text;
    const module = {exports: {}};
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
};
const {colorMixCompat} = await load('vite-plugin-color-mix.ts');
const runtime = await load('src/themes/colorMixCompat.ts');
const browserRuntime = await load('src/themes/colorMixCompat.ts', 'iife', 'compat');
// Use the actual settings rules, excluding syntax that jsdom 16 cannot parse.
const fixture = postcss.root();
for (const file of ['/theme.css', '/ui/settings.css']) {
    const root = postcss.parse(fs.readFileSync(src + file, 'utf8'));
    for (const node of root.nodes) {
        if (node.type !== 'rule') continue;
        if (file === '/theme.css') {
            if (node.selector.startsWith(':root,') && node.selector.includes("data-theme='dark'")) fixture.append(node.clone());
        } else if (['.settings-nav', '.settings-nav-item.is-on', '.settings-row',
            '.settings-row + .settings-row::before', '.settings-select-menu'].includes(node.selector)) {
            fixture.append(node.clone());
        }
    }
}
const source = fixture.toString();
const processCss = async (css, from = src + '/ui/settings.css') =>
    (await postcss([colorMixCompat(src)]).process(css, {from})).css;
const transformed = await processCss(source);

const declaration = (css, selector, prop) => {
    let value;
    postcss.parse(css).walkRules(rule => {
        if (rule.selector === selector) {
            rule.walkDecls(prop, decl => { value = decl.value; });
        }
    });
    assert.ok(value, selector + ' ' + prop);
    return value;
};

const setup = (legacy = true) => {
    const dom = new JSDOM('<!doctype html><html><head></head><body>' +
        '<div class="settings"><nav class="settings-nav"><button class="settings-nav-item is-on">General</button></nav>' +
        '<div class="settings-row" id="row"></div><div class="settings-row" id="row2"></div>' +
        '<div class="settings-select-menu" id="menu"><div id="child"></div></div></div>' +
        '</body></html>', {runScripts: 'outside-only', pretendToBeVisual: true});
    const w = dom.window;
    w.CSS = {supports: (_prop, value) => value.includes('color-mix(') ? !legacy : false};
    // jsdom does not inherit custom properties; provide the inherited values as a browser does.
    const computed = w.getComputedStyle.bind(w);
    w.getComputedStyle = el => {
        const style = computed(el);
        return {
            color: style.color,
            getPropertyValue(name) {
                for (let node = el; node; node = node.parentElement) {
                    const value = computed(node).getPropertyValue(name);
                    if (value) return value;
                }
                return '';
            }
        };
    };
    const style = w.document.createElement('style');
    style.textContent = transformed;
    w.document.head.appendChild(style);
    // The theme engine supplies the active palette as inline root variables.
    fixture.first.walkDecls(decl => {
        if (decl.prop.startsWith('--g-') && !decl.value.includes('color-mix(')) {
            w.document.documentElement.style.setProperty(decl.prop, decl.value);
        }
    });
    w.eval(browserRuntime + ";window.compat = compat;");
    w.compat.updateColorMixCompat(w.document.documentElement);
    const colour = id => {
        const el = typeof id === 'string' ? w.document.getElementById(id) : id;
        const selector = id === 'menu' || id === 'new' ? '.settings-select-menu' :
            el.classList.contains('settings-nav') ? '.settings-nav' :
            el.classList.contains('settings-nav-item') ? '.settings-nav-item.is-on' :
            el.id === 'row2' ? '.settings-row + .settings-row::before' : '.settings-row';
        const prop = selector === '.settings-nav' ? 'border-right' : 'background';
        const value = declaration(transformed, selector, prop);
        const match = /var\((--g3-mix-[\w-]+),/.exec(value);
        assert.ok(match, value);
        return w.getComputedStyle(el).getPropertyValue(match[1]).trim();
    };
    return {dom, w, colour};
};

test('settings colours remain intact for modern browsers and gain legacy definitions', async () => {
    const original = postcss.parse(source);
    const changed = postcss.parse(transformed);
    const value = declaration(transformed, '.settings-select-menu', 'background');
    assert.match(value, /^var\(--g3-mix-[\w-]+, color-mix\(in srgb, var\(--g-panel\) 92%, var\(--g-page\)\)\)$/);

    const declarations = root => {
        const out = [];
        root.walkDecls(d => { if (!d.prop.startsWith('--g3-mixdef-')) out.push(d); });
        return out;
    };
    const before = declarations(original);
    const after = declarations(changed);
    assert.equal(after.length, before.length);
    for (let i = 0; i < before.length; i++) {
        assert.equal(after[i].prop, before[i].prop);
        if (before[i].value.includes('color-mix(')) {
            assert.match(after[i].value, /var\(--g3-mix-/);
            assert.ok(after[i].value.includes(before[i].value.match(/color-mix\(/)[0]));
        } else {
            assert.equal(after[i].value, before[i].value);
        }
    }
    assert.equal(await processCss(transformed), transformed);

    const other = '.x { background: url("color-mix(in srgb, red, blue)"); color: red; }';
    assert.equal(await processCss(other), other);
    const external = '.x { background: color-mix(in srgb, red, blue) !important; }';
    assert.equal(await processCss(external, base + 'node_modules/example.css'), external);
    const important = await processCss(external + ' @keyframes f { from { color: color-mix(in srgb, #000, #fff); } }');
    assert.match(important, /!important/);
    assert.match(important, /@keyframes f \{ from \{ color: var\(--g3-mix-/);
});

test('colour mixing uses premultiplied alpha and variable fallbacks', () => {
    const resolve = value => runtime.resolveMixColour(value, name => name === '--panel' ? '#242731' : '', new Map());
    assert.deepEqual(resolve('color-mix(in srgb, var(--panel) 50%, transparent)'), {r: 36, g: 39, b: 49, a: 0.5});
    assert.deepEqual(resolve('color-mix(in srgb, var(--missing, #000), #fff)'), {r: 127.5, g: 127.5, b: 127.5, a: 1});
    const partial = resolve('color-mix(in srgb, #fff 20%, #000 20%)');
    assert.equal(partial.a, 0.4);
    assert.equal(resolve('color-mix(in srgb, var(--missing), #fff)'), null);
});

test('legacy settings restore menu, navigation, row and separator colours across themes', async () => {
    const {dom, w, colour} = setup();
    try {
        const doc = w.document;
        assert.equal(colour('menu'), '#232630');
        assert.equal(colour(doc.querySelector('.settings-nav-item')), 'rgba(45, 140, 255, 0.13)');
        assert.equal(colour(doc.querySelector('.settings-nav')), 'rgba(62, 73, 91, 0.7)');
        assert.equal(colour('row'), 'rgba(25, 30, 37, 0.42)');
        assert.equal(colour('row2'), 'rgba(62, 73, 91, 0.45)');

        const root = doc.documentElement;
        root.dataset.theme = 'light';
        root.style.setProperty('--g-panel', '#ffffff');
        root.style.setProperty('--g-page', '#ffffff');
        root.style.setProperty('--theme-test', 'color-mix(in srgb, #000 25%, transparent)');
        w.compat.updateColorMixCompat(root);
        assert.equal(colour('menu'), '#ffffff');
        assert.equal(root.style.getPropertyValue('--theme-test'), 'rgba(0, 0, 0, 0.25)');

        const menu = doc.createElement('div');
        menu.id = 'new';
        menu.className = 'settings-select-menu';
        menu.style.setProperty('--g-panel', '#000000');
        doc.querySelector('.settings').appendChild(menu);
        await new Promise(resolve => setTimeout(resolve, 80));
        assert.equal(colour('new'), '#141414');
        menu.style.removeProperty('--g-panel');
        await new Promise(resolve => setTimeout(resolve, 80));
        assert.equal(colour('new'), '#ffffff');

        root.style.setProperty('--theme-test', 'color-mix(in srgb, #000 25%, transparent)');
        root.style.setProperty('--g-panel', '#ffffff');
        const lazy = doc.createElement('style');
        lazy.textContent = await processCss('.lazy { color: color-mix(in srgb, #ff0000 50%, #0000ff); }');
        doc.head.appendChild(lazy);
        await new Promise(resolve => setTimeout(resolve, 80));
        const lazyValue = declaration(lazy.textContent, '.lazy', 'color');
        const name = /var\((--g3-mix-[\w-]+),/.exec(lazyValue)[1];
        assert.equal(root.style.getPropertyValue(name), '#800080');
    } finally {
        w.close();
    }
});

test('modern browser does not install or write legacy colour overrides', () => {
    const {w} = setup(false);
    try {
        const root = w.document.documentElement;
        for (let i = 0; i < root.style.length; i++) {
            assert.ok(!root.style.item(i).startsWith('--g3-mix-'));
        }
    } finally {
        w.close();
    }
});
