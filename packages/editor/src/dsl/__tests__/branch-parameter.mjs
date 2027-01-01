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

// Bugbot（PR #42）三条：拖进调用 C 口的 %p 椭圆按 paramid 认；「执行」上的积木堆参数格要一起往返
const clone = value => JSON.parse(JSON.stringify(value));
const prototypesOf = table => Object.values(table).filter(b => b.opcode === 'procedures_prototype');
const idsOf = (table, prefix) => JSON.parse(prototypesOf(table).find(b => b.mutation.proccode.startsWith(prefix)).mutation.argumentids);
const draggedOval = (id, name, paramid, parent) => ({id, opcode: 'argument_reporter_branch', parent, next: null, inputs: {},
    fields: {VALUE: {name: 'VALUE', value: name}}, shadow: false, topLevel: false,
    mutation: {tagName: 'mutation', children: [], paramid}});
const dragged = table => Object.values(table).filter(b => b.opcode === 'argument_reporter_branch' && !b.shadow);

// 1. define 里嵌套调用另一个 %p 积木，两边的积木堆参数同名：拖进里层 C 口的椭圆仍是里层那个参数
{
    const base = compileDsl(`define("outer %p %c", (j, body) => {
    call["inner %p %c"]("j", () => {
        looks.say("x");
    });
    body();
});
define("inner %p %c", (j, body) => {
    body();
});
`);
    assert.deepEqual(base.diagnostics, []);
    const table = clone(base.blocks);
    const innerIds = idsOf(table, 'inner');
    const outerIds = idsOf(table, 'outer');
    const nested = Object.values(table).find(b => b.opcode === 'procedures_call');
    const say = table[nested.inputs[`SUBSTACK${innerIds[1]}`].block];
    table.nestedOval = draggedOval('nestedOval', 'j', innerIds[0], say.id);
    say.inputs.MESSAGE = {name: 'MESSAGE', block: 'nestedOval', shadow: say.inputs.MESSAGE.shadow};
    const text = printDsl(table);
    assert.match(text, /call\["inner %p %c"\]\("j", \(j\) => \{\s*looks\.say\(j\)/,
        'the oval dragged into the nested mouth is printed as that mouth callback parameter');
    const fresh = compileDsl(text);
    assert.deepEqual(fresh.diagnostics, []);
    const freshInner = idsOf(fresh.blocks, 'inner');
    const freshOuter = idsOf(fresh.blocks, 'outer');
    const reporters = dragged(fresh.blocks);
    assert.equal(reporters.length, 1);
    assert.equal(reporters[0].mutation?.paramid, freshInner[0], 'nested mouth oval keeps the inner %p id');
    assert.notEqual(reporters[0].mutation?.paramid, freshOuter[0]);
    assert.equal(printDsl(fresh.blocks), text);
    assert.notEqual(innerIds[0], outerIds[0]);
}

// 2. 顶层调用（不在 define 里）的 C 口里拖进 %p 椭圆：打印再编译后 paramid 还在
{
    const base = compileDsl(`define("inner %p %c", (k, body) => {
    body();
});
@at(0, 0) call["inner %p %c"]("k", () => {
    looks.say("y");
});
`);
    assert.deepEqual(base.diagnostics, []);
    const table = clone(base.blocks);
    const innerIds = idsOf(table, 'inner');
    const top = Object.values(table).find(b => b.opcode === 'procedures_call' && b.topLevel);
    const say = table[top.inputs[`SUBSTACK${innerIds[1]}`].block];
    table.topOval = draggedOval('topOval', 'k', innerIds[0], say.id);
    say.inputs.MESSAGE = {name: 'MESSAGE', block: 'topOval', shadow: say.inputs.MESSAGE.shadow};
    const text = printDsl(table);
    assert.match(text, /call\["inner %p %c"\]\("k", \(k\) => \{\s*looks\.say\(k\)/);
    const fresh = compileDsl(text);
    assert.deepEqual(fresh.diagnostics, []);
    const reporters = dragged(fresh.blocks);
    assert.equal(reporters.length, 1);
    assert.equal(reporters[0].mutation?.paramid, idsOf(fresh.blocks, 'inner')[0],
        'the oval dragged into a top-level call mouth keeps its paramid');
    assert.equal(printDsl(fresh.blocks), text);
}

// 3. 「执行 (身体)」上按参数 id 命名的积木堆参数格：打印成 body(...)，编译回来还是那几格
{
    const base = compileDsl(`define("inner %p %c", (k, body) => {
    body();
});
`);
    assert.deepEqual(base.diagnostics, []);
    const table = clone(base.blocks);
    const innerIds = idsOf(table, 'inner');
    const runner = Object.values(table).find(b => b.opcode === 'procedures_run_branch');
    runner.mutation = {tagName: 'mutation', children: [], argumentids: JSON.stringify([innerIds[0]]), argumentnames: JSON.stringify(['k'])};
    runner.inputs[innerIds[0]] = {name: innerIds[0], block: 'runnerValue', shadow: 'runnerValue'};
    table.runnerValue = {id: 'runnerValue', opcode: 'text', parent: runner.id, next: null, inputs: {},
        fields: {TEXT: {name: 'TEXT', value: '7'}}, shadow: true, topLevel: false};
    const text = printDsl(table);
    assert.match(text, /body\("7"\)/, 'runner branch-parameter inputs are printed');
    const fresh = compileDsl(text);
    assert.deepEqual(fresh.diagnostics, []);
    const freshIds = idsOf(fresh.blocks, 'inner');
    const freshRunner = Object.values(fresh.blocks).find(b => b.opcode === 'procedures_run_branch');
    const input = freshRunner.inputs[freshIds[0]];
    assert.ok(input, 'the runner keeps its branch-parameter input');
    assert.equal(fresh.blocks[input.block].fields.TEXT.value, '7');
    assert.deepEqual(JSON.parse(freshRunner.mutation.argumentids), [freshIds[0]]);
    assert.equal(printDsl(fresh.blocks), text);
    const based = compileDsl(text, {baseBlocks: table});
    assert.deepEqual(based.diagnostics, []);
    assert.equal(printDsl(based.blocks), text);
}
// Bugbot（PR #42）四条 Medium：孤儿调用的 C 口、null 输入、清空「执行」参数、口的形参不遮住外层标识符
const runnerOf = table => Object.values(table).find(b => b.opcode === 'procedures_run_branch');
const dsl = (...lines) => lines.join('\n') + '\n';

// 4. 定义被删掉的孤儿调用，C 口里的 %p 椭圆仍能原样编译回去
{
    const base = compileDsl(dsl('define("lost %p %c", (k, body) => { body(); });',
        '@at(0, 0) call["lost %p %c"]("k", (k) => {', '    looks.say(k);', '});'));
    assert.deepEqual(base.diagnostics, []);
    const table = {};
    const walk = id => {
        if (!id || table[id] || !base.blocks[id]) return;
        const block = clone(base.blocks[id]);
        table[id] = block;
        for (const input of Object.values(block.inputs)) { walk(input.block); walk(input.shadow); }
        walk(block.next);
    };
    walk(Object.values(base.blocks).find(b => b.opcode === 'procedures_call' && b.topLevel).id);
    const text = printDsl(table);
    assert.match(text, /call\["lost %p %c"\]\("k", \(\w+\) => \{\s*looks\.say\(\w+\)/);
    const based = compileDsl(text, {baseBlocks: table});
    assert.deepEqual(based.diagnostics, []);
    assert.deepEqual(based.blocks, table, 'an unchanged orphan call keeps its mouth callback and parameter ovals');
    assert.equal(printDsl(based.blocks), text);

    const wrong = compileDsl('@at(0, 0) call["lost %p %c"]((x) => {}, () => {});', {baseBlocks: table});
    assert.ok(wrong.diagnostics.some(item => item.code === 'E_SLOT_TYPE'),
        'a parameterized callback is still invalid in a value slot of an orphan call');
}

// 5. 「执行」上缺少的输入打印成 null，编译回来仍然没有这个输入
{
    const base = compileDsl(dsl('define("inner %p %p %c", (k, l, body) => {', '    body("7", "8");', '});'));
    assert.deepEqual(base.diagnostics, []);
    const original = printDsl(base.blocks);
    const runnerIds = idsOf(base.blocks, 'inner');
    for (const missing of [[0], [1], [0, 1]]) {
        const table = clone(base.blocks);
        for (const index of missing) delete runnerOf(table).inputs[runnerIds[index]];
        const text = printDsl(table);
        const expected = ['"7"', '"8"'].map((value, index) => missing.includes(index) ? 'null' : value);
        const callText = 'body(' + expected.join(', ') + ')';
        assert.ok(text.includes(callText), text);
        const based = compileDsl(text, {baseBlocks: table});
        assert.deepEqual(based.diagnostics, []);
        assert.equal(printDsl(based.blocks), text);
        assert.deepEqual(runnerOf(based.blocks).inputs, runnerOf(table).inputs);

        const fresh = compileDsl(text);
        assert.deepEqual(fresh.diagnostics, []);
        assert.equal(printDsl(fresh.blocks), text);

        // 把原有的值改成 null：这一格要删掉，不能留下旧值
        const edited = compileDsl(original.replace('body("7", "8")', callText), {baseBlocks: base.blocks});
        assert.deepEqual(edited.diagnostics, []);
        assert.equal(printDsl(edited.blocks), text);
    }
}

// 6. body(...) 改成 body()：清掉原来的参数格和 mutation 里的记录
{
    const empty = compileDsl(dsl('define("inner %p %c", (k, body) => {', '    body();', '});'));
    const base = compileDsl(dsl('define("inner %p %c", (k, body) => {', '    body(operator.join("a", "b"));', '});'));
    assert.deepEqual(empty.diagnostics, []);
    assert.deepEqual(base.diagnostics, []);
    const cleared = compileDsl(printDsl(base.blocks).replace(/body\(.*\);/, 'body();'), {baseBlocks: base.blocks});
    assert.deepEqual(cleared.diagnostics, []);
    assert.match(printDsl(cleared.blocks), /\bbody\(\);/);
    assert.equal(runnerOf(cleared.blocks).id, runnerOf(base.blocks).id);
    assert.deepEqual(runnerOf(cleared.blocks).inputs, {});
    assert.deepEqual(runnerOf(cleared.blocks).mutation, runnerOf(empty.blocks).mutation);
    assert.deepEqual(Object.values(cleared.blocks).filter(b => b.opcode === 'operator_join'), [],
        'removed branch-parameter values do not leave their blocks behind');

    // 没有 mutation、只有输入的旧「执行」同样清空
    const legacy = clone(base.blocks);
    delete runnerOf(legacy).mutation;
    const legacyText = printDsl(legacy);
    assert.match(legacyText, /\bbody\(.+\);/);
    const legacyCleared = compileDsl(legacyText.replace(/body\(.*\);/, 'body();'), {baseBlocks: legacy});
    assert.deepEqual(legacyCleared.diagnostics, []);
    assert.deepEqual(runnerOf(legacyCleared.blocks).inputs, {});
}

// 7. 外层的 %s、%n、%b、%c 参数和改名后的形参 arg1，不会被口的回调形参遮住
{
    const cases = [
        {type: 's', name: 'k', usage: formal => 'looks.say(' + formal + ');', opcode: 'argument_reporter_string_number'},
        {type: 'n', name: 'k', usage: formal => 'looks.say(' + formal + ');', opcode: 'argument_reporter_string_number'},
        {type: 'b', name: 'k', usage: formal => 'control.if(' + formal + ', () => {});', opcode: 'argument_reporter_boolean'},
        {type: 'c', name: 'k', usage: formal => formal + '();', opcode: 'procedures_run_branch'},
        {type: 's', name: 'arg1', usage: formal => 'looks.say(' + formal + ');', opcode: 'argument_reporter_string_number'},
        {type: 's', name: 'arg1', inner: 'arg1', usage: formal => 'looks.say(' + formal + ');', opcode: 'argument_reporter_string_number'},
    ];
    for (const item of cases) {
        const renamed = item.name === 'arg1';
        const outerName = renamed ? 'outer value' : item.name;
        const innerName = item.inner ?? (renamed ? 'unnamed inner' : item.name);
        const formal = item.name;
        const inner = 'inner %p[' + innerName + '] %c';
        const base = compileDsl(dsl(
            'define("outer %' + item.type + '[' + outerName + '] %c", (' + formal + ', outerBody) => {',
            '    call["inner %p %c"]("' + innerName + '", (innerValue) => {',
            '        looks.say(innerValue);',
            '        ' + item.usage(formal),
            '    });',
            '    outerBody();',
            '});',
            'define("' + inner + '", (innerValue, body) => {',
            '    body();',
            '});'));
        assert.deepEqual(base.diagnostics, [], item.type + ' ' + item.name);
        const text = printDsl(base.blocks);
        const callbacks = [...text.matchAll(/call\["inner[^\n]*?\("[^\n]*?", \((\w+)\) =>/g)];
        assert.equal(callbacks.length, 1, text);
        assert.notEqual(callbacks[0][1], formal, text);
        for (const result of [compileDsl(text, {baseBlocks: base.blocks}), compileDsl(text)]) {
            assert.deepEqual(result.diagnostics, [], text);
            assert.equal(printDsl(result.blocks), text);
            const outer = Object.values(result.blocks).filter(b => b.opcode === item.opcode && !b.shadow &&
                String(b.fields.VALUE?.value) === outerName);
            assert.equal(outer.length, 1, 'the outer parameter keeps its binding: ' + text);
            const call = Object.values(result.blocks).find(b => b.opcode === 'procedures_call');
            const innerId = JSON.parse(call.mutation.argumentids)[0];
            assert.deepEqual(dragged(result.blocks).map(b => b.mutation?.paramid), [innerId]);
        }
    }
}

// 8. Bugbot（PR #42）：新插入的孤儿调用保留 DSL 里写的 %p 参数名，不改成 argN
{
    const base = compileDsl(dsl('define("lost %p %p %c", (k, l, body) => { body(); });',
        '@at(0, 0) call["lost %p %p %c"]("k", "l", () => {});'));
    assert.deepEqual(base.diagnostics, []);
    const table = {};
    const walk = id => {
        if (!id || table[id] || !base.blocks[id]) return;
        const block = clone(base.blocks[id]);
        table[id] = block;
        for (const input of Object.values(block.inputs)) { walk(input.block); walk(input.shadow); }
        walk(block.next);
    };
    const original = Object.values(base.blocks).find(b => b.opcode === 'procedures_call' && b.topLevel);
    walk(original.id);
    const text = printDsl(table);
    const orphanIds = JSON.parse(original.mutation.argumentids);

    for (const labels of [['k', 'l'], ['new label', '另一个'], ['', '0.10'], ['12', 'arg2']]) {
        const added = text + '@at(100, 100)\ncall["lost %p %p %c"](' + labels.map(label => JSON.stringify(label)).join(', ') +
            ', (x, y) => {\n    looks.say(x);\n});\n';
        const result = compileDsl(added, {baseBlocks: table});
        assert.deepEqual(result.diagnostics, [], added);
        const inserted = Object.values(result.blocks).find(b => b.opcode === 'procedures_call' && b.topLevel && !table[b.id]);
        assert.ok(inserted, 'the new orphan call is inserted');
        assert.deepEqual(JSON.parse(inserted.mutation.argumentids), orphanIds);
        labels.forEach((label, index) => {
            const input = inserted.inputs[orphanIds[index]];
            const oval = result.blocks[input.block];
            assert.equal(oval.opcode, 'argument_reporter_branch');
            assert.equal(oval.shadow, true);
            assert.equal(input.shadow, input.block);
            assert.equal(oval.fields.VALUE.value, label, 'the new orphan call keeps the written %p label');
            assert.equal(oval.mutation.paramid, orphanIds[index]);
        });
        const inside = dragged(result.blocks);
        assert.equal(inside.length, 1);
        assert.equal(inside[0].mutation.paramid, orphanIds[0]);
        assert.equal(inside[0].fields.VALUE.value, labels[0]);

        const reprinted = printDsl(result.blocks);
        const printedLabels = [...reprinted.matchAll(/call\["lost %p %p %c"\]\(("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*")/g)]
            .map(match => [JSON.parse(match[1]), JSON.parse(match[2])]);
        assert.deepEqual(printedLabels, [['k', 'l'], labels], reprinted);
        const second = compileDsl(reprinted, {baseBlocks: result.blocks});
        assert.deepEqual(second.diagnostics, []);
        assert.equal(printDsl(second.blocks), reprinted);
        for (const id of Object.keys(table)) assert.deepEqual(result.blocks[id], table[id], 'existing orphan blocks stay unchanged');
    }

    const numeric = compileDsl(text + '@at(100, 100) call["lost %p %p %c"](0.10, text("abc"), () => {});\n',
        {baseBlocks: table});
    assert.deepEqual(numeric.diagnostics, []);
    assert.ok(printDsl(numeric.blocks).includes('call["lost %p %p %c"]("0.10", "abc", () => {})'), printDsl(numeric.blocks));

    // 参数格里塞了别的积木：保留那块积木，底下的椭圆沿用已有孤儿调用的参数名
    const covered = compileDsl(text + '@at(100, 100) call["lost %p %p %c"](operator.join("a", "b"), "second", () => {});\n',
        {baseBlocks: table});
    assert.deepEqual(covered.diagnostics, []);
    const coveredCall = Object.values(covered.blocks).find(b => b.opcode === 'procedures_call' && b.topLevel && !table[b.id]);
    const coveredInput = coveredCall.inputs[orphanIds[0]];
    assert.equal(covered.blocks[coveredInput.block].opcode, 'operator_join');
    const coveredOval = covered.blocks[coveredInput.shadow];
    assert.equal(coveredOval.opcode, 'argument_reporter_branch');
    assert.equal(coveredOval.fields.VALUE.value, 'k');
    assert.equal(covered.blocks[coveredCall.inputs[orphanIds[1]].block].fields.VALUE.value, 'second');
}

console.log('Branch parameter (%p) DSL round trip passed');
