import type {IncomingMessage, ServerResponse} from 'node:http';
import {defineConfig, type BuildOptions, type PluginOption, type ProxyOptions} from 'vite';
import react from '@vitejs/plugin-react';
import {webpackLoaderCompat, webpackLoaderCompatEsbuild} from './vite-plugin-webpack-loaders';
import {engineStaleWarning} from './vite-plugin-engine-stale';
import {uiScale} from './vite-plugin-ui-scale';
import {colorMixCompat} from './vite-plugin-color-mix';
import {asyncVorbis} from './vite-plugin-vorbis';
import path from 'node:path';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** 同一个 workspace 里的兄弟包（packages/<名字>）。 */
const pkg = (...p: string[]) => path.resolve(here, '..', ...p);

// The engine packages are consumed as source from the workspace rather than
// installed copies, so changing them shows up here without a publish.
const VM = pkg('vm');
const RENDER = pkg('render');
// pnpm serves Monaco's CSS font from its resolved package, outside the editor root.
const CODICON = createRequire(import.meta.url).resolve('monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf');
/*
 * GANDI_BLOCKS_DIR 指到别处就用别处的积木库产物。
 *
 * packages/blocks 的编译产物有时是半成品（2026-09-06 那次把拖动弄坏了，还随手部署上线了）。
 * 发布时把这个变量指到一份验过的产物（比如从上一个好的提交里取出来的那三个文件），
 * 构建就不碰工作区里的那份。
 */
const BLOCKS = process.env.GANDI_BLOCKS_DIR ? path.resolve(process.env.GANDI_BLOCKS_DIR) : pkg('blocks');

/**
 * The compiled blocks, copied into the build.
 *
 * packages/blocks is loaded as plain scripts rather than imported (see
 * src/blocks/loadBlockly), so the bundler never sees those files and would not
 * put them anywhere.  The dev server reads them straight out of packages/blocks; a build has to carry its own copy, or the editor opens to a page
 * that cannot make a workspace.
 */
const BLOCKS_DIR = 'blocks';

/** 要随编译产物一起带走、也一起算版本号的那几个文件。 */
const BLOCK_FILES = [
    'blockly_compressed_vertical.js',
    'blocks_compressed.js',
    'blocks_compressed_vertical.js',
    path.join('msg', 'messages.js'),
    path.join('msg', 'scratch_msgs.js')
];

/**
 * 积木产物的内容指纹，拼在脚本地址后面当 `?v=`。
 *
 * 这几个文件**名字里没有哈希**（它们是 Closure 编好的成品，照原名拷过去），而
 * 页面里其余的 JS 都是 Vite 带哈希的。结果是部署之后：index.html 不缓存、新的
 * index-xxxx.js 拿到了，积木那几个却还是浏览器缓存里的旧版 —— 新应用配旧积木，
 * 积木栏当场报错。用户得清缓存或者换浏览器才好，而这两件事没人愿意做。
 *
 * 换个地址就换一份缓存：内容变了指纹就变，浏览器自然去取新的；内容没变的话地址
 * 也没变，照旧命中缓存，不会平白多下 1.9 MB。
 *
 * 只在构建时算。开发服务器直接读旁边的仓库，本来就不缓存。
 */
const blocksVersion = (): string => {
    try {
        const hash = createHash('sha1');
        for (const file of BLOCK_FILES) {
            hash.update(fs.readFileSync(path.join(BLOCKS, file)));
        }
        return hash.digest('hex').slice(0, 10);
    } catch {
        // 读不到就不带版本号：地址退回原样，和以前一个行为。
        return '';
    }
};

const copyBlocks = (fallbackOutDir = 'dist') => {
    // 跟着 Vite 最后定下来的输出目录走：命令行的 --outDir（部署脚本用 dist-editor）不经过这里的参数，
    // 按参数拷的话积木库落在 dist/blocks，线上编辑器打开就是「积木加载失败」（2026-12-12 上线过一次）。
    let outDir = fallbackOutDir;
    return {
        name: 'gandi-copy-blocks',
        apply: 'build' as const,
        configResolved(config: {build: {outDir: string}}) {
            outDir = config.build.outDir;
        },
        closeBundle() {
            const baseOut = path.isAbsolute(outDir) ? outDir : path.join(here, outDir);
            const out = path.join(baseOut, BLOCKS_DIR);
            const files = BLOCK_FILES;
            for (const file of files) {
                const from = path.join(BLOCKS, file);
                const to = path.join(out, file);
                fs.mkdirSync(path.dirname(to), {recursive: true});
                fs.copyFileSync(from, to);
            }
            // The icons and cursors Blockly asks for by URL.
            fs.cpSync(path.join(BLOCKS, 'media'), path.join(out, 'media'), {recursive: true});
            const size = files.reduce(
                (n, file) => n + fs.statSync(path.join(out, file)).size, 0
            );
            // eslint-disable-next-line no-console
            console.log(`  copied blocks -> ${path.relative(here, baseOut) || '.'}/${BLOCKS_DIR} ` +
                `(${(size / 1048576).toFixed(1)} MB of script + media)`);
        }
    };
};

