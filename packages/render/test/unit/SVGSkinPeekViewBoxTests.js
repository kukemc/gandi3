const test = require('tap').test;

/*
 * setSVG 不再当场解析整份 SVG，只从根元素的属性里读 viewBox（SVGSkin.peekViewBox）。读不准的写法必须返回 null、
 * 退回当场解析，否则尺寸、旋转中心会和整份解析之后的不一样。这里只验「哪些写法认、哪些不认」；数值本身交给
 * 浏览器的 viewBox 解析（单精度逐位累加），这里用一个假的 <svg> 元素代替：按 fround 读四个数。
 * 真实作品里的逐张对照（两千多张、尺寸 / 旋转中心 / 像素都一样）在浏览器里跑，见 assets 报告。
 */
global.window = {};
global.document = {
    createElement: () => ({getContext: () => {}}),
    createElementNS: () => {
        const element = {
            _value: '',
            setAttribute (name, value) {
                this._value = value;
            },
            get viewBox () {
                const [x, y, width, height] = this._value.trim().split(/[\s,]+/).map(n => Math.fround(Number(n)));
                return {baseVal: {x, y, width, height}};
            }
        };
        return element;
    }
};

const SVGSkin = require('../../src/SVGSkin');
const peek = SVGSkin.peekViewBox;

test('最常见的写法：读出四个数', t => {
    t.same(peek('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20" viewBox="0,0,10,20"><g/></svg>'),
        {x: 0, y: 0, width: 10, height: 20});
    t.same(peek('<svg viewBox="-5 2.5 1e2 .5" width="1" height="1"/>'), {x: -5, y: 2.5, width: 100, height: 0.5});
    // 单引号、属性之间换行
    t.same(peek("<svg\n  version='1.1'\n  viewBox='1 2 3 4'\n>"), {x: 1, y: 2, width: 3, height: 4});
    t.end();
});

test('根元素前面的 XML 声明、注释、BOM 可以跳过', t => {
    t.same(peek('﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator: x -->\n<svg viewBox="0 0 1 1">'),
        {x: 0, y: 0, width: 1, height: 1});
    t.end();
});

test('读不准的写法一律退回当场解析', t => {
    // DOCTYPE 里可能声明实体
    t.equal(peek('<!DOCTYPE svg [<!ENTITY a "1">]><svg viewBox="0 0 1 1">'), null);
    // 带前缀的根元素、不是 svg 的根元素
    t.equal(peek('<svg:svg viewBox="0 0 1 1">'), null);
    t.equal(peek('<html viewBox="0 0 1 1">'), null);
    t.equal(peek('<svgx viewBox="0 0 1 1">'), null);
    // 不是 SVG 的命名空间（fixupSvgString 只在没写 xmlns 时补）
    t.equal(peek('<svg xmlns="http://example.com" viewBox="0 0 1 1">'), null);
    // 没有 viewBox（规整要按 getBBox 量）、写了两遍、值里有实体
    t.equal(peek('<svg width="1" height="1">'), null);
    t.equal(peek('<svg viewBox="0 0 1 1" viewBox="0 0 2 2">'), null);
    t.equal(peek('<svg viewBox="0 0 &#49; 1">'), null);
    // 不是四个普通数字、宽高为负
    t.equal(peek('<svg viewBox="0 0 1">'), null);
    t.equal(peek('<svg viewBox="0 0 1 1 1">'), null);
    t.equal(peek('<svg viewBox="0 0 1px 1">'), null);
    t.equal(peek('<svg viewBox="0 0 -1 1">'), null);
    t.equal(peek('<svg viewBox="0 0 1. 1">'), null);
    // 属性写法读不懂（没加引号）、根元素没写完
    t.equal(peek('<svg viewBox=0 width="1">'), null);
    t.equal(peek('<svg viewBox="0 0 1 1"'), null);
    t.equal(peek('<?xml version="1.0"'), null);
    t.equal(peek(null), null);
    t.end();
});

test('关掉延后解析的开关存在、默认开', t => {
    t.equal(SVGSkin.DEFER_PARSE, true);
    t.end();
});
