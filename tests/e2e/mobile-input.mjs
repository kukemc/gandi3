// SPDX-License-Identifier: MIT
// GANDI-898：移动端点开积木输入框后，软键盘缩小视口不能关闭输入框。
import assert from 'node:assert/strict';
import {launch, boot, sleep, checker} from './lib.mjs';

const {browser, page} = await launch({width: 1088, height: 800});
const {check, finish} = checker();
const viewport = {width: 1088, height: 800, deviceScaleFactor: 1, isMobile: true, hasTouch: true};

async function reset() {
    await page.evaluate(() => {
        window.Blockly.hideChaff();
        delete window.visualViewport.height;
        for (const b of window.testBlocks || []) b.dispose(false);
        window.testBlocks = [];
        document.activeElement?.blur();
    });
    await page.setViewport(viewport);
    await sleep(500);
}

async function create(kind) {
    await page.evaluate(kind => {
        const B = window.Blockly;
        const ws = B.Workspace.getAll().find(w => !w.isFlyout && !w.options.paletteMode);
        const xml = {
            text: '<xml><block type="looks_say"><value name="MESSAGE"><shadow type="text"><field name="TEXT">Hello</field></shadow></value></block></xml>',
            number: '<xml><block type="motion_movesteps"><value name="STEPS"><shadow type="math_number"><field name="NUM">10</field></shadow></value></block></xml>',
            dropdown: '<xml><block type="motion_setrotationstyle"><field name="STYLE">left-right</field></block></xml>'
        }[kind];
        const ids = B.Xml.domToWorkspace(new DOMParser().parseFromString(xml, 'text/xml').documentElement, ws);
        const b = ws.getBlockById(ids[0]);
        window.testBlocks.push(b);
        const f = kind === 'number' ? b.getInputTargetBlock('STEPS').getField('NUM') :
            kind === 'dropdown' ? b.getField('STYLE') : b.getInputTargetBlock('MESSAGE').getField('TEXT');
        const r = ws.getParentSvg().getBoundingClientRect();
        const q = f.getScaledBBox_();
        b.moveBy((Math.max(r.left, 270) + 100 - q.left) / ws.scale, (r.top + 150 - q.top) / ws.scale);
        window.testField = f;
    }, kind);
    await sleep(400);
}

async function tapField(kind) {
    const pos = await page.evaluate(kind => {
        const f = window.testField;
        if (kind === 'dropdown') {
            f.showEditor_();
            return null;
        }
        const b = f.getScaledBBox_();
        return {x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2};
    }, kind);
    let p = pos;
    if (kind === 'dropdown') {
        await sleep(400);
        p = await page.evaluate(() => {
            const r = window.Blockly.DropDownDiv.DIV_.querySelector('input').getBoundingClientRect();
            return {x: r.x + r.width / 2, y: r.y + r.height / 2};
        });
    }
    await page.touchscreen.tap(p.x, p.y);
    await sleep(400);
    return page.evaluate(() => {
        window.testInput = document.activeElement;
        return document.activeElement.matches('input, textarea');
    });
}

const state = () => page.evaluate(() => {
    const input = window.testInput;
    const r = input.getBoundingClientRect();
    return {
        connected: input.isConnected,
        focused: document.activeElement === input,
        editable: !input.disabled && !input.readOnly,
        value: input.value,
        visible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.visualViewport.height
    };
});

const shrink = async () => {
    await page.setViewport({...viewport, height: 440});
    await sleep(800);
};

try {
    await page.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36');
    await page.setViewport(viewport);
    await boot(page, {timeout: 60000});
    await sleep(1500);

    for (const mode of ['layout', 'visual']) {
        await reset();
        await create('text');
        check(mode + ': 触摸打开积木文本输入框', await tapField('text'));
        await page.evaluate(() => {
            const palette = window.Blockly.Workspace.getAll().find(w => !w.isFlyout && w.options.paletteMode);
            window.paletteScaleCalls = 0;
            if (!palette.countScale_) {
                const original = palette.setScale;
                palette.countScale_ = true;
                palette.setScale = function (...args) {
                    window.paletteScaleCalls++;
                    return original.apply(this, args);
                };
            }
        });
        if (mode === 'layout') {
            await shrink();
        } else {
            await page.evaluate(() => {
                Object.defineProperty(window.visualViewport, 'height', {configurable: true, value: 440});
                window.visualViewport.dispatchEvent(new Event('resize'));
                window.visualViewport.dispatchEvent(new Event('scroll'));
            });
            await sleep(800);
        }
        const after = await state();
        check(mode + ': 键盘弹出后输入框保持打开并获得焦点',
            after.connected && after.focused && after.editable && after.visible, JSON.stringify(after));
        if (mode === 'layout') {
            check('视口缩小触发了积木栏自动缩放', await page.evaluate(() => window.paletteScaleCalls > 0));
        }
        await page.keyboard.type('abc');
        const typed = await state();
        check(mode + ': 键盘弹出后可以继续输入', typed.focused && String(typed.value).includes('abc'),
            JSON.stringify(typed));
        await page.evaluate(() => window.Blockly.hideChaff());
        check(mode + ': 保存输入内容', await page.evaluate(() => window.testField.getText().includes('abc')));
    }

    await reset();
    await create('number');
    await page.evaluate(() => window.testField.showEditor_());
    await sleep(300);
    await page.evaluate(() => { window.testInput = window.Blockly.FieldTextInput.htmlInput_; });
    await shrink();
    const number = await state();
    check('数字输入框在键盘弹出后仍然打开', number.connected && number.visible, JSON.stringify(number));

    await reset();
    await create('dropdown');
    check('触摸打开下拉搜索框', await tapField('dropdown'));
    await shrink();
    const dropdown = await state();
    await page.keyboard.type('l');
    const dropdownTyped = await state();
    check('下拉搜索框在视口缩小后保持焦点并可输入',
        dropdown.connected && dropdown.focused && dropdownTyped.value === 'l', JSON.stringify(dropdownTyped));

    await reset();
    const searchOpened = await page.evaluate(() => {
        const input = [...document.querySelectorAll('input')].find(e => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.left > 800 && !e.readOnly && !e.disabled;
        });
        if (!input) return null;
        const r = input.getBoundingClientRect();
        return {x: r.x + r.width / 2, y: r.y + r.height / 2};
    });
    assert.ok(searchOpened, 'editor input exists');
    await page.touchscreen.tap(searchOpened.x, searchOpened.y);
    await page.evaluate(() => { window.testInput = document.activeElement; });
    await shrink();
    await page.keyboard.type('x');
    const editor = await state();
    check('编辑器普通输入框在视口缩小后保持焦点并可输入',
        editor.connected && editor.focused && String(editor.value).includes('x'), JSON.stringify(editor));

    await reset();
    await create('text');
    await page.evaluate(() => {
        window.testField.showEditor_();
        window.testField.sourceBlock_.workspace.zoomCenter(1);
    });
    await sleep(300);
    check('主动缩放工作区仍会关闭积木输入框', await page.evaluate(() => !window.Blockly.WidgetDiv.isVisible()));

    check('没有页面异常', page.errs.length === 0, page.errs.join('\n'));
    finish();
} finally {
    await browser.close();
}
