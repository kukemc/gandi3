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
    const safeProcedureCache = new WeakMap();
    const glideInlineCache = new WeakMap();
    const safeProcedureStack = new Set();
    const canRunToCompletion = (script, allowGlide = false) => {
        const cache = allowGlide ? glideInlineCache : safeProcedureCache;
        if (cache.has(script)) return cache.get(script);
        if (safeProcedureStack.has(script)) return false;
        safeProcedureStack.add(script);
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
                value.kind === 'procedures.runBranch' ||
                (!allowGlide && (value.kind === 'motion.glide' || value.kind === 'motion.glideTo'))) {
                safe = false;
                return;
            }
            if (value.kind === 'procedures.call') {
                const callee = ir.procedures[value.variant];
                if (callee && !canRunToCompletion(callee, allowGlide)) {
                    safe = false;
                    return;
                }
            }
            for (const child of Object.values(value)) visit(child);
        };
        visit(script.stack);
        safeProcedureStack.delete(script);
        cache.set(script, safe);
        return safe;
    };


/**
 * jsgen 认识的 IR 节点种类（switch 里的 case）。扩展可以往 IR 里塞自己的种类（例如 moreDataTypes 的
 * lambda 积木 `…_findInList`），由扩展补丁生成代码，其中可能带 `yield*`。
 */
const KNOWN_KINDS = new Set([
    '_gandi_layer_', '_gandi_rotationstyle_', '_gandi_stretchx_', '_gandi_stretchy_', '_gandi_visible_', 'addons.call',
    'args.bodyParam', 'args.boolean', 'args.ccw_hat_parameter', 'args.lazy', 'args.stringNumber', 'boolean',
    'brightness', 'color', 'compat', 'constant', 'control.createClone', 'control.deleteClone',
    'control.exitLoop', 'control.for', 'control.setCloneLayer', 'control.waitFrames', 'control.if', 'control.isClone', 'control.repeat', 'control.stopAll',
    'control.stopOthers', 'control.stopScript', 'control.switch', 'control.targetId', 'control.wait', 'control.waitUntil',
    'control.warp', 'control.while', 'counter.clear', 'counter.get', 'counter.increment', 'direction',
    'event.broadcast', 'event.broadcastAndWait', 'gandi.blockMutation', 'hat.edge', 'hat.predicate', 'hex',
    'interpolation.enabled', 'interpolation.gotoXY', 'interpolation.pointInDirection', 'interpolation.projectFramerate', 'interpolation.setEffect', 'interpolation.setMode',
    'interpolation.setSize', 'interpolation.setTolerance', 'interpolation.snap', 'keyboard.pressed', 'list.add', 'list.contains',
    'list.contents', 'list.count', 'list.delete', 'list.deleteAll', 'list.get', 'list.hide',
    'list.indexOf', 'list.insert', 'list.length', 'list.replace', 'list.show', 'looks.backdropName',
    'looks.backdropNumber', 'looks.backwardLayers', 'looks.changeEffect', 'looks.changeSize', 'looks.changeStretch', 'looks.changeStretchX',
    'looks.changeStretchY', 'looks.clearEffects', 'looks.costumeCount', 'looks.costumeInfo', 'looks.costumeName', 'looks.costumeNumber',
    'looks.effectValue', 'looks.forwardLayers', 'looks.goToBack', 'looks.goToFront', 'looks.goToLayer', 'looks.hide',
    'looks.layer', 'looks.nextBackdrop', 'looks.nextCostume', 'looks.previousBackdrop', 'looks.previousCostume', 'looks.setBubbleColor', 'looks.setBubbleStyle', 'looks.setEffect',
    'looks.setSize', 'looks.setStretch', 'looks.setStretchX', 'looks.setStretchY', 'looks.show', 'looks.size',
    'looks.stretch', 'looks.switchBackdrop', 'looks.switchCostume', 'looks.visible', 'motion.changeX', 'motion.changeY',
    'motion.changeXY', 'motion.direction', 'motion.directionBetween', 'motion.distanceBetween', 'motion.follow', 'motion.glide', 'motion.glideTo',
    'motion.ifOnEdgeBounce', 'motion.isRotationStyle', 'motion.moveInDirection', 'motion.movegrid', 'motion.rotationCenterOffset', 'motion.rotationStyle', 'motion.setDirection',
    'motion.setRotationCenterOffset', 'motion.setRotationStyle', 'motion.setX', 'motion.setXY', 'motion.setY', 'motion.step',
    'motion.unfollow', 'motion.x', 'motion.y', 'mouse.button', 'mouse.down', 'mouse.x',
    'mouse.y', 'noop', 'number', 'op.10^', 'op.abs', 'op.acos',
    'op.add', 'op.and', 'op.asin', 'op.atan', 'op.ceiling', 'op.clamp',
    'op.contains', 'op.cos', 'op.divide', 'op.e^', 'op.equals', 'op.floor',
    'op.greater', 'op.join', 'op.length', 'op.less', 'op.letterOf', 'op.ln',
    'op.log', 'op.logBase', 'op.mapRange', 'op.mod', 'op.multiply', 'op.not',
    'op.nthRoot', 'op.or', 'op.power', 'op.random', 'op.round', 'op.roundTo',
    'op.sign', 'op.sin', 'op.sqrt', 'op.strictEquals', 'op.subtract', 'op.tan',
    'op.ternary', 'opacity', 'pen.changeParam', 'pen.changeSize', 'pen.clear', 'pen.down',
    'pen.isDown', 'pen.legacyChangeHue', 'pen.legacyChangeShade', 'pen.legacySetHue', 'pen.legacySetShade', 'pen.param',
    'pen.setColor', 'pen.setParam', 'pen.setSize', 'pen.stamp', 'pen.stampSprite', 'pen.up',
    'procedures.branch', 'procedures.call', 'procedures.callAsync', 'procedures.callWithReturn', 'procedures.lazyArgument', 'procedures.return',
    'procedures.runBranch', 'raw', 'saturation', 'sensing.answer', 'sensing.colorTouchingColor', 'sensing.date',
    'sensing.dayofweek', 'sensing.daysSince2000', 'sensing.deltaTime', 'sensing.distance', 'sensing.framerate', 'sensing.hour',
    'sensing.isTopmost', 'sensing.minute', 'sensing.month', 'sensing.of', 'sensing.onStage', 'sensing.perSecond', 'sensing.second', 'sensing.setDragMode',
    'sensing.mouseClickedMe', 'sensing.stageHeight', 'sensing.stageWidth', 'sensing.touching', 'sensing.touchingColor', 'sensing.username', 'sensing.year',
    'size', 'sound.changeTagVolume', 'sound.clearEffects', 'sound.control', 'sound.duration', 'sound.effectValue',
    'sound.isPlaying', 'sound.playFrom', 'sound.setEffect', 'sound.setTag', 'sound.setTagVolume', 'sound.setVolume',
    'sound.stopAll', 'sound.tagControl', 'sound.tagVolume', 'sound.volume', 'string', 'timer.get',
    'timer.reset', 'tw.debugger', 'tw.lastKeyPressed', 'var.get', 'var.hide', 'var.set',
    'var.show', 'visualReport',
]);

