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

    // 深色输入框主题已生效时，新建或重建声明为白色的菜单。
    B.defineBlocksWithJsonArray([{
        type: 'test_light_textdropdown',
        message0: '%1',
        output: 'String',
        colour: '#FFF4CC',
        colourSecondary: '#F5E8B8',
        colourTertiary: '#D8C890',
        args0: [{type: 'field_textdropdown', name: 'VALUE', options: [['浅色', '浅色']]}]
    }]);
    const dark = {textField: '#2A2C33', text: '#F2F3F5'};
    const lightTheme = {textField: '#FFFFFF', text: '#575E75'};
    workspace.recolour(dark);

    const createFromXml = source => {
        const dom = B.Xml.textToDom(source);
        dom.removeAttribute('id');
        for (const el of dom.querySelectorAll('[id]')) el.removeAttribute('id');
        const block = B.Xml.domToBlock(dom, workspace);
        if (!block.getSvgRoot()) block.initSvg();
        block.render();
        return block;
    };
    const lateParent = createFromXml(B.Xml.domToText(B.Xml.blockToDom(menuParent)));
    const lateMenu = lateParent.getInput('NAME_OR_OBJ').connection.targetBlock();
    const lateField = lateMenu.getField('TEMP_OBJ');
    assert.equal(lateMenu.type, 'test.moreDataTypes_menu_TEMP_OBJ');
    assert.equal(lateField.getValue(), '对象');
    assert.equal(background(lateMenu).toUpperCase(), '#FFFFFF');
    assertReadable(lateMenu, lateField, '深色主题下新建的白色菜单');
    assert.equal(lateMenu.getSvgRoot().querySelector('image').style.filter, 'brightness(0)');
    assert.equal(rgb(lateField.textDropdownColour_).join(','), rgb(foreground(lateField)).join(','),
        '画布文字层与 SVG 使用相同字色');

    const lightMenu = createFromXml(
        '<shadow xmlns="http://www.w3.org/1999/xhtml" type="test_light_textdropdown"><field name="VALUE">浅色</field></shadow>');
    assertReadable(lightMenu, lightMenu.getField('VALUE'), '浅色背景菜单');
    assert.equal(lightMenu.getSvgRoot().querySelector('image').style.filter, 'brightness(0)');

    const nativeLate = createFromXml(
        '<shadow xmlns="http://www.w3.org/1999/xhtml" type="test.moreDataTypes_menu_NATIVE"><field name="NATIVE">原生</field></shadow>');
    const assertNative = description => {
        const f = nativeLate.getField('NATIVE');
        assert.equal(f.textElement_.style.getPropertyValue('fill'), '', description);
        assert.equal(rgb(foreground(f)).join(','), '255,255,255', description);
        assert.equal(f.arrow_.style.filter, '', description);
    };
    assertNative('深色主题下的分类色菜单');

    lateMenu.setShadowColour('#ae3e12');
    assertReadable(lateMenu, lateField, '深色主题下打开菜单');
    assert.equal(lateField.arrow_.style.filter, 'none');
    lateMenu.clearShadowColour();
    assertReadable(lateMenu, lateField, '深色主题下关闭菜单');

    workspace.recolour(lightTheme);
    assertReadable(lateMenu, lateField, '切换到浅色主题');
    assert.equal(rgb(foreground(lateField)).join(','), rgb('#575E75').join(','));
    workspace.recolour({textField: '#FFFFFF', text: '#000000'});
    assert.equal(rgb(foreground(lateField)).join(','), '0,0,0', '只切换输入框字色');
    workspace.recolour({textField: '#EFEFEF', text: '#333333'});
    assertReadable(lateMenu, lateField, '切换到自定义浅色输入框');
    workspace.recolour(dark);
    assertReadable(lateMenu, lateField, '切换回深色主题');
    assertReadable(lightMenu, lightMenu.getField('VALUE'), '切换主题后的浅色菜单');
    assert.equal(lateField.arrow_.style.filter, 'brightness(0)');
    assertNative('切换主题后的分类色菜单');

    // 积木整体使用深色或高对比度配色时，新建和重建的菜单也要清晰。
    const palettes = [
        {colours: dark, paint: () => ({primary: '#202124', secondary: '#303136', tertiary: '#777777', text: '#F2F3F5'})}
    ];
    for (const palette of palettes) {
        B.Block.setPaint(palette.paint);
        workspace.recolour(palette.colours);
        const recreated = createFromXml(B.Xml.domToText(B.Xml.blockToDom(lateParent)));
        const recreatedMenu = recreated.getInput('NAME_OR_OBJ').connection.targetBlock();
        const f = recreatedMenu.getField('TEMP_OBJ');
        assert.equal(f.getValue(), '对象');
        assertReadable(recreatedMenu, f, '配色主题下重建菜单');
        assertReadable(lateMenu, lateField, '切换积木配色后的菜单');
        recreated.dispose(false);
    }
    B.Block.setPaint(() => ({primary: '#EEEEEE', secondary: '#FFFFFF', tertiary: '#333333', text: '#000000'}));
    workspace.recolour({textField: '#FFFFFF', text: '#000000'});
    assertReadable(lateMenu, lateField, '高对比度配色');
    B.Block.setPaint(null);
    workspace.recolour(lightTheme);
    assertReadable(lateMenu, lateField, '恢复默认配色');
    assert.equal(lateField.getValue(), '对象');
    // 非输入框样式的浅色下拉：配色主题指定文字颜色时，箭头也必须是深色。
    B.Block.setPaint(() => ({primary: '#FFF4CC', secondary: '#F5E8B8', tertiary: '#D8C890', text: '#222222'}));
    workspace.recolour({textField: '#2A2C33', text: '#F2F3F5'});
    const painted = createFromXml(
        '<shadow xmlns="http://www.w3.org/1999/xhtml" type="test_light_textdropdown"><field name="VALUE">浅色</field></shadow>');
    for (const block of [lightMenu, painted]) {
        const f = block.getField('VALUE');
        assert.equal(block.fieldColoured_, false);
        assert.equal(block.labelFill_, '#222222');
        assert.equal(f.textDropdownColour_, null);
        assert.equal(rgb(foreground(f)).join(','), rgb('#222222').join(','));
        assertReadable(block, f, '配色主题下的浅色下拉框');
        assert.equal(f.arrow_.style.filter, 'brightness(0)', '配色主题下浅色下拉框的箭头应为深色');
    }

    B.Block.setPaint(() => ({primary: '#202124', secondary: '#303136', tertiary: '#777777', text: '#F2F3F5'}));
    workspace.recolour(dark);
    assertReadable(painted, painted.getField('VALUE'), '配色主题切换为深色');
    assert.equal(painted.getField('VALUE').arrow_.style.filter, '', '深色配色恢复默认浅色箭头');

    B.Block.setPaint(() => ({primary: '#FFF4CC', secondary: '#F5E8B8', tertiary: '#D8C890', text: '#222222'}));
    workspace.recolour(lightTheme);
    assertReadable(painted, painted.getField('VALUE'), '配色主题切换回浅色');
    assert.equal(painted.getField('VALUE').arrow_.style.filter, 'brightness(0)');
    painted.dispose(false);
    B.Block.setPaint(null);
    workspace.recolour(lightTheme);

    lateParent.dispose(false);
    lightMenu.dispose(false);
    nativeLate.dispose(false);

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
