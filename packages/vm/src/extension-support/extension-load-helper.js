// output a Scratch Object contains APIs all extension needed
const {parse} = require('acorn');
const expressionScope = require('./extension-expression-scope');
const BlockType = require('./block-type');
const ArgumentType = require('./argument-type');
const TargetType = require('./target-type');
const Cast = require('../util/cast');
const Color = require('../util/color');
const createTranslate = require('./tw-l10n');
const log = require('../util/log');
const Patcher = require('./patcher');
const {expandedSlots, expandedValues} = require('./expandable-blocks');
const {makeGandiAPI} = require('./gandi-host');

let openVM = null;
let openVMOwner = null;
let translate = null;

const clearScratchAPI = () => {
    delete global.IIFEExtensionInfoList;
    if (global.Scratch) {
        global.Scratch.extensions = {
            unsandboxed: true,
            register: extensionInstance => {
                const info = extensionInstance.getInfo();
                throw new Error(`ScratchAPI: ${info.id} call extensions.register too late`);
            }
        };
        // After an extension is loaded, we need to remove vm/runtime/renderer/etc.
        // from the global Scratch object. But the extension might still hold a reference
        // to the original object and access those properties later. To avoid breakage,
        // we clone the global Scratch object first, then only clear the global's APIs.
        global.Scratch = {...global.Scratch};
        global.Scratch.vm = null;
        global.Scratch.runtime = null;
        global.Scratch.renderer = null;
        // In theory, translate should also be nulled out, since each extension needs its own translate.
        // But we keep it for now to avoid errors from extensions that accidentally rely on it.
        // global.Scratch.translate = null;

        // NOTE: The extension should either:
        // - keep a reference to the original Scratch object
        //     (e.g., IIFE style in TurboWarp: `((Scratch)=>{...})(window.Scratch)`,
        //      or simply `const Scratch = window.Scratch;` at the top)
        //   → the extension can still access vm/runtime/translate through the saved reference
        // or:
        // - not keep a reference, and always access via global.Scratch
        //   → the extension must NOT access vm/runtime/translate through global.Scratch
        //     (global.Scratch only provides basic APIs like Cast, ArgumentType, etc.)
        //     vm/runtime are nulled out, and `global.Scratch.translate` should also not be used,
        //     since it will be overwritten by the next extension
    }
};

const setupScratchAPI = (vm, guard = () => {}) => {
    const registerExt = extensionInstance => {
        guard();
        const info = extensionInstance.getInfo();
        guard();
        const extensionId = info.id;
        const extensionObject = {
            info: {
                name: info.name,
                extensionId
            },
            Extension: () => extensionInstance.constructor
        };
        global.IIFEExtensionInfoList = global.IIFEExtensionInfoList || [];
        global.IIFEExtensionInfoList.push({extensionObject, extensionInstance});
        return;
    };

    if (!openVM || openVMOwner !== vm) {
        openVM = null;
        openVMOwner = vm;
        const {runtime} = vm;
        if (runtime.ccwAPI && runtime.ccwAPI.getOpenVM) {
            openVM = runtime.ccwAPI.getOpenVM();
        }
        openVM = {
            runtime: vm.runtime,
            exports: vm.exports,
            ...openVM
        };
    }
    // 需要重复创建，因为每个 extension 都需要一个独立的 translate
    translate = createTranslate(vm);

    // 需要创建新的 Scratch Object
    // 否则所有 extension 都共享一个 Scratch 对象 → 共享同一个 translate
    global.Scratch = {
        ArgumentType,
        BlockType,
        TargetType,
        Cast,
        Color,
        Patcher,
        translate,
        /**
         * 把可扩展参数段（积木上那对 ➕➖）的参数读回来，按槽分组。
         *
         * `Scratch.expandedSlots(args)` → `[{KEY: '关卡', VALUE: '1'}, …]`。
         * 只认 `args` 的键名，不读 `args.mutation` —— 编译器不传 mutation。
         */
        expandedSlots,
        expandedValues,
        extensions: {
            unsandboxed: true,
            register: registerExt
        },
        vm: openVM,
        runtime: openVM.runtime,
        renderer: openVM.runtime.renderer,
        /**
         * 「我跑在哪个编辑器里」和「舞台在哪」，见 gandi-host.js。
         *
         * 跟着 translate 一起每个扩展造一份。里面的东西每次调用都重新问宿主，
         * 所以换布局、关掉舞台面板、进出全屏都不会让扩展攥着一个早就不在文档
         * 里的元素。
         */
        gandi: makeGandiAPI(vm.runtime)
    };
};

