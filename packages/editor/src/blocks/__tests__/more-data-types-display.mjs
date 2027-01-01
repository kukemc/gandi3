// GANDI-944：导入 Test.sb3 中的两种高级数据结构积木，白底可输入下拉框也要显示保存的文字。
// 运行：cd packages/editor && node src/blocks/__tests__/more-data-types-display.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const vmRoot = path.resolve(here, '../../../../vm');
const vmRequire = createRequire(path.join(vmRoot, 'package.json'));
const blocksRoot = path.resolve(here, '../../../../blocks');
const {JSDOM, VirtualConsole} = require('jsdom');
const browser = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
});
const w = browser.window;

// jsdom 不提供 SVG 布局，补上渲染积木所需的几何接口。
const rect = () => ({x: 0, y: 0, width: 100, height: 40, left: 0, top: 0, right: 100, bottom: 40});
for (const proto of [w.SVGElement.prototype, w.HTMLElement.prototype]) {
    proto.getBoundingClientRect = rect;
    proto.getBBox = rect;
    proto.getComputedTextLength = function () { return (this.textContent || '').length * 8; };
    proto.getSubStringLength = function (a, b) { return b * 8; };
}
w.HTMLCanvasElement.prototype.getContext = function () {
    return {canvas: this, font: '', measureText: text => ({width: String(text).length * 8}),
        setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {}, scale() {},
        beginPath() {}, rect() {}, clip() {}, fillText() {}, fillRect() {}};
};
w.matchMedia = () => ({matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}});
w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

for (const name of ['height', 'width', 'x', 'y', 'viewBox', 'transform', 'matrix']) {
    Object.defineProperty(w.SVGElement.prototype, name, {
        configurable: true,
        get() {
            return {baseVal: name === 'transform' ?
                {numberOfItems: 0, getItem() { return {matrix: {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}}; }, clear() {}} :
                {value: 800, x: 0, y: 0, width: 800, height: 600}};
        }
    });
}
w.SVGElement.prototype.getScreenCTM = () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse() { return this; }});
w.SVGElement.prototype.getCTM = w.SVGElement.prototype.getScreenCTM;

for (const file of ['blockly_compressed_vertical.js', 'msg/messages.js', 'msg/scratch_msgs.js',
    'blocks_compressed.js', 'blocks_compressed_vertical.js']) {
    w.eval(fs.readFileSync(path.join(blocksRoot, file), 'utf8'));
}
const B = w.Blockly;
const makeTestVM = vmRequire('./test/fixtures/make-test-vm');
const JSZip = vmRequire('@turbowarp/jszip');


const project = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/gandi-944-project.json'), 'utf8'));