/**
 * 这段脚本（或它调用的自制积木）里有没有「必须让出」的东西：会等待的积木、没声明同步的兼容层积木、
 * 扩展自己的 IR 节点、C 型自制积木的身体。warp 自制积木里的循环不算 —— 那正是可以去掉生成器的情况。
 * @param {object} script IR 脚本。
 * @param {object} procedures 所有自制积木的 IR。
 * @param {Set<object>} seen 防止递归调用绕圈。
 * @returns {boolean} 是否必须保留生成器。
 */
const mustYield = (script, procedures, seen) => {
    let found = false;
    const visit = value => {
        if (found || !value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            for (const item of value) visit(item);
            return;
        }
        const kind = value.kind;
        if (typeof kind === 'string') {
            if (kind === 'timer.get' || kind === 'control.wait' || kind === 'control.waitUntil' ||
                kind === 'event.broadcastAndWait' || kind === 'procedures.callAsync' ||
                kind === 'procedures.runBranch') {
                found = true;
                return;
            }
            if (kind === 'compat') {
                const spec = value.compile;
                if (!spec || !(spec.sync || spec.js)) {
                    found = true;
                    return;
                }
            } else if (!KNOWN_KINDS.has(kind)) {
                // 扩展自己的节点：不知道它会不会 yield*，按会处理
                found = true;
                return;
            }
            if ((kind === 'procedures.call' || kind === 'procedures.callWithReturn') &&
                typeof value.variant === 'string') {
                const callee = procedures[value.variant];
                if (callee && !seen.has(callee)) {
                    seen.add(callee);
                    if (mustYield(callee, procedures, seen)) {
                        found = true;
                        return;
                    }
                }
            }
        }
        for (const child of Object.values(value)) visit(child);
    };
    visit(script.stack);
    return found;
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
        if (procedureData.isWarp && canRunToCompletion(procedureData) &&
            // 扩展的 lambda 积木等会在生成的代码里 yield*，但 canRunToCompletion 不认识它们。
            // 这种 warp 自制积木若被改成普通函数，`yield` 会被当成变量，调用时直接报错、脚本卡住（GANDI-949）。
            !(procedureData.yields && mustYield(procedureData, ir.procedures, new Set([procedureData])))) {
            procedureData.warpTimer = false;
            procedureData.yields = false;
        } else if (procedureData.isWarp && procedureData.yields && canRunToCompletion(procedureData, true) &&
            !mustYield(procedureData, ir.procedures, new Set([procedureData]))) {
            // 滑行会生成 yield，单独编译时保留生成器；调用处是生成器时仍可内联。
            procedureData.inlineIntoGenerator = true;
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
