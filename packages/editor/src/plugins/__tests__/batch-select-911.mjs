/**
 * GANDI-911：「选择特定积木」插件的拖动 / 复制回归。
 *
 * 在无头 Chrome 里加载构建产物里的积木库（packages/editor/dist/blocks，先跑一次编辑器构建），
 * 装上 code-batch-select 插件，用真实的鼠标和键盘事件操作，然后比较工作区结构。
 *
 *   node packages/editor/src/plugins/__tests__/batch-select-911.mjs
 *
 * 环境变量：CHROME_PATH（默认 /usr/bin/google-chrome）。需要 puppeteer-core 与 esbuild。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const editor = path.resolve(here, '../../..');
const dist = path.join(editor, 'dist/blocks');
const req = createRequire(path.join(editor, 'package.json'));
const puppeteer = (() => {
    try { return req('puppeteer-core'); } catch { return createRequire(path.resolve(editor, '../cli/package.json'))('puppeteer-core'); }
})();
const esbuild = req('esbuild');
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';

if (!fs.existsSync(path.join(dist, 'blockly_compressed_vertical.js'))) {
    console.error('缺少 packages/editor/dist/blocks，请先构建编辑器');
    process.exit(2);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gandi-911-'));
const bundled = await esbuild.build({
    stdin: {contents: "import plugin from '../builtin/code-batch-select'; window.plugin = plugin;", resolveDir: here, loader: 'ts'},
    bundle: true, write: false, platform: 'browser', format: 'iife',
    alias: {'@': path.join(editor, 'src')},
    nodePaths: [path.join(editor, 'node_modules')],
    loader: {'.css': 'empty', '.svg': 'empty', '.png': 'empty'},
    plugins: [{name: 'stub-i18n', setup(b) {
        b.onResolve({filter: /^@\/i18n$/}, () => ({path: 'i18n', namespace: 'stub'}));
        b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({contents: "export const tm = s => s; export const t = (s, p = {}) => { for (const k of Object.keys(p)) s = s.split('{' + k + '}').join(p[k]); return s; };", loader: 'js'}));
    }}],
    logLevel: 'error'
});
fs.writeFileSync(path.join(temp, 'plugin.js'), bundled.outputFiles[0].text);
fs.writeFileSync(path.join(temp, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">
<script src="/blocks/blockly_compressed_vertical.js"></script>
<script src="/blocks/msg/messages.js"></script>
<script src="/blocks/msg/scratch_msgs.js"></script>
<script src="/blocks/blocks_compressed.js"></script>
<script src="/blocks/blocks_compressed_vertical.js"></script>
<script src="/plugin.js"></script>
<style>html,body{margin:0}#host{width:1200px;height:900px}</style></head><body><div id="host"></div>
<script>
window.boot = () => {
  const B = window.Blockly;
  const saved = B.Blocks.defaultToolbox; B.Blocks.defaultToolbox = null;
  window.ws = B.inject(document.getElementById('host'), {toolbox: null, media: '/blocks/media/', scrollbars: false});
  B.Blocks.defaultToolbox = saved;
  window.plugin.setup({blockly: B, workspace: window.ws, settings: {get: (k, f) => f, set() {}}, registerSettings: () => ({dispose() {}})});
};
window.loadXml = xml => {
  window.ws.clear();
  Blockly.Events.disable();
  try { Blockly.Xml.domToWorkspace(Blockly.Xml.textToDom(xml), window.ws); } finally { Blockly.Events.enable(); }
  window.ws.clearUndo();
};
window.dump = () => {
  const desc = b => {
    const sts = [];
    for (const inp of b.inputList) if (inp.type === 3 && inp.connection && inp.connection.targetBlock()) sts.push(inp.name + ':' + chain(inp.connection.targetBlock()).join(','));
    return b.type + (sts.length ? '{' + sts.join(';') + '}' : '');
  };
  const chain = b => { const out = []; while (b) { out.push(desc(b)); b = b.getNextBlock(); } return out; };
  return window.ws.getTopBlocks(true).filter(b => !b.isShadow() && !b.isInsertionMarker()).map(b => chain(b).join(' > ')).sort();
};
window.orphans = () => window.ws.getAllBlocks().filter(b => b.isShadow() && !b.getParent()).length;
</script></body></html>`);

const types = {'.js': 'text/javascript', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif'};
const server = http.createServer((rq, rs) => {
    let p = decodeURIComponent(rq.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = p.startsWith('/blocks/') ? path.join(dist, p.slice('/blocks/'.length)) : path.join(temp, p);
    fs.readFile(file, (err, data) => {
        if (err) { rs.writeHead(404); rs.end(); return; }
        rs.writeHead(200, {'content-type': types[path.extname(file)] || 'application/octet-stream'});
        rs.end(data);
    });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu']});
let passed = 0;
let failed = 0;
try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.setViewport({width: 1200, height: 900});
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.evaluate(() => window.boot());

    const load = async xml => { await page.evaluate(x => window.loadXml(x), xml); await sleep(50); return dump(); };
    const dump = () => page.evaluate(() => window.dump());
    const orphans = () => page.evaluate(() => window.orphans());
    const undo = async () => { await page.evaluate(() => window.ws.undo(false)); await sleep(80); };
    const point = (type, nth = 0) => page.evaluate((type, nth) => {
        const b = window.ws.getAllBlocks().filter(x => x.type === type && !x.isShadow())[nth];
        const r = b.svgPath_.getBoundingClientRect();
        return {x: r.left + 14, y: r.top + 16};
    }, type, nth);
    const click = async (pt, mods = []) => {
        for (const m of mods) await page.keyboard.down(m);
        await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await sleep(30); await page.mouse.up(); await sleep(80);
        for (const m of mods.slice().reverse()) await page.keyboard.up(m);
        await sleep(50);
    };
    const drag = async (pt, dx, dy, mods = []) => {
        for (const m of mods) await page.keyboard.down(m);
        await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await sleep(30);
        for (let i = 1; i <= 8; i++) { await page.mouse.move(pt.x + dx * i / 8, pt.y + dy * i / 8); await sleep(25); }
        await sleep(60);
        await page.mouse.up(); await sleep(150);
        for (const m of mods.slice().reverse()) await page.keyboard.up(m);
        await sleep(120);
    };
    const positions = () => page.evaluate(() => window.ws.getAllBlocks().filter(b => !b.isShadow()).map(b => {
        const p = b.getRelativeToSurfaceXY();
        return {type: b.type, x: Math.round(p.x), y: Math.round(p.y), id: b.id};
    }));
    const test = async (name, fn) => {
        try { await fn(); passed++; console.log('ok -', name); }
        catch (e) { failed++; console.log('not ok -', name); console.log(String(e && e.stack || e)); }
    };
    const same = (actual, expected) => assert.deepEqual([...actual].sort(), [...expected].sort());

    const STACK = '<xml><block type="event_whenflagclicked" x="40" y="40"><next><block type="motion_movesteps">' +
        '<value name="STEPS"><shadow type="math_number"><field name="NUM">10</field></shadow></value>' +
        '<next><block type="control_repeat"><statement name="SUBSTACK"><block type="looks_say"><next><block type="motion_turnright"/></next></block></statement>' +
        '<next><block type="motion_gotoxy"/></next></block></next></block></next></block>' +
        '<block type="looks_show" x="500" y="60"><next><block type="looks_hide"/></next></block></xml>';
    const STACK_DUMP = ['event_whenflagclicked > motion_movesteps > control_repeat{SUBSTACK:looks_say,motion_turnright} > motion_gotoxy', 'looks_show > looks_hide'];
    const NESTED = '<xml><block type="event_whenflagclicked" x="40" y="40"><next><block type="control_repeat"><statement name="SUBSTACK">' +
        '<block type="looks_say"><next><block type="control_forever"><statement name="SUBSTACK"><block type="motion_turnright"><next><block type="looks_hide"/></next></block></statement></block></next></block>' +
        '</statement><next><block type="motion_gotoxy"/></next></block></next></block></xml>';
    const NESTED_DUMP = ['event_whenflagclicked > control_repeat{SUBSTACK:looks_say,control_forever{SUBSTACK:motion_turnright,looks_hide}} > motion_gotoxy'];

    await test('Ctrl+Alt 拖普通积木：只复制这一块，不带后面的', async () => {
        same(await load(STACK), STACK_DUMP);
        await drag(await point('motion_movesteps'), 300, 300, ['Control', 'Alt']);
        same(await dump(), [...STACK_DUMP, 'motion_movesteps']);
        assert.equal(await orphans(), 0);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('Ctrl+Alt 拖 C 形积木：只复制外壳，不带里面和后面的', async () => {
        same(await load(STACK), STACK_DUMP);
        await drag(await point('control_repeat'), 300, 300, ['Control', 'Alt']);
        same(await dump(), [...STACK_DUMP, 'control_repeat']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('Ctrl 单击选中 C 形积木，松开后 Alt 拖：只复制外壳', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('control_repeat'), ['Control']);
        await drag(await point('control_repeat'), 300, 300, ['Alt']);
        same(await dump(), [...STACK_DUMP, 'control_repeat']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('Ctrl 单击选中的普通积木，Alt 拖：只复制这一块（不带后面的）', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('motion_movesteps'), ['Control']);
        await drag(await point('motion_movesteps'), 300, 300, ['Alt']);
        same(await dump(), [...STACK_DUMP, 'motion_movesteps']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('没选中时 Alt 拖：照旧复制这一块连同下面的一串', async () => {
        same(await load(STACK), STACK_DUMP);
        await drag(await point('motion_movesteps'), 300, 300, ['Alt']);
        same(await dump(), [...STACK_DUMP, 'motion_movesteps > control_repeat{SUBSTACK:looks_say,motion_turnright} > motion_gotoxy']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('Ctrl 拖单块：照旧只拖出这一块，上下接上', async () => {
        same(await load(STACK), STACK_DUMP);
        await drag(await point('motion_movesteps'), 300, 300, ['Control']);
        same(await dump(), ['event_whenflagclicked > control_repeat{SUBSTACK:looks_say,motion_turnright} > motion_gotoxy', 'looks_show > looks_hide', 'motion_movesteps']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('Ctrl 单击多块不相邻的积木后拖动：整批一起移动，保持相对位置，原处上下接上', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('motion_movesteps'), ['Control']);
        await click(await point('looks_show'), ['Control']);
        const before = await positions();
        await drag(await point('motion_movesteps'), 200, 400, []);
        same(await dump(), ['event_whenflagclicked > control_repeat{SUBSTACK:looks_say,motion_turnright} > motion_gotoxy', 'looks_hide', 'looks_show', 'motion_movesteps']);
        const after = await positions();
        const mv0 = before.find(b => b.type === 'motion_movesteps');
        const sh0 = before.find(b => b.type === 'looks_show');
        const mv1 = after.find(b => b.type === 'motion_movesteps');
        const sh1 = after.find(b => b.type === 'looks_show');
        assert.equal(mv1.x - mv0.x, 200); assert.equal(mv1.y - mv0.y, 400);
        assert.equal(sh1.x - sh0.x, 200); assert.equal(sh1.y - sh0.y, 400);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('Ctrl 单击多块不相邻的积木后 Alt 拖：复制所有选中的积木，原积木不动', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('motion_movesteps'), ['Control']);
        await click(await point('looks_show'), ['Control']);
        await drag(await point('motion_movesteps'), 200, 400, ['Alt']);
        same(await dump(), [...STACK_DUMP, 'looks_show', 'motion_movesteps']);
        const after = await positions();
        const shows = after.filter(b => b.type === 'looks_show');
        assert.equal(shows.length, 2);
        assert.ok(shows.some(b => b.x === 700 && b.y === 460), 'looks_show 副本保持相对位置');
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('选中 C 形积木和它里面的一块（中间夹着没选的）：移动时夹着的留在原处并接上', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('control_repeat'), ['Control']);
        await click(await point('motion_turnright'), ['Control']);
        await drag(await point('control_repeat'), 300, 350, []);
        same(await dump(), ['event_whenflagclicked > motion_movesteps > looks_say > motion_gotoxy', 'looks_show > looks_hide', 'control_repeat', 'motion_turnright']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('同上，Alt 拖：只复制选中的外壳和里面那块，不带夹层，保持相对位置', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('control_repeat'), ['Control']);
        await click(await point('motion_turnright'), ['Control']);
        await drag(await point('control_repeat'), 300, 350, ['Alt']);
        same(await dump(), [...STACK_DUMP, 'control_repeat', 'motion_turnright']);
        const after = await positions();
        const rep = after.find(b => b.type === 'control_repeat' && b.x === 340);
        const turns = after.filter(b => b.type === 'motion_turnright');
        const copy = turns.find(b => !(b.x === 56 && b.y === 232));
        assert.ok(rep && copy);
        assert.equal(copy.x - rep.x, 16);
        assert.equal(copy.y - rep.y, 96);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('选中外层 C 形和深层积木，中间隔着另一层 C 形：移动 / 复制都不带走夹层', async () => {
        same(await load(NESTED), NESTED_DUMP);
        await click(await point('control_repeat'), ['Control']);
        await click(await point('motion_turnright'), ['Control']);
        await drag(await point('motion_turnright'), 400, 300, []);
        const moved = await dump();
        assert.ok(moved.includes('control_repeat'), '外壳被拖出');
        assert.ok(moved.includes('motion_turnright'), '里面那块被拖出');
        assert.ok(moved.some(s => s.includes('looks_say > control_forever{SUBSTACK:looks_hide}')), '夹层留在原处: ' + moved.join(' | '));
        assert.ok(!moved.some(s => s.startsWith('control_repeat{')), '外壳里不该还装着夹层');
        await undo();
        same(await dump(), NESTED_DUMP);

        same(await load(NESTED), NESTED_DUMP);
        await click(await point('control_repeat'), ['Control']);
        await click(await point('motion_turnright'), ['Control']);
        await drag(await point('control_repeat'), 400, 300, ['Alt']);
        same(await dump(), [...NESTED_DUMP, 'control_repeat', 'motion_turnright']);
        await undo();
        same(await dump(), NESTED_DUMP);
    });

    await test('选中 C 形积木及里面全部积木：整块一起移动', async () => {
        same(await load(STACK), STACK_DUMP);
        for (const t of ['control_repeat', 'looks_say', 'motion_turnright']) await click(await point(t), ['Control']);
        await drag(await point('control_repeat'), 300, 300, []);
        same(await dump(), ['event_whenflagclicked > motion_movesteps > motion_gotoxy', 'looks_show > looks_hide', 'control_repeat{SUBSTACK:looks_say,motion_turnright}']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    await test('选中 C 形积木里相邻的两块，抓住末尾拖：两块一起出来', async () => {
        same(await load(STACK), STACK_DUMP);
        await click(await point('looks_say'), ['Control']);
        await click(await point('motion_turnright'), ['Control']);
        await drag(await point('motion_turnright'), 300, 300, []);
        same(await dump(), ['event_whenflagclicked > motion_movesteps > control_repeat > motion_gotoxy', 'looks_show > looks_hide', 'looks_say > motion_turnright']);
        await undo();
        same(await dump(), STACK_DUMP);
    });

    assert.deepEqual(errors, [], '页面不应有脚本错误');
} finally {
    await browser.close();
    server.close();
    fs.rmSync(temp, {recursive: true, force: true});
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
