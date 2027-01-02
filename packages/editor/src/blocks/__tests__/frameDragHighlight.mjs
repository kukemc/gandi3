// node src/blocks/__tests__/frameDragHighlight.mjs
// 同时验证源码和编辑器实际加载的编译产物。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {JSDOM} = require('jsdom');
const blocks = new URL('../../../../blocks/', import.meta.url);
const browser = new JSDOM('<!doctype html><body></body>', {url: 'http://localhost', runScripts: 'outside-only'});
for (const file of ['blockly_compressed_vertical.js', 'msg/messages.js', 'msg/scratch_msgs.js',
    'blocks_compressed.js', 'blocks_compressed_vertical.js']) {
    browser.window.eval(fs.readFileSync(new URL(file, blocks), 'utf8'));
}

const source = {WorkspaceSvg: function() {}, Workspace: function() {}, Block: function() {},
    InsertionMarkerManager: function() {}};
const END = String.fromCharCode(10) + '};' + String.fromCharCode(10);
const context = {Blockly: source, goog: {provide() {}, require() {}}};
const files = {
    block_dragger: ['Blockly.BlockDragger = function', 'Blockly.BlockDragger.prototype.isSourceFrame_ =',
        'Blockly.BlockDragger.prototype.hasIncomingFollower_ ='],
    workspace_svg: ['Blockly.WorkspaceSvg.prototype.highlightFrameForBlock ='],
    workspace: ['Blockly.Workspace.prototype.frameForDrop =', 'Blockly.Workspace.prototype.updateFrameMembership ='],
    block: ['Blockly.Block.prototype.getSelfFrame =', 'Blockly.Block.prototype.getTopFrame ='],
    frame: ['Blockly.Frame.prototype.getBlockAnchor =', 'Blockly.Frame.prototype.containsAnchorOf =']
};
source.Frame = function() {};
for (const [file, starts] of Object.entries(files)) {
    const text = fs.readFileSync(new URL('core/' + file + '.js', blocks), 'utf8');
    for (const start of starts) {
        const begin = text.indexOf(start);
        assert.ok(begin >= 0, start);
        const end = text.indexOf(END, begin);
        assert.ok(end > begin, start);
        vm.runInContext(text.slice(begin, end + 4), vm.createContext(context));
    }
}

browser.window.Blockly.InsertionMarkerManager = function() {};

for (const [label, B] of [['source', source], ['compiled', browser.window.Blockly]]) {
    const ws = {topFrames_: [], highlightedFrame_: null,
        frameForDrop: B.Workspace.prototype.frameForDrop,
        updateFrameMembership: B.Workspace.prototype.updateFrameMembership,
        highlightFrameForBlock: B.WorkspaceSvg.prototype.highlightFrameForBlock};
    const frame = (id, left, top, right, bottom) => {
        const f = {id, workspace: ws, rect_: {left, top, right, bottom}, rendered: true,
            locked: false, isCollapsed: false, highlighted: false, members: new Set(),
            getBlockAnchor: B.Frame.prototype.getBlockAnchor,
            containsAnchorOf: B.Frame.prototype.containsAnchorOf,
            setHighlighted(value) { this.highlighted = value; },
            addBlock(b) { b.frame_ = this; this.members.add(b); },
            removeBlock(b) { b.frame_ = null; this.members.delete(b); },
            fitToContents() {}};
        ws.topFrames_.push(f);
        return f;
    };
    const A = frame('A', 0, 0, 200, 200);
    const C = frame('C', 150, 0, 300, 200);
    const D = frame('D', 400, 0, 600, 200);
    const block = (x, y, owner = null) => {
        const b = Object.assign(Object.create(B.Block.prototype), {
            workspace: ws, x, y, width: 10, height: 10, frame_: null, parentBlock_: null,
            getRelativeToSurfaceXY() { return {x: this.x, y: this.y}; },
            getRemovableToFrame() { return !this.parentBlock_; },
            getRootBlock() { let r = this; while (r.parentBlock_) r = r.parentBlock_; return r; },
            initIconData() { return []; }});
        if (owner) owner.addBlock(b);
        return b;
    };
    const hover = (d, x, y, expected, message) => {
        Object.assign(d.draggingBlock_, {x, y});
        ws.highlightFrameForBlock(d.draggingBlock_, d);
        assert.equal(ws.highlightedFrame_, expected, label + ': ' + message);
        for (const f of ws.topFrames_) assert.equal(f.highlighted, f === expected, label + ': ' + message);
    };
    const drop = (b, expected) => {
        ws.highlightFrameForBlock(null);
        ws.updateFrameMembership([b]);
        assert.equal(b.frame_, expected, label + ': membership after drop');
    };

    const top = block(20, 20, A);
    let d = new B.BlockDragger(top, ws);
    hover(d, 40, 40, null, 'own frame');
    hover(d, 160, 40, null, 'overlap keeps original owner');
    hover(d, 250, 40, C, 'exclusive part of overlapping frame');
    hover(d, 700, 40, null, 'bare workspace');
    hover(d, 450, 40, D, 'another frame');
    hover(d, 40, 40, null, 'return to own frame in same drag');
    drop(top, A);

    const child = block(20, 40);
    child.parentBlock_ = top;
    d = new B.BlockDragger(child, ws);
    child.parentBlock_ = null;
    hover(d, 60, 60, null, 'detached child stays in original frame');
    hover(d, 450, 60, D, 'detached child over another frame');
    hover(d, 60, 60, null, 'detached child returns');
    drop(child, A);

    // 空白工作区和积木栏拖出的积木开始时都不属于任何代码框。
    for (const origin of ['workspace', 'flyout']) {
        const incoming = block(700, 100);
        d = new B.BlockDragger(incoming, ws);
        d.cameFromFlyout_ = origin === 'flyout';
        hover(d, 80, 80, A, origin + ' -> A');
        drop(incoming, A);
    }

    const other = block(450, 100, D);
    d = new B.BlockDragger(other, ws);
    hover(d, 460, 100, null, 'another frame internally');
    hover(d, 90, 100, A, 'D -> A');
    drop(other, A);

    d = new B.BlockDragger(other, ws);
    hover(d, 700, 100, null, 'move out');
    drop(other, null);
    d = new B.BlockDragger(other, ws);
    hover(d, 90, 100, A, 'after leaving, dragging back is a new entry');
    drop(other, A);

    const follower = block(300, 180);
    d = new B.BlockDragger(top, ws);
    d.highlightFollowers_ = [{block: follower, frame: null, dx: 0, dy: 100}];
    hover(d, 40, 40, A, 'mixed selection brings an outside block in');
    d.highlightFollowers_[0].frame = A;
    hover(d, 40, 40, null, 'same-frame multi-selection');
    ws.highlightFrameForBlock(null);
    assert.equal(ws.highlightedFrame_, null);
}
browser.window.close();
console.log('frameDragHighlight: source and compiled highlighting and drop membership passed');