const LOAD_TIMEOUT = 30000;
const loadError = (code, message) => Object.assign(new Error(message), {code});
const abortedError = signal => (signal && signal.reason instanceof Error ? signal.reason :
    loadError('E_CANCELLED', 'Extension load cancelled'));

/** A bounded load context. Its abort listeners are detached when its owner finishes. */
const createExtensionLoadContext = (signals = [], guard = () => {}, timeout = LOAD_TIMEOUT) => {
    const controller = new AbortController();
    let disposed = false;
    const listeners = [];
    for (const signal of signals.filter(Boolean)) {
        const abort = () => controller.abort(abortedError(signal));
        if (signal.aborted) abort();
        else {
            signal.addEventListener('abort', abort, {once: true});
            listeners.push([signal, abort]);
        }
    }
    const timer = setTimeout(() => controller.abort(loadError('E_TIMEOUT', 'Extension load timed out')), timeout);
    const check = () => {
        if (disposed) throw loadError('E_CANCELLED', 'Extension load context has ended');
        if (controller.signal.aborted) throw abortedError(controller.signal);
        guard();
    };
    const wait = promise => new Promise((resolve, reject) => {
        const abort = () => {
            controller.signal.removeEventListener('abort', abort);
            reject(abortedError(controller.signal));
        };
        // Attach handlers even when already aborted, so a late rejection is always consumed.
        Promise.resolve(promise).then(value => {
            controller.signal.removeEventListener('abort', abort);
            try {
                check();
                resolve(value);
            } catch (error) {
                reject(error);
            }
        }, error => {
            controller.signal.removeEventListener('abort', abort);
            reject(error);
        });
        if (controller.signal.aborted) abort();
        else controller.signal.addEventListener('abort', abort, {once: true});
    });
    return {
        signal: controller.signal,
        guard: check,
        wait,
        dispose: () => {
            disposed = true;
            clearTimeout(timer);
            for (const [signal, listener] of listeners) signal.removeEventListener('abort', listener);
        }
    };
};

/**
 * 扩展里的 `import()` 改写成调用这个名字的形参（见 prepareExtensionScript）。
 * 起得怪是为了不和扩展自己的变量撞名。
 */
const MODULE_IMPORTER = '__gandiExtensionImport__';

/**
 * 真正发起原生 import 的那一下。
 *
 * 用 Function 造而不是直接写 `import(x)`：这个文件会被 Vite / webpack 打包，打包器看到
 * 非字面量的 import() 会改写或报警；Function 里的 import() 打包器碰不到，解析基准是
 * 文档地址 —— 所以传进来的一律是已经解析好的绝对地址。
 */
let nativeImport = null;
const importNative = (href, options) => {
    if (!nativeImport) {
        nativeImport = new Function('s', 'o', 'return o === undefined ? import(s) : import(s, o);');
    }
    return nativeImport(href, options);
};

