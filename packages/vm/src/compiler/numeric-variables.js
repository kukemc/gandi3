/**
 * @fileoverview Numeric variable slots for the compiler.
 *
 * A Scratch variable is a `Variable` object whose `value` field has usually held both strings and
 * numbers over its life, so V8 stores it as a tagged pointer and every non-integer write allocates a
 * heap number. For a variable that the whole project only ever writes numbers into, that is pure
 * overhead: compiled scripts can keep its value in a dedicated number-only slot object instead, whose
 * single field V8 keeps in its unboxed double representation.
 *
 * This module decides which variables qualify (a conservative whole-project analysis over the block
 * containers) and moves qualifying variables into "slot mode": `variable._slot` is the NumberSlot
 * and `variable.value` becomes an accessor over it, so everything that is not compiled code (the
 * interpreter, monitors, serialization, extensions) keeps working unchanged.
 *
 * The analysis only sees blocks. Extensions write `variable.value` directly -- Dolly Pro's "preset
 * variable of the next clone" stores whatever the user typed into the clone's variable -- so two
 * guards keep their strings intact:
 *   - a variable an extension block names in a menu or text input is never a candidate;
 *   - a value the slot cannot hold exactly (anything but a number or a canonical number string)
 *     written through the accessor takes that instance out of slot mode and marks the variable id
 *     non-numeric for good: compiled scripts are thrown away once so that recompiled code reads it
 *     through `.value`, and clones made from then on start in plain mode. Threads that were already
 *     running on that instance keep reading the old slot until they restart; the first guard is what
 *     keeps that from happening for the common case.
 *
 * The analysis is redone whenever any block container resets its cache (the same trigger that throws
 * away compiled scripts), and variables that stop qualifying are moved back to a plain `value`.
 */

const Cast = require('../util/cast');
const ExtensionCompile = require('./extension-compile');

/**
 * Opcodes whose compiled form always evaluates to a JS number (possibly NaN). Must agree with the
 * TYPE_NUMBER / TYPE_NUMBER_NAN cases in jsgen.
 */
const NUMERIC_OPCODES = new Set([
    'operator_add',
    'operator_subtract',
    'operator_multiply',
    'operator_divide',
    'operator_mod',
    'operator_round',
    'operator_mathop',
    'operator_random',
    'operator_length',
    'data_lengthoflist',
    'data_itemnumoflist',
    'looks_size',
    'motion_xposition',
    'motion_yposition',
    'motion_direction',
    'sensing_mousex',
    'sensing_mousey',
    'sensing_timer',
    'sensing_dayssince2000',
    'sensing_distanceto',
    'sensing_current'
]);

/**
 * Shadow opcodes that are compiled as constants.
 */
const CONSTANT_OPCODES = new Set([
    'text',
    'math_number',
    'math_integer',
    'math_whole_number',
    'math_positive_number',
    'math_angle'
]);

/**
 * The storage for a numeric variable. Every instance only ever holds numbers, so V8 keeps the field
 * in its unboxed double representation: stores update in place and never allocate. (A one-element
 * Float64Array works too but pays a bounds/backing-store check on every access.)
 */
class NumberSlot {
    /**
     * @param {number} value Initial value.
     * @param {?import('../engine/runtime')} runtime The runtime, to invalidate compiled scripts.
     */
    constructor (value, runtime) {
        this.scalar = value;
        this.column = null;
        this.row = 0;
        this.runtime = runtime;
        /*
         * 进槽之前存着的那串字（`'12'`），和它换算成的数。槽里还是这个数（没被写过，或者写回了
         * 同一个数）时，`value` 交回的是原来那串字，不是数：只读的变量存档写回去一个字节都不变。
         * 没有字时 textNum 是 NaN，`v === textNum` 恒为假，取值器只多一次比较。
         */
        this.text = null;
        this.textNum = NaN;
    }

    get v () {
        return this.column ? this.column[this.row] : this.scalar;
    }

    set v (value) {
        if (this.column) this.column[this.row] = value;
        else this.scalar = value;
    }
}

