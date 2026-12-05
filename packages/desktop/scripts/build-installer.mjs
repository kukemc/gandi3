/**
 * 打 Gandi 3 桌面版的定制安装包（界面在 installer/ui，样子照项目管理器首页）。
 *
 *   node scripts/build-installer.mjs            # 先完整构建桌面版本体，再打安装包
 *   node scripts/build-installer.mjs --skip-app # 本体已经 build 过（src-tauri/target/release），只打安装包
 *
 * 流程：
 *   1. 构建本体：bundle-cli + `tauri build --no-bundle`（前端会打进 exe）
 *   2. 编一份不带 payload 的 installer → 它就是装进安装目录里的 uninstall.exe
 *   3. 把 Gandi 3.exe、uninstall.exe、resources/ 按 installer/src/payload.rs 的格式压成 payload.bin
 *   4. 带着 payload 再编一次 installer → dist-installer/Gandi-3-Setup-<版本>-x64.exe
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const tauriDir = path.join(desktopDir, 'src-tauri');
const installerDir = path.join(desktopDir, 'installer');
const targetDir = path.join(installerDir, 'target');
const payloadDir = path.join(installerDir, 'payload');
const stageDir = path.join(payloadDir, 'stage');
const outDir = path.join(desktopDir, 'dist-installer');

const skipApp = process.argv.includes('--skip-app');
const version = JSON.parse(fs.readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf8')).version;

const run = (cmd, args, opts = {}) => {
    console.log(`\n> ${cmd} ${args.join(' ')}`);
    const r = spawnSync(cmd, args, {stdio: 'inherit', shell: process.platform === 'win32', ...opts});
    if (r.status !== 0) {
        console.error(`failed: ${cmd} ${args.join(' ')}`);
        process.exit(r.status ?? 1);
    }
};

if (process.platform !== 'win32') {
    console.error('定制安装包目前只做了 Windows。');
    process.exit(1);
}

// 安装器版本跟着本体走（Cargo.lock 里自己那一项也要改，不然下面 --locked 会因为锁文件过期而失败）
const installerToml = path.join(installerDir, 'Cargo.toml');
fs.writeFileSync(
    installerToml,
    fs.readFileSync(installerToml, 'utf8').replace(/^version = ".*"$/m, `version = "${version}"`)
);
const installerLock = path.join(installerDir, 'Cargo.lock');
fs.writeFileSync(
    installerLock,
    fs.readFileSync(installerLock, 'utf8').replace(/(name = "gandi3-setup"\r?\nversion = )".*"/, `$1"${version}"`)
);

// ---------- 1. 本体 ----------
if (!skipApp) {
    run('pnpm', ['--filter', '@gandi3/fx', 'build'], {cwd: path.resolve(desktopDir, '..', '..')});
    run('node', ['scripts/bundle-cli.mjs'], {cwd: desktopDir});
    run('pnpm', ['exec', 'tauri', 'build', '--no-bundle'], {cwd: desktopDir});
}
const appExe = path.join(tauriDir, 'target', 'release', 'gandi3-desktop.exe');
const cliMjs = path.join(tauriDir, 'resources', 'cli', 'gandi-cli.mjs');
for (const f of [appExe, cliMjs]) {
    if (!fs.existsSync(f)) {
        console.error(`缺少 ${f}，先去掉 --skip-app 完整构建一次。`);
        process.exit(1);
    }
}

// ---------- 2. 卸载程序（空 payload） ----------
const cargoEnv = (payload) => ({...process.env, CARGO_TARGET_DIR: targetDir, GANDI3_SETUP_PAYLOAD: payload});
const installerExe = path.join(targetDir, 'release', 'gandi3-setup.exe');
run('cargo', ['build', '--release', '--locked'], {cwd: installerDir, env: cargoEnv(path.join(payloadDir, '__none__'))});

// ---------- 3. payload ----------
fs.rmSync(stageDir, {recursive: true, force: true});
fs.mkdirSync(path.join(stageDir, 'resources', 'cli'), {recursive: true});
fs.copyFileSync(appExe, path.join(stageDir, 'Gandi 3.exe'));
fs.copyFileSync(installerExe, path.join(stageDir, 'uninstall.exe'));
// 和 tauri bundle 的 resources/cli/* 同一个相对位置（见 src-tauri/src/cli.rs resolve_cli_entry）；
// package.json 是 CLI 读自己版本号用的（packages/cli/lib/config.mjs）。
fs.copyFileSync(cliMjs, path.join(stageDir, 'resources', 'cli', 'gandi-cli.mjs'));
const cliPkg = path.join(tauriDir, 'resources', 'package.json');
if (fs.existsSync(cliPkg)) fs.copyFileSync(cliPkg, path.join(stageDir, 'resources', 'package.json'));
fs.copyFileSync(path.resolve(desktopDir, '..', '..', 'LICENSE'), path.join(stageDir, 'LICENSE.txt'));

const files = [];
const walk = (dir) => {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else files.push(p);
    }
};
walk(stageDir);
// 本体 exe 放最后写：中途失败时不会留下一个「看着装好了」的半成品。
files.sort((a, b) => (a.endsWith('Gandi 3.exe') ? 1 : 0) - (b.endsWith('Gandi 3.exe') ? 1 : 0));

const chunks = [];
let total = 0n;
for (const f of files) {
    const rel = path.relative(stageDir, f).split(path.sep).join('/');
    const name = Buffer.from(rel, 'utf8');
    const data = fs.readFileSync(f);
    const head = Buffer.alloc(2 + name.length + 8);
    head.writeUInt16LE(name.length, 0);
    name.copy(head, 2);
    head.writeBigUInt64LE(BigInt(data.length), 2 + name.length);
    chunks.push(head, data);
    total += BigInt(data.length);
    console.log(`  + ${rel} (${(data.length / 1024 / 1024).toFixed(2)} MB)`);
}
console.log('\n压缩 payload …');
const body = zlib.deflateRawSync(Buffer.concat(chunks), {level: 9, memLevel: 9});
const header = Buffer.alloc(16);
header.write('G3PK', 0, 'ascii');
header.writeBigUInt64LE(total, 4);
header.writeUInt32LE(files.length, 12);
const payloadFile = path.join(payloadDir, 'payload.bin');
fs.writeFileSync(payloadFile, Buffer.concat([header, body]));
console.log(`payload: ${(Number(total) / 1024 / 1024).toFixed(1)} MB → ${(body.length / 1024 / 1024).toFixed(1)} MB`);

// ---------- 4. 安装程序 ----------
run('cargo', ['build', '--release', '--locked'], {cwd: installerDir, env: cargoEnv(payloadFile)});
fs.mkdirSync(outDir, {recursive: true});
const outFile = path.join(outDir, `Gandi-3-Setup-${version}-x64.exe`);
fs.copyFileSync(installerExe, outFile);
console.log(`\n安装包：${outFile} (${(fs.statSync(outFile).size / 1024 / 1024).toFixed(1)} MB)`);
