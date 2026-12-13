/*
 * 舞台缩放的规则：铺满面板、整数倍适应、手动倍率、像素对齐，以及滚轮 / 快捷键的一步。
 * stageZoom.ts 不依赖 React、VM 和 DOM，直接打包了断言。跑法（在 packages/editor 下）：
 *
 *   node src/stage/__tests__/stageZoom.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const {outputFiles} = await build({
    entryPoints: [path.join(here, '../stageZoom.ts')], bundle: true, platform: 'node', format: 'esm',
    write: false, logLevel: 'silent'
});
const Z = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

/** 640 × 360 的舞台：反馈里说的 100% / 200% / 300% 就是 640×360 / 1280×720 / 1920×1080。 */
const STAGE = {width: 640, height: 360};
/** 绘制缓冲一条边最多多少屏幕像素（vm/engine.ts 的 STAGE_BUFFER_MAX_PX）。 */
const CAP = 8192;
const choice = (mode, scale = 1, pixelAlign = false) => ({mode, scale, pixelAlign});
const resolve = (zoom, fit, dpr, stage = STAGE) => Z.resolveScale(zoom, fit, dpr, stage, CAP);
const step = (current, direction, dpr, pixelAlign = false, stage = STAGE) =>
    Z.stepScale(current, direction, dpr, stage, pixelAlign, CAP);

let n = 0;
const test = (name, fn) => {
    fn();
    n++;
    console.log(`ok   ${name}`);
};

test('铺满面板：面板多大画面就多大，倍率不取整（一直以来的做法）', () => {
    assert.equal(resolve(choice('fit'), 1.125, 1), 1.125);
    assert.equal(resolve(choice('fit'), 1.125, 2), 1.125);
    assert.equal(resolve(choice('fit'), 0.75, 1), 0.75);
});

test('铺满面板 + 像素对齐：退到放得下的那一档，1 个舞台像素是整数个屏幕像素', () => {
    assert.equal(resolve(choice('fit', 1, true), 1.125, 1), 1);
    assert.equal(resolve(choice('fit', 1, true), 2.4, 1), 2);
    // 高分屏上半档也行：150% 是 1 个舞台像素对 3 个屏幕像素
    assert.equal(resolve(choice('fit', 1, true), 1.8, 2), 1.5);
    assert.equal(resolve(choice('fit', 1, true), 2.999, 1.5), 8 / 3);
    // 放不下 100% 也按 100% 画：再小就不是整数个屏幕像素了，多出来的让面板滚
    assert.equal(resolve(choice('fit', 1, true), 0.75, 1), 1);
    assert.equal(resolve(choice('fit', 1, true), 0.75, 2), 0.5);
});

test('整数倍适应：能放下的最大整数倍，放不下 100% 也按 100%', () => {
    assert.equal(resolve(choice('fitInteger'), 1.125, 1), 1);
    assert.equal(resolve(choice('fitInteger'), 2.9, 1), 2);
    assert.equal(resolve(choice('fitInteger'), 3, 1), 3);
    assert.equal(resolve(choice('fitInteger'), 0.4, 1), 1);
    // 1.5 倍屏上 300% 是 4.5 个屏幕像素，对不齐；开着像素对齐就退到 200%
    assert.equal(resolve(choice('fitInteger', 1, true), 2.9, 1.5), 2);
    assert.equal(resolve(choice('fitInteger', 1, true), 3.2, 1.5), 2);
    // 1.25 倍屏上 1、2、3 倍都不是整数个屏幕像素：只能照像素对齐的规矩退到 240%（3 个屏幕像素）
    assert.equal(resolve(choice('fitInteger', 1, true), 3.2, 1.25), 2.4);
});