/**
 * What compiled code gets for a slotted variable whose instance has no slot (any more). It reads and
 * writes through the variable's plain `value`, as the number compiled code expects, so a script compiled
 * for the slot still runs correctly -- only without the unboxed storage.
 *
 * Every path that takes a variable out of slot mode throws the compiled scripts away, but a script can
 * be compiled against one instance and instantiated for another, or keep running across the change:
 * the factory's `_slot` lookup then found null, and the script threw "Cannot read properties of null
 * (reading 'v')" on every frame -- which, uncaught, stopped the whole step before the stage was drawn.
 */
class PlainSlot {
    /**
     * @param {import('../engine/variable')} variable The variable.
     */
    constructor (variable) {
        this.variable = variable;
    }

    get v () {
        return Cast.toNumber(this.variable.value);
    }

    set v (value) {
        this.variable.value = value;
    }
}

/**
 * The slot compiled code reads a variable through: its NumberSlot, or a PlainSlot when it has none.
 * @param {import('../engine/variable')} variable The variable.
 * @returns {NumberSlot|PlainSlot} Something with a numeric `v`.
 */
const slotOf = variable => variable._slot || new PlainSlot(variable);

/**
 * Ids of variables that something outside compiled code has written a non-number into. Keyed by id
 * rather than by runtime because irgen only has the Variable; ids are random, so a collision between
 * two projects costs an optimization, never correctness.
 * @type {Set<string>}
 */
const nonNumericIds = new Set();

/**
 * @param {*} value A variable's current value.
 * @returns {boolean} true if compiled code would treat this stored value as the number it converts to.
 */
const isNumericValue = value => {
    if (typeof value === 'number') return true;
    if (typeof value === 'string') {
        /*
         * 只认有限数的规范写法。`'NaN'` 换成数以后就不是 Scratch 里那串字了：Cast.toNumber 把它当 0、
         * 比大小按字符串比（`'NaN' > 1` 为真），槽里却是一个按数比的 NaN（原来进槽时还直接换成了 0，
         * 一跑作品变量就被改写成 0）。`'Infinity'` / `'-Infinity'` 同理不收，存档里也只该是原来那串字。
         */
        if (value === '') return false;
        const n = Number(value);
        return Number.isFinite(n) && n.toString() === value;
    }
    return false;
};

/**
 * Throw away every compiled script, so scripts started from now on are regenerated.
 * @param {import('../engine/runtime')} runtime The runtime.
 */
const discardCompiledScripts = runtime => {
    const originals = runtime.scenes ? runtime.scenes.allOriginalTargets() : runtime.targets;
    const containers = originals.filter(t => t.isOriginal).map(t => t.blocks);
    containers.push(runtime.flyoutBlocks);
    for (const blocks of containers) {
        if (!blocks || !blocks._cache) continue;
        blocks._cache.compiledScripts = {};
        blocks._cache.compiledProcedures = {};
    }
};

const slotGetter = function () {
    const slot = this._slot;
    const v = slot.v;
    return v === slot.textNum ? slot.text : v;
};

const slotSetter = function (value) {
    const slot = this._slot;
    if (typeof value === 'number') {
        slot.v = value;
        slot.textNum = NaN;
    } else if (isNumericValue(value)) {
        // 写进来的是规范的数字串：记下这串字，读回去还是它
        slot.v = Number(value);
        slot.text = value;
        slot.textNum = slot.v;
    } else {
        evict(this, value);
    }
};

/**
 * A non-number was written into a slot-mode variable from outside compiled code. Store it as
 * written and keep the variable id out of slot mode from now on.
 * @param {import('../engine/variable')} variable The variable.
 * @param {*} value The value being written.
 */
