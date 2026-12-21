import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// cliErrorCode.ts 是纯函数模块：只有一句类型注解，去掉后可直接当 ESM 加载，
// 这样测试零依赖（不需要安装 esbuild / tsc）。
const source = fs.readFileSync(path.join(desktopDir, 'src/cliErrorCode.ts'), 'utf8')
    .replace('(message: string): string', '(message)');
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const {desktopCliErrorCode} = await import(moduleUrl);

test('passes through real CLI error codes from the Rust bridge message', () => {
    // 这些是 Rust cli.rs / hub 会真实返回的错误码，必须原样透传，
    // 不能被压成 E_NO_DEVICE_HUB（那会把来源校验失败误报成网络问题）。
    for (const code of ['E_ORIGIN', 'E_AUTH', 'E_HOST', 'E_ARGS', 'E_ROUTE',
        'E_DEVICE_AUTH_REQUIRED', 'E_DEVICE_RESPONSE', 'E_NO_DEVICE_HUB']) {
        assert.equal(desktopCliErrorCode(code), code, code);
    }
});

test('extracts the code from a message that carries a human-readable suffix', () => {
    assert.equal(desktopCliErrorCode('E_NO_DEVICE_HUB: missing CLI pairing code'), 'E_NO_DEVICE_HUB');
    assert.equal(desktopCliErrorCode('E_ORIGIN: An exact desktop or loopback editorOrigin is required'), 'E_ORIGIN');
    assert.equal(desktopCliErrorCode('E_AUTH: Local desktop CLI bearer authorization required'), 'E_AUTH');
});

test('falls back to E_NO_DEVICE_HUB when no error code is present', () => {
    assert.equal(desktopCliErrorCode(''), 'E_NO_DEVICE_HUB');
    assert.equal(desktopCliErrorCode('connection refused'), 'E_NO_DEVICE_HUB');
    assert.equal(desktopCliErrorCode('spawn ENOENT'), 'E_NO_DEVICE_HUB');
});

test('does not mistake lowercase or partial tokens for error codes', () => {
    assert.equal(desktopCliErrorCode('e_origin'), 'E_NO_DEVICE_HUB');
    assert.equal(desktopCliErrorCode('ORIGIN'), 'E_NO_DEVICE_HUB');
});

// ---- 端到端链路：hub 返回 E_ORIGIN → 桌面桥接提取 → 编辑器显示专门提示 ----
const repoRoot = path.resolve(desktopDir, '..', '..');
const hostSrc = fs.readFileSync(path.join(desktopDir, 'src/hostBootstrap.ts'), 'utf8');
const editorSrc = fs.readFileSync(path.join(repoRoot, 'packages/editor/src/agent/localMcp.ts'), 'utf8');
const enJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/editor/src/i18n/locales/en.json'), 'utf8'));

test('desktop bridge maps a real E_ORIGIN message to the E_ORIGIN code (regression)', () => {
    // 这是网页授权流程里 hub 真实返回的报文（device-hub.mjs browserOrigin）。
    const rustMessage = 'E_ORIGIN: An exact trusted editor Origin is required';
    const code = desktopCliErrorCode(rustMessage);
    assert.equal(code, 'E_ORIGIN');
    // 修复前这里会被压成 E_NO_DEVICE_HUB：确认旧的一刀切写法已经不在。
    assert.equal(hostSrc.includes("message.includes('E_DEVICE_AUTH_REQUIRED') ? 'E_DEVICE_AUTH_REQUIRED' : 'E_NO_DEVICE_HUB'"), false);
    assert.ok(hostSrc.includes('desktopCliErrorCode(message)'));
});

test('editor shows a dedicated origin-rejected message, not the generic network one', () => {
    // 三处错误映射都要识别 E_ORIGIN。
    const originBranches = editorSrc.match(/failure\??\.code === 'E_ORIGIN' \? ORIGIN_REJECTED/g) ?? [];
    assert.equal(originBranches.length, 3, `expected 3 E_ORIGIN mappings, got ${originBranches.length}`);
    // 专门文案必须存在且有英文翻译，否则用户/国际化都会露馅。
    const zh = 'CLI 拒绝了当前编辑器来源，请检查可信来源设置后重试';
    assert.ok(editorSrc.includes(`tm('${zh}')`));
    assert.ok(enJson[zh], `missing en translation for ${zh}`);
    // 并且这条文案绝不能和误导性的通用文案混为一谈。
    assert.notEqual(enJson[zh], enJson['无法连接 CLI，请检查本机服务或浏览器网络权限']);
});