/*
 * 嵌入包（`vite build --mode embed`，见 src/embed/index.ts）：给别的网站同页挂载用。
 *
 *  - 入口是 `gandi3.js`，名字固定，宿主按这个名字 import；其余文件带内容哈希，可以钉死缓存。
 *  - base 是相对的：脚本、样式、worker 都按入口脚本自己的地址找，放在宿主的哪个目录下都行。
 *  - public 里只带运行要的几样。音色库两百多兆不带：默认那套走 CDN，本地那几套宿主要的话自己放。
 */
const EMBED_OUT = 'dist-embed';
const EMBED_PUBLIC = ['engine', 'tilemap', 'solid', 'examples'];
const EMBED_ROLLUP: NonNullable<BuildOptions['rollupOptions']> = {
    /*
     * 编辑器本体（boot.tsx）也是一个入口，而不只是 gandi3.js 动态 import 出来的 chunk：
     * 当成 chunk 时 Rollup 拆出来的公共 chunk 互相引用，模块求值顺序和独立页面不一样，
     * 模块顶层读 engine 的地方（scenes/thumbnails 等）会在引擎建好之前跑到。
     * 设成入口后拆包的样子和独立页面（main.tsx 入口）一致。
     */
    input: {
        gandi3: path.resolve(here, 'src/embed/index.ts'),
        editor: path.resolve(here, 'src/boot.tsx'),
        // 播放器同理：gandi3-player.js 是给宿主 import 的固定名字。
        'gandi3-player': path.resolve(here, 'src/player/index.ts'),
        runner: path.resolve(here, 'runner.html')
    },
    // 应用构建默认不保留入口的导出，嵌入包的入口就是给人 import 的。
    preserveEntrySignatures: 'exports-only',
    output: {
        entryFileNames: chunk => ['gandi3', 'gandi3-player'].includes(chunk.name) ?
            `${chunk.name}.js` : 'assets/[name]-[hash].js'
    }
};

const copyPublic = (outDir: string, dirs: string[]) => ({
    name: 'gandi-copy-public',
    apply: 'build' as const,
    closeBundle() {
        for (const dir of dirs) {
            fs.cpSync(path.join(here, 'public', dir), path.join(here, outDir, dir), {recursive: true});
        }
    }
});