const evict = (variable, value) => {
    const slot = variable._slot;
    // Threads compiled before this keep the slot; give them what they used to see.
    slot.v = Cast.toNumber(value);
    delete variable.value;
    variable.value = value;
    variable._slot = null;
    const runtime = slot.runtime;
    if (!runtime) {
        nonNumericIds.add(variable.id);
        return;
    }
    if (!nonNumericIds.has(variable.id)) {
        nonNumericIds.add(variable.id);
        // Compiled code reads this variable's slot directly and would find none on this instance.
        discardCompiledScripts(runtime);
    }
    // Functions kept for later threads (Thread.reuseInstance) hold this instance's old slot, and would
    // go on reading and writing it instead of the value; they are made again.
    if (typeof runtime.invalidateCompiledInstances === 'function') {
        runtime.invalidateCompiledInstances();
    }
    // A clone's scripts are started, and compiled, while the clone is being made -- before
    // `runtime.addTarget`, which is exactly where Dolly Pro writes its presets. Those threads have
    // not run a step yet and already hold the slot, so compile them again.
    for (const thread of runtime.threads) {
        const target = thread.target;
        if (!thread.isCompiled || !target || target.variables[variable.id] !== variable) continue;
        if (runtime.targets.indexOf(target) !== -1) continue; // may have run already
        if (runtime.scenes) {
            runtime.withSceneContext(runtime.scenes.sceneOf(target), () => thread.tryCompile());
        } else {
            thread.tryCompile();
        }
    }
};

/**
 * @param {import('../engine/variable')} variable A variable.
 * @returns {boolean} true if compiled code should read this variable through its slot.
 */
const isSlotted = variable => !!variable._slot && !nonNumericIds.has(variable.id);

/**
 * Move a variable into slot mode.
 * @param {import('../engine/variable')} variable The variable.
 */
// Reused: defineProperty only reads the descriptor, and cloning a sprite promotes one variable per
// clone, so allocating a fresh descriptor each time shows up when thousands of clones are made.
const SLOT_DESCRIPTOR = {
    get: slotGetter,
    set: slotSetter,
    configurable: true,
    enumerable: true
};

const promote = (variable, runtime) => {
    if (variable._slot || nonNumericIds.has(variable.id)) return;
    const value = variable.value;
    // 候选都过了 isNumericValue：数原样进槽（NaN 也照旧是 NaN，编译产物按 TYPE_NUMBER_NAN 读），
    // 字符串进槽的是它的数、同时记下原文。原来用 Cast.toNumber，会把 NaN 换成 0。
    const slot = new NumberSlot(typeof value === 'number' ? value : Number(value), runtime || null);
    if (typeof value === 'string') {
        slot.text = value;
        slot.textNum = slot.v;
    }
    variable._slot = slot;
    Object.defineProperty(variable, 'value', SLOT_DESCRIPTOR);
};

/**
 * 克隆体的一份槽模式变量：和「先 new Variable 再 promote」得到的东西一样（字段、字段顺序、取值器、槽里的数和原文），
 * 只是 `value` 一开始就是取值器。
 *
 * 原来那条路先建一个普通的数据属性 `value`，再 defineProperty 把它改成取值器：V8 碰到「数据属性改成取值器」
 * 会把整个对象打成字典模式（实测 %HasFastProperties 为假），一次要一微秒多，克隆体每个数字变量都走一遍，
 * 是建克隆体最贵的一步；之后编译产物以外读写这个变量（监视器、扩展、解释器）也一直走字典查找。
 * 这里按构造函数同样的顺序直接摆字段，对象保持快速模式，所有克隆体的这类变量共用一个隐藏类。
 * @param {import('../engine/variable')} original 本体的那份（已在槽模式）
 * @param {?string} targetId 克隆体的 id
 * @param {?import('../engine/runtime')} runtime The runtime.
 * @returns {?import('../engine/variable')} 新变量；这个 id 不该进槽时返回 null，调用方走原来的路
 */
const cloneSlotted = (original, targetId, runtime) => {
    // 调试钩子开着时构造函数要发 createVariable 事件，走原来的路
    if (nonNumericIds.has(original.id) || global.$monitoringVariable) return null;
    // 取值器读出来的就是 promote 当时会看到的值：没被写过时是原文那串字
    const value = original.value;
    const slot = new NumberSlot(typeof value === 'number' ? value : Number(value), runtime || null);
    if (typeof value === 'string') {
        slot.text = value;
        slot.textNum = slot.v;
    }
    return new (slottedVariableClass(original.constructor))(original, targetId, slot);
};

