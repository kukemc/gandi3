import {createRequire} from 'node:module';
import {readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {build as viteBuild} from 'vite';
import {build as esbuild} from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const outDir = path.join(desktopDir, '.packager-runtime');

const desktopRequire = createRequire(path.join(desktopDir, 'package.json'));
const runtimePkgJson = desktopRequire.resolve('@gandi-packager/gandi-runtime/package.json');
const runtimePkgRoot = path.dirname(runtimePkgJson);

const importRuntimeHelper = async rel =>
    import(pathToFileURL(path.join(runtimePkgRoot, 'build', rel)).href);

const [
    {preserveBitmapResolution},
    {normalizeLegacyImports},
    {limitSVGTextureDimension},
    {monitorNameHelpers},
    {preserveLocalExtensionURL, accelerateExtensionPreparation},
    {isolateStageTheme},
    {patchOpaqueSvgSandbox},
    {retainCompilerMedia},
    {labelCompilerAssets},
    {preserveCompilerTreeHooks}
] = await Promise.all([
    importRuntimeHelper('bitmap-resolution.mjs'),
    importRuntimeHelper('legacy-imports.mjs'),
    importRuntimeHelper('texture-dimension.mjs'),
    importRuntimeHelper('monitor-helpers.mjs'),
    importRuntimeHelper('extension-cache-url.mjs'),
    importRuntimeHelper('stage-theme.mjs'),
    importRuntimeHelper('svg-sandbox.mjs'),
    // 1.0.1 起：预编译（authoring compiler）需要的三处 VM 源码补丁
    importRuntimeHelper('compiler-media.mjs'),
    importRuntimeHelper('compiler-assets.mjs'),
    importRuntimeHelper('compiler-tree-hooks.mjs')
]);

// 预编译发布的程序格式（ABI）以 gandi-runtime 的 runtime.lock.json 为准；本仓库 VM 必须暴露对应接口。
const runtimeLock = JSON.parse(readFileSync(path.join(runtimePkgRoot, 'runtime.lock.json'), 'utf8'));
const compiledRelease = runtimeLock.compiledRelease || null;
if (compiledRelease) {
    if (compiledRelease.abi !== 'gandi-compiled-program-3') {
        throw new Error(`Unsupported compiled-release ABI: ${compiledRelease.abi}`);
    }
    const vmSource = readFileSync(path.join(repoRoot, 'packages/vm/src/virtual-machine.js'), 'utf8');
    for (const name of ['exportCompiledProgram', 'inspectCompiledRelease', 'trustCompiledProgramDigest', 'toCompiledJSON']) {
        if (!vmSource.includes(`${name} (`)) throw new Error(`packages/vm does not expose ${name}(); cannot build a precompiling runtime.`);
    }
}

const resolveDependency = name => {
    const bases = [
        path.join(repoRoot, 'packages/editor/package.json'),
        path.join(repoRoot, 'packages/vm/package.json'),
        path.join(repoRoot, 'packages/render/package.json'),
        path.join(desktopDir, 'package.json'),
        path.join(repoRoot, 'package.json')
    ];
    for (const pkgPath of bases) {
        try {
            const req = createRequire(pkgPath);
            if (!name.endsWith('/')) {
                try {
                    const metadataPath = req.resolve(`${name}/package.json`);
                    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
                    if (typeof metadata.browser === 'string') {
                        return path.resolve(path.dirname(metadataPath), metadata.browser);
                    }
                } catch {
                    // fall through to standard resolve
                }
            }
            return req.resolve(name);
        } catch {
            // try next package root
        }
    }
    throw new Error(`Missing runtime dependency: ${name}`);
};

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

const aliases = {
    '@gandi-ui/MonitorLayer': path.join(repoRoot, 'packages/editor/src/stage/MonitorLayer.tsx'),
    '@gandi-ui/Question': path.join(repoRoot, 'packages/editor/src/stage/Question.tsx'),
    '@gandi-ui/Toasts': path.join(repoRoot, 'packages/editor/src/ui/Toasts.tsx'),
    '@gandi-ui/theme.css': path.join(repoRoot, 'packages/editor/src/theme.css'),
    '@/vm/engine': path.join(runtimePkgRoot, 'src/gandi-ui-engine.ts'),
    '@/vm/question': path.join(repoRoot, 'packages/editor/src/vm/question.ts'),
    '@/vm/displayName': path.join(repoRoot, 'packages/editor/src/vm/displayName.ts'),
    '@/blocks/variables': path.join(repoRoot, 'packages/editor/src/blocks/variables.ts'),
    '@/i18n': path.join(repoRoot, 'packages/editor/src/i18n/core.ts'),
    '@/ui/ContextMenu': path.join(repoRoot, 'packages/editor/src/ui/ContextMenu.tsx'),
    '@/ui/toast': path.join(repoRoot, 'packages/editor/src/ui/toast.ts'),
    '@/ui/useVirtualRows': path.join(repoRoot, 'packages/editor/src/ui/useVirtualRows.ts'),
    '@/plugins/contributions': path.join(runtimePkgRoot, 'src/editor-menu-contributions.ts'),
    '@/dock/tearOffBridge': path.join(runtimePkgRoot, 'src/tear-off-bridge.ts'),
    'scratch-vm': path.join(repoRoot, 'packages/vm/src/index.js'),
    'hull.js': path.join(runtimePkgRoot, 'third-party/hull/hull.cjs'),
    'scratch-render': path.join(repoRoot, 'packages/render/src/index.js'),
    'scratch-storage': resolveDependency('scratch-storage'),
    'scratch-audio': resolveDependency('scratch-audio'),
    'scratch-svg-renderer': resolveDependency('@turbowarp/scratch-svg-renderer'),
    'scratch-render-fonts': resolveDependency('scratch-render-fonts'),
    '@gandi-vm/costume-metadata': path.join(repoRoot, 'packages/vm/src/serialization/tw-costume-import-export.js'),
    three: resolveDependency('three'),
    'lz-string': resolveDependency('lz-string'),
    buffer: resolveDependency('buffer/'),
    url: resolveDependency('url/')
};

function embedUnicodeTables(code, filename) {
    if (!/[\\/](linebreak|grapheme-breaker)[\\/]/.test(filename)) return code;
    return code.replace(
        /\b\w+\.readFileSync\(\s*__dirname\s*\+\s*(['"])([^'"]+)\1\s*(?:,\s*['"](base64|utf8)['"]\s*)?\)/g,
        (_, _quote, relative, encoding) => {
            const data = readFileSync(path.join(path.dirname(filename), relative));
            return encoding
                ? JSON.stringify(data.toString(encoding))
                : `require('buffer').Buffer.from(${JSON.stringify(data.toString('base64'))}, 'base64')`;
        }
    );
}

const workerCache = new Map();
const bridgePreludeResult = await esbuild({
    entryPoints: [desktopRequire.resolve('@gandi-packager/player/bridge-v2-worker')],
    absWorkingDir: desktopDir,
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    minify: true
});
const bridgePrelude = bridgePreludeResult.outputFiles[0].text;

async function workerCode(filename) {
    if (!workerCache.has(filename)) {
        workerCache.set(filename, (async () => {
            const built = await esbuild({
                entryPoints: [filename],
                absWorkingDir: desktopDir,
                bundle: true,
                write: false,
                platform: 'browser',
                format: 'iife',
                target: 'es2020',
                minify: true,
                alias: aliases,
                define: {global: 'globalThis', 'process.env.NODE_ENV': '"production"'},
                loader: {'.svg': 'dataurl', '.png': 'dataurl', '.mp3': 'dataurl', '.glsl': 'text', '.vert': 'text', '.frag': 'text'},
                plugins: [{
                    name: 'runtime-worker-imports',
                    setup(build) {
                        build.onLoad(
                            {filter: /[\\/](?:scratch-render|packages[\\/]render)[\\/]src[\\/]util[\\/]text-wrapper\.js$/},
                            args => ({contents: normalizeLegacyImports(readFileSync(args.path, 'utf8')), loader: 'js'})
                        );
                        build.onLoad(
                            {filter: /[\\/]@turbowarp[\\/]scratch-svg-renderer[\\/]src[\\/]tw-svg-sandbox\.js$/},
                            args => ({contents: patchOpaqueSvgSandbox(readFileSync(args.path, 'utf8')), loader: 'js'})
                        );
                        build.onResolve(
                            {filter: /!/},
                            args => ({path: path.resolve(args.resolveDir, args.path.split('!').pop()), namespace: 'legacy-asset', pluginData: args.path})
                        );
                        build.onLoad(
                            {filter: /.*/, namespace: 'legacy-asset'},
                            async args => ({contents: await loaderModule(args.pluginData, args.path), loader: 'js', resolveDir: path.dirname(args.path)})
                        );
                        build.onLoad(
                            {filter: /[\\/](linebreak|grapheme-breaker)[\\/].*\.js$/},
                            args => ({contents: embedUnicodeTables(readFileSync(args.path, 'utf8'), args.path), loader: 'js'})
                        );
                    }
                }]
            });
            return built.outputFiles[0].text;
        })());
    }
    return workerCache.get(filename);
}

async function loaderModule(request, filename) {
    if (request.includes('base64-loader!')) return `export default ${JSON.stringify(readFileSync(filename).toString('base64'))};`;
    if (request.includes('raw-loader!')) return `export default ${JSON.stringify(readFileSync(filename, 'utf8'))};`;
    const resolved = existsSync(filename) ? filename : `${filename}.js`;
    if (request.includes('worker-loader')) {
        const code = await workerCode(resolved);
        return `const source = ${JSON.stringify(code)}, bridge = ${JSON.stringify(bridgePrelude)}; export default class ExtensionWorker extends Worker {
  constructor() {
    const url = URL.createObjectURL(new Blob([globalThis.blockBridgeV2Workers ? bridge : '', source], {type:'text/javascript'})); super(url);
    this.stopBridge = globalThis.blockBridgeV2Workers ? globalThis.blockBridgeV2Workers.attachWorker(this) : () => {};
    let released = false;
    this.releaseSource = () => {if (released) return; released = true; URL.revokeObjectURL(url); this.removeEventListener('message', this.releaseSource); this.removeEventListener('error', this.releaseSource);};
    this.addEventListener('message', this.releaseSource); this.addEventListener('error', this.releaseSource);
  }
  terminate() {this.stopBridge(); this.releaseSource(); super.terminate();}
}`;
    }
    if (request.includes('load-script-as-plain-text')) return `export default ${JSON.stringify(await workerCode(resolved))};`;
    throw new Error(`Unsupported dependency loader: ${request}`);
}

const virtual = new Map();
const dependencyPlugin = {
    name: 'gandi3-packager-runtime-adapter',
    enforce: 'pre',
    async resolveId(request, importer) {
        if (!importer || !request.includes('!')) return null;
        const resource = request.slice(request.lastIndexOf('!') + 1);
        if (request.includes('ify-loader')) return this.resolve(resource, importer, {skipSelf: true});
        const resolved = path.resolve(path.dirname(importer.replace(/^\0/, '').split('?')[0]), resource);
        const loaders = request.slice(0, request.lastIndexOf('!') + 1);
        const resourceKey = path.relative(repoRoot, resolved).replaceAll('\\', '/');
        const id = `\0runtime-resource:${hash(`${loaders}:${resourceKey}`)}`;
        virtual.set(id, {request, resolved});
        return id;
    },
    async load(id) {
        const entry = virtual.get(id);
        if (entry) return loaderModule(entry.request, entry.resolved);
    },
    transform(code, id) {
        if (id.startsWith('\0') || id.includes('?') || !existsSync(id) || !lstatSync(id).isFile()) return null;
        const normalizedId = id.replaceAll('\\', '/');
        if (normalizedId.endsWith('/packages/editor/src/theme.css')) return {code: isolateStageTheme(code), map: null};
        if (normalizedId.endsWith('/packages/editor/src/blocks/variables.ts')) return {code: monitorNameHelpers(code), map: null};
        if (normalizedId.endsWith('/packages/vm/src/import/load-costume.js')) return {code: retainCompilerMedia(preserveBitmapResolution(code), 'costume'), map: null};
        if (normalizedId.endsWith('/packages/vm/src/import/load-sound.js')) return {code: retainCompilerMedia(code, 'sound'), map: null};
        if (normalizedId.endsWith('/packages/vm/src/serialization/sb3.js')) return {code: labelCompilerAssets(code), map: null};
        if (normalizedId.endsWith('/packages/vm/src/compiler/irgen.js')) return {code: preserveCompilerTreeHooks(code), map: null};
        if (normalizedId.endsWith('/packages/render/src/SVGSkin.js')) return {code: limitSVGTextureDimension(code), map: null};
        if (normalizedId.endsWith('/@turbowarp/scratch-svg-renderer/src/tw-svg-sandbox.js')) return {code: patchOpaqueSvgSandbox(code), map: null};
        if (normalizedId.endsWith('/packages/vm/src/extension-support/extension-load-helper.js')) {
            return {code: accelerateExtensionPreparation(preserveLocalExtensionURL(code)), map: null};
        }
        const transformed = embedUnicodeTables(normalizeLegacyImports(code), id);
        return transformed === code ? null : {code: transformed, map: null};
    }
};

console.log('[packager-runtime] Building Gandi 3 packager runtime from workspace source...');
mkdirSync(outDir, {recursive: true});

const viteOptions = () => ({
    configFile: false,
    root: desktopDir,
    base: './',
    publicDir: false,
    logLevel: 'warn',
    plugins: [dependencyPlugin],
    esbuild: {jsx: 'automatic'},
    resolve: {
        alias: Object.entries(aliases).map(([find, replacement]) => ({
            find: new RegExp(`^${find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
            replacement
        })),
        dedupe: ['react', 'react-dom']
    },
    define: {
        global: 'globalThis',
        'process.env.NODE_ENV': '"production"',
        'process.env.DEBUG': 'false'
    },
    build: {
        target: 'es2020',
        outDir,
        emptyOutDir: true,
        minify: 'esbuild',
        lib: {
            entry: path.join(runtimePkgRoot, 'src/default.ts'),
            name: 'Gandi3Player',
            formats: ['iife'],
            fileName: () => 'runtime.js'
        },
        commonjsOptions: {
            include: [/node_modules/, /hull\.cjs$/, /packages[\\/]vm/, /packages[\\/]render/],
            transformMixedEsModules: true,
            requireReturnsDefault: 'auto'
        },
        rollupOptions: {
            output: {
                inlineDynamicImports: true,
                assetFileNames: assetInfo => (assetInfo.name?.endsWith('.css') ? 'runtime.css' : '[name][extname]')
            }
        }
    }
});

await viteBuild(viteOptions());

if (compiledRelease) {
    // 预编译工具：同一份 VM/渲染器源码，入口换成 gandi-runtime 的 compiler-tool，只在打包时一次性运行。
    const compilerOptions = viteOptions();
    compilerOptions.build.emptyOutDir = false;
    compilerOptions.build.lib = {
        entry: path.join(runtimePkgRoot, 'src/compiler-tool.ts'),
        name: 'Gandi3Compiler',
        formats: ['iife'],
        fileName: () => 'compiler-tool.js'
    };
    compilerOptions.build.rollupOptions.output.assetFileNames = assetInfo =>
        (assetInfo.name?.endsWith('.css') ? 'compiler-tool.css' : '[name][extname]');
    await viteBuild(compilerOptions);
}

for (const name of ['gandi-lighting.js', 'gandi-particles.js', 'gandi-physics.js']) {
    const src = path.join(repoRoot, 'packages/editor/public/engine', name);
    if (!existsSync(src)) {
        throw new Error(`Missing bundled engine file: ${src}. Run "pnpm --filter @gandi3/fx build" first.`);
    }
    writeFileSync(path.join(outDir, name), readFileSync(src));
}

const costumeToolCode = await workerCode(path.join(runtimePkgRoot, 'src/costume-tool.ts'));
writeFileSync(path.join(outDir, 'costume-tool.js'), '"use strict";' + costumeToolCode.replace(/^"use strict";/, ''));

const files = readdirSync(outDir)
    .filter(name => name !== 'manifest.json')
    .sort()
    .map(name => ({
        path: name,
        sha256: hash(readFileSync(path.join(outDir, name))),
        mediaType: name.endsWith('.css') ? 'text/css' : 'text/javascript'
    }));

const desktopPkg = JSON.parse(readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
const hullNotice = ['SOURCE.txt', 'LICENSE']
    .map(name => readFileSync(path.join(runtimePkgRoot, 'third-party/hull', name), 'utf8'))
    .join('\n\n');
const vmLicense = existsSync(path.join(repoRoot, 'packages/vm/LICENSE'))
    ? readFileSync(path.join(repoRoot, 'packages/vm/LICENSE'), 'utf8').trimEnd()
    : '';
const rootLicense = existsSync(path.join(repoRoot, 'LICENSE'))
    ? readFileSync(path.join(repoRoot, 'LICENSE'), 'utf8').trimEnd()
    : '';

const manifest = {
    schemaVersion: 1,
    id: 'gandi3',
    version: desktopPkg.version || '0.1.0',
    source: {
        repository: 'https://github.com/kukemc/gandi3',
        commit: 'workspace'
    },
    entry: 'runtime.js',
    capabilities: [
        'scenes',
        'library',
        'tilemap',
        'bundled-engines',
        'execution-options',
        'virtual-controls',
        'costume-baking',
        'costume-texture-limit',
        'costume-preloading',
        'window-behavior',
        'packaged-runtime',
        'player-stage-dom'
    ],
    tools: {costumes: 'costume-tool.js'},
    files,
    notices: [
        `Gandi 3 runtime built from kukemc/gandi3 (${desktopPkg.version || '0.1.0'}).`,
        rootLicense,
        vmLicense,
        hullNotice
    ].filter(Boolean).join('\n\n'),
    distribution: 'verified'
};
if (compiledRelease) {
    // vmRevision 绑定到这一份 runtime.js 的哈希：预编译产物只能由完全相同的运行时执行。
    manifest.capabilities.push('precompiled');
    manifest.compiledRelease = {
        abi: compiledRelease.abi,
        vmRevision: 'sha256:' + files.find(file => file.path === 'runtime.js').sha256
    };
    manifest.tools.compiler = 'compiler-tool.js';
}

writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const totalBytes = files.reduce((sum, f) => sum + readFileSync(path.join(outDir, f.path)).length, 0);
console.log(`[packager-runtime] Built ${files.length} files (${(totalBytes / 1048576).toFixed(2)} MB) -> ${path.relative(repoRoot, outDir)}`);