test('手动倍率：照填的来，夹在上下限之间；开了像素对齐就吸到最近的一档', () => {
    assert.equal(resolve(choice('manual', 2), 1.125, 1), 2);
    assert.equal(resolve(choice('manual', 1.7), 1.125, 1), 1.7);
    assert.equal(resolve(choice('manual', 1.7, true), 1.125, 1), 2);
    assert.equal(resolve(choice('manual', 1.7, true), 1.125, 2), 1.5);
    // 下限：没开对齐是 10%，开了就是 1 个屏幕像素对 1 个舞台像素
    assert.equal(resolve(choice('manual', 0.01), 1.125, 1), 0.1);
    assert.equal(resolve(choice('manual', 0.01, true), 1.125, 1), 1);
    assert.equal(resolve(choice('manual', 0.01, true), 1.125, 2), 0.5);
    // 上限：绘制缓冲一条边不超过 8192 个屏幕像素。4096 格的舞台最多 2 倍
    assert.equal(resolve(choice('manual', 4), 1, 1, {width: 4096, height: 4096}), 2);
    assert.equal(resolve(choice('manual', 4, true), 1, 1.5, {width: 4096, height: 4096}), 4 / 3);
});

test('滚轮 / 快捷键的一步：不在整数倍上就先吸到整数倍，之后每次一整倍', () => {
    assert.equal(step(1.125, 1, 1), 2);
    assert.equal(step(1.125, -1, 1), 1);
    assert.equal(step(2, 1, 1), 3);
    assert.equal(step(3, -1, 1), 2);
    // 100% 是下限：再按缩小不会跳到 10%
    assert.equal(step(1, -1, 1), 1);
    // 手动填到 100% 以下的：缩小不会把它放大，放大先回到 100%
    assert.equal(step(0.5, -1, 1), 0.5);
    assert.equal(step(0.5, 1, 1), 1);
});

test('滚轮 / 快捷键的一步 + 像素对齐：每次 1 个屏幕像素（像素比是 1 时就是整数倍）', () => {
    assert.equal(step(2, -1, 2, true), 1.5);
    assert.equal(step(1, -1, 2, true), 0.5);
    assert.equal(step(0.5, -1, 2, true), 0.5);
    assert.equal(step(1.5, 1, 2, true), 2);
    // 1.5 倍屏：200% 是 3 个屏幕像素，下一档是 4 个
    assert.equal(step(2, 1, 1.5, true), 8 / 3);
    // 上限同样管着步进
    assert.equal(step(2, 1, 1, false, {width: 4096, height: 4096}), 2);
});

test('对齐的判据和读数', () => {
    assert.equal(Z.isPixelAligned(1.5, 2), true);
    assert.equal(Z.isPixelAligned(2, 1.5), true);
    assert.equal(Z.isPixelAligned(1.125, 1), false);
    assert.equal(Z.alignDown(2.4, 1), 2);
    assert.equal(Z.alignNearest(1.7, 2), 1.5);
    assert.equal(Z.percentOf(1.125), 112.5);
    assert.equal(Z.percentOf(2 / 3), 66.7);
});

test('存档：只留认得出来的值，改了才惊动人', () => {
    assert.deepEqual(Z.getStageZoom(), {mode: 'fit', scale: 1, pixelAlign: false});
    let calls = 0;
    const off = Z.onStageZoomChanged(() => calls++);
    Z.setStageZoom({mode: 'manual', scale: 2});
    assert.deepEqual(Z.getStageZoom(), {mode: 'manual', scale: 2, pixelAlign: false});
    assert.equal(calls, 1);
    // 没变就不惊动人
    Z.setStageZoom({mode: 'manual', scale: 2});
    assert.equal(calls, 1);
    // 手改坏的值：模式不认识、倍率不是正数，都退回出厂
    Z.setStageZoom({mode: 'nope', scale: -1, pixelAlign: 'yes'});
    assert.deepEqual(Z.getStageZoom(), {mode: 'fit', scale: 1, pixelAlign: false});
    // 实际倍率由面板报过来
    Z.reportStageScale(2);
    assert.equal(Z.getStageScale(), 2);
    Z.reportStageScale(2);
    assert.equal(Z.getStageScale(), 2);
    off();
});

console.log(`\n${n} 项全部通过`);