/**
 * 给一个扩展造它专属的模块加载器：扩展源码里的每个 `import()` 都改道到这里。
 *
 * 为什么不直接放行原生 import()：依赖图一旦开始下载就取消不了。加载被取消（换作品、
 * 超时、用户关掉）之后，原生 import 照样会把模块下完、跑完。改道之后每次导入都先问
 * `allowed()`：这个扩展的加载已经失败或被取消，就**不发起**导入，直接拒绝。已经发起的
 * 那次照样取消不了 —— 这和扩展自己 fetch 一样，不假装能取消。
 *
 * 相对地址按扩展脚本自己的地址解析（原生 import 在 Function 里会按编辑器页面解析，
 * `./lib.js` 就去编辑器的域名下找了）。裸模块名（`lodash`）原样交出去，由浏览器报错。
 *
 * 这不是沙箱：扩展本来就在页面里不受限地跑，这里只管加载生命周期。
 *
 * @param {string} baseURL 扩展脚本的地址（重定向后的）
 * @param {function(): boolean} allowed 现在还许不许发起导入
 * @returns {function(*, *=): Promise} 交给扩展的 import 替身
 */
const createModuleImporter = (baseURL, allowed) => (specifier, options) => {
    if (!allowed()) {
        return Promise.reject(loadError('E_CANCELLED', 'Extension load has ended; module import refused'));
    }
    let href = String(specifier);
    if (/^(?:[a-z][a-z\d+.-]*:|\.{0,2}\/)/i.test(href)) {
        try {
            href = new URL(href, baseURL).href;
        } catch (error) {
            return Promise.reject(error);
        }
    }
    return importNative(href, options);
};

/**
 * 把源码里的 `import(` 换成 `__gandiExtensionImport__(`，只动语法节点。
 *
 * 字符串、注释、正则、模板原文里写着的 import() 不是 ImportExpression，不会被碰到。
 * 关键字和括号之间可能夹着注释 / 空白，所以整段 [import 起点, 实参起点) 一起换掉；
 * preserveParens 让 `import((a))` 的实参从内层括号算起，替换后括号仍配对。
 *
 * @param {string} source 原始源码
 * @param {Array<object>} nodes ImportExpression 节点
 * @returns {string} 改写后的源码
 */
const rewriteImports = (source, nodes) => {
    let out = source;
    for (const node of [...nodes].sort((a, b) => b.start - a.start)) {
        out = `${out.slice(0, node.start)}${MODULE_IMPORTER}(${out.slice(node.source.start)}`;
    }
    return out;
};

/**
 * Download without executing anything or exposing Scratch. Redirected URL is kept for diagnostics.
 * Static module syntax (import/export declarations, import.meta, top-level await) still fails closed:
 * those need a real module graph whose evaluation cannot be held back. Dynamic `import()` expressions
 * are rewritten to call a per-load importer (see createModuleImporter), which refuses to start a
 * download once the load has been cancelled or has failed.
 */
