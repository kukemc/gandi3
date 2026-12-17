// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {boot, launch, loadSb3, OUT} from './lib.mjs';

const costumes = 'button[data-entry="costumes"][data-where="bar"]';
const dock = '.p2-costume-dock';
const pin = `${dock} .p2-inspector-pin`;
const handle = '.paint-panel:has(.p2-costume-dock) .paint-dock-handle';
const canvas = '.paint-panel:has(.p2-costume-dock) .p2-canvas';
const layersHandle = '.p2-drawer.is-left .p2-drawer-handle';
const timeline = '.p2-timeline';
const toolMenu = '.p2-tool-menu.is-portaled';
const fixture = fileURLToPath(new URL('./fixtures/two-scenes.sb3', import.meta.url));

const {browser, page} = await launch();
try {
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('gandi3.tourSeen', '1');
        if (!localStorage.getItem('gandi3.settings')) {
            localStorage.setItem('gandi3.settings', JSON.stringify({version: 2, locale: 'zh-cn'}));
        }
    });
    const openPaint = async () => {
        if (!await page.$(canvas)) {
            if (await page.$(`${costumes}.is-on`)) await page.click(costumes);
            await page.click(costumes);
        }
        await page.waitForSelector(canvas, {visible: true});
        await page.waitForFunction(() => window.__paint2?.posed && !window.__paint2.loading);
    };
    const waitForDock = (open, pinned = false) => page.waitForFunction((selector, open, pinned) => {
        const inspector = document.querySelector(selector);
        if (!inspector) return false;
        const style = getComputedStyle(inspector);
        return style.opacity === (open ? '1' : '0') &&
            style.visibility === (open ? 'visible' : 'hidden') &&
            inspector.querySelector('button').getAttribute('aria-pressed') === String(pinned);
    }, {}, dock, open, pinned);
    const rect = () => page.$eval(dock, element => element.getBoundingClientRect().toJSON());
    const select = ids => page.evaluate(ids => window.__paint2.select(ids), ids);
    const preference = () => page.evaluate(() =>
        JSON.parse(localStorage.getItem('paint2.sidePanels') ?? '{}').propsPinned);
    const waitForClickable = selector => page.waitForFunction(selector => {
        const element = document.querySelector(selector);
        if (!element) return false;
        const {x, y, width, height} = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, {}, selector);

    const loadPaint = async () => {
        await boot(page);
        await loadSb3(page, fixture);
        await page.evaluate(() => {
            const {vm} = window.__engine;
            const sprite = vm.runtime.targets.find(target => !target.isStage && target.isOriginal);
            vm.setEditingTarget(sprite.id);
        });
        await openPaint();
    };

    await loadPaint();
    await waitForDock(false);
    await page.hover(handle);
    await waitForDock(true);
    const box = await (await page.$(canvas)).boundingBox();
    const x = box.x + box.width * 0.31;
    const y = box.y + box.height * 0.47;
    await page.mouse.move(x, y);
    await waitForDock(false);

    await page.evaluate(() => window.__paint2.setTool('rect'));
    await page.waitForFunction(() => window.__paint2.tool === 'rect');
    for (const offset of [0, 115]) {
        await page.mouse.move(x + offset, y);
        await page.mouse.down();
        await page.mouse.move(x + offset + 72, y + 56, {steps: 6});
        await page.mouse.up();
    }
    await waitForDock(true);
    assert.equal(await preference(), undefined);
    const ids = await page.evaluate(() => window.__paint2.doc.children.slice(-2).map(node => node.id));
    assert.equal(ids.length, 2);
    assert.equal(await page.$eval(pin, button => button.title), '固定属性栏');

    await page.click(pin);
    await waitForDock(true, true);
    const fixed = await rect();
    await page.mouse.move(x, y);
    await select(ids);
    await page.waitForFunction(() => window.__paint2.selection.length === 2);
    const scroll = `${dock} .p2-dock-props`;
    await page.$eval(scroll, element => {
        element.style.maxHeight = '180px';
    });
    await page.hover(scroll);
    await page.mouse.wheel({deltaY: 250});
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, {}, scroll);
    await page.$eval(scroll, element => element.style.removeProperty('max-height'));
    await page.mouse.move(x, y);
    const beforeView = await page.evaluate(() => JSON.stringify(window.__paint2.view));
    await page.mouse.wheel({deltaY: 90});
    await page.waitForFunction(before => JSON.stringify(window.__paint2.view) !== before, {}, beforeView);
    const beforeZoom = await page.evaluate(() => window.__paint2.view.matrix.a);
    await page.keyboard.down('Control');
    await page.mouse.wheel({deltaY: -225});
    await page.keyboard.up('Control');
    await page.waitForFunction(before => window.__paint2.view.matrix.a !== before, {}, beforeZoom);
    assert.deepEqual(await rect(), fixed);
    await page.screenshot({path: path.join(OUT, 'paint-inspector-pin-dark-zh.png')});
    await select([]);
    await page.waitForFunction(() => window.__paint2.selection.length === 0);
    await waitForDock(true, true);
    assert.deepEqual(await rect(), fixed);
    assert.equal(await preference(), true);

    await page.evaluate(() => {
        localStorage.setItem('gandi3.settings', JSON.stringify({version: 2, locale: 'en'}));
        localStorage.setItem('gandi3.theme', 'light');
    });
    await loadPaint();
    await waitForDock(true, true);
    assert.equal(await page.$eval(pin, button => button.title), 'Unpin inspector');
    const shell = '.paint-panel:has(.p2-costume-dock)';
    await page.$eval(shell, element => { element.style.width = '390px'; });
    await page.waitForSelector(`${shell}.is-w-xs`);
    await waitForDock(true, true);
    await page.waitForFunction(selector => {
        const panel = document.querySelector(selector);
        const bounds = panel.getBoundingClientRect();
        const tools = panel.querySelector('.p2-tools').getBoundingClientRect();
        const lane = panel.querySelector('.p2-lane').getBoundingClientRect();
        const inspector = panel.querySelector('.p2-costume-dock').getBoundingClientRect();
        return tools.left >= bounds.left && tools.right <= bounds.right && lane.bottom < inspector.top &&
            Math.abs(inspector.width - bounds.width / 2) < 0.1;
    }, {}, shell);
    const narrowDock = await rect();
    await page.click(layersHandle);
    await page.waitForSelector('.p2-drawer.is-left.is-open');
    await page.waitForFunction(selector => document.querySelector(selector).clientWidth >= 140, {}, timeline);
    await waitForClickable(`${timeline} .p2-tl-header`);
    await page.click(`${timeline} .p2-tl-header`);
    await page.waitForSelector(`${timeline}:not(.is-collapsed)`);
    const withTimeline = await rect();
    for (const key of ['top', 'right', 'bottom', 'left']) {
        assert.ok(Math.abs(withTimeline[key] - narrowDock[key]) < 0.15);
    }
    await page.click(`${timeline} .p2-tl-header`);
    await page.waitForSelector(`${timeline}.is-collapsed`);
    await page.hover('.p2-tool-more');
    await waitForClickable(`${toolMenu} button:last-child`);
    await page.mouse.move(5, 5);
    await page.waitForSelector(toolMenu, {hidden: true});
    const screenshot = await page.$(shell);
    await screenshot.screenshot({path: path.join(OUT, 'paint-inspector-pin-narrow-light-en.png')});
    await page.click(layersHandle);
    await page.waitForSelector('.p2-drawer.is-left:not(.is-open)');
    await page.$eval(shell, element => element.style.removeProperty('width'));
    const floatButton = '[data-panel-id^="costumes"][aria-selected="true"] .dock-tab-btn:not(.is-close)';
    await page.hover(floatButton);
    await page.click(floatButton);
    await page.waitForSelector(`.dock-float ${dock}`, {visible: true});
    await page.waitForFunction(() => window.__paint2?.posed && !window.__paint2.loading);
    await waitForDock(true, true);
    const floatSelector = `.dock-float:has(${dock})`;
    const floating = await page.$(floatSelector);
    // Exercise the editor's resize response at a repeatable floating-window size.
    const floatSize = await page.addStyleTag({content: `${floatSelector} {
        width: 300px !important; height: 200px !important; top: 62px !important; left: 36px !important;
    }`});
    await page.waitForSelector(`.dock-float ${shell}.is-w-xs.is-short`);
    await page.waitForFunction((selector, dock) => {
        const panel = document.querySelector(selector);
        const lane = panel.querySelector('.p2-lane').getBoundingClientRect();
        const inspector = panel.querySelector(dock).getBoundingClientRect();
        const props = panel.querySelector(`${dock} .p2-dock-props`);
        return lane.right < inspector.left && props.clientHeight >= 48;
    }, {}, shell, dock);
    await page.click(layersHandle);
    await page.waitForSelector('.p2-drawer.is-left.is-open');
    await page.waitForFunction(selector => {
        const panel = document.querySelector(selector);
        const lane = panel.querySelector('.p2-lane').getBoundingClientRect();
        const layers = panel.querySelector('.p2-layers-card').getBoundingClientRect();
        return lane.bottom < layers.top && layers.height >= 32;
    }, {}, shell);
    await page.$eval('.p2-tool-more', element => element.scrollIntoView({block: 'nearest', inline: 'nearest'}));
    await waitForClickable('.p2-tool-more');
    await page.click('.p2-tool-more');
    await waitForClickable(`${toolMenu} button:last-child`);
    await page.click(`${toolMenu} button:nth-child(2)`);
    await page.waitForFunction(() => window.__paint2.tool === 'text');
    await page.waitForSelector(toolMenu, {hidden: true});
    const someId = await page.evaluate(() => window.__paint2.doc.children[0].id);
    await select([someId]);
    await page.waitForFunction(() => window.__paint2.selection.length === 1);
    await page.hover(scroll);
    await page.mouse.wheel({deltaY: 250});
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, {}, scroll);
    await floating.screenshot({path: path.join(OUT, 'paint-inspector-pin-short-float.png')});
    await select([]);
    await page.waitForFunction(() => window.__paint2.selection.length === 0);
    await page.click(layersHandle);
    await waitForClickable(pin);
    await page.click(pin);
    await page.mouse.move(5, 5);
    await waitForDock(false);
    assert.equal(await preference(), false);
    await floatSize.evaluate(element => element.remove());

    await select([someId]);
    await waitForDock(true);
    await page.click(handle);
    await waitForDock(false);
    await page.mouse.move(5, 5);
    await page.hover(handle);
    await waitForDock(true);
    await page.mouse.move(5, 5);
    await waitForDock(false);
    await select([]);
    await page.waitForFunction(() => window.__paint2.selection.length === 0);
    await select([someId]);
    await waitForDock(true);
    await select([]);
    await waitForDock(false);
    console.log('ok   hover, selection, pin, scroll, zoom, pan, narrow timeline, refresh, short float and unpin');
} catch (error) {
    await page.screenshot({path: path.join(OUT, 'paint-inspector-pin-failure.png')});
    if (page.errs.length) console.error(page.errs);
    throw error;
} finally {
    await browser.close();
}
