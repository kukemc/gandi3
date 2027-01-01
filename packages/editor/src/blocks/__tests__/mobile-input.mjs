// GANDI-898：软键盘导致界面自动缩放时，独立积木栏不能关闭其他工作区的输入框。
// 运行：cd packages/editor && node src/blocks/__tests__/mobile-input.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build, transform} from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const editor = path.resolve(here, '../../..');
const blocks = path.resolve(editor, '../blocks');
const {JSDOM, VirtualConsole} = require('jsdom');
const read = file => fs.readFileSync(file, 'utf8');
const core = name => read(path.join(blocks, 'core', name));

function extract(source, start) {
    const begin = source.indexOf(start);
    assert.ok(begin >= 0, 'missing ' + start);
    const end = source.indexOf('\n};', begin);
    assert.ok(end > begin, 'missing end of ' + start);
    return source.slice(begin, end + 3);
}

const bundled = await build({
    entryPoints: [path.join(editor, 'src/ui/uiScale.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
    plugins: [{name: 'settings', setup(b) {
        b.onResolve({filter: /^@\/settings$/}, () => ({path: 'settings', namespace: 'fixture'}));
        b.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({
            contents: "export const getSettings=()=>({interfaceSize:'auto'}); export const onSettingsChanged=()=>{};"
        }));
    }}]
});

const toolbox = read(path.join(editor, 'src/panels/ToolboxPanel.tsx'));
const effectStart = toolbox.indexOf('    useEffect(() => onUiScale(');
assert.ok(effectStart >= 0);
const effectEnd = toolbox.indexOf('\n    }), []);', effectStart);
assert.ok(effectEnd > effectStart);
const effect = (await transform(toolbox.slice(effectStart, effectEnd + '\n    }), []);'.length),
    {loader: 'tsx'})).code;

for (const version of ['source', 'compiled']) {
    const dom = new JSDOM('<!doctype html><body></body>', {
        url: 'http://localhost', runScripts: 'outside-only', pretendToBeVisual: true,
        virtualConsole: new VirtualConsole()
    });
    const w = dom.window;
    const doc = w.document;
    let B;
    if (version === 'compiled') {
        w.eval(read(path.join(blocks, 'blockly_compressed_vertical.js')));
        B = w.Blockly;
    } else {
        B = {WorkspaceSvg: function () {}, FieldTextInput: function () {}, FieldNumber: function () {}, WidgetDiv: {}, DropDownDiv: {}, Tooltip: {}};
        const context = vm.createContext({Blockly: B, document: doc, window: w,
            goog: {userAgent: {SAFARI: false}}});
        for (const [file, names] of [
            ['workspace_svg.js', ['Blockly.WorkspaceSvg.prototype.setScale = ']],
            ['blockly.js', ['Blockly.hideChaff = ', 'Blockly.hideChaffOnResize = ',
                'Blockly.hideChaffInternal_ = ']],
            ['widgetdiv.js', ['Blockly.WidgetDiv.repositionForWindowResize = ']]
        ]) {
            for (const name of names) vm.runInContext(extract(core(file), name), context);
        }
    }

    const widget = doc.createElement('div');
    const dropdown = doc.createElement('div');
    doc.body.append(widget, dropdown);
    let repositioned = 0;
    B.WidgetDiv ||= {};
    B.DropDownDiv ||= {};
    B.Tooltip ||= {};
    Object.assign(B.WidgetDiv, {
        DIV: widget, owner_: null,
        isVisible() { return !!this.owner_; },
        hide() {
            this.owner_ = null;
            widget.replaceChildren();
        }
    });
    B.WidgetDiv.repositionForWindowResize = () => { repositioned++; };
    Object.assign(B.DropDownDiv, {
        DIV_: dropdown, owner_: null,
        isVisible() { return !!this.owner_; },
        hideWithoutAnimation() {
            this.owner_ = null;
            dropdown.replaceChildren();
        },
        repositionForWindowResize() { repositioned++; }
    });
    B.Tooltip.hide = () => {};
    B.getMainWorkspace = () => null;

    const workspace = (name, options = {}) => Object.assign(Object.create(B.WorkspaceSvg.prototype), {
        name, options: {zoomOptions: {}, ...options}, scale: 0.8, scrollX: 0, scrollY: 0,
        updateFrameScale_() {}, getAllFrames() { return []; }, frameDB_: {}, translate() {}, queueIntersectionCheck() {},
        getFlyout() { return this.flyout_ || null; }, getToolbox() { return null; }
    });
    const main = workspace('main');
    const palette = workspace('palette', {paletteMode: true});
    const flyout = workspace('flyout', {parentWorkspace: palette});
    palette.flyout_ = {workspace_: flyout, reflow() {}};

    let height = 1160;
    let observer;
    class Observer {
        constructor(fn) { this.fn = fn; observer = this; }
        observe() {}
        disconnect() {}
    }
    const host = {getBoundingClientRect: () => ({width: 2000, height})};
    const module = {exports: {}};
    vm.runInNewContext(bundled.outputFiles[0].text, {
        module, exports: module.exports, window: w, document: doc, ResizeObserver: Observer
    });
    const ui = module.exports;
    ui.installUiScale(host);
    vm.runInNewContext(effect, {
        useEffect: fn => fn(),
        onUiScale: ui.onUiScale, uiBlockScale: ui.uiBlockScale, PALETTE_SCALE: 0.8,
        workspace: {current: palette}, host: {current: host}, measureNow: {current() {}},
        applyStripWidth() {},
        loadBlockly: async () => ({svgResize() {}})
    });

    const keyboard = async open => {
        height = open ? 600 : 1160;
        w.innerHeight = height;
        observer.fn([]);
        w.dispatchEvent(new w.Event('resize'));
        await new Promise(resolve => setTimeout(resolve, 180));
    };
    const openText = ws => {
        B.WidgetDiv.hide();
        B.DropDownDiv.hideWithoutAnimation();
        const field = new B.FieldTextInput();
        field.sourceBlock_ = {workspace: ws};
        const input = doc.createElement('textarea');
        widget.appendChild(input);
        input.addEventListener('touchend', () => input.focus());
        B.WidgetDiv.owner_ = field;
        input.dispatchEvent(new w.Event('touchend'));
        assert.equal(doc.activeElement, input);
        return input;
    };
    const assertEditable = (input, label) => {
        assert.ok(input.isConnected, version + ': ' + label + ' input remains open');
        assert.equal(doc.activeElement, input, version + ': ' + label + ' input remains focused');
        assert.equal(input.readOnly, false);
        assert.equal(input.disabled, false);
    };

    let input = openText(main);
    repositioned = 0;
    await keyboard(true);
    assertEditable(input, 'text');
    assert.ok(repositioned > 0, version + ': text editor is repositioned');
    input.value = '你好';
    await keyboard(false);
    assertEditable(input, 'text after keyboard closes');
    assert.equal(input.value, '你好');

    B.WidgetDiv.hide();
    const search = doc.createElement('input');
    dropdown.appendChild(search);
    B.DropDownDiv.owner_ = {sourceBlock_: {workspace: main}};
    search.focus();
    repositioned = 0;
    B.hideChaffOnResize(true);
    assertEditable(search, 'dropdown search');
    assert.ok(repositioned > 0);
    await keyboard(true);
    assertEditable(search, 'dropdown search after palette resize');
    await keyboard(false);

    // 普通下拉菜单仍在窗口变化时关闭。
    search.blur();
    B.hideChaffOnResize(true);
    assert.equal(B.DropDownDiv.owner_, null, version + ': unfocused dropdown closes on resize');

    for (const ws of [palette, flyout]) {
        input = openText(ws);
        await keyboard(true);
        assert.equal(input.isConnected, false, version + ': palette editor closes when palette rescales');
        await keyboard(false);
    }

    input = openText(main);
    main.setScale(0.9);
    assert.equal(input.isConnected, false, version + ': explicit workspace zoom closes editor');
    await new Promise(resolve => setTimeout(resolve, 0));
    w.close();
    console.log('Mobile input resize regression passed (' + version + ')');
}