const prepareExtensionScript = async (url, {guard = () => {}, signal, timeout = LOAD_TIMEOUT} = {}) => {
    const context = createExtensionLoadContext([signal], guard, timeout);
    try {
        context.guard();
        if (!url) throw loadError('E_EXTENSION', 'Remote extension URL is null');
        const downloadURL = new URL(url);
        // A timestamp query is only a cache-buster for HTTP(S). Appending it to a
        // data: URL would change the script payload itself and make the extension
        // fail with a syntax error.
        if (downloadURL.protocol === 'http:' || downloadURL.protocol === 'https:') {
            downloadURL.searchParams.set('t', String(Date.now()));
        }
        const response = await context.wait(fetch(downloadURL.href, {signal: context.signal}));
        if (!response.ok) throw loadError('E_EXTENSION', `Extension download failed: HTTP ${response.status}`);
        const source = await context.wait(response.text());
        context.guard();
        const sourceURL = `\n//# sourceURL=${(response.url || url).replace(/[\r\n]/g, '')}`;
        // Parsing via Function does NOT execute the body. Module-only syntax is rejected.
        try {
            new Function(`"use strict";\n${source}${sourceURL}`); // eslint-disable-line no-new
        } catch (error) {
            throw loadError('E_EXTENSION_MODULE', `Extension must be a self-contained script bundle; ` +
                `native import/export, import.meta and top-level await require a separate module loader: ${error.message}`);
        }
        // 找真的 import()：引擎内嵌解析器的诊断字符串、注释、正则和模板原文都可能写着
        // import()，那些不是可执行导入；模板的 ${…}、注释/Unicode 空白分隔的真导入仍会
        // 变成 ImportExpression。
        let syntax;
        try {
            syntax = parse(source, {
                ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, preserveParens: true
            });
        } catch (error) {
            // 宿主支持而分析器不认识的新语法也拒绝，不允许分析失败退回放行（漏掉的
            // import() 会绕过加载器）。
            throw loadError('E_EXTENSION_MODULE', `Extension script cannot be safely analyzed: ${error.message}`);
        }
        // 迭代遍历避免深层 AST 的递归栈溢出；只遍历语法节点，不检查字面量的值。
        const imports = [];
        const pending = [syntax];
        while (pending.length) {
            const node = pending.pop();
            if (node.type === 'ImportExpression') imports.push(node);
            for (const value of Object.values(node)) {
                if (Array.isArray(value)) {
                    for (const child of value) {
                        if (child && typeof child.type === 'string') pending.push(child);
                    }
                } else if (value && typeof value.type === 'string') pending.push(value);
            }
        }
        const body = imports.length ? rewriteImports(source, imports) : source;
        let compiled;
        // import 改写会改变类的源码位置。只对位置未改变的独立脚本记录内置函数的来源。
        if (!imports.length) {
            try {
                compiled = expressionScope.prepare(body + sourceURL, syntax, MODULE_IMPORTER);
            } catch (e) {
                // 可选的作用域记录失败仍使用原加载流程。
            }
        }
        try {
            if (!compiled) compiled = new Function(MODULE_IMPORTER, `"use strict";\n${body}${sourceURL}`);
        } catch (error) {
            throw loadError('E_EXTENSION_MODULE', `Extension script cannot be prepared: ${error.message}`);
        }
        context.guard();
        // 没传加载器（不经 createdScriptLoader 直接调）就当导入一律不许：宁可报错也不放一个
        // 没人管生命周期的原生 import 出去。
        const refuse = () => Promise.reject(loadError('E_EXTENSION_MODULE', 'Module import is not authorized'));
        const execute = (importer = refuse) => compiled(importer);
        return {url: response.url || url, execute, imports: imports.length};
    } finally {
        context.dispose();
    }
};

/** Fetch first, then check synchronously immediately before executing the captured bytes. */
const createdScriptLoader = ({url, onSuccess, onError, guard = () => {}, signal,
    prepared, timeout = LOAD_TIMEOUT}) => {
    const context = createExtensionLoadContext([signal], guard, timeout);
    // 加载失败 / 被取消之后，扩展里残留的回调再 import() 也不许发起新下载。
    let failed = false;
    const promise = (async () => {
        try {
            context.guard();
            const script = prepared || await context.wait(prepareExtensionScript(url, {
                guard: context.guard, signal: context.signal, timeout
            }));
            context.guard();
            // No executable DOM node or asynchronous src load: cancellation during download can
            // never run downloaded bytes later. Once this synchronous call starts, approved
            // unsandboxed code can have irreversible side effects; this is NOT a sandbox.
            const importer = createModuleImporter(script.url, () => !failed && !context.signal.aborted);
            const execute = script.execute;
            execute(importer);
            context.guard();
            await context.wait(onSuccess(script.url));
        } catch (error) {
            failed = true;
            onError(error);
            throw error;
        } finally {
            context.dispose();
        }
    })();
    return promise;
};

