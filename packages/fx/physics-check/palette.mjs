// 与 VM 的变体和展开机制联测，确保合并的只是工具箱入口，旧脚本参数和事件值不变。
import assert from 'node:assert/strict';
import prepareVariants from '../../vm/src/extension-support/block-variants.js';
import expandable from '../../vm/src/extension-support/expandable-blocks.js';
import {createBlockText} from '../core/src/l10n.js';
import {markActorBlocks} from '../core/src/targets.js';
import {physicsBlocks, physicsMethods} from '../physics/src/blocks.js';
import {lightingBlocks, lightingMethods} from '../lighting/src/blocks.js';
import {particleBlocks, particleMethods} from '../particles/src/blocks.js';
import {EN} from '../particles/src/blocks-en.js';

const events = new Map();
const layouts = {
    gandiPhysics: {
        dashXY: 'SPEED', blast: 'RADIUS', setSurface: 'FROM', fillLiquid: 'WIDTH', injectLiquid: 'X VX',
        makeFlowWater: 'WIDTH', pourWater: 'AMOUNT', placeRope: 'X1 SEGMENTS', placeBridge: 'X1 SAG',
        pinNodes: 'X ACTION', placeField: 'KIND'
    },
    gandiLighting: {setSurface: 'KEY*'},
    gandiParticles: {trailOn: 'COLOR', trailAt: 'X1 COLOR'}
};
const placeholders = text => Array.from(text.matchAll(/\[(\w+)\]/g), m => m[1]);
const palette = (id, make, counts) => {
    const makeIn = locale => {
        const runtime = {getOriginalFormatMessage: () => ({setup: () => ({locale})})};
        return {id, ...make({runtime, text: createBlockText(runtime, {en: EN})})};
    };
    const inspect = (info, english) => {
        const ops = new Map(), variants = prepareVariants(info), rowKeys = {};
        let sections = 0, visible = 0, total = 0;
        for (const b of info.blocks) {
            if (typeof b === 'string') {
                assert.match(b, sections ? /^---.+\|fold-closed$/ : /^---.+\|fold$/);
                if (english) assert.doesNotMatch(b, /[\u4e00-\u9fff]/);
                sections++;
                continue;
            }
            if (!b.opcode) continue;
            assert.ok(!ops.has(b.opcode));
            const group = variants.get(b.opcode), args = Object.keys(b.arguments || {});
            if (b.layout) {
                assert.equal(/[\u4e00-\u9fff]/.test(b.layout.summary), !english, b.opcode);
                const text = group?.find(item => item.opcode === b.opcode).text || b.text;
                let last = -1;
                rowKeys[b.opcode] = b.layout.rows.map(({before, repeat}) => {
                    const index = text.indexOf(repeat ? '[EXPAND]' : '[' + before + ']');
                    assert.ok(index > last, b.opcode);
                    if (repeat) assert.ok(b.expandable.slot.some(member => member.name === before));
                    else assert.ok(args.includes(before));
                    last = index;
                    return before + (repeat ? '*' : '');
                }).join(' ');
            }
            ops.set(b.opcode, args);
            if (!group || group[0].opcode === b.opcode) {
                total++;
                if (sections === 1) visible++;
            }
            if (group) {
                const {label, text} = group.find(item => item.opcode === b.opcode);
                if (english) assert.doesNotMatch(label + text, /[\u4e00-\u9fff]/);
                assert.deepEqual(placeholders(text).filter(key => key !== 'VARIANT'), args, b.opcode);
                if (b.opcode === 'platformer') assert.equal(group[0].slots.DIR, 'X');
                assert.equal(new Set(group.map(item => item.label)).size, group.length);
                assert.ok(!b.arguments.VARIANT);
            }
            if (b.blockType === 'hat') {
                if (english) assert.doesNotMatch(b.text + b.tooltip, /[\u4e00-\u9fff]/);
                const [spec] = expandable.applyExpandable(b, info);
                assert.equal(spec.start, 0);
                assert.equal(spec.members[0].shadow.type, 'ccw_hat_parameter');
                assert.deepEqual(placeholders(b.text), args);
                assert.equal(spec.max, new Set(spec.defaults.PARAM).size);
                if (english) assert.deepEqual(spec.defaults.PARAM, events.get(b.opcode));
                else events.set(b.opcode, spec.defaults.PARAM);
            }
        }
        assert.equal(variants.size, info.blockVariants.flat().length);
        assert.deepEqual(rowKeys, layouts[id]);
        assert.deepEqual([ops.size, sections, info.blockVariants.length, total, visible], counts, id);
        return ops;
    };
    assert.deepEqual(inspect(makeIn('zh-cn'), false), inspect(makeIn('en'), true));
};
palette('gandiPhysics', physicsBlocks, [89, 18, 8, 80, 10]);
palette('gandiLighting', lightingBlocks, [36, 5, 5, 27, 8]);
palette('gandiParticles', particleBlocks, [24, 6, 2, 20, 7]);
const addProps = {opcode: 'props', blockType: 'command', filter: ['sprite'],
    expandable: {slot: [{name: 'VALUE', type: 'number'}]}};
