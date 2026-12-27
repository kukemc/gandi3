const {IRGenerator} = require('./irgen');
const JSGenerator = require('./jsgen');
const NumericVariables = require('./numeric-variables');
const EdgePredicate = require('./edge-predicate');

/**
 * @param {object} thread The thread whose script is compiled.
 * @param {?object} [sources] When given, receives the factory source text of everything compiled:
 *   {entry: string, procedures: {[variant]: string}}. The returned functions are unchanged.
 *   Cached scripts have no text kept, so a caller that wants sources must compile with an empty cache
 *   (see compiled-program.js, which clears it before asking).
 * @returns {object} The compile result.
 */
const compile = (thread, sources = null) => {
    // Decide which variables live in unboxed slots before any IR is generated, since the IR records it.
    NumericVariables.ensure(thread.target.runtime);

    const irGenerator = new IRGenerator(thread);
    const ir = irGenerator.generate();

    const procedures = {};
    const target = thread.target;
    const canRunToCompletion = script => {
        let safe = true;
        const visit = value => {
            if (!safe || !value || typeof value !== 'object') return;
            if (Array.isArray(value)) {
                for (const item of value) visit(item);
                return;
            }
            if (value.kind === 'timer.get' ||
                value.kind === 'control.wait' ||
                value.kind === 'control.waitUntil' ||
                value.kind === 'event.broadcastAndWait' ||
                value.kind === 'procedures.callAsync' ||
                value.kind === 'procedures.runBranch') {
                safe = false;
                return;
            }
            for (const child of Object.values(value)) visit(child);
        };
        visit(script.stack);
        return safe;
    };

    // Specialised procedure copies requested by scripts compiled so far: key -> {variant, bound}.
    const pending = new Map();
    const collect = requests => {
        if (!requests) return;
        for (const [key, descriptor] of requests) {
            if (!procedures[key] && !pending.has(key)) pending.set(key, descriptor);
        }
    };

    for (const procedureData of Object.values(ir.procedures)) {
        if (procedureData.isWarp && canRunToCompletion(procedureData)) {
            procedureData.warpTimer = false;
            procedureData.yields = false;
        }
    }

    const compileScript = (script, record = null) => {
        if (script.cachedCompileResult) {
            if (sources && record && script.cachedCompileSource) record(script.cachedCompileSource);
            collect(script.specRequests);
            return script.cachedCompileResult;
        }

        const compiler = new JSGenerator(script, ir, target);
        let text = null;
        const result = compiler.compile(sources ? source => { text = source; } : null);
        script.cachedCompileResult = result;
        if (sources) {
            script.cachedCompileSource = text;
            if (record) record(text);
        }
        // Kept on the script because the compiled result is reused across compiles and the
        // specialised copies it refers to must exist every time.
        script.specRequests = compiler.specRequests;
        collect(script.specRequests);
        return result;
    };

    const compileSpecialized = (script, key, descriptor) => {
        if (!script.specialized) script.specialized = new Map();
        let entry = script.specialized.get(key);
        if (!entry) {
            const {ConstantInput} = JSGenerator.unstable_exports;
            const boundParams = [];
            for (const [index, value] of descriptor.bound) {
                boundParams[index] = new ConstantInput(value, true);
            }
            const compiler = new JSGenerator(script, ir, target, boundParams);
            let text = null;
            entry = {fn: compiler.compile(sources ? source => { text = source; } : null), requests: compiler.specRequests, text};
            script.specialized.set(key, entry);
        }
        if (sources && entry.text) sources.procedures[key] = entry.text;
        collect(entry.requests);
        return entry.fn;
    };

    if (sources) sources.procedures = {};
    const entry = compileScript(ir.entry, text => { sources.entry = text; });

    for (const procedureVariant of Object.keys(ir.procedures)) {
        const procedureData = ir.procedures[procedureVariant];
        const procedureTree = compileScript(procedureData, sources ? text => { sources.procedures[procedureVariant] = text; } : null);
        procedures[procedureVariant] = procedureTree;
    }

    while (pending.size > 0) {
        const [key, descriptor] = pending.entries().next().value;
        pending.delete(key);
        const script = ir.procedures[descriptor.variant];
        if (!script) continue;
        procedures[key] = compileSpecialized(script, key, descriptor);
    }

    // 保留全部工厂供异步过程和发布使用；同步启动只绑定入口能直接或间接调用的版本。
    const needed = new Set(entry.calls);
    let variableIds = entry.variableIds && new Set(entry.variableIds);
    for (const key of needed) {
        const factory = procedures[key];
        if (!factory) continue;
        for (const child of factory.calls) needed.add(child);
        if (!factory.variableIds) variableIds = null;
        else if (variableIds) for (const id of factory.variableIds) variableIds.add(id);
    }
    return {
        invalidated: false,
        startingFunction: entry,
        bindings: Array.from(needed),
        variableIds,
        procedureCodes: Object.values(ir.procedures).map(proc => proc.procedureCode),
        procedures,
        executableHat: ir.entry.executableHat,
        // 边沿 hat 的条件单独编成普通函数，运行时不建线程就能轮询（见 edge-predicate.js）
        edgePredicate: ir.entry.executableHat ? EdgePredicate.build(ir, target) : null
    };
};

module.exports = compile;
