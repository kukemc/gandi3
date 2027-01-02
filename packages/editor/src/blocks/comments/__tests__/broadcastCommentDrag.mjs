import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const blocksRoot = path.resolve(root, '../blocks');
const {JSDOM} = require('jsdom');
const browser = new JSDOM('<!doctype html><body></body>', {url: 'http://localhost', runScripts: 'outside-only'});
Object.assign(globalThis, {window: browser.window, document: browser.window.document,
    DOMParser: browser.window.DOMParser, Node: browser.window.Node, CustomEvent: browser.window.CustomEvent});

for (const file of ['blockly_compressed_vertical.js', 'msg/messages.js', 'msg/scratch_msgs.js',
    'blocks_compressed.js', 'blocks_compressed_vertical.js']) {
    browser.window.eval(fs.readFileSync(path.join(blocksRoot, file), 'utf8'));
}
const compiled = window.Blockly;

const target = {variables: {msg: {name: 'message1', type: 'broadcast_msg'}},
    blocks: {blockToXML(id, comments, blocks) {
        return `<block type="${blocks[id].opcode}"/>`;
    }}};
globalThis.__broadcastCommentTest = {target};
const mocks = {
    '@/i18n': 'export const t = s => s;',
    '@/vm/engine': `export const targetById = () => globalThis.__broadcastCommentTest.target;
        export const engine = {vm: {runtime: {targets: [], getStageForTarget: t => t}}};`,
    '@/dsl/runtimeSchema': 'export const runtimeSchema = () => globalThis.__broadcastCommentTest.schema;',
    '@/dsl/procedureContext': 'export const procedureContext = () => ({});',
    '@/quickadd/dslInsert': 'export const insertDsl = async () => [];',
    '@/ui/toast': 'export const toast = {error: e => {throw e;}};',
    '../blockThumbs': `export const drawBlock = () => ({x: 0, y: 0, width: 60, height: 30,
        node: document.createElementNS('http://www.w3.org/2000/svg', 'g'), dispose() {}});`,
    '../colours': 'export const blocklyColours = () => ({});'
};
const output = await build({stdin: {contents: `
    export {mountSnippet} from './src/blocks/comments/snippetDom';
    export {compileDsl} from './src/dsl/compiler';
    export {exportSchema as schemaOf} from './src/dsl/schema';
    export {printSelectionDsl} from './src/dsl/selection';
    `, resolveDir: root, loader: 'ts'}, bundle: true, write: false, platform: 'node', format: 'esm',
    logLevel: 'silent', plugins: [{name: 'mocks', setup(b) {
        b.onResolve({filter: /.*/}, args => Object.hasOwn(mocks, args.path) ?
            {path: args.path, namespace: 'mock'} : undefined);
        b.onLoad({filter: /.*/, namespace: 'mock'}, args => ({contents: mocks[args.path], loader: 'js'}));
    }}]});