const withTarget = {...addProps, arguments: {TARGET: {type: 'string'}}};
const hat = {...addProps, blockType: 'hat'};
markActorBlocks([addProps, withTarget, hat], () => false);
assert.equal(addProps.targetable, true);
assert.ok(!withTarget.targetable && !hat.targetable);

const sent = [];
const runtime = {
    startHats (opcode, fields, target, params, scene) {
        sent.push({name: opcode.split('_')[1], target, params, scene});
    },
    gandiTargetId: t => t.dolly
};
const check = (name, ...values) => {
    const call = sent.shift();
    assert.equal(call.name, name);
    assert.deepEqual(events.get(name).map(key => call.params[key]), values);
    return call;
};
const a = {sprite: {name: 'A'}, dolly: 'alpha'}, b = {sprite: {name: 'B'}, dolly: '0'};
const objects = new Map([['a', {target: a}], ['b', {target: b}]]);
const physics = {...physicsMethods, runtime, controller: {objects, worlds: new Map()}};
const contact = {a: 'a', b: 'b', x: 10.4567, y: 0, nx: 0.8, ny: -0.6};
physics.dispatch({...contact, type: 'begin'});
const first = check('whenHit', '0', 'B', 10.457, 0, 0.8, -0.6);
assert.equal(first.target, a);
assert.equal(physics.hitValue({PROP: 'targetId'}, {thread: {hatParam: first.params}}), '0');
assert.equal(check('whenHit', 'alpha', 'A', 10.457, 0, -0.8, 0.6).target, b);
physics.dispatch({...contact, type: 'impact', impulse: 7});
check('whenImpact', '0', 7, 10.457, 0, 0.8, -0.6);
check('whenImpact', 'alpha', 7, 10.457, 0, -0.8, 0.6);
physics.dispatch({type: 'character', kind: 'stomp', a: 'a', b: 'b'});
check('whenHit', '0', 'B', '', '', '', '');
check('whenHit', 'alpha', 'A', '', '', '', '');
physics.dispatch({type: 'jointBreak', force: 300, torque: 80});
check('whenJointBreak', 300, 80);
physics.dispatch({type: 'liquid', object: 'a', phase: 'leave', liquidName: 'pool', ratio: 0, previousRatio: 0.25});
check('whenLiquid', 'pool', 0, 0.25);
physics.dispatch({type: 'softTear', edges: 2, addedNodes: 3});
check('whenSoftTear', 2, 3);
const particles = {...particleMethods, runtime, controller: {state: {assets: []}}};
particles.dispatchNotify([{target: b, name: 'burst', stage: {sceneId: 'scene'}, effect: 'fx', x: 0, y: 3.456, vx: 4, vy: 3}]);
const particle = check('whenNotify', 0, 3.46, '0', 5, 53.13, 'fx');
assert.equal(particle.scene, 'scene');
assert.equal(particles.notifyValue({PROP: 'direction'}, {thread: {hatParam: particle.params}}), 53.13);
const light = {...lightingMethods, lighting: {brightnessOf: () => 75}};
const util = {thread: {}, target: a};
assert.equal(light.whenBrightness({OP: 'above', VALUE: 50}, util), true);
assert.equal(util.thread.hatParam[events.get('whenBrightness')[0]], 75);
assert.equal(sent.length, 0);
console.log('物理、光照与粒子的双语分组、联动和事件参数通过');