/** 开发时从 models/ 直接给出智能识别的模型（scripts/fetch-models.mjs 下载），构建不带它。 */
const serveModels = () => ({
    name: 'gandi-models',
    apply: 'serve' as const,
    configureServer(server: {middlewares: {use: (at: string, fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void}}) {
        server.middlewares.use('/models/', (req, res, next) => {
            const file = path.join(here, 'models', path.basename((req.url ?? '').split('?')[0]));
            if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
                next();
                return;
            }
            const type = {'.js': 'text/javascript', '.wasm': 'application/wasm'}[path.extname(file)] ?? 'application/octet-stream';
            res.writeHead(200, {'Content-Type': type, 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-cache'});
            fs.createReadStream(file).pipe(res);
        });
    }
});

export interface EditorViteOptions {
    /** 替换编辑器的宿主启动模块（例如桌面壳注入 window.GandiEditorHost）。 */
    hostBootstrapPath?: string;
    /** 独立开发端口（如桌面版用 5174，避免和网页版 5173 冲突）。 */
    port?: number;
    host?: string | boolean;
    strictPort?: boolean;
    clearScreen?: boolean;
    /** 额外允许 Vite dev server 读取的目录（如 packages/desktop）。 */
    extraFsAllow?: string[];
    /** 额外路径别名（例如桌面端将 /@gandi-desktop 映射到 packages/desktop）。 */
    extraAliases?: Record<string, string>;
    /** 额外虚拟 HTML 入口（名称 -> 真实 HTML 文件路径，例如 launcher -> packages/desktop/launcher.html）。 */
    extraHtmlEntries?: Record<string, string>;
    /** 独立的预打包缓存目录，避免 Web Dev 与 Desktop Dev 并行运行时冲突。 */
    cacheDir?: string;
    /** 自定义生产构建输出目录（如 packages/desktop/dist）。 */
    outDir?: string;
    /**
     * 塞进编辑器 index.html 的额外模块脚本，排在编辑器本体之前、没有别的依赖要等，
     * 在启动画面阶段就跑（例如桌面壳的窗口按钮）。值是 vite 能解析的路径。
     */
    earlyScripts?: string[];
    /** 开发服务器的反向代理（例如桌面端 dev 把 /api/collab 转到线上协作服务）。 */
    proxy?: Record<string, ProxyOptions>;
    /** 额外 Vite 插件（例如桌面端挂载打包器运行时静态目录）。 */
    extraPlugins?: PluginOption[];
}

const injectEarlyScripts = (scripts: string[]) => ({
    name: 'gandi-early-scripts',
    transformIndexHtml: {
        order: 'pre' as const,
        handler(html: string, ctx: {filename: string}) {
            if (path.basename(ctx.filename) !== 'index.html') return html;
            const main = '<script type="module" src="/src/main.tsx"></script>';
            const tags = scripts.map(src => `<script type="module" src="${src}"></script>`).join('');
            return html.replace(main, `${tags}${main}`);
        }
    }
});

const virtualHtmlEntries = (entries: Record<string, string>) => {
    const byVirtual = new Map<string, string>();
    const byRoute = new Map<string, string>();
    for (const [name, realPath] of Object.entries(entries)) {
        byVirtual.set(path.resolve(here, `${name}.html`), realPath);
        byRoute.set(`/${name}.html`, realPath);
    }
    return {
        name: 'gandi-virtual-html-entries',
        configureServer(server: {
            middlewares: {use: (fn: (req: {url?: string}, res: {statusCode: number; setHeader: (k: string, v: string) => void; end: (s: string) => void}, next: () => void) => void) => void};
            transformIndexHtml: (url: string, html: string) => Promise<string>;
        }) {
            server.middlewares.use((req, res, next) => {
                const rawUrl = req.url ?? '';
                const pathname = rawUrl.split('?')[0];
                const realPath = byRoute.get(pathname);
                if (!realPath) {
                    next();
                    return;
                }
                const html = fs.readFileSync(realPath, 'utf8');
                void server.transformIndexHtml(rawUrl, html).then(transformed => {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'text/html; charset=utf-8');
                    res.end(transformed);
                }).catch(() => next());
            });
        },
        resolveId(id: string) {
            const normalized = path.resolve(id);
            return byVirtual.has(normalized) ? normalized : null;
        },
        load(id: string) {
            const realPath = byVirtual.get(path.resolve(id));
            return realPath ? fs.readFileSync(realPath, 'utf8') : null;
        }
    };
};

const replaceHostBootstrap = (targetPath: string) => ({
    name: 'gandi-host-bootstrap',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
        if (source === '@/client/hostBootstrap') return targetPath;
        if (importer && (source === './client/hostBootstrap' || source === './hostBootstrap')) {
            const resolved = path.resolve(path.dirname(importer), source);
            if (resolved === path.resolve(here, 'src', 'client', 'hostBootstrap')) return targetPath;
        }
        return null;
    }
});

