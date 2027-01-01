import assert from 'node:assert/strict';
import {build} from 'esbuild';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// GANDI-942：带积木堆参数（%p）的 C 形自制积木，导出 DSL 再导入后最后一个参数变成空槽。
const here = path.dirname(fileURLToPath(import.meta.url));
const bundle = async entry => {
    const {outputFiles} = await build({entryPoints: [path.resolve(here, entry)], bundle: true,
        platform: 'node', format: 'esm', write: false, logLevel: 'silent'});
    return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
};
const {compileDsl, printDsl} = await bundle('../index.ts');
const {printSelectionDsl} = await bundle('../selection.ts');

const source = `define("// %s %c", (text, body) => { body(); });
define("for %p in range( %s %s %s ) %c", (j, a, b, c, body) => {
    looks.say(j);
    body();
});
@at(0, 0) call["// %s %c"]("这是两块c形自制积木", () => {
    call["for %p in range( %s %s %s ) %c"]("j", 8, 4, 1, () => {});
});
`;
const compiled = compileDsl(source);
assert.deepEqual(compiled.diagnostics, []);
const blocks = compiled.blocks;
const prototype = Object.values(blocks).find(b => b.opcode === 'procedures_prototype' && b.mutation.proccode.startsWith('for'));
const ids = JSON.parse(prototype.mutation.argumentids);
assert.equal(prototype.inputs[ids[0]].block && blocks[prototype.inputs[ids[0]].block].opcode, 'argument_reporter_branch');
assert.equal(blocks[prototype.inputs[ids[0]].block].mutation.paramid, ids[0]);
const bodyReporter = Object.values(blocks).find(b => b.opcode === 'argument_reporter_branch' && !b.shadow);
assert.equal(bodyReporter?.mutation?.paramid, ids[0], 'the %p reporter inside define carries its argument id');

// 选中外层调用导出（不带定义），再按粘贴的方式导入：定义从作品里已有的积木（procedureBlocks）找
const root = Object.values(blocks).find(b => b.opcode === 'procedures_call' && b.topLevel);
const exported = printSelectionDsl(blocks, [root.id], {}, {});
assert.match(exported, /call\["for %p in range\( %s %s %s \) %c"\]\("j", "8", "4", "1", \(\) => \{\}\)/);
const pasted = compileDsl(exported, {procedureBlocks: blocks});
assert.deepEqual(pasted.diagnostics, []);
const call = Object.values(pasted.blocks).find(b => b.opcode === 'procedures_call' && b.mutation.proccode.startsWith('for'));
assert.deepEqual(JSON.parse(call.mutation.argumentids), ids, 'the pasted call binds to the existing definition ids');
const literal = id => {
    const input = call.inputs[id];
    const child = input && pasted.blocks[input.block];
    return child ? child.fields.TEXT?.value ?? child.fields.VALUE?.value : undefined;
};
assert.deepEqual([literal(ids[1]), literal(ids[2]), literal(ids[3])], ['8', '4', '1'], 'the last argument survives the round trip');
const oval = pasted.blocks[call.inputs[ids[0]].block];
assert.equal(oval.opcode, 'argument_reporter_branch');
assert.equal(oval.mutation.paramid, ids[0]);
assert.ok(call.inputs[`SUBSTACK${ids[4]}`], 'the C mouth keeps its input');

// 整页打印再编译：文本不变，参数椭圆不变
const printed = printDsl(blocks);
const again = compileDsl(printed, {baseBlocks: blocks});
assert.deepEqual(again.diagnostics, []);
assert.equal(printDsl(again.blocks), printed);
assert.deepEqual(again.blocks, blocks);
console.log('Branch parameter (%p) DSL round trip passed');