/**
 * 造克隆体槽模式变量用的构造函数：原型就是 Variable.prototype（instanceof、constructor 都还是 Variable），
 * 走 `new` 比 Object.create 再逐个赋值快两成，而且所有实例从一开始就共用一个隐藏类。
 * 按 Variable 类缓存一份（测试里会有不同的 Variable 模块实例）。
 * @type {WeakMap<Function, Function>}
 */
const slottedClasses = new WeakMap();
const slottedVariableClass = Variable => {
    let SlottedVariable = slottedClasses.get(Variable);
    if (SlottedVariable) return SlottedVariable;
    SlottedVariable = function (original, targetId, slot) {
        // 字段与 Variable 构造函数同样的顺序，之后才是 value 取值器和 _slot，和「先 new 再 promote」一样
        this.id = original.id;
        this.name = original.name;
        this.type = original.type;
        this.isCloud = original.isCloud;
        this.targetId = targetId;
        this._monitorUpToDate = false;
        this._version = 0;
        Object.defineProperty(this, 'value', SLOT_DESCRIPTOR);
        this._slot = slot;
    };
    SlottedVariable.prototype = Variable.prototype;
    slottedClasses.set(Variable, SlottedVariable);
    return SlottedVariable;
};

/**
 * Move a variable back to a plain value.
 * @param {import('../engine/variable')} variable The variable.
 */
const demote = variable => {
    if (!variable._slot) return false;
    // 经取值器取：没被写过的变量还原成进槽前那串字
    const value = variable.value;
    delete variable.value;
    variable.value = value;
    // Keep the array alive: scripts compiled against it may still be running until they restart.
    variable._slot = null;
    return true;
};

/**
 * Every target instance in the project, including clones and targets of sleeping scenes.
 * @param {import('../engine/runtime')} runtime The runtime.
 * @returns {Array<import('../engine/target')>} Targets.
 */
const allTargetInstances = runtime => {
    const originals = runtime.scenes ? runtime.scenes.allOriginalTargets() : runtime.targets.filter(t => t.isOriginal);
    const result = [];
    for (const target of originals) {
        if (target.sprite && target.sprite.clones && target.sprite.clones.length) {
            for (const clone of target.sprite.clones) result.push(clone);
        } else {
            result.push(target);
        }
    }
    return result;
};

/**
 * Resolve a variable field the way the IR generator does, so the analysis attributes writes to the
 * same Variable object the compiled code will use.
 * @param {import('../engine/target')} target The target owning the block.
 * @param {import('../engine/target')} stage The stage.
 * @param {object} field The VARIABLE field.
 * @returns {string|null} Variable ID, or null if it would be created on the fly.
 */
const resolveVariableId = (target, stage, field) => {
    if (!field) return null;
    const id = field.id;
    if (id) {
        if (Object.prototype.hasOwnProperty.call(target.variables, id)) return id;
        if (stage && !target.isStage && Object.prototype.hasOwnProperty.call(stage.variables, id)) return id;
    }
    const name = field.value;
    for (const varId in target.variables) {
        const v = target.variables[varId];
        if (v.name === name && v.type === '') return varId;
    }
    if (stage && !target.isStage) {
        for (const varId in stage.variables) {
            const v = stage.variables[varId];
            if (v.name === name && v.type === '') return varId;
        }
    }
    return null;
};

/**
 * Run the analysis and put every variable in the mode it should be in.
 * @param {import('../engine/runtime')} runtime The runtime.
 */