const rgb = value => {
    const s = String(value).trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
    if (/^#[0-9a-f]{3}$/i.test(s)) return [1, 2, 3].map(i => parseInt(s[i] + s[i], 16));
    const m = s.match(/rgba?\(([^)]+)\)/);
    assert.ok(m, 'unknown colour: ' + s);
    return m[1].split(',').slice(0, 3).map(Number);
};
const luminance = value => {
    const c = rgb(value).map(v => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

let vm;
let exitCode = 0;
try {
    vm = makeTestVM();
    const rt = vm.runtime;
    B.mainWorkspace = null;
    const container = w.document.createElement('div');
    w.document.body.appendChild(container);
    const workspace = B.inject(container, {media: '/media/', css: false});

    // 离线导入：随后在本地注册与作品相同 ID 的扩展。
    rt.extensionManager.loadExtensionURL = async () => {};
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(project));
    zip.file('cd21514d0531fdffb22204e0ec5ed84a.svg',
        '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>');
    await vm.loadProject(await zip.generateAsync({type: 'nodebuffer'}));
    const target = rt.targets.find(t => t.sprite.name === 'Cassy Dance');
    assert.ok(target, 'sprite imported');

    // 高级数据结构扩展：含 acceptText 的菜单被扩展改成白色可输入下拉框。
    const buildMenu = rt._buildMenuForScratchBlocks;
    rt._buildMenuForScratchBlocks = function (menuName, menuInfo, categoryInfo) {
        const res = buildMenu.call(this, menuName, menuInfo, categoryInfo);
        if (menuInfo.acceptText) {
            res.json.colour = '#FFFFFF';
            res.json.colourSecondary = '#FFFFFF';
            res.json.colourTertiary = '#FFFFFF';
            res.json.args0[0].type = 'field_textdropdown';
        }
        return res;
    };
    rt._registerExtensionPrimitives({
        id: 'test.moreDataTypes',
        name: '高级数据结构',
        color1: '#DA4D16',
        blocks: [{
            opcode: 'ifObjectPropExist',
            blockType: 'Boolean',
            text: '[NAME_OR_OBJ]包含[PROP]？',
            func: () => true,
            arguments: {
                NAME_OR_OBJ: {type: 'string', menu: 'TEMP_OBJ', defaultValue: '对象'},
                PROP: {type: 'string', defaultValue: '属性'}
            }
        }],
        menus: {
            TEMP_OBJ: {acceptReporters: true, acceptText: true, items: () => [{text: '', value: ''}]},
            NATIVE: {acceptReporters: true, isTypeable: true, items: ['原生']},
            NORMAL: {acceptReporters: true, items: ['普通']}
        }
    });
    const category = rt._blockInfo.find(c => c.id === 'test.moreDataTypes');
    B.defineBlocksWithJsonArray([...category.menus, ...category.blocks].filter(b => b.json).map(b => b.json));

    const xml = '<xml>' + target.blocks.toXML() + '</xml>';
    B.Xml.domToWorkspace(B.Xml.textToDom(xml), workspace);
    const tops = workspace.getTopBlocks(false);
    assert.equal(tops.length, 2);
    const menuParent = tops.find(b => b.getInput('NAME_OR_OBJ').connection.targetBlock()?.type ===
        'test.moreDataTypes_menu_TEMP_OBJ');
    const textParent = tops.find(b => b !== menuParent);
    assert.ok(menuParent && textParent);
    const menu = menuParent.getInput('NAME_OR_OBJ').connection.targetBlock();
    const field = menu.getField('TEMP_OBJ');
    assert.ok(field instanceof B.FieldTextDropdown);
    assert.equal(field.getValue(), '对象');
    assert.equal(field.textElement_.textContent, '对象');

    const background = block => block.getSvgRoot().querySelector('.blocklyPath').getAttribute('fill');
    // 只读取实际写在 SVG 上的颜色；未设置时下拉文字沿用样式表中的白色。
    const foreground = f => {
        const inline = f.textElement_.style.getPropertyValue('fill');
        if (inline) return inline;
        const label = f.sourceBlock_.getSvgRoot().style.getPropertyValue('--blk-label');
        if (f.textElement_.getAttribute('class').includes('blocklyDropdownText')) return label || '#FFFFFF';
        return B.Colours.text;
    };
    const assertReadable = (block, f, description) => {
        const ratio = contrast(foreground(f), background(block));
        assert.ok(ratio >= 4.5, description + ': ' + foreground(f) + ' on ' + background(block) +
            ' (contrast ' + ratio.toFixed(2) + ')');
    };

    assert.equal(background(menu).toUpperCase(), '#FFFFFF');
    assertReadable(menu, field, '导入后的白底下拉框');
    assert.equal(rgb(foreground(field)).join(','), rgb(B.Colours.text).join(','));
    assert.equal(menu.getSvgRoot().querySelector('image').style.filter, 'brightness(0)');

    for (const b of [menuParent.getInput('PROP').connection.targetBlock(),
        textParent.getInput('NAME_OR_OBJ').connection.targetBlock(),
        textParent.getInput('PROP').connection.targetBlock()]) {
        assert.equal(b.type, 'text');
        assertReadable(b, b.getField('TEXT'), '普通文本输入框');
    }
    assert.equal(textParent.getInput('NAME_OR_OBJ').connection.targetBlock().getFieldValue('TEXT'), '对象');
    assert.equal(menuParent.getInput('PROP').connection.targetBlock().getFieldValue('TEXT'), '属性');

    // 打开菜单时背景变成深色，关闭后恢复。
    menu.setShadowColour('#ae3e12');
    assertReadable(menu, field, '打开菜单');
    menu.clearShadowColour();
    assertReadable(menu, field, '关闭菜单');
    assert.equal(rgb(foreground(field)).join(','), rgb(B.Colours.text).join(','));

    // 跟随输入框主题；只改变字色时也要刷新。
    workspace.recolour({textField: '#2A2C33', text: '#F2F3F5'});
    assertReadable(menu, field, '深色输入框');
    workspace.recolour({textField: '#2A2C33', text: '#FFFFFF'});
    assert.equal(rgb(foreground(field)).join(','), '255,255,255');
    workspace.recolour({textField: '#FFFFFF', text: '#575E75'});
    assertReadable(menu, field, '恢复浅色输入框');
    assert.equal(rgb(foreground(field)).join(','), rgb('#575E75').join(','));

    // 原有分类色下拉框仍使用白色文字。
    for (const name of ['NATIVE', 'NORMAL']) {
        const type = 'test.moreDataTypes_menu_' + name;
        const b = B.Xml.domToBlock(B.Xml.textToDom(
            '<shadow xmlns="http://www.w3.org/1999/xhtml" type="' + type + '"><field name="' + name + '">' +
            (name === 'NATIVE' ? '原生' : '普通') + '</field></shadow>'), workspace);
        b.initSvg();
        b.render();
        assert.equal(rgb(foreground(b.getField(name))).join(','), '255,255,255', name);
        assert.equal(b.getField(name).textElement_.style.getPropertyValue('fill'), '', name);
    }

    // 重新绘制和序列化不改变保存的值及积木类型。
    const saved = B.Xml.domToText(B.Xml.blockToDom(menuParent));
    const savedIds = menu.id;
    menuParent.dispose(false);
    const restored = B.Xml.domToBlock(B.Xml.textToDom(saved), workspace);
    restored.initSvg();
    restored.render();
    const restoredMenu = restored.getInput('NAME_OR_OBJ').connection.targetBlock();
    assert.equal(restoredMenu.type, 'test.moreDataTypes_menu_TEMP_OBJ');
    assert.equal(restoredMenu.id, savedIds);
    assert.equal(restoredMenu.getFieldValue('TEMP_OBJ'), '对象');
    assertReadable(restoredMenu, restoredMenu.getField('TEMP_OBJ'), '重新绘制');
    assert.equal(target.blocks._blocks['I|2WEJ]7x]aWeVF_/NX?'].opcode, 'test.moreDataTypes_menu_TEMP_OBJ');
    console.log('more-data-types-display: all checks passed');
    workspace.dispose();
} catch (e) {
    console.error(e);
    exitCode = 1;
}
process.exit(exitCode);