// Scratch globals are exclusive, but a cancelled queued task must settle without waiting for
// another extension's network/constructor. Preparation is deliberately outside this queue.
const scratchQueue = [];
let scratchBusy = false;
const runNextScratchTask = () => {
    if (scratchBusy) return;
    const task = scratchQueue.shift();
    if (!task) return;
    scratchBusy = true;
    task.started = true;
    (async () => {
        const fnProto = Function.prototype;
        const saved = {apply: fnProto.apply, call: fnProto.call, bind: fnProto.bind};
        const names = ['Scratch', 'IIFEExtensionInfoList', 'scratchExtensions', 'tempExt', 'ExtensionLib'];
        const globals = names.map(name => [name, Object.getOwnPropertyDescriptor(global, name)]);
        let scopedScratch;
        let completed = false;
        const localeListeners = task.vm.listeners ? new Set(task.vm.listeners('LOCALE_CHANGED')) : null;
        let scopeLocaleListeners = [];
        try {
            task.context.guard();
            // Never consume records left by another load. A captured old register function is
            // guarded, and no late continuation should be able to register into the next project.
            for (const name of names.slice(1)) delete global[name];
            setupScratchAPI(task.vm, task.context.guard);
            if (localeListeners) {
                scopeLocaleListeners = task.vm.listeners('LOCALE_CHANGED').filter(listener => !localeListeners.has(listener));
            }
            scopedScratch = global.Scratch;
            const result = await task.context.wait(task.callback());
            completed = true;
            task.resolve(result);
        } catch (error) {
            task.reject(error);
        } finally {
            // This exclusive task owns active; no other continuation can turn it back on.
            // eslint-disable-next-line require-atomic-updates
            task.active = false;
            if (task.vm.removeListener) {
                const release = () => {
                    for (const listener of scopeLocaleListeners.splice(0)) task.vm.removeListener('LOCALE_CHANGED', listener);
                };
                if (!completed) release();
                else if (task.onRelease) task.onRelease(release);
            }
            for (const name of ['apply', 'call', 'bind']) {
                if (fnProto[name] !== saved[name]) {
                    log.warn(`extension left Function.prototype.${name} replaced; restoring`);
                    fnProto[name] = saved[name];
                }
            }
            // Existing extensions may retain the scoped Scratch object. Restore only globals,
            // not their captured vm/runtime API; evaluation already authorized that access.
            if (scopedScratch) clearScratchAPI();
            for (const [name, descriptor] of globals) {
                // 之前没有全局 Scratch 时，把 clearScratchAPI 清掉 vm/runtime 之后的那份留下，不删：
                // 官方服务里 Gandi 2 风格的扩展（比如「变量与列表」）在积木函数里直接读 Scratch.Cast，
                // 全局被删就是运行时 `Scratch is not defined`、一跑就卡死。留下的只有 Cast 这类基础 API。
                if (name === 'Scratch' && !descriptor && scopedScratch && global.Scratch) continue;
                if (descriptor) Object.defineProperty(global, name, descriptor);
                else delete global[name];
            }
            task.context.signal.removeEventListener('abort', task.abort);
            task.context.dispose();
            scratchBusy = false;
            runNextScratchTask();
        }
    })();
};

/** Exclusive, cancellable and bounded Scratch API scope; callback must guard after its awaits. */
const withScratchAPI = (vm, callback, {signal, guard = () => {}, timeout = LOAD_TIMEOUT, onRelease} = {}) =>
    new Promise((resolve, reject) => {
        const task = {vm, callback, resolve, reject, onRelease, active: true, started: false};
        task.context = createExtensionLoadContext([signal], () => {
            if (!task.active) throw loadError('E_CANCELLED', 'Extension API scope has ended');
            guard();
        }, timeout);
        task.abort = () => {
            if (task.started) return; // The in-flight race settles and restores globals in finally.
            const index = scratchQueue.indexOf(task);
            if (index >= 0) scratchQueue.splice(index, 1);
            task.active = false;
            reject(abortedError(task.context.signal));
            task.context.dispose();
        };
        if (task.context.signal.aborted) {
            task.abort();
            return;
        }
        task.context.signal.addEventListener('abort', task.abort, {once: true});
        scratchQueue.push(task);
        runNextScratchTask();
    });

module.exports = {withScratchAPI, createdScriptLoader, prepareExtensionScript, createExtensionLoadContext,
    createModuleImporter};