const update = runtime => {
    // A precompiled program says which variables live in slots (compiled-program.js installProgram); with no
    // blocks to read the analysis would find nothing and put them all back.
    if (runtime._compiledProgramInstalled) {
        runtime._numericVariablesDirty = false;
        return;
    }
    const stage = runtime.getTargetForStage();
    const instances = allTargetInstances(runtime);
    const dataBreakpoints = runtime.debugger && runtime.debugger.dataBreakpoints;

    // Names that jsgen refuses to fold into numbers because they name a costume or sound.
    const unsafeNames = new Set();
    for (const target of instances) {
        if (!target.sprite) continue;
        for (const c of target.sprite.costumes) unsafeNames.add(c.name);
        for (const s of target.sprite.sounds) unsafeNames.add(s.name);
    }

    const containers = [];
    for (const target of instances) {
        if (target.isOriginal) containers.push([target, target.blocks]);
    }
    containers.push([stage, runtime.flyoutBlocks]);

    // Ids and names an extension block refers to in its fields (menus included: a menu is an
    // extension-owned shadow block) or in the constants plugged into its inputs.
    const extensionIds = new Set(runtime._blockInfo.map(ci => ci.id));
    const extensionOpcodes = new Map();
    const isExtensionOpcode = opcode => {
        if (extensionOpcodes.has(opcode)) return extensionOpcodes.get(opcode);
        // 扩展 id 自己也能带下划线，菜单影子又没有注册的积木元数据。
        for (let i = opcode.indexOf('_'); i > 0; i = opcode.indexOf('_', i + 1)) {
            if (extensionIds.has(opcode.slice(0, i))) {
                extensionOpcodes.set(opcode, true);
                return true;
            }
        }
        extensionOpcodes.set(opcode, false);
        return false;
    };
    // 复用未修改角色的语句索引。只缓存结构，变量值、作用域和类型约束按当前状态求解。
    const extensionKey = JSON.stringify(Array.from(extensionIds));
    const index = blocks => {
        const cache = blocks._cache;
        const old = cache && cache.numericIndex;
        if (old && old.extensionKey === extensionKey && old.all === blocks._blocks) return old;
        const result = {extensionKey, all: blocks._blocks, writes: [], prototypes: [], extensions: []};
        for (const id in blocks._blocks) {
            const block = blocks._blocks[id];
            const op = block.opcode;
            if (op === 'data_setvariableto' || op === 'procedures_call' || op === 'procedures_call_with_return') result.writes.push(block);
            if (op === 'procedures_prototype') result.prototypes.push(block);
            if (extensionIds.size && isExtensionOpcode(op)) result.extensions.push(block);
        }
        if (cache) cache.numericIndex = result;
        return result;
    };
    const namedByExtensions = new Set();
    const addFieldValues = block => {
        for (const name in block.fields) {
            const value = block.fields[name].value;
            if (typeof value === 'string' && value !== '') namedByExtensions.add(value);
        }
    };
    if (extensionIds.size) {
        for (const [, blocks] of containers) {
            const all = blocks._blocks;
            for (const block of index(blocks).extensions) {
                addFieldValues(block);
                for (const name in block.inputs) {
                    const input = block.inputs[name];
                    const child = input && all[input.block];
                    if (child && CONSTANT_OPCODES.has(child.opcode)) addFieldValues(child);
                }
            }
        }
    }

    // Candidates: scalar, not cloud, every instance currently holds a numeric value, and nothing
    // outside the blocks the analysis sees has written a non-number into it or might.
    const candidates = new Set();
    const rejected = new Set();
    for (const target of instances) {
        for (const id in target.variables) {
            const v = target.variables[id];
            if (nonNumericIds.has(id)) continue; // leave instances as they are, see evict()
            // A data breakpoint works by wrapping `variable.value`. Compiled writes
            // to a numeric slot bypass that wrapper, so variables under observation
            // must stay in plain mode (and compiled code must read `.value`).
            if ((dataBreakpoints && dataBreakpoints.has(id)) ||
                v.type !== '' || v.isCloud || !isNumericValue(v.value) ||
                namedByExtensions.has(id) || namedByExtensions.has(v.name)) {
                rejected.add(id);
            } else {
                candidates.add(id);
            }
        }
    }
    for (const id of rejected) candidates.delete(id);

    // Procedure parameters take part in the analysis too: a parameter is numeric when every call
    // site (of any procedure with that proccode, in any target) passes a numeric value. Parameters
    // are tracked in the same candidate set under "P:<proccode>#<index>" keys.
    const paramKey = (proccode, index) => `P:${proccode}#${index}`;

    const parseJSONArray = text => {
        try {
            const parsed = JSON.parse(text);
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    };

    // Every parameter of every prototype starts as a candidate; call sites remove them.
    const procedureParamNames = new Map(); // proccode -> argument names of the prototype
    for (const [, blocks] of containers) {
        for (const block of index(blocks).prototypes) {
            if (!block.mutation) continue;
            const names = parseJSONArray(block.mutation.argumentnames);
            procedureParamNames.set(block.mutation.proccode, names);
            for (let i = 0; i < names.length; i++) candidates.add(paramKey(block.mutation.proccode, i));
        }
    }

    // Parent links rebuilt from inputs and next pointers, since `block.parent` is not reliable in
    // every project file.
    const parentMaps = new Map(); // blocks object -> Map(childId -> parentId)
    const parentMapFor = all => {
        let map = parentMaps.get(all);
        if (map) return map;
        map = new Map();
        for (const blockId in all) {
            const block = all[blockId];
            for (const name in block.inputs) {
                const input = block.inputs[name];
                if (input && input.block) map.set(input.block, blockId);
            }
            if (block.next) map.set(block.next, blockId);
        }
        parentMaps.set(all, map);
        return map;
    };

    /**
     * @param {object} all The block container's blocks.
     * @param {object} block A block.
     * @returns {string|null} proccode of the procedure definition this block sits in, if any.
     */
    const enclosingProcedure = (all, block) => {
        const parents = parentMapFor(all);
        let top = block;
        let guard = 0;
        while (top && parents.has(top.id) && guard++ < 10000) top = all[parents.get(top.id)];
        if (!top || top.opcode !== 'procedures_definition') return null;
        const proto = top.inputs.custom_block && all[top.inputs.custom_block.block];
        return proto && proto.mutation ? proto.mutation.proccode : null;
    };

    const lookupBlock = ExtensionCompile.createBlockLookup(runtime);
    const classifyValue = (all, target, block) => {
        if (!block) return {numeric: true}; // missing input compiles to the constant 0
        if (NUMERIC_OPCODES.has(block.opcode)) return {numeric: true};
        if (CONSTANT_OPCODES.has(block.opcode)) {
            const fieldNames = Object.keys(block.fields);
            const value = fieldNames.length === 1 ? block.fields[fieldNames[0]].value : '';
            const safe = !(typeof value === 'string' && unsafeNames.has(value));
            return {numeric: safe && isNumericValue(value)};
        }
        if (block.opcode === 'looks_costumenumbername' || block.opcode === 'looks_backdropnumbername') {
            const f = block.fields.NUMBER_NAME;
            return {numeric: !!f && f.value === 'number'};
        }
        if (block.opcode === 'data_variable') {
            const id = resolveVariableId(target, stage, block.fields.VARIABLE);
            return id ? {dependsOn: id} : {numeric: false};
        }
        if (block.opcode === 'argument_reporter_string_number') {
            const proccode = enclosingProcedure(all, block);
            const names = proccode ? procedureParamNames.get(proccode) : null;
            const f = block.fields.VALUE;
            const index = names && f ? names.indexOf(f.value) : -1;
            // Two parameters with the same name are ambiguous; leave those alone.
            if (index < 0 || names.lastIndexOf(f.value) !== index) return {numeric: false};
            return {dependsOn: paramKey(proccode, index)};
        }
        // An extension block that declared `compile: {returns: 'number'}` is a number source too.
        if (ExtensionCompile.enabled && extensionIds.size && isExtensionOpcode(block.opcode)) {
            const info = lookupBlock(block.opcode);
            const spec = info && info.info.compileSpec;
            if (spec && spec.returns === 'number') return {numeric: true};
        }
        return {numeric: false};
    };

    // Each entry: [candidateKey, dependsOnKey]; the candidate is numeric only while the dependency is.
    const conditional = [];
    const constrain = (key, info) => {
        if (!candidates.has(key) || info.numeric) return;
        if (info.dependsOn) {
            conditional.push([key, info.dependsOn]);
        } else {
            candidates.delete(key);
        }
    };

    for (const [target, blocks] of containers) {
        const all = blocks._blocks;
        for (const block of index(blocks).writes) {
            if (block.opcode === 'data_setvariableto') {
                const id = resolveVariableId(target, stage, block.fields.VARIABLE);
                if (!id) continue;
                const input = block.inputs.VALUE;
                constrain(id, classifyValue(all, target, input ? all[input.block] : null));
            } else if ((block.opcode === 'procedures_call' || block.opcode === 'procedures_call_with_return') && block.mutation) {
                const proccode = block.mutation.proccode;
                const argIds = parseJSONArray(block.mutation.argumentids);
                for (let i = 0; i < argIds.length; i++) {
                    const input = block.inputs[argIds[i]];
                    // An unconnected argument falls back to the procedure's default, which is not a number.
                    const info = input && input.block ? classifyValue(all, target, all[input.block]) : {numeric: false};
                    constrain(paramKey(proccode, i), info);
                }
            }
        }
    }

    // 从不满足约束的变量出发，沿反向依赖传播。长赋值链不必反复扫描整张图。
    const dependents = new Map();
    const rejectedKeys = [];
    for (const [key, dep] of conditional) {
        if (!candidates.has(dep)) {
            if (candidates.delete(key)) rejectedKeys.push(key);
        } else {
            let list = dependents.get(dep);
            if (!list) {
                list = [];
                dependents.set(dep, list);
            }
            list.push(key);
        }
    }
    for (const key of rejectedKeys) {
        const list = dependents.get(key);
        if (!list) continue;
        for (const dependent of list) {
            if (candidates.delete(dependent)) rejectedKeys.push(dependent);
        }
    }

    let demoted = false;
    for (const target of instances) {
        for (const id in target.variables) {
            const v = target.variables[id];
            if (nonNumericIds.has(id)) continue;
            if (candidates.has(id)) {
                promote(v, runtime);
            } else if (demote(v)) {
                demoted = true;
            }
        }
    }
    runtime._numericVariablesDirty = false;
    /*
     * A variable left slot mode. The analysis runs because one container's cache was reset, but scripts
     * of every other container were compiled to read this variable's slot, and are still cached --
     * as are the instances later threads take over (Thread.reuseInstance). Throw all of them away, so
     * scripts started from now on are compiled to read `.value`.
     */
    if (demoted) {
        discardCompiledScripts(runtime);
        if (typeof runtime.invalidateCompiledInstances === 'function') {
            runtime.invalidateCompiledInstances();
        }
    }
};

/**
 * Make sure the analysis reflects the current blocks. Called before compiling a script.
 * @param {import('../engine/runtime')} runtime The runtime.
 */
const ensure = runtime => {
    if (runtime._numericVariablesDirty !== false) {
        update(runtime);
    }
};

/**
 * Put every variable back to plain mode (used when the compiler is switched off).
 * @param {import('../engine/runtime')} runtime The runtime.
 */
const demoteAll = runtime => {
    for (const target of allTargetInstances(runtime)) {
        for (const id in target.variables) demote(target.variables[id]);
    }
    runtime._numericVariablesDirty = true;
};

module.exports = {
    ensure,
    update,
    promote,
    cloneSlotted,
    demote,
    demoteAll,
    isSlotted,
    /** again：已经在别的页里的也搬过来（克隆体删过一些，行号断了）。 */
    packRows: (threads, start, end, columns, again = false) => {
        // Each page owns only numbers. Deleted clones cannot keep other targets alive.
        const page = Array.from({length: columns}, () => new Float64Array(end - start));
        for (let i = start; i < end; i++) {
            const thread = threads[i];
            const slots = (thread.loopBody || thread.generator).slots;
            for (let j = 0; j < columns; j++) {
                const slot = slots[j];
                if (!(slot instanceof NumberSlot) || (slot.column && !again)) continue;
                page[j][i - start] = slot.v;
                slot.column = page[j];
                slot.row = i - start;
            }
        }
    },
    isNumberSlot: slot => slot instanceof NumberSlot,
    slotOf,
    NUMERIC_OPCODES
};