export const createEditorViteConfig = (options: EditorViteOptions = {}) => defineConfig(({command, mode}) => {
    const resolvedOutDir = mode === 'embed' ? EMBED_OUT : (options.outDir ?? 'dist');
    return {
        root: here,
        ...(options.cacheDir ? {cacheDir: options.cacheDir} : {}),
        ...(options.clearScreen === undefined ? {} : {clearScreen: options.clearScreen}),
        plugins: [
            ...(options.hostBootstrapPath ? [replaceHostBootstrap(options.hostBootstrapPath)] : []),
            ...(options.extraHtmlEntries ? [virtualHtmlEntries(options.extraHtmlEntries)] : []),
            ...(options.earlyScripts?.length ? [injectEarlyScripts(options.earlyScripts)] : []),
            asyncVorbis(), webpackLoaderCompat(), react(), copyBlocks(resolvedOutDir),
            ...(mode === 'embed' ? [copyPublic(EMBED_OUT, EMBED_PUBLIC)] : []),
            ...(options.extraPlugins ?? []),
            serveModels(),
            engineStaleWarning([VM, RENDER])
        ],
        ...(mode === 'embed' ? {base: './', publicDir: false as const} : {}),
        // 界面大小：样式表里的像素乘上 --g-ui，见 vite-plugin-ui-scale.ts 和 src/ui/uiScale.ts。
        css: {postcss: {plugins: [uiScale(path.resolve(here, 'src')), colorMixCompat(path.resolve(here, 'src'))]}},
        resolve: {
            alias: {
                '@': path.resolve(here, 'src'),
                ...(options.extraAliases ?? {}),
                // scratch-render's package.json names a main that is not in the
                // tree, so point at the entry directly.
                'scratch-render': path.join(RENDER, 'src', 'index.js'),
                'scratch-vm': path.join(VM, 'src', 'index.js'),
                'scratch-blocks': path.join(BLOCKS, 'shim', 'vertical.js'),
                /*
                 * The editor and the VM must share one instance of these, not each
                 * load its own; the editor declares them itself (package.json) and
                 * this pins the VM's requires to the same copy.
                 */
                'scratch-storage': path.resolve(here, 'node_modules', 'scratch-storage'),
                'scratch-audio': path.resolve(here, 'node_modules', 'scratch-audio'),
                'scratch-svg-renderer': path.resolve(here, 'node_modules', '@turbowarp', 'scratch-svg-renderer')
            },
            dedupe: ['react', 'react-dom']
        },
        define: {
            // scratch-vm and friends are written for a bundler that defines these.
            'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
            'process.env.DEBUG': 'false',
            global: 'globalThis',
            /*
             * Where the compiled blocks bundles are; they are loaded as scripts
             * rather than imported, see src/blocks/loadBlockly.
             *
             * The dev server reads them straight out of packages/blocks, so
             * rebuilding the blocks and reloading picks the new build up.  A build
             * carries its own copy beside itself; see copyBlocks above.
             */
            __BLOCKS_BASE__: JSON.stringify(
                command === 'build' ?
                    `./${BLOCKS_DIR}` :
                    `/@fs/${BLOCKS.split(path.sep).join('/')}`
            ),
            // 积木产物的内容指纹，见 blocksVersion。开发时是空串。
            __BLOCKS_VERSION__: JSON.stringify(command === 'build' ? blocksVersion() : ''),
            // 打包那天的日期，「关于」页上显示。开发时是空串，那一行不画。
            __BUILD_DATE__: JSON.stringify(command === 'build' ? new Date().toISOString().slice(0, 10) : '')
        },
        optimizeDeps: {
            // Let the Vorbis compatibility transform see the original module in dev.
            exclude: ['spessasynth_core', 'spessasynth_lib', 'stb-vorbis'],
            // The engine is CommonJS.  In a build the commonjs plugin handles
            // that, but the dev server does not transform files outside
            // node_modules, so these are pre-bundled by name -- the aliases above
            // point the optimizer at the workspace packages.
            include: [
                'react', 'react-dom',
                'scratch-vm', 'scratch-render', 'scratch-storage', 'scratch-audio'
            ],
            esbuildOptions: {
                define: {global: 'globalThis'},
                plugins: [webpackLoaderCompatEsbuild()]
            }
        },
        server: {
            port: options.port ?? 5173,
            ...(options.host === undefined ? {} : {host: options.host}),
            ...(options.strictPort === undefined ? {} : {strictPort: options.strictPort}),
            ...(options.proxy ? {proxy: options.proxy} : {}),
            fs: {
                // Reading source out of the other workspace packages.
                allow: [here, VM, RENDER, BLOCKS, CODICON, ...(options.extraFsAllow ?? [])]
            }
        },
        // Workers are started with {type: 'module'}, and the agent sandbox worker
        // loads QuickJS with a dynamic import, which an iife worker cannot split.
        worker: {
            plugins: () => [webpackLoaderCompat()],
            format: 'es'
        },
        build: {
            target: 'es2020',
            sourcemap: mode !== 'cli',
            ...(mode === 'cli' ? {reportCompressedSize: false} : {}),
            outDir: resolvedOutDir,
            ...(options.outDir && mode !== 'embed' ? {emptyOutDir: true} : {}),
            // runner.html：AI 的后台舞台（同源 iframe 里的一台独立 VM），见 src/runner/main.ts
            rollupOptions: mode === 'embed' ? EMBED_ROLLUP : {
                input: {
                    main: path.resolve(here, 'index.html'),
                    runner: path.resolve(here, 'runner.html'),
                    ...Object.fromEntries(
                        Object.keys(options.extraHtmlEntries ?? {}).map(name => [name, path.resolve(here, `${name}.html`)])
                    )
                }
            },
            commonjsOptions: {
                // The engine is CommonJS and lives outside node_modules, so the
                // commonjs plugin has to be told to look at it -- otherwise the
                // build cannot find a default export in any of it.
                include: [/node_modules/, /packages[\/](vm|render|blocks)[\/]/],
                // Its files mix require() with the odd ES import.
                transformMixedEsModules: true,
                // The webpack-loader shims hand back ES modules with a single
                // default export, and the engine reaches for them with require()
                // expecting the value itself -- a font's base64, a shader's text.
                // Without this, require() gives back a namespace object wrapped
                // round the value and the font never loads.
                requireReturnsDefault: 'auto'
            }
        }
    };
});

export default createEditorViteConfig();