const m = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].contents).toString('base64')}`);
globalThis.__broadcastCommentTest.schema = m.schemaOf(compiled);

const cases = [
    ['wait(1);', 'control_wait'],
    ['const message1 = broadcast("message1"); event.broadcast(message1);', 'event_broadcast'],
    ['const message1 = broadcast("message1"); event.broadcastandwait(message1);', 'event_broadcastandwait'],
    ['const message1 = broadcast("message1"); when.broadcastreceived(message1, () => {});', 'event_whenbroadcastreceived'],
    ['const message1 = broadcast("message1"); event.broadcast(message1, [1, 2]);', 'event_broadcast']
];
for (const [source, opcode] of cases) {
    const initial = m.compileDsl(source);
    assert.deepEqual(initial.diagnostics, [], source);
    const block = Object.values(initial.blocks).find(b => b.topLevel && !b.shadow);
    const dsl = m.printSelectionDsl(initial.blocks, [block.id], {}, {}, globalThis.__broadcastCommentTest.schema,
        {stage: [{id: 'msg', name: 'message1', type: 'broadcast_msg', value: ''}], sprite: []});
    if (opcode !== 'control_wait') assert.match(dsl, /broadcast\("message1"\)/);
    const el = m.mountSnippet({kind: 'blocks', id: opcode, dsl}, () => {}, {documentId: 'target'});
    assert.equal(el.querySelector('pre'), null, `${opcode} should render as a block: ${dsl}`);
    assert.ok(el.querySelector('svg.gc-snip-svg'), opcode);
    assert.equal(el.getAttribute('data-dsl'), dsl, 'dragging the preview out must retain the broadcast declaration');
    el.disposeSnippet();
}
for (const dsl of [
    'const score = sprite.variable("score", 123); looks.say(score);',
    'const m = broadcast("message1");\n@at(0, 0) event.broadcast(m);\n@at(100, 100) wait(1);',
    'const m = broadcast("message1"); const score = sprite.variable("score", 123); event.broadcast(m);'
]) {
    const el = m.mountSnippet({kind: 'blocks', id: 'complex', dsl}, () => {}, {documentId: 'target'});
    assert.equal(el.querySelector('pre')?.textContent, dsl);
    el.disposeSnippet();
}

// 同一段结束逻辑分别验证源码和编辑器实际加载的编译产物。
const source = fs.readFileSync(path.join(blocksRoot, 'core/block_dragger.js'), 'utf8');
const begin = source.indexOf('Blockly.BlockDragger.prototype.endBlockDrag = function');
const end = source.indexOf('Blockly.BlockDragger.prototype.fireDragOutsideEvent_ =', begin);
assert.ok(begin >= 0 && end > begin);
const sourceLibrary = {BlockDragger: function() {}, BlockAnimations: {disconnectUiStop() {}},
    CommentContent: {}, Events: {setGroup() {}}};
sourceLibrary.BlockDragger.callExternal_ = (target, name, args) => target?.[name]?.(...args);
vm.runInNewContext(source.slice(begin, end), {Blockly: sourceLibrary, document,
    goog: {math: {Coordinate: function(x, y) {this.x = x; this.y = y;}}}});

const comment = document.createElement('div');
comment.className = 'scratchCommentForeignObject';
document.body.appendChild(comment);
document.elementsFromPoint = () => [comment];

for (const [label, library] of [['source', sourceLibrary], ['compiled', compiled]]) {
    for (const type of ['control_wait', 'event_broadcast']) {
        const styles = new Set(['blocklyToolboxDelete', 'blocklyToolboxGrab', 'dragStartInWorkspace']);
        const toolbox = {removeStyle: style => styles.delete(style)};
        let frame = 'highlighted';
        const workspace = {dragging: true, resizes: false,
            setDraggingBlock(value) {this.dragging = value;},
            setResizesEnabled(value) {this.resizes = value;},
            getToolbox() {return toolbox;},
            highlightFrameForBlock(value) {frame = value;}};
        const position = {x: 10, y: 20};
        const block = {type, dragging: true, deleting: true, mouseThrough: true, position: null,
            moveOffDragSurface_(xy) {this.position = xy;},
            setMouseThroughStyle(value) {this.mouseThrough = value;},
            setDeleteStyle(value) {this.deleting = value;},
            setDragging(value) {this.dragging = value;}};
        let ended = 0;
        library.CommentContent = {hover() {}, acceptBlock(host, dropped) {
            assert.equal(host, comment);
            assert.equal(dropped, block);
            return true;
        }};
        const dragger = {draggingBlock_: block, workspace_: workspace};
        dragger.startXY_ = position;
        dragger.dragIconData_ = [];
        dragger.cancelExternal_ = () => {};
        dragger.dragIcons_ = function(delta) {
            assert.equal(delta.x, 0);
            assert.equal(delta.y, 0);
            this.iconsRestored = true;
        };
        dragger.fireEndDragEvent_ = outside => {assert.equal(outside, false); ended++;};
        dragger.dragBlock = () => {throw new Error('comment drop must not continue as a normal drop');};
        library.BlockDragger.prototype.endBlockDrag.call(dragger, {type: 'mouseup', clientX: 100, clientY: 100},
            {x: 90, y: 80});
        const context = `${label}: ${type}`;
        assert.equal(block.position, position, context);
        assert.equal(block.dragging, false, context);
        assert.equal(block.deleting, false, context);
        assert.equal(block.mouseThrough, false, context);
        assert.equal(workspace.dragging, false, context);
        assert.equal(workspace.resizes, true, context);
        assert.equal(styles.size, 0, context);
        assert.equal(frame, null, context);
        assert.equal(dragger.iconsRestored, true, context);
        assert.equal(ended, 1, context);
    }
}
// GANDI-959:从积木栏拖出来的积木是这次拖动才新建的,注释收下后要删掉,不能停在
// 积木栏边上;从工作区拖来的积木照旧弹回原处。源码和编译产物各验一遍。
for (const [label, library] of [['source', sourceLibrary], ['compiled', compiled]]) {
    library.BlockDragger.dropOrphanCreate_ = (workspace, blockId) => {
        workspace.droppedOrphans = [...(workspace.droppedOrphans || []), blockId];
    };
    for (const fromFlyout of [true, false]) {
        const workspace = {setDraggingBlock() {}, setResizesEnabled() {}, getToolbox() {return null;},
            undoStack_: []};
        let disposed = 0;
        let recordedDuringDispose = null;
        const block = {id: 'g959', type: 'motion_movesteps', position: null,
            moveOffDragSurface_(xy) {this.position = xy;},
            setMouseThroughStyle() {}, setDeleteStyle() {}, setDragging() {},
            dispose(healStack) {
                disposed++;
                recordedDuringDispose = library.Events.recordUndo;
                assert.equal(healStack, false);
            }};
        library.CommentContent = {hover() {}, acceptBlock() {return true;}};
        const dragger = {draggingBlock_: block, workspace_: workspace, startXY_: {x: 10, y: 20},
            dragIconData_: [], cameFromFlyout_: fromFlyout, cancelExternal_() {}, dragIcons_() {},
            fireEndDragEvent_() {},
            dragBlock() {throw new Error('comment drop must not continue as a normal drop');}};
        library.Events.recordUndo = true;
        library.BlockDragger.prototype.endBlockDrag.call(dragger, {type: 'mouseup', clientX: 100, clientY: 100},
            {x: 90, y: 80});
        const context = `${label}: fromFlyout=${fromFlyout}`;
        if (fromFlyout) {
            assert.equal(disposed, 1, `${context}: the flyout copy must be removed`);
            assert.equal(recordedDuringDispose, false, `${context}: removing it must not record undo`);
            assert.deepEqual(workspace.droppedOrphans, ['g959'], `${context}: its create event must leave the undo stack`);
        } else {
            assert.equal(disposed, 0, `${context}: a workspace block must stay`);
            assert.equal(workspace.droppedOrphans, undefined, context);
        }
        assert.equal(library.Events.recordUndo, true, `${context}: undo recording must be restored`);
        assert.deepEqual(block.position, {x: 10, y: 20}, context);
    }
}
browser.window.close();
console.log('Broadcast comment previews and drag cleanup regressions passed');
