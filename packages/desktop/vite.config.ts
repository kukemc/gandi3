import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Plugin, ProxyOptions} from 'vite';
import {createEditorViteConfig} from '../editor/vite.config';

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const packagerRuntimeDir = path.resolve(desktopDir, '.packager-runtime');
const packagerRuntimePrefix = '/packager-runtime/';

const packagerRuntimeMime = (filePath: string): string => {
    if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
    if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
    if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
    return 'application/octet-stream';
};

/**
 * 为桌面端打包器提供本地构建好的 Gandi 3 运行时：
 *  - dev 时把 /packager-runtime/* 映射到 packages/desktop/.packager-runtime/*；
 *  - build 时把 .packager-runtime/ 拷贝到 dist/packager-runtime/，随桌面包离线分发。
 */
const servePackagerRuntime = (outDir: string): Plugin => ({
    name: 'gandi-desktop-packager-runtime',
    configureServer(server) {
        server.middlewares.use((req, res, next) => {
            const rawUrl = req.url || '';
            const pathname = rawUrl.split('?')[0];
            if (!pathname.startsWith(packagerRuntimePrefix)) {
                next();
                return;
            }
            const rel = pathname.slice(packagerRuntimePrefix.length);
            if (!rel || rel.includes('..') || rel.includes('\\')) {
                res.statusCode = 400;
                res.end('Invalid runtime path');
                return;
            }
            const filePath = path.resolve(packagerRuntimeDir, rel);
            if (!filePath.startsWith(packagerRuntimeDir + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
                res.statusCode = 404;
                res.end('Packager runtime not built. Run "pnpm --filter @gandi3/desktop build:packager-runtime".');
                return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', packagerRuntimeMime(filePath));
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(filePath).pipe(res);
        });
    },
    closeBundle() {
        if (!fs.existsSync(path.join(packagerRuntimeDir, 'manifest.json'))) {
            console.warn('[packager-runtime] Missing .packager-runtime/manifest.json; skipping copy.');
            return;
        }
        const target = path.join(outDir, 'packager-runtime');
        fs.rmSync(target, {recursive: true, force: true});
        fs.cpSync(packagerRuntimeDir, target, {recursive: true});
    }
});
const DEV_HOST = '127.0.0.1';
const DEV_PORT = 5174;
const COLLAB_PREFIX = '/api/collab';

/**
 * 桌面端 dev 直连线上协作服务：设置 GANDI_DEV_COLLAB_PROXY=<协作服务地址>（比如 https://example.com/api/collab）
 * 后，dev server 把 http://127.0.0.1:5174/api/collab/* （含 WebSocket）转发过去，客户端改连这个同源地址。
 * 转发时把 Origin 换成正式安装包的 https://tauri.localhost，线上不用为本机开发源放宽 CORS。
 * 只在 dev server 里生效，正式构建不受影响。
 */
const devCollabTarget = (process.env.GANDI_DEV_COLLAB_PROXY ?? '').trim().replace(/\/+$/, '');
const DESKTOP_ORIGIN = 'https://tauri.localhost';

const collabProxy = (target: string): Record<string, ProxyOptions> => {
    const upstream = new URL(target);
    const upstreamPath = upstream.pathname.replace(/\/+$/, '');
    return {
        [COLLAB_PREFIX]: {
            target: upstream.origin,
            changeOrigin: true,
            secure: true,
            ws: true,
            rewrite: p => upstreamPath + p.slice(COLLAB_PREFIX.length),
            configure: proxy => {
                proxy.on('proxyReq', req => {
                    if (req.getHeader('origin')) req.setHeader('origin', DESKTOP_ORIGIN);
                    req.removeHeader('referer');
                });
                proxy.on('proxyReqWs', req => {
                    if (req.getHeader('origin')) req.setHeader('origin', DESKTOP_ORIGIN);
                });
                proxy.on('proxyRes', res => {
                    // 线上按 tauri.localhost 回 CORS 头；同源请求用不到，去掉免得浏览器对不上源而报错。
                    delete res.headers['access-control-allow-origin'];
                    delete res.headers['access-control-allow-credentials'];
                    // 307 到对象存储的预签名地址保持原样；指回协作服务自己的跳转改成走本机代理。
                    const loc = res.headers.location;
                    if (loc && loc.startsWith(target)) {
                        res.headers.location = COLLAB_PREFIX + loc.slice(target.length);
                    }
                });
            }
        }
    };
};

if (devCollabTarget) {
    process.env.VITE_COLLAB_URL = `http://${DEV_HOST}:${DEV_PORT}${COLLAB_PREFIX}`;
}

export default createEditorViteConfig({
    hostBootstrapPath: path.resolve(desktopDir, 'src', 'hostBootstrap.ts'),
    host: DEV_HOST,
    port: DEV_PORT,
    strictPort: true,
    clearScreen: false,
    extraFsAllow: [desktopDir],
    extraAliases: {
        '/@gandi-desktop': desktopDir
    },
    // 窗口按钮不等编辑器本体：启动画面那几秒也要能关、能拖（见 src/windowChrome.ts）。
    earlyScripts: ['/@gandi-desktop/src/windowChromeEntry.ts'],
    extraHtmlEntries: {
        launcher: path.resolve(desktopDir, 'launcher.html')
    },
    cacheDir: path.resolve(desktopDir, 'node_modules', '.vite'),
    outDir: path.resolve(desktopDir, 'dist'),
    extraPlugins: [servePackagerRuntime(path.resolve(desktopDir, 'dist'))],
    ...(devCollabTarget ? {proxy: collabProxy(devCollabTarget)} : {})
});
